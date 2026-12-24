import { Chip } from '../primitives';
import { formatDateTimeHuman } from '../../lib/format';
import type { FoutGroep } from './foutGroep';

/** Uitklapvak onder een groep: stack + broodkruimels + context van het laatste voorval. */
export function FoutDetail({ groep }: { groep: FoutGroep }) {
  const v = groep.laatsteVoorval;
  const meta = [
    v.view && `scherm ${v.view}`,
    v.role && `rol ${v.role}`,
    v.release && `release ${v.release}`,
    typeof v.online === 'boolean' && (v.online ? 'online' : 'offline'),
    v.url && v.url,
    v.userId && `gebruiker ${v.userId}`,
  ].filter(Boolean).join(' · ');
  const kruimels = Array.isArray(v.breadcrumbs) ? v.breadcrumbs : [];
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="min-w-0">
        <p className="text-micro mb-1.5">Laatste voorval · {formatDateTimeHuman(v.createdAt)}</p>
        {meta && <p className="mb-2 break-words font-mono text-xs text-slate-500">{meta}</p>}
        {v.userAgent && <p className="mb-2 break-words font-mono text-xs text-slate-500">{v.userAgent}</p>}
        <pre className="max-h-48 overflow-auto rounded-xl bg-ink p-3 font-mono text-xs leading-5 text-white/75">{v.stack || 'Geen stack meegestuurd.'}</pre>
      </div>
      <div className="min-w-0">
        <p className="text-micro mb-1.5">Broodkruimels (laatste 10)</p>
        {kruimels.length === 0 ? (
          <p className="text-sm text-slate-500">Geen broodkruimels bij dit voorval.</p>
        ) : (
          <ol className="divide-y divide-hairline rounded-xl ring-1 ring-hairline">
            {kruimels.map((k, i) => (
              <li key={`${k.t}-${i}`} className="flex items-baseline gap-2.5 px-3 py-1.5 text-xs">
                <span className="shrink-0 font-mono text-xs tabular-nums text-slate-500">{k.t?.slice(11, 19)}</span>
                <Chip tone={k.soort === 'fout-toast' ? 'red' : 'slate'} mono={false}>{k.soort}</Chip>
                <span className="min-w-0 flex-1 break-words text-slate-700">{k.tekst}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
