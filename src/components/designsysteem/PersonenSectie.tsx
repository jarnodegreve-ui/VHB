import { Avatar } from '../Avatar';
import { Sectie, Rij } from './Bouwstenen';

export function PersonenSectie() {
  return (
    <Sectie id="personen" titel="Personen" uitleg="Avatar met initialen en een vaste, gedempte tint per naam, zodat lijsten scanbaar worden zonder extra kleur. De ingelogde gebruiker in de topbar blijft goud.">
      <Rij label="Maten">
        <Avatar naam="Bart Peeters" size="sm" />
        <Avatar naam="Bart Peeters" size="md" />
        <Avatar naam="Bart Peeters" size="lg" />
      </Rij>
      <Rij label="Tinten">
        {['An Claes', 'Tom Wouters', 'Els Maes', 'Jef Janssens', 'Mia De Smet', 'Koen Vermeulen', 'Sara Willems', 'Dries Peeters'].map((naam) => (
          <span key={naam} className="inline-flex items-center gap-2 text-sm text-slate-700"><Avatar naam={naam} size="md" naamZichtbaar />{naam}</span>
        ))}
      </Rij>
    </Sectie>
  );
}
