import { AlertTriangle, ChevronDown } from 'lucide-react';
import { Card } from '../Card';
import { ZiekteReeksRij, ziekteReeksSleutel } from '../planningSignalen';
import { Button } from '../primitives';
import { Uitklap, uitklapChevron } from '../Uitklap';
import type { useOntbrekendeRegistraties } from './useOntbrekendeRegistraties';

/** De kaart boven de lijsten: periodes die in de planning als ziek staan en hier nog geen registratie hebben. */
export function OntbrekendeRegistraties({ excelZiekte, excelZiekteBusy, registreerUitExcel, toonExcel, setToonExcel }: ReturnType<typeof useOntbrekendeRegistraties> & {
  toonExcel: boolean;
  setToonExcel: (zet: (v: boolean) => boolean) => void;
}) {
  return (
    <Card as="section" aria-label="Ontbrekende registraties" tone="warning" padding="sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <AlertTriangle size={18} className="mt-1 shrink-0 text-amber-700" />
          <div className="min-w-0">
            <h2 className="text-card-title">{excelZiekte.length} {excelZiekte.length === 1 ? 'periode mist' : 'periodes missen'} een registratie</h2>
            <p className="mt-1 text-body-sm text-amber-900">Wel als ziek in de planning, nog niet opgenomen in de cijfers hieronder.</p>
          </div>
        </div>
        <Button variant="secondary" size="sm" aria-expanded={toonExcel} aria-controls="ontbrekende-ziektemeldingen" onClick={() => setToonExcel((v) => !v)} iconRechts={<ChevronDown size={14} className={uitklapChevron(toonExcel)} />}>
          {toonExcel ? 'Verbergen' : 'Registraties bekijken'}
        </Button>
      </div>
      <Uitklap open={toonExcel} id="ontbrekende-ziektemeldingen">
        <ul className="mt-4 space-y-2">
          {excelZiekte.map((r) => (
            <ZiekteReeksRij key={ziekteReeksSleutel(r)} reeks={r} bezig={excelZiekteBusy === ziekteReeksSleutel(r)} disabled={!!excelZiekteBusy} onRegistreer={registreerUitExcel} />
          ))}
        </ul>
      </Uitklap>
    </Card>
  );
}
