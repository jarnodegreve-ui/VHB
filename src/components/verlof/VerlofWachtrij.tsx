import { Check } from 'lucide-react';
import type { Shift, User } from '../../types';
import { shiftsConflictingWithLeave } from '../../lib/conflicts';
import { Card } from '../Card';
import { LijstAnimatie, LijstRij } from '../LijstRij';
import { Button, MicroLabel } from '../primitives';
import type { VerlofBeslissen } from './useVerlofBeslissen';
import { WachtendeAanvraagRij } from './WachtendeAanvraagRij';

/** Verlof › Wachtend op goedkeuring, voor planner en admin: de lijst met haar selectie en de knoppen om er meer dan
 *  één tegelijk te beslissen. Verplaatst uit LeaveManagementView.tsx. De lijst en de selectie wonen in
 *  useVerlofBeslissen: het paneel schakelt na een beslissing door in dezelfde lijst. */
export function VerlofWachtrij({
  plannerPending, beslist, selectedPendingIds, setSelectedPendingIds, handleBulkApprove, handleBulkReject,
  setReviewLeave, users, shifts,
}: VerlofBeslissen & { users: User[]; shifts: Shift[] }) {
  const togglePendingSelection = (id: string) => {
    setSelectedPendingIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const allSelected = plannerPending.length > 0 && plannerPending.every((r) => selectedPendingIds.has(r.id));
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between px-1">
        <MicroLabel className="text-slate-600">Wachtend op goedkeuring</MicroLabel>
        {plannerPending.length > 1 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setSelectedPendingIds(allSelected ? new Set() : new Set(plannerPending.map((r) => r.id)))}
          >
            {allSelected ? 'Deselecteer alles' : 'Selecteer alles'}
          </Button>
        )}
      </div>
      {selectedPendingIds.size > 0 && (
        <Card tone="muted" padding="none" className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <span className="text-xs font-semibold text-slate-700">
            {selectedPendingIds.size} {selectedPendingIds.size === 1 ? 'aanvraag' : 'aanvragen'} geselecteerd
          </span>
          <div className="flex items-center gap-2">
            <Button variant="danger" size="sm" onClick={handleBulkReject}>Afwijzen ({selectedPendingIds.size})</Button>
            <Button variant="success" size="sm" icon={<Check size={14} />} onClick={handleBulkApprove}>Goedkeuren ({selectedPendingIds.size})</Button>
          </div>
        </Card>
      )}
      {/* Na een beslissing blijft de rij een halve tel staan met haar
          nieuwe status (inert, zonder keuzevakje en zonder knop) en
          klapt dan dicht (LijstRij); de lijst zelf krijgt de focus
          als die in de rij stond. "Alles beoordeeld" pas als ook de
          laatste vastgehouden rij de lijst verliet. */}
      <div ref={beslist.lijstRef} tabIndex={-1} className="space-y-1.5 focus-stil">
        <LijstAnimatie aantal={beslist.getoond.length}>
        {beslist.getoond.map(({ record: req, vast }) => (
          <LijstRij as="div" key={req.id} {...beslist.vak(req.id, vast)}>
            <WachtendeAanvraagRij
              aanvrager={users.find((u) => u.id === req.userId)?.name}
              van={req.startDate}
              tot={req.endDate}
              soort={req.type}
              status={req.status}
              diensten={shiftsConflictingWithLeave(shifts, req).length}
              vast={vast}
              gekozen={selectedPendingIds.has(req.id)}
              onKies={() => togglePendingSelection(req.id)}
              onOpen={() => setReviewLeave(req)}
            />
          </LijstRij>
        ))}
        </LijstAnimatie>
        {beslist.getoond.length === 0 && (
          <Card tone="success" padding="none" className="px-4 py-3.5">
            <p className="text-md font-semibold text-slate-800">Alles beoordeeld</p>
            <p className="text-xs font-normal text-slate-500">Geen openstaande verlofaanvragen.</p>
          </Card>
        )}
      </div>
    </div>
  );
}
