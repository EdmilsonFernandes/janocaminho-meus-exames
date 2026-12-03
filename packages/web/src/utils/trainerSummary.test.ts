// @vitest-environment node
/**
 * Texto do "Resumo de 30 dias" (frente COACH, 03/12/26). O texto nasce NO CELULAR a partir do payload
 * — e exame só entra com marcação explícita. Aqui: formato de WhatsApp, números certos, peso neutro e
 * a garantia de privacidade (nada de exame sem opt-in).
 */
import { describe, expect, it, vi } from 'vitest';
import { fetchTrainerSummary, formatTrainerSummaryText, hasRoutineData, markerValueText, selectedMarkerCount, type TrainerSummary } from './trainerSummary';

vi.mock('../config', () => ({ API_URL: '/api', token: () => 'tok' }));

const summary: TrainerSummary = {
  days: 30,
  from: '04/11/2026',
  to: '03/12/2026',
  goal: 3,
  weekDone: 2,
  workouts: { count: 9, byKind: { forca: 5, caminhada: 3, cardio: 1 }, byEffort: { leve: 2, moderado: 4, pesado: 3 }, minutes: 430 },
  weight: { first: { kg: 80.2, date: '05/11/2026' }, last: { kg: 79.4, date: '01/12/2026' }, deltaKg: -0.8, trend4w: 'down' },
  bodyComposition: { date: '28/11/2026', weightKg: 79.6, skeletalMuscleKg: 34.5, bodyFatPct: 22.1, fatMassKg: 17.7 },
  sleepAvgMin: 410,
  sleepNights: 12,
  diary: { days: 18, jointPainDays: 2, lowEnergyDays: 3, musclePainDays: 1 },
  markers: [
    { key: 'CREATINO_QUINASE', label: 'CK (creatino quinase)', last: { value: 182, valueText: null, unit: 'U/L', date: '01/12/2026' }, inRange: false, flag: 'HIGH' },
    { key: 'FERRITINA', label: 'Ferritina', last: { value: 48, valueText: null, unit: 'ng/mL', date: '20/11/2026' }, inRange: true, flag: 'NORMAL' },
    { key: 'PCR', label: 'Proteína C reativa', last: { value: null, valueText: '< 0,5', unit: 'mg/L', date: '20/11/2026' }, inRange: false, flag: 'UNKNOWN' },
  ],
};

describe('formatTrainerSummaryText — formato de WhatsApp', () => {
  const text = formatTrainerSummaryText(summary, []);

  it('cabeçalho "Resumo de 30 dias · Dr. Exame", período e rodapé educativo', () => {
    expect(text.startsWith('*Resumo de 30 dias · Dr. Exame*\n_período: 04/11/2026 a 03/12/2026_')).toBe(true);
    expect(text.trimEnd().endsWith('converse com médico, educador físico ou nutricionista._')).toBe(true);
    expect(text).toContain('não é avaliação médica nem prescrição de treino ou dieta');
  });

  it('treinos da semana × meta, por tipo, por esforço e duração', () => {
    expect(text).toContain('• 9 treinos registrados · meta: 3 por semana (2 até hoje nesta semana)');
    expect(text).toContain('• Por tipo: força 5, caminhada 3, cardio 1');
    expect(text).toContain('• Esforço: leve 2, moderado 4, pesado 3');
    expect(text).toContain('• Duração: 7h10 no total (48 min por treino, em média)');
  });

  it('peso e composição: fato com data, sem julgamento de bom/ruim', () => {
    expect(text).toContain('• Peso: 80,2 kg (05/11/2026) → 79,4 kg (01/12/2026) · variação de −0,8 kg');
    expect(text).toContain('• Composição corporal (28/11/2026): 22,1% de gordura · 34,5 kg de músculo esquelético · 17,7 kg de massa gorda');
    expect(text).not.toMatch(/bom|ruim|melhor|pior|preocup|excelente/i);
  });

  it('sono, energia e alertas de dor (educativo: nunca "pode/não pode treinar")', () => {
    expect(text).toContain('• Sono: média de 6h50 por noite (12 noites registradas)');
    expect(text).toContain('• Diário: 18 dias preenchidos · 3 com energia baixa');
    expect(text).toContain('• Dor articular relatada em 2 dias de treino — vale mencionar ao médico ou ao educador físico');
    expect(text).toContain('• Dor muscular relatada em 1 dia de treino');
    expect(text).not.toMatch(/pode treinar|não treine|proibid|liberad/i);
  });

  it('sem dado, o texto diz "sem registro" (nunca inventa número)', () => {
    const vazio = formatTrainerSummaryText({ ...summary, workouts: { count: 0, byKind: {}, byEffort: {}, minutes: 0 }, weight: {}, bodyComposition: undefined, sleepAvgMin: undefined, diary: { days: 0, jointPainDays: 0, lowEnergyDays: 0 }, markers: [] }, []);
    expect(vazio).toContain('• 0 treinos registrados · meta: 3 por semana (2 até hoje nesta semana)');
    expect(vazio).not.toContain('Duração:');
    expect(vazio).toContain('• Peso: sem registro no período');
    expect(vazio).not.toContain('Composição corporal');
    expect(vazio).toContain('• Sono: sem registro no período');
    expect(vazio).toContain('• Diário: não preenchido no período');
    expect(vazio).not.toContain('*Alertas*');
    expect(vazio).not.toContain('*Exames*');
  });

  it('sem meta de treino, o texto não fala de meta; 1 treino no singular', () => {
    const um = formatTrainerSummaryText({ ...summary, goal: null, weekDone: 1, workouts: { count: 1, byKind: { atividade: 1 }, byEffort: {}, minutes: 45 }, diary: { days: 1, jointPainDays: 1, lowEnergyDays: 1 } }, []);
    expect(um).toContain('• 1 treino registrado');
    expect(um).not.toContain('meta:');
    expect(um).toContain('• Por tipo: atividade do relógio 1');
    expect(um).toContain('• Duração: 45 min no total (45 min por treino, em média)');
    expect(um).toContain('• Diário: 1 dia preenchido · 1 com energia baixa');
    expect(um).toContain('• Dor articular relatada em 1 dia de treino');
  });

  it('peso único (sem variação) e variação positiva com sinal', () => {
    expect(formatTrainerSummaryText({ ...summary, weight: { last: { kg: 80, date: '01/12/2026' } } }, [])).toContain('• Peso: 80 kg (01/12/2026)');
    expect(formatTrainerSummaryText({ ...summary, weight: { first: { kg: 78.1, date: '05/11/2026' }, last: { kg: 79.3, date: '01/12/2026' }, deltaKg: 1.2, trend4w: 'up' } }, [])).toContain('variação de +1,2 kg');
  });
});

describe('formatTrainerSummaryText — exames só por opt-in', () => {
  it('NADA marcado → o texto não tem seção de exames nem qualquer nome/valor/data de exame', () => {
    const text = formatTrainerSummaryText(summary, []);
    expect(text).not.toContain('*Exames*');
    for (const needle of ['182', 'CK', 'creatino', 'Ferritina', '48 ng', '0,5', 'Proteína C', '01/12/2026) —']) {
      // 01/12/2026 também é a data do último peso: o teste é pelo trecho completo da linha de exame
      if (needle === '01/12/2026) —') { expect(text).not.toContain('U/L (01/12/2026)'); continue; }
      expect(text).not.toContain(needle);
    }
    expect(selectedMarkerCount(summary, [])).toBe(0);
  });

  it('marcado → só o marcador marcado entra (nome, valor, unidade, data e leitura neutra do laudo)', () => {
    const text = formatTrainerSummaryText(summary, ['CREATINO_QUINASE']);
    expect(text).toContain('*Exames*\n• CK (creatino quinase): 182 U/L (01/12/2026) — fora da faixa do laboratório');
    expect(text).not.toContain('Ferritina');
    expect(text).not.toContain('Proteína C');
    expect(selectedMarkerCount(summary, ['CREATINO_QUINASE'])).toBe(1);
    // na faixa / sem faixa de referência: nunca "normal" como diagnóstico
    const dois = formatTrainerSummaryText(summary, ['CREATINO_QUINASE', 'FERRITINA', 'PCR']);
    expect(dois).toContain('• Ferritina: 48 ng/mL (20/11/2026) — na faixa do laboratório');
    expect(dois).toContain('• Proteína C reativa: < 0,5 mg/L (20/11/2026) — sem faixa de referência');
    expect(dois).not.toMatch(/\bnormal\b/i);
    expect(selectedMarkerCount(summary, ['CREATINO_QUINASE', 'FERRITINA', 'PCR'])).toBe(3);
  });

  it('chave fora da lista de disponíveis é ignorada (não dá para incluir o que não foi oferecido)', () => {
    const text = formatTrainerSummaryText(summary, ['PSA', 'TSH', 'nao-existe']);
    expect(text).not.toContain('*Exames*');
    expect(selectedMarkerCount(summary, ['PSA'])).toBe(0);
  });

  it('valor em texto do laudo é preservado', () => {
    expect(markerValueText(summary.markers[2])).toBe('< 0,5 mg/L');
    expect(markerValueText(summary.markers[0])).toBe('182 U/L');
  });
});

describe('hasRoutineData e fetchTrainerSummary', () => {
  it('vazio honesto: sem treino E sem peso → false', () => {
    expect(hasRoutineData(summary)).toBe(true);
    expect(hasRoutineData({ ...summary, workouts: { count: 0, byKind: {}, byEffort: {}, minutes: 0 }, weight: {} })).toBe(false);
    expect(hasRoutineData({ ...summary, workouts: { count: 0, byKind: {}, byEffort: {}, minutes: 0 } })).toBe(true); // tem peso
  });

  it('busca GET /api/trainer-summary?patientId= com o token; sem conexão e erro viram exceção', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const ok: typeof fetch = async (url, init) => { calls.push({ url: String(url), init: init ?? {} }); return new Response(JSON.stringify(summary), { status: 200 }); };
    expect(await fetchTrainerSummary('p1', ok)).toEqual(summary);
    expect(calls[0].url).toBe('/api/trainer-summary?patientId=p1');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect((await fetchTrainerSummary(null, async () => new Response(JSON.stringify(summary)))).days).toBe(30);

    const semRede: typeof fetch = async () => { throw new TypeError('fetch failed'); };
    await expect(fetchTrainerSummary('p1', semRede)).rejects.toThrow('network');
    const fora: typeof fetch = async () => new Response('{}', { status: 404 });
    await expect(fetchTrainerSummary('p1', fora)).rejects.toThrow('404');
  });
});
