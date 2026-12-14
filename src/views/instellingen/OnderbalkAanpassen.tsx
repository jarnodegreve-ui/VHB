import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, Menu, Minus, PanelBottom, Plus } from 'lucide-react';
import { LEGE_DASHBOARD_VOORKEUREN } from '../../../shared/dashboardVoorkeuren';
import { Modal } from '../../components/Modal';
import { Button, IconButton, MicroLabel } from '../../components/primitives';
import { ModalHeader } from '../../components/ui';
import { ONDERBALK_VRIJ, STANDAARD_ONDERBALK_STAF, eigenOnderbalk, kiesbaarInOnderbalk } from '../../app/onderbalk';
import { routeVan, sidebarRoutes, type Sectie } from '../../app/routes';
import type { WerkVoorkeurenBij } from '../../app/useSessie';
import { bewaarVoorkeurDeel } from '../../lib/dashboardVoorkeuren';
import { meldSchrijffout } from '../../lib/fouten';
import { cn } from '../../lib/ui';
import type { DashboardVoorkeuren, User, View } from '../../types';

/**
 * Instellingen › Weergave › Onderbalk (alleen admin, 14-12, keuze Jarno).
 * Dashboard staat vast links en Meer vast rechts; de admin kiest de vier
 * schermen ertussen uit zijn menu, met pijltjes voor de volgorde zoals bij
 * Dashboard aanpassen. De keuze staat in de voorkeuren van zijn account
 * (sleutel `onderbalk`), dus op elk toestel; de balk zelf leest ze uit het
 * profiel (src/app/onderbalk.ts, BottomNav).
 */

/** "A, B en C". */
export const opsomming = (namen: readonly string[]): string =>
  namen.length < 2 ? namen.join('') : `${namen.slice(0, -1).join(', ')} en ${namen[namen.length - 1]}`;

const gelijk = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** Plek `index` één stap naar voren (-1) of naar achteren (+1). */
export const verplaatsPlek = (plekken: readonly View[], index: number, stap: -1 | 1): View[] => {
  const doel = index + stap;
  if (index < 0 || doel < 0 || doel >= plekken.length) return [...plekken];
  const uit = [...plekken];
  [uit[index], uit[doel]] = [uit[doel], uit[index]];
  return uit;
};

/** Zelfde voorkeuren met een andere onderbalk; null = terug naar de standaard. */
const metOnderbalk = (huidig: DashboardVoorkeuren | undefined, onderbalk: string[] | null | undefined): DashboardVoorkeuren => {
  const { onderbalk: _vorige, ...rest } = huidig ?? LEGE_DASHBOARD_VOORKEUREN;
  return onderbalk ? { ...rest, onderbalk } : rest;
};

/**
 * De eigen onderbalk van de aangemelde admin, plus kiezen en bewaren.
 * Optimistisch (klasse A, persoonlijke voorkeur): een keuze staat meteen in
 * de balk (via het profiel in de sessie) en gaat gebundeld naar de server
 * (400 ms, zoals Dashboard aanpassen). Alleen het antwoord op de laatste
 * keuze zet het profiel gelijk met de server, anders sprong de balk bij snel
 * tikken even terug. Mislukt bewaren, dan gaat de balk terug naar wat de
 * server het laatst bevestigde en meldt een toast de fout, met opnieuw
 * proberen. Sluiten en weggaan bewaren meteen wat nog wacht.
 */
export function useEigenOnderbalk(user: User, werkVoorkeurenBij: WerkVoorkeurenBij) {
  const userId = String(user.id);
  const plekken = eigenOnderbalk(user.dashboardVoorkeuren?.onderbalk, user) ?? [...STANDAARD_ONDERBALK_STAF];
  const isStandaard = gelijk(plekken, STANDAARD_ONDERBALK_STAF);

  const bevestigd = useRef<{ nr: number; waarde: string[] | undefined }>({ nr: 0, waarde: user.dashboardVoorkeuren?.onderbalk });
  const teller = useRef(0);
  const wacht = useRef<{ nr: number; waarde: string[] | null } | null>(null);
  const timer = useRef<number | null>(null);

  const zetInBalk = (waarde: string[] | null | undefined) => {
    werkVoorkeurenBij(userId, (huidig) => metOnderbalk(huidig, waarde));
  };

  const bewaarNu = async () => {
    if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null; }
    const stuk = wacht.current;
    if (!stuk) return;
    wacht.current = null;
    try {
      const server = await bewaarVoorkeurDeel({ onderbalk: stuk.waarde });
      if (stuk.nr > bevestigd.current.nr) bevestigd.current = { nr: stuk.nr, waarde: server ? server.onderbalk : stuk.waarde ?? undefined };
      if (stuk.nr === teller.current && server) werkVoorkeurenBij(userId, () => server);
    } catch (err) {
      // Een nieuwere keuze is al onderweg (of wacht nog): die bewaart de
      // eindstand en meldt zelf een fout. Een melding hier zou over een
      // keuze gaan die niet meer geldt.
      if (stuk.nr !== teller.current) return;
      zetInBalk(bevestigd.current.waarde);
      meldSchrijffout('Onderbalk opslaan', err, () => {
        // Intussen opnieuw gekozen: die keuze wint, niet deze oude.
        if (stuk.nr !== teller.current) return;
        stuur(stuk.waarde);
        void bewaarNu();
      });
    }
  };

  /** Zet de keuze meteen in de balk en noteer ze om te bewaren. */
  const stuur = (waarde: string[] | null) => {
    zetInBalk(waarde);
    teller.current += 1;
    wacht.current = { nr: teller.current, waarde };
  };

  const kies = (nieuw: readonly View[]) => {
    stuur(gelijk(nieuw, STANDAARD_ONDERBALK_STAF) ? null : [...nieuw]);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { void bewaarNu(); }, 400);
  };

  // Weg uit Instellingen terwijl er nog iets wacht: meteen bewaren.
  const bewaarNuRef = useRef(bewaarNu);
  bewaarNuRef.current = bewaarNu;
  useEffect(() => () => { void bewaarNuRef.current(); }, []);

  return { plekken, isStandaard, kies, bewaarNu };
}

/** De groepen van het menu, in dezelfde volgorde en met dezelfde woorden. */
const GROEPEN: ReadonlyArray<{ sectie: Sectie; titel: string }> = [
  { sectie: 'algemeen', titel: 'Algemeen' },
  { sectie: 'planning', titel: 'Beheer · Planning' },
  { sectie: 'afwezigheid', titel: 'Beheer · Afwezigheid' },
  { sectie: 'communicatie', titel: 'Beheer · Communicatie' },
  { sectie: 'techniek', titel: 'Techniek' },
  { sectie: 'systeem', titel: 'Systeem' },
];

const BALK_TAB = 'relative flex flex-col items-center justify-center gap-0.5 w-full py-1 min-h-11 rounded-lg text-slate-500';
// 2xs: dezelfde maat als de labels van de echte balk (BottomNav), anders klopt het voorbeeld niet.
const BALK_LABEL = 'relative z-10 max-[339px]:sr-only text-2xs font-semibold leading-tight truncate max-w-full px-0.5';

/**
 * Voorbeeld van de balk, met dezelfde opbouw en klassen als BottomNav, zodat
 * een naam hier pas afgekapt wordt waar dat ook in de echte balk gebeurt. Op
 * de telefoon is het venster even breed als de balk (allebei 0,5 rem van de
 * rand), dus loopt het voorbeeld daar over de volle breedte; op een groter
 * scherm krijgt het de breedte van een gewone telefoon. De strook steekt
 * daar 1 px onder elke rand van het venster (die rand knipt ze af), want de
 * balk heeft geen venster-rand: zo is ze tot op de pixel even breed.
 * Dashboard en Meer krimpen niet en zijn minstens 44 px breed, net als in
 * een eigen balk.
 */
function BalkVoorbeeld({ plekken }: { plekken: readonly View[] }) {
  const tabs = ['dashboard' as View, ...plekken].map((view) => {
    const r = routeVan(view);
    const Icoon = r.icoon;
    return { view, label: r.kort ?? r.label, icoon: <Icoon size={18} /> };
  });
  return (
    <div aria-hidden="true" className="shrink-0 border-b border-hairline-subtle md:px-5 md:py-3">
      <div className="bottom-dock px-1.5 py-2 max-md:-mx-px max-md:rounded-none max-md:border-x-transparent max-md:shadow-none md:mx-auto md:max-w-[377px] md:rounded-2xl">
        <ul className="flex items-center justify-around">
          {tabs.map((tab) => (
            <li key={tab.view} className={cn('flex-auto', tab.view === 'dashboard' ? 'shrink-0 min-w-11' : 'min-w-0')}>
              <div className={BALK_TAB}>
                <span className="relative z-10">{tab.icoon}</span>
                <span className={BALK_LABEL}>{tab.label}</span>
              </div>
            </li>
          ))}
          <li className="flex-auto shrink-0 min-w-11">
            <div className={BALK_TAB}>
              <span className="relative z-10"><Menu size={18} /></span>
              <span className={BALK_LABEL}>Meer</span>
            </div>
          </li>
        </ul>
      </div>
    </div>
  );
}

function SchermRij({ icoon, label, uitleg, children }: { icoon: ReactNode; label: string; uitleg: string; children?: ReactNode }) {
  return (
    <li className="flex items-center gap-2 px-3 py-2">
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-500/12 text-slate-600">{icoon}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-slate-800">{label}</p>
        <p className="truncate text-xs font-normal text-slate-500">{uitleg}</p>
      </div>
      {children}
    </li>
  );
}

const uitlegVan = (view: View): string => {
  const r = routeVan(view);
  return r.kort ? `In de balk: ${r.kort}` : r.omschrijving;
};

export function OnderbalkAanpassen({
  open,
  onClose,
  user,
  plekken,
  isStandaard,
  onChange,
}: {
  open: boolean;
  onClose: () => void;
  user: User;
  plekken: readonly View[];
  isStandaard: boolean;
  onChange: (nieuw: readonly View[]) => void;
}) {
  // Wat er net veranderde, voor schermlezers: een knop die verdwijnt (het
  // scherm schuift naar de andere lijst) zegt zelf niets meer.
  const [melding, setMelding] = useState('');
  const vol = plekken.length >= ONDERBALK_VRIJ;

  const voegToe = (view: View) => {
    if (vol || plekken.includes(view)) return;
    onChange([...plekken, view]);
    setMelding(`${routeVan(view).label} staat nu in je balk.`);
  };
  const haalWeg = (view: View) => {
    if (plekken.length <= 1) return;
    onChange(plekken.filter((v) => v !== view));
    setMelding(`${routeVan(view).label} staat niet meer in je balk.`);
  };

  const DashboardIcoon = routeVan('dashboard').icoon;

  return (
    <Modal open={open} onClose={onClose} maxWidth="md" ariaLabel="Onderbalk aanpassen" className="flex max-h-[85vh] flex-col overflow-hidden !p-0">
      <ModalHeader
        title="Onderbalk aanpassen"
        description="Kies welke vier schermen tussen Dashboard en Meer staan. Je balk past zich meteen aan, op elk toestel."
        onClose={onClose}
        leading={
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-surface-muted text-slate-700">
            <PanelBottom size={16} />
          </span>
        }
      />
      <BalkVoorbeeld plekken={plekken} />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-5">
        <p className="sr-only" aria-live="polite">{melding}</p>
        <section aria-label="In je balk" className="mb-5">
          <MicroLabel className="px-1">In je balk</MicroLabel>
          <p className="mt-1 px-1 text-xs font-normal text-slate-500">Van boven naar onder is van links naar rechts.</p>
          <ul className="mt-2 divide-y divide-hairline-subtle rounded-2xl ring-1 ring-hairline">
            <SchermRij icoon={<DashboardIcoon size={16} />} label="Dashboard" uitleg="Staat altijd links." />
            {plekken.map((view, index) => {
              const r = routeVan(view);
              const Icoon = r.icoon;
              return (
                <SchermRij key={view} icoon={<Icoon size={16} />} label={r.label} uitleg={uitlegVan(view)}>
                  <IconButton label={`${r.label} omhoog`} variant="ghost" size="sm" disabled={index === 0} onClick={() => onChange(verplaatsPlek(plekken, index, -1))}>
                    <ChevronUp size={16} />
                  </IconButton>
                  <IconButton label={`${r.label} omlaag`} variant="ghost" size="sm" disabled={index === plekken.length - 1} onClick={() => onChange(verplaatsPlek(plekken, index, 1))}>
                    <ChevronDown size={16} />
                  </IconButton>
                  <IconButton label={`${r.label} uit de balk halen`} variant="ghost" size="sm" disabled={plekken.length <= 1} onClick={() => haalWeg(view)}>
                    <Minus size={16} />
                  </IconButton>
                </SchermRij>
              );
            })}
            <SchermRij icoon={<Menu size={16} />} label="Meer" uitleg="Staat altijd rechts en opent je volledige menu." />
          </ul>
          {plekken.length <= 1 && (
            <p className="mt-2 px-1 text-xs font-normal text-slate-500">Er blijft altijd minstens één scherm tussen Dashboard en Meer staan.</p>
          )}
        </section>

        <MicroLabel className="px-1">Toevoegen</MicroLabel>
        <p className={cn('mt-1 px-1 text-xs font-normal', vol ? 'text-slate-700' : 'text-slate-500')}>
          {vol ? 'Je balk is vol. Haal eerst een scherm weg om er een ander in te zetten.' : `Nog ${ONDERBALK_VRIJ - plekken.length} ${ONDERBALK_VRIJ - plekken.length === 1 ? 'plek' : 'plekken'} vrij.`}
        </p>
        {GROEPEN.map(({ sectie, titel }) => {
          const schermen = sidebarRoutes(user, sectie).filter((r) => kiesbaarInOnderbalk(r.view, user) && !plekken.includes(r.view));
          if (schermen.length === 0) return null;
          return (
            <section key={sectie} aria-label={titel} className="mt-4">
              <MicroLabel className="px-1">{titel}</MicroLabel>
              <ul className="mt-2 divide-y divide-hairline-subtle rounded-2xl ring-1 ring-hairline">
                {schermen.map((r) => {
                  const Icoon = r.icoon;
                  return (
                    <SchermRij key={r.view} icoon={<Icoon size={16} />} label={r.label} uitleg={uitlegVan(r.view)}>
                      <IconButton label={`${r.label} toevoegen`} variant="ghost" size="sm" disabled={vol} onClick={() => voegToe(r.view)}>
                        <Plus size={16} />
                      </IconButton>
                    </SchermRij>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-hairline px-4 py-3 md:px-5">
        <Button
          variant="ghost"
          size="sm"
          disabled={isStandaard}
          onClick={() => { onChange(STANDAARD_ONDERBALK_STAF); setMelding('Je balk staat weer op de standaard.'); }}
        >
          Standaard herstellen
        </Button>
        <Button variant="primary" size="sm" onClick={onClose}>Klaar</Button>
      </footer>
    </Modal>
  );
}
