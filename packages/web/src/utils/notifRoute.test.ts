// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isCallNotification, notifRoute } from './notifRoute';

describe('destino do toque na notificação', () => {
  it('push que sugere alimentação abre a tela de alimentação no paciente do aviso', () => {
    expect(notifRoute({ type: 'alert', data: { screen: 'alimentacao', patientId: 'p1', examId: 'e1' } })).toBe('/alimentacao?paciente=p1');
    expect(notifRoute({ type: 'tip', data: { screen: 'alimentacao' } })).toBe('/alimentacao');
  });
  it('alerta sem sugestão de alimentação continua abrindo o exame', () => {
    expect(notifRoute({ type: 'alert', data: { examId: 'e1', patientId: 'p1' } })).toBe('/exams/e1/show');
  });
  it('chamada de teleconsulta continua com prioridade', () => {
    expect(notifRoute({ data: { type: 'teleconsulta', reminderId: 'r1', screen: 'alimentacao' } })).toBe('/teleconsulta/r1');
  });
  it('lembrete de dependente abre a agenda já no paciente do lembrete; sem paciente, na agenda de sempre', () => {
    expect(notifRoute({ type: 'reminder', data: { type: 'reminder', reminderId: 'r1', patientId: 'p-dep' } })).toBe('/lembretes?paciente=p-dep');
    expect(notifRoute({ type: 'reminder', data: { type: 'reminder', reminderId: 'r1' } })).toBe('/lembretes');
  });
});

describe('03/12/26 — cada notificação abre a tela de que ela fala', () => {
  // O toque no push do celular chega só com `data` (sem tipo na raiz): era onde mais falhava.
  const push = (data: Record<string, unknown>) => notifRoute({ data });

  it('rota que o servidor carimba é seguida (route; link e url são os nomes antigos)', () => {
    expect(push({ type: 'manual_push', route: '/canetas-doses' })).toBe('/canetas-doses');
    expect(push({ type: 'activity_goal', route: '/evolucao' })).toBe('/evolucao');
    expect(push({ type: 'plan_expiry', link: '/planos' })).toBe('/planos');
    expect(push({ type: 'doctor_question', url: '/perguntas' })).toBe('/perguntas');
  });

  it('sem rota carimbada (notificações antigas), o tipo diz a tela', () => {
    expect(push({ type: 'exam_ready', examId: 'e9', patientId: 'p1' })).toBe('/exams/e9/show');
    expect(push({ type: 'retest', examId: 'e9', patientId: 'p1' })).toBe('/exams/e9/show');
    expect(push({ type: 'first_exam', })).toBe('/exams/create');
    expect(push({ type: 'email_upload_no_credits' })).toBe('/planos');
    expect(push({ type: 'pix_expired' })).toBe('/planos');
    expect(push({ type: 'reminder', reminderId: 'r1', patientId: 'p-dep' })).toBe('/lembretes?paciente=p-dep');
    expect(push({ type: 'alert' })).toBe('/alterados');
    expect(push({ type: 'tip', theme: 'hormonal' })).toBe('/radar-hormonal');
    expect(push({ type: 'teleconsulta-queue' })).toBe('/consultas');
    expect(push({ type: 'teleconsulta_update', reminderId: 'r1' })).toBe('/consultas');
    expect(push({ type: 'api_access' })).toBe('/api');
    expect(push({ type: 'ticket', ticketId: 't1' })).toBe('/suporte/t1');
    expect(push({ type: 'referral' })).toBe('/indique');
  });

  it('notificações da central vêm com tipo na raiz: mesmo destino', () => {
    expect(notifRoute({ type: 'achievement', data: { badgeId: 'b1' } })).toBe('/conquistas');
    expect(notifRoute({ type: 'monthly_digest', data: { month: '2026-11' } })).toBe('/relatorio');
    expect(notifRoute({ type: 'bonus' })).toBe('/');
    expect(notifRoute({ type: 'exam_ready', data: { examId: 'e9' } })).toBe('/exams/e9/show');
  });

  it('cruzamento clínico leva à central (a folha abre por cima)', () => {
    expect(notifRoute({ type: 'push', data: { type: 'cross_insight', insight_id: 'i1' } })).toBe('/notificacoes');
  });

  it('notificação antiga sem tipo nem rota: o texto ainda diz de onde vem; sem pista, não inventa', () => {
    expect(notifRoute({ title: 'Seu PIX expirou', body: 'Toque para gerar um novo.' })).toBe('/carteira');
    expect(notifRoute({ title: 'Indique e ganhe', body: '…' })).toBe('/indique');
    expect(notifRoute({ title: 'Aviso', body: 'Texto solto.' })).toBeNull();
    expect(notifRoute(null)).toBeNull();
  });

  it('destino de outro site nunca é seguido', () => {
    expect(push({ type: 'manual_push', route: '//evil.com' })).toBeNull();
    expect(push({ type: 'manual_push', link: 'https://evil.com' })).toBeNull();
  });

  it('só a chamada de verdade (médico chamando) conta como ligação', () => {
    expect(isCallNotification({ type: 'teleconsulta', data: { type: 'teleconsulta', reminderId: 'r1', call: '1' } })).toBe(true);
    expect(isCallNotification({ type: 'teleconsulta', data: { type: 'teleconsulta', reminderId: 'r1' } })).toBe(false);
    expect(isCallNotification({ type: 'teleconsulta_update', data: { type: 'teleconsulta_update', reminderId: 'r1' } })).toBe(false);
    expect(isCallNotification({ type: 'teleconsulta_transcript', data: { type: 'teleconsulta_transcript', reminderId: 'r1' } })).toBe(false);
  });
});
