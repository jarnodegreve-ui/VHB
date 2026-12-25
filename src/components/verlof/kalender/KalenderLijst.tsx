import { Printer } from 'lucide-react';
import { cn } from '../../../lib/ui';
import { Card } from '../../Card';
import { Badge, MicroLabel } from '../../primitives';
import { formatPeriodeDMJ, LEAVE_TYPE_LABELS } from '../../../lib/format';
import { cellColor, type KalenderRijen } from './kalenderRijen';

export function KalenderLijst({
  visibleUsers, leaveByUserDay, year, openCel, openJaaroverzicht, monthIndex, monthStart, magBeslissen,
}: KalenderRijen & {
  monthIndex: number;
  monthStart: string;
  magBeslissen: boolean;
}) {
  return (
    <Card padding="none" className="md:hidden overflow-hidden divide-y divide-hairline-subtle">
      {visibleUsers.map((u) => {
        const userMap = leaveByUserDay.get(u.id);
        // userMap heeft één entry per dag van een leave — dedup naar
        // unieke leave-aanvragen om die als items te tonen.
        const uniqueLeaves = userMap
          ? Array.from(new Map(Array.from(userMap.values()).map((l) => [l.id, l])).values())
              .sort((a, b) => a.startDate.localeCompare(b.startDate))
          : [];
        return (
          <div key={u.id} className="p-4">
            <div className="flex items-baseline justify-between gap-2">
              {/* rauw: naam-als-link in de lijstkop (tekst + printer-icoon, geen knopvorm) */}
              <button
                type="button"
                onClick={() => openJaaroverzicht(u.id)}
                className="group inline-flex min-h-11 min-w-0 items-center gap-1.5 text-left text-sm font-semibold text-slate-800"
              >
                <span className="truncate">{u.name}</span>
                <Printer size={14} className="shrink-0 text-slate-500 transition-colors group-hover:text-slate-700" />
              </button>
              {uniqueLeaves.length > 0 && (
                <MicroLabel className="shrink-0">
                  {uniqueLeaves.length} {uniqueLeaves.length === 1 ? 'aanvraag' : 'aanvragen'}
                </MicroLabel>
              )}
            </div>
            {uniqueLeaves.length === 0 ? (
              <div className="mt-2 text-sm text-slate-500">Geen afwezigheden deze maand.</div>
            ) : (
              <ul className="mt-2 space-y-1">
                {uniqueLeaves.map((leave) => {
                  const sameMonthAsStart = leave.startDate.startsWith(`${year}-${String(monthIndex + 1).padStart(2, '0')}`);
                  const eersteDag = sameMonthAsStart ? leave.startDate : monthStart;
                  const statusTekst = leave.status === 'pending' ? 'in behandeling'
                    : leave.status === 'cancelled' ? 'geannuleerd'
                      : leave.status === 'rejected' ? 'afgewezen' : null;
                  return (
                    <li key={leave.id}>
                      {/* rauw: aanvraagregel-als-knop in een dichte lijst (kleurstip + tekst, geen knopvorm) */}
                      <button
                        type="button"
                        onClick={() => openCel(eersteDag, leave)}
                        className="ios-pressable -mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-xs"
                      >
                        <span className={cn('shrink-0 w-2.5 h-2.5 rounded-full', cellColor(leave.status, leave.type))} />
                        {/* Volledige periode op regel 1 ("28, →" zei niet tot
                            wanneer), soort en status op regel 2, niets afgekapt. */}
                        <span className="min-w-0 flex-1">
                          <span className="block font-semibold text-slate-700">{formatPeriodeDMJ(leave.startDate, leave.endDate)}</span>
                          <span className="block text-slate-500">
                            {LEAVE_TYPE_LABELS[leave.type] || leave.type}
                            {statusTekst && ` · ${statusTekst}`}
                          </span>
                        </span>
                        {leave.status === 'pending' && magBeslissen && (
                          <Badge tone="amber" className="shrink-0">Beoordelen</Badge>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </Card>
  );
}
