// Destino do toque na notificação — a regra ÚNICA (pacote shared) que o servidor usa para carimbar a
// rota e o app usa para abrir a tela certa. Pedido do dono em 03/12/26: "quando clica na notificação
// tem que levar pra tela em questão; se falar de exame, levar pra rota do exame; e as outras
// notificações têm que ter um caminho".
import { describe, it, expect } from 'vitest';
import {
  INTERNAL_NOTIFICATION_TYPES,
  isCallNotification,
  isInternalRoute,
  resolveNotificationRoute,
  stampNotificationData,
} from '@meus-exames/shared';

describe('resolveNotificationRoute — rota declarada vale primeiro', () => {
  it('route (nome atual), link e url (nomes antigos) são seguidos', () => {
    expect(resolveNotificationRoute({ type: 'manual_push', data: { type: 'manual_push', route: '/canetas-doses' } })).toBe('/canetas-doses');
    expect(resolveNotificationRoute({ data: { type: 'plan_expiry', link: '/planos' } })).toBe('/planos');
    expect(resolveNotificationRoute({ data: { type: 'doctor_question', url: '/perguntas' } })).toBe('/perguntas');
  });

  it('rota de outro site ou malformada é ignorada (ninguém manda o app para fora dele)', () => {
    expect(isInternalRoute('//evil.com')).toBe(false);
    expect(isInternalRoute('https://evil.com')).toBe(false);
    expect(isInternalRoute('javascript:alert(1)')).toBe(false);
    expect(isInternalRoute('/exams/e1/show?x=1&y=2')).toBe(true);
    expect(isInternalRoute('/')).toBe(true);
    // Com `route` inválido cai na regra do tipo, não no valor recebido.
    expect(resolveNotificationRoute({ data: { type: 'exam_ready', examId: 'e1', route: '//evil.com' } })).toBe('/exams/e1/show');
  });
});

describe('resolveNotificationRoute — cada tipo tem um caminho', () => {
  const r = (type: string, data: Record<string, unknown> = {}) => resolveNotificationRoute({ type, data: { type, ...data } });

  it('tudo que fala de exame abre o exame', () => {
    expect(r('exam_ready', { examId: 'e9', patientId: 'p1' })).toBe('/exams/e9/show');
    expect(r('retest', { examId: 'e9', patientId: 'p1' })).toBe('/exams/e9/show');
    expect(r('share_exam_prompt', { examId: 'e9', shareId: 's1' })).toBe('/exams/e9/show');
    expect(r('alert', { examId: 'e9', patientId: 'p1', nameCanonical: 'GLICEMIA' })).toBe('/exams/e9/show');
    expect(r('tipo-que-o-app-nao-conhece', { examId: 'e9' })).toBe('/exams/e9/show'); // desconhecido, mas com exame
  });

  it('alerta sem exame identificado abre os valores alterados', () => {
    expect(r('alert', { examId: '', patientId: 'p1' })).toBe('/alterados');
    expect(r('trend')).toBe('/alterados');
  });

  it('alerta e dica com guia de alimentação abrem a alimentação no paciente do aviso', () => {
    expect(r('alert', { screen: 'alimentacao', patientId: 'p-dep', examId: 'e1' })).toBe('/alimentacao?paciente=p-dep');
    expect(r('tip', { screen: 'alimentacao' })).toBe('/alimentacao');
  });

  it('dica semanal abre a tela do tema dela (antes não ia a lugar nenhum)', () => {
    expect(r('tip', { theme: 'hormonal' })).toBe('/radar-hormonal');
    expect(r('tip', { theme: 'melhora' })).toBe('/evolucao');
    expect(r('tip', { theme: 'atencao' })).toBe('/alterados');
    expect(r('tip', { theme: 'mente' })).toBe('/saude-mental');
    expect(r('tip', { theme: 'exame-velho' })).toBe('/exams');
    expect(r('tip', { theme: 'rotina' })).toBe('/lembretes');
    expect(r('tip')).toBe('/relatorio'); // sem tema: o panorama da saúde
  });

  it('chamada de teleconsulta abre a sala; avisos sobre a consulta abrem as consultas', () => {
    expect(r('teleconsulta', { reminderId: 'r1' })).toBe('/teleconsulta/r1');
    expect(r('teleconsulta', { reminderId: 'r1', call: '1', screen: 'alimentacao' })).toBe('/teleconsulta/r1'); // chamada vence tudo
    expect(r('teleconsulta_update', { reminderId: 'r1' })).toBe('/consultas');
    expect(r('teleconsulta_transcript', { reminderId: 'r1' })).toBe('/consultas');
    expect(r('teleconsulta-queue')).toBe('/consultas');
  });

  it('lembrete abre a agenda no paciente do lembrete (dependente ou titular)', () => {
    expect(r('reminder', { reminderId: 'r1', patientId: 'p-dep' })).toBe('/lembretes?paciente=p-dep');
    expect(r('reminder', { reminderId: 'r1' })).toBe('/lembretes');
    expect(r('collection_checklist', { patientId: 'p-dep' })).toBe('/lembretes?paciente=p-dep');
    expect(r('info', { examRequestId: 'x1', patientId: 'p2' })).toBe('/lembretes?paciente=p2'); // pedido do médico
  });

  it('avisos de atividade, plano, pagamento, conta, créditos e suporte', () => {
    expect(r('first_exam')).toBe('/exams/create');
    expect(r('activity_goal')).toBe('/evolucao');
    expect(r('activity_drop')).toBe('/evolucao');
    expect(r('streak7')).toBe('/');
    expect(r('plan_expiry')).toBe('/planos');
    expect(r('pix_expired')).toBe('/planos');
    expect(r('email_upload_no_credits')).toBe('/planos');
    expect(r('api_access')).toBe('/api');
    expect(r('ticket', { ticketId: 't1' })).toBe('/suporte/t1');
    expect(r('doctor_question')).toBe('/perguntas');
    expect(r('achievement')).toBe('/conquistas');
    expect(r('referral')).toBe('/indique');
    expect(r('bonus')).toBe('/');
    expect(r('cross_insight', { insight_id: 'i1' })).toBe('/notificacoes');
  });

  it('tipo desconhecido sem pistas: não inventa destino', () => {
    expect(r('coisa_nova')).toBeNull();
  });
});

describe('isCallNotification — só chamada de verdade toca campainha', () => {
  it('o médico está chamando (call:1) é chamada; estorno, cancelamento e transcrição não são', () => {
    expect(isCallNotification({ type: 'teleconsulta', data: { type: 'teleconsulta', reminderId: 'r1', call: '1' } })).toBe(true);
    expect(isCallNotification({ data: { type: 'teleconsulta_update', reminderId: 'r1' } })).toBe(false);
    expect(isCallNotification({ data: { type: 'teleconsulta_transcript', reminderId: 'r1' } })).toBe(false);
    expect(isCallNotification(null)).toBe(false);
  });
});

describe('stampNotificationData — o que o servidor carimba', () => {
  it('grava o destino em route e repete em link (os app já instalados só leem link)', () => {
    const out = stampNotificationData({ type: 'activity_goal', route: '/evolucao' });
    expect(out).toEqual({ type: 'activity_goal', route: '/evolucao', link: '/evolucao' });
  });

  it('quando o destino não vem, calcula pelo tipo — igual para a notificação gravada e para o push', () => {
    expect(stampNotificationData({ type: 'exam_ready', examId: 'e1', patientId: 'p1' })).toEqual({
      type: 'exam_ready', examId: 'e1', patientId: 'p1', route: '/exams/e1/show', link: '/exams/e1/show',
    });
    expect(stampNotificationData({ type: 'first_exam', route: '/exams/create' }).link).toBe('/exams/create');
  });

  it('sem tipo usa o tipo da notificação (registro gravado direto no banco) e, se nada, "push"', () => {
    expect(stampNotificationData({ badgeId: 'b1' }, 'achievement')).toMatchObject({ type: 'achievement', route: '/conquistas', link: '/conquistas' });
    expect(stampNotificationData(undefined, 'bonus')).toMatchObject({ type: 'bonus', route: '/', link: '/' });
    expect(stampNotificationData()).toMatchObject({ type: 'push', route: '/notificacoes', link: '/notificacoes' });
  });

  it('não mexe no objeto recebido e descarta destino de outro site', () => {
    const dado = { type: 'manual_push', route: '//evil.com' };
    const out = stampNotificationData(dado);
    expect(dado).toEqual({ type: 'manual_push', route: '//evil.com' });
    expect(out.route).toBe('/notificacoes');
    expect(out.link).toBe('/notificacoes');
  });

  it('registro interno do servidor não é aviso para a pessoa', () => {
    expect([...INTERNAL_NOTIFICATION_TYPES]).toEqual(expect.arrayContaining(['audit', 'first_exam_deferred']));
    expect(resolveNotificationRoute({ type: 'audit', data: {} })).toBeNull();
  });
});
