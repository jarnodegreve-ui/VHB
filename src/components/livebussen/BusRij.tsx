import { ArrowRight, Map as MapIcon } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { plaatsLeeftijd, stiptheid, type LiveBus } from '../../../shared/liveBussen';
import { aantal } from '../../lib/format';
import { busGegevens, minutenGeleden, vertragingTekst, type Eigen } from '../../lib/liveBussen';
import { cn } from '../../lib/ui';
import { ServiceChip } from '../ServiceChip';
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
  if (bus.vertrektOm) return <Badge kaal className="shrink-0 whitespace-nowrap">vertrekt {bus.vertrektOm}</Badge>;
  const tekst = vertragingTekst(bus.vertraging);
  if (!tekst) return null;
  const uitleg = bus.vertraging ? <span className="sr-only"> te {bus.vertraging > 0 ? 'laat' : 'vroeg'}</span> : null;
  return stiptheid(bus.vertraging) === 'op_tijd'
    ? <Badge kaal tone="emerald" className="shrink-0 whitespace-nowrap">{tekst}{uitleg}</Badge>
    : <Badge tone="amber" className="shrink-0 whitespace-nowrap">{tekst}{uitleg}</Badge>;
}

const titel = (b: LiveBus): ReactNode => {
  if (b.van && b.naar) return <>{b.van} <ArrowRight size={14} aria-hidden="true" className="inline-block align-[-0.125em] text-slate-400" /><span className="sr-only"> naar </span> {b.naar}</>;
  if (b.dienst) return `Dienst ${b.dienst}`;
  return b.dag === null ? 'Geen rit' : 'Bestemming onbekend';
};

/**
 * Een bus in de lijst van Live voertuigen. Eigen rij en geen `RecordRij`: het
 * busnummer, de vertraging naast de titel en de volgende rit zijn drie dingen
 * die allemaal meteen leesbaar moeten zijn; ze deelt wel de maten van het
 * rijrecept. Kennen we de bestemming niet, dan is de dienst de titel. Waar we
 * iets niet zeker weten staat dat er ("dienst onbekend"), nooit een gok.
 *
 * De gekozen bus staat open met haar gegevens. Dat klapt zonder beweging in de
 * hoogte: het scherm schuift in dezelfde tik naar de rij, en dan moet haar plaats
 * al kloppen. `kaartKnop`: staat de kaart niet ernaast maar erboven, dan staat er
 * een knop om ernaartoe te gaan; een tweede tik op de rij doet hetzelfde.
 * `extra` komt onder de gegevens van de open bus.
 */
export function BusRij({ bus, eigen, gekozen, kaartKnop, nuMs, onKies, extra }: {
  bus: LiveBus; eigen: Eigen | null; gekozen: boolean; kaartKnop: boolean; nuMs: number; onKies: (bus: string) => void; extra?: ReactNode;
}) {
  const oud = plaatsLeeftijd(bus.gemeten, nuMs) === 'oud';
  // Zonder bestemming is de dienst de titel, en staat hij er geen tweede keer.
  const dienstInTitel = Boolean(bus.dienst) && !(bus.van && bus.naar);
  const paneel = `live-bus-${bus.bus}-gegevens`;
  return (
    <li id={`live-bus-${bus.bus}`} className={cn('relative scroll-mb-[calc(var(--dock-h)+1.5rem+env(safe-area-inset-bottom))] scroll-mt-[calc(var(--sticky-top)+0.5rem)] md:scroll-mb-4 lg:scroll-my-0', gekozen && 'bg-slate-100/60')} aria-current={gekozen ? 'true' : undefined}>
      {eigen && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 bg-oker-500" />}
      <Pressable onClick={() => onKies(bus.bus)} aria-expanded={gekozen} aria-controls={paneel} className="tikbaar flex w-full items-start gap-3 px-4 py-3 hover:bg-surface-soft-hover">
        <BusNummer nummer={bus.bus} oud={oud} />
        <span className="min-w-0 flex-1">
          <span className="flex items-start justify-between gap-3">
            <span className="min-w-0 text-md font-semibold text-slate-900 [overflow-wrap:anywhere]">{titel(bus)}</span>
            <Stand bus={bus} />
          </span>
          {(bus.loop || bus.dienst) && (
            <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-body-sm text-slate-500">
              {dienstInTitel ? null : bus.dienst ? <><span className="sr-only">dienst</span><ServiceChip serviceNumber={bus.dienst} tone={eigen === 'dienst' ? 'oker' : 'slate'} /></> : <span>dienst onbekend</span>}
              {bus.loop && <span>loop <span className="font-mono">{bus.loop}</span></span>}
              {eigen && <span className="font-semibold text-oker-700">{eigen === 'dienst' ? 'jouw dienst' : 'jouw loop'}</span>}
            </span>
          )}
          {(bus.volgende || bus.laatsteRit) && (
            <span className="mt-1 block text-body-sm text-slate-500">
              {bus.volgende ? <>daarna <span className="font-semibold tabular-nums text-slate-800">{bus.volgende.vertrek}</span>{bus.volgende.naar ? ` naar ${bus.volgende.naar}` : ''}</> : 'laatste rit van deze loop'}
            </span>
          )}
          {oud && <span className="mt-1 block text-body-sm text-slate-500">plaats van {aantal(minutenGeleden(bus.gemeten, nuMs), 'minuut', 'minuten')} geleden</span>}
        </span>
      </Pressable>
      <Uitklap open={gekozen} id={paneel} style={{ transition: 'none' }}>
        <dl className="mx-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 border-t border-hairline pb-4 pt-3 text-body-sm">
          {busGegevens(bus).map(([naam, waarde]) => (
            <Fragment key={naam}>
              <dt className="text-slate-500">{naam}</dt>
              <dd className="font-semibold text-slate-800 [overflow-wrap:anywhere]">{waarde}</dd>
            </Fragment>
          ))}
        </dl>
        {gekozen && extra}
        {kaartKnop && <Button size="sm" icon={<MapIcon size={14} aria-hidden="true" />} onClick={() => onKies(bus.bus)} className="mx-4 mb-4">Toon op de kaart</Button>}
      </Uitklap>
    </li>
  );
}
