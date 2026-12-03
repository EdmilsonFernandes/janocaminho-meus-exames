// @vitest-environment node
/**
 * TrainerSummarySheet — contrato de render via renderToString (SSR puro, sem jsdom/RTL — mesma
 * convenção do SportsModeCard.test/BodyMap.test). O sheet em si precisa de portal (Base UI Drawer),
 * rede e router; o que se testa aqui são as partes puras: a prévia com o opt-in de exames (começa
 * DESMARCADO; sem marcação a prévia não carrega exame) e o vazio honesto com o caminho para /medicoes.
 */
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';

vi.mock('../../config', () => ({ API_URL: '/api', token: () => 't' }));

import { TrainerSummaryEmpty, TrainerSummaryPanel } from './TrainerSummarySheet';
import type { TrainerSummary } from '../../utils/trainerSummary';

const summary: TrainerSummary = {
  days: 30,
  from: '04/11/2026',
  to: '03/12/2026',
  goal: 3,
  weekDone: 2,
  workouts: { count: 9, byKind: { forca: 5, caminhada: 4 }, byEffort: { moderado: 6, pesado: 3 }, minutes: 430 },
  weight: { first: { kg: 80.2, date: '05/11/2026' }, last: { kg: 79.4, date: '01/12/2026' }, deltaKg: -0.8, trend4w: 'down' },
  bodyComposition: { date: '28/11/2026', weightKg: 79.6, skeletalMuscleKg: 34.5, bodyFatPct: 22.1, fatMassKg: 17.7 },
  sleepAvgMin: 410,
  sleepNights: 12,
  diary: { days: 18, jointPainDays: 2, lowEnergyDays: 3, musclePainDays: 1 },
  markers: [
    { key: 'CREATINO_QUINASE', label: 'CK (creatino quinase)', last: { value: 182, valueText: null, unit: 'U/L', date: '01/12/2026' }, inRange: false, flag: 'HIGH' },
    { key: 'FERRITINA', label: 'Ferritina', last: { value: 48, valueText: null, unit: 'ng/mL', date: '20/11/2026' }, inRange: true, flag: 'NORMAL' },
  ],
};

const render = (el: React.ReactElement) => renderToString(el);
/** Só o miolo da prévia (entre o marcador dela e o bloco de exames). */
const previewOf = (html: string) => html.slice(html.indexOf('data-testid="trainer-summary-preview"'), html.indexOf('Incluir exames'));

describe('TrainerSummaryPanel — prévia + opt-in de exames', () => {
  it('aviso "Nada é enviado sozinho", prévia com o texto e bloco "Incluir exames" COMEÇA DESMARCADO', () => {
    const html = render(<TrainerSummaryPanel summary={summary} copyFn={async () => true} />);
    expect(html).toContain('Nada é enviado sozinho');
    expect(html).toContain('Você copia o texto e envia para quem quiser');
    const preview = previewOf(html);
    expect(preview).toContain('*Resumo de 30 dias · Dr. Exame*');
    expect(preview).toContain('• 9 treinos registrados · meta: 3 por semana (2 até hoje nesta semana)');
    expect(preview).toContain('• Peso: 80,2 kg (05/11/2026) → 79,4 kg (01/12/2026) · variação de −0,8 kg');
    expect(preview).toContain('• Dor articular relatada em 2 dias de treino');
    expect(html).toContain('Incluir exames (opcional)');
    expect(html).toContain('Nenhum selecionado');
    expect(html).toContain('O texto não leva nenhum exame. Marque abaixo só o que quiser incluir.');
    expect((html.match(/role="checkbox"/g) ?? []).length).toBe(2); // um cartão por marcador disponível
    expect(html).not.toContain('aria-checked="true"');
    expect((html.match(/aria-checked="false"/g) ?? []).length).toBe(2);
    expect(html).toContain('Copiar texto');
  });

  it('PRIVACIDADE: a prévia não carrega exame enquanto nada está marcado; a lista opt-in mostra nome, valor e data', () => {
    const html = render(<TrainerSummaryPanel summary={summary} copyFn={async () => true} />);
    const preview = previewOf(html);
    expect(preview).not.toContain('182');
    expect(preview).not.toContain('creatino');
    expect(preview).not.toContain('Ferritina');
    // disponível para marcar — e só
    expect(html).toContain('CK (creatino quinase)');
    expect(html).toContain('182 U/L · exame de 01/12/2026 · fora da faixa do laboratório');
    expect(html).toContain('48 ng/mL · exame de 20/11/2026 · na faixa do laboratório');
  });

  it('sem exames disponíveis, o bloco diz isso e a prévia segue completa', () => {
    const html = render(<TrainerSummaryPanel summary={{ ...summary, markers: [] }} copyFn={async () => true} />);
    expect(html).toContain('Nenhum exame recente para incluir.');
    expect(html).not.toContain('role="checkbox"');
    expect(previewOf(html)).toContain('• Sono: média de 6h50 por noite (12 noites registradas)');
  });
});

describe('TrainerSummaryEmpty — vazio honesto', () => {
  it('diz que nada foi registrado e leva para Medições', () => {
    const html = render(<TrainerSummaryEmpty onGoMeasure={() => undefined} />);
    expect(html).toContain('Nada registrado nos últimos 30 dias');
    expect(html).toContain('Ir para Medições');
    expect(html).not.toContain('Copiar texto');
  });
});
