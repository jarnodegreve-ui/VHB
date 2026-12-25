import { Trash2 } from 'lucide-react';
import { Button } from '../primitives';
import { Callout } from '../Callout';
import { Sectie } from './Bouwstenen';

export function CalloutSectie() {
  return (
    <Sectie id="meldingsvlak" titel="Callout" uitleg="Eén meldingsvlak in de inhoud: icoon, titel, tekst en één actie, in de vijf tinten van Card. Compact = één regel. Geen live-rol tenzij het vlak verschijnt door een actie.">
      <div className="w-full space-y-3">
        <Callout tone="warning" compact action={<Button variant="secondary" size="sm">Opnieuw</Button>}>Offline, wijzigingen komen niet door.</Callout>
        <Callout tone="danger" title="Gevarenzone" action={<Button variant="danger" size="sm" icon={<Trash2 size={14} />}>Planning wissen</Button>}>Wis alle actieve roosterregels uit het portaal.</Callout>
        <Callout tone="info" title="Nieuw in deze versie">Rapporten hebben nu een peildatum.</Callout>
        <Callout tone="success" compact>Import geslaagd, 1 349 diensten.</Callout>
        <Callout tone="accent" compact>Welkom terug, je volgende dienst is morgen om 05:12.</Callout>
      </div>
    </Sectie>
  );
}
