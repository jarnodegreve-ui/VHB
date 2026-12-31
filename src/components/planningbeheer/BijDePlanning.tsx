import type { View } from '../../types';
import { routeVan } from '../../app/routes';
import { Card } from '../Card';
import { Rij } from '../instellingen/Rij';
import { Button } from '../primitives';

/** De schermen die bij de planning horen en niet in het menu staan (`ouder` in routes.tsx). */
const SCHERMEN = ['planning-matrix', 'planning-codes', 'dagtypekalender'] as const satisfies readonly View[];

/** Naam, uitleg en icoon komen uit de routetabel, zodat ze gelijk blijven aan de kop van het scherm zelf. */
export function BijDePlanning({ onNavigate }: { onNavigate: (view: View) => void }) {
  return (
    <Card padding="lg">
      {SCHERMEN.map((view) => {
        const { icoon: Icoon, label, omschrijving } = routeVan(view);
        return (
          <Rij
            key={view}
            icoon={<Icoon size={16} />}
            titel={label}
            uitleg={omschrijving}
            rechts={<Button variant="secondary" size="sm" aria-label={`${label} openen`} onClick={() => onNavigate(view)}>Openen</Button>}
          />
        );
      })}
    </Card>
  );
}
