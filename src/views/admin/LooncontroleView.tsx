import { useState } from 'react';
import { Coins, Hash, Users } from 'lucide-react';
import type { User } from '../../types';
import type { Versheid } from '../../lib/zelfLadend';
import { useRouteParam } from '../../app/router';
import { schuifMaand, vandaagIso } from '../../lib/loon';
import { PageHeader, PageShell, VersheidRegel } from '../../components/ui';
import { Segmented } from '../../components/primitives';
import { MaandTab } from '../../components/looncontrole/MaandTab';
import { CodesTab } from '../../components/looncontrole/CodesTab';
import { MedewerkersTab } from '../../components/looncontrole/MedewerkersTab';

// src/views/admin/VerwijderBevestiging.test.tsx haalt CodesTab uit dit bestand.
export { CodesTab };

type Tab = 'maand' | 'codes' | 'medewerkers';

/**
 * Looncontrole (fase B Access-migratie, 13-09): per maand de stand van de
 * dagafsluitingen, de controle vóór de Easypay-export en de export zelf;
 * daarnaast het beheer van de looncodes (dienstnummer of afwezigheidscode →
 * Easypay-activiteit, typeprestatie, tiktijden) en de matricules van de
 * medewerkers. Vervangt de Easypay-keten in Access.
 */
export function LooncontroleView({ currentUser, onNavigate }: { currentUser: User; onNavigate?: (view: 'dagafsluiting', params?: string[]) => void }) {
  const [maandParam, zetMaandParam] = useRouteParam(0);
  const maand = maandParam && /^\d{4}-\d{2}$/.test(maandParam) ? maandParam : schuifMaand(vandaagIso().slice(0, 7), -1);
  const [tab, setTab] = useState<Tab>('maand');
  // De tabs laden elk hun eigen data; de versheidsregel staat toch op de
  // vaste plek (PageHeader-acties), de actieve tab meldt zijn staat omhoog.
  const [versheid, setVersheid] = useState<Versheid | null>(null);
  return (
    <PageShell breed>
      <PageHeader view="looncontrole" title="Looncontrole" actions={versheid ? <VersheidRegel {...versheid} /> : undefined} />
      <Segmented<Tab>
        label="Onderdeel"
        telefoon="vol"
        className="shrink-0"
        itemClassName="min-h-11 sm:pointer-fine:min-h-8"
        waarde={tab}
        opties={[
          { waarde: 'maand', label: <><Coins size={14} />Maand</> },
          { waarde: 'codes', label: <><Hash size={14} />Looncodes</> },
          { waarde: 'medewerkers', label: <><Users size={14} />Medewerkers</> },
        ]}
        onChange={setTab}
      />
      {tab === 'maand' && <MaandTab maand={maand} zetMaand={(m) => zetMaandParam(m)} isAdmin={currentUser.role === 'admin'} onNavigate={onNavigate} onVersheid={setVersheid} />}
      {tab === 'codes' && <CodesTab onVersheid={setVersheid} />}
      {tab === 'medewerkers' && <MedewerkersTab onVersheid={setVersheid} />}
    </PageShell>
  );
}
