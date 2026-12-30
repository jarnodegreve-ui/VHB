import type { Rang } from '../../../shared/werkTelling';
import { cn } from '../../lib/ui';
import { Card, CardHeader } from '../Card';
import { Pressable } from '../primitives';
import { aandeel, balkMaat, kortUren } from './statistiek';

/** Balken in één tint, van veel naar weinig, met uren en aandeel. Een rij filtert. */
export function RangKaart({ titel, rijen, gekozen, onKies }: { titel: string; rijen: Rang[]; gekozen?: string; onKies: (id: string) => void }) {
  const top = Math.max(1, ...rijen.map((r) => r.uren));
  const samen = rijen.reduce((s, r) => s + r.uren, 0);
  return (
    <Card padding="none">
      <CardHeader className="px-5 pb-1 pt-4" title={titel} />
      {rijen.length === 0 ? <p className="px-5 pb-5 text-body-sm text-slate-500">Geen uren.</p> : (
        <ul className="px-2 pb-3">
          {rijen.map((r) => (
            <li key={r.id}>
              <Pressable onClick={() => onKies(r.id)} aria-pressed={r.id === gekozen} className={cn('grid min-h-11 w-full grid-cols-[minmax(0,1fr)_3.5rem_2.5rem] items-center gap-x-3 rounded-xl px-3 py-1.5 hover:bg-surface-soft-hover', r.id === gekozen && 'bg-slate-100/60')}>
                <span className="min-w-0">
                  <span className="block truncate text-body-sm font-medium text-slate-800">{r.label}</span>
                  <span className="mt-1 block h-1.5 rounded-full bg-surface-muted" aria-hidden="true">
                    <span className="block h-full rounded-full bg-slate-500" style={{ width: balkMaat(r.uren, top) }} />
                  </span>
                </span>
                <span className="text-right text-body-sm font-semibold tabular-nums text-slate-900">{kortUren(r.uren)}</span>
                <span className="text-right text-xs tabular-nums text-slate-500">{aandeel(r.uren, samen)}</span>
              </Pressable>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
