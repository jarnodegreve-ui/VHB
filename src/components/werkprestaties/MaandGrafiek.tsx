import { useState } from 'react';
import type { WerkCijfers, WerkTelling } from '../../../shared/werkTelling';
import { MAAND_KORT } from '../../lib/format';
import { cn } from '../../lib/ui';
import { Card, CardHeader } from '../Card';
import { Pressable } from '../primitives';
import { balkMaat, kortUren, lopendeMaand, maandNaam } from './statistiek';

/** Uren per maand met vorig jaar ernaast; een maand is een knop die filtert. */
export function MaandGrafiek({ telling, cijfers, jaar, gekozen, onKies }: { telling: WerkTelling; cijfers: WerkCijfers; jaar: number; gekozen?: number; onKies: (m: number) => void }) {
  const [gewezen, setGewezen] = useState<number | null>(null);
  const { maanden, maandenToen } = cijfers;
  const metVorig = telling.vorig.length > 0;
  const nu = lopendeMaand(telling);
  const hoogste = Math.max(...maanden);
  const goud = gekozen ?? (hoogste > 0 ? maanden.indexOf(hoogste) : null);
  // De top van de as: het eerste ronde getal boven de hoogste maand, zo dat ook de helft rond is.
  const helft = Math.max(1, hoogste, ...maandenToen) / 2;
  const rond = 10 ** Math.floor(Math.log10(helft)) / 2;
  const top = 2 * Math.ceil(helft / rond) * rond;
  const getoond = gewezen ?? goud;

  /** De regel onder de grafiek, en de naam van de knop. Vorig jaar staat er per hele maand, dus bij de lopende maand zegt de tekst dat. */
  const regel = (m: number) => {
    const toen = metVorig ? `, vorig jaar ${m === nu ? 'in de hele maand ' : ''}${kortUren(maandenToen[m])}` : '';
    return (m > nu ? ' moet nog komen' : `${m === nu ? ' tot en met vandaag' : ''}: ${kortUren(maanden[m])}`) + toen;
  };
  const legende: Array<[string, string]> = [
    ['bg-slate-500', String(jaar)], ...(metVorig ? [['bg-slate-200', String(jaar - 1)] as [string, string]] : []),
    ...(goud !== null ? [['bg-oker-500', gekozen === undefined ? 'drukste maand' : 'gekozen maand'] as [string, string]] : []),
  ];

  return (
    <Card padding="none" className="px-4 pb-4 pt-4 sm:px-5">
      <CardHeader
        title="Uren per maand"
        aside={(
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500" aria-hidden="true">
            {legende.map(([kleur, tekst]) => <span key={tekst} className="flex items-center gap-1.5"><i className={cn('h-2.5 w-2.5 rounded', kleur)} />{tekst}</span>)}
          </span>
        )}
      />
      <div className="relative mt-4 h-44" role="group" aria-label={`Uren per maand in ${jaar}`}>
        {[0, 50].map((plek) => (
          /* 2xs: as-label, onder zijn lijn */
          <span key={plek} className="absolute inset-x-0 border-t border-hairline pt-0.5 text-2xs text-slate-500" style={{ top: `${plek}%` }} aria-hidden="true">{kortUren(top * (1 - plek / 100))}</span>
        ))}
        <div className="absolute inset-y-0 left-9 right-0 flex items-end border-b border-hairline-strong" onPointerLeave={() => setGewezen(null)}>
          {maanden.map((u, m) => (
            <Pressable
              key={MAAND_KORT[m]}
              onClick={() => onKies(m)}
              onPointerEnter={(e) => { if (e.pointerType === 'mouse') setGewezen(m); }}
              onFocus={() => setGewezen(m)}
              onBlur={() => setGewezen(null)}
              aria-pressed={gekozen === m}
              aria-label={maandNaam(m) + regel(m)}
              className="flex h-full min-w-0 flex-1 items-end justify-center gap-px rounded-t-md px-0.5 hover:bg-surface-soft-hover sm:gap-0.5 sm:px-1.5"
            >
              {metVorig && <span className="w-full max-w-4.5 rounded-t bg-slate-200" style={{ height: balkMaat(maandenToen[m], top) }} />}
              <span className={cn('w-full max-w-4.5 rounded-t', m === goud ? 'bg-oker-500' : 'bg-slate-500')} style={{ height: balkMaat(u, top) }} />
            </Pressable>
          ))}
        </div>
      </div>
      <div className="ml-9 mt-1.5 flex" aria-hidden="true">
        {MAAND_KORT.map((m, i) => (
          /* 2xs: as-labels, twaalf naast elkaar op een telefoon */
          <span key={m} className={cn('min-w-0 flex-1 text-center text-2xs', i === getoond ? 'font-semibold text-slate-800' : 'text-slate-500')}>{m}</span>
        ))}
      </div>
      {/* Vaste hoogte: op een telefoon kan de regel twee regels lang zijn, en de kaart mag niet verspringen bij het wijzen. */}
      <p className="mt-3 min-h-10 text-body-sm text-slate-600 sm:min-h-5" aria-hidden="true">
        {getoond === null ? `Nog geen uren in ${jaar}.` : <><span className="font-semibold text-slate-900">{maandNaam(getoond)}</span>{regel(getoond)}</>}
      </p>
    </Card>
  );
}
