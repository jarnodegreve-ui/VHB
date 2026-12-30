import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { LIVE_VERVERS_MS, type LiveBus, type LiveBussenAntwoord } from '../../shared/liveBussen';
import { BusRij } from '../components/livebussen/BusRij';
import { KaartVak, type KaartGeheugen, type Keuze } from '../components/livebussen/KaartVak';
import { Callout } from '../components/Callout';
import { Skeleton } from '../components/Skeleton';
import { LijstKaart } from '../components/RecordRij';
import { EmptyState, Foutkaart, PageHeader, PageShell } from '../components/ui';
import { apiJson } from '../lib/api';
import { formatSyncedTime } from '../lib/format';
import { bussenInBeeld, eigenRit, nieuwsteStand, schermStaat, sorteerBussen, tellingTekst } from '../lib/liveBussen';
import { verminderdeBeweging } from '../lib/motion';
import { startRustigePoll } from '../lib/rustigePoll';
import { useMinWidth } from '../lib/useMinWidth';
import { cn } from '../lib/ui';
import { useZelfLadend } from '../lib/zelfLadend';
import type { Shift, User } from '../types';

/** Telefoon: de kaart boven de lijst. Vanaf `lg` ernaast, en de kaart blijft staan terwijl de lijst schuift. */
const RASTER = 'grid gap-4 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start lg:gap-5';
/** Onder `lg` (Jarno 30-12: ruimer) drie vijfde van wat er tussen de bovenbalk en de
 *  onderbalk te zien is, dan staan er nog rijen onder. `svh` en niet `dvh`: anders
 *  groeit de kaart mee met de balken van de browser. Nooit lager dan de knoppen met de
 *  bron eronder; op een laag scherm blijft er dan ernaast plaats om te schuiven. */
const KAART_HOOGTE = cn(
  'max-lg:h-[calc((100svh-var(--sticky-top)-var(--dock-h)-max(0.75rem,env(safe-area-inset-bottom)))*0.6)] max-lg:min-h-[10.5rem]',
  'max-md:[@media(max-height:27rem)]:w-[calc(100%-3.5rem)]',
  'lg:h-[calc(100dvh-15rem)] lg:min-h-[26rem]',
);

const rijVan = (bus: string | null | undefined) => (bus ? document.getElementById(`live-bus-${bus}`) : null);

/**
 * Wijzig de lijst en houd één rij op haar plaats op het scherm, ook als er
 * hogerop een andere dichtklapt of als haar plaats in de lijst wijzigt. Meten
 * kan pas als de lijst al gewijzigd is, vandaar flushSync.
 */
const metRijVast = (rij: HTMLElement | null, wijzig: () => void) => {
  const stond = rij?.getBoundingClientRect().top ?? 0;
  flushSync(wijzig);
  const vak = rij?.closest('[data-scroll-root]');
  const verschil = vak && rij ? rij.getBoundingClientRect().top - stond : 0;
  if (vak && verschil) vak.scrollTop += verschil;
};

/**
 * Live voertuigen (28-12): waar de eigen bussen nu rijden, voorlopig alleen voor
 * planner en admin (`LIVE_BUSSEN_ROLLEN` in shared/toegang.ts). De kaart toont
 * waar, de lijst draagt alle informatie: valt de kaart weg, dan mist er niets. Er staat nergens een naam, wie een dienst rijdt zoek
 * je op in de planning. Uitleg: docs/regels/live-bussen.md.
 *
 * Er wordt niets bewaard, ook niet in het geheugen van het scherm: een plaats
 * van een kwartier geleden zegt niets.
 */
export function LiveBussenView({ currentUser, shifts }: { currentUser: User; shifts: Shift[] }) {
  // De stand met het moment waarop ze op dit toestel binnenkwam: samen met het
  // uur van de server geeft dat het juiste uur, ook op een toestel dat voorloopt.
  const [binnen, setBinnen] = useState<{ stand: LiveBussenAntwoord; op: number } | null>(null);
  const [gekozen, setGekozen] = useState<Keuze | null>(null);
  const kaartGeheugen = useRef<KaartGeheugen>({ stand: null, geschoven: null, gevolgd: null });
  const breed = useMinWidth(1024);
  const [, tik] = useState(0);
  const bezig = useRef(false);

  // Bij een verversing blijft de open rij staan waar je ze leest, ook als ze te
  // laat wordt en dus van plaats verandert. Alleen als ze in beeld is, en op een
  // telefoon niet zolang de kaart erboven dat ook kan zijn.
  const leest = useRef<{ bus: string | undefined; breed: boolean }>({ bus: undefined, breed });
  leest.current = { bus: gekozen?.bus, breed };
  const rijInLezing = () => {
    const rij = rijVan(leest.current.bus);
    const vak = rij?.getBoundingClientRect();
    if (!rij || !vak || vak.bottom <= 0 || vak.top >= window.innerHeight) return null;
    return leest.current.breed || rij.parentElement!.getBoundingClientRect().top <= 0 ? rij : null;
  };

  const zl = useZelfLadend(async () => {
    bezig.current = true;
    try {
      const nieuw = await apiJson<LiveBussenAntwoord>('/api/live-bussen');
      metRijVast(rijInLezing(), () => setBinnen((vorig) => ({ stand: nieuwsteStand(vorig?.stand ?? null, nieuw), op: Date.now() })));
    } finally {
      bezig.current = false;
    }
  }, { boodschap: 'De plaats van de bussen kon niet laden.', focusRefresh: false });

  // Elke 20 seconden, alleen zolang het scherm in beeld is. De eerste oproep
  // van de poll valt samen met de eerste laad en doet dus niets.
  const { ververs, online } = zl;
  const onlineRef = useRef(online);
  onlineRef.current = online;
  useEffect(() => {
    let eerste = true;
    return startRustigePoll(() => {
      if (eerste) { eerste = false; return; }
      // Ook zonder nieuw antwoord worden de plaatsen op het scherm ouder.
      metRijVast(rijInLezing(), () => tik((n) => n + 1));
      if (onlineRef.current && !bezig.current) void ververs();
    }, { intervalMs: LIVE_VERVERS_MS, focusMinMs: LIVE_VERVERS_MS });
  }, [ververs]);

  const nuMs = binnen ? Date.parse(binnen.stand.nu) + Date.now() - binnen.op : 0;
  const staat = binnen ? schermStaat(binnen.stand, nuMs) : null;
  const bussen = binnen ? bussenInBeeld(binnen.stand, nuMs) : [];
  const mijnDiensten = useMemo(() => shifts.filter((s) => String(s.driverId) === String(currentUser.id)), [shifts, currentUser.id]);
  const eigen = (b: LiveBus) => eigenRit(b, mijnDiensten);

  /** De rij van een bus helemaal in beeld, met de gegevens die openklapten. */
  const toonRij = (bus: string) => rijVan(bus)?.scrollIntoView({ block: 'nearest', behavior: verminderdeBeweging() ? 'auto' : 'smooth' });

  // Een rij klapt open en brengt de kaart naar haar bus. Klapt er hogerop een
  // andere dicht, dan blijft de rij onder de vinger.
  const kiesRij = (bus: string) => {
    const nogEens = gekozen?.bus === bus;
    metRijVast(nogEens ? null : rijVan(bus), () => setGekozen({ bus, via: 'lijst', toonKaart: nogEens, bovenaan: nogEens && gekozen.bovenaan }));
    if (!nogEens) toonRij(bus);
  };
  // Een bus die op de kaart gekozen is: op een telefoon staat ze bovenaan de
  // lijst, vlak onder de kaart; op een computer schuift de lijst naar haar rij,
  // en alleen bij de tik zelf. Een tweede tik op de kaart laat los.
  const vanKaart = gekozen?.bovenaan ? gekozen.bus : null;
  const kiesOpKaart = (bus: string | null) => {
    const los = bus === null || gekozen?.bus === bus;
    flushSync(() => setGekozen(los ? null : { bus, via: 'kaart', bovenaan: true }));
    if (breed && !los) toonRij(bus);
  };

  const metStand = staat === 'vers' || staat === 'oud';
  const om = formatSyncedTime(binnen?.stand.opgehaald ? Date.parse(binnen.stand.opgehaald) : null);

  const voet = <p className="text-body-sm text-slate-500">Bron: De Lijn. Een positie kan tot een minuut oud zijn.</p>;

  return (
    <PageShell breed>
      <PageHeader
        view="live-bussen"
        title="Live voertuigen"
        description={metStand ? (
          <span className="inline-flex items-center gap-2">
            <span aria-hidden="true" className={staat === 'vers' ? 'h-2 w-2 shrink-0 rounded-full bg-emerald-500' : 'h-2 w-2 shrink-0 rounded-full bg-slate-400'} />
            <span>{tellingTekst(bussen)} · bijgewerkt om {om}</span>
          </span>
        ) : 'Waar onze bussen nu rijden.'}
      />

      {!binnen ? (
        zl.fout ? <Foutkaart boodschap={zl.fout} offline={!online} onOpnieuw={zl.opnieuw} bezig={zl.laden} /> : (
          <div className={RASTER} role="status" aria-label="De bussen laden">
            <Skeleton className={cn('w-full rounded-2xl', KAART_HOOGTE)} />
            <div className="space-y-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-11 w-full rounded-2xl lg:h-12" />)}</div>
          </div>
        )
      ) : staat === 'niet_gekoppeld' ? (
        <EmptyState title="Nog niet gekoppeld" message="Zodra de koppeling met De Lijn aan staat, zie je hier waar onze bussen rijden." />
      ) : staat === 'geen_antwoord' ? (
        <Foutkaart titel="Geen gegevens van De Lijn" boodschap="We krijgen nu niet te horen waar de bussen rijden. Het scherm probeert het vanzelf opnieuw." offline={!online} onOpnieuw={ververs} bezig={zl.verversen} />
      ) : (
        <div className="space-y-4">
          {staat === 'oud' && (
            <Callout tone="warning" compact role="status">
              {online ? 'Er komt nu niets nieuws binnen van De Lijn.' : 'Je hebt geen bereik.'} Dit is de stand van {om}.
            </Callout>
          )}
          <div className={bussen.length > 0 ? RASTER : 'space-y-4'}>
            {bussen.length > 0 && (
              <div className="space-y-2 lg:sticky lg:top-[calc(var(--sticky-top)+1rem)]">
                <KaartVak bussen={bussen} gekozen={gekozen} nuMs={nuMs} onKies={kiesOpKaart} geheugen={kaartGeheugen} className={KAART_HOOGTE} />
                {breed && voet}
              </div>
            )}
            <div className="min-w-0 space-y-4">
              {bussen.length === 0
                ? <EmptyState title="Er rijdt nu geen bus" message="Zodra een van onze bussen vertrekt, zie je hem hier." />
                : (
                  <LijstKaart aria-label="Bussen">
                    {sorteerBussen(bussen, eigen, breed ? null : vanKaart).map((b) => <BusRij key={b.bus} bus={b} eigen={eigen(b)} gekozen={gekozen?.bus === b.bus} kaartKnop={!breed} nuMs={nuMs} onKies={kiesRij} />)}
                  </LijstKaart>
                )}
              {!(breed && bussen.length > 0) && voet}
            </div>
          </div>
        </div>
      )}
    </PageShell>
  );
}
