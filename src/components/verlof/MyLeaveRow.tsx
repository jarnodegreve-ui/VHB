import type { LeaveRequest } from '../../types';
import { formatDateHuman, formatLeaveType, formatPeriodeKort } from '../../lib/format';
import { verlofDagen } from '../../lib/leaveBalance';
import { Badge, Button, StatusBadge } from '../primitives';
import { RecordRij } from '../RecordRij';
import { Uitklap } from '../Uitklap';

/** Eén verlofrij: dicht = periode, dagen, type en status; open = de details
 *  en de acties. Het aantal dagen telt zoals het saldo telt (zondag en
 *  feestdagen niet mee), zodat de rij hetzelfde zegt als de saldokaart. */
export function MyLeaveRow({ req, fresh, open, toonStatus, onToggle, onCancel, onWithdraw }: {
  req: LeaveRequest;
  fresh: boolean;
  open: boolean;
  /** Statuspil tonen? In de historiek wisselt de status, in de twee andere
   *  secties zegt de titel hem al ("openstaand", "gepland"). */
  toonStatus: boolean;
  onToggle: () => void;
  onCancel?: (id: string) => void;
  onWithdraw?: (id: string) => void;
}) {
  const dagen = verlofDagen(req.startDate, req.endDate);
  return (
    // Het rijrecept (RecordRij, 22-09) is van deze rij afgeleid: de periode
    // eerst en alleen, want daaraan herken je de aanvraag, inclusief het jaar;
    // in de smalle zijkolom van 338 px kapte een pil ernaast net het jaartal
    // af. Net beslist = een gouden streep, geen getint vlak.
    <RecordRij
      titel={formatPeriodeKort(req.startDate, req.endDate)}
      titelAttrs={{ 'data-record': req.id }}
      meta={`${formatLeaveType(req.type)} · ${dagen} ${dagen === 1 ? 'dag' : 'dagen'}`}
      status={<>{fresh && <Badge tone="oker">Nieuw</Badge>}{toonStatus && <StatusBadge status={req.status} stil />}</>}
      accent={fresh ? 'nieuw' : undefined}
      richting="omlaag"
      open={open}
      onClick={onToggle}
    >
      <Uitklap open={open}>
        <div className="px-4 pb-4 pt-0.5">
          <p className="text-xs font-medium text-slate-500">Aangevraagd op {formatDateHuman(req.createdAt)}</p>
          {req.comment && <p className="mt-2 text-xs italic text-slate-500">“{req.comment}”</p>}
          {/* Waarom afgewezen: de reden van de planner (wens Jarno 22-09). */}
          {req.status === 'rejected' && req.beslisReden && (
            <p className="mt-2 text-xs text-slate-600">
              <span className="font-semibold text-red-700">Reden van afwijzing: </span>
              <span className="whitespace-pre-wrap">{req.beslisReden}</span>
            </p>
          )}
          {onCancel && req.status === 'approved' && (
            <Button variant="danger" size="sm" full className="mt-3" onClick={() => onCancel(req.id)}>
              Verlof annuleren
            </Button>
          )}
          {onWithdraw && req.status === 'pending' && (
            <Button variant="secondary" size="sm" full className="mt-3" onClick={() => onWithdraw(req.id)}>
              Aanvraag intrekken
            </Button>
          )}
        </div>
      </Uitklap>
    </RecordRij>
  );
}
