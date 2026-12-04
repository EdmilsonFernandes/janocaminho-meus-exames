// @vitest-environment node
/**
 * Aba Pacientes do médico (04/12/26): triagem, protocolo deduzido do perfil, busca em vários
 * campos e ordenação por prioridade clínica.
 */
import { describe, expect, it } from 'vitest';
import {
  matchesFilter, matchesQuery, patientTriage, pendingText, protocolHints, shortAgo, sortPatients, triagePills,
  type PatientRow,
} from './doctorPatients';

const NOW = new Date('2026-12-04T15:00:00').getTime();
const DAY = 86_400_000;
const iso = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();

const p = (id: string, over: Partial<PatientRow> = {}): PatientRow => ({
  shareId: `s-${id}`,
  patient: { id, fullName: id, clinicalProfile: '' },
  examsCount: 4,
  lastExamAt: iso(20),
  openQuestions: 0,
  hasAlerts: false,
  maxPriority: null,
  convenio: null,
  code: `#${id.toUpperCase().slice(-4)}`,
  ...over,
});
const triage = (x: PatientRow) => patientTriage(x, NOW);

describe('protocolo deduzido do perfil clínico', () => {
  it('reconhece GLP-1, pós-bariátrica e hormonal em texto livre com acento e caixa variada', () => {
    expect(protocolHints('Uso de Ozempic desde março')).toEqual(['glp1']);
    expect(protocolHints('Gastroplastia (bypass gástrico) em 2023')).toEqual(['bariatric']);
    expect(protocolHints('Menopausa, reposição com estradiol')).toEqual(['hormonal']);
    expect(protocolHints('TRT + tirzepatida; pós-bariátrica')).toEqual(['glp1', 'bariatric', 'hormonal']);
  });

  it('não inventa protocolo: perfil vazio ou sem relação → nenhum', () => {
    expect(protocolHints('')).toEqual([]);
    expect(protocolHints(null)).toEqual([]);
    expect(protocolHints('Hipertensão e diabetes tipo 2')).toEqual([]);
    // "reposição" de vitamina não é reposição hormonal
    expect(protocolHints('Reposição de vitamina D')).toEqual([]);
  });
});

describe('triagem (bolinha da lista)', () => {
  it('crítico = alerta de prioridade alta → vermelha; alerta ou dúvida → âmbar; em dia → verde', () => {
    expect(triage(p('a', { hasAlerts: true, maxPriority: 'importante' })).dot).toBe('red');
    expect(triage(p('b', { hasAlerts: true, maxPriority: 'moderada' })).dot).toBe('amber');
    expect(triage(p('c', { openQuestions: 2 })).dot).toBe('amber');
    expect(triage(p('d')).dot).toBe('green');
  });

  it('renovar = sem exames compartilhados ou último exame há mais de 1 ano (sem alerta)', () => {
    expect(triage(p('a', { examsCount: 0, lastExamAt: null })).stale).toBe(true);
    expect(triage(p('b', { lastExamAt: iso(400) })).stale).toBe(true);
    expect(triage(p('c', { lastExamAt: iso(400), hasAlerts: true })).stale).toBe(false);
    expect(triage(p('d')).stale).toBe(false);
  });

  it('texto da pendência: do mais forte para o mais fraco; em dia fica vazio', () => {
    expect(pendingText(triage(p('a', { hasAlerts: true, maxPriority: 'importante', openQuestions: 2 })))).toBe('Fora da faixa · alta · 2 dúvidas');
    expect(pendingText(triage(p('b', { openQuestions: 1 })))).toBe('1 dúvida');
    expect(pendingText(triage(p('c', { examsCount: 0, lastExamAt: null })))).toBe('');
    expect(shortAgo(iso(2), NOW)).toBe('há 2d');
  });
});

describe('busca em vários campos', () => {
  it('acha por nome sem acento, código, convênio, condição do perfil e protocolo', () => {
    const maria = p('maria', { patient: { id: 'maria', fullName: 'Maria José da Conceição', clinicalProfile: 'Pós-bariátrica; usa Mounjaro' }, convenio: 'Unimed Nacional' });
    const t = triage(maria);
    expect(matchesQuery(maria, t, 'jose da conceicao')).toBe(true);
    expect(matchesQuery(maria, t, 'unimed')).toBe(true);
    expect(matchesQuery(maria, t, 'glp-1')).toBe(true);
    expect(matchesQuery(maria, t, 'bariatrica')).toBe(true);
    expect(matchesQuery(maria, t, maria.code!)).toBe(true);
    expect(matchesQuery(maria, t, 'ana')).toBe(false);
    expect(matchesQuery(maria, t, '   ')).toBe(true);
  });
});

describe('ordenação', () => {
  it('prioridade clínica: crítico com dúvida → alerta → dúvida → renovar → em dia', () => {
    const list = [
      p('em-dia'),
      p('renovar', { examsCount: 0, lastExamAt: null }),
      p('duvida', { openQuestions: 1 }),
      p('alerta', { hasAlerts: true }),
      p('critico', { hasAlerts: true, maxPriority: 'importante' }),
      p('critico-duvida', { hasAlerts: true, maxPriority: 'importante', openQuestions: 1 }),
    ];
    expect(sortPatients(list, 'priority', triage).map((x) => x.patient!.id)).toEqual(['critico-duvida', 'critico', 'alerta', 'duvida', 'renovar', 'em-dia']);
  });

  it('atividade recente = último exame mais novo primeiro; A–Z ignora acento e junta "da"', () => {
    const list = [p('Zeca', { lastExamAt: iso(30) }), p('Álvaro', { patient: { id: 'Álvaro', fullName: 'Álvaro' }, lastExamAt: iso(1) }), p('ana', { lastExamAt: iso(10) })];
    expect(sortPatients(list, 'recent', triage).map((x) => x.patient!.id)).toEqual(['Álvaro', 'ana', 'Zeca']);
    expect(sortPatients(list, 'az', triage).map((x) => x.patient!.id)).toEqual(['Álvaro', 'ana', 'Zeca']);
  });

  it('pílulas: Todos sempre; as outras só quando contam ao menos 1', () => {
    const list = [p('a', { hasAlerts: true, maxPriority: 'importante', openQuestions: 1 }), p('b', { patient: { id: 'b', fullName: 'b', clinicalProfile: 'usa Wegovy' } }), p('c')];
    expect(triagePills(list.map(triage), list.length).map((x) => `${x.label} (${x.count})`)).toEqual(['Todos (3)', 'Críticos (1)', 'Alertas (1)', 'Dúvidas (1)', 'GLP-1 (1)']);
    expect(matchesFilter(triage(list[0]), 'critical')).toBe(true);
    expect(matchesFilter(triage(list[1]), 'glp1')).toBe(true);
    expect(matchesFilter(triage(list[2]), 'stale')).toBe(false);
  });
});
