import { useState } from 'react';
import { PanelBottom } from 'lucide-react';
import { Button } from '../primitives';
import { routeVan } from '../../app/routes';
import type { WerkVoorkeurenBij } from '../../app/useSessie';
import { type User } from '../../types';
import { OnderbalkAanpassen, opsomming, useEigenOnderbalk } from '../../views/instellingen/OnderbalkAanpassen';
import { Rij } from './Rij';

// --- Onderbalk (users.dashboardvoorkeuren.onderbalk, alleen admin, 14-12) ---

export function OnderbalkRij({ user, onVoorkeuren }: { user: User; onVoorkeuren: WerkVoorkeurenBij }) {
  const [open, setOpen] = useState(false);
  const balk = useEigenOnderbalk(user, onVoorkeuren);
  const namen = ['Dashboard', ...balk.plekken.map((view) => routeVan(view).label), 'Meer'];
  return (
    <>
      <Rij
        icoon={<PanelBottom size={16} />}
        titel="Onderbalk"
        uitleg={`Onderaan je telefoon staan ${opsomming(namen)}. Je kiest zelf de schermen tussen Dashboard en Meer.`}
        rechts={<Button variant="secondary" size="sm" onClick={() => setOpen(true)}>Aanpassen</Button>}
      />
      <OnderbalkAanpassen
        open={open}
        onClose={() => { setOpen(false); void balk.bewaarNu(); }}
        user={user}
        plekken={balk.plekken}
        isStandaard={balk.isStandaard}
        onChange={balk.kies}
      />
    </>
  );
}
