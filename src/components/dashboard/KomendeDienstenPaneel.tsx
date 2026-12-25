import { Fragment } from 'react';
import { Calendar, Clock } from 'lucide-react';
import { formatShortDay } from '../../lib/format';
import { komendeDagNummers, komendeDagStukken, type KomendeDag } from '../../lib/komendeDiensten';
import type { View } from '../../types';
import { OpsPanel, OpsRow } from '../ops';
import { ServiceChip } from '../ServiceChip';

/**
 * Het paneel "Komende diensten" van het dashboard van de chauffeur: de
 * eerstvolgende dagen met een dienst, één rij per dag. Stond tot ronde 31I in
 * src/views/DashboardView.tsx.
 */
export function KomendeDienstenPaneel({ className, aside, komendeDagen, onNavigate }: {
  className: string;
  aside?: string;
  komendeDagen: KomendeDag[];
  onNavigate?: (view: View) => void;
}) {
  return (
    <OpsPanel
      className={className}
      icon={<Calendar size={16} />}
      title="Komende diensten"
      aside={aside}
      onSeeAll={onNavigate ? () => onNavigate('rooster') : undefined}
      seeAllLabel="Mijn rooster"
    >
      {komendeDagen.length === 0 ? (
        /* Neutrale lege staat: geen groen vlak voor een rusttoestand. */
        <div className="flex items-center gap-3 rounded-xl bg-surface-row px-4 py-3.5 ring-1 ring-hairline">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-500/12 text-slate-500">
            <Clock size={16} />
          </span>
          <div>
            <p className="text-md font-semibold text-slate-800">Geen komende diensten</p>
            <p className="text-xs font-normal text-slate-600">Er staat op dit moment niets ingepland.</p>
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          {/* Alleen de eerstvolgende dienst krijgt goud; de rest blijft
              neutraal — hooguit twee gouden accenten per scherm (naam in de
              groet + Vandaag-tegel), controle 05-09 nr. 20. */}
          {/* Eén rij per dag: de uren van alle delen op de tweede regel. Past
              die niet (twee tijdvakken zijn breder dan de rij op een telefoon
              van 375 of 360 px), dan loopt ze om tussen de stukken in plaats
              van de eindtijd af te kappen; een tijdvak zelf breekt nooit. */}
          {komendeDagen.map((dag, i) => (
            <Fragment key={dag.datum}>
              <OpsRow
                tone={i === 0 ? 'oker' : 'slate'}
                icon={<Calendar size={16} />}
                primary={formatShortDay(dag.datum)}
                secondary={(
                  <span className="block whitespace-normal">
                    {komendeDagStukken(dag).map((stuk, j) => (
                      <Fragment key={j}>{j > 0 && ' · '}<span className="whitespace-nowrap">{stuk}</span></Fragment>
                    ))}
                  </span>
                )}
                trailing={<ServiceChip serviceNumber={komendeDagNummers(dag)} tone={i === 0 ? 'oker' : 'slate'} />}
                onClick={() => onNavigate?.('rooster')}
              />
            </Fragment>
          ))}
        </div>
      )}
    </OpsPanel>
  );
}
