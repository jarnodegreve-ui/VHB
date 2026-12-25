import type { ChangeEvent } from 'react';
import { Upload } from 'lucide-react';
import { cn } from '../../lib/ui';
import { Card, CardHeader } from '../Card';
import { InfoTip } from '../InfoTip';
import { WijzigingenSindsImport, type WijzigingenSinds } from './WijzigingenSindsImport';

/** De eerste kaart van Beheer planning: een Excel kiezen. Het scherm leest het bestand en opent daarna het voorbeeld. */
export function ExcelImportKaart({ changesSinceImport, isMatrixImporting, pendingMatrixFilename, handleMatrixFileUpload }: {
  changesSinceImport: WijzigingenSinds | null;
  isMatrixImporting: boolean;
  pendingMatrixFilename: string;
  handleMatrixFileUpload: (event: ChangeEvent<HTMLInputElement>) => Promise<void>;
}) {
  return (
    <Card padding="lg">
      <CardHeader
        title="Excel-matrix importeren"
        description="Upload het originele .xls/.xlsx-bestand; je controleert eerst een preview."
        aside={(
          <InfoTip label="Uitleg bij de import" align="right">
            <p>De server leest de praktijk-tab van het hele bestand, geen CSV-export of conversie nodig.</p>
            <p className="mt-2">De preview toont dagen, diensten, onbekende codes, niet-gematchte chauffeurs en services zonder uren. Alleen de gekozen periode wordt vervangen; planning daarbuiten blijft staan.</p>
          </InfoTip>
        )}
      />

      <WijzigingenSindsImport changesSinceImport={changesSinceImport} />

      {/* Label-als-knop voor het verborgen file-input (de native
          bestandskiezer opent via het label). Zelfde maten als Button md. */}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <label
          className={cn(
            'ios-pressable inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold sm:w-auto',
            isMatrixImporting ? 'cursor-not-allowed bg-slate-200 text-slate-500' : 'btn-primary'
          )}
        >
          <Upload size={16} />
          {isMatrixImporting ? 'Importeren…' : 'Excel-matrix uploaden'}
          <input
            type="file"
            accept=".xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="hidden"
            onChange={handleMatrixFileUpload}
            disabled={isMatrixImporting}
          />
        </label>
        {pendingMatrixFilename && (
          <span className="min-w-0 truncate text-xs font-medium text-slate-500">Geladen: {pendingMatrixFilename}</span>
        )}
      </div>
    </Card>
  );
}
