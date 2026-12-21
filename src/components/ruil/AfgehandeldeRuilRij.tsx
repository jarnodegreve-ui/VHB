import type { ReactNode } from 'react';
import { ChevronDown, Trash2 } from 'lucide-react';
import type { SwapRequest } from '../../types';
import { formatDateHuman } from '../../lib/format';
import { IconButton } from '../primitives';
import { RuilStatusBadge } from '../RuilStatusBadge';
import { Uitklap, uitklapChevron } from '../Uitklap';

type Props = {
  swap: SwapRequest;
  info: { line: string; date: string };
  naamVan: (id: string) => string | undefined;
  open: boolean;
  onToggle: () => void;
  inVenster: boolean;
  onVraagWissen?: () => void;
  children: ReactNode;
};

/** De staf ziet de wisknop alleen in het actuele venster. Het scherm bepaalt
 *  voor welke ruilen de knop een bevestiging mag openen. */
export function AfgehandeldeRuilRij({
  swap, info, naamVan, open, onToggle, inVenster, onVraagWissen, children,
}: Props) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2 px-4 py-2.5">
        {/* rauw: de rij is de uitklapknop (namen + dienst + status + chevron); de badge zegt geweigerd (collega) of afgewezen (planner), het verloop door wie */}
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="min-w-0 flex flex-1 items-center justify-between gap-3 text-left"
        >
          <span className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-sm font-semibold text-slate-800 truncate">
              {naamVan(swap.requesterId) ?? 'Onbekend'}
              {swap.targetDriverId && <span className="font-medium text-slate-500"> → {naamVan(swap.targetDriverId) || 'onbekend'}</span>}
            </span>
            <span className="text-xs font-medium text-slate-500 whitespace-nowrap">
              Dienst {info.line}{info.date ? ` · ${formatDateHuman(info.date)}` : ''}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <RuilStatusBadge swap={swap} stil />
            <ChevronDown size={16} className={uitklapChevron(open, 180, 'text-slate-400')} />
          </span>
        </button>
        <div className="flex items-center shrink-0">
          {!inVenster ? null : onVraagWissen ? (
            <IconButton label="Uit geschiedenis wissen" size="sm" variant="ghost" className="text-red-700 hover:text-red-700 hover:bg-red-50" onClick={onVraagWissen}>
              <Trash2 size={16} />
            </IconButton>
          ) : (
            <IconButton label="Doorgevoerde wissel: annuleren i.p.v. wissen" size="sm" variant="ghost" disabled>
              <Trash2 size={16} />
            </IconButton>
          )}
        </div>
      </div>
      <Uitklap open={open}>
        <div className="px-4 pb-3">
          {children}
        </div>
      </Uitklap>
    </div>
  );
}
