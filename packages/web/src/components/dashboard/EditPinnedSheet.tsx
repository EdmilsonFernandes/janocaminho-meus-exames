// Folha "Escolha até 4 atalhos" (plano de evolução, 03/12/26) — onde a pessoa escolhe as telas que
// ficam a 1 toque na Home e a ordem dos cartões ("Para você" | "Ordem padrão"). Bottom sheet ReUI
// (Sheet side="bottom"): lista agrupada como no menu "Mais", cada tela um CardCheckbox (o cartão
// inteiro é clicável), contador "N de 4" e aviso suave na 5ª escolha. Salvar → PATCH /preferences/home.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Box, Button, Typography } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Badge } from '@/components/reui/badge';
import { CardCheckbox } from '@/components/reui/form-controls';
import { IconTile } from '@/components/reui/icon-tile';
import { Frame, FramePanel } from '@/components/reui/frame';
import { useReuiThemeSync } from '@/components/reui/useReuiThemeSync';
import { GROUP_LABEL, SCREENS, type ScreenGroup, type ScreenMeta } from '../../utils/screenCatalog';
import { MAX_PINNED_SCREENS, type HomeMode } from '../../utils/homePrefs';

export const HOME_MODE_OPTIONS: ReadonlyArray<{ value: HomeMode; title: string; description: string }> = [
  { value: 'adaptive', title: 'Para você', description: 'A Home ordena os cartões pelo seu momento e pelo que você usa.' },
  { value: 'classic', title: 'Ordem padrão', description: 'Sempre a mesma ordem, para todo mundo.' },
];

const GROUP_ORDER: readonly ScreenGroup[] = ['exames', 'consultas', 'rotina', 'conta'];

const SHEET_STYLE: React.CSSProperties = {
  maxWidth: 480, margin: '0 auto', maxHeight: '90dvh', overflowY: 'auto',
  borderTopLeftRadius: 28, borderTopRightRadius: 28,
  paddingBottom: 'max(24px, env(safe-area-inset-bottom))',
};

export interface EditPinnedSheetProps {
  open: boolean;
  /** Atalhos atuais (vazio = primeira vez). */
  pinned: string[];
  /** Sugestões do servidor: vêm marcadas quando ainda não há atalho. */
  suggestions: string[];
  homeMode: HomeMode;
  onClose: () => void;
  /** Grava no servidor; a folha fecha em seguida. */
  onSave: (patch: { pinned: string[]; homeMode: HomeMode }) => void;
}

const tile = (s: ScreenMeta): ReactNode => (
  <IconTile variant="soft" size="sm" className="text-primary" aria-hidden="true"><s.icon /></IconTile>
);

export function EditPinnedSheet({ open, pinned, suggestions, homeMode, onClose, onSave }: EditPinnedSheetProps) {
  useReuiThemeSync(); // tokens do ReUI (claro/escuro) seguem o tema do app
  const [chosen, setChosen] = useState<string[]>(pinned);
  const [mode, setMode] = useState<HomeMode>(homeMode);
  const [full, setFull] = useState(false);

  // Abre sempre do estado salvo (ou das sugestões, na 1ª vez) — descarta o que foi mexido antes de fechar.
  useEffect(() => {
    if (!open) return;
    setChosen(pinned.length ? pinned : suggestions.slice(0, MAX_PINNED_SCREENS));
    setMode(homeMode);
    setFull(false);
  }, [open, pinned, suggestions, homeMode]);

  const groups = useMemo(() => {
    const by: Partial<Record<ScreenGroup, ScreenMeta[]>> = {};
    for (const s of SCREENS) (by[s.group] ??= []).push(s);
    return GROUP_ORDER.map((g) => [g, by[g] ?? []] as const).filter(([, list]) => list.length);
  }, []);

  const toggle = (route: string, on: boolean) => {
    if (!on) { setChosen((c) => c.filter((r) => r !== route)); setFull(false); return; }
    if (chosen.length >= MAX_PINNED_SCREENS) { setFull(true); return; }
    setFull(false);
    setChosen((c) => [...c, route]);
  };

  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="bottom" showCloseButton={false} className="dx-island" style={SHEET_STYLE}>
        <Box aria-hidden="true" sx={{ width: 40, height: 6, borderRadius: 999, bgcolor: 'action.disabledBackground', mx: 'auto', mb: 1 }} />
        <SheetHeader className="flex-row items-center gap-3 pr-2">
          <div className="min-w-0 flex-1">
            <SheetTitle>Escolha até {MAX_PINNED_SCREENS} atalhos</SheetTitle>
            <SheetDescription>As telas que você mais usa ficam a 1 toque no Início.</SheetDescription>
          </div>
          <Badge variant="primary-light" size="xl" data-testid="pinned-count">{chosen.length} de {MAX_PINNED_SCREENS}</Badge>
          <Button onClick={onClose} aria-label="Fechar" color="inherit" sx={{ width: 44, height: 44, minWidth: 44, p: 0, borderRadius: '12px', flexShrink: 0 }}>
            <CloseRoundedIcon sx={{ fontSize: 20 }} />
          </Button>
        </SheetHeader>

        <Box sx={{ px: 2, display: 'flex', flexDirection: 'column', gap: 1.5 }} data-testid="pinned-sheet-body">
          {full && (
            <Typography role="alert" data-testid="pinned-full" sx={{ fontSize: 13.5, fontWeight: 700, color: 'warning.main', px: 0.5 }}>
              Você já escolheu {MAX_PINNED_SCREENS} atalhos. Desmarque um para trocar.
            </Typography>
          )}
          <Frame spacing="sm" data-testid="pinned-groups">
            {groups.map(([group, list]) => (
              <FramePanel key={group} className="flex flex-col gap-2">
                <Typography component="h3" sx={{ fontSize: 12.5, fontWeight: 800, color: 'text.secondary', px: 0.5 }}>
                  {GROUP_LABEL[group]}
                </Typography>
                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1 }} role="group" aria-label={GROUP_LABEL[group]}>
                  {list.map((s) => (
                    <CardCheckbox
                      key={s.route}
                      checked={chosen.includes(s.route)}
                      onCheckedChange={(on) => toggle(s.route, on)}
                      title={s.label}
                      description={s.hint}
                      icon={tile(s)}
                    />
                  ))}
                </Box>
              </FramePanel>
            ))}
          </Frame>

          <Box sx={{ mt: 0.5 }}>
            <Typography component="h3" sx={{ fontSize: 12.5, fontWeight: 800, color: 'text.secondary', px: 0.5, mb: 1 }}>Ordem da Home</Typography>
            <Frame spacing="sm">
              <FramePanel className="flex flex-col gap-2">
                {HOME_MODE_OPTIONS.map((o) => (
                  <CardCheckbox
                    key={o.value}
                    checked={mode === o.value}
                    onCheckedChange={(on) => { if (on) setMode(o.value); }}
                    title={o.title}
                    description={o.description}
                  />
                ))}
              </FramePanel>
            </Frame>
          </Box>
        </Box>

        <Box sx={{ px: 4, pb: 2, pt: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <Button
            variant="contained"
            disableElevation
            onClick={() => { onSave({ pinned: chosen, homeMode: mode }); onClose(); }}
            data-testid="pinned-save"
            sx={{ minHeight: 48, borderRadius: '14px', textTransform: 'none', fontWeight: 800, fontSize: 15, background: 'linear-gradient(135deg,#20b2aa,#178f89)', '&:hover': { background: 'linear-gradient(135deg,#178f89,#178f89)' } }}
          >
            Salvar
          </Button>
          <Button onClick={onClose} sx={{ minHeight: 44, borderRadius: '14px', textTransform: 'none', fontWeight: 700, color: 'text.secondary' }}>
            Agora não
          </Button>
        </Box>
      </SheetContent>
    </Sheet>
  );
}

export default EditPinnedSheet;
