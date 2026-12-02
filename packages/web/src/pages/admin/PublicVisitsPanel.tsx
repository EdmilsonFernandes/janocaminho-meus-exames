/**
 * Páginas públicas (02/12/26): quem visitou a landing, a calculadora e o simulador SEM login,
 * de onde veio e quantos abriram o cadastro / criaram conta. Fonte: GET /admin/public-visits.
 *
 * Visitante = um navegador (código anônimo). A mesma pessoa em dois aparelhos conta duas vezes;
 * quem limpa os dados do navegador vira visitante novo. Não há nome, e-mail nem IP aqui.
 */
import { useEffect, useState } from 'react';
import { API_URL, token } from '../../config';
import { Frame, FramePanel } from '@/components/reui/frame';

interface Stats {
  days: number;
  trackingSince: string | null;
  totals: { visitors: number; views: number; openedSignup: number; created: number };
  pages: Array<{ page: string; visitors: number; views: number; openedSignup: number; created: number; lastDay: string }>;
  sources: Array<{ source: string; visitors: number; created: number }>;
  daily: Array<{ day: string; visitors: number; views: number }>;
}

const PERIODS = [7, 30, 90] as const;
const LABELS: Record<string, string> = {
  '/': 'Página inicial', '/landing': 'Página inicial (landing)', '/calculadora-mounjaro': 'Calculadora de doses',
  '/calculadora-tirzepatida': 'Calculadora › tirzepatida', '/calculadora-ozempic': 'Calculadora › Ozempic',
  '/calculadora-wegovy': 'Calculadora › Wegovy', '/calculadora-retatrutida': 'Calculadora › retatrutida',
  '/simulador-hormonal': 'Simulador hormonal', '/calculadora-de-esteres': 'Simulador hormonal (ésteres)',
  '/saude-esportiva': 'Saúde esportiva', '/features': 'Recursos', '/faq': 'Dúvidas frequentes',
  '/como-validamos': 'Como validamos', '/para-medicos': 'Para médicos', '/termos': 'Termos', '/privacidade': 'Privacidade',
};
const SOURCES: Record<string, string> = { direto: 'Direto (digitou ou link sem origem)' };
const shortDay = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—');

function Tile({ value, label, hint }: { value: string; label: string; hint?: string }) {
  return (
    <Frame>
      <FramePanel className="px-3.5 py-3">
        <div className="text-[24px] leading-tight font-extrabold text-foreground tabular-nums">{value}</div>
        <div className="text-[12.5px] font-semibold text-muted-foreground">{label}</div>
        {hint ? <div className="mt-0.5 text-[11.5px] text-muted-foreground">{hint}</div> : null}
      </FramePanel>
    </Frame>
  );
}

export function PublicVisitsPanel() {
  const [days, setDays] = useState<(typeof PERIODS)[number]>(30);
  const [data, setData] = useState<Stats | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    fetch(`${API_URL}/admin/public-visits?days=${days}`, { headers: { Authorization: `Bearer ${token()}` } })
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<Stats>; })
      .then((d) => { if (alive) setData(d); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [days]);

  const t = data?.totals;
  const maxDay = Math.max(1, ...(data?.daily ?? []).map((d) => d.visitors));

  return (
    <div className="dx-island flex max-w-full min-w-0 flex-col gap-4 overflow-hidden" data-public-visits>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[18px] font-extrabold text-foreground">Páginas públicas</div>
          <div className="text-[13px] text-muted-foreground">
            Quem visitou o site sem login, por qual página, de onde veio e quantos chegaram ao cadastro. Cada navegador conta como um visitante; não há nome nem e-mail.
            {data?.trackingSince ? <> Medindo desde {shortDay(data.trackingSince)}/{data.trackingSince.slice(0, 4)}.</> : null}
          </div>
        </div>
        <div className="flex gap-1.5" role="group" aria-label="Período">
          {PERIODS.map((p) => (
            <button key={p} type="button" aria-pressed={days === p} onClick={() => setDays(p)}
              className={`min-h-[44px] cursor-pointer rounded-[10px] border border-solid px-3.5 text-[13px] font-bold transition-colors sm:min-h-[36px] ${days === p ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-transparent text-foreground'}`}>
              {p} dias
            </button>
          ))}
        </div>
      </div>

      {failed ? (
        <Frame><FramePanel className="px-4 py-3 text-[13px] text-muted-foreground">Não consegui carregar as visitas agora. Tente atualizar a página.</FramePanel></Frame>
      ) : null}

      {!failed && data && t && t.visitors === 0 ? (
        <Frame><FramePanel className="px-4 py-4">
          <div className="text-[14px] font-bold text-foreground">Ainda sem visitas registradas neste período</div>
          <div className="mt-1 text-[13px] text-muted-foreground">A contagem começou em 02/12/2026. As visitas de antes dessa data não foram medidas.</div>
        </FramePanel></Frame>
      ) : null}

      {!failed && data && t && t.visitors > 0 ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile value={t.visitors.toLocaleString('pt-BR')} label="Visitantes" hint={`${t.views.toLocaleString('pt-BR')} páginas abertas`} />
            <Tile value={t.openedSignup.toLocaleString('pt-BR')} label="Abriram o cadastro" hint={`${pct(t.openedSignup, t.visitors)} dos visitantes`} />
            <Tile value={t.created.toLocaleString('pt-BR')} label="Criaram conta" hint={`${pct(t.created, t.visitors)} dos visitantes`} />
            <Tile value={pct(t.created, t.openedSignup)} label="Terminaram o cadastro" hint="de quem abriu a tela de cadastro" />
          </div>

          <Frame><FramePanel className="px-4 py-3.5">
            <div className="mb-2 text-[14px] font-bold text-foreground">Por página</div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] border-collapse text-[13px]">
                <thead>
                  <tr className="text-left text-[12px] text-muted-foreground">
                    <th className="py-1.5 pr-3 font-semibold">Página</th>
                    <th className="px-2 py-1.5 text-right font-semibold">Visitantes</th>
                    <th className="px-2 py-1.5 text-right font-semibold">Aberturas</th>
                    <th className="px-2 py-1.5 text-right font-semibold">Abriram cadastro</th>
                    <th className="px-2 py-1.5 text-right font-semibold">Criaram conta</th>
                    <th className="py-1.5 pl-2 text-right font-semibold">Última visita</th>
                  </tr>
                </thead>
                <tbody>
                  {data.pages.map((p) => (
                    <tr key={p.page} className="border-0 border-t border-solid border-border">
                      <td className="py-2 pr-3"><div className="font-semibold text-foreground">{LABELS[p.page] ?? p.page}</div><div className="font-mono text-[11.5px] text-muted-foreground">{p.page}</div></td>
                      <td className="px-2 py-2 text-right font-bold text-foreground tabular-nums">{p.visitors}</td>
                      <td className="px-2 py-2 text-right text-muted-foreground tabular-nums">{p.views}</td>
                      <td className="px-2 py-2 text-right text-foreground tabular-nums">{p.openedSignup} <span className="text-muted-foreground">({pct(p.openedSignup, p.visitors)})</span></td>
                      <td className="px-2 py-2 text-right text-foreground tabular-nums">{p.created} <span className="text-muted-foreground">({pct(p.created, p.visitors)})</span></td>
                      <td className="py-2 pl-2 text-right text-muted-foreground tabular-nums">{shortDay(p.lastDay)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-2 text-[12px] text-muted-foreground">"Abriram cadastro" e "Criaram conta" contam visitantes que passaram por esta página no período; quem viu duas páginas entra nas duas linhas.</div>
          </FramePanel></Frame>

          <div className="grid gap-3 lg:grid-cols-2">
            <Frame><FramePanel className="px-4 py-3.5">
              <div className="mb-2 text-[14px] font-bold text-foreground">De onde vieram</div>
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {data.sources.map((s) => (
                  <li key={s.source} className="flex items-baseline justify-between gap-3 text-[13px]">
                    <span className="min-w-0 truncate text-foreground">{SOURCES[s.source] ?? s.source}</span>
                    <span className="shrink-0 text-muted-foreground tabular-nums"><strong className="font-bold text-foreground">{s.visitors}</strong> {s.visitors === 1 ? 'visitante' : 'visitantes'} · {s.created} {s.created === 1 ? 'conta' : 'contas'}</span>
                  </li>
                ))}
              </ul>
            </FramePanel></Frame>

            <Frame><FramePanel className="px-4 py-3.5">
              <div className="mb-2 text-[14px] font-bold text-foreground">Visitantes por dia</div>
              <div className="flex h-24 items-end gap-[3px]" role="img" aria-label="Visitantes por dia no período">
                {data.daily.map((d) => (
                  <div key={d.day} title={`${shortDay(d.day)}: ${d.visitors} ${d.visitors === 1 ? 'visitante' : 'visitantes'}`} className="min-w-[3px] flex-1 rounded-t-[3px] bg-primary/70" style={{ height: `${Math.max(4, (d.visitors / maxDay) * 100)}%` }} />
                ))}
              </div>
              {data.daily.length ? <div className="mt-1 flex justify-between text-[11.5px] text-muted-foreground tabular-nums"><span>{shortDay(data.daily[0].day)}</span><span>último dia: {shortDay(data.daily[data.daily.length - 1].day)} (hoje pode estar incompleto)</span></div> : null}
            </FramePanel></Frame>
          </div>
        </>
      ) : null}
    </div>
  );
}
