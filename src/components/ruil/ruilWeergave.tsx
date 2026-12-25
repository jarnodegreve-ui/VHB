import { Handshake } from 'lucide-react';
import type { SwapRequest } from '../../types';
import { formatShortDay } from '../../lib/format';
import { Badge, MicroLabel } from '../primitives';

// Kleine stukken van Dienstruil die op meer dan één plaats terugkomen: in het
// scherm zelf en in het beheer (RuilBeheer).

/** Vaste visuele identiteit van de overname (ruil zonder tegenprestatie) —
 *  overal dezelfde badge i.p.v. losse blauwe tekstregels per lijst. Stil:
 *  het is een soort, geen signaal (afwerking 04-09, nr. 6). */
export const TakeoverBadge = ({ compact = false }: { compact?: boolean }) => (
  <Badge tone="blue" stil icon={<Handshake size={12} />}>
    {compact ? 'Overname' : 'Overname, geen tegenprestatie'}
  </Badge>
);

// Gedeelde compacte dag-vorm ('vr 18 jul') — gelijk aan Dekking, i.p.v. de
// eigen 'vr 18/07'-variant (datum-consolidatie).
export const fmtShort = formatShortDay;

/** Ruil zonder tegenprestatie: de collega neemt de dienst gewoon over. */
export const isTakeoverSwap = (swap: SwapRequest) => swap.swapType === 'overname';
// "krijgt: dienst 4101 (vr 10/07)" of "krijgt: vrij (vr 10/07)"
export const returnLabel = (swap: SwapRequest) => {
  if (isTakeoverSwap(swap)) return null;
  if (!swap.returnCode || !swap.returnDate) return null;
  const what = swap.returnCode.toLowerCase() === 'vrij' ? 'vrij' : `dienst ${swap.returnCode}`;
  return `${what} (${fmtShort(swap.returnDate)})`;
};

/** De reden die de aanvrager meegaf: in het beoordelingspaneel en in de
 *  uitklap van de beheerlijst op de telefoon. */
export const toelichting = (swap: SwapRequest, className?: string) => swap.reason ? (
  <div className={className}>
    <MicroLabel>Toelichting van de aanvrager</MicroLabel>
    <p className="mt-2 whitespace-pre-wrap rounded-xl bg-surface-soft border border-hairline-subtle px-4 py-3 text-body font-normal text-slate-700">
      {swap.reason}
    </p>
  </div>
) : null;
