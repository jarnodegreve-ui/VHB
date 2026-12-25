import type { Dispatch, SetStateAction } from 'react';
import { cn } from '../../lib/ui';
import { EmptyState } from '../ui';
import { Badge, Button } from '../primitives';
import { aantal } from '../../lib/format';
import { Card, CardHeader } from '../Card';
import { InfoTip } from '../InfoTip';
import { dagKort, type MatrixControle, type MatrixRij } from './matrixControle';

/** Tekent de kaart Geüploade dagen: kies een dag, zestig per keer. Met "Alleen probleemdagen" staan enkel de dagen met een controlepunt erin. */
export function tekenGeuploadeDagen({ derived, deferredRows, visibleRows, visibleDayRows, showOnlyIssues, selectedDate, setSelectedDate, setVisibleDayCount }: {
  derived: MatrixControle;
  deferredRows: MatrixRij[];
  visibleRows: MatrixRij[];
  visibleDayRows: MatrixRij[];
  showOnlyIssues: boolean;
  selectedDate: string | null;
  setSelectedDate: Dispatch<SetStateAction<string | null>>;
  setVisibleDayCount: Dispatch<SetStateAction<number>>;
}) {
  return (
    <Card as="section">
      <CardHeader
        className="mb-5"
        title="Geüploade dagen"
        description={<>{visibleRows.length} getoond, {derived.rowsWithIssues.length} met controlepunten.</>}
        aside={(
          <InfoTip label="Uitleg bij de dagen" align="right">
            {derived.rowsWithAssignments.length} van de {deferredRows.length} dagen hebben effectieve toewijzingen. Kies een dag om de codes per chauffeur te bekijken; dagen met onbekende codes of niet-gematchte chauffeurs zijn gemarkeerd.
          </InfoTip>
        )}
      />
      <div className="max-h-[70vh] overflow-y-auto pr-2">
        {visibleDayRows.length > 0 ? (
          // Echte lijst; de gekozen dag draagt aria-current (tranche 3B).
          <ul className="space-y-3" aria-label="Geüploade dagen">
            {visibleDayRows.map((row) => {
              const summary = derived.daySummaryByDate.get(row.source_date);
              const assignmentCount = summary?.assignmentCount || 0;
              const generatedServices = summary?.generatedServices || 0;
              const rowUnknownCodes = summary?.unknownCodeCount || 0;
              const rowUnmatchedDrivers = summary?.unmatchedDriverCount || 0;
              const isActive = row.source_date === selectedDate;
              return (
                <li key={row.id}>
                  {/* rauw: dagkaart-als-knop met eigen layout (datum, tellingen, badges) */}
                  <button
                    type="button"
                    onClick={() => setSelectedDate(row.source_date)}
                    aria-current={isActive ? 'true' : undefined}
                    className={cn(
                      'ios-pressable w-full rounded-2xl border px-4 py-3 text-left',
                      isActive ? 'border-hairline-strong bg-surface-muted' : 'border-hairline-subtle bg-surface-field hover:bg-surface-soft-hover'
                    )}
                  >
                    <span className="block text-sm font-semibold text-slate-800">{dagKort(row.source_date)}</span>
                    <span className="mt-1.5 flex items-center justify-between text-xs font-medium text-slate-500">
                      <span>Dagtype {row.day_type || '—'}</span>
                      <span>{aantal(assignmentCount, 'code', 'codes')}</span>
                    </span>
                    <span className="mt-0.5 flex items-center justify-between text-xs font-medium text-slate-500">
                      <span>{aantal(generatedServices, 'dienst', 'diensten')}</span>
                      {rowUnknownCodes > 0 || rowUnmatchedDrivers > 0 || (generatedServices === 0 && assignmentCount > 0)
                        ? <span className="font-semibold text-amber-700">controle nodig</span>
                        : null}
                    </span>
                    {(rowUnknownCodes > 0 || rowUnmatchedDrivers > 0) ? (
                      <span className="mt-2 flex flex-wrap gap-1.5">
                        {rowUnknownCodes > 0 ? (
                          <Badge tone="red">{rowUnknownCodes} onbekend</Badge>
                        ) : null}
                        {rowUnmatchedDrivers > 0 ? (
                          <Badge tone="amber">{rowUnmatchedDrivers} chauffeur</Badge>
                        ) : null}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState
            kaal
            title={showOnlyIssues ? 'Geen probleemdagen gevonden' : 'Geen dagen'}
            message={showOnlyIssues ? 'Alle geüploade dagen zijn volledig herkend.' : undefined}
          />
        )}
        {visibleRows.length > visibleDayRows.length ? (
          <Button
            size="sm"
            variant="secondary"
            full
            className="mt-3"
            onClick={() => setVisibleDayCount((current) => current + 60)}
          >
            Toon meer dagen ({visibleRows.length - visibleDayRows.length} resterend)
          </Button>
        ) : null}
      </div>
    </Card>
  );
}
