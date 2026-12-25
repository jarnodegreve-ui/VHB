import { useMemo, useState } from 'react';
import type { ActivityLogEntry, User } from '../../types';
import type { WerkVoorkeurenBij } from '../../app/useSessie';
import { isoDate, addDagen } from '../../lib/datum';
import { Checkbox } from '../Table';
import { useDropdown } from '../useDropdown';
import { balkenVoorDag, duurKort, nuOnline, personenVoorKeuze, telBuitenlandPerDag, telPerDag, tijdOpPortaal, type AanwezigheidSessie } from '../../lib/aanwezigheid';
import { asMarkeringen, asVenster, labelStapVoor } from '../../lib/tijdAs';
import { useMinWidth } from '../../lib/useMinWidth';
import { useTijdNietMee } from './useTijdNietMee';
import { dagKort } from './activiteitsdag';

/**
 * Zoveel tijdbalken staan meteen open; de rest zit achter "Toon alle N".
 * Op een gewone werkdag zijn er twaalf tot veertig mensen actief, en dan werd
 * "Vandaag" één lange lap waar je doorheen moest scrollen om bij het
 * auditspoor eronder te komen (Jarno 18-09). Acht toont de hele ochtendploeg
 * in één oogopslag, en omdat de langst aanwezigen bovenaan staan is wie
 * wegvalt per definitie de kortste bezoeker van die dag.
 */
const BALKEN_INGEKLAPT = 8;

/** De delen van een duur voor de tegel: het grote getal en de rest klein ernaast ("38" en "u 20"). */
const duurDelen = (minuten: number): [string, string] => {
  const m = Math.max(0, Math.round(minuten));
  if (m < 60) return [String(m), 'min'];
  const rest = m % 60;
  return [String(Math.floor(m / 60)), rest === 0 ? 'u' : `u ${rest}`];
};

export function useAanwezigheid(
  vandaag: string,
  aanwezigheid: AanwezigheidSessie[],
  logins: ActivityLogEntry[],
  locatieMigratie: string | null,
  currentUser: User | undefined,
  werkVoorkeurenBij: WerkVoorkeurenBij | undefined,
) {
  // ---- Aanwezigheid: wie was wanneer actief ----
  // Bron is public.user_presence (sessies), niet meer het auditlogboek. Dat
  // laatste kende per persoon hoogstens één auth-regel per dag, dus het kon
  // alleen "was aanwezig" zeggen en nooit "van wanneer tot wanneer".
  const [gekozenDag, setGekozenDag] = useState(vandaag);
  const [alleBalken, setAlleBalken] = useState(false);
  const perDagTelling = useMemo(() => telPerDag(aanwezigheid), [aanwezigheid]);
  // Laatste 14 dagen als doorlopende reeks (dagen zonder gebruik = 0).
  const veertienDagen = useMemo(() => Array.from({ length: 14 }, (_, i) => {
    const dag = addDagen(vandaag, i - 13);
    return { day: dag, count: perDagTelling.get(dag) ?? 0, dow: new Date(`${dag}T00:00:00`).getDay() };
  }), [perDagTelling, vandaag]);
  const maxDaily = Math.max(1, ...veertienDagen.map((d) => d.count));
  const balken = useMemo(() => balkenVoorDag(aanwezigheid, gekozenDag), [aanwezigheid, gekozenDag]);
  const online = useMemo(() => nuOnline(aanwezigheid), [aanwezigheid]);
  // Een blok kleurt goud zolang het nog loopt: vandaag, van iemand die online
  // is, en eindigend op of na het huidige moment. Goud is in dit portaal de
  // kleur van "nu", dus een afgelopen periode blijft bewust neutraal.
  const nuMinuten = new Date().getHours() * 60 + new Date().getMinutes();
  const isLopend = (userId: string, totMin: number) =>
    gekozenDag === vandaag && totMin >= nuMinuten - 10 && online.some((o) => o.userId === userId);
  // balkenVoorDag sorteert al op duur, dus wie achter het uitklappen verdwijnt
  // is per definitie de kortste bezoeker van die dag.
  //
  // Plaats van aanmelden. Het filter geldt alleen op een dag waar het iets te
  // filteren heeft: wie met het filter aan naar een dag zonder buitenlandse
  // sessie bladert, ziet gewoon iedereen in plaats van een lege lijst.
  const metPlaats = !locatieMigratie;
  const [alleenBuitenland, setAlleenBuitenland] = useState(false);
  // Welke rijen de kijker zelf omklapte. Meerdere tegelijk open mag: bij "één
  // tegelijk" klapt de vorige dicht terwijl je een rij lager aantikt, en dan
  // schuift precies de rij onder je vinger weg. Een andere dag of het filter
  // omzetten begint weer rustig, met de standaard van rijStaatOpen.
  const [omgezet, setOmgezet] = useState<Set<string>>(new Set());
  const klapOm = (userId: string) => setOmgezet((s) => { const n = new Set(s); if (n.has(userId)) n.delete(userId); else n.add(userId); return n; });
  const buitenlandPerDag = useMemo(() => telBuitenlandPerDag(aanwezigheid), [aanwezigheid]);
  const buitenlandVandaagGekozen = balken.filter((b) => b.buitenland).length;
  const filterAan = metPlaats && alleenBuitenland && buitenlandVandaagGekozen > 0;
  const getoondeBalken = filterAan ? balken.filter((b) => b.buitenland) : balken;
  const zichtbareBalken = getoondeBalken.slice(0, BALKEN_INGEKLAPT);
  const restBalken = getoondeBalken.slice(BALKEN_INGEKLAPT);

  // De as: uurlijnen altijd, labels om de 2 uur op een breed scherm, om de 3
  // op een tablet en om de 6 op een telefoon. Het venster volgt álle balken
  // van de dag, niet de gefilterde, zodat de as niet verspringt als het filter
  // aan- of uitgaat.
  const isSm = useMinWidth(640);
  const isLg = useMinWidth(1024);
  const venster = useMemo(() => asVenster(balken.flatMap((b) => b.periodes)), [balken]);
  const markeringen = useMemo(
    () => asMarkeringen(venster, labelStapVoor(isLg ? 'desktop' : isSm ? 'tablet' : 'telefoon')),
    [venster, isLg, isSm],
  );
  const recentLogins = useMemo(
    () => logins.filter((e) => e.action === 'Aangemeld').sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 30),
    [logins],
  );
  const kpi = useMemo(() => {
    // Unieke personen over de week, niet de som van de dagtellingen: wie elke
    // dag rijdt telt één keer mee.
    const weekGrens = addDagen(vandaag, -6);
    const week = new Set<string>();
    for (const s of aanwezigheid) {
      if (isoDate(new Date(s.tot)) < weekGrens) continue;
      week.add(s.userId);
    }
    return { vandaag: perDagTelling.get(vandaag) ?? 0, week: week.size, online: online.length };
  }, [perDagTelling, aanwezigheid, online, vandaag]);

  // ---- Tijd op portaal (15-12): de gekozen dag, zonder wie niet meetelt ----
  const { nietMee, kies: kiesNietMee } = useTijdNietMee(currentUser, werkVoorkeurenBij);
  const tijd = useMemo(() => tijdOpPortaal(balken, nietMee), [balken, nietMee]);
  const [tijdGroot, tijdKlein] = duurDelen(tijd.totaalMin);
  const keuzePersonen = useMemo(() => personenVoorKeuze(aanwezigheid, currentUser ? String(currentUser.id) : undefined), [aanwezigheid, currentUser]);
  const minutenOpDag = useMemo(() => new Map(balken.map((b) => [b.userId, b.totaalMin])), [balken]);
  // Kiezen wie meetelt: een vlak onder de tegel op een breed scherm, een
  // sheet van onder op de telefoon. Daar staat de tegel onderaan het beeld
  // en zou een vlak eronder achter de onderbalk vallen (zoals het datumveld).
  const { open: vlakOpen, setOpen: setVlakOpen, wortel: tijdWortel } = useDropdown();
  const [sheetOpen, setSheetOpen] = useState(false);
  const keuzeOpen = isSm ? vlakOpen : sheetOpen;
  const zetMee = (userId: string, mee: boolean) => {
    const nieuw = new Set(nietMee);
    if (mee) nieuw.delete(userId); else nieuw.add(userId);
    kiesNietMee(nieuw);
  };
  const keuzeLijst = (
    keuzePersonen.length === 0 ? (
      <p className="px-3 pb-2 text-sm text-slate-500">Nog niemand actief in de laatste 14 dagen.</p>
    ) : (
      <ul aria-label="Personen">
        {keuzePersonen.map((p) => {
          const inputId = `tijd-mee-${p.userId}`;
          const min = minutenOpDag.get(p.userId);
          return (
            <li key={p.userId} className="flex items-center gap-1.5 rounded-lg pr-2 pl-1 transition-colors hover:bg-surface-soft-hover">
              <Checkbox id={inputId} checked={!nietMee.has(p.userId)} onChange={(mee) => zetMee(p.userId, mee)} label={`${p.naam} telt mee`} />
              <label htmlFor={inputId} className="flex min-w-0 flex-1 cursor-pointer items-baseline gap-2 py-1.5 select-none">
                <span className="min-w-0 truncate text-sm font-medium text-slate-700" title={p.naam}>{p.naam}</span>
                {currentUser && p.userId === String(currentUser.id) && <span className="shrink-0 text-xs text-slate-500">jij</span>}
                <span className="ml-auto shrink-0 pl-1 text-xs whitespace-nowrap text-slate-500">{min === undefined ? 'niet actief' : duurKort(min)}</span>
              </label>
            </li>
          );
        })}
      </ul>
    )
  );
  const tijdOnderschrift = `${dagKort(gekozenDag, vandaag)}, ${tijd.personen} ${tijd.personen === 1 ? 'persoon' : 'personen'}${tijd.nietMee > 0 ? `, zonder ${tijd.nietMee}` : ''}`;

  return {
    tegels: {
      kpi, tijdWortel, keuzeOpen, tijdGroot, tijdKlein, isSm, setVlakOpen, setSheetOpen, tijdOnderschrift,
      vlakOpen, nietMee, kiesNietMee, keuzeLijst, sheetOpen, gekozenDag, vandaag,
    },
    dagen: {
      kpi, maxDaily, veertienDagen, setGekozenDag, setAlleBalken, setOmgezet, gekozenDag, vandaag, metPlaats,
      buitenlandPerDag, recentLogins,
    },
    tijdbalken: {
      filterAan, omgezet, metPlaats, klapOm, markeringen, venster, isLopend, gekozenDag, vandaag,
      buitenlandVandaagGekozen, setAlleenBuitenland, setAlleBalken, setOmgezet, getoondeBalken, balken,
      locatieMigratie, zichtbareBalken, restBalken, alleBalken,
    },
  };
}

export type Aanwezigheid = ReturnType<typeof useAanwezigheid>;
