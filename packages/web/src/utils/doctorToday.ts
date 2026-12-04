/**
 * Portal do médico — "Para hoje" e "novo desde que eu vi" (03/12/26). Lógica pura, testada em
 * doctorToday.test.ts. Espelho do "Para você" do paciente (utils/forYou.ts).
 *
 * Por quê (estudo do portal, 03/12): o alerta era binário e permanente — o paciente crônico
 * ficava no topo para sempre, acima da consulta de hoje, e nada dizia o que era NOVO. Aqui:
 *  - "visto em" por paciente (quando o médico abriu a ficha pela última vez);
 *  - exame que chegou depois disso = novidade;
 *  - a fila pesa primeiro o que é de hoje e o que é novo; o crônico já visto desce.
 *
 * O "visto em" mora no aparelho (localStorage). Trocar de aparelho zera as novidades — limite
 * conhecido, registrado para a fase com servidor.
 */

export interface QueuePatient {
  patient?: { id?: string; fullName?: string } | null;
  lastExamAt?: string | null;
  examsCount?: number;
  openQuestions?: number;
  hasAlert?: boolean;
  maxPriority?: string | null;
  teleToday?: boolean;
  hasTele?: boolean;
  isStale?: boolean;
  tele?: { dueDate?: string } | null;
  /** Pedido de exames DESTE médico com resultado já enviado pelo paciente (GET /doctor/orders/results). */
  orderResult?: { orderId?: string; done: number; total: number; abnormal?: number; lastResultAt: string } | null;
}

export type SeenMap = Record<string, string>; // patientId → ISO da última abertura
export type TodayKind = 'consulta' | 'pedido' | 'exame-novo' | 'pergunta' | 'alteracao';
export interface TodayCard<P extends QueuePatient = QueuePatient> { kind: TodayKind; patient: P; title: string; reason: string }

export const TODAY_MAX = 3;
const DAY = 86_400_000;
/** Sem "visto em" (primeira vez neste aparelho), exame dos últimos 14 dias conta como novo. */
export const NEW_WINDOW_FIRST_MS = 14 * DAY;

const SEEN_KEY = (doctorId: string) => `dx-doc-seen:${doctorId || 'anon'}`;

export function loadSeen(doctorId: string): SeenMap {
  try { const v = JSON.parse(localStorage.getItem(SEEN_KEY(doctorId)) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
/** Marca a ficha como vista agora e devolve o mapa novo (o anterior serve para o selo "novo desde"). */
export function markSeen(doctorId: string, patientId: string, now = Date.now()): SeenMap {
  const next = { ...loadSeen(doctorId), [patientId]: new Date(now).toISOString() };
  try { localStorage.setItem(SEEN_KEY(doctorId), JSON.stringify(next)); } catch { /* sem armazenamento */ }
  return next;
}

/** Há exame que o médico ainda não viu? */
export function hasNewExam(p: QueuePatient, seen: SeenMap, now = Date.now()): boolean {
  const last = p.lastExamAt ? Date.parse(p.lastExamAt) : NaN;
  if (!Number.isFinite(last)) return false;
  const pid = p.patient?.id;
  const seenAt = pid && seen[pid] ? Date.parse(seen[pid]) : NaN;
  if (Number.isFinite(seenAt)) return last > seenAt;
  return now - last <= NEW_WINDOW_FIRST_MS;
}

/** Chegou resultado de um pedido deste médico que ele ainda não viu? (mesma regra do exame novo) */
export function hasNewOrderResult(p: QueuePatient, seen: SeenMap, now = Date.now()): boolean {
  const at = p.orderResult?.lastResultAt ? Date.parse(p.orderResult.lastResultAt) : NaN;
  if (!Number.isFinite(at) || !p.orderResult || p.orderResult.done <= 0) return false;
  const pid = p.patient?.id;
  const seenAt = pid && seen[pid] ? Date.parse(seen[pid]) : NaN;
  if (Number.isFinite(seenAt)) return at > seenAt;
  return now - at <= NEW_WINDOW_FIRST_MS;
}

/** O médico já abriu a ficha deste paciente neste aparelho? */
export const wasSeen = (p: QueuePatient, seen: SeenMap): boolean => !!(p.patient?.id && seen[p.patient.id]);

/**
 * Peso na fila. Ordem: consulta de hoje → exame novo → pergunta → alteração importante ainda
 * não vista → consulta futura → alteração já vista (crônico) → renovar.
 */
export function queueWeight(p: QueuePatient, seen: SeenMap, now = Date.now()): number {
  let w = 0;
  const fresh = hasNewExam(p, seen, now);
  if (p.teleToday) w += 2000;
  if (hasNewOrderResult(p, seen, now)) w += 1500;
  if (fresh) w += 1200 + (p.hasAlert ? 200 : 0);
  if ((p.openQuestions ?? 0) > 0) w += 700 + Math.min((p.openQuestions ?? 0) * 20, 100);
  if (p.hasAlert) w += wasSeen(p, seen) && !fresh ? 250 : 600 + (p.maxPriority === 'importante' ? 300 : p.maxPriority === 'moderada' ? 150 : 50);
  if (p.hasTele && !p.teleToday) w += 300;
  if (p.isStale) w += 100;
  return w;
}

const first = (name?: string) => (name || 'Paciente').trim().split(/\s+/).slice(0, 2).join(' ');
/** dd/mm — com o ano quando não é o ano corrente (exame de 29/10 do ano passado não pode parecer recente). */
const dm = (iso?: string | null, now = Date.now()) => {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString('pt-BR', d.getFullYear() === new Date(now).getFullYear() ? { day: '2-digit', month: '2-digit' } : { day: '2-digit', month: '2-digit', year: 'numeric' });
};
const hm = (iso?: string) => { if (!iso) return ''; const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}h${d.getMinutes() ? String(d.getMinutes()).padStart(2, '0') : ''}`; };

/** Até 3 cartões, um por paciente, pelo motivo mais forte de cada um. */
export function pickToday<P extends QueuePatient>(list: P[], seen: SeenMap, now = Date.now()): TodayCard<P>[] {
  const cards: Array<TodayCard<P> & { w: number }> = [];
  for (const p of list) {
    if (!p.patient?.id) continue;
    const name = first(p.patient.fullName);
    const q = p.openQuestions ?? 0;
    if (p.teleToday) {
      cards.push({ kind: 'consulta', patient: p, w: 4000, title: `Consulta hoje às ${hm(p.tele?.dueDate)}`, reason: `${name}${hasNewOrderResult(p, seen, now) ? ' · voltou resultado do seu pedido' : hasNewExam(p, seen, now) ? ' · trouxe exame novo' : q > 0 ? ` · ${q} ${q === 1 ? 'pergunta' : 'perguntas'}` : ''}` });
    } else if (hasNewOrderResult(p, seen, now)) {
      // Resultado de um pedido DELE: mais específico que "exame novo" — diz o que voltou do que ele pediu.
      const o = p.orderResult!;
      const out = o.abnormal ?? 0;
      cards.push({ kind: 'pedido', patient: p, w: 3400 + (out > 0 ? 300 : 0), title: `Resultado do seu pedido: ${name}`, reason: `${o.done === o.total ? `Voltaram os ${o.total} exames` : `Voltaram ${o.done} de ${o.total} exames`} · ${dm(o.lastResultAt, now)}${out > 0 ? ` · ${out} fora da faixa` : ''}` });
    } else if (hasNewExam(p, seen, now)) {
      cards.push({ kind: 'exame-novo', patient: p, w: 3000 + (p.hasAlert ? 300 : 0), title: `Exame novo de ${name}`, reason: `Chegou em ${dm(p.lastExamAt, now)}${p.hasAlert ? ' · tem valor fora da faixa' : ''}` });
    } else if (q > 0) {
      cards.push({ kind: 'pergunta', patient: p, w: 2000 + Math.min(q, 9), title: `${name} aguarda resposta`, reason: `${q} ${q === 1 ? 'pergunta aberta' : 'perguntas abertas'}` });
    } else if (p.hasAlert && p.maxPriority === 'importante' && !wasSeen(p, seen)) {
      cards.push({ kind: 'alteracao', patient: p, w: 1000, title: `${name}: alteração importante`, reason: `Último exame em ${dm(p.lastExamAt, now) || 'data não informada'} · você ainda não abriu esta ficha` });
    }
  }
  return cards.sort((a, b) => b.w - a.w).slice(0, TODAY_MAX).map(({ w: _w, ...c }) => c);
}
