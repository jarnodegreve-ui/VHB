import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  SlidersHorizontal,
  Bell,
  CalendarCog,
  Plus,
} from 'lucide-react';
import { formatDatumDMJ, formatDayLong, formatShortDay, formatSyncedTime } from '../lib/format';
import type { LeaveRequest, User, View } from '../types';
import { useAppDataContext } from '../app/AppDataContext';
import { useLaadfouten } from '../app/collectieStaat';
import { getDaypartGreeting } from '../lib/interactive';
import { addDays, isoDate } from '../lib/availability';
import { berekenWerkvoorraad } from '../lib/werkvoorraad';
import { werkdagenUitShifts } from '../lib/vervangers';
import { isShiftActiveAt } from '../lib/shiftTime';
import { fetchMonthPlanning, type Herkomst } from '../lib/monthPlanning';
import { Skeleton, SkeletonRow } from '../components/Skeleton';
import { EmptyState, KpiTegelSkelet } from '../components/ui';
import { OpsPanel, OpsRow } from '../components/ops';
import { Button, Segmented } from '../components/primitives';
import { ActieMenu } from '../components/ActieMenu';
import { DashboardAanpassen } from '../components/DashboardAanpassen';
import { berekenBezetting } from '../components/dashboard/bezetting';
import { BezettingVensters } from '../components/dashboard/BezettingVensters';
import { DezeWeekPaneel } from '../components/dashboard/DezeWeekPaneel';
import { LiveActiviteit } from '../components/dashboard/LiveActiviteit';
import { OpenTakenPaneel } from '../components/dashboard/OpenTakenPaneel';
import { StatusStrip } from '../components/dashboard/StatusStrip';
import { useZiekmelding } from '../components/dashboard/useZiekmelding';
import { ZiekmeldingVenster } from '../components/dashboard/ZiekmeldingVenster';
import { PLANNER_TEGELS, pasVoorkeurenToe, stripKlassen, useDashboardVoorkeuren } from '../lib/dashboardVoorkeuren';
import { Card } from '../components/Card';
import { markeerBeeld } from '../lib/startMeting';
import { cn } from '../lib/ui';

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
    planningMatrixHistory: matrixHistory, activityLog, activityLogGeladen, coverageDays, vervaldata, pendingDevices,
    isInitialLoad,
  } = useAppDataContext();
  const userNameById = (id: string) =>
    users.find((u) => String(u.id) === String(id))?.name || 'Onbekend';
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
  // Laadfout ≠ leeg (26-12): een cijfer uit een lijst die niet laadde is geen 0, dus die tegel staat er niet.
  const { mist, kaart } = useLaadfouten('planning', 'leave', 'importHistoriek', 'users', 'swaps');
  // Lag de server plat, dan is ook het bord niet gekomen: na een geslaagde herkansing vragen we het opnieuw.
  // Kwam het van de server, dan blijft het staan. Kwam het van het toestel, dan volgt een vers bord.
  const ietsMist = kaart !== null;
  const bord = useRef({ dag: '', vers: false });
  useEffect(() => {
    if (bord.current.vers && bord.current.dag === peilDag) return;
    let cancelled = false;
    const herkomst: Herkomst = {};
    // Peildag i.p.v. vandaag: de Vandaag|Morgen-schakelaar kijkt naar de
    // matrixcellen van de gekozen dag (morgen kan in de volgende maand vallen).
    fetchMonthPlanning(peilDag.slice(0, 7), herkomst)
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
        bord.current = { dag: peilDag, vers: !herkomst.uitCache };
      })
      // Bij een fout niets laten staan van een vorige dag/fetch: verouderde
      // afwezigheden zouden anders iemand blijven wegfilteren uit
      // "Beschikbaar" (en als afwezige blijven tonen).
      .catch(() => {
        if (cancelled || bord.current.dag === peilDag) return;
        bord.current.dag = '';
        setMatrix({ absent: [], busyNames: [] });
      });
    return () => { cancelled = true; };
  }, [peilDag, ietsMist]);

  // De ziekmelding: toestand en schrijfacties in de hook, het venster staat onderaan.
  const ziekmelding = useZiekmelding(todayKey, userNameById);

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
  const telbaar = (id: string) => isInitialLoad
    || !(mist('planning') && ['chauffeurs-actief', 'ingepland', 'beschikbaar'].includes(id))
    && !(mist('leave') && ['beschikbaar', 'afwezig'].includes(id))
    && !(mist('users') && ['beschikbaar', 'afwezig'].includes(id));
  const stripZichtbaar = zichtbareTegels.filter((t) => t.groep === 'tegels' && telbaar(t.id));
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

  // Het rekenwerk achter de tegels en hun vensters (src/components/dashboard/bezetting.ts).
  const bezetting = berekenBezetting({ users, leaveRequests, now, peilDag, dagOffset, todayShifts, actieveShifts, afwezigheidPerChauffeur, matrix, userNameById });
  const { totalDrivers } = bezetting;
  const tegelVensters = { showAvailable, setShowAvailable, showAbsent, setShowAbsent, showScheduled, setShowScheduled, showDriving, setShowDriving };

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
  // Laadde er iets niet, dan zegt de Foutkaart wat; een lege lijst is dan geen volgende stap.
  const setupStap: { titel: string; tekst: string; actie?: { label: string; view: View } } | null =
    kaart ? null : totalDrivers === 0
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
  // Zonder taken én met een lijst die niet laadde: geen "Alles ok", want dat weet niemand.
  const paneelOpenTaken = kaart && werkvoorraad.attentionCount === 0 ? null : (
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
          ref={ziekmelding.sickTriggerRef}
          variant="primary"
          size="sm"
          className="gap-1 px-2.5"
          icon={<Plus size={14} />}
          aria-haspopup="dialog"
          onClick={ziekmelding.openSickModal}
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
      {kaart}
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
      <ZiekmeldingVenster {...ziekmelding} isAdmin={isAdmin} werkdagen={werkdagen} formatDay={formatDay} />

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
