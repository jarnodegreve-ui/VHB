import { AlertTriangle, ChevronRight } from 'lucide-react';
import type { LeaveRequest } from '../../types';
import { formatLeaveType, formatPeriodeDMJ } from '../../lib/format';
import { cn } from '../../lib/ui';
import { Avatar } from '../Avatar';
import { StatusBadge } from '../primitives';
import { Checkbox } from '../Table';

type Props = {
  /** Leeg als de aanvrager niet in de lijst met gebruikers staat. */
  aanvrager: string | undefined;
  van: string;
  tot: string;
  soort: LeaveRequest['type'];
  status: LeaveRequest['status'];
  /** Hoeveel diensten er voor de aanvrager al ingepland staan in deze periode. */
  diensten: number;
  /** Net beslist: de rij blijft nog een halve tel staan. */
  vast: boolean;
  gekozen: boolean;
  onKies: () => void;
  onOpen: () => void;
};

/** Eén aanvraag in Verlof › Wachtend op goedkeuring, zoals planner en beheerder ze zien. De rij heeft twee vormen:
 *  gewoon, met een keuzevakje en een knop die de aanvraag opent, en net beslist (`vast`), op dezelfde plaats met de
 *  nieuwe status en zonder iets om op te tikken. Bewust één onderdeel, met in beide vormen hetzelfde vak eromheen:
 *  zo houdt React dat vak bij de wissel in plaats van een nieuw te tekenen.
 *  De rij krijgt alleen wat ze toont, dus geen opmerking, reden of beoordelaar. Het scherm bepaalt welke aanvragen
 *  er staan, hoelang een besliste rij blijft en hoe ze dichtklapt (LijstRij). */
export function WachtendeAanvraagRij({ aanvrager, van, tot, soort, status, diensten, vast, gekozen, onKies, onOpen }: Props) {
  const naam = aanvrager ?? 'Onbekend';
  const naamEnPeriode = (
    <span className="min-w-0 flex-1">
      <span className="flex items-center gap-2">
        <span className="truncate text-md font-semibold text-slate-800">{naam}</span>
        {diensten > 0 && (
          <span title={`${diensten} ingeplande dienst(en) in deze periode`} aria-label={`${diensten} ingeplande dienst(en) in deze periode`}>
            <AlertTriangle size={14} className="shrink-0 text-red-500" />
          </span>
        )}
      </span>
      <span className="mt-px block truncate text-xs font-normal text-slate-500 tabular-nums">
        {formatPeriodeDMJ(van, tot)} · {formatLeaveType(soort)}
      </span>
    </span>
  );
  if (vast) {
    return (
      <div className="flex items-center gap-3 rounded-xl bg-surface-row ring-1 ring-hairline px-3.5 py-2.5">
        {/* De plaats van het keuzevakje (zelfde maat): de naam schuift niet. */}
        <span aria-hidden="true" className="inline-flex min-h-11 min-w-11 shrink-0 sm:pointer-fine:min-h-6 sm:pointer-fine:min-w-6" />
        <Avatar naam={naam} size="md" />
        {naamEnPeriode}
        <StatusBadge status={status} className="shrink-0" />
      </div>
    );
  }
  return (
    <div
      className={cn(
        'group flex items-center gap-3 rounded-xl bg-surface-row ring-1 ring-hairline px-3.5 py-2.5 transition-[background-color,box-shadow] hover:bg-surface-row-hover hover:ring-hairline-strong hover:elev-1',
        gekozen && 'bg-slate-100/60 ring-hairline-strong',
      )}
    >
      <Checkbox
        checked={gekozen}
        onChange={onKies}
        label={`Selecteer ${aanvrager}`}
        className="shrink-0"
      />
      {/* rauw: rij-inhoud (naam + periode + chevron) als knop naast de checkbox — geen knopvorm */}
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
      >
        <Avatar naam={naam} size="md" />
        {naamEnPeriode}
        <ChevronRight size={14} className="shrink-0 text-slate-300 transition-colors group-hover:text-slate-600" />
      </button>
    </div>
  );
}
