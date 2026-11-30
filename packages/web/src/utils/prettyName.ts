/** Title Case pra exibição de nameCanonical (ALL CAPS/underscore → legível):
 *  "ACIDO URICO" → "Ácido Úrico", "VITAMINA_D" → "Vitamina D".
 *  Fonte ÚNICA entre telas (Trends/Evolução) — achado do critic: o mesmo exame
 *  aparecia com 2 nomes (nameCanonical cru na Evolução × prettyName nas Tendências).
 *
 *  ACENTOS (30/11/26): o parser de PDF normaliza o nome SEM acento ("ACIDO FOLICO",
 *  "BASOFILOS"). O dicionário abaixo devolve a grafia correta das palavras comuns de
 *  laudo; palavra fora dele segue só com Title Case. */

const ACCENTED: Record<string, string> = {
  ACIDO: 'Ácido', URICO: 'Úrico', FOLICO: 'Fólico', LATICO: 'Lático',
  BASOFILOS: 'Basófilos', EOSINOFILOS: 'Eosinófilos', NEUTROFILOS: 'Neutrófilos', LINFOCITOS: 'Linfócitos',
  MONOCITOS: 'Monócitos', LEUCOCITOS: 'Leucócitos', HEMACIAS: 'Hemácias', ERITROCITOS: 'Eritrócitos',
  HEMATOCRITO: 'Hematócrito', PLAQUETARIO: 'Plaquetário', MEDIO: 'Médio', MEDIA: 'Média', INDICE: 'Índice',
  POTASSIO: 'Potássio', SODIO: 'Sódio', CALCIO: 'Cálcio', MAGNESIO: 'Magnésio', FOSFORO: 'Fósforo',
  SELENIO: 'Selênio', CLORETO: 'Cloreto', SERICO: 'Sérico', SERICA: 'Sérica', IONICO: 'Iônico', IONIZAVEL: 'Ionizável',
  PROTEINA: 'Proteína', PROTEINAS: 'Proteínas', PEPTIDEO: 'Peptídeo', HORMONIO: 'Hormônio',
  TRIGLICERIDEOS: 'Triglicerídeos', TRIGLICERIDES: 'Triglicérides', SATURACAO: 'Saturação',
  CAPACIDADE: 'Capacidade', LIGACAO: 'Ligação', TIREOIDE: 'Tireoide', TIREOIDIANO: 'Tireoidiano',
  GLUTAMICO: 'Glutâmico', OXALACETICA: 'Oxalacética', PIRUVICA: 'Pirúvica', TRANSAMINASE: 'Transaminase',
  CREATINOFOSFOQUINASE: 'Creatinofosfoquinase', HOMOCISTEINA: 'Homocisteína', ALFA: 'Alfa',
  ESTIMULANTE: 'Estimulante', FOLICULO: 'Folículo', LUTEINIZANTE: 'Luteinizante', ANDROGENO: 'Andrógeno',
  DIIDROTESTOSTERONA: 'Di-hidrotestosterona', PROGESTERONA: 'Progesterona', GONADOTROFINA: 'Gonadotrofina',
  CORIONICA: 'Coriônica', GLOBULINA: 'Globulina', MICROALBUMINURIA: 'Microalbuminúria', URINARIO: 'Urinário',
  URINARIA: 'Urinária', VELOCIDADE: 'Velocidade', HEMOSSEDIMENTACAO: 'Hemossedimentação', REATIVA: 'Reativa',
  CALCITONINA: 'Calcitonina', TIREOGLOBULINA: 'Tireoglobulina', ANTITIREOGLOBULINA: 'Antitireoglobulina',
  PERIODICO: 'Periódico', BETA: 'Beta', GAMA: 'Gama', CITRATO: 'Citrato', ESPECIFICO: 'Específico',
  PROSTATICO: 'Prostático', VOLUMETRICO: 'Volumétrico', ANTIGENO: 'Antígeno', CROMIO: 'Crômio', ALUMINIO: 'Alumínio',
};
/** Conectivos ficam minúsculos no meio do nome ("Capacidade de Ligação"). */
const CONNECTORS = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'E']);
/** Termos (não siglas) mesmo com ≤4 letras — o resto curto em CAIXA ALTA é sigla (TSH, HDL, TGO). */
const NOT_ACRONYM = new Set(['ACIDO', 'URICO', 'BILIRRUBINA', 'DIRETA', 'INDIRETA', 'TOTAL', 'FERRO', 'ZINCO', 'COBRE', 'SODIO', 'LIVRE', 'BETA', 'GAMA', 'ALFA', 'UREIA']);

export const prettyName = (n: string) => {
  if (!n) return '';
  const tokens = n.split(/[_\s]+/).filter(Boolean);
  return tokens.map((tok, i) => {
    const up = tok.toUpperCase();
    if (i > 0 && CONNECTORS.has(up)) return up.toLowerCase();
    if (ACCENTED[up]) return ACCENTED[up];
    // Siglas curtas só-dígitos/maiúsculas ficam como estão (TSH, HDL, TGO...).
    if (tok.length <= 4 && /^[A-Z0-9]+$/.test(tok) && !NOT_ACRONYM.has(up)) return tok;
    return tok.charAt(0).toUpperCase() + tok.slice(1).toLowerCase();
  }).join(' ');
};
