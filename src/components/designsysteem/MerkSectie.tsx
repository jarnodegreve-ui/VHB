import { BrandLogo } from '../BrandLogo';
import { BrandSpinner } from '../BrandSpinner';
import { Sectie, Rij } from './Bouwstenen';

export function MerkSectie() {
  return (
    <Sectie id="merk" titel="Merk" uitleg="Het VHB-logo (pakket VHB primary, 14-09) in zijn drie opmaken, altijd via BrandLogo (inline SVG, carbon uit het pakket, goud = het huisstijl-goud, hard in de component). Sizen op breedte. De laadstand laat een lichtband door de gouden streep trekken; BrandSpinner is dezelfde streep klein.">
      <Rij label="Primary">
        <BrandLogo className="w-56 h-auto" />
        <span className="rounded-xl bg-ink p-4"><BrandLogo tone="donker" className="w-56 h-auto" /></span>
      </Rij>
      <Rij label="Horizontaal">
        <BrandLogo variant="horizontaal" className="w-72 h-auto" />
        <span className="rounded-xl bg-ink p-4"><BrandLogo tone="donker" variant="horizontaal" className="w-72 h-auto" /></span>
      </Rij>
      <Rij label="Beeldmerk">
        <BrandLogo variant="beeldmerk" className="h-6 w-auto" />
        <BrandLogo variant="beeldmerk" className="h-12 w-auto" />
        <span className="rounded-xl bg-ink p-3"><BrandLogo tone="donker" variant="beeldmerk" className="h-12 w-auto" /></span>
      </Rij>
      <Rij label="Laadstand">
        <BrandLogo laden className="w-44 h-auto" />
        <BrandLogo laden variant="beeldmerk" className="h-8 w-auto" />
        <BrandSpinner size={16} />
        <BrandSpinner size={24} />
        <span className="rounded-xl bg-ink p-3"><BrandSpinner size={24} tone="donker" /></span>
      </Rij>
    </Sectie>
  );
}
