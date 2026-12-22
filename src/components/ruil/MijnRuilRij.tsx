import type { ReactNode } from 'react';
import { Trash2 } from 'lucide-react';
import type { SwapRequest } from '../../types';
import { formatDateHuman, hoofdletter, tijdvak } from '../../lib/format';
import { Button } from '../primitives';
import { RecordRij } from '../RecordRij';
import { RuilStatusBadge } from '../RuilStatusBadge';
import { Uitklap } from '../Uitklap';

type Props = {
  swap: SwapRequest;
  info: { line: string; date: string; startTime?: string; endTime?: string };
  open: boolean;
  onToggle: () => void;
  onIntrekken?: () => void;
  onVraagWissen?: () => void;
  children: ReactNode;
};

/** Een eigen aanvraag onder Mijn verzoeken. Het scherm bepaalt voor welke
 *  aanvraag intrekken of wissen kan en opent de bevestiging; zonder dat seintje
 *  staat de knop er niet. De inhoud komt tussen de uren en de knoppen. */
export function MijnRuilRij({
  swap, info, open, onToggle, onIntrekken, onVraagWissen, children,
}: Props) {
  return (
    <RecordRij
      titel={hoofdletter(formatDateHuman(info.date))}
      titelAttrs={{ 'data-record': swap.id }}
      meta={`Dienst ${info.line}`}
      status={<RuilStatusBadge swap={swap} stil />}
      richting="omlaag"
      open={open}
      onClick={onToggle}
    >
      <Uitklap open={open}>
        <div className="px-4 pb-4 pt-0.5">
          {info.startTime && info.endTime && (
            <p className="text-xs font-mono font-medium text-slate-500 tabular-nums">{tijdvak(info.startTime, info.endTime)}</p>
          )}
          {children}
          {onIntrekken && (
            <Button
              variant="secondary"
              size="sm"
              full
              className="mt-3"
              onClick={onIntrekken}
            >
              Aanvraag intrekken
            </Button>
          )}
          {onVraagWissen && (
            <Button variant="ghost" size="sm" full className="mt-2 text-red-700 hover:text-red-700 hover:bg-red-50" icon={<Trash2 size={14} />} onClick={onVraagWissen}>
              Uit geschiedenis wissen
            </Button>
          )}
        </div>
      </Uitklap>
    </RecordRij>
  );
}
