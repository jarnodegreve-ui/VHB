import { RotateCcw } from 'lucide-react';
import type { PlanningMatrixImportHistory } from '../types';
import { aantal, formatTijdstip } from '../lib/format';
import { Card } from './Card';
import { Badge, Button } from './primitives';

type Props = {
  /** Alleen wat er op de rij staat: het herstelpunt (`snapshotPath`) hoort er bewust niet bij. */
  gegevens: Pick<PlanningMatrixImportHistory,
    'createdAt' | 'importedDays' | 'generatedShifts' | 'unknownCodes' | 'unmatchedDrivers' | 'filename' | 'importedBy' | 'periodStart' | 'periodEnd'>;
  knopUit: boolean;
  /** Zonder deze actie staat er geen knop. */
  onVraagTerugzetten?: () => void;
};

/** Eén import in Beheer planning › Recente matriximports. *Zet terug* vervangt de planning van de dagen
 *  van die import. Deze rij vraagt dat alleen: het scherm bepaalt wie de knop ziet, laat het bevestigen en verstuurt het verzoek. */
export function ImportGeschiedenisRij({ gegevens, knopUit, onVraagTerugzetten }: Props) {
  const hasIssues = gegevens.unknownCodes.length > 0 || gegevens.unmatchedDrivers.length > 0;
  return (
    <Card tone="muted" padding="sm">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-slate-800 tabular-nums">
              {formatTijdstip(gegevens.createdAt)}
            </p>
            <Badge tone={hasIssues ? 'amber' : 'emerald'} dot stil={!hasIssues}>
              {hasIssues ? 'Controle nodig' : 'Volledig herkend'}
            </Badge>
          </div>
          {(gegevens.filename || gegevens.importedBy || (gegevens.periodStart && gegevens.periodEnd)) && (
            <p className="mt-1.5 max-w-sm truncate text-xs text-slate-500">
              {[
                gegevens.filename,
                gegevens.importedBy,
                gegevens.periodStart && gegevens.periodEnd ? `${gegevens.periodStart} t/m ${gegevens.periodEnd}` : null,
              ].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="slate" className="tabular-nums">{aantal(gegevens.importedDays, 'dag', 'dagen')}</Badge>
          <Badge tone="slate" className="tabular-nums">{aantal(gegevens.generatedShifts, 'dienst', 'diensten')}</Badge>
          <Badge tone={gegevens.unknownCodes.length > 0 ? 'red' : 'emerald'} stil={gegevens.unknownCodes.length === 0} className="tabular-nums">
            {gegevens.unknownCodes.length} onbekend
          </Badge>
          <Badge tone={gegevens.unmatchedDrivers.length > 0 ? 'amber' : 'emerald'} stil={gegevens.unmatchedDrivers.length === 0} className="tabular-nums">
            {gegevens.unmatchedDrivers.length} chauffeur
          </Badge>
          {onVraagTerugzetten && (
            <Button variant="secondary" size="sm" icon={<RotateCcw size={14} />} disabled={knopUit} onClick={onVraagTerugzetten}>
              Zet terug
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}
