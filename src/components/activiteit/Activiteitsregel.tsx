import { ChevronDown } from 'lucide-react';
import { formatUur as uur } from '../../lib/format';
import { Avatar } from '../Avatar';
import { Badge } from '../primitives';
import { uitklapChevron } from '../Uitklap';
import { CATEGORY_LABELS, CATEGORY_TONES, type Bundel } from './activiteit';

export function Activiteitsregel({ bundel: b, isOpen, toggleOpen }: {
  bundel: Bundel;
  isOpen: boolean;
  toggleOpen: (key: string) => void;
}) {
  const e = b.eerste;
  const n = b.items.length;
  const laatste = b.items[n - 1];
  const detailsUniek = [...new Set(b.items.map((x) => x.details).filter(Boolean))];
  return (
    /* rauw: hele regel is de knop die de details open- en dichtklapt (eigen layout) */
    <button
      type="button"
      onClick={() => toggleOpen(b.key)}
      aria-expanded={isOpen}
      className="ios-pressable grid w-full grid-cols-[3.25rem_minmax(0,1fr)_1rem] items-center gap-x-3 px-4 py-3 text-left transition-colors hover:bg-surface-soft-hover sm:grid-cols-[4.5rem_8rem_minmax(0,1fr)_11rem_1rem]"
    >
      <span className="whitespace-nowrap text-xs font-medium text-slate-500">
        {n > 1
          ? <><time dateTime={laatste.createdAt}>{uur(laatste.createdAt)}</time>–<time dateTime={e.createdAt}>{uur(e.createdAt)}</time></>
          : <time dateTime={e.createdAt}>{uur(e.createdAt)}</time>}
      </span>
      <Badge tone={CATEGORY_TONES[e.category]} dot stil className="hidden w-full justify-center sm:inline-flex">{CATEGORY_LABELS[e.category]}</Badge>
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-md font-semibold text-slate-800">{e.action}</span>
          {/* Teller van een bundel: neutraal, goud is geen telkleur voor een lijst (tranche 3B). */}
          {n > 1 && <Badge tone="slate" stil>{n}×</Badge>}
          <Badge tone={CATEGORY_TONES[e.category]} dot stil className="sm:hidden">{CATEGORY_LABELS[e.category]}</Badge>
        </span>
        {!isOpen && (
          <span className="mt-0.5 block truncate text-body-sm font-normal text-slate-500">
            {n > 1 && detailsUniek.length > 1 ? `${detailsUniek[0]} en ${detailsUniek.length - 1} andere` : e.details}
          </span>
        )}
      </span>
      <span className="hidden min-w-0 items-center gap-2 sm:flex">
        <Avatar naam={e.actorName} size="sm" />
        <span className="min-w-0 truncate text-xs font-medium text-slate-600" title={e.actorName}>{e.actorName}</span>
      </span>
      <ChevronDown size={16} className={uitklapChevron(isOpen, 180, 'justify-self-end text-slate-400')} aria-hidden="true" />
    </button>
  );
}
