import { ArrowRight, Map as MapIcon } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { plaatsLeeftijd, stiptheid, type LiveBus } from '../../../shared/liveBussen';
import { aantal } from '../../lib/format';
import { busGegevens, minutenGeleden, vertragingTekst, type Eigen } from '../../lib/liveBussen';
import { cn } from '../../lib/ui';
import { Badge, Button, Pressable } from '../primitives';
import { Uitklap } from '../Uitklap';

/** Het volledige busnummer, zoals het ook op de kaart staat. */
export function BusNummer({ nummer, oud, className }: { nummer: string; oud?: boolean; className?: string }) {
  return (
    <span className={cn('inline-flex shrink-0 rounded-md px-1.5 py-1 font-mono text-xs font-semibold leading-none ring-1 ring-hairline', oud ? 'bg-surface-muted text-slate-600' : 'bg-ink text-white', className)}>
      {nummer}
    </span>
  );
}

function Stand({ bus }: { bus: LiveBus }) {
  // Zonder puntje: grijs zegt het niets, en die plaats is nodig voor de loop.
  if (bus.vertrektOm) return <Badge kaal className="shrink-0 whitespace-nowrap [&>span]:hidden">vertrekt {bus.vertrektOm}</Badge>;
  const tekst = vertragingTekst(bus.vertraging);
  if (!tekst) return null;
  const uitleg = bus.vertraging ? <span className="sr-only"> te {bus.vertraging > 0 ? 'laat' : 'vroeg'}</span> : null;
  return stiptheid(bus.vertraging) === 'op_tijd'
    ? <Badge kaal tone="emerald" className="shrink-0 whitespace-nowrap">{tekst}{uitleg}</Badge>
    : <Badge tone="amber" className="shrink-0 whitespace-nowrap max-lg:py-0.5 max-lg:text-xs">{tekst}{uitleg}</Badge>;
}

/** De titel van een rij, en wat er rustiger naast staat. */
const titel = (b: LiveBus): [string, string | null] => {
  if (b.dienst) return [`Dienst ${b.dienst}`, b.loop && `loop ${b.loop}`];
  if (b.loop) return [`Loop ${b.loop}`, 'dienst onbekend'];
  return [b.dag === null ? 'Geen rit' : 'Dienst onbekend', null];
};

/**
 * Een bus in de lijst van Live voertuigen. Eigen rij en geen `RecordRij`: het
 * busnummer, de dienst met haar loop en de vertraging moeten alle drie meteen
 * leesbaar zijn; ze deelt wel de maten van het rijrecept. Waar we iets niet
 * zeker weten staat dat er ("dienst onbekend"), nooit een gok.
 *
 * De gekozen bus staat open, met bovenaan haar rit en wat erna komt (Jarno
 * 30-12: pas na een tik) en daaronder haar gegevens. Dat klapt zonder beweging in de
 * hoogte: het scherm schuift in dezelfde tik naar de rij, en dan moet haar plaats
 * al kloppen. `kaartKnop`: staat de kaart niet ernaast maar erboven, dan staat er
 * een knop om ernaartoe te gaan; een tweede tik op de rij doet hetzelfde.
 * `extra` komt onder de gegevens van de open bus.
 */
export function BusRij({ bus, eigen, gekozen, kaartKnop, nuMs, onKies, extra }: {
  bus: LiveBus; eigen: Eigen | null; gekozen: boolean; kaartKnop: boolean; nuMs: number; onKies: (bus: string) => void; extra?: ReactNode;
}) {
  const oud = plaatsLeeftijd(bus.gemeten, nuMs) === 'oud';
  const [naam, ernaast] = titel(bus);
  const paneel = `live-bus-${bus.bus}-gegevens`;
  return (
    <li id={`live-bus-${bus.bus}`} className={cn('relative scroll-mb-[calc(var(--dock-h)+1.5rem+env(safe-area-inset-bottom))] scroll-mt-[calc(var(--sticky-top)+0.5rem)] md:scroll-mb-4 lg:scroll-my-0', gekozen && 'bg-slate-100/60')} aria-current={gekozen ? 'true' : undefined}>
      {eigen && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 bg-oker-500" />}
      <Pressable onClick={() => onKies(bus.bus)} aria-expanded={gekozen} aria-controls={paneel} className="tikbaar flex w-full items-start gap-2.5 px-4 py-3 hover:bg-surface-soft-hover max-lg:min-h-11 max-lg:gap-2 max-lg:px-3 max-lg:py-2.5">
        <BusNummer nummer={bus.bus} oud={oud} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-1">
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-body-sm text-slate-500 [overflow-wrap:anywhere]">
              <span className="text-md font-semibold text-slate-900">{naam}</span>
              {ernaast && <span className="text-xs">{ernaast}</span>}
            </span>
            <Stand bus={bus} />
          </span>
          {eigen && <span className="mt-1 block text-body-sm font-semibold text-oker-700 max-lg:mt-0">{eigen === 'dienst' ? 'jouw dienst' : 'jouw loop'}</span>}
          {oud && <span className="mt-1 block text-body-sm text-slate-500 max-lg:mt-0">plaats van {aantal(minutenGeleden(bus.gemeten, nuMs), 'minuut', 'minuten')} geleden</span>}
        </span>
      </Pressable>
      <Uitklap open={gekozen} id={paneel} style={{ transition: 'none' }}>
        <div className="mx-4 space-y-1 border-t border-hairline pb-4 pt-3 text-body-sm text-slate-500 [overflow-wrap:anywhere] max-lg:mx-3">
          {bus.van && bus.naar && (
            <p className="text-md font-semibold text-slate-900">
              {bus.van} <ArrowRight size={14} aria-hidden="true" className="inline-block align-[-0.125em] text-slate-400" /><span className="sr-only"> naar </span> {bus.naar}
            </p>
          )}
          {bus.volgende
            ? <p>daarna <span className="font-semibold tabular-nums text-slate-800">{bus.volgende.vertrek}</span>{bus.volgende.naar && ` naar ${bus.volgende.naar}`}</p>
            : bus.laatsteRit && <p>laatste rit van deze loop</p>}
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 not-first:pt-2">
            {busGegevens(bus).map(([naam, waarde]) => (
              <Fragment key={naam}>
                <dt>{naam}</dt>
                <dd className="font-semibold text-slate-800">{waarde}</dd>
              </Fragment>
            ))}
          </dl>
        </div>
        {gekozen && extra}
        {kaartKnop && <Button size="sm" icon={<MapIcon size={14} aria-hidden="true" />} onClick={() => onKies(bus.bus)} className="mx-3 mb-4">Toon op de kaart</Button>}
      </Uitklap>
    </li>
  );
}
