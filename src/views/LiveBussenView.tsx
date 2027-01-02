import { PanelRightClose, PanelRightOpen } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { LIVE_VERVERS_MS, type LiveBus, type LiveBussenAntwoord } from '../../shared/liveBussen';
import { heeftRol } from '../../shared/toegang';
import { BusRij } from '../components/livebussen/BusRij';
import { BusTechniek } from '../components/livebussen/BusTechniek';
import { KaartVak, type KaartGeheugen, type Keuze } from '../components/livebussen/KaartVak';
import { Callout } from '../components/Callout';
import { Skeleton } from '../components/Skeleton';
import { LijstKaart } from '../components/RecordRij';
import { Button } from '../components/primitives';
import { EmptyState, Foutkaart, PageHeader, PageShell } from '../components/ui';
import { apiJson } from '../lib/api';
import { BUS_TECHNIEK_ROLLEN, type TechniekGeheugen } from '../lib/busTechniek';
import { formatSyncedTime } from '../lib/format';
import { bussenInBeeld, eigenRit, laatstePlaats, nieuwsteStand, schermStaat, sorteerBussen, tellingTekst } from '../lib/liveBussen';
import { verminderdeBeweging } from '../lib/motion';
import { startRustigePoll } from '../lib/rustigePoll';
import { useMinWidth } from '../lib/useMinWidth';
import { cn } from '../lib/ui';
import { useZelfLadend } from '../lib/zelfLadend';
import type { Shift, User } from '../types';

/** Telefoon: de kaart boven de lijst. Vanaf `lg` vult de kaart het venster en ligt de lijst erop,
 *  net breed genoeg voor dienst, loop en "vertrekt 16:58" op één regel, ook met een schuifbalk. */
const KADER = 'relative max-lg:space-y-4 lg:[--lijst-b:23rem]';
/** Onder `lg` (Jarno 30-12: ruimer) drie vijfde van wat er tussen de bovenbalk en de
 *  onderbalk te zien is, dan staan er nog rijen onder. `svh` en niet `dvh`: anders
 *  groeit de kaart mee met de balken van de browser. Nooit lager dan de knoppen met de
 *  bron eronder; op een laag scherm blijft er dan ernaast plaats om te schuiven. */
const KAART_HOOGTE = cn(
  'max-lg:h-[calc((100svh-var(--sticky-top)-var(--dock-h)-max(0.75rem,env(safe-area-inset-bottom)))*0.6)] max-lg:min-h-[10.5rem]',
  'max-md:[@media(max-height:27rem)]:w-[calc(100%-3.5rem)]',
  'lg:h-[calc(100dvh-15.5rem)] lg:min-h-[26rem]',
);
const PANEEL = 'absolute bottom-3 right-3 top-3 flex w-[var(--lijst-b)] flex-col overflow-hidden rounded-2xl bg-paper ring-1 ring-hairline elev-2';
/** Dicht: alleen de knop, op een vlak waar de kaart niet door schijnt. */
const PANEEL_DICHT = 'absolute right-3 top-3 rounded-lg bg-paper elev-1';

/** Ligt de lijst open op de kaart? Eén keuze per toestel, zonder iets van de persoon. */
const LIJST_KEUZE = 'vhb-live-lijst';
const lijstKeuze = () => {
  try { return window.localStorage.getItem(LIJST_KEUZE) !== 'dicht'; } catch { return true; }
};

const rijVan = (bus: string | null | undefined) => (bus ? document.getElementById(`live-bus-${bus}`) : null);
/** Wat er schuift als je door de lijst gaat: op een computer de lijst zelf, op een telefoon de pagina. */
const schuifVak = (rij: HTMLElement | null) => rij?.closest('[data-live-lijst], [data-scroll-root]') ?? null;

/**
 * Wijzig de lijst en houd één rij op haar plaats op het scherm, ook als er
 * hogerop een andere dichtklapt of als haar plaats in de lijst wijzigt. Meten
 * kan pas als de lijst al gewijzigd is, vandaar flushSync.
 */
const metRijVast = (rij: HTMLElement | null, wijzig: () => void) => {
  const stond = rij?.getBoundingClientRect().top ?? 0;
  flushSync(wijzig);
  const vak = schuifVak(rij);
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
 * van een kwartier geleden zegt niets. Alleen de defecten en de keuring van een
 * opengeklapte bus gelden vijf minuten, tot het scherm weggaat.
 */
export function LiveBussenView({ currentUser, shifts }: { currentUser: User; shifts: Shift[] }) {
  // De stand met het moment waarop ze op dit toestel binnenkwam: samen met het
  // uur van de server geeft dat het juiste uur, ook op een toestel dat voorloopt.
  const [binnen, setBinnen] = useState<{ stand: LiveBussenAntwoord; op: number } | null>(null);
  const [gekozen, setGekozen] = useState<Keuze | null>(null);
  const metTechniek = heeftRol(currentUser, BUS_TECHNIEK_ROLLEN);
  const techniek = useRef<TechniekGeheugen>(new Map());
  const kaartGeheugen = useRef<KaartGeheugen>({ stand: null, geschoven: null, gevolgd: null });
  const breed = useMinWidth(1024);
  const [lijst, setLijst] = useState(lijstKeuze);
  const lijstVak = useRef<HTMLDivElement>(null);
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
    if (!rij || !vak) return null;
    const beeld = leest.current.breed ? schuifVak(rij)?.getBoundingClientRect() : null;
    if (vak.bottom <= (beeld?.top ?? 0) || vak.top >= (beeld?.bottom ?? window.innerHeight)) return null;
    return beeld || rij.parentElement!.getBoundingClientRect().top <= 0 ? rij : null;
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
  // Alleen oude plaatsen: dan weten we niet wat er rijdt, en zeggen we dus ook geen aantal.
  const laatste = binnen && bussen.length === 0 ? laatstePlaats(binnen.stand, nuMs) : null;
  const mijnDiensten = useMemo(() => shifts.filter((s) => String(s.driverId) === String(currentUser.id)), [shifts, currentUser.id]);
  const eigen = (b: LiveBus) => eigenRit(b, mijnDiensten);

  /** De rij van een bus helemaal in beeld, met de gegevens die openklapten. Past dat niet (een laag venster), dan vanaf haar begin. */
  const toonRij = (bus: string) => {
    const rij = rijVan(bus);
    const past = !rij || rij.offsetHeight <= (schuifVak(rij)?.clientHeight ?? Infinity);
    rij?.scrollIntoView({ block: past ? 'nearest' : 'start', behavior: verminderdeBeweging() ? 'auto' : 'smooth' });
  };

  // Een rij klapt open en brengt de kaart naar haar bus. Klapt er hogerop een
  // andere dicht, dan blijft de rij onder de vinger.
  const kiesRij = (bus: string) => {
    const nogEens = gekozen?.bus === bus;
    metRijVast(nogEens ? null : rijVan(bus), () => setGekozen({ bus, via: 'lijst', toonKaart: nogEens, bovenaan: nogEens && gekozen.bovenaan }));
    if (!nogEens) toonRij(bus);
  };
  // Een bus die op de kaart gekozen is: op een telefoon staat ze bovenaan de
  // lijst, vlak onder de kaart; op een computer schuift de lijst naar haar rij,
  // en alleen bij de tik zelf. Staat de lijst daar dicht, dan gaat ze open op die
  // bus: anders zijn haar gegevens nergens te lezen. Een tweede tik op de kaart
  // laat los, behalve als haar gegevens net niet te zien zijn.
  const vanKaart = gekozen?.bovenaan ? gekozen.bus : null;
  const kiesOpKaart = (bus: string | null) => {
    const los = bus === null || (gekozen?.bus === bus && (!breed || lijst));
    flushSync(() => {
      setGekozen(los ? null : { bus, via: 'kaart', bovenaan: true });
      if (breed && !los) setLijst(true);
    });
    if (breed && !los) toonRij(bus);
  };
  const zetLijst = (open: boolean) => {
    setLijst(open);
    try { window.localStorage.setItem(LIJST_KEUZE, open ? 'open' : 'dicht'); } catch { /* dan geldt de keuze tot het scherm weggaat */ }
  };

  const metStand = staat === 'vers' || staat === 'oud';
  const om = formatSyncedTime(binnen?.stand.opgehaald ? Date.parse(binnen.stand.opgehaald) : null);

  const lijstOpen = breed && lijst;
  const rijen = sorteerBussen(bussen, eigen, breed ? null : vanKaart).map((b) => (
    <BusRij key={b.bus} bus={b} eigen={eigen(b)} gekozen={gekozen?.bus === b.bus} kaartKnop={!breed} nuMs={nuMs} onKies={kiesRij} extra={metTechniek && <BusTechniek bus={b.bus} geheugen={techniek} />} />
  ));

  return (
    <PageShell breed>
      <PageHeader
        view="live-bussen"
        title="Live voertuigen"
        description={metStand ? (
          <span className="inline-flex items-center gap-2">
            <span aria-hidden="true" className={staat === 'vers' && !laatste ? 'h-2 w-2 shrink-0 rounded-full bg-emerald-500' : 'h-2 w-2 shrink-0 rounded-full bg-slate-400'} />
            <span>{laatste ? 'Bijgewerkt' : `${tellingTekst(bussen)} · bijgewerkt`} om {om}</span>
          </span>
        ) : 'Waar onze bussen nu rijden.'}
      />

      {!binnen ? (
        zl.fout ? <Foutkaart boodschap={zl.fout} offline={!online} onOpnieuw={zl.opnieuw} bezig={zl.laden} /> : (
          <div className={KADER} role="status" aria-label="De bussen laden">
            <Skeleton className={cn('w-full rounded-2xl', KAART_HOOGTE)} />
            {(!breed || lijst) && <div className={cn('space-y-3', breed && PANEEL, breed && 'p-4')}>{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-11 w-full shrink-0 rounded-2xl lg:h-12" />)}</div>}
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
          {laatste ? (
            <EmptyState title="Geen recente posities" message={`De laatste positie die we van onze bussen hebben, is van ${laatste}.${staat === 'vers' ? ' Rijden er nu bussen, dan geeft De Lijn niet door waar ze zijn.' : ''}`} />
          ) : bussen.length === 0 ? <EmptyState title="Er rijdt nu geen bus" message="Zodra een van onze bussen vertrekt, zie je hem hier." /> : (
            <div className={KADER}>
              <KaartVak bussen={bussen} gekozen={gekozen} nuMs={nuMs} onKies={kiesOpKaart} geheugen={kaartGeheugen} lijst={lijstVak} lijstOpen={lijstOpen} className={KAART_HOOGTE} />
              <div ref={lijstVak} data-lijst-op-kaart={breed || undefined} className={!breed ? undefined : lijst ? PANEEL : PANEEL_DICHT}>
                {breed ? (
                  <>
                    {/* Eén knop die van naam wisselt: zo blijft de focus erop staan. */}
                    <div className={cn('flex items-center justify-between gap-2', lijst && 'border-b border-hairline py-2 pl-4 pr-2.5')}>
                      {lijst && <h2 className="text-card-title">Bussen</h2>}
                      <Button key="lijst" size="sm" icon={lijst ? <PanelRightClose size={16} aria-hidden="true" /> : <PanelRightOpen size={16} aria-hidden="true" />} onClick={() => zetLijst(!lijst)}>{lijst ? 'Verberg lijst' : 'Toon lijst'}</Button>
                    </div>
                    {lijst && (
                      <div data-live-lijst className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                        <ul aria-label="Bussen" className="divide-y divide-hairline-subtle">{rijen}</ul>
                      </div>
                    )}
                  </>
                ) : <LijstKaart aria-label="Bussen">{rijen}</LijstKaart>}
              </div>
            </div>
          )}
          <p className="text-body-sm text-slate-500">Bron: De Lijn.{!laatste && ' Een positie kan tot een minuut oud zijn.'}</p>
        </div>
      )}
    </PageShell>
  );
}
