import { type ReactNode } from 'react';
import { Card, CardHeader } from '../Card';
import { MicroLabel } from '../primitives';
import { AllesGedaan, Fout, GeenBereik, LegeLijst, NietGevonden } from '../illustraties';

export const FAMILIES = ['slate', 'oker', 'amber', 'emerald', 'red', 'blue', 'rose'] as const;
export const STAPPEN = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900] as const;
// Statische klassenlijst: Tailwind v4 genereert alleen wat letterlijk in de
// bron staat — een template-string zou lege vlakken geven.
export const SWATCH: Record<(typeof FAMILIES)[number], Record<(typeof STAPPEN)[number], string>> = {
  slate: { 50: 'bg-slate-50', 100: 'bg-slate-100', 200: 'bg-slate-200', 300: 'bg-slate-300', 400: 'bg-slate-400', 500: 'bg-slate-500', 600: 'bg-slate-600', 700: 'bg-slate-700', 800: 'bg-slate-800', 900: 'bg-slate-900' },
  oker: { 50: 'bg-oker-50', 100: 'bg-oker-100', 200: 'bg-oker-200', 300: 'bg-oker-300', 400: 'bg-oker-400', 500: 'bg-oker-500', 600: 'bg-oker-600', 700: 'bg-oker-700', 800: 'bg-oker-800', 900: 'bg-oker-900' },
  amber: { 50: 'bg-amber-50', 100: 'bg-amber-100', 200: 'bg-amber-200', 300: 'bg-amber-300', 400: 'bg-amber-400', 500: 'bg-amber-500', 600: 'bg-amber-600', 700: 'bg-amber-700', 800: 'bg-amber-800', 900: 'bg-amber-900' },
  emerald: { 50: 'bg-emerald-50', 100: 'bg-emerald-100', 200: 'bg-emerald-200', 300: 'bg-emerald-300', 400: 'bg-emerald-400', 500: 'bg-emerald-500', 600: 'bg-emerald-600', 700: 'bg-emerald-700', 800: 'bg-emerald-800', 900: 'bg-emerald-900' },
  red: { 50: 'bg-red-50', 100: 'bg-red-100', 200: 'bg-red-200', 300: 'bg-red-300', 400: 'bg-red-400', 500: 'bg-red-500', 600: 'bg-red-600', 700: 'bg-red-700', 800: 'bg-red-800', 900: 'bg-red-900' },
  blue: { 50: 'bg-blue-50', 100: 'bg-blue-100', 200: 'bg-blue-200', 300: 'bg-blue-300', 400: 'bg-blue-400', 500: 'bg-blue-500', 600: 'bg-blue-600', 700: 'bg-blue-700', 800: 'bg-blue-800', 900: 'bg-blue-900' },
  rose: { 50: 'bg-rose-50', 100: 'bg-rose-100', 200: 'bg-rose-200', 300: 'bg-rose-300', 400: 'bg-rose-400', 500: 'bg-rose-500', 600: 'bg-rose-600', 700: 'bg-rose-700', 800: 'bg-rose-800', 900: 'bg-rose-900' },
};

export const BUTTON_VARIANTS = ['primary', 'secondary', 'ghost', 'success', 'warning', 'danger', 'dangerSolid', 'ink'] as const;
export const BADGE_TONES = ['slate', 'oker', 'emerald', 'red', 'amber', 'blue'] as const;
export const CHIP_TONES = ['slate', 'oker', 'emerald', 'red', 'amber', 'blue', 'rose'] as const;
export const CARD_TONES = ['default', 'muted', 'dashed', 'accent', 'warning', 'danger', 'success', 'info'] as const;
export const STATUSSEN = ['pending', 'accepted', 'approved', 'rejected', 'cancelled'];
export const ACCOUNT_STATUSSEN = ['actief', 'gepauzeerd'];
export const RADII = [['md', 'rounded-md'], ['lg', 'rounded-lg'], ['xl', 'rounded-xl'], ['2xl', 'rounded-2xl'], ['3xl', 'rounded-3xl']] as const;
export const ICOON_LADDER = [12, 14, 16, 18, 20, 24] as const;

export const RIJEN = [
  { id: '1', naam: 'Bart Peeters', dienst: '2601', status: 'approved', geldig: '2025-12-01', dagen: -12 },
  { id: '2', naam: 'An Claes', dienst: '2614', status: 'pending', geldig: '2026-10-10', dagen: 17 },
  { id: '3', naam: 'Tom Wouters', dienst: '2632', status: 'rejected', geldig: '2027-11-27', dagen: 430 },
];

export function Sectie({ id, titel, uitleg, children }: { id: string; titel: string; uitleg?: string; children: ReactNode }) {
  return (
    <Card as="section" padding="md" className="space-y-4 scroll-mt-20" id={id} aria-labelledby={`${id}-titel`}>
      <CardHeader title={<span id={`${id}-titel`}>{titel}</span>} description={uitleg} />
      {children}
    </Card>
  );
}

export function Rij({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-2 sm:grid-cols-[9rem_1fr] sm:items-start">
      <MicroLabel className="pt-2">{label}</MicroLabel>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

export const INHOUD = [
  ['merk', 'Merk'], ['kleur', 'Kleur'], ['typografie', 'Typografie'], ['maat', 'Maat en beweging'], ['knoppen', 'Knoppen'], ['labels', 'Badges en chips'],
  ['kaarten', 'Kaarten'], ['zijvak', 'Zijvak en menu'], ['personen', 'Personen'], ['formulier', 'Formulier'], ['tabel', 'Tabel'], ['feedback', 'Feedback'],
  ['illustraties', 'Lege schermen en meldingen'], ['overlays', 'Overlays'], ['tabs', 'Tabs'], ['meldingsvlak', 'Callout'], ['cijfers', 'Cijfers'], ['lagen', 'Lagen'],
] as const;

export const Z_LADDER = [
  ['z-sticky', 10, 'plakkende koppen, vaste kolom'], ['z-sticky-kop', 20, 'plakkende thead'], ['z-sticky-hoek', 25, 'hoekcel'], ['z-laag', 20, 'zwevend in de inhoud'],
  ['z-topbar', 30, 'topbar'], ['z-zwevend', 40, 'popover, dock, scrim zijbalk'], ['z-zijbalk', 50, 'zijbalk'], ['z-menu', 60, 'topbar- en rijmenu'],
  ['z-modal', 100, 'Modal, SlideOver, Sheet'], ['z-dimmer', 110, 'dimmer'], ['z-modal-boven', 120, 'bevestiging boven een modal'], ['z-actiemenu', 125, 'ActieMenu'],
  ['z-toast', 130, 'toast, installatiehint'], ['z-kiezer', 140, 'DatePicker'], ['z-skiplink', 150, 'skip-link'],
] as const;
export const ELEVATIE = [['elev-0', 'vlak, alleen haarlijn'], ['elev-pil', 'pil in Segmented'], ['elev-1', 'kaart, tegel, tabel'], ['elev-2', 'popover, menu, dock, toast'], ['elev-3', 'slide-over, sheet'], ['elev-4', 'modal']] as const;

export const ILLUSTRATIES = [
  { naam: 'Lege lijst', El: LegeLijst },
  { naam: 'Alles afgehandeld', El: AllesGedaan },
  { naam: 'Geen verbinding', El: GeenBereik },
  { naam: 'Laden mislukt', El: Fout },
  { naam: 'Geen resultaten', El: NietGevonden },
] as const;
