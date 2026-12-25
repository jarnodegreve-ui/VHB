import { Card, CardHeader } from '../Card';
import { Badge } from '../primitives';
import { InfoTip } from '../InfoTip';
import { Sectie, CARD_TONES, Rij } from './Bouwstenen';

export function KaartenSectie() {
  return (
    <Sectie id="kaarten" titel="Kaarten" uitleg="Card in acht tinten en vier paddings; CardHeader met eyebrow, titel, beschrijving en aside. Uitleg hoort in een InfoTip, niet als alinea in de kaart.">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {CARD_TONES.map((t) => (
          <Card key={t} tone={t} padding="sm">
            <CardHeader title={t} aside={<Badge tone="slate">aside</Badge>} className="flex-row items-baseline" />
            <p className="mt-1 text-sm text-slate-600">Kaartinhoud in tint {t}.</p>
          </Card>
        ))}
      </div>
      <Rij label="CardHeader">
        <Card padding="sm" className="w-full">
          <CardHeader eyebrow="Eyebrow" title="Titel met uitleg" description="Een beschrijving van één regel onder de titel." aside={<InfoTip label="Uitleg bij deze kaart">Zo ziet een InfoTip eruit: korte uitleg in een popover, geen alinea in de kaart.</InfoTip>} />
        </Card>
      </Rij>
    </Sectie>
  );
}
