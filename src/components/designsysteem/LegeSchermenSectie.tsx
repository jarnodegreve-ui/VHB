import { Plus } from 'lucide-react';
import { EmptyState, Foutkaart } from '../ui';
import { Button, MicroLabel } from '../primitives';
import { notify } from '../../lib/ui';
import { NietGevonden } from '../illustraties';
import { Sectie, ILLUSTRATIES } from './Bouwstenen';

async function probeerVoorbeeldOpnieuw() {
  await new Promise<void>((resolve) => setTimeout(resolve, 1200));
  notify('Voorbeeld opnieuw gecontroleerd.', 'success');
}

export function LegeSchermenSectie() {
  return (
    <Sectie id="illustraties" titel="Lege schermen & meldingen" uitleg="Duidelijke status. Een logische volgende stap.">
      <div className="grid grid-cols-2 gap-x-4 gap-y-6 py-4 sm:grid-cols-3 lg:grid-cols-5">
        {ILLUSTRATIES.map(({ naam, El }) => (
          <div key={naam} className="flex min-w-0 flex-col items-center gap-3 text-center">
            <El className="h-20 w-20" />
            <p className="text-body-sm font-medium text-slate-800">{naam}</p>
          </div>
        ))}
      </div>
      <div className="space-y-4 border-t border-hairline pt-5">
        <MicroLabel>In gebruik</MicroLabel>
        <div className="grid gap-4 lg:grid-cols-3">
          <EmptyState title="Nog geen omleidingen" message="Voeg een omleiding toe. Chauffeurs zien die op Mijn dag." action={<Button variant="primary" size="sm" icon={<Plus size={16} />} onClick={() => notify('Voorbeeld: hier voeg je een omleiding toe.', 'info')}>Omleiding toevoegen</Button>} />
          <EmptyState variant="klaar" title="Alles afgehandeld" message="Er staan geen aanvragen meer open." />
          <Foutkaart titel="De gele boek kon niet laden" boodschap="Probeer het over enkele ogenblikken opnieuw." onOpnieuw={probeerVoorbeeldOpnieuw} />
        </div>
      </div>
      <div className="space-y-3 pt-2">
        <p className="text-body-sm text-slate-500">Compacte meldingen</p>
        <Foutkaart compact boodschap="De vervaldata konden niet worden vernieuwd." onOpnieuw={probeerVoorbeeldOpnieuw} />
        <EmptyState compact illustratie={<NietGevonden />} title="Geen resultaten" message="Pas je zoekopdracht of filters aan." />
        <p className="text-body-sm text-slate-500">Lege sectie in een kaart (kaal: één stille regel)</p>
        <EmptyState kaal title="Nog geen importhistoriek" message="Na de eerste import verschijnt hier een historiek." />
      </div>
    </Sectie>
  );
}
