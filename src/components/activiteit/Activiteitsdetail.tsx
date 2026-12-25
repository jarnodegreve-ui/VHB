import { formatTijdstip as moment, formatUur as uur } from '../../lib/format';
import type { Bundel } from './activiteit';

export function Activiteitsdetail({ bundel: b }: { bundel: Bundel }) {
  const e = b.eerste;
  const n = b.items.length;
  return (
    <div className="bg-surface-muted/40 px-4 pb-4 pt-1 sm:pl-[calc(4.5rem+8rem+2.5rem)]">
      <p className="text-xs font-medium text-slate-500 sm:hidden">{e.actorName} · {e.actorRole}</p>
      {n === 1 ? (
        <p className="mt-1 text-sm text-slate-700">{e.details || 'Geen details.'}</p>
      ) : (
        <ul className="mt-1 space-y-1">
          {b.items.map((x) => (
            <li key={x.id} className="flex gap-3 text-sm text-slate-700">
              <time dateTime={x.createdAt} className="w-12 shrink-0 text-xs text-slate-500">{uur(x.createdAt)}</time>
              <span className="min-w-0">{x.details || x.action}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-xs text-slate-500"><time dateTime={e.createdAt}>{moment(e.createdAt)}</time> · {e.actorName} ({e.actorRole}){e.entityType ? ` · ${e.entityType}${e.entityId ? ` ${e.entityId}` : ''}` : ''}</p>
    </div>
  );
}
