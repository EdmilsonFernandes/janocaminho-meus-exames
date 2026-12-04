/**
 * Dados fictícios e coerentes da demonstração pública do Dr. Exame.
 *
 * Fonte única usada nas 3 abas do Hero (Laudo · Resumo por IA · Evolução),
 * no Painel de Exames e Histórico e na seção Relógio + Celular + Exames.
 * Todos os valores são claramente rotulados como "Demonstração · dados fictícios".
 */

export type DemoMarkerKey = 'ldl' | 'triglicerideos' | 'glicemia' | 'vitaminaD' | 'hdl' | 'hba1c';

export type MarkerStatus = 'above' | 'normal';

export interface DemoSeriesPoint {
  /** ISO date YYYY-MM-DD */
  dateIso: string;
  /** Rótulo curto para eixos e tooltips */
  label: string;
  /** Timestamp local em ms (meio-dia para não deslocar por fuso) */
  ts: number;
  value: number;
}

export interface DemoMarker {
  key: DemoMarkerKey;
  name: string;
  shortName: string;
  value: number;
  valueDisplay: string;
  unit: string;
  refText: string;
  refLow: number;
  refHigh: number;
  /** Limites de visualização na régua horizontal */
  scaleMin: number;
  scaleMax: number;
  status: MarkerStatus;
  statusLabel: string;
  deltaText: string;
  deltaDirection: 'down' | 'up' | 'stable';
  takeaway: string;
  previousValue: string;
  /** Série histórica (mesmas 5 datas em todos os marcadores para coerência total) */
  series: DemoSeriesPoint[];
}

const ts = (iso: string) => new Date(`${iso}T12:00:00`).getTime();

/** Data fixa de referência da última coleta do exemplo fictício */
export const DEMO_EXAM_META = {
  patientLabel: 'Maria S. (exemplo fictício)',
  examTitle: 'Perfil Lipídico, Glicemia e Vitamina D',
  labLabel: 'Laudo ilustrativo · PDF importado',
  collectionDateIso: '2026-10-14',
  collectionDateLabel: '14/10/2026',
  previousDateLabel: '18/02/2026',
};

export const DEMO_MARKERS: DemoMarker[] = [
  {
    key: 'ldl',
    name: 'Colesterol LDL',
    shortName: 'LDL',
    value: 148,
    valueDisplay: '148',
    unit: 'mg/dL',
    refText: '< 130 mg/dL',
    refLow: 0,
    refHigh: 130,
    scaleMin: 60,
    scaleMax: 190,
    status: 'above',
    statusLabel: 'Acima da ref.',
    deltaText: '-10 mg/dL vs fev/26',
    deltaDirection: 'down',
    previousValue: '158 mg/dL',
    takeaway: 'Caiu de 174 para 148 mg/dL desde jan/25, mas ainda permanece acima da referência de 130 mg/dL.',
    series: [
      { dateIso: '2025-01-16', label: 'Jan/25', ts: ts('2025-01-16'), value: 174 },
      { dateIso: '2025-05-20', label: 'Mai/25', ts: ts('2025-05-20'), value: 168 },
      { dateIso: '2025-09-12', label: 'Set/25', ts: ts('2025-09-12'), value: 162 },
      { dateIso: '2026-02-18', label: 'Fev/26', ts: ts('2026-02-18'), value: 158 },
      { dateIso: '2026-10-14', label: 'Out/26', ts: ts('2026-10-14'), value: 148 },
    ],
  },
  {
    key: 'triglicerideos',
    name: 'Triglicerídeos',
    shortName: 'Triglicerídeos',
    value: 186,
    valueDisplay: '186',
    unit: 'mg/dL',
    refText: '< 150 mg/dL',
    refLow: 0,
    refHigh: 150,
    scaleMin: 70,
    scaleMax: 240,
    status: 'above',
    statusLabel: 'Acima da ref.',
    deltaText: '-24 mg/dL vs fev/26',
    deltaDirection: 'down',
    previousValue: '210 mg/dL',
    takeaway: 'Recuou 24 mg/dL desde fev/26 (de 210 para 186 mg/dL), aproximando-se da faixa desejável (< 150 mg/dL).',
    series: [
      { dateIso: '2025-01-16', label: 'Jan/25', ts: ts('2025-01-16'), value: 228 },
      { dateIso: '2025-05-20', label: 'Mai/25', ts: ts('2025-05-20'), value: 218 },
      { dateIso: '2025-09-12', label: 'Set/25', ts: ts('2025-09-12'), value: 204 },
      { dateIso: '2026-02-18', label: 'Fev/26', ts: ts('2026-02-18'), value: 210 },
      { dateIso: '2026-10-14', label: 'Out/26', ts: ts('2026-10-14'), value: 186 },
    ],
  },
  {
    key: 'glicemia',
    name: 'Glicemia de jejum',
    shortName: 'Glicemia',
    value: 92,
    valueDisplay: '92',
    unit: 'mg/dL',
    refText: '70 a 99 mg/dL',
    refLow: 70,
    refHigh: 99,
    scaleMin: 60,
    scaleMax: 120,
    status: 'normal',
    statusLabel: 'Na faixa',
    deltaText: '-4 mg/dL vs fev/26',
    deltaDirection: 'down',
    previousValue: '96 mg/dL',
    takeaway: 'Manteve-se dentro da faixa de referência (70 a 99 mg/dL), voltando de 101 mg/dL em jan/25 para 92 mg/dL.',
    series: [
      { dateIso: '2025-01-16', label: 'Jan/25', ts: ts('2025-01-16'), value: 101 },
      { dateIso: '2025-05-20', label: 'Mai/25', ts: ts('2025-05-20'), value: 98 },
      { dateIso: '2025-09-12', label: 'Set/25', ts: ts('2025-09-12'), value: 95 },
      { dateIso: '2026-02-18', label: 'Fev/26', ts: ts('2026-02-18'), value: 96 },
      { dateIso: '2026-10-14', label: 'Out/26', ts: ts('2026-10-14'), value: 92 },
    ],
  },
  {
    key: 'vitaminaD',
    name: 'Vitamina D (25-OH)',
    shortName: 'Vitamina D',
    value: 38,
    valueDisplay: '38',
    unit: 'ng/mL',
    refText: '20 a 60 ng/mL',
    refLow: 20,
    refHigh: 60,
    scaleMin: 10,
    scaleMax: 70,
    status: 'normal',
    statusLabel: 'Na faixa',
    deltaText: '+11 ng/mL vs fev/26',
    deltaDirection: 'up',
    previousValue: '27 ng/mL',
    takeaway: 'Subiu de 19 ng/mL em jan/25 para 38 ng/mL em out/26, permanecendo confortavelmente na faixa.',
    series: [
      { dateIso: '2025-01-16', label: 'Jan/25', ts: ts('2025-01-16'), value: 19 },
      { dateIso: '2025-05-20', label: 'Mai/25', ts: ts('2025-05-20'), value: 24 },
      { dateIso: '2025-09-12', label: 'Set/25', ts: ts('2025-09-12'), value: 29 },
      { dateIso: '2026-02-18', label: 'Fev/26', ts: ts('2026-02-18'), value: 27 },
      { dateIso: '2026-10-14', label: 'Out/26', ts: ts('2026-10-14'), value: 38 },
    ],
  },
  {
    key: 'hdl',
    name: 'Colesterol HDL',
    shortName: 'HDL',
    value: 48,
    valueDisplay: '48',
    unit: 'mg/dL',
    refText: '> 40 mg/dL',
    refLow: 40,
    refHigh: 90,
    scaleMin: 25,
    scaleMax: 90,
    status: 'normal',
    statusLabel: 'Na faixa',
    deltaText: '+3 mg/dL vs fev/26',
    deltaDirection: 'up',
    previousValue: '45 mg/dL',
    takeaway: 'Subiu gradualmente de 41 para 48 mg/dL, permanecendo dentro da referência (> 40 mg/dL).',
    series: [
      { dateIso: '2025-01-16', label: 'Jan/25', ts: ts('2025-01-16'), value: 41 },
      { dateIso: '2025-05-20', label: 'Mai/25', ts: ts('2025-05-20'), value: 43 },
      { dateIso: '2025-09-12', label: 'Set/25', ts: ts('2025-09-12'), value: 44 },
      { dateIso: '2026-02-18', label: 'Fev/26', ts: ts('2026-02-18'), value: 45 },
      { dateIso: '2026-10-14', label: 'Out/26', ts: ts('2026-10-14'), value: 48 },
    ],
  },
  {
    key: 'hba1c',
    name: 'Hemoglobina glicada (HbA1c)',
    shortName: 'HbA1c',
    value: 5.5,
    valueDisplay: '5,5',
    unit: '%',
    refText: '< 5,7%',
    refLow: 4.0,
    refHigh: 5.7,
    scaleMin: 4.2,
    scaleMax: 6.5,
    status: 'normal',
    statusLabel: 'Na faixa',
    deltaText: '-0,1% vs fev/26',
    deltaDirection: 'down',
    previousValue: '5,6%',
    takeaway: 'Estável abaixo de 5,7%, acompanhando a melhora da glicemia de jejum.',
    series: [
      { dateIso: '2025-01-16', label: 'Jan/25', ts: ts('2025-01-16'), value: 5.8 },
      { dateIso: '2025-05-20', label: 'Mai/25', ts: ts('2025-05-20'), value: 5.7 },
      { dateIso: '2025-09-12', label: 'Set/25', ts: ts('2025-09-12'), value: 5.6 },
      { dateIso: '2026-02-18', label: 'Fev/26', ts: ts('2026-02-18'), value: 5.6 },
      { dateIso: '2026-10-14', label: 'Out/26', ts: ts('2026-10-14'), value: 5.5 },
    ],
  },
];

export const DEMO_SUMMARY = {
  headline: '2 marcadores acima da referência, com queda em relação ao exame anterior',
  body: 'No laudo de exemplo (14/10/2026), o colesterol LDL (148 mg/dL) e os triglicerídeos (186 mg/dL) ficaram acima da faixa do laboratório, mas ambos caíram frente à coleta de fevereiro. Glicemia (92 mg/dL), HbA1c (5,5%), HDL (48 mg/dL) e Vitamina D (38 ng/mL) estão dentro da faixa.',
  sources: ['SBC (Dislipidemias)', 'SBD (Glicemia)'],
  questionsForDoctor: [
    'Com o LDL em 148 mg/dL e histórico em queda, qual alvo individual faz sentido para o meu perfil?',
    'Quais ajustes de rotina ou alimentação ajudam mais a trazer os triglicerídeos para baixo de 150 mg/dL?',
    'Em quantos meses vale repetir o perfil lipídico para reavaliar a evolução?',
  ],
  disclaimer: 'Exemplo ilustrativo · Conteúdo educativo, não realiza diagnóstico nem substitui consulta médica.',
};

/** Métricas EXCLUSIVAMENTE confirmadas no AndroidManifest.xml + HealthBridge.kt */
export const DEMO_WEARABLE_METRICS = [
  {
    id: 'steps',
    label: 'Passos hoje',
    value: '8.420',
    unit: 'passos',
    note: 'Média 7d: 7.650',
    source: 'Health Connect',
  },
  {
    id: 'hr',
    label: 'Freq. cardíaca',
    value: '62',
    unit: 'bpm',
    note: 'Repouso · máx 138 bpm',
    source: 'Health Connect',
  },
  {
    id: 'kcal',
    label: 'Calorias ativas',
    value: '485',
    unit: 'kcal',
    note: 'Atividade diária',
    source: 'Health Connect',
  },
  {
    id: 'distance',
    label: 'Distância',
    value: '6,1',
    unit: 'km',
    note: 'Caminhada e treino',
    source: 'Health Connect',
  },
] as const;

export function getDemoMarker(key: DemoMarkerKey): DemoMarker {
  return DEMO_MARKERS.find((m) => m.key === key) ?? DEMO_MARKERS[0];
}
