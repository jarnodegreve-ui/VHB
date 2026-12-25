import { Fragment } from 'react';
import { AlertTriangle, Clock, Users } from 'lucide-react';
import { EmptyState } from '../ui';
import { Badge, Button, MicroLabel } from '../primitives';
import { Card, CardHeader } from '../Card';
import { OpsStat } from '../ops';
import type { ResolvedPlanningAssignment } from '../../lib/planning';
import { dagLang, type MatrixActies, type MatrixRij } from './matrixControle';
import { tekenToewijzingen } from './Toewijzingen';

/** Tekent de kaart van de gekozen dag: de cijfers, wat er nog na te kijken is, en de codes per chauffeur. */
export function tekenGekozenDag({
  selectedRow, assignments, serviceAssignments, unknownAssignments, unmatchedDriversForSelectedDay, highlightedCode, filteredAssignments,
  savePlanningCodes, openNieuweCode, canOpenUserManagement, onOpenPlanningCodes, onOpenServiceOverview, onOpenUserManagement,
}: MatrixActies & {
  selectedRow: MatrixRij | null;
  assignments: ResolvedPlanningAssignment[];
  serviceAssignments: number;
  unknownAssignments: number;
  unmatchedDriversForSelectedDay: string[];
  highlightedCode: string | null;
  filteredAssignments: ResolvedPlanningAssignment[];
}) {
  return (
    <Card as="section">
      {selectedRow ? (
        <>
          <CardHeader
            className="mb-5"
            title={dagLang(selectedRow.source_date)}
            description={<span>Dagtype {selectedRow.day_type || '—'} · {assignments.length} ingevulde chauffeurcodes.</span>}
          />

          <div className="kpi-raster grid grid-cols-2 gap-3 md:grid-cols-3">
            <OpsStat
              icon={<Users size={16} />}
              tone="slate"
              label="Chauffeurs"
              value={assignments.length}
              sub="met een ingevulde code"
            />
            <OpsStat
              icon={<Clock size={16} />}
              tone="emerald"
              label="Herkende diensten"
              value={serviceAssignments}
              sub="gematcht met Dienstoverzicht"
            />
            <OpsStat
              icon={<AlertTriangle size={16} />}
              tone={unknownAssignments > 0 ? 'amber' : 'slate'}
              label="Onbekende codes"
              value={unknownAssignments}
              sub={unknownAssignments === 0 ? 'alles herkend' : 'nog te mappen'}
            />
          </div>

          {(unknownAssignments > 0 || unmatchedDriversForSelectedDay.length > 0 || highlightedCode) ? (
            <div className="mt-5 grid gap-4 lg:grid-cols-2">
              <Card tone="muted" padding="sm">
                <div className="flex items-center justify-between gap-3">
                  <MicroLabel>Niet-gematchte chauffeurs</MicroLabel>
                  <Badge tone={unmatchedDriversForSelectedDay.length > 0 ? 'amber' : 'slate'} className="tabular-nums">{unmatchedDriversForSelectedDay.length}</Badge>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {unmatchedDriversForSelectedDay.length > 0 ? unmatchedDriversForSelectedDay.map((driver) => (
                    <Fragment key={driver}><Badge tone="amber">{driver}</Badge></Fragment>
                  )) : (
                    <span className="text-sm text-slate-500">Geen niet-gematchte chauffeurs voor deze dag.</span>
                  )}
                </div>
                {unmatchedDriversForSelectedDay.length > 0 ? (
                  <div className="mt-4">
                    {canOpenUserManagement ? (
                      <Button size="sm" variant="secondary" onClick={onOpenUserManagement}>
                        Open gebruikers
                      </Button>
                    ) : (
                      <Badge tone="slate">Gebruikers: alleen admin</Badge>
                    )}
                  </div>
                ) : null}
              </Card>
              <Card tone="muted" padding="sm">
                <div className="flex items-center justify-between gap-3">
                  <MicroLabel>{unknownAssignments > 0 ? 'Onbekende codes' : 'Codefilter'}</MicroLabel>
                  {unknownAssignments > 0 ? <Badge tone="red" className="tabular-nums">{unknownAssignments}</Badge> : null}
                </div>
                <p className="mt-3 text-sm text-slate-600">
                  {unknownAssignments > 0
                    ? `${unknownAssignments} toewijzing${unknownAssignments === 1 ? '' : 'en'} op deze dag ${unknownAssignments === 1 ? 'vraagt' : 'vragen'} nog interpretatie via Planningscodes of Dienstoverzicht.`
                    : highlightedCode
                      ? `Je bekijkt nu enkel toewijzingen met code ${highlightedCode}.`
                      : 'Geen actieve codefilter.'}
                </p>
                {unknownAssignments > 0 ? (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onClick={onOpenPlanningCodes}>
                      Open planningscodes
                    </Button>
                    <Button size="sm" variant="ghost" onClick={onOpenServiceOverview}>
                      Open dienstoverzicht
                    </Button>
                  </div>
                ) : null}
              </Card>
            </div>
          ) : null}

          {tekenToewijzingen({ selectedRow, filteredAssignments, savePlanningCodes, openNieuweCode })}
        </>
      ) : (
        <EmptyState
          kaal
          title="Geen dag geselecteerd"
          message="Kies links een geüploade dag om de actuele matrixplanning te bekijken."
        />
      )}
    </Card>
  );
}
