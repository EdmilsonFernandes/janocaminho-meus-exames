import { useEffect, useState } from 'react';
import { Frame, FramePanel } from '@/components/reui/frame';
import { API_URL, token } from '../../config';
import '../../doctor-v2/tw.css';
import { afterLine, detourHeadline, kindLine, pctText } from './detourStatsFormat';
import type { DetourStats } from './detourStatsTypes';

/**
 * MEDIÇÃO DO DESVIO (30/11/26, pedido do dono) — o que aconteceu com quem enviou pedido de exame, receita,
 * comprovante ou nota fiscal no lugar do resultado.
 * Fonte: /admin/detour-stats (exams com detourKind + AuditLog da ação da pessoa). Contas de teste e do
 * dono ficam de fora (mesma regra do medidor de telas).
 *
 * A pergunta que o cartão responde: o desvio funciona? Ou seja, a pessoa aceita o destino (lembrete,
 * remédio, vacina, gasto) e volta a enviar um exame de verdade — antes, 12 de 18 sumiam depois da recusa.
 */
const PERIODS = [7, 30, 90] as const;
/** Dia em que o desvio entrou no ar: antes disso todo documento que não era exame virava "falhou". */
export const DETOUR_SINCE = '2026-11-30';
/** Medido em prod em 30/11 (90 dias): depois da recusa por documento errado, 12 de 18 nunca mais enviaram nada. */
const BASELINE = 'Antes do desvio, 12 de 18 pessoas que tiveram um documento recusado nunca mais enviaram nada.';

const nf = (n: number) => n.toLocaleString('pt-BR');
const brDay = (iso: string) => iso.split('-').reverse().join('/');

function Tile({ value, label, hint }: { value: string; label: string; hint?: string }) {
  return (
    <Frame>
      <FramePanel className="px-3.5 py-3">
        <div className="text-[24px] font-extrabold leading-tight tabular-nums text-foreground">{value}</div>
        <div className="text-[12.5px] font-semibold text-muted-foreground">{label}</div>
        {hint && <div className="mt-0.5 text-[11.5px] text-muted-foreground">{hint}</div>}
      </FramePanel>
    </Frame>
  );
}

/** Barra de um tipo de documento: verde = virou algo útil, cinza = tirou da lista, claro = sem resposta. */
function KindRow({ label, total, applied, dismissed, pending }: { label: string; total: number; applied: number; dismissed: number; pending: number }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 py-2.5 sm:py-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-[13.5px] font-bold text-foreground">{label}</span>
        <span className="shrink-0 text-[13px] font-extrabold tabular-nums text-foreground">{nf(total)}</span>
      </div>
      <div className="flex h-2 overflow-hidden rounded-full bg-primary/10" aria-hidden="true">
        <div className="h-full bg-primary" style={{ width: pctText(applied, total) }} />
        <div className="h-full bg-muted-foreground/55" style={{ width: pctText(dismissed, total) }} />
        <div className="h-full bg-primary/25" style={{ width: pctText(pending, total) }} />
      </div>
      <span className="text-[12.5px] text-muted-foreground">{kindLine({ applied, dismissed, pending })}</span>
    </div>
  );
}

export function DetourStatsCard() {
  const [days, setDays] = useState<(typeof PERIODS)[number]>(30);
  const [data, setData] = useState<DetourStats | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    fetch(`${API_URL}/admin/detour-stats?days=${days}`, { headers: { Authorization: `Bearer ${token()}` } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: DetourStats) => { if (alive) setData(d); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [days]);

  const t = data?.totals;
  const hasData = !!t && t.documents > 0;
  const since = data ? brDay(data.since.slice(0, 10)) : '';

  return (
    <div className="dx-island flex min-w-0 max-w-full flex-col gap-4 overflow-hidden" data-detour-stats>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[18px] font-extrabold text-foreground">Documento que não é exame</div>
          <div className="text-[13px] text-muted-foreground">
            O que aconteceu com quem enviou pedido de exame, receita, comprovante ou nota fiscal no lugar do resultado.
            Contas de teste e do dono ficam de fora. No ar desde {brDay(DETOUR_SINCE)}/{DETOUR_SINCE.slice(0, 4)}.
          </div>
        </div>
        <div className="flex gap-1.5" role="group" aria-label="Período do desvio">
          {PERIODS.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={days === p}
              onClick={() => setDays(p)}
              className={`min-h-[44px] rounded-[10px] border px-3.5 text-[13px] font-bold transition-colors sm:min-h-[36px] ${days === p ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-transparent text-foreground hover:bg-primary/10'}`}
            >
              {p} dias
            </button>
          ))}
        </div>
      </div>

      {failed && (
        <Frame><FramePanel className="px-4 py-3 text-[13px] text-muted-foreground">
          Não consegui carregar a medição agora. Tente atualizar a página.
        </FramePanel></Frame>
      )}

      {!failed && !data && (
        <Frame><FramePanel className="px-4 py-4 text-[13px] text-muted-foreground">Carregando…</FramePanel></Frame>
      )}

      {!failed && data && !hasData && (
        <Frame><FramePanel className="px-4 py-4">
          <div className="text-[14px] font-bold text-foreground">{detourHeadline(data)}</div>
          <div className="mt-1 text-[13px] text-muted-foreground">
            Quando alguém envia pedido de exame, receita, comprovante, nota fiscal ou comprovante de vacina no lugar do
            resultado, o app oferece um destino e a contagem aparece aqui (desde {since}).
          </div>
        </FramePanel></Frame>
      )}

      {!failed && data && hasData && t && (
        <>
          {/* Resumo primeiro: a conclusão em uma frase, antes dos números. */}
          <Frame>
            <FramePanel className="px-4 py-3.5">
              <div className="text-[15px] font-bold leading-snug text-foreground">{detourHeadline(data)}</div>
              <div className="mt-1 text-[13px] leading-snug text-muted-foreground">
                {data.untyped > 0 && <>Mais {nf(data.untyped)} {data.untyped === 1 ? 'envio foi recusado' : 'envios foram recusados'} por não ser exame sem tipo reconhecido (seguem como falha comum). </>}
                Janela: de {since} a hoje.
              </div>
            </FramePanel>
          </Frame>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile value={nf(t.documents)} label="Documentos que não são exame" hint={`em ${data.days} dias`} />
            <Tile value={nf(t.applied)} label="Viraram algo útil" hint={t.acceptancePct === null ? undefined : `${t.acceptancePct}% dos documentos`} />
            <Tile value={nf(t.dismissed)} label="Tiraram da lista" hint={pctText(t.dismissed, t.documents)} />
            <Tile value={nf(t.pending)} label="Ainda sem resposta" hint={pctText(t.pending, t.documents)} />
          </div>

          {/* O resultado que importa: a pessoa voltou a enviar um exame de verdade? */}
          <Frame>
            <FramePanel className="px-4 py-3.5">
              <div className="text-[14px] font-extrabold text-foreground">Depois do documento, a pessoa voltou a enviar exame?</div>
              <ul className="mt-2 flex flex-col gap-2">
                <li className="flex flex-col gap-0.5 rounded-[12px] border border-border px-3.5 py-2.5">
                  <span className="text-[12.5px] font-bold text-muted-foreground">Quem aceitou o destino</span>
                  <span className="text-[14px] font-semibold leading-snug text-foreground">{afterLine(data.after.appliedPeople, data.after.appliedUploadedLater, 'aceitaram')}</span>
                </li>
                <li className="flex flex-col gap-0.5 rounded-[12px] border border-border px-3.5 py-2.5">
                  <span className="text-[12.5px] font-bold text-muted-foreground">Quem tirou da lista</span>
                  <span className="text-[14px] font-semibold leading-snug text-foreground">{afterLine(data.after.dismissedPeople, data.after.dismissedUploadedLater, 'tiraram da lista')}</span>
                </li>
              </ul>
              <div className="mt-2 text-[12.5px] leading-snug text-muted-foreground">{BASELINE} Vale como "voltou" qualquer exame válido enviado depois de cuidar do documento.</div>
            </FramePanel>
          </Frame>

          <Frame>
            <FramePanel className="px-4 py-2">
              <div className="pb-1 pt-2 text-[14px] font-extrabold text-foreground">Por tipo de documento</div>
              <div className="divide-y divide-border">
                {data.byKind.map((k) => <KindRow key={k.kind} {...k} />)}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 pb-1.5 pt-2 text-[12px] text-muted-foreground">
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-primary" aria-hidden="true" />virou algo útil</span>
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-muted-foreground/55" aria-hidden="true" />tirou da lista</span>
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-primary/25" aria-hidden="true" />sem resposta</span>
              </div>
            </FramePanel>
          </Frame>
        </>
      )}
    </div>
  );
}
