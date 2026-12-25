import type { ReactNode } from 'react';
import { cn } from '../../lib/ui';
import { Modal } from '../Modal';
import { ModalHeader } from '../ui';

// Stond tot ronde 29E onderaan src/views/PlannerDashboardWidgets.tsx.

/** Popup-schil voor de dashboard-tegels. Bouwt op de gedeelde Modal (portal,
 *  Escape-handler, safe-area-padding, geen backdrop-nasleep) — de eerdere
 *  eigen kopie miste dat alles. */
export function DashboardListModal({
  open,
  onClose,
  icon,
  iconClassName,
  title,
  subtitle,
  children,
}: {
  open: boolean;
  onClose: () => void;
  icon: ReactNode;
  iconClassName: string;
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <Modal open={open} onClose={onClose} maxWidth="sm" className="flex max-h-[80dvh] flex-col !overflow-hidden !p-0">
      <ModalHeader
        leading={
          <span className={cn('inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', iconClassName)}>
            {icon}
          </span>
        }
        eyebrow={subtitle}
        title={title}
        onClose={onClose}
      />
      {/* flex-1 + min-h-0: zonder die twee krimpt dit vak in de flex-kolom
          niet onder zijn inhoud (min-height:auto), dus was er niets te
          scrollen en werd een lange lijst gewoon afgekapt (iPhone-bug van
          Jarno). overscroll-contain: anders chained het scrollen door naar
          het document (rubber-band / pull-to-refresh in standalone iOS). */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-3">{children}</div>
    </Modal>
  );
}
