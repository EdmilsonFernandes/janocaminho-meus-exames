// Plano de evolução (03/12/26) — "Novidades do Dr. Exame" servidas pelo servidor.
//
// O modal de novidades lia um mapa fixo por versionCode dentro do app (RELEASE_NOTES, parado no build
// 444 enquanto o app está no 660) — Panorama, Diário, Canetas & Doses nunca foram apresentados a
// quem já tinha conta. Agora o conteúdo vem daqui: editável no banco (AppSetting `whatsNew`) sem
// depender de novo AAB. O app mostra 1× por `id`; mudou o conteúdo → troca o `id`.
//
// Contrato (docs/design/2026-12-03-evolucao-contratos.md):
//   GET /api/whats-new (PÚBLICA, sem auth, cacheável)
//   → { id: string; items: Array<{ title: string; body?: string; route?: string }> }
//   `items` vazia = o app não mostra nada. `route` só entra se for caminho interno válido ("/…");
//   qualquer outro valor (outro site, "javascript:", URL absoluta) é DESCARTADO aqui.
//
// Conteúdo inicial = default em código (DEFAULT_SETTINGS.whatsNew em utils/settings.ts): nada é
// inserido em produção. A linha no banco, quando existir, vence o default.
import { Router } from 'express';
import { prisma } from '../prisma';
import { isInternalRoute } from '@meus-exames/shared';
import { DEFAULT_SETTINGS } from '../utils/settings';

export interface WhatsNewItem { title: string; body?: string; route?: string }
export interface WhatsNewPayload { id: string; items: WhatsNewItem[] }

const MAX_ITEMS = 8;
const MAX_TITLE = 120;
const MAX_BODY = 400;
const MAX_ID = 64;
export const WHATS_NEW_SETTING_KEY = 'whatsNew';

const clip = (v: unknown, max: number): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** id estável a partir do conteúdo: o admin que esquecer de trocar o `id` ainda faz o app mostrar de novo. */
function contentId(items: WhatsNewItem[]): string {
  const s = items.map((i) => `${i.title}|${i.body ?? ''}|${i.route ?? ''}`).join('\n');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return `c${(h >>> 0).toString(36)}`;
}

/**
 * Regra pura (testável): valida e limpa o que vem do banco/default. Nunca lança — qualquer forma
 * inesperada vira `{ id, items: [] }`. Um item sem título é descartado; `route` externa é removida
 * (o item continua aparecendo, só sem botão); itens repetidos (mesmo título) ficam uma vez.
 */
export function parseWhatsNew(raw: unknown): WhatsNewPayload {
  const src = (raw && typeof raw === 'object' ? raw : {}) as { id?: unknown; items?: unknown };
  const seen = new Set<string>();
  const items: WhatsNewItem[] = [];
  if (Array.isArray(src.items)) {
    for (const it of src.items) {
      if (!it || typeof it !== 'object') continue;
      const o = it as { title?: unknown; body?: unknown; route?: unknown };
      const title = clip(o.title, MAX_TITLE);
      if (!title || seen.has(title)) continue;
      seen.add(title);
      const body = clip(o.body, MAX_BODY);
      const route = isInternalRoute(o.route) ? o.route : undefined;
      items.push(body || route ? { title, ...(body ? { body } : {}), ...(route ? { route } : {}) } : { title });
      if (items.length >= MAX_ITEMS) break;
    }
  }
  const id = clip(src.id, MAX_ID) || contentId(items);
  return { id, items };
}

const EMPTY: WhatsNewPayload = { id: '', items: [] };

/**
 * Conteúdo vigente: linha `whatsNew` em app_settings → senão o default em código (`fallback`,
 * injetável para teste). Leitura direta (não passa pelo cache de settings) com tolerância a drift:
 * tabela/linha ausente ou inválida caem no default; sem itens no fim → `{ id: '', items: [] }`
 * (o app não mostra nada nem guarda "visto" à toa).
 */
export async function currentWhatsNew(fallback: unknown = DEFAULT_SETTINGS.whatsNew): Promise<WhatsNewPayload> {
  let raw: unknown = fallback;
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: WHATS_NEW_SETTING_KEY }, select: { value: true } });
    if (row) raw = row.value;
  } catch {
    /* banco indisponível/sem a tabela: fica o default */
  }
  const parsed = parseWhatsNew(raw);
  return parsed.items.length ? parsed : EMPTY;
}

const router = Router();

// GET / — pública (o conteúdo não carrega dado pessoal, só texto de produto) e cacheável por 5 min:
// o app pede no boot, e o admin que editar o conteúdo vê a mudança no app em até 5 min.
router.get('/', async (_req, res) => {
  const payload = await currentWhatsNew();
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json(payload);
});

export default router;
