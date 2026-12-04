import { useCallback, useEffect, useMemo, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { API_URL } from '../../../config';
import { openBlobFile, printDocument } from '../../../utils/nativeDoc';
import { EMPTY_LETTERHEAD, type Letterhead, type RxItem } from '../../../utils/clinicDoc';

export interface OwnKit { id: string; name: string; exams: string[] }
export interface RxTemplate { id: string; name: string; items: RxItem[]; notes: string }
/** Um timbrado salvo — o médico pode ter um por lugar de atendimento. */
export interface LetterheadProfile { id: string; label: string; letterhead: Letterhead }
export interface DocSettings {
  /** Timbrado ATIVO (o que sai nos documentos). */
  letterhead: Letterhead | null;
  examKits: OwnKit[];
  rxTemplates: RxTemplate[];
  /** Assinatura digitalizada, como imagem embutida. Vazio = ainda não tem. */
  signatureDataUrl: string;
  letterheads: LetterheadProfile[];
  activeLetterheadId: string | null;
}

const EMPTY: DocSettings = { letterhead: null, examKits: [], rxTemplates: [], signatureDataUrl: '', letterheads: [], activeLetterheadId: null };
export const newId = (): string => Math.random().toString(36).slice(2, 12);

/**
 * O que o servidor precisa para montar o PDF. Timbrado ativo, assinatura e nome do médico vêm do
 * banco; o corpo traz só o conteúdo. `guides` = "Separar guias" (uma folha por guia).
 */
export type DocPdfBody =
  | { kind: 'exam-order'; exams: readonly string[]; indication?: string; convenio?: string; guides?: { label: string; exams: string[] }[]; at?: string }
  | { kind: 'prescription'; items: readonly RxItem[]; notes?: string; convenio?: string; at?: string };

/**
 * Saída do documento. No APP (sem impressão direta) pede o PDF ao servidor e abre a folha de
 * compartilhamento — o médico imprime, salva ou manda pelo WhatsApp um PDF de verdade. No
 * computador abre o diálogo de impressão com a folha HTML. Se o PDF falhar (sem conexão), cai na
 * folha HTML, como antes.
 */
export async function outputDocument(opts: { title: string; html: string; token: string; patientId: string; pdf: DocPdfBody }): Promise<void> {
  if (!Capacitor.isNativePlatform()) { await printDocument(opts.title, opts.html); return; }
  try {
    const r = await fetch(`${API_URL}/doctor/patients/${opts.patientId}/documents/pdf`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opts.token}` }, body: JSON.stringify(opts.pdf),
    });
    if (!r.ok) throw new Error('pdf');
    const slug = opts.title.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'documento';
    await openBlobFile(await r.blob(), `${slug}.pdf`);
  } catch { await printDocument(opts.title, opts.html); }
}

const asLetterhead = (x: unknown): Letterhead | null => (x && typeof x === 'object' ? { ...EMPTY_LETTERHEAD, ...(x as Partial<Letterhead>) } : null);

/** A resposta do servidor em `DocSettings`. Servidor antigo não manda assinatura nem lista de timbrados: vazio. */
export function parseDocSettings(d: unknown): DocSettings {
  const o = (d && typeof d === 'object' ? d : {}) as Record<string, unknown>;
  const letterheads = Array.isArray(o.letterheads)
    ? o.letterheads.flatMap((p) => {
      if (!p || typeof p !== 'object') return [];
      const q = p as Record<string, unknown>;
      const letterhead = asLetterhead(q.letterhead);
      const id = String(q.id ?? '');
      return id && letterhead ? [{ id, label: String(q.label ?? ''), letterhead }] : [];
    })
    : [];
  return {
    letterhead: asLetterhead(o.letterhead),
    examKits: Array.isArray(o.examKits) ? (o.examKits as OwnKit[]) : [],
    rxTemplates: Array.isArray(o.rxTemplates) ? (o.rxTemplates as RxTemplate[]) : [],
    signatureDataUrl: typeof o.signatureDataUrl === 'string' ? o.signatureDataUrl : '',
    letterheads,
    activeLetterheadId: o.activeLetterheadId == null ? null : String(o.activeLetterheadId),
  };
}

/** O servidor já conhece assinatura e timbrados múltiplos? (só então a tela mostra esses recursos) */
export const serverHasDocExtras = (d: unknown): boolean =>
  !!d && typeof d === 'object' && ('signatureDataUrl' in (d as object) || 'letterheads' in (d as object));

/** Timbrado, kits e modelos do médico. `save` manda só a parte que mudou (o servidor não mexe no resto). */
export function useDocSettings(token: string, enabled = true) {
  const [settings, setSettings] = useState<DocSettings>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  /** true quando o servidor devolveu os campos novos (assinatura, timbrados múltiplos). */
  const [extras, setExtras] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`${API_URL}/doctor/doc-settings`, { headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) throw new Error();
      const d = await r.json();
      setSettings(parseDocSettings(d));
      setExtras(serverHasDocExtras(d));
      setFailed(false);
    } catch { setFailed(true); } finally { setLoaded(true); }
  }, [token]);

  useEffect(() => { if (enabled) void load(); }, [enabled, load]);

  const save = useCallback(async (patch: Partial<DocSettings>): Promise<string | null> => {
    try {
      const r = await fetch(`${API_URL}/doctor/doc-settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(patch) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) return (d as { error?: string })?.error || 'Não foi possível salvar.';
      setSettings(parseDocSettings(d));
      return null;
    } catch { return 'Sem conexão. Tente de novo.'; }
  }, [token]);

  return { settings, loaded, failed, extras, save, reload: load };
}

/** O que salvar quando a lista de timbrados muda: o ativo passa a ser o `letterhead` dos documentos. */
export function profilesPatch(next: LetterheadProfile[], activeId: string | null): Partial<DocSettings> | string {
  const act = next.find((p) => p.id === activeId) ?? next[0];
  if (!act) return 'Mantenha ao menos um timbrado.';
  return { letterhead: act.letterhead, letterheads: next, activeLetterheadId: act.id };
}

/** O que salvar quando o médico edita o timbrado que está em uso (a cópia dentro da lista acompanha). */
export function activeProfilePatch(profiles: LetterheadProfile[], activeId: string | null, letterhead: Letterhead): Partial<DocSettings> {
  return { letterhead, letterheads: profiles.map((p) => (p.id === activeId ? { ...p, letterhead } : p)), activeLetterheadId: activeId };
}

/** Timbrados múltiplos e assinatura para o formulário do timbrado. `undefined` = servidor sem o recurso. */
export interface LetterheadExtras {
  profiles: LetterheadProfile[];
  /** Id do timbrado em uso (null = ainda não há nenhum). */
  activeId: string | null;
  signatureDataUrl: string;
  /** Salva a assinatura ('' apaga). Devolve a mensagem de erro, ou null. */
  onSignature: (dataUrl: string) => Promise<string | null>;
  /** Salva a lista de timbrados e qual é o ativo. Devolve a mensagem de erro, ou null. */
  onProfiles: (next: LetterheadProfile[], activeId: string | null) => Promise<string | null>;
}

export function useLetterheadExtras({ settings, extras, save, fallback }: {
  settings: DocSettings;
  extras: boolean;
  save: (patch: Partial<DocSettings>) => Promise<string | null>;
  /** Começo do primeiro timbrado quando a lista ainda está vazia. */
  fallback: Letterhead | null;
}): LetterheadExtras | undefined {
  const [seedId] = useState(newId);
  // Servidor novo sem nenhum timbrado na lista: o atual vira o primeiro.
  const profiles = useMemo<LetterheadProfile[]>(() => settings.letterheads.length
    ? settings.letterheads
    : [{ id: seedId, label: 'Consultório principal', letterhead: settings.letterhead ?? fallback ?? { ...EMPTY_LETTERHEAD } }], [settings.letterheads, settings.letterhead, fallback, seedId]);
  const activeId = settings.activeLetterheadId && profiles.some((p) => p.id === settings.activeLetterheadId) ? settings.activeLetterheadId : profiles[0]?.id ?? null;
  const onProfiles = useCallback(async (next: LetterheadProfile[], id: string | null) => {
    const patch = profilesPatch(next, id);
    return typeof patch === 'string' ? patch : save(patch);
  }, [save]);
  const onSignature = useCallback((dataUrl: string) => save({ signatureDataUrl: dataUrl }), [save]);
  return useMemo(() => (extras ? { profiles, activeId, signatureDataUrl: settings.signatureDataUrl, onSignature, onProfiles } : undefined), [extras, profiles, activeId, settings.signatureDataUrl, onSignature, onProfiles]);
}
