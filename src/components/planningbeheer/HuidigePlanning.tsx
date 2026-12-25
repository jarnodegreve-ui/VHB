import type { Shift, User } from '../../types';
import { isoDate } from '../../lib/availability';
import { telDiensten } from '../../lib/dienstTelling';
import { aantal, formatDayLong } from '../../lib/format';
import { Card, CardHeader } from '../Card';
import { Badge, MicroLabel } from '../primitives';
import { EmptyState } from '../ui';

/** Onderaan Beheer planning: elke dienst vanaf vandaag, per dag, van alle chauffeurs samen. */
export function HuidigePlanning({ shifts, users }: { shifts: Shift[]; users: User[] }) {
  return (
    <Card padding="lg">
      <CardHeader
        title="Huidige planning"
        description="De actieve planning zoals ze nu in het portaal staat, vanaf vandaag."
      />
      <div className="mt-5">
      {(() => {
        // All-chauffeurs-overzicht (ScheduleView is strikt per-chauffeur en
        // toonde met een synthetische admin altijd leeg). Toont de actieve
        // planning vanaf vandaag, gegroepeerd per dag.
        const today = isoDate(new Date());
        const nameById = new Map(users.map((u) => [String(u.id), u.name]));
        const upcoming = shifts
          .filter((s) => s.date && s.date >= today)
          .sort((a, b) => a.date.localeCompare(b.date) || String(a.startTime || '').localeCompare(String(b.startTime || '')));
        if (upcoming.length === 0) {
          return <EmptyState title="Geen actieve planning" message={shifts.length === 0 ? 'Er is nog geen planning geïmporteerd.' : 'Geen diensten vanaf vandaag, importeer of synchroniseer een planning.'} />;
        }
        const byDate = new Map<string, Shift[]>();
        for (const s of upcoming) {
          const list = byDate.get(s.date) ?? [];
          list.push(s);
          byDate.set(s.date, list);
        }
        const driverCount = new Set(upcoming.map((s) => String(s.driverId))).size;
        return (
          <>
            <div className="flex flex-wrap gap-2 mb-4">
              <Badge tone="oker" stil className="tabular-nums">{aantal(telDiensten(upcoming), 'dienst', 'diensten')} vanaf vandaag</Badge>
              <Badge tone="slate" stil className="tabular-nums">{aantal(byDate.size, 'dag', 'dagen')}</Badge>
              <Badge tone="slate" stil className="tabular-nums">{aantal(driverCount, 'chauffeur', 'chauffeurs')}</Badge>
            </div>
            <div className="space-y-4 max-h-[28rem] overflow-y-auto pr-1">
              {[...byDate.entries()].map(([date, daysShifts]) => (
                <div key={date}>
                  <MicroLabel className="mb-1.5">
                    {formatDayLong(date)}
                    <span className="ml-2 text-slate-500">· {daysShifts.length}</span>
                  </MicroLabel>
                  <div className="rounded-2xl border border-hairline divide-y divide-hairline-subtle">
                    {daysShifts.map((s) => (
                      <div key={s.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                        <span className="font-semibold text-slate-800 min-w-0 flex-1 truncate">{nameById.get(String(s.driverId)) || `Chauffeur ${s.driverId}`}</span>
                        <span className="text-slate-500 tabular-nums">{s.line || '--'}</span>
                        <span className="text-slate-500 text-xs tabular-nums whitespace-nowrap">{s.startTime}–{s.endTime}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </>
        );
      })()}
      </div>
    </Card>
  );
}
