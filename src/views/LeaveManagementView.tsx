import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CalendarOff, ClipboardCheck, Plus, Printer, SlidersHorizontal, Users, X } from 'lucide-react';
import type { LeaveRequest, Shift, User } from '../types';
import { cn, notify, openPdfInNewTab } from '../lib/ui';
import { Modal, SluitKnop } from '../components/Modal';
import { Formulier } from '../components/Formulier';
import { useVeldfouten, useVuil } from '../lib/formulier';
import { ConfirmationModal, ModalHeader, PageHeader, PageShell } from '../components/ui';
import { Button, MicroLabel, Badge } from '../components/primitives';
import { RecordOnbekend } from '../components/RecordOnbekend';
import { Card } from '../components/Card';
import { ActieMenu } from '../components/ActieMenu';
import { AanwezigOpScherm } from '../components/AanwezigOpScherm';
import { DateInput, Field, Select, Textarea } from '../components/Field';
import { VerlofBereikRaster } from '../components/VerlofBereikRaster';
import { MaandNavigatie } from '../components/MaandNavigatie';
import { verlofBalans, verlofDagen } from '../lib/leaveBalance';
import { VerlofFeestdagenModal } from '../components/VerlofFeestdagenModal';
import { VerlofSaldoModal } from '../components/VerlofSaldoModal';
import { MyLeaveSection } from '../components/verlof/MyLeaveSection';
import { TeamHistoriek } from '../components/verlof/TeamHistoriek';
import { useVerlofBeslissen } from '../components/verlof/useVerlofBeslissen';
import { useVerlofMaand } from '../components/verlof/useVerlofMaand';
import { VerlofBeoordelingPaneel } from '../components/verlof/VerlofBeoordelingPaneel';
import { BEZETTING_STIP, VerlofKalenderKaart } from '../components/verlof/VerlofKalenderKaart';
import { VerlofWachtrij } from '../components/verlof/VerlofWachtrij';
import type { ExtraFeestdag } from '../../shared/feestdagen';
import { LeaveBalanceCard } from '../components/LeaveBalanceCard';
import { isoDate } from '../lib/availability';
import { formatPeriodeDMJ, formatShortDay } from '../lib/format';
import { EntityHistoryModal } from '../components/EntityHistoryModal';
import { formatLeaveType } from '../lib/format';
import { apiJson } from '../lib/api';
import { metOngedaan } from '../lib/ongedaan';
import { haalWeg, voegToe, type VerlofOpdracht } from '../lib/verlofOpdracht';
import { VerlofLimietenModal } from '../components/VerlofLimietenModal';
import { limietVoorDag, parseVerlofLimieten, STANDAARD_VERLOF_LIMIETEN, verlofLimietenSchema, type VerlofLimieten } from '../../shared/schemas/verlofLimieten';
import { uitersteVerlofdag, verlofGrensMelding } from '../../shared/verlofGrens';
import { vandaagBrussel } from '../lib/brussel';
import { bezettingVanDag } from '../lib/verlofBezetting';
import { bezettingCelTekst } from '../lib/verlofDagStand';
import { verlofVoorbeeld } from '../lib/verlofVoorbeeld';
import { useMinWidth } from '../lib/useMinWidth';
import { BESLISREDEN_MAX, bevatVrijeDag } from '../components/VerlofBeoordeling';


// Ziek melden zit BEWUST niet meer in deze view maar in de kop van het
// planner-dashboard (PlannerDashboardWidgets). Het is geen verlofaanvraag maar
// een registratie die de planning meteen raakt, en ze komt telefonisch binnen
// tijdens de rit — dus hoort ze in de cockpit, niet achter een menu-item dat
// verder over aanvragen beoordelen gaat.

const VERLEDEN_MELDING = 'Je kan geen verlof aanvragen in het verleden.';

export function LeaveManagementView({ user, leaveRequests, users, onSave, onDecide, lastSeenDecisionAt, onMarkDecisionsSeen, shifts = [], feestdagenExtra = [], onFeestdagenSaved }: { user: User; leaveRequests: LeaveRequest[]; users: User[]; onSave: (l: LeaveRequest[] | VerlofOpdracht) => void | boolean | Promise<void | boolean>; onDecide?: (id: string, status: LeaveRequest['status'], seenStatus?: string, reden?: string) => Promise<boolean>; lastSeenDecisionAt?: string | null; onMarkDecisionsSeen?: () => void; shifts?: Shift[]; feestdagenExtra?: ExtraFeestdag[]; onFeestdagenSaved?: (extra: ExtraFeestdag[]) => void }) {
  const [showRequestModal, setShowRequestModal] = useState(false);
  // 'registratie' (verzoek Jarno 09-09): een planner/admin legt verlof vast
  // dat al op papier goedgekeurd was, zodat de papieren en de digitale versie
  // kloppen. Zelfde formulier als de aanvraag, maar: chauffeur verplicht,
  // datums in het verleden toegestaan, meteen goedgekeurd, geen mail, en het
  // venster blijft open zodat je de volgende periode meteen kan invoeren.
  const [modus, setModus] = useState<'aanvraag' | 'registratie'>('aanvraag');
  // Veldfouten van het aanvraagformulier (tranche 3A): 'voorWie' staat bij
  // het chauffeursveld, 'periode' bij de gekozen periode. Beide wissen zodra
  // de gebruiker het veld corrigeert.
  const fouten = useVeldfouten();
  const [showLimietenModal, setShowLimietenModal] = useState(false);
  const [showFeestdagenModal, setShowFeestdagenModal] = useState(false);
  const [showSaldoModal, setShowSaldoModal] = useState(false);
  const [limieten, setLimieten] = useState<VerlofLimieten>(STANDAARD_VERLOF_LIMIETEN);
  // Zijn de limieten echt van de server gekomen? Tot dan (nog onderweg, een
  // fout, of een antwoord dat het schema niet haalt) staat `limieten` op de
  // standaard van 2. De kalendercel kleurt daar zoals altijd mee; de stand in
  // woorden, de stippen in het bereikraster en de knop "vanaf deze dag"
  // (ronde 6, punt 13) wachten op de echte limiet: een zin als "Nog 1 plaats"
  // mag niet op een geraden getal steunen.
  const [limietenGeladen, setLimietenGeladen] = useState(false);
  useEffect(() => {
    let weg = false;
    void (async () => {
      try {
        // parse: rommel of een oud antwoord mag de kalender niet laten crashen.
        const data = await apiJson<unknown>('/api/verlof/limieten');
        if (weg) return;
        setLimieten(parseVerlofLimieten(data));
        setLimietenGeladen(verlofLimietenSchema.safeParse(data).success);
      } catch {
        // standaard blijft staan; de kalender werkt gewoon
      }
    })();
    return () => { weg = true; };
  }, []);
  // Opende het venster met een voorgevulde start (knop in het dagdetail)? Die
  // start telt voor de vuil-vraag als beginstand, dus sluiten vraagt niets;
  // ze mag dan niet blijven hangen als concept voor "Verlof aanvragen".
  const startVoorgevuld = useRef(false);
  const openAanvraag = () => { startVoorgevuld.current = false; setModus('aanvraag'); fouten.wis(); setShowRequestModal(true); };
  const openRegistratie = () => { setModus('registratie'); fouten.wis(); setFormData({ startDate: '', endDate: '', type: 'betaald_verlof', comment: '' }); setShowRequestModal(true); };
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Historiek standaard gecapt op 5 — de volledige lijst groeide onbegrensd.
  const [formData, setFormData] = useState({ startDate: '', endDate: '', type: 'betaald_verlof' as LeaveRequest['type'], comment: '' });
  // Validatiefout bij de periode (fase C15): staat bij het veld, niet in een
  // toast (fouten.fouten.periode). Verdwijnt zodra de periode opnieuw gekozen
  // of gewist wordt.
  const periodeFout = fouten.fouten.periode ?? '';
  // Voor wie vraag je aan? Alleen zichtbaar voor planner/admin: in de
  // testfase belt of zegt een deel van de chauffeurs zijn verlof gewoon door,
  // en dan kon de planning dat nergens kwijt. Leeg = voor jezelf.
  const [voorWie, setVoorWie] = useState<string>('');
  // Onbewaarde invoer (tranche 3A): sluiten vraagt eerst bevestiging. Na een
  // geslaagde registratie blijft het venster open; de teller neemt dan een
  // nieuwe momentopname zodat "vastgelegd" niet als vuil telt.
  const [bewaardTeller, setBewaardTeller] = useState(0);
  const { vuil: aanvraagVuil } = useVuil({ formData, voorWie }, showRequestModal, bewaardTeller);
  // Het aanvraagvenster houdt zijn invoer als concept over sluiten heen (de
  // state blijft staan en komt terug bij heropenen). Kiest de gebruiker bij
  // "Wijzigingen niet bewaren?" voor "Niet bewaren", dan gaat dat concept
  // echt weg (beslissing Jarno 22-09); gewoon sluiten laat het staan.
  const verwerpConcept = () => {
    setFormData({ startDate: '', endDate: '', type: 'betaald_verlof', comment: '' });
    setVoorWie('');
    fouten.wis();
  };
  const maand = useVerlofMaand();
  const { viewMonth, toonMaand, monthName, naarMaand, goToPrevMonth, goToNextMonth, swipeHandlers, setSelectedDate } = maand;
  /** De aanvraag openen met een startdatum (knop in het dagdetail, ronde 6):
   *  hetzelfde venster en dezelfde regels als "Verlof aanvragen". Het raster
   *  toont de maand van die dag; type en opmerking van een concept blijven. */
  const openAanvraagVanaf = (dag: string) => {
    setFormData((cur) => ({ ...cur, startDate: dag, endDate: '' }));
    naarMaand(dag.slice(0, 7));
    openAanvraag();
    startVoorgevuld.current = true;
  };
  /** Het aanvraagvenster sluiten (Escape, achtergrond, terugknop, kruisje;
   *  met onbewaarde invoer pas na "Niet bewaren"). Kwam de start uit de knop
   *  in het dagdetail, dan gaat de periode mee weg: wie daarna "Verlof
   *  aanvragen" kiest, begint zonder start die hij daar niet koos. */
  const sluitAanvraag = () => {
    if (startVoorgevuld.current) {
      startVoorgevuld.current = false;
      setFormData((cur) => ({ ...cur, startDate: '', endDate: '' }));
    }
    setShowRequestModal(false);
  };
  const isPlanner = user.role === 'planner' || user.role === 'admin';
  // Telefoon (onder lg), wie geen staf is: het saldo en de openstaande
  // aanvragen staan boven de kalender (ronde 6, punt 13). Via de opbouw en
  // niet via CSS-`order`, zodat toetsenbord en schermlezer de zichtbare
  // volgorde volgen; op desktop en voor staf blijft de opbouw zoals ze was.
  const eigenEerst = !useMinWidth(1024) && !isPlanner;
  // Bezetting per dag van de server (alleen niet-staf): GET /api/leave geeft
  // een chauffeur bewust enkel eigen verlof (privacy), dus lokaal rekenen
  // kleurde bij hem elke dag "Vrij" en kwam de limietwaarschuwing bij het
  // aanvragen nooit. GET /api/leave/bezetting geeft uitsluitend datum +
  // aantal + limiet (geen namen), met dezelfde telregels als de planner-kant.
  const [bezettingServer, setBezettingServer] = useState<Record<string, number>>({});
  const laadBezetting = useCallback(async (van: string, tot: string, weg?: () => boolean) => {
    try {
      const data = await apiJson<{ dagen: Array<{ datum: string; aantal: number }> }>(
        `/api/leave/bezetting?van=${van}&tot=${tot}`,
      );
      if (weg?.()) return;
      // Vorm valideren vóór de state-updater: die draait tijdens de render,
      // buiten deze try/catch, en een 404-body ({}) crashte daar de view
      // ("dagen is not iterable", e2e 15-09).
      const dagen = Array.isArray((data as any)?.dagen) ? (data as any).dagen : [];
      setBezettingServer((cur) => {
        const next = { ...cur };
        // Een dag staat hier alleen in als de server er een aantal voor gaf:
        // het dagdetail en het bereikraster tonen zonder dat aantal geen
        // stand (ronde 6). De kalendercel valt zoals vroeger terug op 0.
        for (const d of dagen) {
          const n = d?.aantal == null || d.aantal === '' ? Number.NaN : Number(d.aantal);
          if (Number.isFinite(n)) next[String(d.datum)] = n;
        }
        return next;
      });
    } catch {
      // Zonder antwoord blijft de kalender op "Vrij" staan; hij blijft werken.
      // Het dagdetail en het bereikraster tonen dan geen stand.
    }
  }, []);
  // De getoonde maand (en bij een wissel van verlofdata: opnieuw, want een
  // ingetrokken of pas goedgekeurd verlof verandert de aantallen).
  useEffect(() => {
    if (isPlanner) return;
    let weg = false;
    const van = `${viewMonth.getFullYear()}-${String(viewMonth.getMonth() + 1).padStart(2, '0')}-01`;
    const tot = isoDate(new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 0));
    void laadBezetting(van, tot, () => weg);
    return () => { weg = true; };
  }, [isPlanner, viewMonth, leaveRequests, laadBezetting]);
  // De gekozen aanvraagperiode kan buiten de getoonde maand vallen; haal die
  // dagen apart op zodat de limiet-preview ook dan klopt.
  useEffect(() => {
    if (isPlanner || !formData.startDate || !formData.endDate || formData.endDate < formData.startDate) return;
    let weg = false;
    void laadBezetting(formData.startDate, formData.endDate, () => weg);
    return () => { weg = true; };
  }, [isPlanner, formData.startDate, formData.endDate, laadBezetting]);
  // Lokale dag i.p.v. UTC (toISOString gaf 's nachts in BE de vorige dag).
  const today = isoDate(new Date());
  // Verlof eindigt uiterlijk op 31 december van volgend jaar (regel Jarno
  // 02-10; het jaar is het Brusselse). Zelfde grens en tekst als de server:
  // shared/verlofGrens.ts. Geldt ook voor wie verlof voor een chauffeur vastlegt.
  const uitersteDag = uitersteVerlofdag(vandaagBrussel());
  const grensMelding = verlofGrensMelding(vandaagBrussel());
  // Ziekte hoort niet bij verlof (Jarno 08-09): ziekmeldingen staan in
  // dezelfde tabel (type 'ziekte') maar tellen hier nergens mee: niet in de
  // kalender, niet in de dekking bij een beoordeling, niet in de eigen lijst.
  // Ze leven in Beheer › Ziekte. Opslaan gebeurt wél op de volledige lijst,
  // anders zouden ziekmeldingen bij een beslissing verdwijnen.
  const verlofRequests = useMemo(() => leaveRequests.filter((r) => r.type !== 'ziekte'), [leaveRequests]);
  const myRequests = verlofRequests.filter((r) => r.userId === user.id);
  const myPending = myRequests
    .filter((r) => r.status === 'pending')
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  const myUpcoming = myRequests
    .filter((r) => r.status === 'approved' && r.endDate >= today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  const myHistory = myRequests
    .filter((r) => r.status === 'rejected' || r.status === 'cancelled' || (r.status === 'approved' && r.endDate < today))
    .sort((a, b) => b.startDate.localeCompare(a.startDate));

  // Voor wie wordt deze aanvraag opgeslagen? Chauffeurs altijd voor zichzelf;
  // een planner kan een collega kiezen (dan is het een registratie van iets
  // dat al mondeling is afgesproken).
  const aanvraagVoorId = isPlanner && voorWie ? voorWie : String(user.id);
  const namensIemandAnders = aanvraagVoorId !== String(user.id);
  const registratie = modus === 'registratie';
  // Verlof achteraf vastleggen mag in het verleden (de chauffeur belde het
  // vorige week door, of het stond al op papier); een eigen aanvraag niet.
  // In registratie-modus ook vóór de chauffeur gekozen is: anders staan de
  // verleden-dagen grijs tot je de keuzelijst aanraakt, wat als kapot oogt.
  const magVerleden = namensIemandAnders || registratie;

  const handleRequestLeave = async () => {
    if (isSubmitting) return;
    if (registratie && !voorWie) {
      fouten.zet({ voorWie: 'Kies eerst de chauffeur voor wie je het verlof vastlegt.' });
      return;
    }
    if (!formData.startDate || !formData.endDate) {
      fouten.zet({ periode: 'Kies eerst een start- en einddatum in de kalender.' });
      return;
    }
    // Een planner die verlof achteraf registreert mag wél in het verleden
    // boeken (de chauffeur belde het vorige week door); een eigen aanvraag
    // niet.
    if (formData.startDate < today && !namensIemandAnders) {
      fouten.zet({ periode: 'Je kan geen verlof aanvragen in het verleden.' });
      return;
    }
    if (formData.endDate > uitersteDag) {
      fouten.zet({ periode: grensMelding });
      return;
    }
    fouten.wis();
    // Pas sluiten/wissen ná een geslaagde save — bij een fout blijft de
    // aanvraag ingevuld staan zodat de chauffeur niet opnieuw moet beginnen.
    setIsSubmitting(true);
    // Namens een chauffeur ingevoerd verlof staat meteen op goedgekeurd: de
    // planner ís de beoordelaar, en een eigen aanvraag die je daarna zelf nog
    // moet goedkeuren is een lege stap (en zou wél als "wacht op planner" in
    // de open taken staan).
    const nieuw: LeaveRequest = {
      id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      userId: aanvraagVoorId,
      ...formData,
      status: namensIemandAnders ? 'approved' : 'pending',
      createdAt: new Date().toISOString(),
      ...(namensIemandAnders ? { decidedAt: new Date().toISOString() } : {}),
    };
    const ok = await Promise.resolve(onSave(isPlanner ? voegToe(nieuw, leaveRequests) : [...leaveRequests, nieuw])).finally(() => setIsSubmitting(false));
    if (ok === false) return;
    const naam = users.find((u) => String(u.id) === aanvraagVoorId)?.name ?? 'de chauffeur';
    if (registratie) {
      // Venster open laten met dezelfde chauffeur: de papieren lijst heeft
      // meestal meerdere periodes, en de lijst "al vastgelegd" hieronder
      // groeit mee zodat je ziet wat er al in staat.
      setFormData((cur) => ({ ...cur, startDate: '', endDate: '', comment: '' }));
      // Wat vastligt is bewaard: nieuwe momentopname voor de vuil-vraag.
      setBewaardTeller((n) => n + 1);
      notify(`${naam}: ${formatLeaveType(formData.type).toLowerCase()} ${formData.startDate === formData.endDate ? formatShortDay(formData.startDate) : `${formatShortDay(formData.startDate)} tot ${formatShortDay(formData.endDate)}`} vastgelegd.`, 'success');
      return;
    }
    setShowRequestModal(false);
    setFormData({ startDate: '', endDate: '', type: 'betaald_verlof', comment: '' });
    setVoorWie('');
    if (namensIemandAnders) {
      notify(`Verlof voor ${naam} vastgelegd en meteen goedgekeurd.`, 'success');
    }
  };

  // === Live preview van impact van de nieuwe aanvraag ===
  // - Hoeveel dagen vraagt-ie aan?
  // - Gaat hij over budget?
  // - Heeft hij al diensten ingepland in die periode? (conflict)
  const requestPreview = useMemo(() => {
    return verlofVoorbeeld({
      startDate: formData.startDate, endDate: formData.endDate, type: formData.type,
      isPlanner, user, users, aanvraagVoorId, leaveRequests, verlofRequests, shifts, limieten, bezettingServer,
    });
    // bezettingServer erbij (ronde 6): de aantallen van een periode buiten de
    // getoonde maand komen pas ná de keuze binnen; zonder deze afhankelijkheid
    // bleef de limietwaarschuwing dan weg tot er iets anders wijzigde.
  }, [formData.startDate, formData.endDate, formData.type, leaveRequests, shifts, aanvraagVoorId, users, user, limieten, bezettingServer]);

  const handleCalendarDateClick = (dateStr: string) => {
    if (!showRequestModal) {
      setSelectedDate((current) => (current === dateStr ? null : dateStr));
      return;
    }

    fouten.wisVeld('periode');
    setFormData((current) => {
      // Geen actief bereik (nog niets, of allebei al gevuld) → start een nieuw bereik.
      if (!current.startDate || current.endDate) {
        return { ...current, startDate: dateStr, endDate: '' };
      }

      // Tweede klik vóór de startdatum → herstart vanaf deze datum als nieuwe start.
      if (dateStr < current.startDate) {
        return { ...current, startDate: dateStr, endDate: '' };
      }

      // Geldige tweede klik (zelfde dag = één-dag verlof, latere dag = einde van bereik).
      return { ...current, endDate: dateStr };
    });
  };

  const beslissen = useVerlofBeslissen({ user, users, leaveRequests, verlofRequests, shifts, onSave, onDecide, isPlanner });
  const {
    link, setReviewLeave, eigenDoelId, handleCancel, confirmAction, setConfirmAction, bulkReden, setBulkReden,
    historyLeave, setHistoryLeave,
  } = beslissen;

  // Eigen nog-niet-besliste aanvraag intrekken (vergissing rechtzetten).
  // Mag alleen voor 'pending' — de aanvraag wordt volledig verwijderd, niet
  // op 'cancelled' gezet. Goedgekeurd verlof blijft via handleCancel
  // (planner/admin) zodat de rij-/rusttijden-check intact blijft.
  // Eén record verwijderen gaat met een weg terug, niet met een bevestigvenster
  // (huisregel, zelfde recept als een ziekmelding verwijderen in ZiekteView):
  // meteen doen en een ongedaan-toast. Planner en admin geven een opdracht
  // (src/lib/verlofOpdracht.ts), bij vastleggen ook: de server verwijdert wat in
  // hun lijst ontbreekt. Voor wie geen staf is: de lijst van het scherm via een
  // ref, want het herstel loopt na de nieuwe render.
  const leaveRef = useRef(leaveRequests);
  leaveRef.current = leaveRequests;
  const handleWithdraw = (requestId: string) => {
    const target = leaveRequests.find((r) => r.id === requestId);
    if (!target || target.status !== 'pending') return;
    void metOngedaan({
      boodschap: 'Aanvraag ingetrokken.',
      uitvoeren: () => Promise.resolve(onSave(isPlanner ? haalWeg(target) : leaveRef.current.filter((r) => r.id !== requestId))),
      herstellen: () => Promise.resolve(onSave(isPlanner ? voegToe(target, leaveRequests) : [...leaveRef.current.filter((r) => r.id !== requestId), target])),
      toast: (message, tone, action, opties) => notify(message, tone, { action, opties }),
    });
  };

  const initialLastSeen = useRef(lastSeenDecisionAt ?? null).current;
  const isNewlyDecided = (req: LeaveRequest) =>
    req.userId === user.id &&
    !!req.decidedAt &&
    req.status !== 'pending' &&
    (!initialLastSeen || req.decidedAt > initialLastSeen);

  useEffect(() => {
    if (!onMarkDecisionsSeen) return;
    const hasUnseen = myRequests.some(
      (r) => r.decidedAt && r.status !== 'pending' && (!initialLastSeen || r.decidedAt > initialLastSeen),
    );
    if (hasUnseen) onMarkDecisionsSeen();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Stip en tekst van een dag voor het bereikraster van de aanvraag, zoals in de kalendercel; null = geen aantal of geen limieten van de server, geen stip. */
  const rasterBezetting = (dag: string) => {
    const afwezig = bezettingServer[dag];
    if (afwezig === undefined || !limietenGeladen) return null;
    const limiet = limietVoorDag(limieten, dag);
    const staat = bezettingVanDag(afwezig, limiet);
    return { staat, stip: BEZETTING_STIP[staat], tekst: bezettingCelTekst(afwezig, limiet) };
  };
  // Blokken die per rol of per breedte op een andere plaats staan: één keer
  // gemaakt, één keer getoond (nooit dubbel met een verborgen kopie).
  const onbekendeLink = link.staat === 'onbekend' && <RecordOnbekend soort="verlofaanvraag" onSluit={link.sluit} />;
  const saldoBlok = (
    <div className="space-y-2">
      <LeaveBalanceCard balance={verlofBalans(leaveRequests, user.id, new Date().getFullYear(), user)} year={new Date().getFullYear()} compact />
      {/* Nieuw tabblad: de print-modus rendert een kale pagina in plaats
          van de app (zelfde patroon als het maandrooster). Via
          openPdfInNewTab, niet via rauwe window.open — die geeft in
          iOS-standalone geregeld null terug, en dan deed deze knop
          niets. Dit is chauffeurs-facing, dus dat is een dood pad. */}
      <Button
        variant="secondary"
        size="md"
        full
        icon={<Printer size={14} />}
        onClick={() => openPdfInNewTab(`${window.location.origin}${window.location.pathname}?print-verlof-driver=${encodeURIComponent(user.id)}&print-verlof-jaar=${new Date().getFullYear()}`)}
      >
        Jaaroverzicht (PDF)
      </Button>
    </div>
  );
  const openstaandBlok = (
    <MyLeaveSection
      title="Mijn openstaande aanvragen"
      count={myPending.length}
      emptyText="Geen openstaande aanvragen."
      requests={myPending}
      isNew={isNewlyDecided}
      onWithdraw={handleWithdraw}
      doelId={eigenDoelId}
    />
  );
  // Type en opmerking: wie verlof aanvraagt ziet eerst de uitkomst van zijn
  // periode (dagen, limiet, saldo) en dan deze twee; voor staf staan ze er
  // zoals altijd vóór.
  const typeEnOpmerking = (
    <>
      <Field label="Type verlof">
        {({ id }) => (
          <Select id={id} value={formData.type} onChange={(e) => setFormData({ ...formData, type: e.target.value as LeaveRequest['type'] })}>
            <option value="betaald_verlof">Betaald verlof</option>
            <option value="klein_verlet">Klein verlet</option>
          </Select>
        )}
      </Field>
      <Field label="Opmerking">
        {({ id }) => (
          <Textarea
            id={id}
            value={formData.comment}
            onChange={(e) => setFormData({ ...formData, comment: e.target.value })}
            onFocus={(e) => setTimeout(() => e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }), 250)}
            className="h-24"
            placeholder="Optionele toelichting…"
          />
        )}
      </Field>
    </>
  );

  /** Wat de onderdelen van dit scherm lezen, naast wat de hooks geven. */
  const gegevens = { user, users, leaveRequests, verlofRequests, shifts, limieten, limietenGeladen, bezettingServer, isPlanner, today };

  return (
    <PageShell className="pb-20">
      <PageHeader
        title="Verlof"
        description={isPlanner ? 'Beheer verlofaanvragen en bekijk de bezetting.' : 'Vraag verlof aan en volg je aanvragen op.'}
        actions={(
          // Kop-recept (ronde 3, 19-09): één gouden knop, hoogstens één
          // gewone knop ernaast en de rest in het "…"-menu. Hier stonden vijf
          // grote knoppen op een rij; instellingen (feestdagen, limieten,
          // saldo's) open je zelden en horen in het menu.
          <>
            {/* "Kijkt ook mee" (ronde 6, punt 20): alleen voor staf. De chip
                verschijnt live en mag de kop niet hoger maken of een knop
                verplaatsen terwijl de planner beslist: daarom een vaste
                grootste breedte (14rem) en pas vanaf xl. Gemeten op 15-11:
                smaller (tot ±1130 px) duwt hij de uitleg naar een tweede
                regel en zakt alles eronder 23 px. */}
            {isPlanner && <AanwezigOpScherm className="hidden xl:inline-flex max-w-56" />}
            {isPlanner && (
              <ActieMenu
                label="Meer acties"
                align="left"
                items={[
                  // H (24-09): een planner registreert vaker verlof dan hij het zelf aanvraagt,
                  // dus Registreren is de gouden knop en Aanvragen staat hier.
                  { label: 'Verlof aanvragen', icon: <Plus size={16} />, onClick: openAanvraag },
                  { label: "Saldo's", icon: <Users size={16} />, onClick: () => setShowSaldoModal(true) },
                  ...(user.role === 'admin' ? [
                    { label: 'Feestdagen', icon: <CalendarOff size={16} />, onClick: () => setShowFeestdagenModal(true) },
                    { label: 'Limieten', icon: <SlidersHorizontal size={16} />, onClick: () => setShowLimietenModal(true) },
                  ] : []),
                ]}
              />
            )}
            {isPlanner ? (
              <Button variant="primary" icon={<ClipboardCheck size={16} />} onClick={openRegistratie}>
                Verlof registreren
              </Button>
            ) : (
              <Button variant="primary" icon={<Plus size={16} />} onClick={openAanvraag}>
                Verlof aanvragen
              </Button>
            )}
          </>
        )}
      />

      {/* grid-cols-1 expliciet: de impliciete auto-track liet het breedste
          kind (een niet-krimpbare rij) de héle kolom oprekken, waardoor de
          kalender op mobiel rechts buiten beeld viel (melding Jarno 01-09).
          minmax(0,1fr) + min-w-0 klemt alles op de viewport. */}
      {/* 7/5 i.p.v. 8/4 (21-09): de kalender stond op twee derde met grote,
          lege vierkante cellen, terwijl de zijkolom met 338 px de periode en
          het type van een aanvraag afkapte. De cellen zijn `aspect-square`,
          dus een smallere kalender is ook een lagere: de eigen aanvragen
          komen hoger in beeld. */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {eigenEerst && (
          <div className="min-w-0 space-y-8 lg:col-span-12">
            {/* lg:col-span-12: `eigenEerst` meet in px, `lg` in rem. Staat de
                browser op kleinere letters, dan zijn de twaalf kolommen er al
                onder 1024 px en hield dit blok er zonder breedte maar één.
                De melding van een link naar een aanvraag die er niet (meer) is
                blijft het eerste wat je ziet, zoals toen de kalenderkolom nog
                bovenaan stond. */}
            {onbekendeLink}
            {saldoBlok}
            {openstaandBlok}
          </div>
        )}
        <div className="min-w-0 lg:col-span-7 space-y-6">
          {/* Beoordeling: op desktop een paneel bovenaan deze kolom (breed
              genoeg voor saldo, dekking en conflicten; scrolt in beeld bij
              openen), op mobiel een SlideOver. Alleen zichtbaar terwijl er
              een aanvraag open staat — een lege-staat-kaart boven de
              kalender zou ruis zijn. */}
          {!eigenEerst && onbekendeLink}
          <VerlofBeoordelingPaneel {...beslissen} {...gegevens} />
          <VerlofKalenderKaart
            {...maand} {...beslissen} {...gegevens}
            showRequestModal={showRequestModal} formData={formData} uitersteDag={uitersteDag}
            handleCalendarDateClick={handleCalendarDateClick} openAanvraagVanaf={openAanvraagVanaf}
          />
        </div>

        <div className="min-w-0 lg:col-span-5 space-y-8">
          {!eigenEerst && saldoBlok}

          {isPlanner && <VerlofWachtrij {...beslissen} {...gegevens} />}

          {isPlanner && <TeamHistoriek aanvragen={verlofRequests} users={users} today={today} onOpen={setReviewLeave} />}

          {!eigenEerst && openstaandBlok}

          <MyLeaveSection
            title="Mijn geplande verloven"
            count={myUpcoming.length}
            emptyText="Geen goedgekeurd verlof gepland."
            requests={myUpcoming}
            isNew={isNewlyDecided}
            onCancel={isPlanner ? handleCancel : undefined}
            doelId={eigenDoelId}
          />

          <MyLeaveSection
            title="Mijn historiek"
            count={myHistory.length}
            emptyText="Nog geen afgehandelde aanvragen."
            requests={myHistory}
            isNew={isNewlyDecided}
            perJaar
            doelId={eigenDoelId}
          />
        </div>
      </div>

      {/* Gedeelde Modal i.p.v. eigen portal: ESC, backdrop-tap, safe-area en
          dvh-begrenzing (verbeterronde 29/07 #3). */}
      <Modal open={showRequestModal} onClose={sluitAanvraag} vuil={aanvraagVuil} onNietBewaren={verwerpConcept} maxWidth="md" className="flex max-h-overlay flex-col !overflow-hidden !p-0">
              <ModalHeader
                title={registratie ? 'Verlof registreren' : 'Verlof aanvragen'}
                description={registratie ? 'Voor verlof dat al goedgekeurd is, bijvoorbeeld op papier. Wordt meteen als goedgekeurd vastgelegd, zonder mail naar de chauffeur.' : undefined}
                onClose={sluitAanvraag}
              />
              <Formulier onVerstuur={handleRequestLeave} noValidate className="p-8 space-y-5 overflow-y-auto flex-1">
                {/* Alleen planner/admin: verlof registreren dat een chauffeur
                    mondeling of telefonisch doorgaf. Kiest de planner een
                    collega, dan is het meteen goedgekeurd (hij ís de
                    beoordelaar) en rekenen saldo én dienstconflicten hieronder
                    op díe chauffeur. */}
                {isPlanner && (
                  <Field label={registratie ? 'Chauffeur' : 'Voor wie'} required={registratie} error={fouten.fouten.voorWie}>
                    {({ id, describedBy, invalid }) => (
                      <>
                        <Select
                          id={id}
                          value={voorWie}
                          invalid={invalid}
                          aria-describedby={describedBy}
                          onChange={(e) => { setVoorWie(e.target.value); fouten.wisVeld('voorWie'); }}
                        >
                          {registratie
                            ? <option value="">Kies een medewerker…</option>
                            : <option value="">Mezelf ({user.name})</option>}
                          {/* Chauffeurs én techniekers (13-10, Jarno: het verlof van een
                              technieker was niet te registreren); een technieker telt
                              niet mee in de verlofbezetting (teltInVerlofbezetting). */}
                          {users
                            .filter((u) => (u.role === 'chauffeur' || u.role === 'technieker') && u.isActive !== false && u.name.trim().toLowerCase() !== 'beheerder')
                            .sort((a, b) => a.name.localeCompare(b.name, 'nl'))
                            .map((u) => (
                              <option key={u.id} value={String(u.id)}>{u.name}</option>
                            ))}
                        </Select>
                        {namensIemandAnders && !registratie && (
                          <p className="text-xs font-medium text-oker-700">
                            Wordt meteen als goedgekeurd verlof vastgelegd, je hoeft het daarna niet nog eens te beoordelen.
                          </p>
                        )}
                      </>
                    )}
                  </Field>
                )}

                <Card tone="accent" padding="none" className="px-5 py-4 text-body text-slate-600">
                  <MicroLabel className="text-oker-700">Periode kiezen</MicroLabel>
                  <p className="mt-2 font-medium">
                    {!formData.startDate
                      ? 'Kies de startdatum.'
                      : !formData.endDate
                        ? 'Klik nu op de einddatum (of dezelfde dag voor één dag verlof).'
                        : 'Periode geselecteerd. Pas aan via “Periode wissen” of kies een nieuwe startdatum.'}
                  </p>
                </Card>

                <Card padding="sm" className="space-y-3" {...swipeHandlers}>
                  <MaandNavigatie className="justify-between" label={monthName} onVorige={goToPrevMonth} onVolgende={goToNextMonth} />
                  {/* Echt raster met één tab-stop, pijltjes en volledige labels
                      (datumtranche PR 5); een keuze volgt dezelfde regels als
                      typen in Van/Tot hieronder (handleCalendarDateClick). */}
                  <VerlofBereikRaster
                    maand={toonMaand}
                    start={formData.startDate}
                    eind={formData.endDate}
                    min={magVerleden ? undefined : today}
                    max={uitersteDag}
                    vandaag={today}
                    onKies={handleCalendarDateClick}
                    onNaarMaand={naarMaand}
                    verledenTitel={VERLEDEN_MELDING}
                    laterTitel={grensMelding}
                    dagInfo={isPlanner ? undefined : rasterBezetting}
                  />
                </Card>
                {/* Gekozen periode als selectieweergave, geen (nep-)invoervelden:
                    de datums komen uit de kalender hierboven. De aria-labels
                    "Startdatum"/"Einddatum" + data-datum zijn contract met
                    e2e/verlof.spec.ts. Fout bij het veld (fase C15). */}
                <div className="space-y-1.5" data-fout={periodeFout ? '' : undefined}>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-label">Gekozen periode</span>
                    {(formData.startDate || formData.endDate) && (
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<X size={14} />}
                        onClick={() => { fouten.wisVeld('periode'); setFormData((current) => ({ ...current, startDate: '', endDate: '' })); }}
                      >
                        Periode wissen
                      </Button>
                    )}
                  </div>
                  {/* Typbaar (datumtranche PR 5): dezelfde parser en validatie als
                      elk datumveld; de namen "Startdatum"/"Einddatum" +
                      data-datum blijven het contract met e2e/verlof.spec.ts. Een
                      eigen aanvraag start niet in het verleden (ook de server
                      weigert dat, #623), het einde niet vóór de start en niet
                      na 31 december van volgend jaar (shared/verlofGrens.ts). */}
                  <div role="group" aria-label="Gekozen periode" aria-describedby={periodeFout ? 'verlof-periode-fout' : undefined} className="grid grid-cols-2 gap-3">
                    <Field label="Van" htmlFor="verlof-van">
                      <DateInput
                        id="verlof-van"
                        aria-label="Startdatum"
                        zonderKalender
                        invalid={!!periodeFout}
                        value={formData.startDate}
                        min={magVerleden ? undefined : today}
                        minMelding={magVerleden ? undefined : VERLEDEN_MELDING}
                        max={formData.endDate || uitersteDag}
                        maxMelding={formData.endDate ? undefined : grensMelding}
                        onChange={(v) => {
                          fouten.wisVeld('periode');
                          setFormData((current) => ({ ...current, startDate: v }));
                          if (v) naarMaand(v.slice(0, 7));
                        }}
                      />
                    </Field>
                    <Field label="Tot en met" htmlFor="verlof-tot">
                      <DateInput
                        id="verlof-tot"
                        aria-label="Einddatum"
                        zonderKalender
                        invalid={!!periodeFout}
                        value={formData.endDate}
                        min={formData.startDate || (magVerleden ? undefined : today)}
                        minMelding={!formData.startDate && !magVerleden ? VERLEDEN_MELDING : undefined}
                        max={uitersteDag}
                        maxMelding={grensMelding}
                        onChange={(v) => {
                          fouten.wisVeld('periode');
                          setFormData((current) => ({ ...current, endDate: v }));
                          if (v) naarMaand(v.slice(0, 7));
                        }}
                      />
                    </Field>
                  </div>
                  {periodeFout ? (
                    <p id="verlof-periode-fout" role="alert" className="text-xs font-medium text-red-700">{periodeFout}</p>
                  ) : (
                    <p className="text-xs text-slate-500">Typ dd/mm/jjjj of kies in de kalender, dezelfde dag twee keer voor één dag verlof.</p>
                  )}
                </div>
                {isPlanner && typeEnOpmerking}

                {/* Live impact-preview: budget + shift-conflicten. Wie verlof
                    aanvraagt ziet ze direct onder de gekozen periode, vóór
                    type en opmerking (ronde 6); voor staf staan ze erna. */}
                {requestPreview && (
                  <div className="space-y-2">
                    {/* Budget-saldo */}
                    {formData.type === 'betaald_verlof' && (
                      <Card
                        tone={requestPreview.wouldExceed ? 'danger' : 'success'}
                        padding="none"
                        className={cn('px-4 py-3 text-xs font-medium', requestPreview.wouldExceed ? 'text-red-700' : 'text-emerald-700')}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <span className="font-semibold">
                            {requestPreview.requestedDays} {requestPreview.requestedDays === 1 ? 'verlofdag' : 'verlofdagen'} {registratie ? 'vast te leggen' : 'aangevraagd'}
                          </span>
                          <span className="font-bold tabular-nums">
                            {requestPreview.gebruikt + requestPreview.requestedDays} / {requestPreview.budget}
                          </span>
                        </div>
                        <p className="mt-1 text-xs font-medium opacity-90">
                          {requestPreview.wouldExceed
                            ? `⚠ ${Math.abs(requestPreview.remainingAfter)} ${Math.abs(requestPreview.remainingAfter) === 1 ? 'dag' : 'dagen'} boven ${namensIemandAnders ? 'het' : 'je'} jaarbudget.${registratie ? ' Controleer het papier.' : namensIemandAnders ? '' : ' Planner moet beoordelen.'}`
                            : `${requestPreview.remainingAfter} ${requestPreview.remainingAfter === 1 ? 'dag' : 'dagen'} resterend na deze ${registratie ? 'periode' : 'aanvraag'}.`}
                          {bevatVrijeDag(formData.startDate, formData.endDate) ? ' Zondagen en feestdagen tellen niet mee.' : ''}
                        </p>
                      </Card>
                    )}

                    {/* Verloflimiet: op welke dagen zijn er dan te veel chauffeurs tegelijk vrij? */}
                    {requestPreview.bovenLimiet.length > 0 && (
                      <Card tone="warning" padding="none" className="px-4 py-3 text-xs font-medium text-amber-800">
                        <div className="flex items-center gap-2">
                          <AlertTriangle size={14} className="shrink-0" />
                          <span className="font-semibold">
                            Boven de verloflimiet op {requestPreview.bovenLimiet.length} {requestPreview.bovenLimiet.length === 1 ? 'dag' : 'dagen'}
                          </span>
                        </div>
                        <p className="mt-1 text-xs font-medium opacity-90">
                          {requestPreview.bovenLimiet.slice(0, 3).map((d) => `${formatShortDay(d.dag)}: ${d.afwezig} van ${d.limiet}`).join(', ')}{requestPreview.bovenLimiet.length > 3 ? ', …' : ''}.{registratie ? ' Het staat al op papier, dus je kan het gewoon vastleggen.' : ''}
                        </p>
                      </Card>
                    )}

                    {/* Shift-conflict */}
                    {requestPreview.conflictingShifts.length > 0 && (
                      <Card tone="warning" padding="none" className="px-4 py-3 text-xs font-medium text-amber-800">
                        <div className="flex items-center gap-2">
                          <AlertTriangle size={14} className="shrink-0" />
                          <span className="font-semibold">
                            {requestPreview.conflictingShifts.length}{' '}
                            {requestPreview.conflictingShifts.length === 1 ? 'dienst staat' : 'diensten staan'} al ingepland in deze periode
                          </span>
                        </div>
                        <p className="mt-1 text-xs font-medium opacity-90">
                          De planner herverdeelt deze bij goedkeuring.
                        </p>
                      </Card>
                    )}
                  </div>
                )}
                {!isPlanner && typeEnOpmerking}

                {/* Registratie: wat staat er al voor deze chauffeur in het jaar
                    van de getoonde maand? Zo vergelijk je meteen met het papier. */}
                {registratie && voorWie && (() => {
                  const jaar = viewMonth.getFullYear();
                  const doel = users.find((u) => String(u.id) === voorWie);
                  const balans = verlofBalans(leaveRequests, voorWie, jaar, doel);
                  const vast = verlofRequests
                    .filter((r) => String(r.userId) === voorWie && r.status === 'approved' && r.startDate <= `${jaar}-12-31` && r.endDate >= `${jaar}-01-01`)
                    .sort((a, b) => a.startDate.localeCompare(b.startDate));
                  return (
                    <Card tone="muted" padding="sm" className="space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <MicroLabel className="text-slate-600">Al vastgelegd in {jaar}</MicroLabel>
                        <span className="text-xs font-semibold tabular-nums text-slate-700">
                          {balans.betaaldGebruikt} / {balans.betaaldBudget} betaald{balans.kleinVerletDagen > 0 ? ` · ${balans.kleinVerletDagen} klein verlet` : ''}
                        </span>
                      </div>
                      {vast.length === 0 ? (
                        <p className="text-xs text-slate-500">Nog niets voor {doel?.name ?? 'deze chauffeur'} in {jaar}.</p>
                      ) : (
                        <ul className="space-y-1">
                          {vast.map((r) => (
                            <li key={r.id} className="flex items-center justify-between gap-3 text-xs">
                              <span className="tabular-nums text-slate-700">
                                {r.startDate === r.endDate ? formatShortDay(r.startDate) : `${formatShortDay(r.startDate)} tot ${formatShortDay(r.endDate)}`}
                                <span className="ml-1.5 text-slate-500">({verlofDagen(r.startDate, r.endDate)} {verlofDagen(r.startDate, r.endDate) === 1 ? 'dag' : 'dagen'})</span>
                              </span>
                              <Badge tone={r.type === 'betaald_verlof' ? 'oker' : 'slate'} stil>{formatLeaveType(r.type)}</Badge>
                            </li>
                          ))}
                        </ul>
                      )}
                    </Card>
                  );
                })()}

                <div className="space-y-2">
                  <Button type="submit" variant="primary" size="lg" full bezig={isSubmitting} disabled={!formData.startDate || !formData.endDate}>
                    {registratie ? 'Vastleggen' : 'Aanvraag indienen'}
                  </Button>
                  {registratie && (
                    <SluitKnop onClose={() => { setShowRequestModal(false); setVoorWie(''); }} variant="secondary" size="lg" full disabled={isSubmitting}>Klaar</SluitKnop>
                  )}
                  {/* Reden waarom de knop nog uit staat — anders lijkt hij kapot. */}
                  {(!formData.startDate || !formData.endDate) && !periodeFout && (
                    <p className="text-center text-xs text-slate-500">
                      {!formData.startDate ? 'Kies eerst een startdatum in de kalender.' : 'Kies nu de einddatum in de kalender.'}
                    </p>
                  )}
                </div>
              </Formulier>
      </Modal>

      {isPlanner && (
        <VerlofSaldoModal open={showSaldoModal} onClose={() => setShowSaldoModal(false)} users={users} leaveRequests={leaveRequests} />
      )}
      {user.role === 'admin' && (
        <>
          <VerlofLimietenModal open={showLimietenModal} onClose={() => setShowLimietenModal(false)} limieten={limieten} onSaved={setLimieten} />
          <VerlofFeestdagenModal open={showFeestdagenModal} onClose={() => setShowFeestdagenModal(false)} extra={feestdagenExtra} onSaved={(extra) => onFeestdagenSaved?.(extra)} />
        </>
      )}

      <EntityHistoryModal
        open={!!historyLeave}
        onClose={() => setHistoryLeave(null)}
        entityType="leave"
        entityId={historyLeave?.id ?? ''}
        title={historyLeave ? `${users.find((u) => u.id === historyLeave.userId)?.name || 'Onbekend'}, ${formatPeriodeDMJ(historyLeave.startDate, historyLeave.endDate)}` : undefined}
      />

      <ConfirmationModal
        open={!!confirmAction}
        onClose={() => setConfirmAction(null)}
        onConfirm={() => { confirmAction?.run(bulkReden.trim() || undefined); setConfirmAction(null); }}
        title={confirmAction?.title ?? ''}
        message={confirmAction?.message ?? ''}
        confirmText={confirmAction?.confirmText ?? 'Bevestigen'}
        variant={confirmAction?.variant ?? 'warning'}
      >
        {/* Weigerreden bij bulk-weigeren (wens Jarno 22-09): zelfde vak als in
            het beoordelingspaneel; één reden voor alle geselecteerde aanvragen. */}
        {confirmAction?.redenVeld && (
          <Field label="Reden van afwijzing" hint="Optioneel. De chauffeur ziet dit bij zijn aanvraag en in de mail.">
            {({ id }) => (
              <Textarea
                id={id}
                autoFocus
                value={bulkReden}
                maxLength={BESLISREDEN_MAX}
                onChange={(e) => setBulkReden(e.target.value)}
                className="h-24"
                placeholder="Bv. die week zijn er al te veel collega's vrij…"
              />
            )}
          </Field>
        )}
      </ConfirmationModal>
    </PageShell>
  );

}
