import { Maximize, Minus, Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { plaatsLeeftijd, type LiveBus } from '../../../shared/liveBussen';
import { metRetry } from '../../lib/lazyRetry';
import { busNaam, kaartVertraging } from '../../lib/liveBussen';
import { verminderdeBeweging } from '../../lib/motion';
import { cn } from '../../lib/ui';
import { Button, IconButton } from '../primitives';
import { Skeleton } from '../Skeleton';
import type { KaartStand, LiveKaart } from './kaart';
import { KAART_BRONNEN, type KaartSoort } from './kaartBron';

/** Eigen rem: mislukt de kaart, dan blijft de lijst staan. Nooit herladen. */
const laadKaart = metRetry(() => import('./kaart'), { magHerladen: () => false });

/** Wie een bus koos en waar. Elke tik is een nieuw object, ook op dezelfde bus.
 *  `toonKaart` = de knop in de open rij of een tweede tik op die rij: dan schuift
 *  de pagina naar de kaart.
 *  `bovenaan` = op de kaart gekozen: op een telefoon staat haar rij dan eerst. */
export type Keuze = { bus: string; via: 'lijst' | 'kaart'; toonKaart?: boolean; bovenaan?: boolean };
/** Wat het scherm onthoudt als de kaart even weg is (geen gegevens, geen bussen):
 *  waar iemand ze liet staan, en welke tik de pagina en de kaart al volgden. */
export type KaartGeheugen = { stand: KaartStand | null; geschoven: Keuze | null; gevolgd: Keuze | null };

/**
 * Het vak van de kaart, met de knoppen en de naam van de bron. De kaart zelf
 * (Leaflet) komt pas mee als dit vak in beeld komt; lukt dat niet, dan staat
 * hier een rustige regel en werkt de lijst gewoon door.
 */
export function KaartVak({ bussen, gekozen, nuMs, onKies, geheugen, lijst, lijstOpen, className }: {
  bussen: readonly LiveBus[]; gekozen: Keuze | null; nuMs: number; onKies: (bus: string | null) => void;
  geheugen: RefObject<KaartGeheugen>;
  /** Het vak met de lijst, om te meten wat het van de kaart afdekt. */
  lijst: RefObject<HTMLElement | null>;
  /** De lijst ligt open op de kaart (vanaf `lg`). */
  lijstOpen: boolean; className?: string;
}) {
  const buiten = useRef<HTMLDivElement>(null);
  const vak = useRef<HTMLDivElement>(null);
  const knoppen = useRef<HTMLDivElement>(null);
  const bron = useRef<HTMLDivElement>(null);
  const [kaart, setKaart] = useState<LiveKaart | null>(null);
  const [soort, setSoort] = useState<KaartSoort>('kleur');
  const [mislukt, setMislukt] = useState(false);
  const [poging, setPoging] = useState(0);
  const kies = useRef(onKies);
  kies.current = onKies;
  const nu = useRef(gekozen);
  nu.current = gekozen;

  useEffect(() => {
    let weg = false;
    let mijn: LiveKaart | null = null;
    setMislukt(false);
    laadKaart().then(({ maakKaart }) => {
      if (weg || !vak.current) return;
      mijn = maakKaart(vak.current, {
        opKies: (bus) => kies.current(bus),
        knoppen: () => [knoppen.current, bron.current].filter((el) => el !== null),
        paneel: () => lijst.current,
        begin: geheugen.current.stand,
        opSoort: setSoort,
      });
      setKaart(mijn);
    }).catch(() => { if (!weg) setMislukt(true); });
    return () => {
      weg = true;
      if (mijn) { geheugen.current.stand = mijn.stand(); mijn.weg(); }
      setKaart(null);
    };
  }, [poging, geheugen, lijst]);

  // Vóór `zet`: die laat een kaart die zich net naast de lijst past met rust.
  useEffect(() => { kaart?.lijst(nu.current?.bus ?? null); }, [kaart, lijstOpen]);
  useEffect(() => {
    kaart?.zet(bussen.map((b) => ({
      bus: b.bus, lat: b.lat, lon: b.lon, richting: b.richting, naam: busNaam(b, nuMs),
      laat: kaartVertraging(b.vertraging), oud: plaatsLeeftijd(b.gemeten, nuMs) === 'oud',
    })), gekozen?.bus ?? null);
  });

  // Een tik op een rij brengt de kaart naar die bus; de knop in de open rij en
  // een tweede tik op die rij brengen op een telefoon ook het scherm naar de
  // kaart, of naar het vak dat zegt dat ze niet kon laden. Eén keer per tik:
  // komt de kaart later terug, dan verspringt er niets. De pagina schuift bij de
  // tik zelf en wacht nooit op de kaart: laadt die traag, dan is wie keek al
  // verder aan het lezen.
  useEffect(() => {
    if (!gekozen?.toonKaart || geheugen.current.geschoven === gekozen) return;
    geheugen.current.geschoven = gekozen;
    buiten.current?.scrollIntoView({ block: 'nearest', behavior: verminderdeBeweging() ? 'auto' : 'smooth' });
  }, [gekozen, geheugen]);
  useEffect(() => {
    if (!kaart || gekozen?.via !== 'lijst' || geheugen.current.gevolgd === gekozen) return;
    geheugen.current.gevolgd = gekozen;
    kaart.naar(gekozen.bus);
  }, [kaart, gekozen, geheugen]);

  const opnieuw = useCallback(() => setPoging((n) => n + 1), []);

  return (
    <div ref={buiten} className={cn('relative isolate overflow-hidden rounded-2xl bg-surface-muted ring-1 ring-hairline scroll-mt-[calc(var(--sticky-top)+0.75rem)]', className)}>
      {mislukt ? (
        <div role="status" className={cn('flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-body-sm text-slate-600', lijstOpen && 'lg:pr-[calc(var(--lijst-b)+2.25rem)]')}>
          <p>De kaart kon niet laden. De lijst werkt gewoon verder.</p>
          <Button variant="secondary" onClick={opnieuw}>Opnieuw</Button>
        </div>
      ) : (
        <>
          {!kaart && <Skeleton className="absolute inset-0 h-full w-full rounded-none" />}
          <div ref={vak} role="region" aria-label="Kaart met de bussen" className="live-kaart relative z-0 h-full w-full" />
          <div ref={knoppen} className="absolute right-2.5 top-2.5 z-10 flex flex-col divide-y divide-hairline overflow-hidden rounded-xl bg-paper ring-1 ring-hairline elev-1 lg:left-3 lg:right-auto lg:top-3">
            <IconButton label="Dichterbij" className="rounded-none" onClick={() => kaart?.zoom(1)}><Plus size={18} aria-hidden="true" /></IconButton>
            <IconButton label="Verder weg" className="rounded-none" onClick={() => kaart?.zoom(-1)}><Minus size={18} aria-hidden="true" /></IconButton>
            <IconButton label="Toon alle bussen" className="rounded-none" onClick={() => kaart?.toonAlles()}><Maximize size={18} aria-hidden="true" /></IconButton>
          </div>
          {/* Past het niet op één regel (een smalle kaart, een bredere letter), dan komt er een tweede. Vanaf `lg` links: rechts ligt de lijst. */}
          <div ref={bron} data-kaartbron className={cn('absolute bottom-0 right-0 z-10 flex flex-wrap justify-end gap-x-1.5 rounded-tl-md bg-paper/85 px-1.5 py-0.5 text-xs text-slate-600 lg:left-0 lg:right-auto lg:justify-start lg:rounded-tl-none lg:rounded-tr-md', lijstOpen && 'lg:max-w-[calc(100%-var(--lijst-b)-1.5rem)]')}>
            {KAART_BRONNEN[soort].map((b) => (
              <a key={b.link} href={b.link} target="_blank" rel="noopener noreferrer" className={cn('whitespace-nowrap', b.breed && 'hidden sm:inline lg:hidden xl:inline')}>{b.tekst}</a>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

