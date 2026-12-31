import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CalendarOff, ClipboardCheck, Plus, Printer, SlidersHorizontal, Users } from 'lucide-react';
import type { LeaveRequest, Shift, User } from '../types';
import { useCollectieStaat, useLaadfouten } from '../app/collectieStaat';
import { notify, openPdfInNewTab } from '../lib/ui';
import { ConfirmationModal, PageHeader, PageShell } from '../components/ui';
import { Button } from '../components/primitives';
import { RecordOnbekend } from '../components/RecordOnbekend';
import { ActieMenu } from '../components/ActieMenu';
import { AanwezigOpScherm } from '../components/AanwezigOpScherm';
import { Field, Textarea } from '../components/Field';
import { verlofBalans } from '../lib/leaveBalance';
import { VerlofFeestdagenModal } from '../components/VerlofFeestdagenModal';
import { VerlofSaldoModal } from '../components/VerlofSaldoModal';
import { MyLeaveSection } from '../components/verlof/MyLeaveSection';
import { TeamHistoriek } from '../components/verlof/TeamHistoriek';
import { useVerlofAanvraag } from '../components/verlof/useVerlofAanvraag';
import { useVerlofBeslissen } from '../components/verlof/useVerlofBeslissen';
import { useVerlofBezetting, useVerlofLimieten } from '../components/verlof/useVerlofBezetting';
import { useVerlofMaand } from '../components/verlof/useVerlofMaand';
import { VerlofAanvraagVenster } from '../components/verlof/VerlofAanvraagVenster';
import { VerlofBeoordelingPaneel } from '../components/verlof/VerlofBeoordelingPaneel';
import { VerlofKalenderKaart } from '../components/verlof/VerlofKalenderKaart';
import { VerlofWachtrij } from '../components/verlof/VerlofWachtrij';
import type { ExtraFeestdag } from '../../shared/feestdagen';
import { LeaveBalanceCard } from '../components/LeaveBalanceCard';
import { isoDate } from '../lib/availability';
import { formatPeriodeDMJ } from '../lib/format';
import { EntityHistoryModal } from '../components/EntityHistoryModal';
import { metOngedaan } from '../lib/ongedaan';
import { haalWeg, voegToe, type VerlofOpdracht } from '../lib/verlofOpdracht';
import { VerlofLimietenModal } from '../components/VerlofLimietenModal';
import { verlofVoorbeeld } from '../lib/verlofVoorbeeld';
import { useMinWidth } from '../lib/useMinWidth';
import { BESLISREDEN_MAX } from '../components/VerlofBeoordeling';


/** Eén vaste lege lijst: een nieuwe bij elke tekening zou het voorbeeld bij elke toets opnieuw laten rekenen. */
const GEEN_EXTRA_DAGEN: ExtraFeestdag[] = [];

type VerlofProps = { user: User; leaveRequests: LeaveRequest[]; users: User[]; onSave: (l: LeaveRequest[] | VerlofOpdracht) => void | boolean | Promise<void | boolean>; onDecide?: (id: string, status: LeaveRequest['status'], seenStatus?: string, reden?: string) => Promise<boolean>; lastSeenDecisionAt?: string | null; onMarkDecisionsSeen?: () => void; shifts?: Shift[]; feestdagenExtra?: ExtraFeestdag[]; onFeestdagenSaved?: (extra: ExtraFeestdag[]) => void };

/**
 * Laadfout ≠ leeg (26-12): zolang de aanvragen nooit geladen zijn staat hier de Foutkaart, en bestaat het scherm
 * eronder niet: geen "Geen openstaande aanvragen", geen saldo en geen knop om iets aan te vragen. Laadt de lijst
 * daarna wel, dan start het scherm zoals bij een gewoon bezoek. Een technieker heeft geen diensten in de planning.
 * Ontbreken alleen de extra vrije dagen, dan blijft alles bruikbaar: de kaart zegt dat de aantallen niet zeker zijn,
 * en het openen van dit scherm vraagt ze meteen nog eens.
 */
export function LeaveManagementView(props: VerlofProps) {
  const { mist, kaart } = useLaadfouten(...(props.user.role === 'technieker' ? ['leave', 'feestdagen'] as const : ['leave', 'planning', 'feestdagen'] as const));
  const { foutZonderData, opnieuw } = useCollectieStaat('feestdagen');
  useEffect(() => { if (foutZonderData) void opnieuw(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return mist('leave')
    ? <PageShell className="pb-20"><PageHeader title="Verlof" />{kaart}</PageShell>
    : <VerlofScherm {...props} laadfout={kaart} />;
}

// Ziek melden zit BEWUST niet meer in deze view maar in de kop van het
// planner-dashboard (PlannerDashboardWidgets). Het is geen verlofaanvraag maar
// een registratie die de planning meteen raakt, en ze komt telefonisch binnen
// tijdens de rit — dus hoort ze in de cockpit, niet achter een menu-item dat
// verder over aanvragen beoordelen gaat.
//
// Dit scherm is de opbouw: de toestand woont in de hooks van components/verlof, de opmaak in de onderdelen ernaast.
// De hooks staan in een vaste volgorde (limieten, maand, aanvraag, bezetting, beslissen), want hun effecten lopen in
// die volgorde. Ze worden hier aangeroepen en niet in een onderdeel: het venster en de kalender delen de maand en de
// periode, en wat iemand invulde blijft staan als het venster sluit.
function VerlofScherm({ user, leaveRequests, users, onSave, onDecide, lastSeenDecisionAt, onMarkDecisionsSeen, shifts = [], feestdagenExtra = GEEN_EXTRA_DAGEN, onFeestdagenSaved, laadfout }: VerlofProps & { laadfout: ReactNode }) {
  const [showLimietenModal, setShowLimietenModal] = useState(false);
  const [showFeestdagenModal, setShowFeestdagenModal] = useState(false);
  const [showSaldoModal, setShowSaldoModal] = useState(false);
  const { limieten, setLimieten, limietenGeladen } = useVerlofLimieten();
  const maand = useVerlofMaand();
  const isPlanner = user.role === 'planner' || user.role === 'admin';
  // Telefoon (onder lg), wie geen staf is: het saldo en de openstaande
  // aanvragen staan boven de kalender (ronde 6, punt 13). Via de opbouw en
  // niet via CSS-`order`, zodat toetsenbord en schermlezer de zichtbare
  // volgorde volgen; op desktop en voor staf blijft de opbouw zoals ze was.
  const eigenEerst = !useMinWidth(1024) && !isPlanner;
  // Lokale dag i.p.v. UTC (toISOString gaf 's nachts in BE de vorige dag).
  const today = isoDate(new Date());
  const aanvraag = useVerlofAanvraag({
    user, users, leaveRequests, onSave, isPlanner, today, naarMaand: maand.naarMaand, setSelectedDate: maand.setSelectedDate,
  });
  const { formData, aanvraagVoorId, openAanvraag, openRegistratie } = aanvraag;
  const bezettingServer = useVerlofBezetting({ isPlanner, viewMonth: maand.viewMonth, leaveRequests, formData });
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
    // bleef de limietwaarschuwing dan weg tot er iets anders wijzigde. Zo ook
    // feestdagenExtra: de telling leest die lijst zelf (leaveBalance).
  }, [formData.startDate, formData.endDate, formData.type, leaveRequests, shifts, aanvraagVoorId, users, user, limieten, bezettingServer, feestdagenExtra]);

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

      {laadfout}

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
          <VerlofKalenderKaart {...maand} {...aanvraag} {...beslissen} {...gegevens} />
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
      <VerlofAanvraagVenster {...maand} {...aanvraag} {...gegevens} requestPreview={requestPreview} />

      {isPlanner && (
        <VerlofSaldoModal open={showSaldoModal} onClose={() => setShowSaldoModal(false)} users={users} leaveRequests={leaveRequests} extraVrijeDagen={feestdagenExtra} />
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
