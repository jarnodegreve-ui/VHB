import { formatPeriodeDMJ } from '../../lib/format';
import { cn } from '../../lib/ui';
import { ImportCodeWijzigingen } from '../ImportCodeWijzigingen';
import { ImportPlanChauffeurs } from '../ImportPlanChauffeurs';
import { Modal } from '../Modal';
import { Button } from '../primitives';
import { ModalHeader } from '../ui';
import { ImportCodesEnChauffeurs } from './ImportCodesEnChauffeurs';
import { ImportOordeel } from './ImportOordeel';
import { ImportPeriode } from './ImportPeriode';
import { ImportWaarschuwingen } from './ImportWaarschuwingen';
import type { ImportVoorbeeld } from './matrixVoorbeeld';

/**
 * Het venster na het kiezen van een Excel-matrix in Beheer planning: wat dit
 * bestand zou veranderen, de periode, en pas dan de knop die vervangt.
 *
 * Alleen de weergave. Het bestand, de periode, het berekende voorbeeld en de
 * geregistreerde ziekte staan in `useMatrixImport`, dat het scherm aanroept,
 * zodat ze het sluiten van dit venster overleven: Escape sluit alleen,
 * Annuleren laat het bestand los.
 */
export function ImportVoorbeeldVenster(voorbeeld: ImportVoorbeeld) {
  const {
    matrixPreview, matrixPreviewOpen, setMatrixPreviewOpen, voorbeeldInhoud, matrixPreviewHasIssues, periodeVan, periodeTot, periodeIngevuld, periodeGekozen,
    isPreviewVerversen, isMatrixImporting, importPlan, planLijst, annuleerImport, confirmMatrixImport,
  } = voorbeeld;
  return (
    // Gedeelde Modal: ESC, backdrop-tap, safe-area en dvh (verbeterronde 29/07 #3).
    // dismissOnBackdrop uit: een half gecontroleerde import-preview mag niet
    // per ongeluk wegklikken.
    <Modal open={Boolean(matrixPreviewOpen && matrixPreview)} onClose={() => setMatrixPreviewOpen(false)} maxWidth="2xl" dismissOnBackdrop={false} className="flex max-h-overlay flex-col !overflow-hidden !p-0">
      {matrixPreview && (
      <>
            <ModalHeader
              title="Controleer voor je deze periode vervangt"
              description="Deze stap schrijft nog niets weg. Alleen de periode die je kiest wordt vervangen, planning daarbuiten blijft staan."
            />

            <div ref={voorbeeldInhoud} className="p-6 md:p-7 space-y-6 overflow-y-auto flex-1">
              <ImportOordeel {...voorbeeld} matrixPreview={matrixPreview} />
              <ImportWaarschuwingen {...voorbeeld} matrixPreview={matrixPreview} />
              <ImportPeriode {...voorbeeld} matrixPreview={matrixPreview} />

              {/* Wat de import voor wie verandert (ronde 6, punt 18): hetzelfde
                  soort plan als de droge run van de heropbouw, berekend met
                  de opbouw en de ruil-replay van de import zelf. Bij een
                  blokkade schrijft de import niets, dan staat hier niets.
                  Geen plan (niet te berekenen, onverwachte vorm, of van een
                  andere periode dan de velden hierboven) is één neutrale
                  regel, nooit "geen wijzigingen": de import blijft mogelijk.
                  De codediensten staan apart, omdat hun verdeling uit de
                  matrix komt en ook zonder de tijdregels bekend kan zijn. */}
              {!matrixPreviewHasIssues && (
                <ImportPlanChauffeurs isPreviewVerversen={isPreviewVerversen} periodeIngevuld={periodeIngevuld} importPlan={importPlan} planLijst={planLijst} />
              )}

              {!matrixPreviewHasIssues && !isPreviewVerversen && periodeGekozen && (
                <ImportCodeWijzigingen wijzigingen={matrixPreview.codeWijzigingen} />
              )}

              <ImportCodesEnChauffeurs matrixPreview={matrixPreview} />
            </div>

            <div className="p-5 md:p-6 bg-slate-50 shrink-0">
              {/* Dezelfde twee datums als in het verzoek dat vertrekt. */}
              {periodeGekozen && !matrixPreviewHasIssues && (
                <p className="mb-3 text-center text-sm font-medium text-slate-600 tabular-nums">Vervangt alleen {formatPeriodeDMJ(periodeVan, periodeTot)}.</p>
              )}
              <div className="flex gap-3">
                <Button
                  variant="ghost"
                  size="lg"
                  className="flex-1"
                  onClick={annuleerImport}
                >
                  Annuleren
                </Button>
                <Button
                  variant="success"
                  size="lg"
                  className={cn('flex-1', matrixPreviewHasIssues && 'bg-slate-400 hover:bg-slate-400 shadow-none')}
                  onClick={confirmMatrixImport}
                  disabled={isMatrixImporting || isPreviewVerversen || matrixPreviewHasIssues || !periodeGekozen}
                  title={matrixPreviewHasIssues ? 'Los eerst de gemelde conflicten of fouten op.' : undefined}
                >
                  {isMatrixImporting ? 'Importeren…' : matrixPreviewHasIssues ? 'Eerst fouten oplossen' : !periodeIngevuld ? 'Kies eerst de periode' : 'Vervang deze periode'}
                </Button>
              </div>
            </div>
      </>
      )}
    </Modal>
  );
}
