import { AlertTriangle, Archive, Check, History, X } from 'lucide-react';
import type { SwapRequest, User } from '../../types';
import { tijdvak } from '../../lib/format';
import { Badge, Button, IconButton } from '../primitives';
import { RecordRij } from '../RecordRij';
import { RuilRust } from '../RuilRust';
import { RuilStatusBadge } from '../RuilStatusBadge';
import { RuilVerloop } from '../RuilVerloop';
import { Uitklap } from '../Uitklap';
import { fmtShort, isTakeoverSwap, TakeoverBadge, toelichting } from './ruilWeergave';

type Props = {
  actionableSwaps: SwapRequest[];
  user: User;
  isAdmin: boolean;
  shiftInfoFor: (swap: SwapRequest) => { line: string; date: string; startTime?: string; endTime?: string };
  voorVerloop: (swap: SwapRequest) => SwapRequest;
  naamVan: (id: string) => string | undefined;
  expandedSwapIds: string[];
  toggleSwapExpanded: (id: string) => void;
  beslisBezig: string | null;
  setHistorySwap: (swap: SwapRequest) => void;
  handleStatusUpdate: (swapId: string, newStatus: SwapRequest['status']) => unknown;
  handleAdminForceApprove: (swapId: string) => void;
  handleAfhandelen: (swapId: string) => void;
  handleCancel: (swapId: string) => void;
};

/** Telefoon (Jarno 28-09): het rijrecept in hetzelfde kader, elke
 *  ruil dicht. Dicht staat wat je nodig hebt om te kiezen (wie,
 *  welke dienst, de stand) en een rustwaarschuwing, die klapt
 *  nooit weg; verloop, rusttijd, toelichting en de knoppen staan
 *  in de uitklap, dus je beslist met de rust in beeld. Met elke
 *  kaart volledig open was dit op een telefoon een lange lijst,
 *  waarin de ruil die op jou wachtte wegviel. */
export function RuilBeheerLijst({
  actionableSwaps, user, isAdmin, shiftInfoFor, voorVerloop, naamVan, expandedSwapIds, toggleSwapExpanded, beslisBezig, setHistorySwap,
  handleStatusUpdate, handleAdminForceApprove, handleAfhandelen, handleCancel,
}: Props) {
  return (
    <ul className="md:hidden divide-y divide-hairline-subtle" aria-label="Beheer dienstruilen">
      {actionableSwaps.map(swap => {
        const info = shiftInfoFor(swap);
        // Eigen sleutel: dezelfde ruil kan ook onder Mijn verzoeken open staan.
        const sleutel = `beheer:${swap.id}`;
        const open = expandedSwapIds.includes(sleutel);
        const ontvanger = swap.targetDriverId ? naamVan(swap.targetDriverId) || 'onbekend' : undefined;
        const teWeinigRust = !!swap.rust?.some((r) => r.teKort);
        const bevestiging = swap.status === 'approved' && swap.targetDriverId
          ? (swap.targetSeenAt
            ? <Badge tone="emerald" stil icon={<Check size={12} />}>Gezien</Badge>
            : <Badge tone="slate">Niet bevestigd</Badge>)
          : null;
        return (
          <RecordRij
            key={swap.id}
            titel={<>{naamVan(swap.requesterId) ?? 'Onbekend'}{ontvanger && <span className="font-medium text-slate-500"> → {ontvanger}</span>}</>}
            meta={`Dienst ${info.line}${info.date ? ` · ${fmtShort(info.date)}` : ''}`}
            status={<RuilStatusBadge swap={swap} stil />}
            voorproef={teWeinigRust ? <Badge tone="amber" icon={<AlertTriangle size={12} />}>Te weinig rust</Badge> : undefined}
            richting="omlaag"
            open={open}
            onClick={() => toggleSwapExpanded(sleutel)}
          >
            <Uitklap open={open}>
              <div className="px-4 pb-4 pt-0.5">
                {(info.startTime && info.endTime) || isTakeoverSwap(swap) || bevestiging ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {info.startTime && info.endTime && (
                      <span className="text-xs font-mono font-medium text-slate-500 tabular-nums">{tijdvak(info.startTime, info.endTime)}</span>
                    )}
                    {isTakeoverSwap(swap) && <TakeoverBadge compact />}
                    {bevestiging}
                  </div>
                ) : null}
                <RuilVerloop swap={voorVerloop(swap)} naamVan={naamVan} kijkerId={user.id} className="mt-3" />
                <RuilRust regels={swap.rust} naamVan={naamVan} kijkerId={user.id} requesterId={swap.requesterId} targetDriverId={swap.targetDriverId} className="mt-3" />
                {toelichting(swap, 'mt-3')}
                {/* De geschiedenis zat vroeger achter de naam (het paneel); die
                    tik klapt nu open. Afwijzen links, goedkeuren rechts, zoals
                    het paneel en de verlofbeoordeling (C, 24-09). */}
                <div className="mt-4 flex items-center gap-2">
                  <IconButton label="Wijzigingsgeschiedenis" variant="ghost" size="md" onClick={() => setHistorySwap(swap)}>
                    <History size={16} />
                  </IconButton>
                  {swap.status === 'accepted' && (
                    <>
                      <Button bezig={beslisBezig === swap.id} variant="danger" className="flex-1" icon={<X size={16} />} onClick={() => handleStatusUpdate(swap.id, 'rejected')}>
                        Afwijzen
                      </Button>
                      <Button bezig={beslisBezig === swap.id} variant="success" className="flex-1" icon={<Check size={16} />} onClick={() => handleStatusUpdate(swap.id, 'approved')}>
                        Goedkeuren
                      </Button>
                    </>
                  )}
                  {swap.status === 'pending' && (isAdmin ? (
                    <>
                      <Button bezig={beslisBezig === swap.id} variant="danger" className="flex-1" icon={<X size={16} />} onClick={() => handleStatusUpdate(swap.id, 'rejected')}>
                        Afwijzen
                      </Button>
                      <Button variant="success" className="flex-1" icon={<Check size={16} />} onClick={() => handleAdminForceApprove(swap.id)}>
                        Goedkeuren
                      </Button>
                    </>
                  ) : (
                    <div className="flex-1 flex items-center justify-between gap-2">
                      <Badge tone="amber" stil>Wacht op collega</Badge>
                      <Button bezig={beslisBezig === swap.id} variant="danger" size="sm" onClick={() => handleStatusUpdate(swap.id, 'rejected')}>
                        Afwijzen
                      </Button>
                    </div>
                  ))}
                  {swap.status === 'approved' && (
                    <>
                      <Button variant="secondary" className="flex-1" icon={<Archive size={16} />} onClick={() => handleAfhandelen(swap.id)}>
                        Afhandelen
                      </Button>
                      <Button variant="danger" className="flex-1" onClick={() => handleCancel(swap.id)}>
                        Annuleren
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </Uitklap>
          </RecordRij>
        );
      })}
    </ul>
  );
}
