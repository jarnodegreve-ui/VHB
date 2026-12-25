import { cn } from '../../lib/ui';
import { Card } from '../Card';
import { ImportDienstconflicten } from '../ImportDienstconflicten';
import type { OpenImportVoorbeeld } from './matrixVoorbeeld';

/** Bovenaan het venster: mag deze import, moet er eerst iets nagekeken worden, of houdt iets hem tegen? */
export function ImportOordeel({ matrixPreview, matrixPreviewHasIssues, dubbelIngepland }: OpenImportVoorbeeld) {
  const nakijken = !!(matrixPreview?.controleMelding || matrixPreview?.servicesWithoutSegments.length
    || matrixPreview?.gedeeldeCodediensten.length
    || matrixPreview?.ruilenNietToepasbaar.length || matrixPreview?.verlofBijCodediensten.length || matrixPreview?.ziekteDiensten.length);
  return (
    <Card tone={matrixPreviewHasIssues ? 'danger' : nakijken ? 'warning' : 'success'} padding="sm" className="flex items-start gap-3">
      <span className={cn('mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full', matrixPreviewHasIssues ? 'bg-red-500' : nakijken ? 'bg-amber-500' : 'bg-emerald-500')} />
      <div className="min-w-0 flex-1">
        <p className={cn('text-sm font-semibold', matrixPreviewHasIssues ? 'text-red-700' : nakijken ? 'text-amber-800' : 'text-emerald-700')}>
          {matrixPreviewHasIssues ? 'Import geblokkeerd' : nakijken ? 'Controle nodig vóór import' : 'Klaar voor import'}
        </p>
        <p className={cn('mt-0.5 text-sm', matrixPreviewHasIssues ? 'text-red-800' : nakijken ? 'text-amber-900' : 'text-emerald-800')}>
          {matrixPreview.dienstConflicten.some(c => c.dubbeleSchoolritten?.length)
            ? 'Na de ruil zou dezelfde schoolrit twee keer bij één chauffeur terechtkomen. Controleer de betrokken Excel-cellen.'
            : dubbelIngepland
            ? 'Een chauffeur mag per dag maar één dienstnummer hebben. Bij een gesplitste dienst moet elk tijdvak verschillend zijn.'
            : matrixPreviewHasIssues
            ? 'Los eerst de onbekende codes, niet-gematchte chauffeurs of verlofconflicten op (planningscodes toevoegen, naam corrigeren, Excel aanpassen of verlof annuleren).'
            : nakijken ? 'Bekijk de waarschuwingen en controleer de toewijzingen voordat je de periode vervangt.'
            : 'Geen onbekende codes, niet-gematchte chauffeurs of verlofconflicten.'}
        </p>
        {dubbelIngepland && (
          <ImportDienstconflicten
            key={matrixPreview.planPeriode.van + matrixPreview.planPeriode.tot}
            conflicten={matrixPreview.dienstConflicten}
          />
        )}
        {matrixPreview.controleMelding && <p className="mt-2 text-body-sm text-amber-900">{matrixPreview.controleMelding}</p>}
        <p className="mt-2 text-body-sm text-slate-700">Ook schoolritten, bureau en garage tellen mee als ze als dienst zijn ingesteld. Controleer ontbrekende uren apart.</p>
      </div>
    </Card>
  );
}
