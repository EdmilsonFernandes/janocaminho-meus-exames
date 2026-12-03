// Treinador de Rotina (03/12/26) — bloco de contexto DETERMINÍSTICO do chat. Testes PUROS (sem DB):
// o gate com banco (preferência do dono, tabela ausente) e a injeção na rota estão em
// test/chat-coach.test.ts.
import { describe, it, expect } from 'vitest';
import { COACH_ADDENDUM } from './system';
import { coachFacts, coachContextBlock, COACH_FACTS_MAX_CHARS, type CoachInput } from './coach-context';
import type { RoutineRow } from './trainer-summary';

// Quinta-feira 03/12/2026, 23h30 — a semana do check-in vai da segunda 30/11 ao domingo 06/12; no
// fim do dia, o check-in de hoje ao meio-dia não é "futuro".
const NOW = new Date(2026, 11, 3, 23, 30, 0);
const at = (y: number, mo: number, d: number, h = 12) => new Date(y, mo - 1, d, h);
const ci = (d: Date, minutes: number, kind = 'forca', effort: string | null = 'moderado', pain: string | null = null): RoutineRow =>
  ({ value: minutes, measuredAt: d, note: null, meta: { kind, effort, ...(pain ? { signals: { pain } } : {}), source: 'checkin' } });
const hc = (d: Date, minutes: number): RoutineRow => ({ value: minutes, measuredAt: d, note: 'Health Connect', meta: null });

const input = (over: Partial<CoachInput> = {}): CoachInput => ({
  now: NOW,
  goal: 3,
  pausedUntil: null,
  exercise: [
    hc(at(2026, 11, 30), 60), // o mesmo treino do check-in abaixo: não conta duas vezes
    ci(at(2026, 11, 30), 45, 'forca', 'pesado'),
    ci(at(2026, 12, 1), 30, 'caminhada', 'leve'),
    ci(at(2026, 12, 2), 50, 'forca', 'moderado', 'articular'),
    ci(at(2026, 12, 3), 20, 'forca', 'limite', 'muscular'),
    hc(at(2026, 11, 25), 30), // fora dos 7 dias
    ci(at(2026, 11, 26), 40), // fora dos 7 dias (janela começa em 27/11)
  ],
  weights: [{ value: 80.2, measuredAt: at(2026, 11, 10) }, { value: 79.4, measuredAt: at(2026, 12, 1) }],
  sleeps: [{ value: 400, measuredAt: at(2026, 12, 1) }, { value: 420, measuredAt: at(2026, 12, 2) }],
  ...over,
});

describe('coachFacts — gate', () => {
  it('sem preferência (null), meta fora de 2–5 ou sem dono → null (prompt byte-idêntico)', () => {
    expect(coachFacts(input({ goal: null }))).toBeNull();
    expect(coachFacts(input({ goal: 1 }))).toBeNull();
    expect(coachFacts(input({ goal: 6 }))).toBeNull();
    expect(coachContextBlock(input({ goal: null }))).toBeNull();
  });
});

describe('coachFacts — bloco com os números certos', () => {
  it('meta × semana, treinos de 7 dias (tipo e esforço), peso de 4 semanas, sono de 14 dias e dor', () => {
    const block = coachFacts(input())!;
    expect(block).toContain('ROTINA DE TREINO');
    expect(block).toContain('• Meta: 3 treinos por semana · 4 até hoje nesta semana');
    expect(block).toContain('• Últimos 7 dias: 4 treinos, 2h25 no total · força 3, caminhada 1 · esforço pesado/no limite em 2');
    expect(block).toContain('• Peso em 4 semanas: 80,2 kg (10/11/2026) → 79,4 kg (01/12/2026), variação de −0,8 kg');
    expect(block).toContain('• Sono em 14 dias: média de 6h50 por noite (2 noites)');
    expect(block).toContain('• Dor relatada nos check-ins da semana: articular em 1 dia de treino, muscular em 1 dia de treino');
    expect(block.split('\n')).toHaveLength(6);
  });

  it('semana de pausa aparece (a IA respeita a escolha da pessoa)', () => {
    expect(coachFacts(input({ pausedUntil: at(2026, 12, 10) }))).toContain('· pausa de treino até 10/12/2026');
    // pausa que já passou não aparece
    expect(coachFacts(input({ pausedUntil: at(2026, 11, 1) }))).not.toContain('pausa');
  });

  it('sem dado, a linha diz "sem registro" ou "nenhum treino" (a IA não inventa número)', () => {
    const block = coachFacts(input({ exercise: [], weights: [], sleeps: [] }))!;
    expect(block).toContain('• Meta: 3 treinos por semana · 0 até hoje nesta semana');
    expect(block).toContain('• Últimos 7 dias: nenhum treino registrado');
    expect(block).toContain('• Peso: sem registro nas últimas 4 semanas');
    expect(block).toContain('• Sono: sem registro nos últimos 14 dias');
    expect(block).not.toContain('Dor relatada');
    // Um peso só: mostra o peso, sem variação
    expect(coachFacts(input({ weights: [{ value: 81, measuredAt: at(2026, 11, 20) }] }))).toContain('• Peso: 81,0 kg em 20/11/2026 (sem registro anterior nas 4 semanas)');
  });

  it('singular/plural: 1 treino, 1 noite, 1 dor', () => {
    const block = coachFacts(input({
      exercise: [ci(at(2026, 12, 2), 45, 'cardio', 'leve', 'muscular')],
      weights: [],
      sleeps: [{ value: 300, measuredAt: at(2026, 12, 2) }],
    }))!;
    expect(block).toContain('• Últimos 7 dias: 1 treino, 45min no total · cardio 1');
    expect(block).toContain('(1 noite)');
    expect(block).toContain('muscular em 1 dia de treino');
    expect(block).not.toContain('esforço pesado');
  });

  it('dentro do orçamento do prompt (~250 tokens para os fatos)', () => {
    expect(coachFacts(input())!.length).toBeLessThanOrEqual(COACH_FACTS_MAX_CHARS);
    // tipo fora do catálogo, longos demais (dado corrompido) não estouram o teto: trunca e marca
    const many = [28, 29, 30, 1, 2].map((d, i) => ci(at(2026, d <= 2 ? 12 : 11, d), 30, `${'tipo'.repeat(30)}${i}`, 'leve'));
    const long = coachFacts(input({ exercise: many }))!;
    expect(long.length).toBe(COACH_FACTS_MAX_CHARS);
    expect(long.endsWith('…')).toBe(true);
    expect(long.startsWith('ROTINA DE TREINO')).toBe(true);
  });
});

describe('bloco completo (COACH_ADDENDUM) — regras de saúde, nunca prescrição', () => {
  const full = coachContextBlock(input())!;

  it('facts + regras, na ordem (fatos primeiro, regras fecham o bloco)', () => {
    expect(COACH_ADDENDUM(null)).toBeNull();
    expect(COACH_ADDENDUM('  ')).toBeNull();
    expect(full.startsWith('\nROTINA DE TREINO')).toBe(true);
    expect(full.indexOf('REGRAS DO TREINADOR DE ROTINA')).toBeGreaterThan(full.indexOf('• Sono'));
    expect(full.trimEnd().endsWith('sem julgar "bom/ruim".')).toBe(true);
  });

  it('carrega as travas: sem prescrição (treino/dieta/hormônio/caneta/suplemento), sem liberar/proibir por exame, sem culpa, dor → médico, perguntas no fim', () => {
    expect(full).toMatch(/NUNCA prescreva treino/);
    expect(full).toMatch(/dieta terapêutica restritiva/);
    expect(full).toMatch(/dose\/ciclo de hormônio/);
    expect(full).toMatch(/ajuste de caneta GLP-1/);
    expect(full).toMatch(/dose de suplemento/);
    expect(full).toMatch(/NUNCA libere ou proíba treino com base em exame/);
    expect(full).toMatch(/proibido treinar/);
    expect(full).toMatch(/NUNCA use tom de culpa por dia sem treino — descanso faz parte/);
    expect(full).toMatch(/Dor articular ou aguda, dor no peito ou falta de ar: oriente procurar médico/);
    expect(full).toMatch(/TERMINE com perguntas prontas para levar ao médico ou ao educador físico/);
    expect(full).toMatch(/dor, lesão, hormônio ou emagrecimento rápido/);
  });

  it('o bloco NUNCA traz dose, unidade de remédio, prescrição ou valor de exame', () => {
    const facts = coachFacts(input())!;
    // Nenhuma instrução afirmativa de prescrição; nenhuma unidade de dose.
    expect(facts).not.toMatch(/\b(mg|mcg|UI|ml|mg\/dl)\b/i);
    expect(facts).not.toMatch(/\b(tome|tomar|prescrev|series|carga de|repeticoes|dieta|jejum)\b/i);
    expect(facts).not.toMatch(/\b(CK|TSH|LDL|HDL|hemoglobina|ferritina|creatinina)\b/i);
    expect(facts).not.toMatch(/proibid|liberad|pode treinar|não treine/i);
    // Peso neutro: sem julgamento
    expect(facts).not.toMatch(/bom|ruim|melhor|pior|excelente|preocup/);
    // "prescreva", "libere" e "proíba" só aparecem NEGADOS pelas regras (NUNCA …)
    const afirmativas = full.split('\n').filter((l) => /prescrev|liber|proíb/i.test(l) && !/NUNCA|nunca/i.test(l));
    expect(afirmativas).toEqual([]);
  });
});
