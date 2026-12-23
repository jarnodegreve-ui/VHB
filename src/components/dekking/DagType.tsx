import type { DayGap, DayTypeBron } from '../../../shared/coverageGaps';
import { formatDatumDMJ, formatShortDay } from '../../lib/format';
import { cn } from '../../lib/ui';
import { Badge } from '../primitives';

/** Uitleg bij het dag-type van een dag: waar komt het vandaan? */
const bronUitleg = (bron?: DayTypeBron): string | undefined => {
  if (!bron) return undefined;
  // Dekking op De Lijn-codes (11-10): een code in kolom B of de dagtypekalender
  // bevestigt de keuze van de dekkingskalender (`code`), of koos zelf een
  // lijst van dezelfde periode (soort 'dagtype').
  const bevestiging = 'code' in bron && bron.code
    ? ` De Lijn-dagtype ${bron.code} uit de planning geeft dezelfde periode.`
    : 'zonderLijst' in bron && bron.zonderLijst
      ? ` De Lijn-dagtype ${bron.zonderLijst.code} (${bron.zonderLijst.label.toLowerCase()}) uit de planning heeft in de dekking geen lijst, dus geldt de dekkingskalender.`
      : 'anders' in bron && bron.anders
        ? ` De Lijn-dagtype ${bron.anders.code} (${bron.anders.label.toLowerCase()}) uit de planning zegt een andere soort dag, de uitzondering gaat voor.`
        : '';
  switch (bron.soort) {
    case 'excel': return 'Dag-type komt uit de Excel-import (kolom B) en gaat vóór alle instellingen.';
    case 'uitzondering': return `Via de uitzondering ${formatDatumDMJ(bron.from)} t/m ${formatDatumDMJ(bron.to)} (Instellen → Uitzonderingen).${bevestiging}`;
    case 'periode': return `Via de weekdagperiode vanaf ${formatDatumDMJ(bron.vanaf)} (Instellen → Standaard per weekdag).${bevestiging}`;
    case 'basis': return `Via de basis-weekdagtoewijzing (Instellen → Standaard per weekdag).${bevestiging}`;
    case 'dagtype': return `Via De Lijn-dagtype ${bron.code} (${bron.label.toLowerCase()}) uit de planning: de lijst “${bron.naam}” van dezelfde periode, want de dekkingskalender gaf een andere.`;
    default: return undefined;
  }
};

type Props = {
  dag: DayGap;
  /** Staat de uitleg open? Het scherm onthoudt van welke dag. */
  open: boolean;
  onToggle: () => void;
};

/** Dag-type als badge; met een bekende herkomst klapt een tik de uitleg open.
 *  De opmerking van de herkenning (shared/dekkingHerkenning.ts) staat er
 *  altijd bij, zonder tik: een andere lijst dan voorspeld is nooit stil. Bij
 *  een herkende lijst valt de uitleg weg, want de herkomst beschrijft dan de
 *  voorspelde lijst en niet de lijst op de badge. */
export function DagType({ dag, open, onToggle }: Props) {
  const uitleg = dag.opmerking?.soort === 'herkend' ? undefined : bronUitleg(dag.bron);
  const tekst = 'max-w-[15rem] text-xs font-medium leading-snug text-slate-500';
  const badge = <Badge tone="slate" className={cn('capitalize', dag.dayType && 'text-slate-800')}>{dag.dayType || '—'}</Badge>;
  return (
    <>
      {uitleg ? (
        <>
          {/* Herkomst van het dag-type ("waarom is dit di/vrij?"):
              tik/klik op de badge klapt de uitleg inline uit, een
              title alleen zou op touch onzichtbaar zijn. -m-2/p-2 =
              hit-slop zodat het doel raakbaar blijft zonder de rij
              te laten groeien. */}
          {/* rauw: badge-als-knop met hit-slop (-m-2/p-2), geen knopvorm */}
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            aria-label={`Waarom is ${formatShortDay(dag.date)} een ${dag.dayType || 'dag zonder type'}?`}
            title={uitleg}
            className="ios-pressable -m-2 rounded-xl p-2 text-left"
          >
            {/* Typedag = informatie, geen status: neutrale chip, geen goud (tranche 3B, 23-09). */}
            {badge}
          </button>
          {open && <p className={cn('mt-1.5', tekst)}>{uitleg}</p>}
        </>
      ) : badge}
      {dag.opmerking && <p className={cn('mt-1.5', tekst)}>{dag.opmerking.tekst}</p>}
    </>
  );
}
