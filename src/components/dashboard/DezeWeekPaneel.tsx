import { AlertTriangle, CalendarDays } from 'lucide-react';
import { useAppDataContext } from '../../app/AppDataContext';
import { addDays, isoDate } from '../../lib/availability';
import { WEEKDAY_SHORT_SUN } from '../../lib/format';
import { cn } from '../../lib/ui';
import type { View } from '../../types';
import { OpsPanel } from '../ops';
import { Button } from '../primitives';
import { SkeletonRow } from '../Skeleton';
import { EmptyState } from '../ui';

/**
 * Het paneel "Deze week" van het dashboard van de staf: de dekking van de
 * zeven dagen vanaf vandaag. Stond tot ronde 29E in
 * src/views/PlannerDashboardWidgets.tsx.
 */
export function DezeWeekPaneel({ now, today, formatDay, onNavigate }: {
  now: Date;
  today: string;
  formatDay: (iso: string) => string;
  onNavigate: (view: View) => void;
}) {
  const { coverageDays, dekkingTot } = useAppDataContext();
  // "Deze week": dekkingsstatus per dag (vandaag t/m +6) uit coverageDays —
  // de derde kolom op brede schermen. null = nog niet geladen; een lege lijst
  // of overal expected 0 = er zijn geen verwachte diensten ingesteld.
  // Na de grens van de planning (24-11) is er geen dekking: die dagen zijn
  // niet "gedekt" maar een neutrale cel. dekkingTot komt uit hetzelfde
  // antwoord als coverageDays (de grens waarop de server afkapte), dus dagen
  // en grens horen altijd bij elkaar; null = niet afgekapt, zoals vroeger.
  const weekEinde = isoDate(addDays(now, 6));
  const naGrens = (d: string) => !!dekkingTot && d > dekkingTot;
  const weekDagen = (coverageDays ?? []).filter((d) => d.date >= today && d.date <= weekEinde && !naGrens(d.date)).sort((a, b) => a.date.localeCompare(b.date));
  const zonderPlanning = coverageDays === null ? [] : [0, 1, 2, 3, 4, 5, 6].map((i) => isoDate(addDays(now, i))).filter(naGrens);
  const weekZonderPlanning = zonderPlanning.length === 7;
  // "Nog geen verwachte diensten" alleen voor een week zonder dag na de grens:
  // een lege zondag vóór de grens zegt niets over de dagen erna.
  const nietsVerwacht = weekDagen.length === 0 || weekDagen.every((d) => d.expected === 0);
  const geenVerwachtingen = coverageDays !== null && zonderPlanning.length === 0 && nietsVerwacht;
  const weekOpen = weekDagen.reduce((n, d) => n + d.missing.length, 0);

  return (
    <OpsPanel
      className="hidden lg:block"
      icon={<CalendarDays size={16} />}
      title="Deze week"
      aside={coverageDays === null ? 'laden…' : weekZonderPlanning ? 'geen planning' : weekOpen > 0 ? `${weekOpen} open` : nietsVerwacht ? undefined : zonderPlanning.length > 0 ? `alles gedekt t/m ${formatDay(dekkingTot!)}` : 'alles gedekt'}
      onSeeAll={() => onNavigate('dekking')}
      seeAllLabel="Openstaande diensten"
    >
      {coverageDays === null ? (
        <div className="space-y-1.5" role="status" aria-busy="true" aria-label="Dekking wordt geladen">
          <SkeletonRow /><SkeletonRow /><SkeletonRow />
        </div>
      ) : geenVerwachtingen ? (
        <EmptyState
          icon={<AlertTriangle size={24} />}
          title="Nog geen verwachte diensten"
          message="Stel per dag-type in welke diensten er verwacht worden; dan zie je hier per dag wat er nog open staat."
          action={(
            <Button variant="secondary" size="sm" onClick={() => onNavigate('dekking')}>
              Verwachte diensten instellen
            </Button>
          )}
        />
      ) : (
        <ul className="grid grid-cols-7 gap-1.5" aria-label="Dekking per dag">
          {weekDagen.map((d) => {
            const ok = d.missing.length === 0;
            const dag = new Date(`${d.date}T00:00:00`);
            return (
              <li
                key={d.date}
                title={ok ? `${formatDay(d.date)} · gedekt` : `${formatDay(d.date)} · open: ${d.missing.join(', ')}`}
                className={cn('flex flex-col items-center gap-1 rounded-xl px-1 py-2 ring-1 ring-hairline', ok ? 'bg-surface-row' : 'bg-red-500/8')}
              >
                <span className="text-micro">{WEEKDAY_SHORT_SUN[dag.getDay()]}</span>
                <span className="font-mono text-sm font-semibold tabular-nums text-slate-800">{dag.getDate()}</span>
                {ok ? (
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-label="gedekt" />
                ) : (
                  <span className="rounded-full bg-red-500/12 px-1.5 text-2xs font-bold tabular-nums text-red-700">{d.missing.length}</span>
                )}
              </li>
            );
          })}
          {/* Na de grens: geen planning, dus geen stip en geen telling (neutraal). */}
          {zonderPlanning.map((datum) => {
            const dag = new Date(`${datum}T00:00:00`);
            return (
              <li key={datum} title={`${formatDay(datum)} · geen planning`} className="flex flex-col items-center gap-1 rounded-xl px-1 py-2 ring-1 ring-hairline">
                <span className="text-micro">{WEEKDAY_SHORT_SUN[dag.getDay()]}</span>
                <span className="font-mono text-sm font-semibold tabular-nums text-slate-500">{dag.getDate()}</span>
                <span className="text-xs leading-none text-slate-500"><span aria-hidden="true">—</span><span className="sr-only">geen planning</span></span>
              </li>
            );
          })}
        </ul>
      )}
    </OpsPanel>
  );
}
