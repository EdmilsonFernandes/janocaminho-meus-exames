import { useCallback, useEffect, useState } from 'react';
import { API_URL } from '../../../config';
import type { Letterhead, RxItem } from '../../../utils/clinicDoc';

export interface OwnKit { id: string; name: string; exams: string[] }
export interface RxTemplate { id: string; name: string; items: RxItem[]; notes: string }
export interface DocSettings { letterhead: Letterhead | null; examKits: OwnKit[]; rxTemplates: RxTemplate[] }

const EMPTY: DocSettings = { letterhead: null, examKits: [], rxTemplates: [] };
export const newId = (): string => Math.random().toString(36).slice(2, 12);

/** Timbrado, kits e modelos do médico. `save` manda só a parte que mudou (o servidor não mexe no resto). */
export function useDocSettings(token: string, enabled = true) {
  const [settings, setSettings] = useState<DocSettings>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`${API_URL}/doctor/doc-settings`, { headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) throw new Error();
      const d = await r.json();
      setSettings({ letterhead: d.letterhead ?? null, examKits: d.examKits ?? [], rxTemplates: d.rxTemplates ?? [] });
      setFailed(false);
    } catch { setFailed(true); } finally { setLoaded(true); }
  }, [token]);

  useEffect(() => { if (enabled) void load(); }, [enabled, load]);

  const save = useCallback(async (patch: Partial<DocSettings>): Promise<string | null> => {
    try {
      const r = await fetch(`${API_URL}/doctor/doc-settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(patch) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) return d.error || 'Não foi possível salvar.';
      setSettings({ letterhead: d.letterhead ?? null, examKits: d.examKits ?? [], rxTemplates: d.rxTemplates ?? [] });
      return null;
    } catch { return 'Sem conexão. Tente de novo.'; }
  }, [token]);

  return { settings, loaded, failed, save, reload: load };
}
