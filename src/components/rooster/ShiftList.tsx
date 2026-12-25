import { AlertTriangle, ArrowLeftRight, Clock, FileText } from 'lucide-react';
import { RuilIcoon } from '../RuilIcoon';
import { tijdvak } from '../../lib/format';
import { ruilBadgeLabel } from '../../lib/ruilBadge';
import { Badge, Button, Chip, MicroLabel } from '../primitives';
import { Card } from '../Card';
import { cn } from '../../lib/ui';
import { formatDagMaand, formatWeekdag } from '../../lib/format';
import { openRitblad } from '../../lib/ritblad';
import { navigeer } from '../../app/router';
import { TableShell, Td, Th } from '../TabelBasis';
import { type GroupedShift, formatShiftDate, openSwapLabel, openSwapTone } from './roosterDienst';
import { ConflictUitweg } from './ConflictUitweg';

// --- Subcomponent: gedeelde lijst voor toekomst en verleden ---

export function ShiftList({ shifts, today, noteFor, onRequestSwap, compact = false, planningTel }: { shifts: GroupedShift[]; today: string; noteFor?: (date: string) => string | undefined; onRequestSwap?: (shiftId: string) => void; /** Altijd de kaartvorm (halve kolom naast de maandkalender op xl). */ compact?: boolean; /** tel:-link naar de planning (verlof-conflict-uitweg). */ planningTel?: string }) {
  const ruilUitweg = (g: GroupedShift) => () => (onRequestSwap ? onRequestSwap(g.segments[0].id) : navigeer('ruil-verzoeken'));
  return (
    <>
      {/* Desktop tabel */}
      <TableShell className={compact ? 'hidden' : 'hidden md:block'}>
        <table aria-label="Rooster" className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-50/50">
              <Th className="px-6 py-4">Datum</Th>
              <Th className="px-6 py-4">Dienst</Th>
              <Th className="px-6 py-4">Uren</Th>
              {onRequestSwap && <Th className="px-6 py-4 text-right">Actie</Th>}
            </tr>
          </thead>
          <tbody>
            {shifts.map((g) => {
              const isToday = g.date === today;

              return (
                <tr
                  key={g.key}
                  className={cn(
                    'hover:bg-surface-soft-hover transition-colors group border-t border-hairline-subtle',
                    isToday && 'bg-oker-50/30',
                    g.hasConflict && 'bg-red-50/40 hover:bg-red-50/60',
                  )}
                >
                  <Td className="px-6 py-4">
                    <div className="space-y-1">
                      <p className={cn('font-semibold tabular-nums', isToday ? 'text-oker-700' : 'text-slate-800')}>
                        {formatShiftDate(g.date)}
                      </p>
                      <div className="flex items-center gap-2 flex-wrap">
                        {isToday && <Badge tone="oker">Vandaag</Badge>}
                        {g.hasConflict && (
                          <span title="Je staat ingepland terwijl je verlof goedgekeurd is. Neem contact op met de planner.">
                            <Badge tone="red" icon={<AlertTriangle size={12} />}>Verlof-conflict</Badge>
                          </span>
                        )}
                        {g.openSwap && (
                          <Badge tone={openSwapTone(g.openSwap)} stil icon={<RuilIcoon size={12} overname={g.openSwap.swapType === 'overname'} />}>{openSwapLabel(g.openSwap)}</Badge>
                        )}
                        {g.geruild && (
                          <Badge tone="amber" stil icon={<RuilIcoon size={12} overname={g.geruild.soort === 'overname'} />}>{ruilBadgeLabel(g.geruild)}</Badge>
                        )}
                      </div>
                      {g.hasConflict && (
                        <>
                          <p className="text-xs font-medium text-red-700">Je hebt hier verlof, bel de planner.</p>
                          <ConflictUitweg planningTel={planningTel} onRuil={ruilUitweg(g)} />
                        </>
                      )}
                    </div>
                  </Td>
                  <Td className="px-6 py-4">
                    <div className="inline-flex items-center gap-2">
                      <span className="text-lg font-mono font-semibold text-slate-900 tabular-nums">{g.line}</span>
                      {g.segments.length > 1 && (
                        <span className="text-xs font-medium text-slate-500 tabular-nums">
                          ({g.segments.length} blokken)
                        </span>
                      )}
                    </div>
                  </Td>
                  <Td className="px-6 py-4">
                    <div className="space-y-1">
                      {g.zonderUren && <p className="text-sm font-medium text-slate-700">{g.zonderUren}</p>}
                      {g.segments.map((s) => (
                        <div key={s.id} className="flex items-center gap-3 font-medium text-slate-700">
                          <Clock size={14} className="text-slate-500 shrink-0" />
                          <span className="font-mono tabular-nums">
                            {tijdvak(s.startTime, s.endTime)}
                          </span>
                          {s.loopnr && <Chip>loop {s.loopnr}</Chip>}
                        </div>
                      ))}
                    </div>
                  </Td>
                  {onRequestSwap && (
                    <Td className="px-6 py-4 text-right">
                      {/* Loopt er al een aanvraag, dan geen tweede knop — de
                          server weigert die toch (één open ruil per dienst). */}
                      {g.segments.length > 0 && !g.openSwap && (
                        <Button variant="ghost" size="sm" icon={<ArrowLeftRight size={14} />} onClick={() => onRequestSwap(g.segments[0].id)}>
                          Ruilen
                        </Button>
                      )}
                    </Td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableShell>

      {/* Mobile cards — compacter (en de lijstvorm naast de kalender op xl) */}
      <div className={cn('space-y-3', !compact && 'md:hidden')}>
        {shifts.map((g) => {
          const isToday = g.date === today;

          return (
            <Card
              key={g.key}
              padding="sm"
              className={cn(
                isToday && 'ring-2 ring-oker-300',
                g.hasConflict && 'ring-2 ring-red-300 bg-red-50/30',
              )}
            >
              {/* Datum + dienst-pill */}
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <MicroLabel className={cn(isToday && 'text-oker-700')}>
                    {isToday ? 'Vandaag' : formatWeekdag(g.date)}
                  </MicroLabel>
                  <p className="text-md font-semibold text-slate-900 mt-0.5">
                    {formatDagMaand(g.date)}
                  </p>
                  {g.hasConflict && (
                    <div className="mt-1">
                      <Badge tone="red" icon={<AlertTriangle size={12} />}>
                        Verlof-conflict
                      </Badge>
                      <p className="text-xs font-medium text-red-700 mt-1">Je hebt hier verlof, bel de planner.</p>
                      <ConflictUitweg planningTel={planningTel} onRuil={ruilUitweg(g)} />
                    </div>
                  )}
                  {g.openSwap && (
                    <div className="mt-1">
                      <Badge tone={openSwapTone(g.openSwap)} stil icon={<RuilIcoon size={12} overname={g.openSwap.swapType === 'overname'} />}>{openSwapLabel(g.openSwap)}</Badge>
                    </div>
                  )}
                  {g.geruild && (
                    <div className="mt-1">
                      <Badge tone="amber" stil icon={<RuilIcoon size={12} overname={g.geruild.soort === 'overname'} />}>{ruilBadgeLabel(g.geruild)}</Badge>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-base font-mono font-semibold text-slate-900 tabular-nums">{g.line}</span>
                </div>
              </div>

              {/* Segmenten */}
              <div className="space-y-1.5 pl-1">
                {g.zonderUren && <p className="text-sm font-medium text-slate-700">{g.zonderUren}</p>}
                {g.segments.map((s) => (
                  <div key={s.id} className="flex items-center gap-2 text-sm">
                    <Clock size={12} className="text-slate-400 shrink-0" />
                    <span className="font-mono font-medium text-slate-700 tabular-nums">
                      {tijdvak(s.startTime, s.endTime)}
                    </span>
                    {s.loopnr && <Chip>loop {s.loopnr}</Chip>}
                  </div>
                ))}
              </div>

              {noteFor?.(g.date) && (
                <p className="mt-2.5 rounded-xl bg-surface-muted px-3 py-2 text-xs font-medium leading-snug text-slate-700">
                  {noteFor(g.date)}
                </p>
              )}

              {g.segments.length > 0 && <div className="mt-3 flex flex-wrap items-center gap-2">
                {onRequestSwap && !g.hasConflict && !g.openSwap && (
                  <Button variant="secondary" size="sm" onClick={() => onRequestSwap(g.segments[0].id)} icon={<ArrowLeftRight size={14} />}>
                    Deze dienst ruilen
                  </Button>
                )}
                {/* Sinds 13-10 hoort de bundel bij een dag (de dienstregelingversie
                    die dan geldt), dus ook een dienst van volgende week heeft zijn blad.
                    Het dienstnummer gaat mee (11-11): de viewer opent op het blad
                    van deze dienst; zonder bruikbaar nummer de hele bundel. */}
                <Button variant="secondary" size="sm" onClick={() => void openRitblad(g.date, [g.line])} icon={<FileText size={14} />}>
                  {isToday ? 'Ritblad van vandaag' : 'Ritblad'}
                </Button>
              </div>}
            </Card>
          );
        })}
      </div>
    </>
  );
}
