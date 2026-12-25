import { type ReactNode } from 'react';
import { WERKCODE_LABEL, voertuigNaam } from '../../../shared/techniek';
import { urenMetEenheid, type Werkprestatie } from '../../lib/techniek';
import { Avatar } from '../Avatar';
import { Badge, Chip } from '../primitives';

const busLabel = (w: Werkprestatie) => (w.vehicleId ? voertuigNaam({ busnr: w.busnr ?? '', kortNr: w.kortNr }) : 'Garage / algemeen');

/** Eén taak in de lijst; `mecanicien` toont wie het deed (alleen zinvol voor staf). */
export function PrestatieRegel({ w, mecanicien, acties }: { w: Werkprestatie; mecanicien?: boolean; acties?: ReactNode }) {
  return (
    <li className="flex items-start gap-3 px-5 py-3">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="text-sm font-semibold text-slate-800">{busLabel(w)}</p>
          <Chip mono={false} title={WERKCODE_LABEL[w.werkcode]}>{w.werkcode} · {WERKCODE_LABEL[w.werkcode]}</Chip>
          {/* Herkomst, geen status en geen actie: neutraal, niet goud (tranche 3B.2). */}
          {w.defectId && <Badge tone="slate" stil className="whitespace-nowrap">uit gele boek</Badge>}
        </div>
        <p className="whitespace-pre-wrap text-sm text-slate-700">{w.omschrijving}</p>
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
          {mecanicien && w.mecanicienNaam && <span className="inline-flex items-center gap-1"><Avatar naam={w.mecanicienNaam} size="sm" />{w.mecanicienNaam}</span>}
          {w.beginTijd && w.eindeTijd && <span>{w.beginTijd} tot {w.eindeTijd}</span>}
        </p>
      </div>
      <span className="shrink-0 text-sm font-semibold text-slate-800">{urenMetEenheid(w.werkuren)}</span>
      {acties && <div className="flex shrink-0 items-center gap-0.5">{acties}</div>}
    </li>
  );
}
