import { versieLabel } from '../../../shared/dienstregeling';
import type { Dienstregeling } from '../../types';
import { ConfirmationModal } from '../ui';
import type { useDienstImport } from './useDienstImport';

/** "dienst 12", "diensten 12 en 15", "diensten 12, 15 en 17". */
const dienstenZin = (nummers: string[]): string => {
  if (nummers.length === 1) return `dienst ${nummers[0]}`;
  return `diensten ${nummers.slice(0, -1).join(', ')} en ${nummers[nummers.length - 1]}`;
};

/** De bevestiging van een Excel-import: hoeveel diensten, en wat er met de afwijkingen per dagtype gebeurt. */
export function DienstImportBevestiging({
  pendingImportedServices, setPendingImportedServices, importAfwijkingen, setImportAfwijkingen, handleConfirmImport, andereVersie,
}: ReturnType<typeof useDienstImport> & { andereVersie: Dienstregeling | null }) {
  return (
    <ConfirmationModal
      open={!!pendingImportedServices}
      onClose={() => { setPendingImportedServices(null); setImportAfwijkingen(null); }}
      onConfirm={handleConfirmImport}
      title="Diensten importeren"
      message={`Er zijn ${pendingImportedServices?.length ?? 0} diensten gevonden. ${andereVersie ? `De lijst van versie ${versieLabel(andereVersie)}` : 'De huidige lijst'} wordt vervangen door deze import.`}
      confirmText="Importeren"
      variant="warning"
    >
      {/* De afwijkingen per dagtype, elk op een eigen regel (controle-ronde 10-10, punten 2 en 8). */}
      {importAfwijkingen && (importAfwijkingen.overgenomen > 0 || importAfwijkingen.nietInBestand.length > 0) && (
        <div className="space-y-2 text-body-sm text-slate-600">
          {importAfwijkingen.overgenomen > 0 && (
            <p>{importAfwijkingen.overgenomen === 1 ? 'Eén dienst behoudt zijn' : `${importAfwijkingen.overgenomen} diensten behouden hun`} afwijkingen per dagtype.</p>
          )}
          {importAfwijkingen.tijdenGewijzigd.length > 0 && (
            <p>Kijk de afwijkingen van {dienstenZin(importAfwijkingen.tijdenGewijzigd)} daarna na: de gewone tijden veranderen in dit bestand, de afwijkingen niet.</p>
          )}
          {importAfwijkingen.nietInBestand.length > 0 && (
            <p className="font-medium text-amber-700">
              Let op: {dienstenZin(importAfwijkingen.nietInBestand)} {importAfwijkingen.nietInBestand.length === 1 ? 'heeft' : 'hebben'} afwijkingen per dagtype maar {importAfwijkingen.nietInBestand.length === 1 ? 'staat' : 'staan'} niet in het bestand en {importAfwijkingen.nietInBestand.length === 1 ? 'verdwijnt' : 'verdwijnen'}.
            </p>
          )}
        </div>
      )}
    </ConfirmationModal>
  );
}
