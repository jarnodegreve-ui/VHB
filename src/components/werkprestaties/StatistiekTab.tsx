import { useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { Bus, ChevronDown, Clock, History, Home, Wrench, X } from 'lucide-react';
import { WERKCODE_LABEL, type Werkcode } from '../../../shared/techniek';
import { rekenWerk, type WerkKeuze } from '../../../shared/werkTelling';
import { aantal, formatDagMaand, formatGetal } from '../../lib/format';
import { laadWerkRapport, urenMetEenheid, vandaagIso, type WerkRapport } from '../../lib/techniek';
import { useZelfLadend, type Versheid } from '../../lib/zelfLadend';
import { Card } from '../Card';
import { OpsStat } from '../ops';
import { FilterChip, Pressable } from '../primitives';
import { Skeleton, SkeletonTile } from '../Skeleton';
import { Foutkaart } from '../ui';
import { Uitklap, uitklapChevron } from '../Uitklap';
import { Verwissel } from '../Verwissel';
import { BusRaster } from './BusRaster';
import { MaandGrafiek } from './MaandGrafiek';
import { RangKaart } from './RangKaart';
import { RapportTabellen } from './RapportTabellen';
import { aandeel, kortUren, maandNaam, verschilTekst, type StatistiekStand } from './statistiek';

const soortNaam = (soort: string) => WERKCODE_LABEL[soort as Werkcode] ?? soort;
const twee = (n: number) => String(n).padStart(2, '0');
const TEGELS = 'grid grid-cols-2 gap-3 lg:grid-cols-4';

/** Neutraal: goud staat alleen op de drukste of gekozen maand. De uitleg mag afbreken, twee tegels naast elkaar op een telefoon. */
const Tegel = (p: { icon: ReactNode; label: string; text: string; sub: string }) => <OpsStat tone="slate" subClassName="whitespace-normal" {...p} />;

/**
 * De statistiek van de garage-uren. De server telt één keer per jaar
 * (shared/werkTelling.ts), het filteren gebeurt hier. `versie` telt de eigen
 * wijzigingen van dit scherm: na een nieuwe prestatie laden de cijfers opnieuw.
 * `onVersheid` zet in de kop wanneer déze cijfers geladen zijn, niet de lijst.
 */
export function StatistiekTab({ stand, onStand, versie, onVersheid }: { stand: StatistiekStand; onStand: Dispatch<SetStateAction<StatistiekStand>>; versie: number; onVersheid: (v: Versheid) => void }) {
  const { jaar, keuze } = stand;
  // Alleen de cijfers van het gekozen jaar: nooit die van een ander jaar onder deze chip.
  const rapport = stand.rapport?.jaar === jaar ? stand.rapport : null;
  const zl = useZelfLadend(async () => {
    const om = performance.now();
    const nieuw = await laadWerkRapport(jaar);
    onStand((s) => (s.jaar === jaar && om >= s.om ? { ...s, rapport: nieuw, om } : s));
  }, { deps: [jaar, versie] });
  useEffect(() => onVersheid(zl.versheid), [zl.versheid, onVersheid]);

  const ditJaar = Number(vandaagIso().slice(0, 4));
  const zetKeuze = (deel: WerkKeuze) => onStand((s) => ({ ...s, keuze: { ...s.keuze, ...deel } }));
  const naamVan = (lijst: Array<{ id: string; label: string }>, id?: string) => lijst.find((x) => x.id === id)?.label;
  // Een keuze die na een verversing niet meer bestaat, houdt haar chip: zo kan ze altijd weg.
  const chips: Record<keyof WerkKeuze, string | undefined> | null = rapport && {
    bus: keuze.bus && (naamVan(rapport.telling.bussen, keuze.bus) ?? 'bus'),
    maand: keuze.maand === undefined ? undefined : maandNaam(keuze.maand),
    soort: keuze.soort && soortNaam(keuze.soort),
    wie: keuze.wie && (naamVan(rapport.telling.techniekers, keuze.wie) ?? 'technieker'),
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {[ditJaar, ditJaar - 1, ditJaar - 2].map((j) => (
          <FilterChip key={j} active={jaar === j} onClick={() => { if (j !== jaar) onStand((s) => ({ ...s, jaar: j, keuze: {} })); }}>{j}</FilterChip>
        ))}
        {chips && Object.entries(chips).map(([veld, naam]) => naam && (
          <FilterChip key={veld} active aria-pressed={undefined} aria-label={`Filter ${naam} wissen`} onClick={() => zetKeuze({ [veld]: undefined })}>{naam}<X size={14} aria-hidden="true" /></FilterChip>
        ))}
      </div>
      {zl.fout && <Foutkaart compact={rapport !== null} boodschap={zl.fout} offline={!zl.online} onOpnieuw={zl.opnieuw} bezig={zl.laden} />}
      {(rapport || !zl.fout) && (
        <Verwissel laden={!rapport} skelet={(
          <div className="space-y-4" role="status" aria-busy="true" aria-label="Statistiek wordt geladen">
            <div className={TEGELS}>{[0, 1, 2, 3].map((n) => <SkeletonTile key={n} />)}</div>
            <Skeleton className="h-72 rounded-3xl" />
          </div>
        )}>
          {rapport && <Inhoud rapport={rapport} keuze={keuze} zetKeuze={zetKeuze} />}
        </Verwissel>
      )}
    </div>
  );
}

function Inhoud({ rapport, keuze, zetKeuze }: { rapport: WerkRapport; keuze: WerkKeuze; zetKeuze: (deel: WerkKeuze) => void }) {
  const { jaar, telling } = rapport;
  const [tabellen, setTabellen] = useState(false);
  const c = rekenWerk(telling, keuze);
  /** Nog een tik op wat gekozen is, wist het. */
  const wissel = <K extends keyof WerkKeuze>(veld: K) => (waarde: WerkKeuze[K]) => zetKeuze({ [veld]: keuze[veld] === waarde ? undefined : waarde });
  const metUren = c.bussen.filter((b) => b.uren > 0);
  const eerste = metUren[0];

  return (
    <div className="space-y-4">
      <p role="status" className="sr-only">{kortUren(c.uren)} in {aantal(c.aantal, 'werk', 'werken')}</p>
      <div className={TEGELS}>
        <Tegel icon={<Clock size={16} />} label="Uren" text={kortUren(c.uren)} sub={verschilTekst(telling, jaar, c.uren, c.toen, keuze.maand)} />
        <Tegel icon={<Wrench size={16} />} label="Werken" text={formatGetal(c.aantal)} sub={c.aantal > 0 ? `${kortUren(c.uren / c.aantal)} per werk` : 'geen werk'} />
        {keuze.bus === undefined ? (
          <>
            <Tegel icon={<Bus size={16} />} label="Meeste uren" text={eerste?.label ?? '—'} sub={eerste ? `${kortUren(eerste.uren)}, gemiddeld ${kortUren((c.uren - c.zonderBus) / metUren.length)} per bus` : 'geen uren'} />
            <Tegel icon={<Home size={16} />} label="Zonder bus" text={kortUren(c.zonderBus)} sub={c.uren > 0 ? `${aandeel(c.zonderBus, c.uren)} van de uren` : 'geen uren'} />
          </>
        ) : (
          /* Bij één bus zeggen *Meeste uren* en *Zonder bus* niets meer. */
          <>
            <Tegel icon={<History size={16} />} label="Laatste werk" text={c.laatste ? formatDagMaand(`${jaar}-${twee(c.laatste.maand + 1)}-${twee(c.laatste.dag)}`) : '—'} sub={c.laatste ? c.laatste.soorten.map(soortNaam).join(' en ') : `geen werk in ${jaar}`} />
            <Tegel icon={<Wrench size={16} />} label="Vaakste soort" text={c.vaakst ? aandeel(c.vaakst.aantal, c.aantal) : '—'} sub={c.vaakst ? `${soortNaam(c.vaakst.soort)}, ${c.vaakst.aantal} van ${aantal(c.aantal, 'werk', 'werken')}` : 'geen werk'} />
          </>
        )}
      </div>
      {c.naVandaag.aantal > 0 && <p className="text-body-sm text-slate-600">Nog niet meegeteld: {aantal(c.naVandaag.aantal, 'werk', 'werken')} ({kortUren(c.naVandaag.uren)}) met een datum na vandaag.</p>}
      <MaandGrafiek telling={telling} cijfers={c} jaar={jaar} gekozen={keuze.maand} onKies={wissel('maand')} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start">
        <BusRaster telling={telling} bussen={c.bussen} jaar={jaar} gekozen={keuze.bus} maand={keuze.maand} onKies={wissel('bus')} />
        <div className="space-y-4">
          <RangKaart titel="Soort werk" rijen={c.soorten.map((r) => ({ ...r, label: soortNaam(r.id) }))} gekozen={keuze.soort} onKies={wissel('soort')} />
          <RangKaart titel="Technieker" rijen={c.techniekers} gekozen={keuze.wie} onKies={wissel('wie')} />
        </div>
      </div>
      <div>
        <Card padding="none">
          <Pressable onClick={() => setTabellen(!tabellen)} aria-expanded={tabellen} aria-controls="cijfers-als-tabel" className="flex w-full items-center justify-between gap-3 rounded-3xl px-5 py-4 hover:bg-surface-soft-hover">
            <span className="min-w-0">
              <span className="block text-card-title">Cijfers als tabel</span>
              <span className="mt-1 block text-body-sm text-slate-500">Heel {jaar}, zonder filter: {urenMetEenheid(rapport.totaalUren)} in {aantal(rapport.aantal, 'prestatie', 'prestaties')}.</span>
            </span>
            <ChevronDown size={18} aria-hidden="true" className={uitklapChevron(tabellen, 180, 'shrink-0 text-slate-400')} />
          </Pressable>
        </Card>
        <Uitklap open={tabellen} id="cijfers-als-tabel"><div className="pt-4"><RapportTabellen rapport={rapport} /></div></Uitklap>
      </div>
    </div>
  );
}
