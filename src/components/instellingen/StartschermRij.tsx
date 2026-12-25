import { useEffect, useState } from 'react';
import { Home } from 'lucide-react';
import { Select } from '../Field';
import { ROUTES } from '../../app/routes';
import { bewaarVoorkeurDeel } from '../../lib/dashboardVoorkeuren';
import { STARTSCHERMEN, onthoudStartschermLokaal, type Startscherm } from '../../lib/startscherm';
import { type User } from '../../types';
import { meldSchrijffout } from '../../lib/fouten';
import { Rij } from './Rij';

// --- Startscherm (users.dashboardvoorkeuren.startscherm) ---

/**
 * Waar de app opent (punt 15). Leeg = het oude gedrag: de laatst geopende
 * pagina, wat voor een chauffeur onvoorspelbaar aanvoelde. De keuze gaat naar
 * de server (deel-PATCH, raakt de tegelindeling niet) én naar de lokale kopie
 * die de router bij het opstarten leest (src/lib/startscherm.ts). Alleen de
 * schermen die de rol mag zien staan in de lijst (routetabel).
 */
export function StartschermRij({ user }: { user: User }) {
  const [keuze, setKeuze] = useState<Startscherm | ''>(user.dashboardVoorkeuren?.startscherm ?? '');
  const [bezig, setBezig] = useState(false);
  // Spiegelen op de waarde, niet op het gebruikersobject: de onderbalk
  // (14-12) werkt het profiel in de sessie bij, en dan zette deze spiegel de
  // keuze van bij het aanmelden terug over een keuze van daarnet.
  const startschermProfiel = user.dashboardVoorkeuren?.startscherm;
  useEffect(() => { onthoudStartschermLokaal(startschermProfiel ?? null); }, [startschermProfiel]);

  const opties = STARTSCHERMEN
    .map((view) => ROUTES.find((r) => r.view === view))
    .filter((r): r is NonNullable<typeof r> => !!r && r.rollen.includes(user.role));

  const kies = async (naar: Startscherm | '') => {
    const vorige = keuze;
    setKeuze(naar);
    onthoudStartschermLokaal(naar || null);
    setBezig(true);
    try {
      await bewaarVoorkeurDeel({ startscherm: naar || null });
    } catch (err) {
      setKeuze(vorige);
      onthoudStartschermLokaal(vorige || null);
      meldSchrijffout('Startscherm opslaan', err, () => void kies(naar));
    } finally {
      setBezig(false);
    }
  };

  return (
    <Rij
      icoon={<Home size={16} />}
      titel="Startscherm"
      uitleg={keuze
        ? `De app opent op ${opties.find((o) => o.view === keuze)?.label ?? keuze}, op elk toestel waar je aangemeld bent.`
        : 'De app opent op de pagina die je het laatst open had. Kies een vast scherm als je liever altijd op dezelfde plek begint.'}
      rechts={(
        <Select
          aria-label="Startscherm"
          value={keuze}
          disabled={bezig}
          className="min-w-[11rem]"
          onChange={(e) => { void kies(e.target.value as Startscherm | ''); }}
        >
          <option value="">Laatst geopend</option>
          {opties.map((o) => <option key={o.view} value={o.view}>{o.label}</option>)}
        </Select>
      )}
    />
  );
}
