// "Adicionar ao calendário" (02/12/26) — as partes PURAS: arquivo .ics, link do Google Agenda,
// faixa do evento e alertas. O caminho nativo (ponte do APK) e o download não rodam no vitest.
//
// Fuso: o CI roda em UTC e a máquina local em Brasília. Datas com HORA são montadas em UTC
// (Date.UTC) e datas de DIA INTEIRO no meio-dia LOCAL — as duas ficam certas em qualquer fuso.
import { describe, it, expect } from 'vitest';
import { addToCalendar, alertMinutes, eventRange, googleCalendarUrl, icsDay, icsEscape, icsUtc, toIcs } from './addToCalendar';

// 15/12/2026 12:00 UTC e 13:00 UTC.
const NOVE = new Date(Date.UTC(2026, 11, 15, 12, 0, 0));
const DEZ = new Date(Date.UTC(2026, 11, 15, 13, 0, 0));
// 15/12/2026 ao meio-dia da data local.
const DIA = new Date(2026, 11, 15, 12, 0, 0);

describe('addToCalendar — formato de data', () => {
  it('data e hora em UTC (20261215T120000Z) e dia inteiro pela data local (20261215)', () => {
    expect(icsUtc(NOVE)).toBe('20261215T120000Z');
    expect(icsDay(DIA)).toBe('20261215');
  });

  it('evento com hora: começa e termina nas horas dadas; sem fim, dura 30 minutos', () => {
    expect(eventRange({ title: 'x', start: NOVE, end: DEZ })).toEqual({ begin: NOVE.getTime(), end: DEZ.getTime() });
    expect(eventRange({ title: 'x', start: NOVE })).toEqual({ begin: NOVE.getTime(), end: NOVE.getTime() + 30 * 60_000 });
  });

  it('dia inteiro (ponte do APK): da meia-noite UTC à seguinte — 24h em qualquer fuso', () => {
    const r = eventRange({ title: 'x', start: DIA, allDay: true });
    expect(r.end - r.begin).toBe(24 * 60 * 60 * 1000);
    expect(icsUtc(new Date(r.begin))).toBe('20261215T000000Z');
  });
});

describe('addToCalendar — alertas', () => {
  it('padrão: 1 dia e 1 hora antes, do mais distante para o mais perto, sem repetir e no máximo 3', () => {
    expect(alertMinutes({ title: 'x', start: NOVE })).toEqual([1440, 60]);
    expect(alertMinutes({ title: 'x', start: NOVE, alertsMin: [60, 1440, 60, 10] })).toEqual([1440, 60, 10]);
    expect(alertMinutes({ title: 'x', start: NOVE, alertsMin: [1, 2, 3, 4, 5] })).toEqual([5, 4, 3]);
  });

  it('avisos inválidos (0, negativo) caem fora; sem nenhum válido volta ao padrão', () => {
    expect(alertMinutes({ title: 'x', start: NOVE, alertsMin: [0, -5, 300] })).toEqual([300]);
    expect(alertMinutes({ title: 'x', start: NOVE, alertsMin: [0, -5] })).toEqual([1440, 60]);
  });
});

describe('addToCalendar — arquivo .ics', () => {
  it('evento com hora: campos na ordem do calendário e quebras de linha CRLF', () => {
    const ics = toIcs({ title: 'Consulta com Dr. João · Cardiologia', start: NOVE, end: DEZ, location: 'Rua A, 10', notes: 'Levar exames\nChegar 10 min antes', alertsMin: [1440] }, 'uid-1');
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('UID:uid-1\r\n');
    expect(ics).toContain('DTSTART:20261215T120000Z\r\n');
    expect(ics).toContain('DTEND:20261215T130000Z\r\n');
    expect(ics).toContain('SUMMARY:Consulta com Dr. João · Cardiologia\r\n');
    expect(ics).toContain('LOCATION:Rua A\\, 10\r\n');
    expect(ics).toContain('DESCRIPTION:Levar exames\\nChegar 10 min antes\r\n');
    expect(ics).toContain('BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT1440M\r\n');
    expect(ics).not.toContain(';VALUE=DATE');
  });

  it('dia inteiro usa VALUE=DATE e termina no dia SEGUINTE (em qualquer fuso); sem local/descrição não inventa a linha', () => {
    const ics = toIcs({ title: 'Refazer exame', start: DIA, allDay: true }, 'uid-2');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261215\r\n');
    expect(ics).toContain('DTEND;VALUE=DATE:20261216\r\n');
    expect(ics).not.toContain('LOCATION:');
    // Sem descrição no EVENTO: as únicas linhas DESCRIPTION são as dos alertas (obrigatórias no VALARM).
    expect(ics.split('DESCRIPTION:').length - 1).toBe(ics.split('BEGIN:VALARM').length - 1);
  });

  it('escapa os caracteres especiais do iCalendar', () => {
    expect(icsEscape('a;b,c\\d\r\ne')).toBe('a\\;b\\,c\\\\d\\ne');
  });
});

describe('addToCalendar — Google Agenda', () => {
  it('link com os campos do evento e as datas no formato do Google', () => {
    const url = new URL(googleCalendarUrl({ title: 'Consulta de rotina', start: NOVE, end: DEZ, location: 'Clínica ABC', notes: 'levar exames' }));
    expect(url.origin + url.pathname).toBe('https://calendar.google.com/calendar/render');
    expect(url.searchParams.get('action')).toBe('TEMPLATE');
    expect(url.searchParams.get('text')).toBe('Consulta de rotina');
    expect(url.searchParams.get('dates')).toBe('20261215T120000Z/20261215T130000Z');
    expect(url.searchParams.get('location')).toBe('Clínica ABC');
    expect(url.searchParams.get('details')).toBe('levar exames');
  });

  it('dia inteiro: só as datas, fim no dia seguinte', () => {
    const url = new URL(googleCalendarUrl({ title: 'Refazer', start: DIA, allDay: true }));
    expect(url.searchParams.get('dates')).toBe('20261215/20261216');
  });
});

describe('addToCalendar — sem ponte nativa', () => {
  it('nunca lança: sem ponte e sem navegador devolve "unavailable"', async () => {
    // No vitest (node) não há ponte do APK nem navegador — o contrato é NUNCA lançar.
    expect(await addToCalendar({ title: 'x', start: NOVE })).toBe('unavailable');
  });
});
