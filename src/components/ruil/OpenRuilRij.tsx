import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { SwapRequest } from '../../types';
import { formatShortDay, hoofdletter } from '../../lib/format';
import { Badge } from '../primitives';
import { RecordRij } from '../RecordRij';
import { RuilStatusBadge } from '../RuilStatusBadge';
import { Uitklap } from '../Uitklap';

type Props = {
  swap: SwapRequest;
  info: { date: string };
  naamVan: (id: string) => string | undefined;
  jouwAntwoord: boolean;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
};

/** Een open ruil in Openstaande dienstruilen, zoals planner en beheerder ze
 *  zien. Het scherm bepaalt of de ruil op een antwoord van de kijker wacht en
 *  wat er in de uitklap staat. Die inhoud komt er rechtstreeks in: het seintje
 *  "bekeken" meet welk deel ervan in beeld staat. */
export function OpenRuilRij({
  swap, info, naamVan, jouwAntwoord, open, onToggle, children,
}: Props) {
  const ontvanger = swap.targetDriverId ? naamVan(swap.targetDriverId) || 'onbekend' : undefined;
  const teWeinigRust = !!swap.rust?.some((r) => r.teKort);
  return (
    <RecordRij
      titel={<>{naamVan(swap.requesterId) ?? 'Onbekend'}{ontvanger && <span className="font-medium text-slate-500"> → {ontvanger}</span>}</>}
      meta={info.date ? hoofdletter(formatShortDay(info.date)) : undefined}
      status={jouwAntwoord ? <Badge tone="amber" dot>Jouw antwoord</Badge> : <RuilStatusBadge swap={swap} stil />}
      voorproef={teWeinigRust ? <Badge tone="amber" icon={<AlertTriangle size={12} />}>Te weinig rust</Badge> : undefined}
      richting="omlaag"
      open={open}
      onClick={onToggle}
    >
      <Uitklap open={open}>{children}</Uitklap>
    </RecordRij>
  );
}
