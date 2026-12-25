import { useEffect, useMemo, useRef, useState } from 'react';
import type { Shift, SwapRequest, SwapType, User } from '../../types';
import { fetchAvailability, isoDate, addDays } from '../../lib/availability';
import { useVeldfouten, useVuil } from '../../lib/formulier';
import { normalizePlanningToken } from '../../lib/planning';
import { planningTelefoon } from '../../lib/planningTelefoon';
import { dienstSleutel, groepeerPerDienst } from '../../lib/ruilWizard';

type ReturnOption = { date: string; code: string; isFree: boolean };

/**
 * Een dienstruil aanvragen: de keuzes van de drie stappen, wat de server over
 * de collega's van die dag zegt, en het versturen. Verplaatst uit
 * SwapRequestsView.tsx (ronde 29C) met dezelfde toestand en dezelfde effecten.
 * Het scherm roept deze hook aan en geeft het resultaat in één keer aan
 * RuilAanvraagVenster: zo blijft een halve aanvraag staan zolang het scherm
 * openstaat, ook als het venster dichtgaat of het versturen mislukt.
 */
export function useRuilAanvraag({ user, swaps, shifts, users, onSave, preselectShiftId, onPreselectConsumed }: {
  user: User;
  swaps: SwapRequest[];
  shifts: Shift[];
  users: User[];
  onSave: (s: SwapRequest[] | ((vers: SwapRequest[]) => SwapRequest[])) => void | boolean | Promise<void | boolean>;
  preselectShiftId: string | null;
  onPreselectConsumed: (() => void) | undefined;
}) {
  const [showOfferModal, setShowOfferModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedShift, setSelectedShift] = useState<string>('');
  const [selectedTargetDriver, setSelectedTargetDriver] = useState<string>('');
  const [reason, setReason] = useState('');
  // Wizard i.p.v. 3 afhankelijke dropdowns: één vraag per stap, tikbare
  // kaarten, en een samenvatting vóór het indienen (UX-review: dit was de
  // moeilijkste flow — keuze-overload met tot 56 opties in één select).
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [showAllReturns, setShowAllReturns] = useState(false);
  // Stap 1 toont eerst de komende ~2 weken; bij een volle 8-wekenplanning
  // stonden er anders 30-40 kaarten in één modal.
  const [showAllShifts, setShowAllShifts] = useState(false);
  // Stap 2: zoeken op naam in de lijst van collega's (ronde 6, punt 12). Hoort
  // niet bij de invoer van de aanvraag: een zoekterm alleen vraagt bij het
  // sluiten geen "Wijzigingen niet bewaren?".
  const [collegaZoek, setCollegaZoek] = useState('');
  // Dienstruil-matching: wie is vrij op de dag van de gekozen dienst?
  const [freeForDate, setFreeForDate] = useState<Set<string> | null>(null);
  // Dienstcode per collega die die dag rijdt, zodat een bezette collega
  // "dienst 2104" toont i.p.v. een kaal "bezet" — bij een 1-op-1 ruil op
  // dezelfde dag is dat net de collega die je zoekt.
  const [linesForDate, setLinesForDate] = useState<Record<string, string>>({});
  // Reden per collega die die dag niet kiesbaar is (verlof, ziek, opleiding…),
  // van de server; stap 2 toont ze onder de naam in plaats van "Bezet".
  const [redenForDate, setRedenForDate] = useState<Record<string, string>>({});
  // Ruil zonder tegenprestatie: per collega-id de planningcode ('vrij', 'bv',
  // 'tk', 'ta') waarop hij/zij de dienst die dag mag overnemen. Komt van de
  // server; alleen wie hierin staat, kan als overname aangeduid worden.
  const [takeoverForDate, setTakeoverForDate] = useState<Record<string, string> | null>(null);
  const [matchLoading, setMatchLoading] = useState(false);
  // Vorm van de aanvraag: 1-op-1 ruil (default) of overname zonder tegenprestatie.
  const [swapType, setSwapType] = useState<SwapType>('ruil');
  // Scroll terug naar boven bij elke stapwissel: wie in stap 2 ver naar
  // beneden scrolde, opende stap 3 anders halverwege de lijst.
  const wizardScrollRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    wizardScrollRef.current?.scrollTo({ top: 0 });
  }, [wizardStep]);
  // 1-op-1 ruil: wat neemt de aanvrager in ruil van de collega?
  const [returnPick, setReturnPick] = useState<string>(''); // "date|code"
  // Tranche 3A: de knop blijft uit zolang een stap ontbreekt (met de uitleg
  // eronder); komt er tóch een submit door, dan staat de fout bij die stap.
  // Sleutels: 'dienst' (stap 1), 'collega' (stap 2), 'tegenprestatie' (stap 3).
  const wizardFouten = useVeldfouten();
  // Drie stappen kwijt door een tik naast de modal is het ergste geval van de
  // app: met invoer vraagt sluiten eerst bevestiging.
  const { vuil: wizardVuil } = useVuil({ selectedShift, selectedTargetDriver, returnPick, swapType, reason }, showOfferModal);
  const [returnOptions, setReturnOptions] = useState<ReturnOption[] | null>(null);
  const [returnLoading, setReturnLoading] = useState(false);

  const selectedShiftDate = shifts.find((s) => s.id === selectedShift)?.date;

  useEffect(() => {
    if (!selectedShiftDate) {
      setFreeForDate(null);
      setTakeoverForDate(null);
      setLinesForDate({});
      setRedenForDate({});
      return;
    }
    let cancelled = false;
    setMatchLoading(true);
    fetchAvailability(selectedShiftDate, selectedShiftDate, { takeover: true })
      .then((res) => {
        if (cancelled) return;
        const day = res.days.find((d) => d.date === selectedShiftDate);
        setFreeForDate(new Set(day?.free ?? []));
        setTakeoverForDate(day?.takeover ?? {});
        setLinesForDate(day?.lines ?? {});
        setRedenForDate(day?.reden ?? {});
      })
      .catch(() => { if (!cancelled) { setFreeForDate(null); setTakeoverForDate(null); } })
      .finally(() => { if (!cancelled) setMatchLoading(false); });
    return () => { cancelled = true; };
  }, [selectedShiftDate]);

  // Komende diensten + vrije dagen van de gekozen collega (8 weken vooruit),
  // zodat de aanvrager kiest wat hij in ruil neemt (1-op-1 ruil).
  useEffect(() => {
    if (!selectedTargetDriver) {
      setReturnOptions(null);
      setReturnPick('');
      return;
    }
    let cancelled = false;
    setReturnLoading(true);
    setReturnPick('');
    const today = new Date();
    fetchAvailability(isoDate(today), isoDate(addDays(today, 56)))
      .then((res) => {
        if (cancelled) return;
        const opts: ReturnOption[] = [];
        for (const day of res.days) {
          const dienst = day.lines?.[selectedTargetDriver];
          // Rijdt de collega die dag twéé verschillende diensten, dan plakt
          // /api/availability ze samen tot "4101/4205". Zo'n samengestelde
          // code matcht geen enkele planning-rij, dus bij de doorvoer zou de
          // terugruil stil niets verplaatsen en werd de 1-op-1 ruil feitelijk
          // een eenzijdige overname. De server weigert hem nu; hier bieden we
          // hem niet meer aan, i.p.v. de aanvrager een doodlopend pad in te
          // sturen.
          if (dienst?.includes('/')) continue;
          if (dienst) opts.push({ date: day.date, code: dienst, isFree: false });
          else if (day.free?.includes(selectedTargetDriver)) opts.push({ date: day.date, code: 'vrij', isFree: true });
        }
        opts.sort((a, b) => a.date.localeCompare(b.date));
        setReturnOptions(opts);
      })
      .catch(() => { if (!cancelled) setReturnOptions([]); })
      .finally(() => { if (!cancelled) setReturnLoading(false); });
    return () => { cancelled = true; };
  }, [selectedTargetDriver, user.id]);

  // Bel-link voor "Vraag de planning om hulp" in de wizard, zelfde bron als het rooster.
  const planningTel = useMemo(() => planningTelefoon(users), [users]);
  const todayIso = isoDate(new Date());
  // Alleen kómende eigen diensten, chronologisch — verleden diensten ruilen
  // heeft geen zin en vulde de keuzelijst nodeloos. Eén kaart per dienst: een
  // gesplitste dienst is meerdere planning-rijen, maar de ruil (en de
  // doorvoer) gaat altijd over de hele dienst (zie lib/ruilWizard).
  const myShifts = groepeerPerDienst(shifts.filter(s => s.driverId === user.id && s.date >= todayIso));
  // Diensten waarvoor al een verzoek loopt: de server weigert een tweede met
  // een 409, en dat geldt sinds 18-09 voor de hele dienst (ook het andere deel
  // van een gesplitste dienst). Hier tonen we dat vóór het indienen, zodat de
  // wizard niet doodloopt op een foutmelding.
  const lopendeRuilSleutels = new Set(
    swaps
      .filter((s) => (s.status === 'pending' || s.status === 'accepted') && s.shiftDate && s.shiftLine)
      .map((s) => dienstSleutel({ date: String(s.shiftDate), line: String(s.shiftLine) })),
  );
  const heeftLopendeRuil = (s: Pick<Shift, 'date' | 'line'>) => lopendeRuilSleutels.has(dienstSleutel(s));

  // Ruil gestart vanuit het rooster: open de wizard meteen op stap 2 met de
  // aangetikte dienst voorgeselecteerd (scheelt de chauffeur stap 1).
  useEffect(() => {
    if (!preselectShiftId) return;
    // De aangetikte rij kan het tweede deel van een gesplitste dienst zijn;
    // de kaart draagt het id van het eerste deel.
    const rij = shifts.find((s) => s.id === preselectShiftId);
    const shift = rij ? myShifts.find((s) => dienstSleutel(s) === dienstSleutel(rij)) : undefined;
    if (shift) {
      setSelectedShift(shift.id);
      setSelectedTargetDriver('');
      setReturnPick('');
      setSwapType('ruil');
      setCollegaZoek('');
      setWizardStep(2);
      wizardFouten.wis();
      setShowOfferModal(true);
    }
    onPreselectConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preselectShiftId]);
  // Beschikbaar op de dag van de aangeboden dienst = vrij (geen dienst, geen
  // verlof) óf op vrij/bv/tk/ta in de planning (dan kan een overname).
  const takeoverCodeFor = (driverId: string) => takeoverForDate?.[driverId];
  const isAvailableOnShiftDate = (driverId: string) =>
    !!freeForDate?.has(driverId) || !!takeoverForDate?.[driverId];
  // Alle collega's alfabetisch (Jarno 07-10: niet langer "vrije eerst", de
  // naam is waarop je zoekt). Alleen chauffeurs: planner/admin staan niet in
  // de planning-matrix en toonden daardoor altijd "bezet" → doodlopend pad in
  // stap 3.
  const eligibleTargetDrivers = useMemo(() => users
    .filter((u) => u.id !== user.id && u.isActive !== false && u.role === 'chauffeur' && u.name.toLowerCase() !== 'beheerder')
    .sort((a, b) => a.name.localeCompare(b.name)), [users, user.id]);
  // Wie die dag niet kiesbaar is als vrije collega (verlof, ziek, opleiding…)
  // staat apart onder de lijst, met de reden van de server. Zonder
  // beschikbaarheid (laden mislukt) blijft het één lijst. Iedereen blijft
  // kiesbaar: de planner kan altijd overschrijven.
  const nietBeschikbaarOpShiftDate = (driverId: string) => !!freeForDate && !isAvailableOnShiftDate(driverId) && !linesForDate[driverId];
  // Het zoekveld filtert beide lijsten op naam; hoofdletters en accenten tellen
  // niet (dezelfde vergelijking als de planning). Volgorde en labels blijven.
  const zoekTerm = normalizePlanningToken(collegaZoek);
  const opNaam = (u: User) => !zoekTerm || normalizePlanningToken(u.name).includes(zoekTerm);
  const kiesbareCollegas = eligibleTargetDrivers.filter((u) => !nietBeschikbaarOpShiftDate(u.id) && opNaam(u));
  const nietBeschikbareCollegas = eligibleTargetDrivers.filter((u) => nietBeschikbaarOpShiftDate(u.id) && opNaam(u));
  const freeCount = freeForDate
    ? eligibleTargetDrivers.filter((u) => isAvailableOnShiftDate(u.id)).length
    : null;

  const handleOfferShift = async () => {
    // Alleen stap 3 verstuurt (tegenlezing 12-11): een impliciete submit
    // vanuit het zoekveld van stap 2 (Enter, de zoektoets van een klavier)
    // mag nooit een aanvraag laten vertrekken, ook niet als dienst, collega en
    // tegenprestatie al gekozen waren. Tweede slot naast de onKeyDown daar.
    if (isSubmitting || wizardStep !== 3) return;
    const isTakeover = swapType === 'overname';
    if (!selectedShift) {
      wizardFouten.zet({ dienst: 'Kies eerst de dienst die je wilt afgeven.' });
      setWizardStep(1);
      return;
    }
    if (!selectedTargetDriver) {
      wizardFouten.zet({ collega: 'Kies eerst de collega met wie je ruilt.' });
      setWizardStep(2);
      return;
    }
    if (!isTakeover && !returnPick) {
      wizardFouten.zet({ tegenprestatie: 'Kies eerst wat je van je collega overneemt.' });
      return;
    }
    // Dubbele bodem naast de servercheck: nooit een overname indienen op een
    // collega die die dag niet vrij/bv/tk/ta staat.
    if (isTakeover && !takeoverCodeFor(selectedTargetDriver)) {
      wizardFouten.zet({ tegenprestatie: 'Deze collega kan je dienst die dag niet overnemen. Kies Ruilen (1-op-1).' });
      return;
    }
    wizardFouten.wis();

    const sep = returnPick.indexOf('|');
    const returnDate = returnPick.slice(0, sep);
    const returnCode = returnPick.slice(sep + 1);

    const newSwap: SwapRequest = {
      id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      shiftId: selectedShift,
      requesterId: user.id,
      targetDriverId: selectedTargetDriver,
      status: 'pending',
      createdAt: new Date().toISOString(),
      reason,
      swapType,
      // Bij een overname is er bewust geen tegenprestatie.
      ...(isTakeover ? {} : { returnDate, returnCode }),
    };

    // Pas sluiten/wissen ná een geslaagde save — bij een fout blijft de
    // ingevulde aanvraag staan zodat de chauffeur niet opnieuw moet beginnen.
    setIsSubmitting(true);
    const ok = await Promise.resolve(onSave([...swaps, newSwap])).finally(() => setIsSubmitting(false));
    if (ok === false) return;
    setShowOfferModal(false);
    setSelectedShift('');
    setSelectedTargetDriver('');
    setReason('');
    setReturnPick('');
    setSwapType('ruil');
  };

  /** De knop Dienstruil aanvragen in de kop van het scherm. */
  const openWizard = () => {
    // Verse wizard bij elk openen — geen halve vorige aanvraag.
    setWizardStep(1);
    setSelectedShift('');
    setSelectedTargetDriver('');
    setReturnPick('');
    setSwapType('ruil');
    setReason('');
    setCollegaZoek('');
    setShowAllReturns(false);
    setShowAllShifts(false);
    wizardFouten.wis();
    setShowOfferModal(true);
  };

  return {
    showOfferModal, setShowOfferModal, isSubmitting,
    selectedShift, setSelectedShift, selectedShiftDate, selectedTargetDriver, setSelectedTargetDriver,
    reason, setReason, wizardStep, setWizardStep, wizardScrollRef, wizardFouten, wizardVuil,
    showAllReturns, setShowAllReturns, showAllShifts, setShowAllShifts, collegaZoek, setCollegaZoek,
    freeForDate, linesForDate, redenForDate, matchLoading,
    swapType, setSwapType, returnPick, setReturnPick, returnOptions, returnLoading,
    planningTel, myShifts, heeftLopendeRuil, takeoverCodeFor,
    zoekTerm, kiesbareCollegas, nietBeschikbareCollegas, freeCount,
    handleOfferShift, openWizard,
  };
}
