import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography, useTheme, alpha } from '@mui/material';
import type { Theme } from '@mui/material/styles';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import CropFreeIcon from '@mui/icons-material/CropFree';
import DocumentScannerIcon from '@mui/icons-material/DocumentScanner';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import { tealText } from '../theme';

const TEAL = '#20b2aa';

/** Viu o checklist de PDF 1x — não nag eterno (PDF de laboratório é o caminho bom,
 *  a maioria dos PDFs está certa; o objetivo é EDUCAR na primeira vez). */
export const PRESEND_PDF_SEEN_KEY = 'meus_exames_presend_pdf_v1';

export type PreSendKind = 'image' | 'pdf' | 'name';

/** Deve mostrar o checklist pré-envio?
 *  - 'image' = SEMPRE (maior risco: foto torta/borrada/documento errado);
 *  - 'pdf'   = só na 1ª vez (educar sobre foto-salva-como-PDF — caso real 09/11:
 *              PDF de 4,6MB com 3 caracteres extraídos);
 *  - null    = não mostra. */
export function shouldShowPreSendCheck(files: File[]): Exclude<PreSendKind, 'name'> | null {
  const hasImage = files.some((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|bmp)$/i.test(f.name));
  if (hasImage) return 'image';
  const hasPdf = files.some((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
  if (!hasPdf) return null;
  try { return localStorage.getItem(PRESEND_PDF_SEEN_KEY) ? null : 'pdf'; } catch { return 'pdf'; }
}

export interface SuspectDoc { name: string; what: string }

/** Sinais de que o NOME do arquivo é um documento que não é resultado. Do mais específico para o mais
 *  vago. Sem acento: o nome é normalizado antes. */
const NOT_A_RESULT: { test: RegExp; what: string }[] = [
  { test: /receit|prescri/, what: 'uma receita' },
  { test: /comprovante|agendamento|confirmacao/, what: 'um comprovante de agendamento' },
  { test: /atestad/, what: 'um atestado' },
  { test: /vacina|imuniz/, what: 'um comprovante de vacina' },
  { test: /nota[-_ ]?fiscal|recibo|boleto|fatura|cobran/, what: 'uma nota fiscal ou recibo' },
  { test: /carteirinha|autoriza|guia[-_ ]?tiss/, what: 'um documento do plano de saúde' },
  { test: /pedido|solicit/, what: 'um pedido de exame' },
];
const LOOKS_LIKE_RESULT = /resultad|laudo/;

/**
 * Aviso ANTES de enviar (30/11/26, ideia do dono): metade dos documentos recusados era pedido de exame ou
 * receita. Quando o nome do arquivo entrega o que ele é, a pessoa é avisada na hora — antes de gastar envio
 * e espera. Só o nome: foto de câmera tem nome genérico e nunca dispara. "resultado_do_pedido_123.pdf"
 * é resultado, então nome com "resultado"/"laudo" nunca avisa.
 */
export function suspectDocName(files: { name: string }[]): SuspectDoc | null {
  for (const f of files) {
    const base = f.name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    if (LOOKS_LIKE_RESULT.test(base)) continue;
    const hit = NOT_A_RESULT.find((n) => n.test.test(base));
    if (hit) return { name: f.name, what: hit.what };
  }
  return null;
}

/** Nome longo não pode empurrar o aviso para fora da tela: "pedido_de_exames_dr_carlos_2026.pdf" → "pedido_de_…_2026.pdf". */
export function shortFileName(name: string, max = 34): string {
  if (name.length <= max) return name;
  const keep = max - 1;
  const head = Math.ceil(keep / 2);
  return `${name.slice(0, head)}…${name.slice(name.length - (keep - head))}`;
}

export function markPdfCheckSeen() {
  try { localStorage.setItem(PRESEND_PDF_SEEN_KEY, '1'); } catch { /* storage indisponível */ }
}

/** Popup inteligente pré-envio: garante que é RESULTADO (não pedido do médico) e
 *  legível, ANTES de gastar upload + extração. Educacional, não punitivo — o
 *  usuário sempre pode seguir ("Está certo, enviar").
 *  `suspect`: o nome do arquivo diz que NÃO é resultado → aviso específico no topo, no lugar do item genérico.
 *  `kind: 'name'`: o popup abriu SÓ por causa do nome (checklist de PDF já visto) → mostra só o aviso. */
export const PreSendChecklist = ({ open, kind, suspect, onConfirm, onBack }: {
  open: boolean; kind: PreSendKind; suspect?: SuspectDoc | null; onConfirm: () => void; onBack: () => void;
}) => {
  const t = useTheme();
  const items = [
    {
      icon: <FactCheckOutlinedIcon sx={{ fontSize: 20 }} />,
      title: 'É o resultado, não o pedido',
      desc: 'O app lê o exame pronto, com os valores. Se for o pedido do médico, os números ainda não existem.',
    },
    {
      icon: <CropFreeIcon sx={{ fontSize: 20 }} />,
      title: 'Documento inteiro e nítido',
      desc: 'Sem corte nas bordas, sem sombra ou reflexo, com os números legíveis.',
    },
    kind === 'image'
      ? {
          icon: <DocumentScannerIcon sx={{ fontSize: 20 }} />,
          title: 'Dica de ouro: Escanear',
          desc: 'A câmera ajusta borda, luz e nitidez por você — é o caminho que mais acerta.',
        }
      : {
          icon: <DescriptionOutlinedIcon sx={{ fontSize: 20 }} />,
          title: 'PDF do laboratório',
          desc: 'O PDF certo vem do portal do laboratório (dá pra selecionar o texto). Foto salva como PDF o app não consegue ler.',
        },
  ];
  // com aviso específico, o item genérico "é o resultado" é redundante; só-aviso não mostra o checklist
  const shown = kind === 'name' ? [] : suspect ? items.slice(1) : items;
  return (
    <Dialog open={open} onClose={onBack} maxWidth="xs" fullWidth aria-labelledby="presend-check-title">
      <DialogTitle id="presend-check-title" sx={{ fontFamily: (th: Theme) => th.typography.h6.fontFamily, fontWeight: 800, pb: 1 }}>
        Conferência rápida antes de enviar
      </DialogTitle>
      <DialogContent sx={{ pb: 1 }}>
        <Stack spacing={2}>
          {suspect && (
            <Box
              role="alert"
              data-presend-suspect
              sx={{ borderRadius: '14px', px: 1.75, py: 1.5, display: 'flex', gap: 1.5, alignItems: 'flex-start', bgcolor: (th: Theme) => alpha(th.palette.warning.main, th.palette.mode === 'light' ? 0.12 : 0.18) }}
            >
              <ErrorOutlineIcon sx={{ fontSize: 22, flexShrink: 0, mt: '1px', color: 'warning.main' }} />
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontWeight: 800, fontSize: 14.5, lineHeight: 1.35 }}>
                  Este arquivo parece ser {suspect.what}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.55, mt: 0.5 }}>
                  Pelo nome <b style={{ wordBreak: 'break-all' }}>{shortFileName(suspect.name)}</b>. Ele ainda não tem os valores do exame.
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.55, mt: 0.5 }}>
                  Se enviar assim, sem problema: o app reconhece o documento e ajuda a transformá-lo em lembrete, remédio e mais.
                </Typography>
              </Box>
            </Box>
          )}
          {shown.map((it) => (
            <Stack key={it.title} direction="row" spacing={1.5} alignItems="flex-start">
              <Box sx={{
                width: 40, height: 40, borderRadius: '12px', flexShrink: 0, display: 'grid', placeItems: 'center',
                bgcolor: alpha(TEAL, 0.12), color: tealText(t.palette.mode),
              }}>{it.icon}</Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontWeight: 700, fontSize: 14.5 }}>{it.title}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.55 }}>{it.desc}</Typography>
              </Box>
            </Stack>
          ))}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5, flexDirection: { xs: 'column-reverse', sm: 'row' }, gap: 1 }}>
        {/* Com aviso, a ação destacada é "Escolher outro arquivo" — "Enviar assim mesmo" fica discreto (não trava). */}
        <Button
          onClick={onBack}
          variant={suspect ? 'contained' : undefined}
          color={suspect ? undefined : 'inherit'}
          autoFocus={!!suspect}
          sx={{ minHeight: 44, width: { xs: '100%', sm: 'auto' }, borderRadius: '12px', fontWeight: 700 }}
        >
          {suspect ? 'Escolher outro arquivo' : 'Vou conferir antes'}
        </Button>
        <Button
          variant={suspect ? undefined : 'contained'}
          color={suspect ? 'inherit' : undefined}
          onClick={onConfirm}
          autoFocus={!suspect}
          sx={{ minHeight: 44, width: { xs: '100%', sm: 'auto' }, borderRadius: '12px', fontWeight: 700 }}
        >
          {suspect ? 'Enviar assim mesmo' : 'Está certo, enviar'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
