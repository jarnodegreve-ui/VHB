import { BellRing, CalendarPlus, HeartPulse, Info, LifeBuoy, LogOut, Moon, Smartphone } from 'lucide-react';
import { Card, CardHeader } from '../components/Card';
import { PageHeader, PageShell } from '../components/ui';
import { Badge, Button, Chip, Switch } from '../components/primitives';
import type { WerkVoorkeurenBij } from '../app/useSessie';
import { BUILD_INFO } from '../lib/appVersion';
import { formatTijdstip } from '../lib/format';
import { ROL_LABEL, type User, type View } from '../types';
import { OnderhoudBeheer } from './instellingen/OnderhoudBeheer';
import { ToestellenSectie } from '../components/instellingen/ToestellenSectie';
import { BeveiligingSectie } from '../components/instellingen/BeveiligingSectie';
import { StartschermRij } from '../components/instellingen/StartschermRij';
import { OnderbalkRij } from '../components/instellingen/OnderbalkRij';
import { MeldingssoortenRijen } from '../components/instellingen/MeldingssoortenRijen';
import { Rij } from '../components/instellingen/Rij';

export { BeveiligingSectie };

export function InstellingenView({
  user,
  theme,
  onToggleTheme,
  pushBeschikbaar,
  pushEnabled,
  onTogglePush,
  onChangePassword,
  onAgenda,
  onProbleem,
  onLogout,
  onNavigate,
  onVoorkeuren,
}: {
  user: User;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  pushBeschikbaar: boolean;
  pushEnabled: boolean;
  onTogglePush: () => void;
  onChangePassword: () => void;
  onAgenda: () => void;
  onProbleem: () => void;
  onLogout: () => void;
  onNavigate: (view: View) => void;
  /** Voorkeuren in de sessie bijwerken (useSessie): de eigen onderbalk. */
  onVoorkeuren?: WerkVoorkeurenBij;
}) {
  const rolLabel = ROL_LABEL[user.role];
  const isAdmin = user.role === 'admin';
  return (
    <PageShell>
      <PageHeader title="Instellingen" description="Weergave, meldingen, account, beveiliging en koppelingen." />

      <Card>
        <CardHeader title="Weergave" />
        <div className="mt-4">
          <Rij
            icoon={<Moon size={16} />}
            titel="Donkere modus"
            uitleg={theme === 'dark' ? 'Aan, het portaal gebruikt het donkere thema op dit toestel.' : 'Uit, het portaal gebruikt het lichte thema op dit toestel.'}
            rechts={<Switch checked={theme === 'dark'} onChange={onToggleTheme} label="Donkere modus" />}
          />
          <StartschermRij user={user} />
          {isAdmin && onVoorkeuren && <OnderbalkRij user={user} onVoorkeuren={onVoorkeuren} />}
        </div>
      </Card>

      <Card>
        <CardHeader title="Meldingen" />
        <div className="mt-4">
          <Rij
            icoon={<BellRing size={16} />}
            titel="Pushmeldingen"
            uitleg={pushBeschikbaar
              ? 'Een seintje op dit toestel bij planning, verlof en dienstruil. Werkt alleen als het portaal op je beginscherm staat.'
              : 'Niet beschikbaar op dit toestel of in deze browser. Zet het portaal op je beginscherm om meldingen te kunnen ontvangen.'}
            rechts={<Switch checked={pushEnabled} onChange={onTogglePush} label="Pushmeldingen" disabled={!pushBeschikbaar} />}
          />
          <MeldingssoortenRijen user={user} />
        </div>
      </Card>

      <Card>
        <CardHeader title="Account" aside={<Badge tone="oker">{rolLabel}</Badge>} />
        <div className="mt-4">
          <Rij
            icoon={<CalendarPlus size={16} />}
            titel="Agenda-koppeling"
            uitleg="Abonneer je agenda op je rooster of download je diensten als agendabestand."
            rechts={<Button variant="secondary" size="sm" onClick={onAgenda}>Koppelen</Button>}
          />
        </div>
      </Card>

      <BeveiligingSectie user={user} onChangePassword={onChangePassword} />

      <ToestellenSectie />

      {isAdmin && (
        <Card>
          <CardHeader title="Beheer" description="Instellingen die voor iedereen gelden." />
          <div className="mt-4">
            <Rij
              icoon={<Smartphone size={16} />}
              titel="Toestel-goedkeuring"
              uitleg="Bepaal of een nieuw toestel eerst goedgekeurd moet worden voordat het toegang krijgt."
              rechts={<Button variant="secondary" size="sm" onClick={() => onNavigate('toestellen')}>Toestellen</Button>}
            />
            <OnderhoudBeheer />
            <Rij
              icoon={<HeartPulse size={16} />}
              titel="Systeemstatus"
              uitleg="Koppelingen, tabellen en foutmeldingen van het portaal."
              rechts={<Button variant="secondary" size="sm" onClick={() => onNavigate('beheer-debug')}>Bekijken</Button>}
            />
          </div>
        </Card>
      )}

      <Card>
        <CardHeader title="Hulp" />
        <div className="mt-4">
          <Rij
            icoon={<LifeBuoy size={16} />}
            titel="Meld een probleem"
            uitleg="Klopt er iets niet? Beschrijf het kort; het scherm waar je bent sturen we mee."
            rechts={<Button variant="secondary" size="sm" onClick={onProbleem}>Melden</Button>}
          />
          <Rij
            icoon={<Info size={16} />}
            titel={`Versie ${BUILD_INFO.version}`}
            uitleg={`Build ${BUILD_INFO.sha || 'lokaal'} · gebouwd op ${formatTijdstip(BUILD_INFO.builtAt)}.`}
            rechts={<Chip>{BUILD_INFO.sha || 'lokaal'}</Chip>}
          />
          <Rij
            icoon={<LogOut size={16} />}
            titel="Uitloggen"
            uitleg="Meld je af op dit toestel. Op een gedeeld toestel wissen we ook de offline-gegevens."
            rechts={<Button variant="danger" size="sm" onClick={onLogout}>Uitloggen</Button>}
          />
        </div>
      </Card>
    </PageShell>
  );
}
