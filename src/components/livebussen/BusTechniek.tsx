import { ChevronDown, ChevronRight, ShieldAlert, ShieldCheck, Wrench } from 'lucide-react';
import { useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { WERKTYPE_LABEL } from '../../../shared/techniek';
import { navigeer } from '../../app/router';
import { vandaagBrussel } from '../../lib/brussel';
import { keuringStand, laadBusTechniek, type BusTechniek as Stand, type TechniekGeheugen } from '../../lib/busTechniek';
import { formatShortDay } from '../../lib/format';
import { verminderdeBeweging } from '../../lib/motion';
import { cn } from '../../lib/ui';
import { useZelfLadend } from '../../lib/zelfLadend';
import { STAT_TONES, type StatTone } from '../ops';
import { Skeleton } from '../Skeleton';
import { Uitklap, uitklapChevron } from '../Uitklap';
import { Button, Chip, Pressable } from '../primitives';

const TEGEL = 'block w-full rounded-2xl bg-paper p-3 text-left ring-1 ring-hairline';

/** De inhoud van een tegel. Zonder `tekst` is ze nog aan het laden, op dezelfde hoogte. */
function Inhoud({ icoon, toon = 'slate', naam, tekst, pijl }: { icoon: ReactNode; toon?: StatTone; naam: string; tekst?: string; pijl?: ReactNode }) {
  return (
    <>
      <span className="flex items-center gap-2">
        <span aria-hidden="true" className={cn('inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg', STAT_TONES[toon])}>{icoon}</span>
        <span className="min-w-0 flex-1 truncate text-label">{naam}</span>
        {pijl}
      </span>
      <span className="mt-1.5 block min-h-[1.375rem] text-md font-semibold text-slate-900">
        {tekst ?? <Skeleton className="h-4 w-20 translate-y-1" />}
      </span>
    </>
  );
}

/**
 * De open defecten en de keuring van de opengeklapte bus, als twee tegels. De
 * lijst komt pas na een tik op *Defecten* (Jarno 30-12). Dit onderdeel staat er
 * alleen voor wie ze mag zien, en alleen zolang de bus open is: het laadt dan
 * zelf, met een geheugen van vijf minuten dat van het scherm is.
 *
 * Eigen tegels en geen `OpsStat`: die kapt "vervalt za 9 jan" af en vraagt altijd
 * een tweede regel. Een laadfout zegt dat, en toont nooit "Geen" of "In orde".
 */
export function BusTechniek({ bus, geheugen }: { bus: string; geheugen: RefObject<TechniekGeheugen> }) {
  // undefined = nog niet geladen, null = niet zeker welk voertuig dit is. Een
  // fout staat hier zelf bij: de hook zwijgt over een stille lading die mislukt
  // (bereik weg en terug), en dan bleef het laadvlak of een oude "Geen" staan.
  const [stand, setStand] = useState<Stand | null | 'fout' | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const vak = useRef<HTMLDivElement>(null);
  const lijst = useId();
  const zl = useZelfLadend(() => laadBusTechniek(geheugen.current, bus).then(setStand, () => setStand('fout')), { deps: [bus], focusRefresh: false });

  if (stand === null) return null;
  if (stand === 'fout') {
    return (
      <div role="status" className="mx-4 mb-4 flex min-h-20 max-lg:mx-3 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-2xl bg-paper p-3 text-body-sm text-slate-600 ring-1 ring-hairline">
        <p>Defecten en keuring konden niet laden.</p>
        <Button size="sm" onClick={() => { setStand(undefined); void zl.opnieuw(); }}>Opnieuw</Button>
      </div>
    );
  }

  const aantal = stand?.defecten.length ?? 0;
  const vandaag = vandaagBrussel();
  const keuring = stand ? keuringStand(stand.keuring, vandaag) : undefined;
  // Het jaar van de Belgische dag: op nieuwjaar om half een is het in wereldtijd nog het vorige.
  const anderJaar = (iso: string) => vandaagBrussel(new Date(iso)).slice(0, 4) !== vandaag.slice(0, 4);
  const wissel = () => {
    flushSync(() => setOpen(!open));
    if (!open) vak.current?.scrollIntoView({ block: 'nearest', behavior: verminderdeBeweging() ? 'auto' : 'smooth' });
  };
  const defecten = <Inhoud icoon={<Wrench size={16} />} toon={!stand ? 'slate' : aantal ? 'amber' : 'emerald'} naam="Defecten" tekst={!stand ? undefined : aantal ? `${aantal} open` : 'Geen'} pijl={aantal > 0 && <ChevronDown size={16} aria-hidden="true" className={uitklapChevron(open, 180, 'shrink-0 text-slate-400')} />} />;
  return (
    <div ref={vak} aria-busy={!stand || undefined} className="mx-4 mb-4 max-lg:mx-3 scroll-mb-[calc(var(--dock-h)+1.5rem+env(safe-area-inset-bottom))] scroll-mt-[calc(var(--sticky-top)+0.5rem)] md:scroll-mb-4 lg:scroll-my-3">
      <div className="grid grid-cols-2 gap-2">
        {aantal > 0 ? <Pressable onClick={wissel} aria-expanded={open} aria-controls={lijst} className={cn(TEGEL, 'tikbaar hover:bg-surface-soft-hover', open && 'ring-hairline-strong')}>{defecten}</Pressable> : <div className={TEGEL}>{defecten}</div>}
        <div className={TEGEL}><Inhoud icoon={keuring && keuring.toon !== 'emerald' ? <ShieldAlert size={16} /> : <ShieldCheck size={16} />} toon={keuring?.toon} naam="Keuring" tekst={keuring?.tekst} /></div>
      </div>
      {stand && aantal > 0 && (
        <Uitklap open={open} id={lijst} style={{ transition: 'none' }}>
          <div className="mt-2 divide-y divide-hairline-subtle overflow-hidden rounded-2xl bg-paper ring-1 ring-hairline">
            <ul aria-label="Open defecten" className="divide-y divide-hairline-subtle">
              {stand.defecten.map((d) => (
                <li key={d.id} className="px-3 py-2.5">
                  <p className="text-body-sm font-semibold text-slate-800 [overflow-wrap:anywhere]">{d.omschrijving}</p>
                  <p className="mt-1 flex items-center gap-2 text-xs text-slate-500"><Chip mono={false}>{WERKTYPE_LABEL[d.werktype]}</Chip>gemeld {formatShortDay(d.gemeldOp, anderJaar(d.gemeldOp))}</p>
                </li>
              ))}
            </ul>
            <Pressable onClick={() => navigeer('voertuigen', { params: [stand.id] })} className="tikbaar flex w-full items-center justify-between gap-2 px-3 py-2.5 text-body-sm font-semibold text-slate-700 hover:bg-surface-soft-hover">
              Open de fiche van deze bus <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-slate-400" />
            </Pressable>
          </div>
        </Uitklap>
      )}
    </div>
  );
}
