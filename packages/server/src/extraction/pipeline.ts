import { prisma } from '../prisma';
import { config } from '../config';
import { NotificationService } from '../services/notification';
import { ExamKind, type ItemFlag } from '@prisma/client';
import { readPdf, classifyKind, looksLikeMedical, imagingSignalCount } from './pdfutil';
import { classifyDoc, detourKindOf, type DetourKind } from './docPatterns';
import { DETOUR_LABEL } from './docDetour';
import { extractLabPanel, extractLabPanels, extractImaging } from './claude';
import { ocrPdfPages } from './ocrPdf';
import { explainNonExamDoc } from './nonExamExplain';
import { imageToText, ocrWordCount, OCR_UNREADABLE_WORDS, OCR_WEAK_WORDS } from './imageToText';
import { visionReadPhoto } from './visionRead';
import { canonicalName, reconcileScaleFlag, parseNumeric, normalizeUnit, sanitizeUnitInText } from '../utils/normalize';
import { invalidateHealthSummary } from '../analysis/hs-cache';
import { toCanonicalUnit } from '../utils/units';
import { readExamFile, mediaTypeFromRef } from '../utils/storage';
import type { LabExtraction, ExtractionItem } from './schemas';
import { chargeCredits, CREDIT_COSTS, refundUploadOnFailure } from '../utils/credits';
import { cpfFingerprint, maskCpf, maskStoredCpf, normalizeCpf } from '../utils/cpf';
import { sendPushToUser } from '../utils/push';
import { sendWhatsAppExamReady } from '../utils/whatsapp';
import { sendNudgeEmail } from '../utils/nudgeMail';
import { notifyNewExamShares } from './share-notify';
import { ageBandAt, applyPediatricRange, type AgeBand } from '../analysis/pediatric-ranges';
import { markCollectedFromExtractedExam } from '../utils/collectionChecklist';
import { notifyExamCrossInsight } from '../analysis/cross-insights';
import { isUnattestedNameMismatch } from '../utils/examIdentity';

interface ItemRow {
  panel: string | null;
  name: string;
  nameCanonical: string;
  valueNumeric: number | null;
  valueText: string | null;
  unit: string | null;
  method: string | null; // E2.5 — método do ensaio (best effort; null = não informado)
  refLow: number | null;
  refHigh: number | null;
  refText: string | null;
  refAppliesTo: string | null;
  flag: ItemFlag;
  isAbnormal: boolean;
  extractedPage: number;
  rawRow: any;
}

// Coluna de referência por gênero do paciente (default Homens se não informado).

/**
 * Orquestra a extração de um exame: classifica o tipo -> chama o Claude por VISÃO ->
 * normaliza os nomes canônicos -> calcula as flags -> persiste itens + JSON bruto.
 * Idempotente: pode ser re-rodado (reextract).
 */
/** Timeout duro por tentativa: relay da IA em HANG (sem crash) deixava o exame EXTRACTING
 *  para sempre — o sweeper de boot só cobre restart do processo. 5 min/tentativa ≈ pior
 *  caso 15min + backoff, depois vira FAILED com mensagem honesta. */
const LLM_TIMEOUT_MS = 5 * 60_000;

/** Grava a falha do exame. `detourKind` é coluna aditiva (30/11/26): banco que ainda não a tem grava o
 *  resto e o app segue mostrando o "falhou" de sempre. */
async function failWithOptionalDetour(
  examId: string,
  failed: { status: 'FAILED'; failureKind: string; extractionError: string },
  detour?: DetourKind | null,
): Promise<void> {
  try {
    await prisma.exam.update({ where: { id: examId }, data: detour ? { ...failed, detourKind: detour } : failed });
  } catch (e: any) {
    if (e?.code !== 'P2022' || !detour) throw e;
    await prisma.exam.update({ where: { id: examId }, data: failed });
  }
}

// Extração PARALELA (vários exames ao mesmo tempo) + 3 tentativas + erro amigável (sem stack pro usuário).
export async function runExtraction(examId: string): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        runExtractionOnce(examId),
        new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(() => reject(new Error('ia_timeout')), LLM_TIMEOUT_MS);
        }),
      ]);
      return;
    } catch (e: any) {
      console.warn(`[extraction] ${examId} tentativa ${attempt}/3 falhou:`, e?.message);
      const timedOut = e?.message === 'ia_timeout';
      if (attempt >= 3) {
        try {
          await prisma.exam.update({
            where: { id: examId },
            data: {
              status: 'FAILED',
              failureKind: timedOut ? 'ia_timeout' : 'ia_error',
              // Timeout = mensagem própria (o exame PODE estar ok — convida reenviar).
              extractionError: timedOut
                ? 'A análise demorou mais que o esperado. Toque em "Re-extrair" — normalmente resolve de primeira.'
                : 'Não conseguimos ler este exame agora. Toque em "Re-extrair" para tentar de novo.',
            },
          });
        } catch { /* */ }
        await refundUploadOnFailure(examId); // devolve o crédito de upload (extração falhou de vez)
        return; // não propaga erro cru
      }
      await new Promise((r) => setTimeout(r, 2500 * attempt));
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  }
}

async function runExtractionOnce(examId: string): Promise<void> {
  const exam = await prisma.exam.findUnique({ where: { id: examId } });
  if (!exam) return;
  const patient = await prisma.patient.findUnique({ where: { id: exam.patientId }, select: { fullName: true, ownerId: true, gender: true, dateOfBirth: true, relationship: true, cpfHash: true, cpfLast4: true, cpfEncrypted: true, cpfIv: true, phone: true } });
  const demo = patient?.gender === 'female' ? 'Mulheres' : 'Homens';

  await prisma.exam.update({
    where: { id: examId },
    data: { status: 'EXTRACTING', extractionError: null },
  });

  try {
    const buffer = await readExamFile(exam.filePath);
    const media = mediaTypeFromRef(exam.filePath);
    // Pre-check (texto pra classificar): PDF → pdftotext; IMAGEM → tesseract (OCR).
    // Antes chamava readPdf em tudo → imagem virava texto vazio → "Documento vazio".
    let pageCount = 1;
    let text = '';
    // Preenchido quando a foto só foi lida pela leitura dupla (visionRead.ts) → exame entra para conferir.
    let photoRead: { by: 'vision'; unsure: string[]; refDropped: string[]; agreed: number; models: string[] } | null = null;
    if (media === 'application/pdf') {
      const r = await readPdf(buffer);
      pageCount = r.pageCount; text = r.text;
      // PDF-foto (sem camada de texto): rasteriza + OCR por página ANTES de classificar —
      // caso real 09/11: 14 páginas legíveis, 3 chars no pdftotext → rejeitado sem nem
      // tentar OCR. O texto OCRizado vira precomputedText da extração (sem retrabalho).
      if (text.trim().length < 50) {
        try {
          const ocr = await ocrPdfPages(buffer);
          if (ocr.trim().length > 50) {
            console.log(`[extraction] ${examId}: PDF sem texto → OCR de ${ocr.length} chars (foto-PDF)`);
            text = ocr;
          }
        } catch (e) { console.warn('[extraction] OCR de PDF-foto falhou:', (e as Error).message); }
      }
    } else {
      const ocrStart = Date.now();
      try { text = await imageToText(buffer); } catch (e) { console.warn('[extraction] OCR no pre-check falhou:', (e as Error).message); }
      console.log(`[extraction] ${examId}: foto lida em ${Math.round((Date.now() - ocrStart) / 1000)}s — ${text.trim().length} chars, ${ocrWordCount(text)} palavras`);
      // FOTO ILEGÍVEL: quase nenhuma palavra saiu da imagem. Antes ela seguia para a IA (até 3
      // chamadas, minutos de espera) para terminar em "não é um exame". Agora para aqui, na hora,
      // dizendo a verdade: a foto não deu para ler — e como tirar outra.
      // 2ª CHANCE (26/11): antes de recusar, a foto é lida duas vezes por modelos de visão e só o
      // que sai igual nas duas segue adiante. Indisponível ou sem acordo → recusa como sempre.
      if (ocrWordCount(text) < OCR_UNREADABLE_WORDS) {
        const v = await visionReadPhoto(buffer, media).catch((e) => ({ kind: 'unavailable' as const, why: (e as Error).message }));
        if (v.kind === 'exam') {
          console.log(`[extraction] ${examId}: foto lida pela leitura dupla — ${v.agreed} resultados confirmados, ${v.unsure.length} em dúvida`);
          text = v.text;
          photoRead = { by: 'vision', unsure: v.unsure, refDropped: v.refDropped, agreed: v.agreed, models: v.models };
        } else if (v.kind === 'not_exam') {
          const reason = 'Esta imagem não parece um resultado de exame 😕 — não encontrei valores nela. Se for a chapa ou o filme de um exame de imagem, envie o laudo escrito que veio junto. Se for outra foto, escolha a do resultado do exame. Seu crédito de envio foi devolvido.';
          await prisma.exam.update({ where: { id: examId }, data: { status: 'FAILED', failureKind: 'not_a_document', extractionError: reason } });
          await refundUploadOnFailure(examId);
          console.log(`[extraction] ${examId} rejeitado (leitura dupla: não é exame)`);
          void NotificationService.examFailed({ userId: patient?.ownerId ?? undefined, patientName: patient?.fullName ?? undefined, examTitle: exam.title ?? '—', reason });
          return;
        } else {
          console.log(`[extraction] ${examId}: leitura dupla não ajudou (${v.why})`);
        }
      }
      if (!photoRead && ocrWordCount(text) < OCR_UNREADABLE_WORDS) {
        const reason = 'Não consegui ler esta foto 😕 — o texto saiu apagado, tremido ou cortado. Tire outra com o exame inteiro na tela, em lugar claro e sem sombra, ou use o botão Escanear, que ajusta a imagem sozinho. Seu crédito de envio foi devolvido.';
        await prisma.exam.update({ where: { id: examId }, data: { status: 'FAILED', failureKind: 'low_quality', extractionError: reason } });
        await refundUploadOnFailure(examId);
        console.log(`[extraction] ${examId} rejeitado (foto ilegível): ${ocrWordCount(text)} palavras`);
        void NotificationService.examFailed({ userId: patient?.ownerId ?? undefined, patientName: patient?.fullName ?? undefined, examTitle: exam.title ?? '—', reason });
        return;
      }
    }
    let kind: ExamKind = exam.kind !== 'OTHER' ? exam.kind : classifyKind(text);

    // RAG de padrões: rejeita cedo (msg específica) documentos que claramente NÃO são
    // exame (receita, nota fiscal, RG, rótulo...) — antes de gastar IA.
    const cls = classifyDoc(text, { isPdf: media === 'application/pdf' });
    if (!cls.accept && cls.strong) {
      // Com desvio (pedido de exame, receita, comprovante): fica FAILED, mas carrega o `detourKind` para o
      // app oferecer o destino útil (lembretes/remédios) em vez de só "falhou". A coluna é aditiva: se o
      // banco ainda não a tiver, cai no update sem ela (o comportamento antigo continua valendo).
      const failed = { status: 'FAILED' as const, failureKind: 'not_a_document', extractionError: cls.reason ?? 'Não identificamos um exame neste documento.' };
      await failWithOptionalDetour(examId, failed, cls.detour);
      await refundUploadOnFailure(examId);
      console.log(`[extraction] ${examId} rejeitado (padrão): ${cls.reason}`);
      // NOTIFICAÇÃO (dono 06/11): fire-and-forget, nunca bloqueia
      void NotificationService.examFailed({
        userId: patient?.ownerId ?? undefined, patientName: patient?.fullName ?? undefined,
        examTitle: exam.title ?? '—', reason: cls.reason ?? '—',
        ...(cls.detour ? { detourLabel: DETOUR_LABEL[cls.detour] } : {}),
      });
      return;
    }

    let title = exam.title;
    let performedAt = exam.performedAt;
    let sourceLab = exam.sourceLab;
    let items: ItemRow[] = [];
    let raw: any = exam.rawExtraction;
    let splitLabs: LabExtraction[] = []; // PDF c/ vários exames (datas distintas) → exames 2..N viram registros próprios

    const dryRun = config.extractionDryRun;

    if (!dryRun || !raw) {
      // Reusa o texto do pre-check (PDF: pdftotext via readPdf; imagem: OCR) na chamada da IA —
      // evita rodar pdftotext/OCR 2x. readPdf() chama pdfToText() internamente → texto idêntico, reuso seguro.
      const precomputedText = text;
      if (kind === 'IMAGING') {
        const ext = await extractImaging(buffer, media, precomputedText);
        raw = ext;
        title = ext.examTitle ?? title;
        performedAt = parseDate(ext.performedAt) ?? performedAt;
        sourceLab = ext.sourceLab ?? sourceLab;
      } else {
        // MULTI-EXAME: pede array { exams: [...] } agrupado por data de coleta distinta.
        // Se falhar ou voltar vazio → cai pra extração single (atual, zero regressão).
        let labs: LabExtraction[] = [];
        try { labs = await extractLabPanels(buffer, media, precomputedText); }
        catch (e) { console.warn('[extraction] multi-exame falhou, caindo p/ single:', (e as Error).message); }
        // ANTI-SPLIT-FALSO: a IA às vezes devolve N exames p/ um PDF de data ÚNICA (hemograma +
        // bioquímica coletados no mesmo dia viravam 2 registros, inflando Conquistas e o histórico).
        // Mescla por data de coleta: só ficam separados os de datas GENUINAMENTE distintas
        // (histórico de anos do laboratório, ex.: 2021 + 2022 + 2026 num só PDF). flattenLabItems
        // já deduplica itens idênticos (dedupeIntraDoc) → a mescla não cria duplicatas.
        labs = mergeLabsByDate(labs);
        if (labs.length > 1) console.log(`[extraction] ${labs.length} exames de datas de coleta distintas (split)`);
        const lab = (labs[0] ?? (await extractLabPanel(buffer, media, precomputedText))) as LabExtraction;
        raw = lab;
        title = lab.examTitle ?? title;
        performedAt = parseDate(lab.performedAt) ?? performedAt;
        sourceLab = lab.sourceLab ?? sourceLab;
        // Banda pediátrica: idade na DATA DE COLETA (exame feito aos 2a usa régua de 2a)
        const pedBand = ageBandAt(patient?.dateOfBirth, performedAt ?? exam.performedAt ?? null);
        items = flattenLabItems(lab, demo, pedBand);
        splitLabs = labs.slice(1); // exames além do primeiro → registros separados (bloco split abaixo)
      }
    } else if (dryRun && raw && Array.isArray(raw.panels)) {
      // replay: apenas re-normaliza a partir do JSON guardado
      items = flattenLabItems(raw as LabExtraction, demo, ageBandAt(patient?.dateOfBirth, exam.performedAt));
    }

    // ANTI-ALUCINAÇÃO pós-extração: cada item precisa ter nome de volta no TEXTO REAL do
    // documento (fuzzy, tolerante a OCR). Sem respaldo = alucinação do modelo → descartado
    // com log de auditoria (ex. real: "Espermatozoide" inventado num exame de urina feminina).
    if (kind !== 'IMAGING') items = filterUnbackedItems(text, items, examId);

    // REDE DE SEGURANÇA (caso real 10/11, anti-HTLV): o KB pode não conhecer a frase
    // do pedido, mas IA devolvendo 0 painéis num documento "lab" = não havia resultados.
    // EXTRACTED com 0 itens parece bug pro usuário — rejeita com educação + reembolso.
    // Camada conversacional (dono 10/11): se o doc escapou do KB, a IA LÊ e responde
    // personalizado (2 frases citando detalhe do papel); falha → texto fixo.
    if (kind !== 'IMAGING' && items.length === 0 && !dryRun) {
      const weakPhoto = media !== 'application/pdf' && ocrWordCount(text) < OCR_WEAK_WORDS;
      // RE-ROTEIO (caso real 17/11, usuário real: laudo de TOMOGRAFIA enviado por foto —
      // o OCR deturpava termos e a heurística mandava pro caminho de LAB → 0 painéis →
      // "falhou" com a IA descrevendo o próprio laudo no motivo. Se o texto tem qualquer
      // sinal de imagem, tenta extrair como LAUDO antes de declarar falha: o exame é
      // arquivado (título/achados/impressão) em vez de virar erro).
      if (!weakPhoto && imagingSignalCount(text) >= 1) {
        try {
          const ext = await extractImaging(buffer, media, text);
          const substancia =
            (ext.findings ?? []).map((f) => String(f.text ?? '').trim()).join(' ').length +
            String(ext.impression ?? '').trim().length;
          if (String(ext.examTitle ?? '').trim() && substancia >= 20) {
            console.log(`[extraction] ${examId}: 0 painéis LAB + sinais de imagem → re-roteado p/ IMAGING ("${ext.examTitle}")`);
            kind = 'IMAGING';
            raw = ext;
            title = ext.examTitle ?? title;
            performedAt = parseDate(ext.performedAt) ?? performedAt;
            sourceLab = ext.sourceLab ?? sourceLab;
          } else {
            console.log(`[extraction] ${examId}: reroteio IMAGING sem substância (título/achados vazios) — segue fluxo de falha`);
          }
        } catch (e) {
          console.warn(`[extraction] ${examId}: reroteio IMAGING falhou:`, (e as Error).message);
        }
      }
      if (kind !== 'IMAGING') {
        const generic = 'Não encontramos resultados de exame neste documento 😕 — se for o PEDIDO/agendamento (comprovante de coleta), ele ainda não tem valores: espere o resultado sair no portal do laboratório e envie ele. Se for um resultado de verdade, uma foto mais nítida (ou o PDF do laboratório) resolve.';
        const conversational = weakPhoto ? null : await explainNonExamDoc(text);
        const reason = weakPhoto
          ? 'Não encontrei resultados nesta foto 😕 — consegui ler pouco texto. Se for o resultado do exame, tire outra foto com a folha inteira na tela, em lugar claro e sem sombra, ou use o botão Escanear. Se for o pedido do médico ou o comprovante de coleta, ele ainda não tem valores: envie o resultado quando sair. Seu crédito de envio foi devolvido.'
          : conversational ?? generic;
        // DESVIO: é aqui que a maioria dos pedidos cai (listam Hemograma, TSH… e passam no pre-check).
        const detour = weakPhoto ? null : detourKindOf(text);
        await failWithOptionalDetour(examId, { status: 'FAILED', failureKind: weakPhoto ? 'low_quality' : 'not_a_document', extractionError: reason }, detour);
        await refundUploadOnFailure(examId);
        console.log(`[extraction] ${examId} rejeitado (0 itens)${conversational ? ' (explicação conversacional da IA)' : ''}: documento sem resultados`);
        void NotificationService.examFailed({
          userId: patient?.ownerId ?? undefined, patientName: patient?.fullName ?? undefined,
          examTitle: exam.title ?? '—', reason,
          ...(detour ? { detourLabel: DETOUR_LABEL[detour] } : {}),
        });
        return;
      }
    }

    // trava anti-alucinação (apenas painel lab): compara itens extraídos vs. densidade de valores no texto
    // Foto lida pela leitura dupla SEMPRE entra para conferir, e leva a lista do que ficou em dúvida.
    const reviewRequired = !!photoRead || (kind !== 'IMAGING' ? sanityCheckItems(text, items) : false);
    if (photoRead && raw) raw.photoRead = photoRead;

    // identidade: CPF do documento é sinal forte; sem CPF confiável, cai no match por nome.
    if (raw && patient?.cpfHash) {
      raw.identityMatch = computeIdentityMatch(raw, patient);
      // DETECÇÃO CROSS-USER (anti-fraude): se o CPF do exame NÃO bate com o paciente selecionado,
      // checa se ele pertence a um paciente de OUTRA conta. O cpfHash é @unique global → se o hash
      // do exame existe num paciente de outro owner, o exame é de outra pessoa (tentativa de usar
      // exame alheio). Marca crossUser pra a UI rejeitar c/ msg clara ("pertence a outro usuário").
      if (raw.identityMatch.method === 'cpf' && !raw.identityMatch.cpfMatch && patient.ownerId) {
        const examCpfHash = cpfFingerprint(raw.patientCpf ?? raw.cpf ?? raw.patientCPF ?? '');
        if (examCpfHash) {
          const otherOwner = await prisma.patient.findFirst({
            where: { cpfHash: examCpfHash, ownerId: { not: patient.ownerId } },
            select: { id: true },
          }).catch(() => null);
          if (otherOwner) {
            raw.identityMatch.crossUser = true;
            raw.identityMatch.severity = 'cross_user';
          }
        }
      }
    }

    // GUARDA ANTI-CORRIDA (timeout de tentativa): a IA demorou > timeout, o runExtraction
    // já marcou FAILED — esta tentativa órfã NÃO sobrescreve o status nem persiste itens.
    {
      const cur = await prisma.exam.findUnique({ where: { id: examId }, select: { status: true } });
      if (cur && cur.status !== 'EXTRACTING') {
        console.warn(`[extraction] ${examId} tentativa concluída tarde demais (status atual: ${cur.status}) — descartando persistência`);
        return;
      }
    }

    // bloqueio suave anti-fraude: compara o nome do paciente no documento vs. perfil
    if (raw && patient?.fullName && raw.patientName) {
      raw.nameMatch = computeNameMatch(String(raw.patientName), patient.fullName);
    }

    // LGPD: o CPF CRU do documento (raw.patientCpf/cpf) só foi preciso pro computeIdentityMatch
    // acima (que guarda só o mascarado em identityMatch.docCpfMasked). Remove do raw ANTES de
    // persistir — rawExtraction é JSONB sem pgcrypto; CPF cru ficaria legível num dump do banco.
    if (raw) { delete raw.patientCpf; delete raw.cpf; delete raw.patientCPF; }

    // descarta documento que NÃO parece exame/laudo médico (sem itens e sem sinais médicos) — msg do KB
    if (kind !== 'IMAGING' && items.length === 0 && !looksLikeMedical(text)) {
      await failWithOptionalDetour(
        examId,
        { status: 'FAILED', failureKind: 'not_a_document', extractionError: cls.reason || 'Não conseguimos identificar um exame neste documento. Tente o Escanear ou envie um PDF do seu exame.' },
        detourKindOf(text),
      );
      await refundUploadOnFailure(examId);
      console.log(`[extraction] exame ${examId} descartado: não parece exame/laudo médico`);
      return;
    }

    // REJEIÇÃO POR IDENTIDADE (CPF do documento ≠ CPF da conta, ou CPF de outro usuário):
    // antes o exame ficava EXTRACTED com flag JSON — chip verde "Pronto" na lista, vazando p/
    // portal do médico/conquistas/insights, e o push "exame pronto" disparava mesmo bloqueado.
    // Agora é estado de 1ª classe: REJECTED. Fica fora de TODOS os agregados por construção
    // (toda query de análise filtra status:'EXTRACTED'), não grava itens, não cobra crédito,
    // não notifica. Arquivo retido até o usuário excluir/apelação (suporte) — o PDF é a única
    // evidência p/ reverter um falso-positivo de OCR.
    if (raw?.identityMatch?.method === 'cpf' && raw?.identityMatch?.cpfMatch === false) {
      await prisma.exam.update({
        where: { id: examId },
        data: {
          kind, title, performedAt, sourceLab,
          pageCount: pageCount || exam.pageCount,
          rawExtraction: raw,
          status: 'REJECTED',
          extractedAt: new Date(),
          extractionError: 'cpf_mismatch: O CPF identificado no documento é diferente do CPF cadastrado na sua conta.',
        },
      });
      invalidateHealthSummary(exam.patientId);
      await refundUploadOnFailure(examId); // REJEITADO também devolve (perfil errado é erro honesto)
      console.log(`[extraction] exame ${examId} REJEITADO: CPF do documento diverge do perfil (${raw.identityMatch.severity})`);
      return;
    }

    if (items.length) {
      await prisma.examItem.deleteMany({ where: { examId } });
      await prisma.examItem.createMany({
        data: items.map((r) => ({ ...r, examId })),
      });
    }

    await prisma.exam.update({
      where: { id: examId },
      data: {
        kind,
        title,
        performedAt,
        sourceLab,
        pageCount: pageCount || exam.pageCount,
        rawExtraction: raw,
        reviewRequired,
        status: 'EXTRACTED',
        extractedAt: new Date(),
      },
    });
    console.log(`[extraction] exame ${examId} extraído: ${items.length} itens (kind=${kind}, review=${reviewRequired})`);
    // NOTIFICAÇÃO (dono 06/11): sucesso também informa
    void NotificationService.examExtracted({ userId: patient?.ownerId ?? undefined, patientName: patient?.fullName, examTitle: title, itemCount: items.length });
    // Extração mudou os dados do paciente → invalida o cache do health-summary na hora
    // (antes: até 5min de score/"o que mudou" defasados após subir exame novo).
    invalidateHealthSummary(exam.patientId);
    // CHECKLIST DE COLETA (T2, 28/10): exame EXTRAÍDO entrega analito pendente → marca ✓
    // (match por nameCanonical, batch updateMany). Best-effort — nunca derruba a extração.
    await markCollectedFromExtractedExam(exam.patientId, String(examId)).catch((e: any) =>
      console.error('[extraction] checklist mark-collected falhou:', e?.message));
    // Extração consome créditos (CREDIT_COSTS.extraction = 0 hoje, mas mantém o gate p/ futura cobrança).
    if (patient?.ownerId) { try { await chargeCredits(patient.ownerId, CREDIT_COSTS.extraction); } catch { /* não bloqueia */ } }

    // BÔNUS DE 1º EXAME: concede freeSignup créditos quando o usuário extrai seu PRIMEIRO exame com sucesso.
    // Anti-farm: bots criam conta mas não conseguem automatizar envio de PDF de exame → nunca ganham créditos.
    // GATE DE IDENTIDADE: o bônus SÓ é concedido se o CPF do exame bater com o CPF do perfil. Se o
    // exame é alheio (CPF diverge — hard_block), NÃO dá créditos (fraude: pegar PDF de outro e upar p/ farmar).
    // ANTI RE-FARM: o grant é ÚNICO por usuário (flag firstExamBonusGranted). Mesmo que o user extraia o
    // 1º exame, DELETE (volta a 0), e envie de novo, NÃO ganha de novo — updateMany atômico no flag garante 1x só.
    if (patient?.ownerId) {
      const userExamCount = await prisma.exam.count({ where: { patient: { ownerId: patient.ownerId }, status: 'EXTRACTED' } });
      const cpfMismatch = raw?.identityMatch?.method === 'cpf' && raw?.identityMatch?.cpfMatch === false;
      const nameMismatch = isUnattestedNameMismatch(raw);
      if (firstExamBonusPreconditions({ examCount: userExamCount, cpfMismatch, nameMismatch })) {
        const bonus = (await import('../utils/settings')).getSettings().grants?.freeSignup ?? 45;
        const claimed = await grantFirstExamBonus(patient.ownerId, bonus);
        if (claimed) console.log(`[extraction] BÔNUS de ${bonus} créditos concedido ao user ${patient.ownerId} (1º exame extraído)`);
        else console.log(`[extraction] BÔNUS já concedido antes p/ user ${patient.ownerId} (anti re-farm) — ignorado`);
      } else if (cpfMismatch || nameMismatch) {
        console.log(`[extraction] BÔNUS BLOQUEADO p/ user ${patient.ownerId}: ${cpfMismatch ? 'CPF' : 'nome'} do exame diverge do perfil (anti-farm)`);
      }
    }

    // EXAME PRONTO → primeira notificação de conclusão do sistema (antes: silêncio absoluto
    // pós-upload). Push in-app sempre + WhatsApp quando o usuário tem phone no perfil
    // (canal BR — pesquisa ago/2026: nenhum concorrente notifica no zap). Guard: re-extração
    // de exame já EXTRACTED não renotifica (evita spam no "gerar novamente").
    if (patient?.ownerId && exam.status !== 'EXTRACTED') {
      try {
        // phone mora no PATIENT (perfil), não no User — select anterior puxava coluna
        // inexistente (quebrava typecheck e lançaria PrismaClientValidationError em runtime).
        const user = await prisma.user.findUnique({ where: { id: patient.ownerId }, select: { name: true } });
        // MODO CUIDADOR (Lote 2): exame de DEPENDENTE avisa com o nome de QUEM fez o exame
        // ("Theo: seu exame foi lido"), não do dono da conta — o celular que recebe é do cuidador.
        const isDependent = !!patient.relationship && patient.relationship !== 'Titular';
        const who = isDependent ? (patient.fullName || user?.name) : (user?.name || patient.fullName);
        const firstName = String(who || '').split(' ')[0] || 'Tudo pronto';
        const pushTitle = isDependent ? `${firstName}: exame lido 🧬` : 'Seu exame foi lido 🧬';
        const pushBody = `${firstName}, "${title}" está pronto — ${items.length} valores analisados. Toque pra ver o que mudou.`;
        await sendPushToUser(patient.ownerId, pushTitle, pushBody, { type: 'exam_ready', examId: String(examId), patientId: exam.patientId }).catch((e) => console.error('[extraction] push exam_ready falhou:', e?.message));
        // CRUZAMENTOS LABORATORIAIS (03/12/26): as 7 regras clínicas determinísticas (FIB-4, HOMA-IR,
        // ApoB, creatinina vs. cistatina…) existiam mas ninguém as chamava. Avaliam os itens recém-gravados
        // e avisam 1× por assinatura (mesmo resultado de novo = silêncio). Fire-and-forget com catch:
        // nunca derruba a extração nem o aviso de "exame lido" acima.
        void notifyExamCrossInsight(patient.ownerId, String(examId))
          .then((sent) => { if (sent) console.log(`[extraction] cruzamento clínico avisado no exame ${examId}`); })
          .catch((e: any) => console.error('[extraction] cross-insight falhou:', e?.message));
        if (patient.phone) await sendWhatsAppExamReady(patient.phone, { name: firstName, exam: title, count: items.length });
        // §4 (spec teleconsulta): share POR-EXAME congela o recorte — exame novo não entra
        // sozinho. Pergunta ao paciente (1 toque adiciona só este exame ao share). Share
        // "todos" (examIds vazio) NÃO pergunta: o médico já vê o novo automaticamente.
        await notifyNewExamShares(exam.patientId, patient.ownerId, String(examId), title);
        // EXAME VEIO POR E-MAIL (R2): fecha o ciclo no MESMO canal — quem encaminhou por
        // e-mail recebe o "pronto" por e-mail também (o push/WhatsApp já cobrem o resto).
        try {
          const cameByEmail = await prisma.notification.findFirst({
            where: { userId: patient.ownerId, type: 'email_upload_received', data: { path: ['examId'], equals: String(examId) } },
            select: { id: true },
          });
          if (cameByEmail) {
            const u2 = await prisma.user.findUnique({ where: { id: patient.ownerId }, select: { email: true, name: true } });
            if (u2?.email) {
              await sendNudgeEmail({
                to: u2.email, userId: patient.ownerId, firstName,
                title: isDependent ? `${firstName}: exame pronto 🧬` : 'Seu exame por e-mail está pronto 🧬',
                body: `"${title}" foi lido — ${items.length} valores analisados, com o que mudou e as perguntas pra levar ao médico.`,
                examId: String(examId),
              });
            }
          }
        } catch (e: any) { console.error('[extraction] email exam_ready(por e-mail) falhou:', e?.message); }
      } catch (e: any) { console.error('[extraction] notify exam_ready falhou:', e?.message); }
    }

    // Nudge de 1º exame cumpriu o papel: marca as notificações 'first_exam' como lidas para não
    // pipocar o dialog "envie seu primeiro exame" numa conta que JÁ tem exame extraído (visto em
    // produção: notificação antiga não lida reabrindo no boot, meses depois, em estado mentiroso).
    if (patient?.ownerId) {
      await prisma.notification.updateMany({
        where: { userId: patient.ownerId, type: 'first_exam', read: false },
        data: { read: true },
      }).catch(() => { /* best-effort: não bloqueia a extração */ });
    }

    // SPLIT: PDF c/ vários exames (datas de coleta distintas) → cria registros Exam separados p/ 2..N.
    // fileSha256 c/ sufixo "#split-N" dribla o @@unique (sem migration). Idempotente (remove splits
    // antigos antes — re-extract) + falha isolada (nunca derruba o exame principal já extraído).
    if (splitLabs.length) {
      try {
        const baseSha = exam.fileSha256;
        const oldSplits = await prisma.exam.findMany({ where: { patientId: exam.patientId, fileSha256: { startsWith: `${baseSha}#split-` } }, select: { id: true } });
        if (oldSplits.length) await prisma.exam.deleteMany({ where: { id: { in: oldSplits.map((o) => o.id) } } });
        for (let i = 0; i < splitLabs.length; i++) {
          const slab = splitLabs[i];
          // Splits passam pela MESMA validação anti-alucinação (mesmo documento/texto-fonte).
          const sitems = filterUnbackedItems(text, flattenLabItems(slab, demo), `${examId}#split-${i + 2}`);
          if (!sitems.length) continue;
          // PROPAGA identidade p/ o split: sem isto, o exame principal marcava CPF divergente
          // mas os splits ficavam "sem info" (rawExtraction sem identityMatch) → UI não aplicava
          // o hard_block no split (brecha: via o split como exame válido do usuário). Computa do
          // mesmo patient (mesmo CPF do perfil) + strip CPF cru (LGPD — rawExtraction é JSONB sem pgcrypto).
          const sraw: any = { ...slab };
          if (patient?.cpfHash) sraw.identityMatch = computeIdentityMatch(slab, patient);
          if (patient?.fullName && slab.patientName) sraw.nameMatch = computeNameMatch(String(slab.patientName), patient.fullName);
          delete sraw.patientCpf; delete sraw.cpf; delete sraw.patientCPF;
          // Split herda a rejeição por identidade (mesma regra do exame principal — sem isto o
          // split de um PDF de terceiro entraria como exame válido).
          const splitRejected = sraw?.identityMatch?.method === 'cpf' && sraw?.identityMatch?.cpfMatch === false;
          const screated = await prisma.exam.create({
            data: {
              patientId: exam.patientId,
              title: slab.examTitle ?? exam.title,
              kind,
              filePath: exam.filePath,
              fileSha256: `${baseSha}#split-${i + 2}`,
              fileSizeBytes: exam.fileSizeBytes,
              pageCount: pageCount || exam.pageCount,
              performedAt: parseDate(slab.performedAt),
              sourceLab: slab.sourceLab ?? exam.sourceLab,
              rawExtraction: sraw,
              status: splitRejected ? 'REJECTED' : 'EXTRACTED',
              extractedAt: new Date(),
              ...(splitRejected ? { extractionError: 'cpf_mismatch: O CPF identificado no documento é diferente do CPF cadastrado na sua conta.' } : {}),
            },
          });
          await prisma.examItem.createMany({ data: sitems.map((r) => ({ ...r, examId: screated.id })) });
          console.log(`[extraction] split ${i + 2}/${splitLabs.length + 1}: exame ${screated.id} criado (${sitems.length} itens, coleta ${slab.performedAt ?? '?'})`);
          // Checklist de coleta: split é exame EXTRAÍDO como qualquer outro (T2).
          if (!splitRejected) {
            await markCollectedFromExtractedExam(exam.patientId, screated.id).catch((e: any) =>
              console.error('[extraction] checklist mark-collected (split) falhou:', e?.message));
          }
          // §4: split é um exame NOVO — mesmo prompt de share por-exame do caminho principal.
          if (!splitRejected && patient?.ownerId) {
            await notifyNewExamShares(exam.patientId, patient.ownerId, screated.id, String(slab.examTitle ?? exam.title));
          }
        }
      } catch (e: any) { console.error('[extraction] split falhou (exame principal OK):', e?.message); }
      // Splits mudam o histórico do paciente (novos exames/datas) — invalida aqui também.
      invalidateHealthSummary(exam.patientId);
    }
  } catch (e: any) {
    console.error(`[extraction] exame ${examId} falhou (tentativa):`, e?.message);
    throw e; // runExtraction cuida do retry + do FAILED amigável
  }
}

// ─────────────────── ANTI-ALUCINAÇÃO pós-extração ───────────────────
// O modelo às vezes adiciona analitos "típicos" do painel que NÃO estão no documento
// (caso real: "Espermatozoide" num exame de URINA de paciente feminina — item inexistente
// no laudo, inventado por conhecimento prévio do painel). Validamos cada item extraído
// contra o TEXTO REAL do documento (pdftotext/OCR): nome que não aparece (fuzzy, tolerante
// a ruído de OCR) = alucinação → descartado antes de persistir, com log de auditoria.

/** Texto insuficiente p/ validar (OCR falhou / doc ilegível) → NÃO filtra (evita descartar
 *  itens legítimos só porque o texto veio vazio/curto). */
const MIN_TEXT_LEN_FOR_VALIDATION = 200;

const NAME_MATCH_STOPWORDS = new Set(['com', 'sem', 'dos', 'das', 'por', 'para', 'mais', 'menos']);

/** Normaliza p/ comparação: minúsculas, sem acento, só [a-z0-9] e espaços. */
function normForNameMatch(s: string): string {
  return String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Levenshtein com teto (early-exit): dist(a,b) <= max? Barato mesmo em textos longos. */
function withinEditDistance(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array<number>(b.length + 1);
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return false; // linha inteira acima do teto → aborta
    prev = cur;
  }
  return prev[b.length] <= max;
}

/** Tokens significativos do nome (≥3 chars, sem stopwords) p/ o fuzzy match. */
function nameMatchTokens(name: string): string[] {
  return normForNameMatch(name).split(' ').filter((w) => w.length >= 3 && !NAME_MATCH_STOPWORDS.has(w));
}

/** O nome do analito tem respaldo no texto do documento? (nome completo OU ≥50% dos tokens,
 *  com tolerância de 1-2 edições p/ ruído de OCR). Testa name e, em fallback, nameCanonical. */
export function itemBackedByText(name: string, canonical: string | null | undefined, text: string): boolean {
  const normText = normForNameMatch(text);
  if (!normText) return false;
  const textWords = normText.split(' ');
  const textWordSet = new Set(textWords);
  for (const cand of [name, canonical ?? '']) {
    if (!cand) continue;
    const n = normForNameMatch(cand);
    if (!n) continue;
    if (n.length < 3) return true; // sigla curtíssima ("pH") — não validável, mantém (conservador)
    if (normText.includes(n)) return true; // nome completo (frase) presente
    const tokens = nameMatchTokens(cand);
    if (!tokens.length) return true; // ex. "Hb" — sem token validável, mantém
    let matched = 0;
    for (const t of tokens) {
      if (textWordSet.has(t)) { matched++; continue; }
      // ruído de OCR: 2 edições p/ nomes longos, 1 p/ médios, 0 p/ curtos (≤4)
      const tol = t.length >= 8 ? 2 : t.length >= 5 ? 1 : 0;
      if (tol > 0 && textWords.some((w) => Math.abs(w.length - t.length) <= tol && withinEditDistance(w, t, tol))) matched++;
    }
    if (matched > 0 && matched >= Math.ceil(tokens.length / 2)) return true;
  }
  return false;
}

/** Remove itens extraídos cujo nome NÃO aparece no texto do documento (alucinação do modelo).
 *  Log de auditoria lista tudo que foi descartado. Função pura (o log é o único efeito). */
export function filterUnbackedItems<T extends { name: string; nameCanonical: string | null }>(text: string, rows: T[], logTag = ''): T[] {
  if (!rows.length || normForNameMatch(text).length < MIN_TEXT_LEN_FOR_VALIDATION) return rows;
  const dropped: string[] = [];
  const kept = rows.filter((r) => {
    if (itemBackedByText(r.name, r.nameCanonical, text)) return true;
    dropped.push(r.name);
    return false;
  });
  if (dropped.length) {
    console.warn(`[extraction]${logTag ? ' ' + logTag : ''} ANTI-ALUCINAÇÃO: ${dropped.length} item(ns) descartado(s) — nome não encontrado no texto do documento: ${dropped.join('; ').slice(0, 300)}`);
  }
  return kept;
}

/** Colapsa itens DUPLICADOS dentro do MESMO documento (mesmo nameCanonical + valor + unidade).
 *  A IA às vezes extrai o mesmo analito 2x no mesmo PDF (tabela-resumo + tabela-detalhe, ou
 *  duplicação do OCR/reprocessamento). Diferente do collapseAdjacentNearDupes (cross-exame, série
 *  temporal), este é INTRA-documento — roda no parse, antes de persistir ExamItem. Conservador:
 *  só colapsa itens idênticos (canônico + valor + unidade); medições realmente distintas ficam. */
export function dedupeIntraDoc<T extends { nameCanonical: string | null; name: string; valueNumeric: number | null; valueText: string | null; unit: string | null }>(rows: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const r of rows) {
    const key = `${r.nameCanonical ?? ''}|${r.valueNumeric ?? ''}|${r.valueText ?? ''}|${r.unit ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

function flattenLabItems(lab: LabExtraction, prefers: string, pedBand: AgeBand | null = null): ItemRow[] {
  const rows: ItemRow[] = [];
  for (const panel of lab.panels ?? []) {
    for (const it of (panel.items ?? []) as ExtractionItem[]) {
      const valueNumeric = it.valueNumeric ?? parseNumeric(it.valueText);
      const ref = pickReference(it.references ?? [], prefers);
      const refText = ref
        ? [ref.lowText, ref.highText].filter(Boolean).join(' a ') || null
        : null;
      const canonical = canonicalName(it.name);
      // 1B: normaliza à unidade-padrão do analito (Testosterona Livre nmol/L→pg/mL, etc.) — valor E ref
      // (mesma escala do laudo). Alinha séries que vinham em escalas diferentes e cruzavam na evolução.
      const rawUnit = normalizeUnit(it.unit ?? ref?.unit ?? null);
      const conv = valueNumeric != null ? toCanonicalUnit(canonical, valueNumeric, rawUnit) : null;
      const factor = conv && valueNumeric ? conv.value / valueNumeric : 1; // mesmo fator p/ ref
      // Arredonda 4 casas — a conversão de unidade (e às vezes a IA) gera floats longos tipo
      // 91.33627999999999 (Testosterona Livre). Sem isto, o DB e a UI mostram o número feio.
      const rawValue = conv?.value ?? valueNumeric ?? null;
      const finalValue = rawValue != null ? Number(rawValue.toFixed(4)) : null;
      const finalUnit = conv?.unit ?? rawUnit;
      const finalLow = conv && ref?.lowNumeric != null ? Number((ref.lowNumeric * factor).toFixed(4)) : ref?.lowNumeric ?? null;
      const finalHigh = conv && ref?.highNumeric != null ? Number((ref.highNumeric * factor).toFixed(4)) : ref?.highNumeric ?? null;
      // PEDIÁTRICO (Lote 2): régua por idade na data do exame. Null = laudo/adulto vence (comportamento
      // de sempre). Faixa do laudo própria → respeitada; sem faixa ou default adulto óbvio → banda etária.
      const ped = applyPediatricRange(canonical, finalLow, finalHigh, pedBand);
      const effLow = ped?.low ?? finalLow;
      const effHigh = ped?.high ?? finalHigh;
      const { flag, isAbnormal } = reconcileScaleFlag(finalValue, effLow, effHigh, finalUnit);
      // E2.5 — método do ensaio: BEST EFFORT, nunca bloqueante. Vem do campo method da
      // extração (quando o laudo traz); sem método → null (comportamento atual).
      const method = (it.method ?? '').trim().slice(0, 120) || null;
      rows.push({
        panel: panel.name ?? null,
        name: it.name,
        nameCanonical: canonical,
        valueNumeric: finalValue,
        valueText: sanitizeUnitInText(it.valueText) ?? null,
        unit: finalUnit,
        method,
        refLow: effLow,
        refHigh: effHigh,
        refText,
        refAppliesTo: ped?.appliesTo ?? ref?.appliesTo ?? null,
        flag,
        isAbnormal,
        extractedPage: it.page,
        rawRow: it,
      });
    }
  }
  return dedupeIntraDoc(rows);
}

function pickReference(refs: NonNullable<ExtractionItem['references']>, prefers: string) {
  if (!refs || refs.length === 0) return undefined;
  const want = prefers.toUpperCase();
  return (
    refs.find((r) => (r.appliesTo ?? '').toUpperCase().includes(want)) ?? refs[0]
  );
}

/** Heurística conservadora: se pouquíssimos itens para um texto grande, marca p/ revisão. */
function sanityCheckItems(text: string, items: ItemRow[]): boolean {
  if (!text || text.length < 800) return false;
  const numericMatches = text.match(/\d+[.,]\d+\s*(g\/dl|mg\/dl|ui\/l|mm3|fl|pg|%|x\s*10)/gi) || [];
  const expected = Math.max(5, Math.round(numericMatches.length / 2));
  return items.length < Math.max(3, expected * 0.4);
}

function parseDate(s?: string | null): Date | null {
  if (!s) return null;
  // Formato brasileiro PRIMEIRO (dd/mm/yyyy) — new Date() usa MM/DD (americano) e erra
  const m = String(s).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])); // yyyy, mm-1, dd
  // Fall back para ISO ou outros formatos
  const iso = new Date(s);
  if (!isNaN(iso.getTime())) return iso;
  return null;
}

/** Mescla LabExtraction's que compartilham a MESMA data de coleta (performedAt) num só.
 *  Anti-split-falso: a IA devolve hemograma + bioquímica + urina (mesmo dia) como exames
 *  separados, inflando Conquistas e criando registros duplicados. Aqui agrupamos por data:
 *  só viram registros próprios os de datas GENUINAMENTE distintas. Labs sem data parseável
 *  ficam separados (não dá pra mesclar com segurança) — mas isso é raro (todo laudo tem data). */
export /** Normaliza performedAt → chave YYYY-MM-DD direto da string (imune a timezone do new Date()).
 *  new Date('2026-03-15') vira UTC midnight → getDate() em horário local (UTC-3) cai no dia 14
 *  e quebrava o agrupamento. Aqui casamos os padrões BR (dd/mm/yyyy) e ISO (yyyy-mm-dd). */
function dateKey(s?: string | null): string | null {
  if (!s) return null;
  const str = String(s).trim();
  const br = str.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`;
  const iso = str.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const d = parseDate(str);
  if (!d) return null;
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function mergeLabsByDate(labs: LabExtraction[]): LabExtraction[] {
  if (labs.length <= 1) return labs;
  const groups = new Map<string, LabExtraction>();
  const noDate: LabExtraction[] = [];
  let mergedCount = 0;
  for (const lab of labs) {
    const key = dateKey(lab.performedAt);
    if (!key) { noDate.push(lab); continue; }
    const existing = groups.get(key);
    if (existing) {
      // acumula os painéis do exame do mesmo dia no registro principal
      existing.panels = [...(existing.panels ?? []), ...(lab.panels ?? [])];
      existing.examTitle = existing.examTitle || lab.examTitle;
      existing.sourceLab = existing.sourceLab || lab.sourceLab;
      // performedAt/patientName/patientCpf do primeiro (já validado) — mantém.
      mergedCount++;
    } else {
      groups.set(key, { ...lab, panels: [...(lab.panels ?? [])] });
    }
  }
  if (mergedCount > 0) console.log(`[extraction] mesclou ${mergedCount} exame(s) de mesma data de coleta (anti-split-falso)`);
  return [...groups.values(), ...noDate];
}

/** Normaliza nome p/ comparar: minúsculas, sem acento, tokens alfanuméricos >1 char. */
function normNameTokens(s: string): Set<string> {
  return new Set(
    s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 1),
  );
}

/** Compara nome do documento vs nome do perfil (Jaccard de tokens). mismatch se score < 0.34,
 *  exceto quando todos os tokens do nome menor estão contidos no maior (ex.: perfil "Edmilson" vs
 *  laudo "EDMILSON FERNANDES DOS SANTOS"). */
export function computeNameMatch(docName: string, profileName: string) {
  const a = normNameTokens(docName), b = normNameTokens(profileName);
  const interTokens = [...a].filter((x) => b.has(x));
  const inter = interTokens.length;
  const uni = new Set([...a, ...b]).size || 1;
  const score = Math.round((inter / uni) * 100) / 100;
  const minSize = Math.min(a.size, b.size);
  const subsetMatch = minSize > 0 && inter === minSize && interTokens.some((t) => t.length >= 4);
  return { score, docName, profileName, mismatch: !subsetMatch && score < 0.34 };
}

export function computeIdentityMatch(raw: any, patient: { cpfHash?: string | null; cpfLast4?: string | null; cpfEncrypted?: string | null; cpfIv?: string | null }) {
  const docCpfRaw = raw?.patientCpf ?? raw?.cpf ?? raw?.patientCPF ?? '';
  const docHash = cpfFingerprint(docCpfRaw);
  const profileCpfMasked = maskStoredCpf(patient);
  if (docHash && patient.cpfHash) {
    const cpfMatch = docHash === patient.cpfHash;
    return {
      method: 'cpf',
      cpfPresent: true,
      cpfMatch,
      mismatch: !cpfMatch,
      severity: cpfMatch ? 'ok' : 'hard_block',
      docCpfMasked: maskCpf(docCpfRaw),
      profileCpfMasked,
    };
  }
  return {
    method: 'name_fallback',
    cpfPresent: normalizeCpf(docCpfRaw).length > 0,
    cpfMatch: null,
    mismatch: false,
    severity: 'fallback',
    docCpfMasked: maskCpf(docCpfRaw),
    profileCpfMasked,
  };
}

/** Pré-condições p/ o bônus de 1º exame (decisão pura, testável). A atomicidade "1x só por usuário"
 *  é garantida no DB pela flag firstExamBonusGranted (grantFirstExamBonus). */
export function firstExamBonusPreconditions(opts: { examCount: number; cpfMismatch: boolean; nameMismatch?: boolean }): boolean {
  return opts.examCount >= 1 && !opts.cpfMismatch && !opts.nameMismatch;
}

/** Grant ATÔMICO do bônus de 1º exame — updateMany condicional no flag firstExamBonusGranted:
 *  só incrementa créditos + cria ledger/notificação se o flag ainda era false (claim exclusivo).
 *  Anti re-farm: deletar o exame e re-enviar NÃO re-concede (flag fica true p/ sempre).
 *  Anti-race: 2 extrações paralelas → só 1 vence o updateMany (row lock). Devolve true se concedeu. */
export async function grantFirstExamBonus(ownerId: string, bonus: number): Promise<boolean> {
  try {
    return await prisma.$transaction(async (tx) => {
      const r = await tx.user.updateMany({ where: { id: ownerId, firstExamBonusGranted: false }, data: { credits: { increment: bonus }, firstExamBonusGranted: true } });
      if (r.count !== 1) return false; // já concedido antes (ou user sumiu) → não re-concede
      await tx.creditTransaction.create({ data: { userId: ownerId, delta: bonus, kind: 'first_exam_bonus', label: `Bônus: 1º exame extraído (+${bonus})` } });
      await tx.notification.create({ data: { userId: ownerId, type: 'bonus', title: '🎁 Você ganhou ' + bonus + ' créditos!', body: 'Seu primeiro exame foi extraído com sucesso! Use seus créditos pra conversar com o Dr. Exame, gerar relatórios e perguntar ao médico.' } });
      return true;
    });
  } catch (e: any) {
    console.error('[extraction] grantFirstExamBonus falhou:', e?.message);
    return false;
  }
}
