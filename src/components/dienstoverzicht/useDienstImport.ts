import { useRef, useState } from 'react';
import { notify } from '../../lib/ui';
import type { Service } from '../../types';
import { dienstenUitRijen, neemVariantenOver } from './dienstImport';

/**
 * De Excel-import van het Dienstoverzicht, alleen voor admins: het bestand lezen, wat het
 * met de afwijkingen per dagtype doet, en na de bevestiging de hele lijst vervangen.
 */
export function useDienstImport({ services, canAdminOverride, opslaan }: {
  services: Service[];
  canAdminOverride: boolean;
  opslaan: (lijst: Service[], opts: { bulkReplace: true }) => Promise<boolean | void>;
}) {
  const [pendingImportedServices, setPendingImportedServices] = useState<Service[] | null>(null);
  // Wat de import met de afwijkingen per dagtype doet (10-10): overgenomen
  // voor dezelfde nummers, en welke diensten mét afwijkingen verdwijnen.
  const [importAfwijkingen, setImportAfwijkingen] = useState<{ overgenomen: number; tijdenGewijzigd: string[]; nietInBestand: string[] } | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  // Verborgen file-input voor de Excel-import; het "…"-menu in de kop klikt hem aan.
  const importRef = useRef<HTMLInputElement>(null);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!canAdminOverride) {
      notify('Excel-import is alleen beschikbaar voor admins.', 'error');
      if (e.target) e.target.value = '';
      return;
    }
    const file = e.target.files?.[0];
    if (!file) return;

    setIsImporting(true);
    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const XLSX = await import('xlsx');
        const data = new Uint8Array(event.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const worksheet = workbook.Sheets[workbook.SheetNames[0]];
        const jsonData = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, { defval: '' });
        if (!jsonData || !Array.isArray(jsonData) || jsonData.length === 0) {
          notify('Het Excel-bestand lijkt leeg te zijn.', 'error');
          return;
        }
        const geimporteerd = dienstenUitRijen(jsonData);
        if (geimporteerd.length > 0) {
          // De Excel van De Lijn kent geen afwijkingen per dagtype: die van de
          // diensten van nu reizen mee op dienstnummer (neemVariantenOver).
          const { diensten, overgenomen, tijdenGewijzigd, nietInBestand } = neemVariantenOver(geimporteerd, services);
          setImportAfwijkingen({ overgenomen, tijdenGewijzigd, nietInBestand });
          setPendingImportedServices(diensten);
        } else notify('Geen geldige diensten gevonden in het bestand. Controleer de kolommen Dienst, Start en Eind.', 'error');
      } catch (error) {
        console.error('Error parsing Excel:', error);
        notify('Het Excel-bestand kon niet verwerkt worden. Controleer of het een geldig Excel-bestand is.', 'error');
      } finally {
        setIsImporting(false);
        if (e.target) e.target.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleConfirmImport = () => {
    if (!canAdminOverride) {
      notify('Excel-import is alleen beschikbaar voor admins.', 'error');
      setPendingImportedServices(null);
      return;
    }
    if (!pendingImportedServices) return;
    // Bewuste volledige vervanging (bevestigd in de dialoog): meld dat aan
    // de server zodat de bulk-wipe-vangrail niet blokkeert.
    setImportAfwijkingen(null);
    return Promise.resolve(opslaan(pendingImportedServices, { bulkReplace: true }));
  };

  return { pendingImportedServices, setPendingImportedServices, importAfwijkingen, setImportAfwijkingen, isImporting, importRef, handleFileUpload, handleConfirmImport };
}
