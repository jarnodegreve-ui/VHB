import { useEffect, useMemo, useRef, useState } from 'react';
import { useOptioneleAppData } from '../../app/AppDataContext';
import { fetchExpectationVoorstel, saveCoverageConfig, type CoverageDayType, type CoverageOverride } from '../../lib/coverage';
import { isoDate } from '../../lib/datum';
import { kiesOpNaam, naamVanKeuze, onvolledigeRijen, rijSleutel, volgNieuweLijst, type LijstKeuze } from '../../lib/dekkingRijen';
import { aantal } from '../../lib/format';
import { useVeldfouten, useVerlaatWaarschuwing, useVuil } from '../../lib/formulier';
import { meldSchrijffout } from '../../lib/fouten';
import { bouwKalenderUitzonderingen } from '../../lib/schoolkalender';
import { notify } from '../../lib/ui';
import type { VerwachtingVoorstel } from '../../../shared/coverageGaps';
import { focusDatumFout, focusEersteFout } from '../Formulier';
import type { InstellenActies, InstellenStaat } from './InstellenPaneel';
import { sleutel, type useDekkingsInstellingen } from './useDekkingsInstellingen';

/** Eén keuze van de kalender-voorzet: naam, zetter en de keuze zelf. Ze volgt
 *  haar lijst; is die weg, dan telt de naam waarop ze gekozen was. Zo houden de
 *  feestdagen een lijst die verwijderd en opnieuw gemaakt is, en komen ze niet
 *  vast te hangen aan een lijst die er bij de keuze al stond en even zo heet.
 *  Wat tussen de keuze en het verwijderen gemaakt is, telt wel als nieuw. */
const useLijstKeuze = (lijsten: Parameters<typeof naamVanKeuze>[1]) => {
  const [[rij, naam, _k], setKeuze] = useState<[LijstKeuze, string, number]>(['', '', 0]);
  const keuze = lijsten.some((d) => d._k === rij) ? rij : volgNieuweLijst({ _k, dayType: naam }, lijsten);
  return [naamVanKeuze(keuze, lijsten), (n: string) => setKeuze([kiesOpNaam(n, lijsten), n, sleutel()]), keuze] as const;
};

/**
 * Wat de planner in het paneel Instellen van Openstaande diensten doet: de
 * lijsten, weekdagen, periodes en uitzonderingen bewerken, de kalender-voorzet,
 * het lijstenvoorstel en het opslaan. Het scherm roept deze hook aan, ook met het
 * paneel dicht: zo overleeft een onbewaarde bewerking het sluiten. `staat` en
 * `acties` gaan naar het paneel; `setVoorstellen` is voor het scherm, dat het
 * voorstel bij een andere maand weghaalt.
 */
export function useInstellenActies(
  { config, dayTypes, setDayTypes, dayTypeNames, setWeekdagKeuzes, setPeriodeKeuzes, setUitzonderingKeuzes, weekdays, weekdayPeriods, overrides }: ReturnType<typeof useDekkingsInstellingen>,
  { from, to, year, monthIndex, refetchGaps }: { from: string; to: string; year: number; monthIndex: number; refetchGaps: () => Promise<void> },
) {
  const appData = useOptioneleAppData();

  const [saving, setSaving] = useState(false);
  // Onvolledige rijen blokkeren Opslaan (tranche 3A): één fout per rij,
  // sleutel = rijSleutel.<soort>(_k), zie src/lib/dekkingRijen.ts.
  const rijFouten = useVeldfouten();
  const instellingenRef = useRef<HTMLElement | null>(null);
  const [focusFout, setFocusFout] = useState(0);

  // --- Dag-types beheren ---
  // Nieuw dag-type bovenaan toevoegen (anders verdwijnt het onder de lange
  // chips-lijsten en lijkt "toevoegen" niets te doen) + naamveld focussen.
  const firstNameRef = useRef<HTMLInputElement | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  // Uitklap-status per dag-type-kaart (vraag Jarno 20-08: met 60+ dienst-
  // chips per kaart werd het paneel onoverzichtelijk). Standaard dicht; een
  // nieuwe kaart opent meteen, anders valt er niets aan te vinken.
  const [openDayTypes, setOpenDayTypes] = useState<Set<number>>(new Set());
  const toggleDayTypeOpen = (i: number) =>
    setOpenDayTypes((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i); else next.add(i);
      return next;
    });

  const addDayType = () => {
    setDayTypes((prev) => [{ _k: sleutel(), name: '', services: [] }, ...prev]);
    // Nieuwe kaart komt vooraan: bestaande open indexen schuiven één op.
    setOpenDayTypes((prev) => new Set([0, ...Array.from(prev, (x) => x + 1)]));
    setFocusTick((t) => t + 1);
  };
  useEffect(() => {
    if (focusTick === 0) return;
    firstNameRef.current?.focus();
    firstNameRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [focusTick]);

  // Hernoemen raakt alleen de rij zelf: weekdagen, periodes en uitzonderingen
  // wijzen naar de rij (`LijstKeuze`). Leegmaken en hertypen, of onderweg de
  // naam van een andere lijst typen, verandert dus niets aan wie welke dag heeft.
  const wisDagtypeFout = (i: number) => { const k = dayTypes[i]?._k; if (k !== undefined) rijFouten.wisVeld(rijSleutel.dagtype(k)); };
  const updateDayTypeName = (i: number, name: string) => {
    wisDagtypeFout(i);
    setDayTypes((prev) => prev.map((dt, idx) => (idx === i ? { ...dt, name } : dt)));
  };

  const toggleService = (i: number, svc: string) => {
    wisDagtypeFout(i);
    setDayTypes((prev) => prev.map((dt, idx) => {
      if (idx !== i) return dt;
      const set = new Set(dt.services);
      if (set.has(svc)) set.delete(svc); else set.add(svc);
      return { ...dt, services: Array.from(set) };
    }));
  };

  const removeDayType = (i: number) => {
    const weg = dayTypes[i]?._k;
    setDayTypes((prev) => prev.filter((_, idx) => idx !== i));
    setOpenDayTypes((prev) => new Set(Array.from(prev).filter((x) => x !== i).map((x) => (x > i ? x - 1 : x))));
    // Haar dagen (weekdagen, periodes) zijn nu vanzelf leeg (`naamVanKeuze`);
    // haar uitzonderingen gaan mee weg.
    setUitzonderingKeuzes((prev) => prev.filter((o) => o.dayType !== weg));
  };

  const setWeekday = (dow: number, name: string) =>
    setWeekdagKeuzes((prev) => prev.map((x, idx) => (idx === dow ? kiesOpNaam(name, dayTypes) : x)));

  // --- Weekdag-periodes (vanaf een datum geldt een andere toewijzing) ---
  const addWeekdayPeriod = () =>
    setPeriodeKeuzes((prev) => [...prev, { _k: sleutel(), vanaf: '', weekdays: ['', '', '', '', '', '', ''] }]);
  const wisPeriodeFout = (i: number) => { const k = weekdayPeriods[i]?._k; if (k !== undefined) rijFouten.wisVeld(rijSleutel.periode(k)); };
  const setPeriodVanaf = (i: number, vanaf: string) => {
    wisPeriodeFout(i);
    setPeriodeKeuzes((prev) => prev.map((p, idx) => (idx === i ? { ...p, vanaf } : p)));
  };
  const setPeriodWeekday = (i: number, dow: number, name: string) => {
    wisPeriodeFout(i);
    setPeriodeKeuzes((prev) => prev.map((p, idx) => (idx === i ? { ...p, weekdays: p.weekdays.map((x, d) => (d === dow ? kiesOpNaam(name, dayTypes) : x)) } : p)));
  };
  const removeWeekdayPeriod = (i: number) =>
    setPeriodeKeuzes((prev) => prev.filter((_, idx) => idx !== i));

  // --- Kalender-voorzet: feestdagen + schoolvakanties 2026-2027 ------------
  // Zonder dit tikte de planner elke vakantie en feestdag handmatig in als
  // uitzondering — één vergeten krokusvakantie = wéér fantoomgaten. De
  // dag-type-koppeling is instelbaar; standaard fuzzy op de bestaande namen.
  const [kalFeest, setKalFeest, feestLijst] = useLijstKeuze(dayTypes);
  const [kalMaDiWo, setKalMaDiWo, maDiWoLijst] = useLijstKeuze(dayTypes);
  const [kalDo, setKalDo, doLijst] = useLijstKeuze(dayTypes);
  const [kalVr, setKalVr, vrLijst] = useLijstKeuze(dayTypes);
  // Standaard dicht, zoals de dag-type-kaarten (#385): het Instellen-paneel
  // moet scanbaar blijven — dit is een af-en-toe-actie, geen dagelijks werk.
  const [kalenderOpen, setKalenderOpen] = useState(false);
  // Validatiefout van de kalender-voorzet, inline bij de keuzes (fase C15)
  // — voorheen een toast die verdween voor je las wat er mis was.
  const [kalFout, setKalFout] = useState('');
  useEffect(() => {
    if (!config) return;
    const namen = (config.dayTypes || []).map((d) => d.name);
    const vind = (test: (n: string) => boolean) => namen.find((n) => test(n.toLowerCase())) ?? '';
    setKalFeest(kalFeest || vind((n) => n.includes('zondag')));
    setKalMaDiWo(kalMaDiWo || vind((n) => n.includes('ma/di/wo')));
    setKalDo(kalDo || vind((n) => n.includes('vakantie') && n.includes('donderdag')));
    setKalVr(kalVr || vind((n) => n.includes('vakantie') && n.includes('vrijdag')));
  }, [config]);
  const voegKalenderToe = () => {
    // Lokale kalenderdag, niet de UTC-dag: tussen 00:00 en 02:00 was
    // "vandaag" nog gisteren en werd een net verlopen feestdag toch voorgezet
    // terwijl de lijst eronder hem al als verlopen toonde (controle-ronde
    // 27-08, bevinding 27). Zelfde bron als overrideVandaag hieronder.
    const vandaag = isoDate(new Date());
    const { uitzonderingen, overgeslagen } = bouwKalenderUitzonderingen<LijstKeuze>({
      feestdagType: feestLijst,
      vakantieTypes: { maDiWo: maDiWoLijst, donderdag: doLijst, vrijdag: vrLijst },
      bestaande: overrides,
      vanafDatum: vandaag,
    });
    if (uitzonderingen.length === 0) {
      setKalFout(overgeslagen > 0 ? 'Alles uit de kalender staat al in de lijst.' : 'Kies eerst bij minstens één groep een dag-type.');
      return;
    }
    setKalFout('');
    setUitzonderingKeuzes((prev) => [...prev, ...uitzonderingen.map((u) => ({ ...u, _k: sleutel() }))]);
    notify(`${uitzonderingen.length} uitzondering${uitzonderingen.length === 1 ? '' : 'en'} voorgezet${overgeslagen > 0 ? ` (${overgeslagen} al gedekt)` : ''}, controleer de lijst en sla op.`, 'success');
  };
  // Voorgezet terwijl die lijst net verwijderd was: de dagen dragen dan alleen
  // haar naam. Komt er daarna een lijst met die naam bij, dan zijn het gewone
  // dagen van die lijst, anders bleven ze bij een nieuwe naam achter. Wie haar
  // naam even in de verkeerde kaart typt, of naast een lijst die zo heet een
  // langere naam begint, verplaatst er geen dag mee (tegenlezingen 22-12).
  useEffect(() => {
    setUitzonderingKeuzes((prev) => {
      const na = prev.map((o) => ({ ...o, dayType: volgNieuweLijst(o, dayTypes) }));
      return na.some((o, i) => o.dayType !== prev[i].dayType) ? na : prev;
    });
  }, [dayTypes]);

  // --- Uitzonderingen ---
  const addOverride = () => setUitzonderingKeuzes((prev) => [...prev, { _k: sleutel(), from: '', to: '', dayType: '' }]);
  const updateOverride = (i: number, field: keyof CoverageOverride, value: string) => {
    const k = overrides[i]?._k;
    if (k !== undefined) rijFouten.wisVeld(rijSleutel.uitzondering(k));
    setUitzonderingKeuzes((prev) => prev.map((o, idx) => (idx === i ? { ...o, [field]: field === 'dayType' ? kiesOpNaam(value, dayTypes) : value } : o)));
  };
  const removeOverride = (i: number) => setUitzonderingKeuzes((prev) => prev.filter((_, idx) => idx !== i));

  // Gesorteerd + verlopen gemarkeerd (nr. 5): de kalender-voorzet kan er
  // tientallen injecteren — chronologisch lezen en oude opruimen moet licht
  // blijven. De originele index reist mee voor de update/verwijder-handlers.
  const overrideVandaag = isoDate(new Date());
  const gesorteerdeOverrides = useMemo(
    () => overrides
      .map((o, i) => ({ o, i, verlopen: Boolean(o.to && o.to < overrideVandaag) }))
      .sort((a, b) => (a.o.from || '9999-99-99').localeCompare(b.o.from || '9999-99-99')),
    [overrides, overrideVandaag],
  );
  const verlopenAantal = gesorteerdeOverrides.filter((x) => x.verlopen).length;
  const ruimVerlopenOp = () => setUitzonderingKeuzes((prev) => prev.filter((o) => !(o.to && o.to < overrideVandaag)));

  // Inklap-status van de instellen-secties (nr. 4): het paneel moet één
  // scanbaar lijstje zijn — zelfde patroon als de kalender-sectie.
  const [weekdagenOpen, setWeekdagenOpen] = useState(false);
  const [uitzonderingenOpen, setUitzonderingenOpen] = useState(false);

  // Lijstenvoorstel uit de praktijk (nr. 2): wat rijdt er deze maand écht,
  // per dag-type — na een dienstregelingswissel is dat de kortste weg naar
  // kloppende lijsten.
  const [voorstelOpen, setVoorstelOpen] = useState(false);
  const [voorstelLaden, setVoorstelLaden] = useState(false);
  const [voorstellen, setVoorstellen] = useState<VerwachtingVoorstel[] | null>(null);
  const haalVoorstelOp = async () => {
    setVoorstelLaden(true);
    try {
      const res = await fetchExpectationVoorstel(from, to);
      setVoorstellen(Array.isArray(res?.voorstellen) ? res.voorstellen : []);
    } catch (e) {
      meldSchrijffout('Voorstel berekenen', e, () => void haalVoorstelOp());
    } finally {
      setVoorstelLaden(false);
    }
  };
  const pasVoorstelToe = (v: VerwachtingVoorstel) => {
    const codes = v.codes.map((c) => c.code);
    // Case-ongevoelig matchen: "Zaterdag" uit de Excel-kolom mag geen
    // duplicaat naast een geconfigureerd "zaterdag" aanmaken — de bestaande
    // naam (waar de weekdag-toewijzing naar wijst) blijft leidend.
    const zelfdeNaam = (naam: string) => naam.trim().toLowerCase() === v.dayType.trim().toLowerCase();
    setDayTypes((prev) => {
      const bestaat = prev.some((dt) => zelfdeNaam(dt.name));
      return bestaat
        ? prev.map((dt) => (zelfdeNaam(dt.name) ? { ...dt, services: codes } : dt))
        : [...prev, { _k: sleutel(), name: v.dayType, services: codes }];
    });
    notify(`Lijst voor “${v.dayType}” klaargezet (${aantal(codes.length, 'dienst', 'diensten')}), controleer en sla op.`, 'success');
  };

  // Onbewaarde instellingen (tranche 3A): vergeleken met wat er geladen of
  // laatst bewaard is, zonder de lokale rijsleutels. De momentopname valt
  // zodra de config binnen is; tabblad sluiten of herladen waarschuwt dan.
  const instellingenWaarden = {
    dayTypes: dayTypes.map(({ name, services }) => ({ name, services })),
    weekdays,
    weekdayPeriods: weekdayPeriods.map(({ vanaf, weekdays: w }) => ({ vanaf, weekdays: w })),
    overrides: overrides.map(({ from: van, to: tot, dayType }) => ({ from: van, to: tot, dayType })),
  };
  const { vuil: instellingenVuil, markeerSchoon: instellingenSchoon } = useVuil(instellingenWaarden, config !== null);
  useVerlaatWaarschuwing(instellingenVuil);

  // Na een geblokkeerde save: focus op het eerste ontbrekende veld (de
  // velden die ontbreken dragen aria-invalid; geen data-fout op de rij, dan
  // zou de uitklapknop vooraan de focus krijgen). De knop staat buiten elk
  // formulier, dus hier zelf; een tik later, zodat een net opengeklapte
  // sectie niet meer inert is.
  useEffect(() => {
    if (focusFout === 0) return;
    const t = window.setTimeout(() => focusEersteFout(instellingenRef.current), 0);
    return () => window.clearTimeout(t);
  }, [focusFout]);

  const handleSave = async () => {
    if (saving) return;
    // Een onbestaande getypte datum gaf niets door: in de rij staat nog de vorige.
    const datumFout = focusDatumFout(instellingenRef.current);
    if (datumFout) {
      // In een dichte sectie (`Uitklap`, dan inert) neemt het veld geen focus aan.
      // Ze klapt open, en pas na die beweging staat het veld op zijn plaats.
      const dicht = datumFout.closest<HTMLElement>('[inert]');
      if (dicht?.id === 'instellen-weekdagen') setWeekdagenOpen(true);
      if (dicht?.id === 'instellen-uitzonderingen') setUitzonderingenOpen(true);
      window.setTimeout(async () => {
        await Promise.allSettled((dicht?.getAnimations?.() ?? []).map((a) => a.finished));
        // Midden in beeld: tegen de onderrand ligt de onderbalk erover, en op een
        // pc valt de uitleg onder het veld weg. Dan lijkt Opslaan niets te doen.
        focusDatumFout(instellingenRef.current)?.scrollIntoView?.({ block: 'center' });
      }, 0);
      return;
    }
    // Een half ingevulde rij blokkeert (tranche 3A): vroeger viel ze stil
    // weg. Een volledig lege rij valt nog altijd weg, hieronder.
    const onvolledig = onvolledigeRijen({ dayTypes, weekdayPeriods, overrides });
    if (Object.keys(onvolledig).length > 0) {
      rijFouten.zet(onvolledig);
      const sleutels = Object.keys(onvolledig);
      if (sleutels.some((k) => k.startsWith('periode-'))) setWeekdagenOpen(true);
      if (sleutels.some((k) => k.startsWith('uitzondering-'))) setUitzonderingenOpen(true);
      setFocusFout((t) => t + 1);
      return;
    }
    rijFouten.wis();
    setSaving(true);
    try {
      // Dag-types: lege rijen weg (deels ingevuld is hierboven al
      // tegengehouden), dedupe (eerste wint).
      const seen = new Set<string>();
      const cleanDayTypes: CoverageDayType[] = [];
      for (const dt of dayTypes) {
        const name = dt.name.trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        cleanDayTypes.push({ name, services: dt.services });
      }
      const validNames = new Set(cleanDayTypes.map((d) => d.name));
      const cleanWeekdays = weekdays.map((w) => (validNames.has(w) ? w : ''));
      const cleanOverrides = overrides
        .filter((o) => o.from && o.to && validNames.has(o.dayType))
        .map((o) => ({ from: o.from, to: o.to, dayType: o.dayType }));
      const cleanPeriods = weekdayPeriods
        .filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.vanaf))
        .map((p) => ({ vanaf: p.vanaf, weekdays: p.weekdays.map((w) => (validNames.has(w) ? w : '')) }));
      await saveCoverageConfig({ dayTypes: cleanDayTypes, weekdays: cleanWeekdays, weekdayPeriods: cleanPeriods, overrides: cleanOverrides });
      instellingenSchoon();
      await refetchGaps();
      // Ook de app-brede dekking (dashboard, topbar-badge) volgt de nieuwe
      // verwachtingen, niet alleen dit scherm.
      void appData?.refreshCoverageGaps();
    } catch (e: unknown) {
      // Schrijffout = toast met vervolgstap; de kaart is voor laadfouten.
      // Opnieuw is veilig: de hele config gaat met één PUT.
      meldSchrijffout('Opslaan', e, () => void handleSave());
    } finally {
      setSaving(false);
    }
  };

  const staat: InstellenStaat = {
    config, dayTypes, dayTypeNames, weekdays, weekdayPeriods, overrides, gesorteerdeOverrides, verlopenAantal, openDayTypes, weekdagenOpen, uitzonderingenOpen, kalenderOpen, kalFeest, kalMaDiWo, kalDo, kalVr, kalFout, voorstelOpen, voorstelLaden, voorstellen, saving, rijFouten, rijSleutel, year, monthIndex, instellingenRef, firstNameRef,
  };
  const acties: InstellenActies = {
    addDayType, updateDayTypeName, toggleService, toggleDayTypeOpen, removeDayType, setWeekday, addWeekdayPeriod, setPeriodVanaf, setPeriodWeekday, removeWeekdayPeriod, addOverride, updateOverride, removeOverride, ruimVerlopenOp, voegKalenderToe, setKalFeest, setKalMaDiWo, setKalDo, setKalVr, setKalFout, setKalenderOpen, setWeekdagenOpen, setUitzonderingenOpen, setVoorstelOpen, haalVoorstelOp, pasVoorstelToe, handleSave,
  };
  return { staat, acties, setVoorstellen };
}
