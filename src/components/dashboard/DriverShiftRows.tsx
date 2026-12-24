import { Fragment } from 'react';
import { Phone } from 'lucide-react';
import { formatTelefoon } from '../../../shared/tekst';
import { cn, telHref } from '../../lib/ui';
import { ServiceChip } from '../ServiceChip';

/** Rijenlijst voor de dienst-popups: naam + tijden links, dienst-chip rechts.
 *  Bewust zónder hover-highlight: deze rijen zijn niet klikbaar, en in de
 *  Beschikbaar-popup betekent diezelfde highlight "tik = bellen". */
/** Waar in zijn dag zit deze chauffeur: bezig · moet nog beginnen · klaar —
 *  of afwezig gemeld, uitgesplitst per soort zodat de kleur de toestand draagt. */
export type AftelTone = 'bezig' | 'straks' | 'klaar' | 'ziek' | 'verlof' | 'verlet';

/** Toon van de aftelling. Merk-oker blijft voorbehouden aan wie nú rijdt,
 *  zodat die kleur op het hele dashboard hetzelfde betekent; "over …" en
 *  "afgelopen" zijn bijschrift en blijven grijs (allebei slate-500 —
 *  slate-400 haalde op 11 px geen leesbaar contrast). De afwezig-tonen
 *  volgen de statuskleurtaal uit lib/statusColors: ziekte rose, verlof
 *  emerald, klein verlet blue — "verlof" en "over 1u" zijn zo ook op kleur
 *  te onderscheiden (komt-niet vs. komt-nog). */
const AFTEL_TOON: Record<AftelTone, string> = {
  bezig: 'text-oker-700',
  straks: 'text-slate-500',
  klaar: 'text-slate-500',
  ziek: 'text-rose-700',
  verlof: 'text-emerald-700',
  verlet: 'text-blue-700',
};

export function DriverShiftRows({ items, emptyText }: { items: { id: string; name: string; phone?: string; lines: string; segs: string[]; remaining?: string; remainingTone?: AftelTone }[]; emptyText: string }) {
  if (items.length === 0) {
    return <p className="px-3 py-6 text-center text-body-sm font-medium text-slate-500">{emptyText}</p>;
  }
  return (
    <ul className="space-y-0.5">
      {items.map((d) => (
        <li key={d.id} className="flex items-center gap-3 rounded-xl px-3 py-2">
          {/* Bel-icoon vóór de naam in een vaste kolom: achter de naam
              sprong het per naamlengte heen en weer (Jarno 04-09). Zonder
              nummer blijft de kolom leeg zodat de namen uitgelijnd blijven.
              Klein tel-doelwit met marge-compensatie zodat de rij niet
              hoger wordt (vraag Jarno 01-09). */}
          {d.phone ? (
            <a
              href={telHref(d.phone)}
              aria-label={`Bel ${d.name}`}
              title={formatTelefoon(d.phone)}
              className="-my-1.5 -ml-1.5 inline-flex h-8 w-8 shrink-0 items-center justify-center self-start rounded-lg text-slate-400 transition-colors hover:bg-surface-soft-hover hover:text-slate-900"
            >
              <Phone size={14} />
            </a>
          ) : (
            <span aria-hidden="true" className="-ml-1.5 h-8 w-8 shrink-0" />
          )}
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span className="truncate text-md font-semibold text-slate-800">{d.name}</span>
            </span>
            {/* Elk dienstblok als eigen element, met een stip ertussen en
                flex-wrap: bij één of twee blokken staat het op één regel zoals
                voorheen, bij drie wijkt het netjes uit naar een tweede regel
                in plaats van tegen de dienstchip te duwen. */}
            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-mono font-medium text-slate-500 tabular-nums">
              {d.segs.map((seg, i) => (
                <Fragment key={seg}>
                  {i > 0 && <span aria-hidden className="h-1 w-1 shrink-0 rounded-full bg-slate-300" />}
                  <span className="whitespace-nowrap">{seg}</span>
                </Fragment>
              ))}
            </span>
          </span>
          <span className="flex shrink-0 flex-col items-end gap-1">
            <ServiceChip serviceNumber={d.lines} />
            {/* Aftelling onder de dienstchip, rechts uitgelijnd. Ververst mee
                met de minuut-klok van het dashboard. Dit staat alleen op het
                planner/admin-scherm: PlannerDashboardWidgets rendert niet voor
                een chauffeur. */}
            {/* pr-2 spiegelt de RECHTER binnenmarge van ServiceChip. Zonder dat
                eindigt de aftelling 8 px verder naar rechts dan de cijfers ín
                de pil: de pilrand is een vorm, de tekst is de lijn waar je oog
                op afgaat, en die twee lagen dus niet gelijk.
                De -ml-2 heft de padding op in de breedteberekening: de kolom
                blijft even breed als voorheen, alleen de tekst schuift 8 px
                naar links. Zonder die compensatie gaat de ruimte van de
                dienstblokken af en wipt een dienst van drie delen naar een
                tweede regel (rijhoogte 59 → 75 px). Marges en geen transform:
                een extra compositing-laag geeft in Safari rasterrandjes. */}
            {d.remaining && (
              <span className={cn('-ml-2 whitespace-nowrap pr-2 text-xs font-mono font-semibold tabular-nums', AFTEL_TOON[d.remainingTone ?? 'bezig'])}>
                {d.remaining}
              </span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
