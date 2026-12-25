import { Fragment } from 'react';
import { typedagLabel } from '../../../lib/typedag';
import { Printer } from 'lucide-react';
import { cn } from '../../../lib/ui';
import { microLabelClass } from '../../primitives';
import { SortTh, type useSort } from '../../Table';
import { TableShell, Td, Th } from '../../TabelBasis';
import { formatDayLong, formatPeriodeDMJ, LEAVE_TYPE_LABELS } from '../../../lib/format';
import { AANVRAAG_STATUS, statusLabel } from '../../../../shared/status';
import { cellColor, type KalenderRijen } from './kalenderRijen';

export function KalenderTabel({
  visibleUsers, leaveByUserDay, year, openCel, openJaaroverzicht,
  sort, daysInMonth, dateIso, isWeekend, isToday, gekozenDag, absenceCountPerDay, openDag, weekdayLetter,
}: KalenderRijen & {
  sort: ReturnType<typeof useSort<'naam'>>;
  daysInMonth: number;
  dateIso: (day: number) => string;
  isWeekend: (day: number) => boolean;
  isToday: (day: number) => boolean;
  gekozenDag: string | null;
  absenceCountPerDay: Record<number, number>;
  openDag: (iso: string) => void;
  weekdayLetter: (day: number) => string;
}) {
  return (
    <TableShell className="hidden md:block">
        <table aria-label="Verlofkalender" className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-50/60 border-b border-hairline-subtle">
              <SortTh kolom="naam" sort={sort} className="sticky left-0 z-sticky bg-surface-soft min-w-[180px]">
                Chauffeur
              </SortTh>
              {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => (
                <Fragment key={day}>
                  <Th
                    title={typedagLabel(dateIso(day))?.titel}
                    className={cn(
                      'p-0 text-center border-l border-hairline-subtle',
                      isWeekend(day) && 'bg-slate-100/50',
                      isToday(day) && 'bg-oker-50',
                      gekozenDag === dateIso(day) && 'bg-slate-100/60',
                    )}
                  >
                    {/* Drie vaste rijen (letter · dag · markering) met vaste
                        hoogte, zodat de koppen niet verspringen als een dag
                        geen dagtype of geen afwezigen heeft (Jarno 09-09).
                        Feestdag kleurt het dagnummer goud; in de derde rij
                        wint het aantal afwezigen (dat telt voor de
                        bezetting) van de dagtype-code, die in de tooltip
                        blijft staan. */}
                    {(() => {
                      const typedag = typedagLabel(dateIso(day));
                      const feest = typedag?.kort === 'F';
                      const afwezig = absenceCountPerDay[day] ?? 0;
                      return (
                        // rauw: dagkop-als-knop in een dichte 31-koloms matrix (opent het dagpaneel), geen knopvorm
                        <button
                          type="button"
                          onClick={() => openDag(dateIso(day))}
                          aria-label={`${formatDayLong(dateIso(day))} openen`}
                          aria-pressed={gekozenDag === dateIso(day)}
                          className="ios-pressable flex w-full flex-col items-center gap-0.5 px-1 py-2 transition-colors hover:bg-surface-soft-hover"
                        >
                          <div className={cn(microLabelClass, 'h-3.5 leading-3.5')}>{weekdayLetter(day)}</div>
                          <div className={cn('h-4 text-xs font-semibold tabular-nums leading-4', isToday(day) || feest ? 'text-oker-700' : 'text-slate-700')}>{day}</div>
                          <div className="flex h-4 items-center justify-center">
                            {afwezig > 0 ? (
                              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500/15 px-1 text-2xs font-semibold leading-none text-emerald-700">{afwezig}</span>
                            ) : typedag ? (
                              <span className={cn('text-xs font-bold leading-none', feest ? 'text-oker-700' : 'text-slate-500')}>{typedag.kort}</span>
                            ) : null}
                          </div>
                        </button>
                      );
                    })()}
                  </Th>
                </Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleUsers.map((u) => {
              const userMap = leaveByUserDay.get(u.id);
              return (
                <tr key={u.id} className="border-b border-hairline-subtle hover:bg-surface-soft-hover transition-colors">
                  <Td className="sticky left-0 z-sticky bg-surface-white py-2 text-sm font-semibold text-slate-800 min-w-[180px] truncate">
                    {/* rauw: naam-als-link in een dichte tabelcel (tekst + printer-icoon,
                        geen knopvorm) — een Button zou de rijhoogte van het grid oprekken */}
                    <button
                      type="button"
                      onClick={() => openJaaroverzicht(u.id)}
                      title={`Verlof-jaaroverzicht ${year} openen (print)`}
                      className="group inline-flex max-w-full items-center gap-1.5 text-left transition-colors hover:text-slate-900"
                    >
                      <span className="truncate">{u.name}</span>
                      <Printer size={14} className="shrink-0 text-slate-500 transition-colors group-hover:text-slate-700" />
                    </button>
                  </Td>
                  {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => {
                    const leave = userMap?.get(day);
                    const iso = dateIso(day);
                    const title = leave
                      ? `${LEAVE_TYPE_LABELS[leave.type] || leave.type}, ${statusLabel(AANVRAAG_STATUS, leave.status, true)} (${formatPeriodeDMJ(leave.startDate, leave.endDate)})`
                      : undefined;
                    return (
                      <td
                        key={day}
                        title={title}
                        className={cn(
                          'border-l border-hairline-subtle h-9 p-0',
                          isWeekend(day) && !leave && 'bg-slate-50/40',
                          isToday(day) && !leave && 'bg-oker-50/30',
                          gekozenDag === iso && 'bg-slate-100/60',
                        )}
                      >
                        {/* rauw: dagcel in een dichte 31-koloms matrix (opent dag of beoordeling), geen knopvorm */}
                        <button
                          type="button"
                          onClick={() => openCel(iso, leave)}
                          aria-label={leave
                            ? `${u.name}, ${title}: ${leave.status === 'pending' ? 'beoordelen' : 'dag openen'}`
                            : `${u.name}, ${formatDayLong(iso)}: dag openen`}
                          className="ios-pressable flex h-9 w-full items-center px-1 transition-colors hover:bg-surface-soft-hover"
                        >
                          {leave && (
                            <span className={cn('block h-6 w-full rounded-md', cellColor(leave.status, leave.type))} />
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
    </TableShell>
  );
}
