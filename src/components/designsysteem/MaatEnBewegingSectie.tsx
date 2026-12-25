import { Bus } from 'lucide-react';
import { DUR } from '../../lib/motion';
import { Sectie, Rij, RADII, ICOON_LADDER } from './Bouwstenen';

export function MaatEnBewegingSectie() {
  return (
    <Sectie id="maat" titel="Maat en beweging" uitleg="Radius-ladder md/lg/xl/2xl/3xl, iconen op 12/14/16/18/20/24 met lucide 1.75, drie duraties met één easing.">
      <Rij label="Radius">
        {RADII.map(([naam, klasse]) => (
          <div key={naam} className={`flex h-12 w-16 items-center justify-center bg-surface-muted text-micro ${klasse}`}>{naam}</div>
        ))}
      </Rij>
      <Rij label="Iconen">
        {ICOON_LADDER.map((maat) => (
          <span key={maat} className="flex flex-col items-center gap-1 text-slate-600">
            <Bus size={maat} />
            <span className="text-micro">{maat}</span>
          </span>
        ))}
      </Rij>
      <Rij label="Beweging">
        {(Object.keys(DUR) as Array<keyof typeof DUR>).map((naam) => (
          <span key={naam} className="group inline-flex items-center gap-2 rounded-lg bg-surface-muted px-3 py-1.5 text-xs font-semibold text-slate-600">
            <span
              className="h-2 w-2 rounded-full bg-oker-500 transition-transform group-hover:translate-x-3"
              style={{ transitionDuration: `${DUR[naam] * 1000}ms` }}
            />
            {naam} · {Math.round(DUR[naam] * 1000)} ms
          </span>
        ))}
      </Rij>
    </Sectie>
  );
}
