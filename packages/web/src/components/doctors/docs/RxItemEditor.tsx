import { useEffect, useRef, useState } from 'react';
import { History, Search, Trash2, TriangleAlert, X } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ReuiTextarea } from '@/components/reui/form-controls';
import { Badge } from '@/components/reui/badge';
import { API_URL } from '../../../config';
import { RX_ROUTES, type RxItem } from '../../../utils/clinicDoc';
import { DURATIONS, FREQS, UNITS, WHENS, defaultRoute, doseOptions, medicineLine, posologyText, quantityText, unitText, type PackInfo, type Posology } from '../../../utils/posology';

type Pres = { c: string; f: string; u: string; r: string; q: number[]; qu: string };
type Med = { p: string; s: string; t: string; j: string; a: Pres[] };
type Found = { mine: RxItem[]; catalog: Med[] };
/** Estado de tela do item (não vai para a receita): de onde veio e os toques do modo de usar. */
export type RxAux = { tarja?: string; pack?: PackInfo | null; pos?: Posology | null };

const TARJA_NOTE: Record<string, string> = {
  P: 'Tarja preta: exige notificação de receita. Não serve esta receita simples.',
  R: 'Venda com retenção de receita: confira se precisa de receituário de controle especial ou de duas vias.',
};

/** Via da FOLHA (agrupa os itens) ↔ via da FRASE do modo de usar. Nem toda via de um lado existe no outro. */
const ROUTE_OF_VIA: Record<string, string> = {
  'USO ORAL': 'oral', 'USO INALATÓRIO': 'inalatória', 'USO OFTÁLMICO': 'oftálmica', 'USO NASAL': 'nasal', 'USO VAGINAL': 'vaginal', 'USO RETAL': 'retal',
  'USO EXTERNO': 'tópica', 'USO SUBCUTÂNEO': 'subcutânea',
};
const VIA_OF_ROUTE: Record<string, string> = {
  oral: 'USO ORAL', sublingual: 'USO ORAL', inalatória: 'USO INALATÓRIO', oftálmica: 'USO OFTÁLMICO', nasal: 'USO NASAL', vaginal: 'USO VAGINAL', retal: 'USO RETAL',
  tópica: 'USO EXTERNO', transdérmica: 'USO EXTERNO', otológica: 'USO EXTERNO', subcutânea: 'USO SUBCUTÂNEO',
};

/** Linha de opções por toque (alvo de 44px). */
const Opt = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button type="button" aria-pressed={on} onClick={onClick}
    className={cn('inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full border border-solid px-3 text-sm font-medium font-[inherit] transition-colors', on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:bg-muted')}>
    {children}
  </button>
);
const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex flex-col gap-1.5">
    <span className="text-xs font-medium text-muted-foreground">{label}</span>
    <div className="flex flex-wrap gap-1.5">{children}</div>
  </div>
);

/**
 * Um item da receita. O médico digita 3 letras e escolhe o medicamento (o que ele já prescreveu vem
 * primeiro; depois o catálogo da ANVISA); nome, concentração e forma entram prontos. Depois toca em
 * dose, frequência e duração: o app escreve o modo de usar e calcula a quantidade. Tudo editável.
 */
export function RxItemEditor({ index, item, aux, token, canRemove, onChange, onAux, onRemove }: {
  index: number;
  item: RxItem;
  aux: RxAux;
  token: string;
  canRemove: boolean;
  onChange: (patch: Partial<RxItem>) => void;
  onAux: (aux: RxAux) => void;
  onRemove: () => void;
}) {
  const [found, setFound] = useState<Found | null>(null);
  const [searching, setSearching] = useState(false);
  const [pick, setPick] = useState<Med | null>(null); // produto com várias apresentações: falta escolher qual
  const typed = useRef(false);
  const seq = useRef(0);

  // busca só quando o médico DIGITA (não quando o nome foi preenchido por escolha ou modelo)
  useEffect(() => {
    if (!typed.current) return;
    const q = item.name.trim();
    if (q.length < 3) { setFound(null); return; }
    const mine = ++seq.current;
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`${API_URL}/doctor/medicines?q=${encodeURIComponent(q)}`, { headers: { Authorization: `Bearer ${token}` } });
        const d = r.ok ? await r.json() : { mine: [], catalog: [] };
        if (mine === seq.current) setFound({ mine: d.mine ?? [], catalog: d.catalog ?? [] });
      } catch { if (mine === seq.current) setFound(null); } finally { if (mine === seq.current) setSearching(false); }
    }, 280);
    return () => clearTimeout(t);
  }, [item.name, token]);

  const close = () => { typed.current = false; setFound(null); setPick(null); };
  const choosePres = (m: Med, a: Pres) => {
    const pos: Posology = { dose: 1, unit: a.u, route: a.r || defaultRoute(a.u), freq: null, days: null, when: null };
    onChange({ name: medicineLine(m.p, a), quantity: '', instructions: '' });
    onAux({ tarja: m.j, pack: { q: a.q, qu: a.qu }, pos });
    close();
  };
  const chooseMed = (m: Med) => (m.a.length === 1 ? choosePres(m, m.a[0]) : setPick(m));
  const chooseMine = (it: RxItem) => { onChange({ ...it }); onAux({}); close(); };

  const pos = aux.pos ?? null;
  const setPos = (patch: Partial<Posology>, syncVia = true) => {
    const next: Posology = { ...(pos ?? { dose: 1, unit: 'comprimido', route: 'oral', freq: null, days: null, when: null }), ...patch };
    if (patch.unit && !patch.route) next.route = defaultRoute(patch.unit);
    onAux({ ...aux, pos: next });
    // A via da folha acompanha a via da frase enquanto o médico não escolher outra.
    const via = syncVia && !item.via ? VIA_OF_ROUTE[next.route] : undefined;
    const patchItem: Partial<RxItem> = via ? { via } : {};
    const text = posologyText(next);
    if (text) onChange({ ...patchItem, instructions: text, quantity: quantityText(next, aux.pack) || item.quantity });
    else if (via) onChange(patchItem);
  };
  /** Via como sai na folha (os itens são agrupados por ela). A frase do modo de usar acompanha quando a via existe nela. */
  const setVia = (via: string) => {
    onChange({ via });
    const route = via && ROUTE_OF_VIA[via];
    if (route && pos) setPos({ route }, false);
  };
  const doses = pos ? doseOptions(pos.unit) : [];
  const hasResults = !!found && (found.mine.length > 0 || found.catalog.length > 0);

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-solid border-border bg-card p-3">
      <div className="flex items-center gap-2">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary tabular-nums">{index + 1}</span>
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={item.name} onChange={(e) => { typed.current = true; onChange({ name: e.target.value.slice(0, 160) }); if (aux.tarja || aux.pack) onAux({ pos: aux.pos }); }}
            placeholder="Medicamento: digite 3 letras" aria-label={`Item ${index + 1}: medicamento`} autoCapitalize="none" autoCorrect="off" enterKeyHint="search" className="h-11 pl-9 text-base" />
        </div>
        {canRemove ? <Button variant="ghost" size="icon" className="size-11 shrink-0 text-muted-foreground" aria-label={`Remover item ${index + 1}`} onClick={onRemove}><Trash2 aria-hidden="true" /></Button> : null}
      </div>

      {typed.current && item.name.trim().length >= 3 && (hasResults || searching || found) ? (
        <div className="flex flex-col overflow-hidden rounded-xl border border-solid border-border bg-background" role="listbox" aria-label="Medicamentos encontrados">
          <div className="flex items-center justify-between gap-2 px-3 pt-2">
            <span className="text-xs font-medium text-muted-foreground">{pick ? `${pick.p}: escolha a apresentação` : searching && !found ? 'Buscando…' : hasResults ? 'Toque para escolher' : 'Nada no catálogo com esse nome. Pode escrever à mão.'}</span>
            <button type="button" aria-label="Fechar a busca" onClick={close} className="flex size-11 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-muted-foreground hover:text-foreground"><X className="size-4" aria-hidden="true" /></button>
          </div>
          {pick ? (
            <div className="flex flex-wrap gap-1.5 px-3 pb-3">
              {pick.a.map((a) => <Opt key={`${a.c}-${a.f}`} on={false} onClick={() => choosePres(pick, a)}>{[a.c, a.f].filter(Boolean).join(' · ')}</Opt>)}
            </div>
          ) : (
            <ul className="m-0 flex max-h-72 list-none flex-col overflow-y-auto p-0 pb-1">
              {found?.mine.map((it) => (
                <li key={`mine-${it.name}`}>
                  <button type="button" role="option" aria-selected={false} onClick={() => chooseMine(it)} className="flex min-h-12 w-full cursor-pointer items-center gap-2.5 border-0 bg-transparent px-3 py-1.5 text-left font-[inherit] hover:bg-muted/70">
                    <History className="size-4 shrink-0 text-primary" aria-hidden="true" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm font-semibold text-foreground">{it.name}</span>
                      <span className="truncate text-xs text-muted-foreground">Você já prescreveu{it.instructions ? `: ${it.instructions}` : ''}</span>
                    </span>
                  </button>
                </li>
              ))}
              {found?.catalog.map((m) => (
                <li key={`cat-${m.p}`} className="border-0 border-t border-solid border-border/60 first:border-t-0">
                  <button type="button" role="option" aria-selected={false} onClick={() => chooseMed(m)} className="flex min-h-12 w-full cursor-pointer items-center gap-2.5 border-0 bg-transparent px-3 py-1.5 text-left font-[inherit] hover:bg-muted/70">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm font-semibold text-foreground">{m.p}</span>
                      <span className="truncate text-xs text-muted-foreground">{m.s !== m.p ? `${m.s} · ` : ''}{m.a.length === 1 ? [m.a[0].c, m.a[0].f].filter(Boolean).join(' · ') : `${m.a.length} apresentações`}</span>
                    </span>
                    {m.t === 'G' ? <Badge variant="outline" size="xs">Genérico</Badge> : null}
                    {m.j === 'P' ? <Badge variant="warning-light" size="xs">Tarja preta</Badge> : m.j === 'R' ? <Badge variant="warning-light" size="xs">Retém receita</Badge> : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {aux.tarja && TARJA_NOTE[aux.tarja] ? (
        <p className="m-0 flex items-start gap-2 rounded-lg border border-solid border-warning/50 bg-warning/10 px-3 py-2 text-xs text-foreground" role="note">
          <TriangleAlert className="mt-px size-4 shrink-0 text-warning" aria-hidden="true" />{TARJA_NOTE[aux.tarja]}
        </p>
      ) : null}

      {pos ? (
        <div className="flex flex-col gap-2.5 rounded-xl border border-solid border-border bg-muted/30 p-2.5">
          {!aux.pack ? <Row label="Forma">{UNITS.map((u) => <Opt key={u} on={pos.unit === u} onClick={() => setPos({ unit: u, dose: doseOptions(u).includes(pos.dose) ? pos.dose : 1 })}>{u}</Opt>)}</Row> : null}
          <Row label={`Dose (${unitText(pos.unit, 2)})`}>
            {doses.map((d) => <Opt key={d} on={pos.dose === d} onClick={() => setPos({ dose: d })}>{d === 0.5 ? '½' : d.toLocaleString('pt-BR')}</Opt>)}
            <Input type="number" inputMode="decimal" min={0} step="any" value={doses.includes(pos.dose) ? '' : String(pos.dose)} onChange={(e) => { const n = Number(e.target.value.replace(',', '.')); if (n > 0) setPos({ dose: n }); }} placeholder="outra" aria-label={`Item ${index + 1}: outra dose`} className="h-11 w-20 bg-card text-base" />
          </Row>
          <Row label="Frequência">{FREQS.map((f) => <Opt key={f.k} on={pos.freq === f.k} onClick={() => setPos({ freq: f.k })}>{f.label}</Opt>)}</Row>
          <Row label="Duração">{DURATIONS.map((d) => <Opt key={String(d)} on={pos.days === d} onClick={() => setPos({ days: pos.days === d ? null : d })}>{d === 'continuo' ? 'Uso contínuo' : `${d} dias`}</Opt>)}</Row>
          <Row label="Quando (opcional)">{WHENS.map((w) => <Opt key={w} on={pos.when === w} onClick={() => setPos({ when: pos.when === w ? null : w })}>{w}</Opt>)}</Row>
        </div>
      ) : item.name.trim().length >= 2 ? (
        <Button variant="outline" className="h-11 self-start px-4" onClick={() => setPos({})}>Montar o modo de usar por toques</Button>
      ) : null}

      {/* Via da folha: na receita impressa os itens saem agrupados por via. Tocar na via marcada desmarca. */}
      <Row label="Via (na folha, os itens saem agrupados por ela)">
        {RX_ROUTES.map((r) => <Opt key={r} on={item.via === r} onClick={() => setVia(item.via === r ? '' : r)}>{r}</Opt>)}
      </Row>

      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Modo de usar</span>
        <ReuiTextarea value={item.instructions} onChange={(e) => onChange({ instructions: e.target.value.slice(0, 400) })} placeholder="Escolha as opções acima ou escreva" aria-label={`Item ${index + 1}: modo de usar`} className="min-h-16 text-base" />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Quantidade</span>
        <Input value={item.quantity} onChange={(e) => onChange({ quantity: e.target.value.slice(0, 60) })} placeholder="Ex.: 1 caixa" aria-label={`Item ${index + 1}: quantidade`} className="h-11 text-base" />
      </label>
    </div>
  );
}
