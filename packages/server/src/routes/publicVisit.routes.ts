/**
 * Visitas das páginas públicas (02/12/26).
 *
 * Para quê: o admin só media telas de quem está logado. Quem chega pela landing, pela
 * calculadora ou pelo simulador e vai embora era invisível — não dava para saber se uma página
 * traz gente nem se essa gente abre o cadastro.
 *
 * Privacidade (LGPD): o visitante é um código aleatório gerado no navegador dele. Não guardamos
 * IP, nome, e-mail nem nada digitado. Só: página (de uma lista fechada), dia, quantas vezes e de
 * onde veio (utm ou site de origem, sem o endereço completo).
 */
import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { prisma } from '../prisma';
import { PUBLIC_PATHS } from '../utils/publicSeo';
import { brDay } from './usage.routes';

const router = Router();

/** Marcador que o site manda quando a conta acabou de ser criada (não é uma página de verdade). */
export const SIGNUP_DONE = '/conta-criada';
const PAGES = new Set<string>(['/', '/registrar', '/entrar', SIGNUP_DONE, ...PUBLIC_PATHS]);

export function cleanPage(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const p = raw.trim().toLowerCase().split('?')[0].replace(/\/+$/, '') || '/';
  return PAGES.has(p) ? p : null;
}
export function cleanVisitor(raw: unknown): string | null {
  return typeof raw === 'string' && /^[A-Za-z0-9_-]{8,40}$/.test(raw) ? raw : null;
}
/** "instagram/bio", "google.com", "direto" — só letras, números e . / _ - (nunca URL inteira). */
export function cleanSource(raw: unknown): string {
  const s = String(raw ?? '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[?#]/)[0].replace(/[^a-z0-9._/-]/g, '').slice(0, 60);
  return s || 'direto';
}

// POST /api/public/visit  body: { visitorId, page, source? }
router.post('/', async (req, res) => {
  try {
    const visitorId = cleanVisitor(req.body?.visitorId);
    const page = cleanPage(req.body?.page);
    if (!visitorId || !page) { res.status(204).end(); return; } // nunca devolve erro ao visitante
    const source = cleanSource(req.body?.source);
    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO public_visits ("id", "visitorId", "page", "day", "views", "source", "firstAt", "lastAt")
      VALUES (${randomUUID()}, ${visitorId}, ${page}, ${brDay()}, 1, ${source}, now(), now())
      ON CONFLICT ("visitorId", "page", "day")
      DO UPDATE SET "views" = LEAST(public_visits."views" + 1, 500), "lastAt" = now()`);
    res.status(204).end();
  } catch { res.status(204).end(); } // tabela ainda não migrada ou banco ocupado: a página segue normal
});

export interface PublicVisitStats {
  days: number;
  trackingSince: string | null;
  totals: { visitors: number; views: number; openedSignup: number; created: number };
  pages: Array<{ page: string; visitors: number; views: number; openedSignup: number; created: number; lastDay: string }>;
  sources: Array<{ source: string; visitors: number; created: number }>;
  daily: Array<{ day: string; visitors: number; views: number }>;
}

/** Números do painel do admin. Tabela ausente → tudo zerado, nunca erro. */
export async function publicVisitStats(days: 7 | 30 | 90): Promise<PublicVisitStats> {
  const since = brDay(new Date(Date.now() - (days - 1) * 86_400_000));
  const empty: PublicVisitStats = { days, trackingSince: null, totals: { visitors: 0, views: 0, openedSignup: 0, created: 0 }, pages: [], sources: [], daily: [] };
  try {
    // quem abriu o cadastro / criou conta no período (por visitante), para cruzar com cada página
    const [pages, sources, daily, tot, first] = await Promise.all([
      prisma.$queryRaw<PublicVisitStats['pages']>`
        WITH v AS (SELECT * FROM public_visits WHERE "day" >= ${since}),
             reg AS (SELECT DISTINCT "visitorId" FROM v WHERE "page" = '/registrar'),
             done AS (SELECT DISTINCT "visitorId" FROM v WHERE "page" = ${SIGNUP_DONE})
        SELECT v."page",
               COUNT(DISTINCT v."visitorId")::int AS visitors,
               SUM(v."views")::int AS views,
               COUNT(DISTINCT reg."visitorId")::int AS "openedSignup",
               COUNT(DISTINCT done."visitorId")::int AS created,
               MAX(v."day") AS "lastDay"
        FROM v LEFT JOIN reg ON reg."visitorId" = v."visitorId" LEFT JOIN done ON done."visitorId" = v."visitorId"
        WHERE v."page" NOT IN ('/registrar', '/entrar', ${SIGNUP_DONE})
        GROUP BY v."page" ORDER BY visitors DESC, views DESC`,
      prisma.$queryRaw<PublicVisitStats['sources']>`
        WITH v AS (SELECT * FROM public_visits WHERE "day" >= ${since}),
             firsts AS (SELECT DISTINCT ON ("visitorId") "visitorId", COALESCE("source", 'direto') AS source FROM v ORDER BY "visitorId", "firstAt" ASC),
             done AS (SELECT DISTINCT "visitorId" FROM v WHERE "page" = ${SIGNUP_DONE})
        SELECT f.source, COUNT(*)::int AS visitors, COUNT(done."visitorId")::int AS created
        FROM firsts f LEFT JOIN done ON done."visitorId" = f."visitorId"
        GROUP BY f.source ORDER BY visitors DESC LIMIT 12`,
      prisma.$queryRaw<PublicVisitStats['daily']>`
        SELECT "day", COUNT(DISTINCT "visitorId")::int AS visitors, SUM("views")::int AS views
        FROM public_visits WHERE "day" >= ${since} AND "page" <> ${SIGNUP_DONE} GROUP BY "day" ORDER BY "day"`,
      prisma.$queryRaw<Array<{ visitors: number; views: number; openedSignup: number; created: number }>>`
        SELECT COUNT(DISTINCT "visitorId") FILTER (WHERE "page" <> ${SIGNUP_DONE})::int AS visitors,
               COALESCE(SUM("views") FILTER (WHERE "page" <> ${SIGNUP_DONE}), 0)::int AS views,
               COUNT(DISTINCT "visitorId") FILTER (WHERE "page" = '/registrar')::int AS "openedSignup",
               COUNT(DISTINCT "visitorId") FILTER (WHERE "page" = ${SIGNUP_DONE})::int AS created
        FROM public_visits WHERE "day" >= ${since}`,
      prisma.$queryRaw<Array<{ day: string | null }>>`SELECT MIN("day") AS day FROM public_visits`,
    ]);
    return { days, trackingSince: first[0]?.day ?? null, totals: tot[0] ?? empty.totals, pages, sources, daily };
  } catch { return empty; }
}

export default router;
