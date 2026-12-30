import { useState } from 'react';
import type { BusRij, WerkCijfers, WerkTelling } from '../../../shared/werkTelling';
import { MAAND_KORT } from '../../lib/format';
import { cn } from '../../lib/ui';
import { Card, CardHeader } from '../Card';
import { Pressable } from '../primitives';
import { ToonMeer } from '../ToonMeer';
import { kortUren, lopendeMaand, maandNaam, vergelijkPeriode } from './statistiek';

/** Zoveel bussen staan er eerst; de rest komt met één tik. */
const EERST = 12;
/** Naam, twaalf vakjes, dit jaar, vorig jaar (leeg als er toen niets was). */
const KOLOMMEN = 'sm:grid-cols-[6.5rem_minmax(0,1fr)_3.5rem_3.5rem]';
/** Van weinig naar veel: gedempt blauw over het vlak van de kaart. */
const tint = (deel: number) => `color-mix(in srgb, var(--color-blue-500) ${Math.round(12 + deel * 88)}%, var(--color-surface-muted))`;

/**
 * Per bus een vakje per maand. De uren achter de kleur staan voor een muis in de
 * regel bovenaan (die blijft in beeld bij een lange lijst), bij de gekozen bus
 * onder elk vakje (zo leest een telefoon ze), en voor een schermlezer in de naam
 * van de rij.
 */
export function BusRaster({ telling, bussen, jaar, gekozen, maand, onKies }: { telling: WerkTelling; bussen: WerkCijfers['bussen']; jaar: number; gekozen?: string; maand?: number; onKies: (bus: string) => void }) {
  const [alles, setAlles] = useState(false);
  const [gewezen, setGewezen] = useState<[bus: string, maand: number] | null>(null);
  const metVorig = telling.vorig.length > 0;
  const nu = lopendeMaand(telling);
  const top = Math.max(1, ...bussen.flatMap((b) => b.maanden));
  const zichtbaar = alles ? bussen : bussen.filter((b, i) => i < EERST || b.id === gekozen);
  const wijs = gewezen && bussen.find((b) => b.id === gewezen[0]);
  const voorlezen = (b: BusRij) => b.maanden.flatMap((u, m) => (u > 0 ? [`${maandNaam(m)} ${kortUren(u)}`] : [])).join(', ');

  return (
    <Card padding="none">
      <CardHeader
        className="px-5 pt-4"
        title="Per bus"
        aside={(
          // 2xs: legende van de kleurschaal
          <span className="flex items-center gap-1 text-2xs text-slate-500" aria-hidden="true">
            weinig{[0, 0.25, 0.5, 0.75, 1].map((d) => <i key={d} className="h-3 w-4 rounded" style={{ background: tint(d) }} />)}veel
          </span>
        )}
      />
      {bussen.length === 0 ? <p className="px-5 pb-5 pt-1 text-body-sm text-slate-500">Geen uren aan een bus.</p> : (
        <>
          <div className="z-10 px-5 pb-1 pt-1 sm:sticky sm:top-(--sticky-top)" style={{ background: 'var(--laag-kaart)' }}>
            <p className="min-h-5 truncate text-body-sm text-slate-500">
              {wijs && gewezen ? (
                <><span className="font-semibold text-slate-900">{wijs.label}, {maandNaam(gewezen[1])}</span>{gewezen[1] > nu ? ' moet nog komen' : `: ${kortUren(wijs.maanden[gewezen[1]])}`}{metVorig && `, vorig jaar ${kortUren(wijs.maandenToen[gewezen[1]])}`}</>
              ) : metVorig && `Vorig jaar: ${vergelijkPeriode(telling, jaar - 1, maand)}`}
            </p>
            {/* 2xs: kolomkoppen, twaalf maanden naast elkaar */}
            <div className={cn('mt-2 hidden items-center gap-x-4 text-2xs text-slate-500 sm:grid', KOLOMMEN)} aria-hidden="true">
              <span />
              <span className="grid grid-cols-12 gap-0.5 text-center">{MAAND_KORT.map((m) => <span key={m}>{m}</span>)}</span>
              <span className="text-right">{jaar}</span>
              {metVorig && <span className="text-right">{jaar - 1}</span>}
            </div>
          </div>
          <ul className="px-2 pb-2" onPointerLeave={() => setGewezen(null)}>
            {zichtbaar.map((b) => {
              const aan = b.id === gekozen;
              return (
                <li key={b.id}>
                  <Pressable
                    onClick={() => onKies(b.id)}
                    aria-pressed={aan}
                    className={cn('grid min-h-11 w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 gap-y-1.5 rounded-xl px-3 py-1.5 hover:bg-surface-soft-hover sm:pointer-fine:min-h-9', KOLOMMEN, aan && 'bg-slate-100/60')}
                  >
                    <span className="truncate text-body-sm font-semibold text-slate-900">{b.label}</span>
                    <span className="order-last col-span-3 grid grid-cols-12 gap-0.5 sm:order-none sm:col-span-1" aria-hidden="true">
                      {b.maanden.map((u, m) => (
                        <span key={m} className="min-w-0" onPointerEnter={(e) => { if (e.pointerType === 'mouse') setGewezen([b.id, m]); }}>
                          {/* Een maand die nog moet komen blijft leeg; een maand zonder uren is een grijs vakje. */}
                          <i className={cn('block h-5 rounded', maand !== undefined && maand !== m && 'opacity-40', m > nu ? 'border border-dashed border-hairline' : 'bg-surface-muted')} style={u > 0 ? { background: tint(u / top) } : undefined} />
                          {/* 2xs: de uren onder elk vakje, twaalf naast elkaar op een telefoon */}
                          {aan && <span className="mt-0.5 block text-center text-2xs not-italic text-slate-700">{u > 0 ? kortUren(u).replace(/\s?u$/, '') : ' '}</span>}
                        </span>
                      ))}
                    </span>
                    <span className="text-right text-body-sm font-semibold tabular-nums text-slate-900">{kortUren(b.uren)}</span>
                    {metVorig && <span className="text-right text-xs tabular-nums text-slate-500"><span className="sm:sr-only">{jaar - 1}: </span>{kortUren(b.toen)}</span>}
                    <span className="sr-only">{voorlezen(b)}</span>
                  </Pressable>
                </li>
              );
            })}
          </ul>
          <ToonMeer getoond={zichtbaar.length} totaal={bussen.length} volgende={bussen.length - zichtbaar.length} onMeer={() => setAlles(true)} />
        </>
      )}
    </Card>
  );
}
