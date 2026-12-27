import type { ReactNode } from 'react';
import { cn } from '../../lib/ui';
import { formatRelatief, WEEKDAY_SHORT_SUN } from '../../lib/format';
import { Avatar } from '../Avatar';
import type { Aanwezigheid } from './useAanwezigheid';
import { dagKort, moment } from './activiteitsdag';

export function AanwezigheidDagen({
  kpi, maxDaily, veertienDagen, setGekozenDag, setAlleBalken, setOmgezet, gekozenDag, vandaag, metPlaats,
  buitenlandPerDag, recentLogins, laadfout,
}: Aanwezigheid['dagen'] & { /** De Foutkaart als de aanmeldingen nooit geladen zijn. */ laadfout: ReactNode }) {
  return (
    <div className="mt-6 grid gap-6 lg:grid-cols-5">
      <div className="min-w-0 lg:col-span-3">
        <div className="mb-4">
          <h3 className="text-card-title">Actieve gebruikers per dag</h3>
          <p className="mt-1 text-xs text-slate-500">Laatste 14 dagen, tik een dag voor het verloop</p>
        </div>
        {/* Kolommen: elke dag een staaf met het aantal erboven; de dag
            die je kiest stuurt de tijdbalken eronder. De hoogste staaf
            gebruikt 80% van de hoogte, zodat er ruimte blijft voor de teller. */}
        <div className="flex h-36 items-end gap-1 sm:gap-1.5" role="group" aria-label={`Actieve gebruikers per dag, laatste 14 dagen: vandaag ${kpi.vandaag}, hoogste ${maxDaily}`}>
          {veertienDagen.map((d) => (
            // rauw: staaf-als-knop (kiest de dag van de tijdbalken), eigen layout
            <button
              key={d.day}
              type="button"
              onClick={() => { setGekozenDag(d.day); setAlleBalken(false); setOmgezet(new Set()); }}
              aria-pressed={d.day === gekozenDag}
              aria-label={`${dagKort(d.day, vandaag)}: ${d.count} actief${metPlaats && buitenlandPerDag.get(d.day) ? `, ${buitenlandPerDag.get(d.day)} buiten België` : ''}`}
              className="group flex h-full min-w-0 flex-1 cursor-pointer flex-col items-center justify-end gap-1 rounded-lg"
            >
              {/* 2xs: teller boven de dagstrip van de mini-grafiek */}
              <span className={cn('text-2xs font-semibold', d.day === gekozenDag ? 'text-slate-900' : 'text-slate-700')}>{d.count || ''}</span>
              <span
                className={cn(
                  'w-full rounded-t-md transition-colors',
                  // Gekozen dag = selectie: de keuzekleur (carbon, in donker lichtgrijs), geen goud.
                  d.day === gekozenDag ? 'bg-keuze' : d.count > 0 ? 'bg-slate-500 group-hover:bg-slate-700' : 'bg-surface-muted',
                )}
                style={{ height: d.count > 0 ? `${Math.max(6, Math.round((d.count / maxDaily) * 80))}%` : '3px' }}
                aria-hidden="true"
              />
            </button>
          ))}
        </div>
        <div className="mt-1.5 flex gap-1 sm:gap-1.5" aria-hidden="true">
          {veertienDagen.map((d) => (
            /* 2xs: daglabels van de mini-grafiek, 14 kolommen naast elkaar */
            <span key={d.day} className="flex min-w-0 flex-1 flex-col items-center gap-1">
              <span className={cn('w-full truncate text-center text-2xs font-medium', d.day === gekozenDag ? 'font-semibold text-slate-900' : 'text-slate-500')}>
                {d.day === vandaag ? 'nu' : WEEKDAY_SHORT_SUN[d.dow]}
              </span>
              {/* Amber stip: die dag kwam er iemand van buiten België. Elke
                  dag reserveert de hoogte, zodat de labels op één lijn blijven. */}
              <span className={cn('size-1 rounded-full', metPlaats && buitenlandPerDag.get(d.day) ? 'bg-amber-500' : 'bg-transparent')} />
            </span>
          ))}
        </div>
      </div>
      <div className="min-w-0 border-t border-hairline pt-5 lg:col-span-2 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
        <h3 className="mb-1 text-card-title">Recente aanmeldingen</h3>
        <p className="mb-3 text-xs text-slate-500">Alleen wie zich écht opnieuw moest aanmelden. Wie ingelogd blijft, telt mee in de aanwezigheid.</p>
        {/* Eigen scrollstrook: focusbaar en benoemd, zodat ze ook met het toetsenbord scrolt (axe).
            Onderaan vervaagt ze over de laatste 1,5 rem: een rij die
            doorloopt leest dan als "er is meer", niet als afgeknipt.
            De ondermarge (pb-6) is even hoog, dus aan het eind van
            het scrollen (en bij een korte lijst) staat de laatste rij
            volledig in beeld. */}
        {laadfout ?? <div className="max-h-48 space-y-0.5 overflow-y-auto pr-1 pb-6 [mask-image:linear-gradient(to_bottom,black_calc(100%_-_1.5rem),transparent)]" role="region" aria-label="Recente aanmeldingen" tabIndex={0}>
          {recentLogins.length === 0 ? (
            <p className="text-sm text-slate-500">Nog geen aanmeldingen in de laatste 30 dagen.</p>
          ) : recentLogins.map((e) => (
            <div key={e.id} className="flex items-start gap-3 rounded-lg px-2 py-2 hover:bg-surface-soft-hover">
              <Avatar naam={e.actorName} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold break-words text-slate-800">{e.actorName}</p>
                <p className="mt-0.5 text-xs font-medium text-slate-500"><time dateTime={e.createdAt} title={moment(e.createdAt)}>{formatRelatief(e.createdAt)}</time></p>
              </div>
            </div>
          ))}
        </div>}
      </div>
    </div>
  );
}
