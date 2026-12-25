import type { ReactNode } from 'react';
import { Archive, Check, History } from 'lucide-react';
import type { SwapRequest, User } from '../../types';
import { formatDateHuman } from '../../lib/format';
import { cn } from '../../lib/ui';
import { Avatar } from '../Avatar';
import { Badge, Button } from '../primitives';
import { SlideOver } from '../SlideOver';

type Props = {
  reviewSwap: SwapRequest | null;
  users: User[];
  isAdmin: boolean;
  /** Boven nul laat de voet even geen klik of tik door: het paneel ging net open langs de rijknop. */
  voetOpSlot: number;
  setReviewSwap: (swap: SwapRequest | null) => void;
  setHistorySwap: (swap: SwapRequest | null) => void;
  /** Sluit zelf het paneel. Na de vier hieronder doet de knop dat. */
  wijsAfInPaneel: (swap: SwapRequest) => void;
  handleStatusUpdate: (swapId: string, newStatus: SwapRequest['status'], seenStatus?: string) => void;
  handleAdminForceApprove: (swapId: string) => void;
  handleAfhandelen: (swapId: string) => void;
  handleCancel: (swapId: string) => void;
  children: ReactNode;
};

/** Beoordeling in een side panel: volledige ruil-context + dezelfde
 *  beslis-acties als de tabelrij, zonder paginawissel. Het scherm zet dit
 *  onderdeel altijd neer, ook zonder ruil: anders schuift het paneel niet dicht
 *  maar is het meteen weg. Hier staat geen toestand: welke ruil open staat en de
 *  grendels op de voet blijven in het scherm. */
export function RuilBeoordeling({
  reviewSwap, users, isAdmin, voetOpSlot, setReviewSwap, setHistorySwap, wijsAfInPaneel,
  handleStatusUpdate, handleAdminForceApprove, handleAfhandelen, handleCancel, children,
}: Props) {
  return (
    <SlideOver
      open={!!reviewSwap}
      onClose={() => setReviewSwap(null)}
      title={reviewSwap ? (users.find((u) => u.id === reviewSwap.requesterId)?.name ?? 'Onbekend') : 'Dienstruil'}
      subtitle={reviewSwap ? `Aangevraagd op ${formatDateHuman(reviewSwap.createdAt)}` : undefined}
      icon={reviewSwap ? <Avatar naam={users.find((u) => u.id === reviewSwap.requesterId)?.name ?? 'Onbekend'} size="lg" /> : undefined}
      footer={reviewSwap ? (
        <div className={cn('flex items-center gap-2', voetOpSlot > 0 && 'pointer-events-none')}>
          <Button
            variant="ghost"
            size="md"
            icon={<History size={14} />}
            onClick={() => setHistorySwap(reviewSwap)}
            aria-label="Wijzigingsgeschiedenis"
            title="Wijzigingsgeschiedenis"
          />
          {reviewSwap.status === 'accepted' && (
            <>
              <Button
                variant="danger"
                size="lg"
                className="flex-1"
                onClick={() => wijsAfInPaneel(reviewSwap)}
              >
                Afwijzen
              </Button>
              <Button
                variant="success"
                size="lg"
                className="flex-1"
                icon={<Check size={16} />}
                onClick={() => { handleStatusUpdate(reviewSwap.id, 'approved', reviewSwap.status); setReviewSwap(null); }}
              >
                Goedkeuren
              </Button>
            </>
          )}
          {reviewSwap.status === 'pending' && (isAdmin ? (
            <>
              <Button
                variant="danger"
                size="lg"
                className="flex-1"
                onClick={() => wijsAfInPaneel(reviewSwap)}
              >
                Afwijzen
              </Button>
              <Button
                variant="success"
                size="lg"
                className="flex-1"
                icon={<Check size={16} />}
                onClick={() => { handleAdminForceApprove(reviewSwap.id); setReviewSwap(null); }}
              >
                Goedkeuren
              </Button>
            </>
          ) : (
            <>
              <Badge tone="amber" stil className="mr-auto">Wacht op collega</Badge>
              <Button
                variant="danger"
                size="lg"
                onClick={() => wijsAfInPaneel(reviewSwap)}
              >
                Afwijzen
              </Button>
            </>
          ))}
          {reviewSwap.status === 'approved' && (
            <>
              <Button
                variant="secondary"
                size="lg"
                className="flex-1"
                icon={<Archive size={16} />}
                onClick={() => { handleAfhandelen(reviewSwap.id); setReviewSwap(null); }}
              >
                Afhandelen
              </Button>
              <Button
                variant="danger"
                size="lg"
                className="flex-1"
                onClick={() => { handleCancel(reviewSwap.id); setReviewSwap(null); }}
              >
                Annuleren
              </Button>
            </>
          )}
        </div>
      ) : undefined}
    >
      {children}
    </SlideOver>
  );
}
