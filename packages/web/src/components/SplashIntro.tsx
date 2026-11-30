import { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Box } from '@mui/material';
import { DrExameRobot } from './DrExameRobot';

/**
 * Abertura do app — "o pulso que vira nome" (30/11/26).
 *
 * Coreografia completa (~2,4 s, 1ª abertura do dia):
 *  1. NASCE: o splash nativo é teal (#20B2AA); um círculo escuro cresce do centro e um ponto
 *     de luz acende — a troca de cor teal→escuro, que antes era um "pulo", vira o começo da cena.
 *  2. ANDA: o ponto corre e desenha um batimento (ECG).
 *  3. VIRA NOME: no pico, "Dr. Exame" é escrito da esquerda p/ a direita (contorno → preenchido).
 *  4. LOGO: o robô chega por último com mola + anel de luz; ✨ da IA e o slogan fecham.
 *
 * Versão curta (~1,1 s): demais aberturas do dia e prefers-reduced-motion — só círculo,
 * robô e nome, sem batimento. Quem abre o app várias vezes por dia não espera à toa.
 *
 * Perf: só transform/opacity/stroke-dashoffset (compositor no WebView Android). Robô em SVG
 * (DrExameRobot) — nada de <img> (fix 29/09: PNG não decodificado pinta preto no WebView).
 */

const DAY_KEY = 'drx.splashIntroDay';

/** Decide UMA vez (no boot). Completa em toda abertura do zero (30/11/26: só na 1ª do dia o dono
 *  quase nunca via — abrir do zero já é raro; voltar do segundo plano não mostra splash nenhum).
 *  Curta com prefers-reduced-motion e no NAVEGADOR (lá a página recarrega muito; 2,6 s a cada F5 pesa). */
export function pickSplashMode(): 'full' | 'short' {
  try {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return 'short';
    if (!Capacitor.isNativePlatform()) return 'short';
    localStorage.setItem(DAY_KEY, new Date().toDateString()); // mantido p/ diagnóstico
    return 'full';
  } catch {
    return 'short';
  }
}

/** Quanto tempo a cena precisa antes de começar a sair (o App usa isso no boot timer). */
export const SPLASH_HOLD_MS = { full: 2600, short: 1100 } as const;

const ECG = 'M10 196 H120 L134 196 L146 150 L160 236 L172 176 L184 196 H330';

export const SplashIntro = ({ mode, isExiting = false }: { mode: 'full' | 'short'; isExiting?: boolean }) => {
  // escala única p/ telas estreitas (palco desenhado em 340px; 320px de tela não pode cortar)
  const [scale] = useState(() => (typeof window === 'undefined' ? 1 : Math.min(1, (window.innerWidth - 20) / 340)));
  const full = mode === 'full';

  return (
    <Box
      className={`si-root ${full ? 'si-full' : 'si-short'}`}
      role="img"
      aria-label="Dr. Exame — seu assistente de saúde com IA"
      sx={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        overflow: 'hidden',
        bgcolor: '#20B2AA', // = splash nativo (capacitor.config.ts) → handoff sem pulo de cor
        userSelect: 'none',
        pointerEvents: isExiting ? 'none' : 'auto',
        animation: isExiting ? 'siExit 420ms cubic-bezier(0.4, 0, 0.2, 1) forwards' : 'none',
      }}
    >
      <div className="si-reveal" />
      <div className="si-grain" />
      <div className="si-aura" />
      <div className="si-stage" style={{ transform: `scale(${scale})` }}>
        <div className="si-halo" />
        <div className="si-robot">
          <DrExameRobot size={112} />
        </div>
        <div className="si-spark" aria-hidden>✨</div>
        {/* Batimento + nome: tudo revelado por "cortinas" HTML que deslizam (transform) — roda na
            placa de vídeo mesmo com o app carregando. Antes: stroke-dashoffset/offset-path em SVG,
            que dependem do processador principal e engasgavam bem na hora do boot (30/11/26). */}
        {full && (
          <div className="si-ecgwrap" aria-hidden>
            <svg className="si-svg" viewBox="0 0 340 300">
              <defs>
                <linearGradient id="siEcg" x1="0" x2="1">
                  <stop offset="0" stopColor="#178f89" stopOpacity="0.2" />
                  <stop offset="0.5" stopColor="#2dd4bf" />
                  <stop offset="1" stopColor="#9ff5ec" />
                </linearGradient>
              </defs>
              <path className="si-ecg" d={ECG} />
            </svg>
            <div className="si-ecgcover" />
            <div className="si-penx"><div className="si-peny"><div className="si-dot" /></div></div>
          </div>
        )}
        <div className="si-word">Dr. Exame</div>
        {full && <div className="si-wordcover" aria-hidden />}
        <div className="si-tag">Seu assistente de saúde com IA</div>
      </div>

      <style>{`
        .si-root .si-reveal { position:absolute; left:50%; top:50%; width:24px; height:24px; margin:-12px; border-radius:50%;
          background:#031412; transform:scale(0); animation: siReveal 620ms cubic-bezier(.7,0,.2,1) 80ms forwards; }
        .si-short .si-reveal { animation-duration:420ms; animation-delay:0ms; }
        @keyframes siReveal { to { transform: scale(90); } }
        .si-root .si-grain { position:absolute; inset:0; background-image: radial-gradient(rgba(255,255,255,.045) 1px, transparent 1px);
          background-size:32px 32px; opacity:0; animation: siFade 600ms ease-out 1400ms forwards; }
        .si-root .si-aura { position:absolute; left:50%; top:44%; width:520px; height:520px; margin:-260px; border-radius:50%;
          background: radial-gradient(circle, rgba(32,178,170,.22) 0%, rgba(23,143,137,.08) 55%, transparent 75%); opacity:0;
          animation: siFade 900ms ease-out 1500ms forwards, siBreathe 3.8s ease-in-out 2400ms infinite alternate; }
        .si-short .si-aura { animation-delay: 300ms, 1200ms; }
        @keyframes siBreathe { from { transform:scale(.97) } to { transform:scale(1.06) } }
        @keyframes siFade { to { opacity:1 } }

        .si-root .si-stage { position:absolute; left:50%; top:50%; width:340px; height:300px; margin:-150px 0 0 -170px; transform-origin:center; }
        .si-root .si-svg { position:absolute; inset:0; width:340px; height:300px; overflow:visible; }

        .si-root .si-ecgwrap { position:absolute; inset:0; opacity:0; animation: siFade 1ms linear 380ms forwards, siOut 380ms ease-in 1450ms forwards; }
        /* invisíveis até o fundo escuro cobrir o centro (~380 ms): antes disso a cortina escura apareceria sobre o teal */
        .si-root .si-ecg { fill:none; stroke:url(#siEcg); stroke-width:3; stroke-linecap:round; stroke-linejoin:round; }
        /* cortina do batimento: cobre a linha e desliza p/ a direita junto com a caneta (linear = sincronia) */
        .si-root .si-ecgcover { position:absolute; left:4px; top:136px; width:336px; height:112px; background:#031412;
          will-change:transform; animation: siSlide320 900ms linear 420ms forwards, siOut 1ms linear 1330ms forwards; }
        @keyframes siSlide320 { to { transform: translateX(330px) } }
        .si-root .si-penx { position:absolute; left:4px; top:190px; width:12px; height:12px; will-change:transform;
          animation: siSlide320 900ms linear 420ms forwards, siOut 260ms ease-in 1330ms forwards; }
        /* sobe/desce no pico — % = posição x de cada vértice do traçado (andamento linear) */
        .si-root .si-peny { width:12px; height:12px; will-change:transform; animation: siBeat 900ms linear 420ms forwards; }
        @keyframes siBeat { 0%,38.8% { transform:translateY(0) } 42.5% { transform:translateY(-46px) } 46.9% { transform:translateY(40px) }
          50.6% { transform:translateY(-20px) } 54.4%,100% { transform:translateY(0) } }
        .si-root .si-dot { width:12px; height:12px; border-radius:50%; background:#eafffb;
          box-shadow: 0 0 8px 2px rgba(45,212,191,.9), 0 0 20px 6px rgba(32,178,170,.55);
          transform:scale(0); animation: siBorn 380ms cubic-bezier(.34,1.6,.4,1) 300ms forwards; }
        @keyframes siBorn { to { transform:scale(1) } }
        @keyframes siOut { to { opacity:0 } }

        .si-root .si-word { position:absolute; left:0; right:0; top:168px; text-align:center;
          font: 800 46px/1.1 "Poppins", "Inter", system-ui, sans-serif; letter-spacing:-0.5px;
          background: linear-gradient(135deg, #ffffff 0%, #ccfbf1 45%, #2dd4bf 100%);
          -webkit-background-clip:text; background-clip:text; color:transparent; }
        /* cortina do nome com "ponta de caneta" brilhante na borda esquerda */
        .si-root .si-wordcover { position:absolute; left:36px; top:160px; width:268px; height:72px; background:#031412;
          will-change:transform; animation: siSlide268 640ms cubic-bezier(.45,0,.3,1) 1180ms forwards, siOut 1ms linear 1820ms forwards; }
        .si-root .si-wordcover::before { content:''; position:absolute; left:-1px; top:10px; bottom:10px; width:2px; border-radius:2px;
          background:#9ff5ec; box-shadow:0 0 10px 2px rgba(45,212,191,.85); }
        @keyframes siSlide268 { to { transform: translateX(272px) } }
        .si-full .si-word { opacity:0; animation: siFade 1ms linear 1170ms forwards; }
        .si-short .si-word { opacity:0; transform: translateY(8px); animation: siUp 420ms cubic-bezier(.2,.8,.2,1) 220ms forwards; }
        @keyframes siUp { to { opacity:1; transform:none } }

        .si-root .si-robot { position:absolute; left:50%; top:22px; width:112px; height:112px; margin-left:-56px; opacity:0;
          transform: translateY(18px) scale(.6);
          animation: siRobotIn 620ms cubic-bezier(.34,1.45,.4,1) 1650ms forwards, siBob 3.4s ease-in-out 2400ms infinite; }
        .si-short .si-robot { animation-delay: 120ms, 900ms; }
        @keyframes siRobotIn { to { opacity:1; transform: translateY(0) scale(1) } }
        @keyframes siBob { 0%,100% { transform: translateY(0) } 50% { transform: translateY(-5px) } }
        .si-root .si-halo { position:absolute; left:50%; top:22px; width:112px; height:112px; margin-left:-56px; border-radius:50%;
          border:1.5px solid rgba(45,212,191,.5); opacity:0; animation: siRing 1100ms cubic-bezier(0,.2,.8,1) 1800ms forwards; }
        .si-short .si-halo { animation-delay: 260ms; }
        @keyframes siRing { 0% { opacity:.8; transform:scale(.9) } 100% { opacity:0; transform:scale(1.8) } }
        .si-root .si-spark { position:absolute; left:calc(50% + 88px); top:150px; font-size:20px; opacity:0; transform:scale(0) rotate(-40deg);
          animation: siSpark 520ms cubic-bezier(.34,1.8,.4,1) 2050ms forwards; }
        .si-short .si-spark { animation-delay: 480ms; }
        @keyframes siSpark { to { opacity:1; transform:scale(1) rotate(0) } }
        .si-root .si-tag { position:absolute; left:0; right:0; top:262px; text-align:center; color:rgba(240,253,250,.85);
          font: 600 14px "Inter", system-ui, sans-serif; letter-spacing:.01em; opacity:0; transform:translateY(6px);
          animation: siUp 480ms ease-out 2200ms forwards; }
        .si-short .si-tag { animation-delay: 520ms; }

        @keyframes siExit { 0% { opacity:1; transform:scale(1) } 100% { opacity:0; transform:scale(1.05); visibility:hidden } }

        @media (prefers-reduced-motion: reduce) {
          .si-root .si-reveal { animation:none; transform:scale(90); }
          .si-root .si-robot, .si-root .si-word, .si-root .si-tag, .si-root .si-spark, .si-root .si-grain, .si-root .si-aura {
            animation: siFade 300ms ease-out forwards !important; transform:none; }
          .si-root .si-halo, .si-root .si-ecgwrap, .si-root .si-wordcover { display:none; }
        }
      `}</style>
    </Box>
  );
};
