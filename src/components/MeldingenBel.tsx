import { Suspense, useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { useAppDataContext } from '../app/AppDataContext';
import { lazyWithRetry } from '../lib/lazyRetry';
import { cn } from '../lib/ui';
import type { View } from '../types';
import { CountUp } from './CountUp';
import { IconButton } from './primitives';
import { useDropdown } from './useDropdown';

/**
 * Bel in de topbar (meldingencentrum, 06-09): draagt de ongelezen-teller als
 * stille goud-badge — geen rood, geen puls. Bij staf staat de knop Open taken
 * ernaast met zijn eigen teller; deze bel telt alleen wat er voor jóu
 * binnenkwam. Leest uit de datalaag (useMeldingenData), die door Realtime
 * mee-ververst.
 *
 * Sinds 21-09 opent hij een paneel in plaats van meteen het scherm (puntje
 * Jarno). Dat paneel is lazy: de bel staat in de topbar en dus in de
 * hoofdbundel, het paneel (motion, acht iconen) hoort daar niet bij — zelfde
 * afspraak als WerkvoorraadMenu. De chunk wordt al opgehaald zodra de muis de
 * knop raakt, dus bij de klik staat hij er meestal al.
 */
const laadMeldingenPaneel = () => import('./MeldingenPaneel');
// Met vangnet (lazyWithRetry): de bel staat buiten de foutgrens van het
// scherm, dus een verlopen chunk na een deploy gaf hier het crashscherm van
// de hele app. De voorlading slikt haar fout: de klik probeert het opnieuw.
const LazyMeldingenPaneel = lazyWithRetry(() => laadMeldingenPaneel().then((m) => ({ default: m.MeldingenPaneel })));
// De vraag "Alle meldingen wissen?" zit in dezelfde chunk (29-11).
const LazyWissenVraag = lazyWithRetry(() => laadMeldingenPaneel().then((m) => ({ default: m.MeldingenWissenVraag })));
const laadVooruit = () => { void laadMeldingenPaneel().catch(() => {}); };

export function MeldingenBel({ onNavigate, actief = false, plannerweergave = false }: {
  onNavigate: (view: View) => void;
  actief?: boolean;
  plannerweergave?: boolean;
}) {
  const { ongelezenMeldingen } = useAppDataContext();
  const { open, setOpen, wortel } = useDropdown({ mobielVol: true, terugBijVouwen: plannerweergave });
  const [wisVraag, setWisVraag] = useState(false);
  // De vraag blijft gemount zodra het paneel één keer open was: zo staat ze
  // klaar vóór de klik op "Alles wissen" (zie hieronder) en speelt haar
  // uitgang ook na het sluiten nog af.
  const [vraagKlaar, setVraagKlaar] = useState(false);
  useEffect(() => { if (open) setVraagKlaar(true); }, [open]);

  return (
    <div ref={wortel} className="relative">
      <IconButton
        label={ongelezenMeldingen > 0 ? `Meldingen (${ongelezenMeldingen} ongelezen)` : 'Meldingen'}
        title="Meldingen"
        variant="ghost"
        size="sm"
        onClick={() => setOpen((v) => !v)}
        onPointerEnter={laadVooruit}
        onFocus={laadVooruit}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-current={actief ? 'page' : undefined}
        className={cn('relative', (open || actief) && 'bg-slate-100 text-slate-800')}
      >
        <Bell size={16} />
        {ongelezenMeldingen > 0 && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-oker-500 px-1 text-2xs font-bold text-slate-950 ring-2 ring-paper"
          >
            <CountUp value={ongelezenMeldingen} badge format={(n) => (n > 9 ? '9+' : n)} />
          </span>
        )}
      </IconButton>

      {open && (
        <Suspense fallback={null}>
          <LazyMeldingenPaneel
            onNavigate={onNavigate}
            onSluit={() => setOpen(false)}
            onWisAlles={() => {
              // Eerst de focus op de bel: de vraag onthoudt bij het openen
              // waar de focus stond en zet ze daar terug bij het sluiten, en
              // het knopje in het paneel bestaat dan niet meer.
              wortel.current?.querySelector<HTMLElement>('[aria-expanded]')?.focus({ preventScroll: true });
              setOpen(false);
              setWisVraag(true);
            }}
          />
        </Suspense>
      )}
      {/* Al gemount (dicht) terwijl het paneel open is: zo opent de vraag in
          dezelfde commit waarin het paneel sluit en neemt ze op de telefoon
          zijn plaats in de historiek over (lagen.ts), zonder een luie
          tussenstap waarin het paneel zijn terugstap al opruimt. Een eigen
          Suspense, anders verborg een laadpauze van de vraag het paneel. */}
      {vraagKlaar && (
        <Suspense fallback={null}>
          <LazyWissenVraag open={wisVraag} onClose={() => setWisVraag(false)} />
        </Suspense>
      )}
    </div>
  );
}
