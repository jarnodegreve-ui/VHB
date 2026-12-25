import { AlertTriangle, Archive, Check, ChevronRight, History, X } from 'lucide-react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import type { SwapRequest, User } from '../../types';
import { formatDateHuman, tijdvak } from '../../lib/format';
import { Avatar } from '../Avatar';
import { Badge, Button } from '../primitives';
import { RuilStatusBadge } from '../RuilStatusBadge';
import { RuilVerloop } from '../RuilVerloop';
import { Td, Th } from '../TabelBasis';
import { isTakeoverSwap, returnLabel, TakeoverBadge } from './ruilWeergave';

type Props = {
  actionableSwaps: SwapRequest[];
  users: User[];
  isAdmin: boolean;
  shiftInfoFor: (swap: SwapRequest) => { line: string; date: string; startTime?: string; endTime?: string };
  voorVerloop: (swap: SwapRequest) => SwapRequest;
  naamVan: (id: string) => string | undefined;
  beslisBezig: string | null;
  setReviewSwap: (swap: SwapRequest) => void;
  setHistorySwap: (swap: SwapRequest) => void;
  bekijkEerstRust: (swap: SwapRequest, klik: ReactMouseEvent<HTMLElement>) => void;
  vraagAfwijzenInRij: (swap: SwapRequest, klik: ReactMouseEvent<HTMLElement>) => void;
  handleStatusUpdate: (swapId: string, newStatus: SwapRequest['status']) => unknown;
  handleAdminForceApprove: (swapId: string) => void;
  handleAfhandelen: (swapId: string) => void;
  handleCancel: (swapId: string) => void;
};

/** De tabel van het beheer. RuilBeheer toont ze vanaf 768 px breed; de telefoon
 *  krijgt dezelfde ruilen als lijst (RuilBeheerLijst). Hier staat geen toestand:
 *  wat openstaat, de bevestigingen en het bewaren zitten in het scherm. */
export function RuilBeheerTabel({
  actionableSwaps, users, isAdmin, shiftInfoFor, voorVerloop, naamVan, beslisBezig, setReviewSwap, setHistorySwap,
  bekijkEerstRust, vraagAfwijzenInRij, handleStatusUpdate, handleAdminForceApprove, handleAfhandelen, handleCancel,
}: Props) {
  return (
    <table aria-label="Dienstruilen" className="w-full text-left">
      <thead className="bg-surface-soft border-b border-hairline-subtle">
        <tr>
          <Th>Chauffeur</Th>
          <Th>Dienst</Th>
          <Th>Status</Th>
          <Th>Acties</Th>
        </tr>
      </thead>
      <tbody className="divide-y divide-hairline-subtle">
        {actionableSwaps.map(swap => {
          const info = shiftInfoFor(swap);
          const requester = users.find(u => u.id === swap.requesterId);
          // Te weinig rust (ronde 6, punt 16): zichtbaar in de rij, en
          // Goedkeuren opent dan eerst het paneel met de rustregels;
          // het blijft een waarschuwing, geen blokkade. Alleen voor een
          // ruil die nog beslist moet worden: na een goedkeuring draagt
          // de lokale kopie het oude `rust`-veld nog tot de lijst ververst.
          const teWeinigRust = (swap.status === 'pending' || swap.status === 'accepted') && !!swap.rust?.some((r) => r.teKort);
          return (
            <tr key={swap.id} className="hover:bg-surface-soft-hover transition-colors">
              <Td>
                {/* rauw: tabelrij-knop met naam + doelcollega + chevron (opent het beoordelingspaneel) */}
                <button
                  type="button"
                  onClick={() => setReviewSwap(swap)}
                  title="Details bekijken"
                  className="group inline-flex items-center gap-1.5 text-left"
                >
                  <Avatar naam={requester?.name ?? 'Onbekend'} size="md" className="mr-1" />
                  <span className="min-w-0">
                    <span className="block font-semibold text-slate-800">{requester?.name}</span>
                    {swap.targetDriverId && (
                      <span className="block text-xs font-medium text-slate-500">→ {users.find(u => u.id === swap.targetDriverId)?.name || 'onbekend'}</span>
                    )}
                  </span>
                  <ChevronRight size={14} className="shrink-0 text-slate-300 transition-colors group-hover:text-slate-600" />
                </button>
              </Td>
              <Td>
                <span className="font-semibold text-slate-800 tabular-nums">Dienst {info.line}</span>
                <span className="text-slate-500 tabular-nums">, {formatDateHuman(info.date)}{info.startTime && info.endTime ? ` (${tijdvak(info.startTime, info.endTime)})` : ''}</span>
                {isTakeoverSwap(swap) ? (
                  <span className="mt-1 block"><TakeoverBadge compact /></span>
                ) : returnLabel(swap) && (
                  <span className="block text-xs font-medium text-blue-700 mt-0.5">↔ in ruil: {returnLabel(swap)}</span>
                )}
              </Td>
              <Td>
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  <RuilStatusBadge swap={swap} stil />
                  {/* Weet de nieuwe rijder het al? Bij approved is
                      dát de vraag die telt (push bereikt weinigen). */}
                  {swap.status === 'approved' && swap.targetDriverId && (
                    swap.targetSeenAt
                      ? <Badge tone="emerald" stil icon={<Check size={12} />} title={`Bevestigd op ${formatDateHuman(swap.targetSeenAt)}`}>Gezien</Badge>
                      : <Badge tone="slate" title="De chauffeur bevestigde de wissel nog niet in de app">Niet bevestigd</Badge>
                  )}
                  {teWeinigRust && <Badge tone="amber" icon={<AlertTriangle size={12} />}>Te weinig rust</Badge>}
                </span>
                <RuilVerloop compact swap={voorVerloop(swap)} naamVan={naamVan} className="mt-1.5 space-y-0.5" />
              </Td>
              <Td>
                <div className="flex items-center gap-1.5">
                  <Button variant="ghost" size="sm" icon={<History size={16} />} aria-label="Wijzigingsgeschiedenis" title="Wijzigingsgeschiedenis" onClick={() => setHistorySwap(swap)} />
                  {swap.status === 'accepted' && (
                    <>
                      <Button bezig={beslisBezig === swap.id} variant="ghost" size="sm" icon={<Check size={16} />} className="text-emerald-700 hover:text-emerald-700 hover:bg-emerald-50" aria-label={teWeinigRust ? 'Goedkeuren, bekijk eerst de rusttijd' : 'Goedkeuren'} title={teWeinigRust ? 'Bekijk eerst de rusttijd' : 'Goedkeuren (rij-/rusttijden ok)'} onClick={(e) => (teWeinigRust ? bekijkEerstRust(swap, e) : handleStatusUpdate(swap.id, 'approved'))} />
                      <Button bezig={beslisBezig === swap.id} variant="ghost" size="sm" icon={<X size={16} />} className="text-red-700 hover:text-red-700 hover:bg-red-50" aria-label="Afwijzen" title="Afwijzen" onClick={(e) => vraagAfwijzenInRij(swap, e)} />
                    </>
                  )}
                  {swap.status === 'pending' && (isAdmin ? (
                    <>
                      <Button variant="ghost" size="sm" icon={<Check size={16} />} className="text-emerald-700 hover:text-emerald-700 hover:bg-emerald-50" aria-label={teWeinigRust ? 'Direct goedkeuren, bekijk eerst de rusttijd' : 'Direct goedkeuren'} title={teWeinigRust ? 'Bekijk eerst de rusttijd, collega heeft nog niet bevestigd' : 'Direct goedkeuren, collega heeft nog niet bevestigd'} onClick={(e) => (teWeinigRust ? bekijkEerstRust(swap, e) : handleAdminForceApprove(swap.id))} />
                      <Button bezig={beslisBezig === swap.id} variant="ghost" size="sm" icon={<X size={16} />} className="text-red-700 hover:text-red-700 hover:bg-red-50" aria-label="Afwijzen" title="Afwijzen" onClick={(e) => vraagAfwijzenInRij(swap, e)} />
                    </>
                  ) : (
                    <>
                      <Badge tone="amber" stil className="whitespace-nowrap">Wacht op collega</Badge>
                      <Button bezig={beslisBezig === swap.id} variant="ghost" size="sm" icon={<X size={16} />} className="text-red-700 hover:text-red-700 hover:bg-red-50" aria-label="Afwijzen" title="Afwijzen" onClick={(e) => vraagAfwijzenInRij(swap, e)} />
                    </>
                  ))}
                  {swap.status === 'approved' && (
                    <>
                      <Button variant="secondary" size="sm" icon={<Archive size={14} />} title="Naar Afgehandeld, de wissel blijft doorgevoerd" onClick={() => handleAfhandelen(swap.id)}>Afhandelen</Button>
                      <Button variant="danger" size="sm" onClick={() => handleCancel(swap.id)}>Annuleren</Button>
                    </>
                  )}
                </div>
              </Td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
