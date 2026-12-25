import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  SlidersHorizontal,
  AlertTriangle,
  Bell,
  CalendarCog,
  CalendarDays,
  Mail,
  Plus,
  CheckCircle2,
} from 'lucide-react';
import { formatDatumDMJ, formatDayLong, formatShortDay, formatSyncedTime, serviceNumberOf } from '../lib/format';
import type { LeaveRequest, User, View } from '../types';
import { useAppDataContext } from '../app/AppDataContext';
import { getDaypartGreeting } from '../lib/interactive';
import { addDays, isoDate, openstaandeDienstenVanAfwezigen, type OpenstaandeDienst } from '../lib/availability';
import { berekenWerkvoorraad } from '../lib/werkvoorraad';
import { kandidaatLabel, nietBeschikbaarUitMatrix, rangschikKandidaten, vrijOpDatum, werkdagenUitShifts } from '../lib/vervangers';
import { isShiftActiveAt } from '../lib/shiftTime';
import { fetchMonthPlanning } from '../lib/monthPlanning';
import { useBordCellen } from '../lib/bordCellen';
import { apiFetch } from '../lib/api';
import { Skeleton, SkeletonRow } from '../components/Skeleton';
import { Modal } from '../components/Modal';
import { Formulier } from '../components/Formulier';
import { useVeldfouten, useVuil } from '../lib/formulier';
import { EmptyState, KpiTegelSkelet, ModalHeader } from '../components/ui';
import { OpsPanel, OpsRow } from '../components/ops';
import { Button, microLabelClass, Segmented } from '../components/primitives';
import { ActieMenu } from '../components/ActieMenu';
import { DashboardAanpassen } from '../components/DashboardAanpassen';
import { berekenBezetting } from '../components/dashboard/bezetting';
import { BezettingVensters } from '../components/dashboard/BezettingVensters';
import { DezeWeekPaneel } from '../components/dashboard/DezeWeekPaneel';
import { LiveActiviteit } from '../components/dashboard/LiveActiviteit';
import { OpenTakenPaneel } from '../components/dashboard/OpenTakenPaneel';
import { StatusStrip } from '../components/dashboard/StatusStrip';
import { PLANNER_TEGELS, pasVoorkeurenToe, stripKlassen, useDashboardVoorkeuren } from '../lib/dashboardVoorkeuren';
import { Card } from '../components/Card';
import { markeerBeeld } from '../lib/startMeting';
import { DateInput, Field, Select, Textarea } from '../components/Field';
import { cn } from '../lib/ui';
import { navigeer } from '../app/router';
import { adminMailto, maandplanningParams, ziekmeldMailTekst } from '../lib/uitweg';
import { meldSchrijffout } from '../lib/fouten';
import { adviesSleutel, haalBatchAdvies, vulVervangersVoor, type BatchAdvies } from '../lib/herverdeel';

/**
 * Operations Center — het planner/admin-dashboard als operationele cockpit.
 *
 * Eén scherm beantwoordt: wie rijdt er, wat staat er open, wat vraagt
 * aandacht en wat is de actuele status van de operatie. Alle cijfers komen
 * uit echte portaaldata (planning, dekking, verlof, ruilen, imports,
 * omleidingen, activiteit) — niets is decoratief.
 */
export function PlannerDashboardWidgets({
  currentUser,
  onNavigate,
}: {
  currentUser: User;
  /** `params` = record-segment (`['l1']` → /verlof/l1), tranche 3C. */
  onNavigate: (view: View, params?: readonly string[]) => void;
}) {
  // Alles wat uit de datalaag komt, leest de cockpit zelf uit de context:
  // de collecties, de dekking (null = nog niet geladen → 'onbekend' i.p.v.
  // vals-groen), vervaldata + wachtende toestellen (gefetcht in de datalaag
  // omdat de werkvoorraad-knop op elk scherm staat), de ziekmelding (woont
  // hier i.p.v. in de verlofview, zie de toelichting bij LeaveManagementView)
  // en de fetchers om na een dienstwissel te verversen.
  const {
    users, shifts, updates, leaveRequests, swaps,
    planningMatrixRows, planningMatrixGeladen, planningMatrixHistory: matrixHistory, activityLog, activityLogGeladen, coverageDays, vervaldata, pendingDevices,
    isInitialLoad, reportSick: onSickReport,
    fetchPlanning, fetchSwaps, refreshCoverageGaps,
  } = useAppDataContext();
  /** Wissel vanuit de ziekmeld-flow: planning, ruilen en dekking meteen mee
   *  verversen zodat het dashboard niet een oude "nog te herverdelen"-rij
   *  blijft tonen. */
  const onShiftSwapped = async () => {
    await Promise.all([
      // Planner/admin-scherm: altijd de volledige planning.
      fetchPlanning(undefined, undefined, { silent: true }),
      fetchSwaps(),
      refreshCoverageGaps(),
    ]);
  };
  // Klok voor de header (60s-tick is ruim voldoende voor een dagdeel-groet).
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  // Afwezigheden uit de planning-matrix (Excel-codes bv/ziek/ta/tk…): de
  // verlof-module kent alleen aanvragen die vía het portaal liepen, dus
  // "Vandaag afwezig" stond onterecht op 0 wanneer het verlof alleen in de
  // geïmporteerde matrix zat. Fout → stil terugvallen op de module-data.
  const todayKey = isoDate(now);
  // Vandaag | Morgen: de bezetting-tegels en hun popups kunnen vooruitkijken
  // — 's avonds plan je voor de volgende dag (verbeterronde 01-09, nr. 1).
  // Alles wat live of werkvoorraad is (Chauffeurs actief, Open taken,
  // ziekmelden) blijft altijd op vandaag/nu.
  const [dagOffset, setDagOffset] = useState<0 | 1>(0);
  // Dashboard op maat (06-09): verborgen tegels + volgorde per gebruiker
  // (users.dashboardvoorkeuren, localStorage als terugval). Hooks vóór de
  // skeleton-return hieronder (hooks-volgorde).
  const { voorkeuren: dashboardVoorkeuren, opslaan: bewaarDashboardVoorkeuren } = useDashboardVoorkeuren(currentUser);
  const [dashboardAanpassen, setDashboardAanpassen] = useState(false);
  const peilDag = isoDate(addDays(now, dagOffset));
  const peilLabel = dagOffset === 0 ? 'Vandaag' : 'Morgen';
  // `absent` voedt de tegel/popup "Vandaag afwezig"; `busyNames` is breder — élke
  // matrix-cel van vandaag die géén vrije dag is (opleiding, een dienst zonder
  // bruikbare tijden, onbekende code…). Zonder dat onderscheid gold "niet in
  // de planning én niet als afwezig gemeld" als beschikbaar, waardoor iemand
  // in opleiding als inzetbare vervanger verscheen.
  const [matrix, setMatrix] = useState<{
    absent: { name: string; label: string; isSick: boolean }[];
    busyNames: string[];
  }>({ absent: [], busyNames: [] });
  // Popups bij de tegels: wie is er vandaag vrij ("Beschikbaar"), wie is
  // er ingepland met welke dienst ("Vandaag ingepland") en wie rijdt er
  // op dit moment ("Chauffeurs actief").
  const [showAvailable, setShowAvailable] = useState(false);
  const [showAbsent, setShowAbsent] = useState(false);
  const [showScheduled, setShowScheduled] = useState(false);
  const [showDriving, setShowDriving] = useState(false);
  useEffect(() => {
    let cancelled = false;
    // Peildag i.p.v. vandaag: de Vandaag|Morgen-schakelaar kijkt naar de
    // matrixcellen van de gekozen dag (morgen kan in de volgende maand vallen).
    fetchMonthPlanning(peilDag.slice(0, 7))
      .then((mp) => {
        if (cancelled || !Array.isArray(mp?.drivers)) return;
        const cells = mp.drivers
          .map((drv) => ({ drv, cell: mp.cells?.[drv.id]?.[peilDag] }))
          .filter((x) => !!x.cell);
        // "Geen dienst" = een gewone vrije dag, geen afwezigheid — die
        // hoort niet in dit paneel (Jarno) en telt wél als beschikbaar.
        const isFreeDay = (label: string) => /geen dienst/i.test(label);
        setMatrix({
          absent: cells
            .filter((x) => (x.cell!.kind === 'leave' || x.cell!.kind === 'absence') && !isFreeDay(x.cell!.label))
            .map(({ drv, cell }) => ({
              name: drv.name,
              label: cell!.label || (cell!.kind === 'leave' ? 'Verlof' : 'Afwezig'),
              isSick: /ziek/i.test(cell!.code) || /ziek/i.test(cell!.label),
            })),
          busyNames: cells.filter((x) => !isFreeDay(x.cell!.label)).map((x) => x.drv.name),
        });
      })
      // Bij een fout niets laten staan van een vorige dag/fetch: verouderde
      // afwezigheden zouden anders iemand blijven wegfilteren uit
      // "Beschikbaar" (en als afwezige blijven tonen).
      .catch(() => {
        if (!cancelled) setMatrix({ absent: [], busyNames: [] });
      });
    return () => { cancelled = true; };
  }, [peilDag]);

  // Ziekmelding registreren (planner/admin). Komt telefonisch binnen, dus de
  // planner moet hem vanuit de cockpit kunnen invoeren zonder van scherm te
  // wisselen. De server maakt er een direct goedgekeurd 'ziekte'-verlof van.
  const [showSickModal, setShowSickModal] = useState(false);
  // Focus-herstel doet de Modal zelf (previouslyFocused in Modal.tsx) —
  // een eigen .focus() hier vocht daarmee en kon op een tussenliggende
  // renderstap de verkeerde knop pakken.
  const sickTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [sickForm, setSickForm] = useState({ userId: '', startDate: '', endDate: '', comment: '' });
  const [isSubmittingSick, setIsSubmittingSick] = useState(false);
  // Validatiefouten per veld (fase C15): bij het veld, niet onderaan of in
  // een toast. Server-/netwerkfouten blijven via onSickReport → notify.
  const sickFouten = useVeldfouten();
  // Stap 2 van de ziekmelding: de diensten die door de melding onbemand
  // achterblijven, meteen kunnen overzetten. Dít is de volgorde waarin het
  // echt gebeurt (chauffeur belt → registreren → wie rijdt het dan?), en het
  // scheelt een schermwissel op het drukste moment. De wissel zelf is
  // admin-only (POST /api/admin/shift-swap), planners zien alleen de lijst.
  const [ziekVervolg, setZiekVervolg] = useState<{ naam: string; diensten: OpenstaandeDienst[] } | null>(null);
  const [vervangerPerDienst, setVervangerPerDienst] = useState<Record<string, string>>({});
  const [wisselBezig, setWisselBezig] = useState<string | null>(null);
  const [afgehandeld, setAfgehandeld] = useState<Record<string, string>>({});
  // "Stel kandidaten voor" in stap 2 (ronde 6, punt 17): het bestaande
  // batch-advies (src/lib/herverdeel.ts, zoals in het Ziekte-detail) vult de
  // keuzelijsten in. Alleen op die klik: er staat vooraf niets ingevuld en
  // er wordt niets overgezet; elke keuze blijft te wijzigen.
  const [ziekAdvies, setZiekAdvies] = useState<Record<string, BatchAdvies>>({});
  const [adviesLaden, setAdviesLaden] = useState(false);
  // Het bord van de dagen in stap 2: de vervangerlijst leest dezelfde cellen
  // als de Maandplanning (een schoolrit via een wissel telt als dienst).
  const bordVan = useBordCellen(ziekVervolg ? ziekVervolg.diensten.map((d) => d.date) : []);
  // Geen kandidaten tot de matrix én het bord van die dag er zijn (of het
  // bord mislukte): anders stond iemand met een schoolrit even als vrij.
  const lijstKlaar = (datum: string) => planningMatrixGeladen && bordVan(datum) !== undefined;
  const closeSickModal = () => { setShowSickModal(false); setZiekVervolg(null); setVervangerPerDienst({}); setAfgehandeld({}); setZiekAdvies({}); };
  // Onbewaarde invoer (tranche 3A): alleen in stap 1 (het formulier); in stap
  // 2 is de melding al geregistreerd en valt er niets te verliezen.
  const { vuil: sickVuil } = useVuil(sickForm, showSickModal && !ziekVervolg);

  // --- Gememoïseerd rekenwerk (ronde 3, 19-09) ---------------------------------
  // De cockpit rendert bij elke modal, select en minuuttik opnieuw, en deed
  // dan telkens meerdere volledige passes over álle shifts (±1.700 rijen) en
  // al het verlof. Elk blok hieronder hangt aan zijn échte afhankelijkheden:
  // alleen wat van de klok afhangt herrekent per minuut.
  //
  // (a) Klok: welke shifts lopen nú. Eén pass per minuut, was drie per render.
  const actieveShifts = useMemo(() => shifts.filter((s) => isShiftActiveAt(s, now)), [shifts, now]);
  // (b) Geen klok: de shifts van de peildag (was twee passes per render).
  const todayShifts = useMemo(() => shifts.filter((s) => s.date === peilDag), [shifts, peilDag]);
  // (c) Geen klok: werkdagen per chauffeur voor de vervangersrangschikking.
  const werkdagen = useMemo(() => werkdagenUitShifts(shifts), [shifts]);
  // (d) Geen klok: goedgekeurde, geldige afwezigheid per chauffeur, in de
  // volgorde van de lijst. afwezigOpDag liep anders per shift en per
  // ingeplande chauffeur door álle aanvragen.
  const afwezigheidPerChauffeur = useMemo(() => {
    const isoDag = /^\d{4}-\d{2}-\d{2}$/;
    const map = new Map<string, LeaveRequest[]>();
    for (const l of leaveRequests) {
      if (l.status !== 'approved') continue;
      if (!isoDag.test(l.startDate) || !isoDag.test(l.endDate) || l.startDate > l.endDate) continue;
      const id = String(l.userId);
      const lijst = map.get(id);
      if (lijst) lijst.push(l);
      else map.set(id, [l]);
    }
    return map;
  }, [leaveRequests]);
  // (e) Werkvoorraad (bevat openstaandeDienstenVanAfwezigen: shifts × verlof).
  // Van de klok gebruikt berekenWerkvoorraad alleen de dag en het aantal hele
  // dagen sinds de laatste import; dáárop memoïseren, niet op de minuut.
  const dagenSindsImportSleutel = matrixHistory[0]
    ? Math.floor((now.getTime() - new Date(matrixHistory[0].createdAt).getTime()) / 86400000)
    : null;
  const werkvoorraad = useMemo(
    () => berekenWerkvoorraad({ users, shifts, leaveRequests, swaps, matrixHistory, coverageDays, vervaldata, pendingDevices, now }),
    // `now` zelf bewust niet: zie hierboven, dag + dagen-sinds-import dekken het.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [users, shifts, leaveRequests, swaps, matrixHistory, coverageDays, vervaldata, pendingDevices, todayKey, dagenSindsImportSleutel],
  );

  // --- Dashboard op maat: tegels op id, in de volgorde van de voorkeuren ---
  // Zichtbare striptegels + gat-vrije verdeling (de laadplein-tegel is 08-09
  // vervallen op vraag van Jarno: vijf tegels, meer ruimte per tegel). Vóór de
  // skeleton-return (geen hook): het laadskelet tekent dezelfde strip, evenveel
  // tegels met dezelfde klassen (`stripKlassen`), zodat elk skeletvak op
  // de plek van zijn tegel staat (ronde 6, punt 3).
  const zichtbareTegels = pasVoorkeurenToe(PLANNER_TEGELS, dashboardVoorkeuren);
  const stripZichtbaar = zichtbareTegels.filter((t) => t.groep === 'tegels');
  const strip = stripKlassen(stripZichtbaar.length);

  // LET OP: geen hooks meer onder deze regel — de skeleton-return hieronder
  // betekent dat álle hooks vóór dit punt moeten staan (React #310).
  if (isInitialLoad) {
    return (
      <section className="space-y-5">
        {/* Zelfde opbouw en maten als de kop hieronder: groet (text-greeting,
            1,15 × 20/24 px) en datumregel (text-md, 22 px) links; rechts de
            rij met de dagschakelaar (rail p-1 + rand rond min-h-11, met de
            muis vanaf sm min-h-8), onder lg op een eigen rij. Zo staat de
            strip al op haar plek. */}
        <div className="flex flex-col gap-3 px-1 pt-1 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex h-[1.4375rem] items-center md:h-[1.725rem]"><Skeleton className="h-5 w-56 md:h-6 md:w-72" /></div>
            <div className="mt-0.5 flex h-5.5 items-center"><Skeleton className="h-3 w-44" /></div>
          </div>
          <Skeleton rounded="2xl" className="h-[calc(3.25rem+2px)] w-80 max-w-full sm:pointer-fine:h-[calc(2.5rem+2px)]" />
        </div>
        <div className={strip.raster}>
          {strip.tegels.map((klassen, i) => <KpiTegelSkelet key={i} className={klassen} />)}
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card padding="md" className="lg:col-span-2">
            <SkeletonRow /><SkeletonRow /><SkeletonRow />
          </Card>
          <Card padding="md">
            <SkeletonRow /><SkeletonRow />
          </Card>
        </div>
      </section>
    );
  }

  const today = isoDate(now);
  const firstName = currentUser.name.split(' ')[0];
  const greeting = getDaypartGreeting(now);
  const isAdmin = currentUser.role === 'admin';
  const userNameById = (id: string) =>
    users.find((u) => String(u.id) === String(id))?.name || 'Onbekend';

  // Het rekenwerk achter de tegels en hun vensters (src/components/dashboard/bezetting.ts).
  const bezetting = berekenBezetting({ users, leaveRequests, now, peilDag, dagOffset, todayShifts, actieveShifts, afwezigheidPerChauffeur, matrix, userNameById });
  const { totalDrivers } = bezetting;
  const tegelVensters = { showAvailable, setShowAvailable, showAbsent, setShowAbsent, showScheduled, setShowScheduled, showDriving, setShowDriving };

  /** Dienst uit de ziekmeld-vervolgstap overzetten naar de gekozen collega. */
  const zetDienstOver = async (d: OpenstaandeDienst) => {
    const naarId = vervangerPerDienst[d.id];
    if (!naarId || wisselBezig) return;
    setWisselBezig(d.id);
    try {
      const res = await apiFetch('/api/admin/shift-swap', {
        method: 'POST',
        body: JSON.stringify({
          date: d.date,
          line: serviceNumberOf(d),
          fromDriverId: String(d.driverId),
          toDriverId: naarId,
          reason: d.reden,
        }),
      });
      const body = await res.json().catch(() => ({} as any));
      if (!res.ok) { meldSchrijffout('Overzetten', { status: res.status, message: body.error }); return; }
      setAfgehandeld((cur) => ({ ...cur, [d.id]: userNameById(naarId) }));
      await onShiftSwapped();
    } catch (err) {
      meldSchrijffout('Overzetten', err);
    } finally {
      setWisselBezig(null);
    }
  };

  /** Stap 2: het advies ophalen voor wat nog open staat en de lege keuzelijsten invullen. */
  const adviesVan = (d: OpenstaandeDienst) => ziekAdvies[adviesSleutel(d.date, serviceNumberOf(d))];
  const stelKandidatenVoor = async () => {
    const open = (ziekVervolg?.diensten ?? []).filter((d) => !afgehandeld[d.id]);
    if (open.length === 0 || adviesLaden) return;
    setAdviesLaden(true);
    try {
      const per = await haalBatchAdvies(open.map((d) => ({ date: d.date, code: serviceNumberOf(d) })));
      setZiekAdvies(per);
      // Alleen waar nog geen keuze staat, en dag-bewust: twee diensten op
      // dezelfde dag krijgen nooit dezelfde chauffeur.
      setVervangerPerDienst((cur) => vulVervangersVoor(open, {
        sleutelVan: (d) => d.id,
        dagVan: (d) => d.date,
        adviesVan: (d) => per[adviesSleutel(d.date, serviceNumberOf(d))],
        huidig: cur,
      }));
    } catch (e) {
      meldSchrijffout('Kandidaten voorstellen', e, () => void stelKandidatenVoor());
    } finally {
      setAdviesLaden(false);
    }
  };

  // Alleen de "vandaag (…)"-wrapper is eigen; het label zelf komt uit de
  // gedeelde formatShortDay (was hier woordelijk herbouwd).
  const formatDay = (iso: string) => {
    const label = formatShortDay(iso);
    return iso === today ? `vandaag (${label})` : label;
  };

  // "Begin hier" (fase C13): zonder chauffeurs of zonder geïmporteerde
  // planning zeggen de tegels alleen maar 0 — dan is de volgende stap de
  // boodschap, niet het cijfer. De strip en Open taken blijven staan
  // (toestellen, vervaldata en aanvragen bestaan los van de planning).
  const setupStap: { titel: string; tekst: string; actie?: { label: string; view: View } } | null =
    totalDrivers === 0
      ? {
          titel: 'Nog geen chauffeurs',
          tekst: 'Zonder chauffeursaccounts valt er niets in te plannen. Maak eerst de gebruikers aan; daarna vullen de tegels zich vanzelf.',
          actie: isAdmin ? { label: 'Naar Gebruikers', view: 'gebruikers' } : undefined,
        }
      : shifts.length === 0
        ? {
            titel: 'Nog geen planning geladen',
            tekst: 'Importeer de maandplanning uit Excel. Daarna zie je hier wie rijdt, wie vrij is en wat open staat.',
            actie: { label: 'Planning importeren', view: 'beheer-roosters' },
          }
        : null;

  // Operations Center: het eerste zichtbare paneel staat links, de rest
  // stapelt rechts (zoals de vaste indeling Open taken | activiteit + week).
  const paneelOpenTaken = (
    <OpenTakenPaneel werkvoorraad={werkvoorraad} userNameById={userNameById} formatDay={formatDay} onNavigate={onNavigate} />
  );
  // Rechterflank: live activiteit. Het vroegere "Systeemstatus"-paneel
  // is bewust weg: import-status en dekking staan al in de status-strip
  // bovenaan, en "Portaal Online"/"Realtime Actief" waren hardcoded
  // (decoratie) — tegen het eigen niets-is-decoratief-principe in.
  // Het log laadt voor een admin ná de poort (useAppData): tot het er is
  // staat het paneel er al met een skelet, zodat het raster niet verspringt
  // en "geen activiteit" nooit "nog niet geladen" betekent.
  // Beide takken houden hetzelfde OpsPanel zodat de knop zijn focus
  // behoudt als een leeg logboek plaatsmaakt voor recente updates.
  const paneelActiviteit: ReactNode = isAdmin && (!activityLogGeladen || activityLog.length > 0) ? (
    <OpsPanel
      className="flex-1"
      icon={<Activity size={16} />}
      title="Live activiteit"
      aside="laatste acties"
      onSeeAll={() => onNavigate('activiteit')}
      seeAllLabel="Volledige log"
    >
      <LiveActiviteit activityLog={activityLog} activityLogGeladen={activityLogGeladen} />
    </OpsPanel>
  ) : (
    updates.length > 0 && (
      <OpsPanel
        className="flex-1"
        icon={<Bell size={16} />}
        title="Recente updates"
        onSeeAll={() => onNavigate('updates')}
        seeAllLabel="Alle updates"
      >
        <div className="space-y-1.5">
          {updates.slice(0, 3).map((u) => (
            <OpsRow
              key={u.id}
              tone={u.isUrgent ? 'red' : 'slate'}
              icon={<Bell size={16} />}
              primary={u.title}
              secondary={formatDatumDMJ(u.date)}
              onClick={() => onNavigate('updates')}
            />
          ))}
        </div>
      </OpsPanel>
    )
  );
  // Deze week als compacte strook onder de activiteit (afwerking 04-09,
  // nr. 10): zeven dagcellen i.p.v. een derde smalle kolom met
  // afgekapte regels. Mobiel: een tik verder op Openstaande diensten.
  const paneelDezeWeek = (
    <DezeWeekPaneel now={now} today={today} formatDay={formatDay} onNavigate={onNavigate} />
  );
  const PANEEL: Record<string, ReactNode> = { 'open-taken': paneelOpenTaken, activiteit: paneelActiviteit, 'deze-week': paneelDezeWeek };
  // Het id reist mee: "Dashboard aanpassen" herordent de panelen, en met de
  // index als key hield React dan de staat van het ene paneel in het andere.
  const [paneelLinks, ...panelenRechts] = zichtbareTegels
    .filter((t) => t.groep === 'panelen')
    .map((t) => ({ id: t.id, el: PANEEL[t.id] }))
    .filter((p) => p.el !== undefined && p.el !== null && p.el !== false);
  const panelenLinks = paneelLinks?.el;

  return (
    <section className="space-y-5">
      {/* === Operationele header === */}
      <div className="flex flex-col gap-3 px-1 pt-1 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 ref={markeerBeeld} className="text-greeting">
            {greeting}, {firstName}
          </h1>
          <p className="mt-0.5 text-md font-normal text-slate-500">
            {formatDayLong(isoDate(now))} ·{' '}
            {formatSyncedTime(now.getTime())}
          </p>
        </div>
        <div className="flex w-fit items-center gap-2">
        {/* Vandaag | Morgen: bezetting-tegels + popups kijken vooruit
            (verbeterronde 01-09, nr. 1); live cijfers blijven op nu. */}
        <Segmented
          label="Dag kiezen"
          itemClassName="min-h-11 sm:pointer-fine:min-h-8"
          waarde={dagOffset}
          opties={[{ waarde: 0 as const, label: 'Vandaag' }, { waarde: 1 as const, label: 'Morgen' }]}
          onChange={(w) => setDagOffset(w)}
        />
        {/* De "Open taken/Operationeel"-statuspil die hier stond is 31-08
            vervangen door de werkvoorraad-knop in de topbar (WerkvoorraadMenu)
            — die is vanuit elk scherm zichtbaar. Alleen de actie blijft. */}
        {/* Ziekmelding komt telefonisch binnen tijdens de rit, dus de planner
            moet er altijd bij kunnen — vandaar hier en niet achter een menu.
            Zelfde primary-knop als op het Ziekte-blad (keuze Jarno 31-08):
            de amber pil-vorm matchte de statuspil die nu weg is, en een
            registratie is een gewone handeling, geen alarm. */}
        <Button
          ref={sickTriggerRef}
          variant="primary"
          size="sm"
          className="gap-1 px-2.5"
          icon={<Plus size={14} />}
          aria-haspopup="dialog"
          onClick={() => {
            setSickForm({ userId: '', startDate: todayKey, endDate: todayKey, comment: '' });
            sickFouten.wis();
            setShowSickModal(true);
          }}
        >
          Ziek melden
        </Button>
        {/* Stille secundaire actie: dashboard aanpassen (tegels verbergen /
            herschikken) — geen tweede gouden knop. */}
        <ActieMenu
          size="sm"
          label="Meer acties"
          items={[{ label: 'Dashboard aanpassen', icon: <SlidersHorizontal size={16} />, onClick: () => setDashboardAanpassen(true) }]}
        />
        </div>
      </div>

      {/* === Status-strip ===
          Gat-vrije verdeling op elke breedte (stripSpans) voor het aantal
          zichtbare tegels: vijf sinds 08-09 (laadplein-tegel weg, Jarno; de
          Aanvragen- en Laatste import-tegels vervielen 31-08). md = 3 à
          span-2 + 2 à span-3 (rijen 3/2), op mobiel spant de laatste tegel
          beide kolommen (5 is oneven), xl = één rij van vijf. */}
      {/* "Begin hier" bóven de strip, niet in de plaats ervan: de tegels
          blijven het vaste anker van dit scherm (ook voor de smoke-test);
          de lege staat zegt waarom ze op 0 staan en wat de volgende stap is. */}
      {setupStap && (
        <EmptyState
          icon={<CalendarCog size={24} />}
          title={setupStap.titel}
          message={setupStap.tekst}
          action={setupStap.actie ? (
            // Secundair: de enige gouden knop van de cockpit is "Ziek melden"
            // in de kop (afwerking 04-09, nr. 5).
            <Button variant="secondary" size="md" onClick={() => onNavigate(setupStap.actie!.view)}>
              {setupStap.actie.label}
            </Button>
          ) : undefined}
        />
      )}
      {/* Raster en tegelklassen uit `stripKlassen` (src/lib/dashboardVoorkeuren.ts),
          dezelfde als het laadskelet hierboven. */}
      <StatusStrip {...bezetting} {...tegelVensters} strip={strip} stripZichtbaar={stripZichtbaar} dagOffset={dagOffset} peilLabel={peilLabel} onNavigate={onNavigate} />

      {/* === Operations Center ===
          Geen items-start meer: beide kolommen rekken tot dezelfde hoogte,
          zodat er geen leeg gat onder de kortste kolom valt. */}
      {/* Gelijke helften. Ging in stappen: 2/3–1/3 was te scheef (Live
          activiteit kapte zijn regels af, "Chris Versluys — ziekte (2…"),
          60/40 hielp maar niet genoeg. Open taken heeft de breedte niet nodig
          — dat zijn korte rijen en er staan er meestal maar twee of drie.
          Op xl+ komt er een derde kolom bij ("Deze week", fase C13); onder
          xl blijft alles zoals het was. */}
      {/* items-start: het linkerpaneel rekte mee tot de hoogte van de rechterkolom
          en toonde dan een half leeg vlak onder "Volledig overzicht". */}
      <div className={cn('grid grid-cols-1 items-start gap-4', panelenRechts.length > 0 && 'lg:grid-cols-2')}>
        {panelenLinks}
        {panelenRechts.length > 0 && (
          <div className="flex flex-col gap-4">
            {panelenRechts.map(({ id, el }) => <Fragment key={id}>{el}</Fragment>)}
          </div>
        )}
      </div>

      <BezettingVensters {...bezetting} {...tegelVensters} peilDag={peilDag} peilLabel={peilLabel} formatDay={formatDay} onNavigate={onNavigate} />

      {/* Ziekmelding registreren — chauffeur + periode. Formulier-modal, dus
          niet via DashboardListModal (die is voor lijsten). */}
      <Modal
        open={showSickModal}
        onClose={closeSickModal}
        vuil={sickVuil}
        maxWidth="sm"
        className="flex max-h-[80dvh] flex-col !overflow-hidden !p-0"
      >
        <ModalHeader
          leading={
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-700">
              <AlertTriangle size={16} />
            </span>
          }
          eyebrow={ziekVervolg ? 'Ziekmelding geregistreerd' : 'Meteen onbeschikbaar'}
          title={ziekVervolg ? 'Wie neemt de dienst over?' : 'Ziekmelding registreren'}
          onClose={closeSickModal}
        />
        {ziekVervolg ? (
          <div className="p-6 md:p-7 space-y-4 overflow-y-auto overscroll-contain flex-1">
            <p className="text-body-sm font-medium text-slate-600">
              {ziekVervolg.naam} is afgemeld, maar {ziekVervolg.diensten.length === 1
                ? 'deze dienst staat'
                : `deze ${ziekVervolg.diensten.length} diensten staan`} nog op naam.
              {isAdmin ? ' Zet ze meteen over.' : ' Een admin kan ze overzetten.'}
            </p>
            {/* Uitweg voor een planner zonder adminrecht (punt 17): één mail
                naar de admins met de open diensten en hun deeplink; het
                probleem-meldpad zit in de schil en is hier niet bereikbaar. */}
            {!isAdmin && (() => {
              const open = ziekVervolg.diensten.filter((d) => !afgehandeld[d.id]);
              const href = open.length ? adminMailto(users, `Diensten overzetten na ziekmelding ${ziekVervolg.naam}`, ziekmeldMailTekst(ziekVervolg.naam, open.map((d) => ({ date: d.date, nummer: serviceNumberOf(d) })), window.location.origin)) : undefined;
              return href ? (
                <Button variant="secondary" size="sm" icon={<Mail size={16} />} onClick={() => { window.location.href = href; }}>Vraag een admin</Button>
              ) : null;
            })()}
            {/* Voortgang expliciet: bij een langere ziekte staat de lijst vol en
                scrol je makkelijk over de laatste heen — dan lijkt het klaar
                terwijl er nog diensten open staan (melding Jarno 14-08). */}
            {isAdmin && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className={cn(microLabelClass, 'tabular-nums')}>
                  {Object.keys(afgehandeld).length} van {ziekVervolg.diensten.length} overgezet
                  {Object.keys(afgehandeld).length < ziekVervolg.diensten.length
                    ? ` · nog ${ziekVervolg.diensten.length - Object.keys(afgehandeld).length} te doen`
                    : ' · alles rond'}
                </p>
                {/* Het voorstel vult de keuzelijsten in, overzetten blijft een
                    klik per dienst. Uit tot elke lijst haar kandidaten heeft:
                    een voorstel in een lijst die het nog niet kan tonen zou
                    "Zet over" aanzetten zonder zichtbare naam. */}
                {Object.keys(afgehandeld).length < ziekVervolg.diensten.length && (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={adviesLaden || !!wisselBezig || !ziekVervolg.diensten.every((d) => afgehandeld[d.id] || lijstKlaar(d.date))}
                    onClick={() => void stelKandidatenVoor()}
                  >
                    {adviesLaden ? 'Advies berekenen…' : 'Stel kandidaten voor'}
                  </Button>
                )}
              </div>
            )}
            <div className="space-y-3">
              {ziekVervolg.diensten.map((d) => {
                const klaar = afgehandeld[d.id];
                return (
                  <Card key={d.id} tone="muted" padding="none" className="px-3.5 py-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm font-semibold text-slate-800 tabular-nums">
                        Dienst {serviceNumberOf(d)}
                      </span>
                      <span className="flex items-center gap-2">
                        <span className={cn(microLabelClass, 'tabular-nums')}>{formatDay(d.date)}</span>
                        {/* Admin: rechtstreeks naar die dag in de Maandplanning
                            (/maandplanning/<maand>/<dag>; zonder dagparameter
                            opent de maand). */}
                        {isAdmin && !klaar && (
                          <Button variant="ghost" size="sm" icon={<CalendarDays size={14} />} onClick={() => { closeSickModal(); navigeer('bezetting', { params: maandplanningParams(d.date) }); }}>
                            Maandplanning
                          </Button>
                        )}
                      </span>
                    </div>
                    {/* De collega-zin van het advies ("Pascal past, 9u rust …"),
                        zodat een leeg gebleven lijst niet zonder uitleg blijft. */}
                    {isAdmin && !klaar && adviesVan(d)?.samenvatting && (
                      <p className="text-xs font-medium text-slate-500">{adviesVan(d)?.samenvatting}</p>
                    )}
                    {klaar ? (
                      <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 size={14} /> Overgezet naar {klaar}
                      </p>
                    ) : isAdmin ? (
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <Select
                          aria-label={`Vervanger voor dienst ${serviceNumberOf(d)} op ${formatDatumDMJ(d.date)}`}
                          value={vervangerPerDienst[d.id] ?? ''}
                          onChange={(e) => setVervangerPerDienst((cur) => ({ ...cur, [d.id]: e.target.value }))}
                          className="min-w-0 flex-1"
                          disabled={!lijstKlaar(d.date)}
                        >
                          {/* De matrix (wie is die dag niet beschikbaar) laadt
                              ná de poort, het bord bij het openen: tot ze er
                              zijn geen kandidaten tonen, anders stond een
                              afwezige even als vrij in de lijst. */}
                          <option value="">{lijstKlaar(d.date) ? 'Kies een chauffeur…' : 'Kandidaten laden…'}</option>
                          {/* Vrij die dag bovenaan, daarbinnen minst gewerkt
                              die week — zelfde criteria als de advisor
                              (keuze Jarno 19-08). */}
                          {lijstKlaar(d.date) && rangschikKandidaten(
                            users.filter((u) => u.role === 'chauffeur' && u.isActive !== false && String(u.id) !== String(d.driverId)),
                            vrijOpDatum(shifts, d.date, nietBeschikbaarUitMatrix(planningMatrixRows, users, d.date), bordVan(d.date)),
                            werkdagen,
                            d.date,
                          ).map((k) => <option key={k.user.id} value={String(k.user.id)}>{kandidaatLabel(k)}</option>)}
                        </Select>
                        {/* Secundair per rij: er staan er zoveel als er
                            diensten open zijn; de ene primaire van dit
                            venster is "Klaar" zodra alles overgezet is. */}
                        <Button
                          variant="secondary"
                          size="md"
                          disabled={!vervangerPerDienst[d.id] || wisselBezig === d.id}
                          onClick={() => void zetDienstOver(d)}
                        >

                          {wisselBezig === d.id ? 'Bezig…' : 'Zet over'}
                        </Button>
                      </div>
                    ) : null}
                  </Card>
                );
              })}
            </div>
            <Button
              variant={Object.keys(afgehandeld).length === ziekVervolg.diensten.length ? 'primary' : 'secondary'}
              size="lg"
              full
              onClick={closeSickModal}
            >
              {Object.keys(afgehandeld).length === ziekVervolg.diensten.length
                ? 'Klaar'
                : `Later doen (${ziekVervolg.diensten.length - Object.keys(afgehandeld).length} blijven open)`}
            </Button>
          </div>
        ) : (
        <Formulier
          noValidate
          onVerstuur={async () => {
            if (isSubmittingSick) return;
            const startDate = sickForm.startDate || todayKey;
            const endDate = sickForm.endDate || startDate;
            const fouten: { userId?: string; endDate?: string } = {};
            if (!sickForm.userId) fouten.userId = 'Kies de chauffeur die ziek is.';
            if (endDate < startDate) fouten.endDate = 'De einddatum ligt vóór de startdatum.';
            if (fouten.userId || fouten.endDate) { sickFouten.zet(fouten as Record<string, string>); return; }
            sickFouten.wis();
            setIsSubmittingSick(true);
            const ok = await onSickReport({ userId: sickForm.userId, startDate, endDate, comment: sickForm.comment })
              .finally(() => setIsSubmittingSick(false));
            if (!ok) return;
            // Blijven de diensten van deze chauffeur in die periode open staan?
            // Dan meteen doorschakelen naar het herverdelen; zo niet, sluiten.
            const open = openstaandeDienstenVanAfwezigen(
              shifts,
              // De verse leave-lijst is nog onderweg; reken met de zojuist
              // geregistreerde periode zodat stap 2 niet één render te laat komt.
              [{ id: 'net-gemeld', userId: sickForm.userId, startDate, endDate, type: 'ziekte', status: 'approved', createdAt: '' } as LeaveRequest],
              today,
              { driverId: sickForm.userId, totIso: endDate },
            );
            if (open.length === 0) { closeSickModal(); return; }
            setZiekVervolg({ naam: userNameById(sickForm.userId), diensten: open });
          }}
          className="p-6 md:p-7 space-y-4 overflow-y-auto overscroll-contain flex-1"
        >
          <Field label="Chauffeur" required error={sickFouten.fouten.userId}>
            <Select
              value={sickForm.userId}
              onChange={(e) => { setSickForm({ ...sickForm, userId: e.target.value }); sickFouten.wisVeld('userId'); }}
            >
              <option value="">Kies een chauffeur…</option>
              {users
                .filter((u) => u.role === 'chauffeur' && u.isActive !== false)
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Van">
              <DateInput
                value={sickForm.startDate}
                onChange={(v) => { setSickForm({ ...sickForm, startDate: v, endDate: sickForm.endDate < v ? v : sickForm.endDate }); sickFouten.wisVeld('endDate'); }}
              />
            </Field>
            <Field label="Tot en met" error={sickFouten.fouten.endDate}>
              <DateInput
                value={sickForm.endDate}
                min={sickForm.startDate}
                onChange={(v) => { setSickForm({ ...sickForm, endDate: v }); sickFouten.wisVeld('endDate'); }}
              />
            </Field>
          </div>
          <Field label="Opmerking (optioneel)">
            <Textarea
              value={sickForm.comment}
              onChange={(e) => setSickForm({ ...sickForm, comment: e.target.value })}
              className="h-20"
              placeholder="bv. gemeld via telefoon om 6u"
            />
          </Field>
          <p className="text-xs font-medium text-slate-500">
            De dag(en) komen meteen als onbeschikbaar in de planning; de andere planners krijgen een melding.
          </p>
          <Button type="submit" variant="primary" size="lg" full bezig={isSubmittingSick}>
            Ziekmelding registreren
          </Button>
        </Formulier>
        )}
      </Modal>

      <DashboardAanpassen
        open={dashboardAanpassen}
        onClose={() => setDashboardAanpassen(false)}
        tegels={PLANNER_TEGELS}
        voorkeuren={dashboardVoorkeuren}
        onChange={bewaarDashboardVoorkeuren}
      />
    </section>
  );
}
