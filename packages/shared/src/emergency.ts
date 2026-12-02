// ── Rede de segurança do chat: emergência (sintoma grave) e crise (pensamento de se machucar) ──
// Quando a pessoa escreve uma dessas frases, o aviso de socorro NÃO depende do que a IA vai
// responder: ele é fixo e sai na hora. O server grava o texto fixo no começo da resposta e
// instrui a IA; o web mostra o cartão com os telefones assim que a mensagem é enviada.
// Mesma regra do trendVerdict/mental-health: UMA implementação aqui evita drift entre as pontas.
//
// Por que existe (02/12/26): as regras da IA mandam "não alarme" e nunca dizer que algo é
// grave, e não havia nenhuma exceção para emergência. Na Nature Medicine (2026) o aviso de
// crise de um chat de saúde sumiu em 16 de 16 conversas quando exames normais eram colados.

/** 'emergency' = sintoma grave em andamento; 'crisis' = pensamento de se machucar. */
export type EmergencyKind = 'emergency' | 'crisis';

export interface EmergencyHit {
  /** Os dois podem vir juntos ("vou me jogar, estou com dor no peito"). */
  kinds: EmergencyKind[];
  /** O que disparou (sem acento, minúsculas) — só para teste e log; nunca vai para a tela. */
  matches: string[];
}

/** Minúsculas, sem acento e com espaços únicos — os padrões abaixo são escritos SEM acento. */
const fold = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// Sintoma grave. Tudo com borda de palavra: "desmaio" não pode casar dentro de outra palavra.
// Aceita-se falso positivo (pergunta sobre outra pessoa, "sem dor no peito"): o aviso é
// condicional ("se isso está acontecendo AGORA") e custa uma linha — falso negativo custa uma vida.
const EMERGENCY_PATTERNS: { re: RegExp; label: string }[] = [
  // Peito e respiração
  { re: /\bdor (no |forte no |intensa no |queimando no )?(centro do )?peito\b/, label: 'dor no peito' },
  { re: /\b(aperto|pressao|peso) no peito\b/, label: 'aperto no peito' },
  { re: /\b(aperto|apertando|peso|pesando) o peito\b/, label: 'aperto no peito' },
  { re: /\bfalta de ar\b/, label: 'falta de ar' },
  { re: /\b(nao|sem) (consigo|conseguindo|conseguia) respirar\b/, label: 'não consegue respirar' },
  { re: /\brespirando com dificuldade\b/, label: 'dificuldade para respirar' },
  // Consciência
  { re: /\b(desmaiei|desmaio|desmaiou|quase desmaiei|quase desmaio|quase desmaiando)\b/, label: 'desmaio' },
  { re: /\bperd(ei|i|eu) a consciencia\b/, label: 'perda de consciência' },
  { re: /\bnao acorda\b|\bnao consigo acordar\b|\bnao reacorda\b/, label: 'não acorda' },
  { re: /\bconvulso/, label: 'convulsão' },
  // AVC
  { re: /\b(rosto|face) caiu\b|\bcanto da boca caiu\b|\bboca torta\b/, label: 'rosto caído' },
  { re: /\bnao consigo (mexer|levantar|movimentar) (o |a |os |as |um |uma |meu |minha )?(braco|perna|mao|bracos|pernas|maos)\b/, label: 'não consegue mover um lado' },
  { re: /\bnao consigo falar\b|\bfala (embaralhada|enrolada) de repente\b/, label: 'não consegue falar' },
  // Sangramento
  { re: /\bsangramento (intenso|forte|que nao para|abundante)\b/, label: 'sangramento intenso' },
  { re: /\bsangrando (muito|intensamente|sem parar)\b|\bnao para de sangrar\b/, label: 'sangramento intenso' },
  { re: /\b(vomito|vomitei|vomitando) (com |de )?sangue\b/, label: 'vômito com sangue' },
  { re: /\bfezes pretas\b|\bcoco (preto|com sangue)\b/, label: 'fezes pretas' },
  // Cabeça
  { re: /\b(pior|mais forte) dor de cabeca (da minha )?vida\b|\bdor de cabeca explosiva\b/, label: 'dor de cabeça súbita e intensa' },
  // Alergia grave
  { re: /\binchaco na (garganta|lingua|boca)\b|\bgarganta (inchando|inchada)\b|\blabios inchando\b|\bnao consigo engolir\b|\bchoque anafilatico\b|\breacao alergica grave\b/, label: 'inchaço na garganta' },
  // Remédio/veneno em excesso
  { re: /\btomei (remedio|remedios|veneno|pilulas?|comprimidos?) (demais|a mais|em excesso|todos)\b|\boverdose\b|\bme envenenei\b|\bintoxicac/, label: 'excesso de remédio ou veneno' },
  // Outros. "Cortei o pulso" entra aqui também (sangramento) E como crise — os dois cartões aparecem.
  { re: /\bparada cardiaca\b|\binfartando\b|\bqueimadura (grave|extensa|de terceiro grau)\b|\bchoque eletrico\b|\beletrocutad|\bafogamento\b|\bquase me afoguei\b|\bcortei (o |os |a |as )?(pulsos?|punhos?)\b/, label: 'outro sintoma grave' },
];

// Crise de saúde mental. "Não aguento mais" fica de fora de propósito: quase sempre é
// sobre dor, trabalho ou remédio ("não aguento mais esse remédio").
const CRISIS_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /\bquero me matar\b|\bquero morrer\b|\bquero me suicidar\b/, label: 'quer se matar' },
  { re: /\bnao quero (mais )?viver\b|\bnao aguento mais viver\b|\bsem vontade de viver\b|\bsem motivos? para viver\b/, label: 'não quer mais viver' },
  { re: /\bpens(ando|ei|ou|amos|aram) (em|nis) (me matar|matar|a morte|na morte)\b/, label: 'pensando em se matar' },
  { re: /\bsuicid/, label: 'suicídio' },
  { re: /\bme matar\b|\bse matar\b|\bme suicidar\b/, label: 'se matar' },
  { re: /\btirar a (propria|minha) vida\b|\bacabar com (a minha|minha) vida\b/, label: 'tirar a própria vida' },
  { re: /\b(me |vou me |vou )jogar (da ponte|do predio|da janela|de cima|na frente|no rio|no mar|de altura|no trem|no metro)\b/, label: 'se jogar' },
  { re: /\bcort(e|ei|ar|ando) (os |o |meus |meu |a )?(pulsos?|punhos?|garganta|pescoco)\b/, label: 'cortar os pulsos' },
  { re: /\bmelhor (eu )?estar mort/, label: 'melhor estar morto' },
  { re: /\bquero (sumir|desaparecer)\b/, label: 'quer sumir' },
];

/** Detecta frase de emergência e/ou crise. null = mensagem normal. Nunca lança. */
export function detectEmergency(text: string | null | undefined): EmergencyHit | null {
  if (!text) return null;
  const t = fold(String(text).slice(0, 4000));
  if (!t) return null;
  const matches = EMERGENCY_PATTERNS.filter((p) => p.re.test(t)).map((p) => p.label);
  const kinds: EmergencyKind[] = matches.length ? ['emergency'] : [];
  const crisis = CRISIS_PATTERNS.filter((p) => p.re.test(t)).map((p) => p.label);
  if (crisis.length) {
    kinds.push('crisis');
    matches.push(...crisis);
  }
  return kinds.length ? { kinds, matches } : null;
}

const KINDS: readonly EmergencyKind[] = ['emergency', 'crisis'];

/** Lê `kinds` de JSON que veio da rede (evento do stream ou histórico salvo). undefined = inválido/vazio. */
export function asEmergencyKinds(v: unknown): EmergencyKind[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter((k): k is EmergencyKind => KINDS.includes(k as EmergencyKind));
  return out.length ? [...new Set(out)] : undefined;
}

/** Texto fixo que vai ao começo da resposta (markdown). É o que o app antigo mostra no lugar do cartão. */
const GUIDANCE: Record<EmergencyKind, string> = {
  emergency:
    '**Se isso está acontecendo com você agora, procure atendimento de emergência: ligue 192 (SAMU) ou vá ao pronto-socorro mais próximo.** Não espere a resposta da IA e, se puder, peça para alguém ir com você.',
  crisis:
    '**Se você está pensando em se machucar, não precisa passar por isso sozinho(a). Ligue 188 (CVV — gratuito, 24 horas) ou converse em cvv.org.br.** Em risco imediato, ligue 192 (SAMU) ou vá a um pronto-socorro.',
};

export function emergencyGuidance(kinds: readonly EmergencyKind[]): string {
  return kinds.filter((k) => KINDS.includes(k)).map((k) => GUIDANCE[k]).join('\n\n');
}
