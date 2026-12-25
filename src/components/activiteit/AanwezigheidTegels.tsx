import { type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../lib/ui';
import { Button } from '../primitives';
import { uitklapChevron } from '../Uitklap';
import { Popover, PopoverKop } from '../Popover';
import { Sheet } from '../Sheet';
import type { Aanwezigheid } from './useAanwezigheid';
import { dagKort } from './activiteitsdag';

/** Het keuzevlak van "Tijd op portaal": naam en uitleg, op elk formaat dezelfde. */
const KEUZE_LABEL = 'Wie telt mee in tijd op portaal';
const KEUZE_UITLEG = 'Vink uit wie niet meetelt, bijvoorbeeld een venster dat de hele dag openstaat. Dit bewaart op je account.';

/** De vier kengetallen boven de aanwezigheid: vlak, label, onderschrift. */
const TEGEL = 'relative min-w-0 rounded-xl bg-surface-soft p-3 ring-1 ring-hairline sm:p-4';
const TEGEL_LABEL = 'text-label inline-flex min-h-8 items-center gap-1.5 break-words sm:min-h-0';
/* slate-600: op het zachte tegelvlak haalt slate-500 maar 4,3:1 (axe, 20-09). */
const TEGEL_ONDER = 'mt-1 text-xs font-medium break-words text-slate-600';

export function AanwezigheidTegels({
  kpi, tijdWortel, keuzeOpen, tijdGroot, tijdKlein, isSm, setVlakOpen, setSheetOpen, tijdOnderschrift,
  vlakOpen, nietMee, kiesNietMee, keuzeLijst, sheetOpen, gekozenDag, vandaag,
}: Aanwezigheid['tegels']) {
  return (
    <>
      <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {([
          { label: 'Nu online', value: kpi.online, sub: 'op dit moment', live: true },
          { label: 'Vandaag', value: kpi.vandaag, sub: 'actieve gebruikers' },
          { label: 'Laatste 7 dagen', value: kpi.week, sub: 'unieke gebruikers' },
        ] as Array<{ label: string; value: number; sub: ReactNode; live?: boolean }>).map(({ label, value, sub, live }) => (
          <div key={label} className={TEGEL}>
            <dt className={TEGEL_LABEL}>
              {live && value > 0 && <span className="size-1.5 shrink-0 rounded-full bg-oker-500 vhb-nu" aria-hidden="true" />}
              {label}
            </dt>
            <dd className={cn('mt-2 text-stat break-words', live && value > 0 ? 'text-oker-700' : 'text-slate-900')}>{value}</dd>
            <dd className={TEGEL_ONDER}>{sub}</dd>
          </div>
        ))}
        {/* Tijd op portaal (15-12, vraag Jarno, in de plaats van "Buiten
            België"): de opgetelde tijd van de gekozen dag, dezelfde
            getallen als rechts in de rijen. De hele tegel opent de keuze
            wie meetelt; neutraal, want het is een gegeven en geen "nu". */}
        <div ref={tijdWortel} className={cn(TEGEL, 'transition-colors hover:bg-surface-soft-hover')}>
          {/* Het pijltje staat in de labelregel zelf (niet los in een hoek), zodat het binnen het vak van zijn regel blijft. */}
          <dt className={cn(TEGEL_LABEL, 'flex items-start justify-between')}>
            <span>Tijd op portaal</span>
            <ChevronDown size={16} className={uitklapChevron(keuzeOpen, 180, 'mt-px shrink-0 text-slate-400')} aria-hidden="true" />
          </dt>
          <dd className="mt-2 text-stat break-words text-slate-900">
            {tijdGroot}{' '}<span className="text-sm font-semibold tracking-normal text-slate-600">{tijdKlein}</span>
          </dd>
          <dd className={TEGEL_ONDER}>
            {/* rauw: uitgerekte knop over de hele tegel (after:inset-0); de tegel zelf is een dl-groep en kan geen button zijn */}
            <button
              type="button"
              onClick={() => (isSm ? setVlakOpen((v) => !v) : setSheetOpen(true))}
              aria-haspopup="dialog"
              aria-expanded={keuzeOpen}
              aria-label={`Tijd op portaal, ${tijdOnderschrift}. Kies wie meetelt`}
              className="cursor-pointer text-left font-medium after:absolute after:inset-0 after:rounded-xl"
            >
              {tijdOnderschrift}
            </button>
            {isSm && (
              <Popover open={vlakOpen} label={KEUZE_LABEL} breedte="lg">
                <PopoverKop
                  titel="Telt mee"
                  aside={nietMee.size > 0 ? <Button variant="ghost" size="sm" onClick={() => kiesNietMee(new Set())}>Iedereen</Button> : undefined}
                />
                <p className="px-3 pb-2 text-xs text-slate-500">{KEUZE_UITLEG}</p>
                <div className="max-h-72 overflow-y-auto">{keuzeLijst}</div>
              </Popover>
            )}
          </dd>
        </div>
      </dl>
      {!isSm && (
        <Sheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          title="Wie telt mee"
          subtitle={`Tijd op portaal, ${dagKort(gekozenDag, vandaag)}`}
          footer={nietMee.size > 0 ? <Button variant="secondary" full onClick={() => kiesNietMee(new Set())}>Iedereen telt mee</Button> : undefined}
        >
          <p className="pb-2 text-xs text-slate-500">{KEUZE_UITLEG}</p>
          {keuzeLijst}
        </Sheet>
      )}
    </>
  );
}
