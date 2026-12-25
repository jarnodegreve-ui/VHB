import { Bell, Bus, Check } from 'lucide-react';
import { Stat } from '../Stat';
import { OpsStat } from '../ops';
import { Sectie } from './Bouwstenen';

export function CijfersSectie() {
  return (
    <Sectie id="cijfers" titel="Cijfers" uitleg="Stat: het neutrale cijferblok (label, cijfer in text-stat, toelichting) voor een samenvatting of historiek. OpsStat: de cockpit-tegel met icoon en tint, in kpi-raster op de telefoon één kaart met rijen.">
      <div className="grid w-full gap-3 sm:grid-cols-4">
        <Stat label="Dagen" value={56} />
        <Stat label="Diensten" value="1 349" sub="in 56 dagen" />
        <Stat label="Langste dienst" value="10:35" mono sub="dienst 2607" />
        <Stat label="Verlopen" value={3} aandacht sub="nog in te vullen" />
      </div>
      <div className="kpi-raster grid w-full grid-cols-2 gap-3 sm:grid-cols-3">
        <OpsStat icon={<Bus size={16} />} tone="slate" label="Chauffeurs actief" value={7} sub="nu aan het rijden" />
        <OpsStat icon={<Bell size={16} />} tone="oker" label="Verlof" value={1} sub="wacht op een beslissing" />
        <OpsStat icon={<Check size={16} />} tone="blue" label="Beschikbaar" value={2} sub="vrij en inzetbaar" />
      </div>
    </Sectie>
  );
}
