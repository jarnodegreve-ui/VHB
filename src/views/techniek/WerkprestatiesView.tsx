import { useMemo } from 'react';
import type { User } from '../../types';
import { isStaf } from '../../types';
import { isTechnieker } from '../../../shared/toegang';
import { Dagboek } from '../../components/werkprestaties/Dagboek';
import { StafOverzicht } from '../../components/werkprestaties/StafOverzicht';

export { beginNaLaatsteTaak } from '../../components/werkprestaties/prestatie';

/**
 * Dagadministratie (fase A Access-migratie, 13-09): wat de garage per dag aan
 * welke bus deed, met werkcode en bestede uren (tblUtgevoerdeWerken). De
 * route en de API heten nog werkprestaties, dat is de naam van het record.
 *
 * Twee schermen achter één route (Jarno 18-09):
 * - technieker (ook een chauffeur met "Ook technieker"): een dagboek. Eén dag
 *   tegelijk, taken ingeven, terug naar vorige dagen bladeren en een eigen
 *   taak rechtzetten. Geen cijfers, geen periodelijst en geen rapport: die
 *   horen bij het opvolgen, niet bij het ingeven.
 * - staf: het volledige overzicht (periodes, filter per technieker, de drie
 *   Access-kruistabellen, sinds 30-12 onder Statistiek) over alle techniekers heen.
 */
export function WerkprestatiesView({ currentUser, users }: { currentUser: User; users: User[] }) {
  const staf = isStaf(currentUser.role);
  const techniekers = useMemo(
    () => users.filter((u) => (isTechnieker(u) || (staf && isStaf(u.role))) && u.isActive !== false).sort((a, b) => a.name.localeCompare(b.name, 'nl')),
    [users, staf],
  );
  return staf
    ? <StafOverzicht currentUser={currentUser} techniekers={techniekers} />
    : <Dagboek currentUser={currentUser} />;
}
