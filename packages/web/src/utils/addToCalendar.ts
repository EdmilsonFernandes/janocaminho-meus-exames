/**
 * "Adicionar ao calendário" (02/12/26) — o celular passa a avisar sozinho, mesmo com o app
 * fechado, desinstalado ou com a notificação dele desligada. É um EXTRA ao aviso que o app já
 * manda (notificação + e-mail): a pessoa toca uma vez e o compromisso vai para a agenda dela.
 *
 * Onde funciona (pedido do dono: "o calendário tem que funcionar no mobile"):
 *  - APK Android (Capacitor WebView): ponte nativa `window.DxCalendar` (SystemBridges.kt) abre o
 *    app de agenda do APARELHO — Google, Samsung, Xiaomi — com o evento já preenchido. Sem pedir
 *    permissão de agenda, sem API paga e sem internet.
 *  - Navegador do celular Android: link do Google Agenda (o Chrome não importa arquivo .ics tocando nele).
 *  - Demais navegadores (iPhone, desktop): arquivo .ics — Outlook, Apple Calendar, Thunderbird.
 *
 * Privacidade: o evento vai para a agenda da pessoa, que pode sincronizar com a conta dela. Por
 * isso as telas só põem no título o que a própria pessoa escreveu ou "Consulta com Dr. Fulano" —
 * resultado de exame nunca entra.
 */
import { Capacitor } from '@capacitor/core';

export interface CalendarEvent {
  title: string;
  start: Date;
  /** Fim. Sem fim: 30 minutos depois (ou o dia inteiro com allDay). */
  end?: Date;
  allDay?: boolean;
  notes?: string;
  location?: string;
  /** Minutos antes do início em que o celular avisa. Padrão: 1 dia e 1 hora antes. */
  alertsMin?: number[];
}

/** Onde o evento foi parar — cada caminho deixa a pessoa em um lugar diferente, então o aviso muda. */
export type CalendarResult = 'opened' | 'google' | 'downloaded' | 'unavailable';

declare global {
  interface Window {
    /** Injetado pelo APK (MainActivity → CalendarBridge). */
    DxCalendar?: { isAvailable(): string; createEventWithPrompt(json: string): string };
  }
}

const DEFAULT_ALERTS = [1440, 60];
const MINUTES = 30;

const pad = (n: number): string => String(n).padStart(2, '0');

/** Data e hora em UTC no formato do iCalendar/Google Agenda (20261215T120000Z). */
export const icsUtc = (d: Date): string =>
  `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;

/** Dia inteiro no formato do calendário (20261215) — pela data LOCAL, sem fuso. */
export const icsDay = (d: Date): string => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;

/** Escapa texto do iCalendar: barra invertida, ponto e vírgula, vírgula e quebra de linha. */
export const icsEscape = (s: string): string =>
  s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Início/fim em milissegundos para a ponte do APK. Dia inteiro vai de uma meia-noite UTC à
 *  seguinte (é o que os apps de agenda esperam com EXTRA_EVENT_ALL_DAY): 24h em qualquer fuso. */
export function eventRange(ev: CalendarEvent): { begin: number; end: number } {
  if (ev.allDay) {
    const begin = Date.UTC(ev.start.getFullYear(), ev.start.getMonth(), ev.start.getDate());
    return { begin, end: begin + 24 * 60 * 60 * 1000 };
  }
  return { begin: ev.start.getTime(), end: (ev.end ?? new Date(ev.start.getTime() + MINUTES * 60_000)).getTime() };
}

/** Alertas válidos: minutos positivos, sem repetição, do mais distante para o mais perto, no máximo 3. */
export function alertMinutes(ev: CalendarEvent): number[] {
  const list = (ev.alertsMin ?? DEFAULT_ALERTS).filter((m) => Number.isFinite(m) && m > 0);
  const used = list.length ? list : DEFAULT_ALERTS;
  return [...new Set(used)].sort((a, b) => b - a).slice(0, 3);
}

/** Fim (em DATA) de um evento de dia inteiro para arquivo .ics / link: o dia seguinte pela data
 *  LOCAL (o calendário trata o fim como exclusivo). Não dá para derivar de milissegundos: a
 *  meia-noite UTC de um dia inteiro, vista num fuso negativo, ainda é "hoje". */
const allDayEndDay = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);

const timedEnd = (ev: CalendarEvent): Date => new Date(eventRange(ev).end);

/** Arquivo .ics do evento (o formato que todo calendário de desktop e da Apple importa). */
export function toIcs(ev: CalendarEvent, uid: string = `dr-exame-${Date.now()}@meus-exames`): string {
  const allDay = !!ev.allDay;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Meus Exames//Agenda//PT-BR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${icsUtc(new Date())}`,
    allDay ? `DTSTART;VALUE=DATE:${icsDay(ev.start)}` : `DTSTART:${icsUtc(ev.start)}`,
    allDay ? `DTEND;VALUE=DATE:${icsDay(allDayEndDay(ev.start))}` : `DTEND:${icsUtc(timedEnd(ev))}`,
    `SUMMARY:${icsEscape(ev.title)}`,
  ];
  if (ev.notes) lines.push(`DESCRIPTION:${icsEscape(ev.notes)}`);
  if (ev.location) lines.push(`LOCATION:${icsEscape(ev.location)}`);
  for (const m of alertMinutes(ev)) {
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `TRIGGER:-PT${m}M`, `DESCRIPTION:${icsEscape(ev.title)}`, 'END:VALARM');
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

/** Link que abre o Google Agenda com o evento pronto (funciona logado no navegador do celular). */
export function googleCalendarUrl(ev: CalendarEvent): string {
  const p = new URLSearchParams({
    action: 'TEMPLATE',
    text: ev.title,
    dates: ev.allDay ? `${icsDay(ev.start)}/${icsDay(allDayEndDay(ev.start))}` : `${icsUtc(ev.start)}/${icsUtc(timedEnd(ev))}`,
    details: ev.notes ?? '',
    location: ev.location ?? '',
  });
  return `https://calendar.google.com/calendar/render?${p.toString()}`;
}

/** No APK: existe app de agenda no aparelho que aceite o evento? */
export function calendarBridgeAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && !!window.DxCalendar?.isAvailable?.();
  } catch {
    return false;
  }
}

/** Link externo sem nunca navegar a própria WebView: Custom Tab no APK, nova aba no navegador. */
async function openExternal(url: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      const { Browser } = await import('@capacitor/browser');
      await Browser.open({ url, toolbarColor: '#178f89' });
      return;
    } catch {
      /* cai no window.open */
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

function downloadIcs(ev: CalendarEvent): void {
  const blob = new Blob([toIcs(ev)], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${ev.title.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'evento'}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Leva o evento ao calendário da pessoa pelo caminho do aparelho dela. Nunca lança.
 * No APK a ponte só DISPACHA a abertura (devolve {ok:true}); se o app de agenda falhar depois,
 * não há como saber daqui — por isso o retorno é "opened" e não "added".
 */
export async function addToCalendar(ev: CalendarEvent): Promise<CalendarResult> {
  try {
    if (Capacitor.isNativePlatform()) {
      if (calendarBridgeAvailable() && window.DxCalendar) {
        const { begin, end } = eventRange(ev);
        let ok = false;
        try {
          ok = JSON.parse(window.DxCalendar.createEventWithPrompt(JSON.stringify({
            title: ev.title, begin, end, allDay: !!ev.allDay, notes: ev.notes ?? '', location: ev.location ?? '', alerts: alertMinutes(ev),
          })) ?? '{}').ok === true;
        } catch {
          ok = false;
        }
        if (ok) return 'opened';
      }
      // APK sem app de agenda (raro): o Google Agenda no navegador interno do app.
      await openExternal(googleCalendarUrl(ev));
      return 'google';
    }
    if (/Android/i.test(navigator.userAgent)) {
      window.open(googleCalendarUrl(ev), '_blank', 'noopener,noreferrer');
      return 'google';
    }
    downloadIcs(ev);
    return 'downloaded';
  } catch {
    return 'unavailable';
  }
}

/** O próximo passo, por caminho — a pessoa precisa saber onde confirmar o evento. */
export const calendarResultMessage: Record<CalendarResult, string> = {
  opened: 'Sua agenda abriu com o evento pronto. Toque em salvar lá.',
  google: 'O Google Agenda abriu com o evento pronto. Toque em salvar lá.',
  downloaded: 'Arquivo do evento baixado. Abra-o para adicionar ao seu calendário.',
  unavailable: 'Não consegui abrir o calendário neste aparelho.',
};
