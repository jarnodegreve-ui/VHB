import { MicroLabel } from '../primitives';
import { Sectie, FAMILIES, STAPPEN, SWATCH, Rij } from './Bouwstenen';

export function KleurSectie() {
  return (
    <Sectie id="kleur" titel="Kleur" uitleg="Warm goud (oker, anker 500) is het merk; amber is de waarschuwingskleur. In dark mode spiegelen de schalen: 50–300 worden transparante tinten, 700–900 lichte tekst.">
      <div className="space-y-3">
        {FAMILIES.map((fam) => (
          <div key={fam} className="grid grid-cols-[4.5rem_1fr] items-center gap-3">
            <MicroLabel>{fam}</MicroLabel>
            <div className="grid grid-cols-10 gap-1">
              {STAPPEN.map((stap) => (
                <div key={stap} className={`h-8 rounded-md ${SWATCH[fam][stap]}`} role="img" aria-label={`${fam}-${stap}`} />
              ))}
            </div>
          </div>
        ))}
      </div>
      <Rij label="Vlakken">
        <div className="h-8 w-24 rounded-md bg-paper ring-1 ring-rim" role="img" aria-label="bg-paper" />
        <div className="h-8 w-24 rounded-md bg-surface-muted" role="img" aria-label="bg-surface-muted" />
        <div className="h-8 w-24 rounded-md bg-ink" role="img" aria-label="bg-ink" />
        <div className="h-8 w-24 rounded-md bg-oker-500" role="img" aria-label="bg-oker-500" />
      </Rij>
      <Rij label="Tekst">
        <span className="text-slate-900">slate-900 kop</span>
        <span className="text-slate-600">slate-600 body</span>
        <span className="text-slate-500">slate-500 gedempt</span>
        <span className="text-oker-700">oker-700 accent</span>
        <span className="text-emerald-700">emerald-700</span>
        <span className="text-red-700">red-700</span>
        <span className="text-amber-700">amber-700</span>
      </Rij>
    </Sectie>
  );
}
