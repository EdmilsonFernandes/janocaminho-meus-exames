import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  User,
  Stethoscope,
  Check,
  Video,
  ArrowRight,
  FileCheck2,
  ClipboardList,
  Share2,
} from 'lucide-react';
import { Badge } from '@/components/reui/badge';

export const AudiencePathsSection = () => {
  const navigate = useNavigate();
  const [mobileAudience, setMobileAudience] = useState<'paciente' | 'medico'>('paciente');

  return (
    <section
      id="para-quem"
      className="scroll-mt-20 bg-transparent py-12 sm:py-18"
      aria-labelledby="audience-heading"
    >
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <h2
            id="audience-heading"
            className="m-0 font-heading text-2xl font-extrabold tracking-tight text-foreground sm:text-4xl"
          >
            Um fluxo claro para pacientes — e um portal organizado para médicos
          </h2>
          <p className="mt-2.5 mb-0 text-sm leading-relaxed text-muted-foreground sm:text-base">
            O paciente decide o que compartilhar e por quanto tempo. O médico recebe o histórico estruturado antes da consulta.
          </p>
        </div>

        {/* Alternador de vidro no mobile (< lg) — no desktop os 2 caminhos aparecem lado a lado */}
        <div
          role="tablist"
          aria-label="Escolher perfil: paciente ou médico"
          className="dx-glass-pill mt-5 grid grid-cols-2 gap-1 rounded-2xl p-1 lg:hidden"
        >
          {(
            [
              ['paciente', 'Sou paciente'],
              ['medico', 'Sou médico'],
            ] as const
          ).map(([id, label]) => {
            const active = mobileAudience === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setMobileAudience(id)}
                className={[
                  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border-0 px-3 text-sm font-bold transition-colors',
                  active
                    ? id === 'medico'
                      ? 'bg-[#0c1d1c] text-copper-300'
                      : 'bg-[#115e59] text-white'
                    : 'bg-transparent text-muted-foreground hover:text-foreground',
                ].join(' ')}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="mt-5 grid grid-cols-1 gap-6 lg:mt-8 lg:grid-cols-2">
          {/* Caminho 1: Pacientes */}
          <article
            className={[
              'dx-glass-surface flex-col justify-between rounded-2xl p-5 sm:p-8 lg:flex',
              mobileAudience === 'paciente' ? 'flex' : 'hidden',
            ].join(' ')}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <Badge variant="primary-light" radius="full" size="lg" className="font-bold">
                  <User className="size-3.5" aria-hidden="true" />
                  Para pacientes
                </Badge>
                <span className="text-xs font-semibold text-muted-foreground">Web e Android</span>
              </div>

              <h3 className="mt-4 mb-0 font-heading text-xl font-extrabold text-foreground sm:text-2xl">
                Organize, entenda, acompanhe e compartilhe seus exames
              </h3>
              <p className="mt-2.5 mb-0 text-sm leading-relaxed text-muted-foreground">
                Guarde seus laudos em um só lugar, acompanhe mudanças entre coletas e chegue na consulta com dúvidas objetivas.
              </p>

              <ul className="mt-5 mb-0 list-none space-y-3 p-0 text-sm text-foreground">
                {[
                  {
                    icon: FileCheck2,
                    text: 'Envie PDFs ou fotos de qualquer laboratório e veja cada valor comparado à referência.',
                  },
                  {
                    icon: ClipboardList,
                    text: 'Gere resumos educativos em português simples, Panorama da Saúde por área e roteiro para a consulta.',
                  },
                  {
                    icon: Share2,
                    text: 'Compartilhe por escopo com seu médico ou por link protegido por PIN de 6 dígitos (expira em 12h).',
                  },
                  {
                    icon: Video,
                    text: 'Teleconsulta no fluxo do app: quando seu médico agenda, você aceita o termo de telemedicina (CFM 2.314/22), paga via PIX no card da consulta e entra na chamada.',
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.text} className="flex items-start gap-3">
                      <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
                        <Icon className="size-3.5" aria-hidden="true" />
                      </span>
                      <span className="leading-relaxed">{item.text}</span>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="mt-7 flex flex-col gap-2.5 border-t border-border pt-5 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={() => navigate('/registrar')}
                className="inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border-0 bg-[#115e59] bg-[linear-gradient(135deg,#147d77,#0f5f5a)] px-5 text-sm font-bold text-white transition-[transform,filter] hover:brightness-105 active:scale-[0.98]"
              >
                <span>Criar conta de paciente</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => navigate('/entrar')}
                className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-border bg-background px-4 text-sm font-semibold text-foreground transition-colors hover:bg-muted"
              >
                Já tenho conta
              </button>
            </div>
          </article>

          {/* Caminho 2: Médicos (identidade cobre + escuro clínico coerente com /para-medicos) */}
          <article
            className={[
              'flex-col justify-between rounded-2xl border border-[#243d3b] bg-[#0c1d1c] p-5 text-[#e8eef0] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] sm:p-8 lg:flex',
              mobileAudience === 'medico' ? 'flex' : 'hidden',
            ].join(' ')}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-copper-500/35 bg-copper-500/15 px-3 py-1 text-xs font-bold text-copper-300">
                  <Stethoscope className="size-3.5" aria-hidden="true" />
                  Para médicos · CRM validado
                </span>
                <span className="text-xs font-semibold text-[#94b8b5]">Portal Web</span>
              </div>

              <h3 className="mt-4 mb-0 font-heading text-xl font-extrabold text-white sm:text-2xl">
                Receba o histórico compartilhado pronto antes da consulta
              </h3>
              <p className="mt-2.5 mb-0 text-sm leading-relaxed text-[#b9d2cf]">
                Acesse os exames que o paciente autorizou, organizados por data e marcador, sem depender de fotos soltas no WhatsApp.
              </p>

              <ul className="mt-5 mb-0 list-none space-y-3 p-0 text-sm text-[#e8eef0]">
                {[
                  'Histórico compartilhado por escopo com evolução em gráficos, valores alterados e PDF original do laudo.',
                  'Brief pré-consulta reunindo exames, perguntas enviadas pelo paciente e sinais do Health Connect quando autorizados.',
                  'Metas clínicas personalizadas por marcador e rascunho de SOAP revisado e aprovado pelo médico (registro de apoio de IA conforme Res. CFM 2.454/2026).',
                  'Agenda e teleconsulta integradas ao portal, com cobrança por PIX no card da consulta (Asaas) para atendimentos particulares.',
                ].map((text) => (
                  <li key={text} className="flex items-start gap-3">
                    <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-copper-500/20 text-copper-300">
                      <Check className="size-3.5" aria-hidden="true" />
                    </span>
                    <span className="leading-relaxed">{text}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-7 flex flex-col gap-2.5 border-t border-white/12 pt-5 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={() => navigate('/para-medicos')}
                className="inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border-0 bg-[linear-gradient(135deg,#d4a574,#b88a54)] px-5 text-sm font-bold text-[#140e04] transition-[transform,filter] hover:brightness-95 active:scale-[0.98]"
              >
                <span>Conhecer o Portal do Médico</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => navigate('/entrar/medico')}
                className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-white/25 bg-transparent px-4 text-sm font-semibold text-white transition-colors hover:bg-white/10"
              >
                Entrar com CRM
              </button>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
};
