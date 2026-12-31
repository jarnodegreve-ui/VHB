import { useEffect, useMemo, useRef, useState } from 'react';
import type { LeaveRequest, Shift, User } from '../../types';
import { useRecordLink } from '../../app/useRecordLink';
import { bulkUitvoeren, meldBulkResultaat } from '../../lib/bulk';
import { shiftsConflictingWithLeave } from '../../lib/conflicts';
import { aantal, formatPeriodeDMJ } from '../../lib/format';
import { notify } from '../../lib/ui';
import type { VerlofOpdracht } from '../../lib/verlofOpdracht';
import { useBeslisteRijen } from '../LijstRij';
import { aanvragerNaam } from '../VerlofBeoordeling';

/**
 * Beslissen over verlof: de aanvraag die open staat (uit de URL), de lijst die op een beslissing wacht met haar
 * selectie, en goedkeuren, afwijzen en annuleren, met de bevestiging ervoor. Verplaatst uit LeaveManagementView.tsx,
 * regel voor regel dezelfde toestand en dezelfde schrijfacties. Het scherm roept deze hook aan en geeft het resultaat
 * door aan het paneel (VerlofBeoordelingPaneel) en aan de lijst (VerlofWachtrij).
 */
export function useVerlofBeslissen({ user, users, leaveRequests, verlofRequests, shifts, onSave, onDecide, isPlanner }: {
  user: User;
  users: User[];
  leaveRequests: LeaveRequest[];
  verlofRequests: LeaveRequest[];
  shifts: Shift[];
  onSave: (l: LeaveRequest[] | VerlofOpdracht) => void | boolean | Promise<void | boolean>;
  onDecide?: (id: string, status: LeaveRequest['status'], seenStatus?: string, reden?: string) => Promise<boolean>;
  isPlanner: boolean;
}) {
  // Bevestigingen via ConfirmationModal i.p.v. kale window.confirm
  // (browser-popup met "vhb-five.vercel.app meldt…" schrikt chauffeurs af).
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    message: string;
    confirmText: string;
    variant: 'danger' | 'warning';
    /** Tekstvak voor de weigerreden tonen (bulk-weigeren, wens Jarno 22-09). */
    redenVeld?: boolean;
    run: (reden?: string) => void;
  } | null>(null);
  // Reden bij bulk-weigeren: één tekst voor alle geselecteerde aanvragen.
  const [bulkReden, setBulkReden] = useState('');

  /** De bevestiging noemt wie en wat (ronde 6): nu het paneel na een
   *  beslissing doorschakelt naar de volgende aanvraag, moet de toast zeggen
   *  over welke aanvraag net beslist is. */
  const decisionToast = (status: LeaveRequest['status'], aanvraag?: LeaveRequest) => {
    const wat = status === 'approved' ? 'Verlof goedgekeurd' : status === 'rejected' ? 'Verlof afgewezen' : 'Verlof geannuleerd';
    return aanvraag ? `${wat}: ${aanvragerNaam(users, aanvraag)}, ${formatPeriodeDMJ(aanvraag.startDate, aanvraag.endDate)}.` : `${wat}.`;
  };

  const handleStatusUpdate = (requestId: string, newStatus: LeaveRequest['status'], seenStatus?: string, reden?: string) => {
    // Delta-pad (PATCH per record): conflictveilig bij twee gelijktijdige
    // beoordelaars — de tweede krijgt een melding i.p.v. een stille overschrijf.
    // seenStatus = de status die de beslisser op het scherm zag; zonder die
    // referentie vergeleek de server met de (al ververste) live status en
    // was de conflictcheck feitelijk uitgeschakeld.
    if (onDecide) {
      // Succes-toast bij bevestiging: een beslissing zonder enige feedback
      // voelde als "is er iets gebeurd?" (controleronde 30/07).
      const aanvraag = leaveRequests.find((r) => r.id === requestId);
      return onDecide(requestId, newStatus, seenStatus, reden).then((ok) => {
        if (ok) notify(decisionToast(newStatus, aanvraag), 'success');
        return ok;
      });
    }
    const decidedAt = new Date().toISOString();
    onSave(leaveRequests.map((r) => (r.id === requestId ? { ...r, status: newStatus, decidedAt, ...(newStatus === 'rejected' && reden ? { beslisReden: reden } : {}) } : r)));
  };

  // Bulk-selectie voor planner-goedkeuring van meerdere pending aanvragen.
  const [selectedPendingIds, setSelectedPendingIds] = useState<Set<string>>(new Set());
  const [historyLeave, setHistoryLeave] = useState<LeaveRequest | null>(null);
  // Eén aanvraag staat in de URL (`/verlof/<id>`, tranche 3C): de link uit
  // een melding, het dashboard of het Overzicht, en ook een klik in de lijst hier.
  // Staf krijgt het beoordelingspaneel, een chauffeur zijn eigen rij open en
  // in beeld; wat niet in zijn gegevens staat (weg, of van een collega) geeft
  // één nette melding. Het paneel leest het record altijd vers uit de lijst.
  const link = useRecordLink('verlof', leaveRequests);
  const reviewLeave = isPlanner && link.staat === 'gevonden' ? link.record : null;
  const setReviewLeave = (req: LeaveRequest | null) => (req ? link.open(req.id) : link.sluit());
  const eigenDoelId = !isPlanner && link.staat === 'gevonden' ? link.id : null;
  // De lijst "Wachtend op goedkeuring" van planner en admin. Sinds ronde 6
  // ook de volgorde waarin het paneel na een beslissing doorschakelt en de
  // bron van "Ook aangevraagd voor deze periode" in het paneel, vandaar hier
  // en niet meer in de lijst zelf.
  const plannerPending = useMemo(() => (isPlanner ? verlofRequests.filter((r) => {
    if (r.status !== 'pending') return false;
    const requester = users.find((u) => u.id === r.userId);
    const isBeheerder = requester?.name.toLowerCase() === 'beheerder';
    const isMe = r.userId === user.id;
    if (isBeheerder && !isMe) return false;
    return true;
  }) : []), [isPlanner, verlofRequests, users, user.id]);
  // Wat de lijst tekent (ronde 6, punt 1): `plannerPending`, met een net
  // beslist record nog even op zijn plaats met zijn nieuwe status
  // (`houdVast` na een geslaagde beslissing, in het paneel en per aanvraag in
  // de bulk). Alleen de lijst zelf leest dit; het doorschakelen, "Ook
  // aangevraagd", "Selecteer alles" en de tellers blijven op plannerPending.
  const beslist = useBeslisteRijen(plannerPending, { sleutel: (r) => r.id, zoek: (id) => verlofRequests.find((r) => r.id === id) });
  // De verse stand voor ná het antwoord van de server: wat er dan nog wacht
  // en welke aanvraag het paneel dan toont (de render van de klik is dan oud).
  const wachtendRef = useRef(plannerPending);
  wachtendRef.current = plannerPending;
  const getoondRef = useRef<string | null>(null);
  getoondRef.current = reviewLeave?.id ?? null;
  // Staat dit scherm er nog? Wie tijdens een lopende beslissing naar een ander
  // scherm ging (en misschien al terug is), krijgt daarna geen paneel dat
  // vanzelf op een volgende aanvraag opengaat.
  const hierRef = useRef(false);
  useEffect(() => { hierRef.current = true; return () => { hierRef.current = false; }; }, []);
  const bulkDecide = (status: 'approved' | 'rejected', reden?: string) => {
    const ids = leaveRequests
      .filter((r) => selectedPendingIds.has(r.id) && r.status === 'pending')
      .map((r) => r.id);
    // Een reden hoort alleen bij weigeren; de server negeert hem toch bij
    // goedkeuren, maar zo staat het hier ook zwart op wit.
    const weigerReden = status === 'rejected' ? reden : undefined;
    if (onDecide) {
      // Sequentieel per record: elk met eigen conflictdetectie — een aanvraag
      // die intussen al behandeld is, geeft een melding en slaat over. Eén
      // samenvattende toast na afloop i.p.v. n stiltes.
      void (async () => {
        // Elke aanvraag krijgt de vasthoudstand op het moment dat haar eigen
        // PATCH slaagt; een mislukte blijft gewoon in de lijst staan.
        const resultaat = await bulkUitvoeren(ids, (id) => onDecide(id, status, 'pending', weigerReden).then((ok) => {
          if (ok === true) beslist.houdVast(id);
          return ok;
        }));
        meldBulkResultaat(notify, resultaat, {
          item: ['aanvraag', 'aanvragen'],
          gedaan: status === 'approved' ? 'goedgekeurd' : 'afgewezen',
          rest: () => ', de rest was intussen al behandeld',
          misluktToon: 'info',
        });
      })();
      return;
    }
    const decidedAt = new Date().toISOString();
    onSave(leaveRequests.map((r) => (ids.includes(r.id) ? { ...r, status, decidedAt, ...(weigerReden ? { beslisReden: weigerReden } : {}) } : r)));
  };

  const handleBulkApprove = () => {
    if (selectedPendingIds.size === 0) return;
    // Zelfde bevestigingspatroon als bulk-weigeren — goedkeuren was de enige
    // bulk-actie zónder bevestiging, terwijl juist dáár planningsconflicten
    // kunnen zitten. De telling maakt dat expliciet vóór de klik.
    const selected = leaveRequests.filter((r) => selectedPendingIds.has(r.id) && r.status === 'pending');
    const withConflicts = selected.filter((r) =>
      shiftsConflictingWithLeave(shifts, r).length > 0,
    ).length;
    setConfirmAction({
      title: 'Aanvragen goedkeuren',
      message: withConflicts > 0
        ? `${aantal(selected.length, 'aanvraag', 'aanvragen')} goedkeuren? Let op: ${withConflicts} ervan ${withConflicts === 1 ? 'heeft' : 'hebben'} al ingeplande diensten in die periode.`
        : `${aantal(selected.length, 'aanvraag', 'aanvragen')} goedkeuren?`,
      confirmText: 'Goedkeuren',
      variant: 'warning',
      run: () => { bulkDecide('approved'); setSelectedPendingIds(new Set()); },
    });
  };

  const handleBulkReject = () => {
    if (selectedPendingIds.size === 0) return;
    const n = selectedPendingIds.size;
    setBulkReden('');
    setConfirmAction({
      title: n === 1 ? 'Aanvraag afwijzen' : 'Aanvragen afwijzen',
      message: `${n === 1 ? 'Deze aanvraag' : `${n} aanvragen`} afwijzen? Dit kan niet ongedaan gemaakt worden.`,
      confirmText: 'Afwijzen',
      variant: 'danger',
      redenVeld: true,
      run: (reden) => { bulkDecide('rejected', reden); setSelectedPendingIds(new Set()); },
    });
  };

  const handleCancel = (requestId: string) => {
    const target = leaveRequests.find((r) => r.id === requestId);
    if (!target) return;
    const cancelledByOther = target.userId !== user.id;
    setConfirmAction({
      title: 'Verlof annuleren',
      message: cancelledByOther
        ? 'Deze goedgekeurde verlofaanvraag annuleren? De aanvrager ziet dit terug onder zijn historiek.'
        : 'Eigen verlofaanvraag annuleren?',
      confirmText: 'Annuleren',
      variant: 'danger',
      run: () => {
        // Zelfde weg als goedkeuren en afwijzen: de status die hier in beeld stond gaat
        // mee (een collega kan het net geannuleerd hebben) en wie annuleert hoort dat het lukte.
        if (onDecide) {
          void handleStatusUpdate(requestId, 'cancelled', target.status);
          return;
        }
        const update: Partial<LeaveRequest> = { status: 'cancelled' };
        if (cancelledByOther) update.decidedAt = new Date().toISOString();
        void onSave(leaveRequests.map((r) => (r.id === requestId ? { ...r, ...update } : r)));
      },
    });
  };

  return {
    link, reviewLeave, setReviewLeave, eigenDoelId, plannerPending, beslist, wachtendRef, getoondRef, hierRef,
    selectedPendingIds, setSelectedPendingIds, handleStatusUpdate, handleBulkApprove, handleBulkReject, handleCancel,
    confirmAction, setConfirmAction, bulkReden, setBulkReden, historyLeave, setHistoryLeave,
  };
}

export type VerlofBeslissen = ReturnType<typeof useVerlofBeslissen>;
