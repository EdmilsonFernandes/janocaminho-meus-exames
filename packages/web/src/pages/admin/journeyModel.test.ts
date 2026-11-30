import { describe, it, expect } from 'vitest';
import { agoDay, exitScreens, fmtDuration, funnelProgress, sessionMs, stageLabel, type JourneyDay } from './journeyModel';

describe('journeyModel', () => {
  it('fmtDuration: não medido é "—", nunca "0 min"', () => {
    expect(fmtDuration(null)).toBe('—');
    expect(fmtDuration(undefined)).toBe('—');
    expect(fmtDuration(40_000)).toBe('40 s');
    expect(fmtDuration(70_000)).toBe('1 min 10 s');
    expect(fmtDuration(120_000)).toBe('2 min');
    expect(fmtDuration(65 * 60_000)).toBe('1 h 5 min');
  });

  it('agoDay', () => {
    const now = Date.parse('2026-11-30T15:00:00');
    expect(agoDay('2026-11-30', now)).toBe('hoje');
    expect(agoDay('2026-11-29', now)).toBe('ontem');
    expect(agoDay('2026-11-27', now)).toBe('há 3 dias');
    expect(agoDay(null, now)).toBe('—');
  });

  it('exitScreens conta a última tela de cada sessão; sessionMs soma', () => {
    const days: JourneyDay[] = [{
      day: '2026-11-28', screenCounts: [], events: [],
      sessions: [
        { sessionId: 'a', start: '', end: '', platform: 'android', screens: [{ screen: '/', at: '', ms: 40_000 }, { screen: '/planos', at: '', ms: 8_000 }] },
        { sessionId: 'b', start: '', end: '', platform: 'android', screens: [{ screen: '/planos', at: '', ms: 5_000 }] },
        { sessionId: 'c', start: '', end: '', platform: 'web', screens: [{ screen: '/exams', at: '', ms: 1_000 }] },
      ],
    }];
    expect(exitScreens(days)).toEqual([{ screen: '/planos', count: 2 }, { screen: '/exams', count: 1 }]);
    expect(sessionMs(days[0].sessions[0])).toBe(48_000);
  });

  it('funnelProgress e stageLabel', () => {
    expect(funnelProgress([{ at: 'x' }, { at: 'y' }, { at: null }, { at: null }])).toEqual({ reached: 1, stoppedAt: 2 });
    expect(funnelProgress([{ at: 'x' }])).toEqual({ reached: 0, stoppedAt: null });
    expect(stageLabel('firstExam')).toBe('1º exame');
    expect(stageLabel('novo')).toBe('novo');
    expect(stageLabel(null)).toBe('—');
  });
});
