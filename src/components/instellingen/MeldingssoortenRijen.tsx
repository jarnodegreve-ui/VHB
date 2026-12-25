import { useState } from 'react';
import { Bell } from 'lucide-react';
import { MELDING_SOORT_LABEL, type MeldingSoort } from '../../../shared/meldingSoorten';
import { UITZETBARE_MELDING_SOORTEN } from '../../../shared/dashboardVoorkeuren';
import { Switch } from '../primitives';
import { bewaarVoorkeurDeel } from '../../lib/dashboardVoorkeuren';
import { type User } from '../../types';
import { meldSchrijffout } from '../../lib/fouten';
import { Rij } from './Rij';

// --- Meldingssoorten (users.dashboardvoorkeuren.meldingssoortenUit) ---

/**
 * Waarover wil je meldingen (punt 15): één schakelaar per soort, standaard
 * allemaal aan. Uitzetten filtert alleen het pushkanaal (api/_lib/push.ts); in
 * Meldingen blijft elke melding staan. 'systeem' (vervaldata van je eigen
 * attesten) is bewust niet uit te zetten en staat er niet tussen.
 */
export function MeldingssoortenRijen({ user }: { user: User }) {
  const [uit, setUit] = useState<ReadonlySet<MeldingSoort>>(() => new Set(user.dashboardVoorkeuren?.meldingssoortenUit ?? []));
  const [bezig, setBezig] = useState(false);

  const zet = async (soort: MeldingSoort, aan: boolean) => {
    const vorige = uit;
    const volgende = new Set(vorige);
    if (aan) volgende.delete(soort); else volgende.add(soort);
    setUit(volgende);
    setBezig(true);
    try {
      // Lege lijst = voorkeur wissen (null): "nooit iets uitgezet" en "alles
      // weer aan" zijn dan hetzelfde, ook voor soorten die later bijkomen.
      await bewaarVoorkeurDeel({ meldingssoortenUit: volgende.size ? [...volgende] : null });
    } catch (err) {
      setUit(vorige);
      meldSchrijffout('Meldingsvoorkeur opslaan', err, () => void zet(soort, aan));
    } finally {
      setBezig(false);
    }
  };

  return (
    <>
      <Rij
        icoon={<Bell size={16} />}
        titel="Waarover wil je meldingen"
        uitleg="Zet een soort uit en je krijgt er geen seintje meer van; onder Meldingen blijft alles staan. Systeemmeldingen, zoals een attest dat verloopt, komen altijd."
        rechts={<span />}
      />
      <ul className="grid gap-y-2 pl-11 pb-3.5 sm:grid-cols-2 sm:gap-x-6" aria-label="Meldingssoorten">
        {UITZETBARE_MELDING_SOORTEN.map((soort) => (
          <li key={soort} className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium text-slate-700">{MELDING_SOORT_LABEL[soort]}</span>
            <Switch checked={!uit.has(soort)} disabled={bezig} onChange={(aan) => { void zet(soort, aan); }} label={`Meldingen over ${MELDING_SOORT_LABEL[soort].toLowerCase()}`} />
          </li>
        ))}
      </ul>
    </>
  );
}
