import { useEffect, useState } from 'react';
import { Clock, KeyRound, ShieldCheck, Users } from 'lucide-react';
import { Card, CardHeader } from '../Card';
import { ModalHeader } from '../ui';
import { Modal } from '../Modal';
import { Badge, Button, Chip, Switch } from '../primitives';
import { TweeStapsCode, TweeStapsInschrijving } from '../TweeStapsInschrijving';
import { apiJson } from '../../lib/api';
import { formatRelatief } from '../../lib/format';
import { isGedeeldToestel, zetGedeeldToestel } from '../../lib/inactiviteit';
import { leesTweeStapsStatus, type TweeStapsStatus } from '../../lib/tweeStaps';
import { schakelUit } from '../../lib/tweeStapsBeheer';
import { notify } from '../../lib/ui';
import { type User } from '../../types';
import { meldSchrijffout } from '../../lib/fouten';
import { Rij } from './Rij';

// --- Beveiliging (GET /api/me/beveiliging + Supabase MFA) ---
type Beveiliging = { staf: boolean; mfaVerplicht: boolean; aal: 'aal1' | 'aal2'; aanmeldingen: Array<{ at: string; action: string }> };

/**
 * Twee-stapsverificatie, gedeeld toestel en laatste aanmeldingen op één
 * rustige plek (verbeterronde 07-09, nrs. 5, 8 en 12). Toestellen en
 * sessies staat er als eigen kaart direct onder.
 */
export function BeveiligingSectie({ user, onChangePassword }: { user: User; onChangePassword: () => void }) {
  const staf = user.role === 'planner' || user.role === 'admin';
  const [info, setInfo] = useState<Beveiliging | null>(null);
  const [status, setStatus] = useState<TweeStapsStatus | null | undefined>(undefined);
  const [modal, setModal] = useState<'inschrijven' | 'uitschakelen' | null>(null);
  const [gedeeld, setGedeeld] = useState<boolean>(() => isGedeeldToestel());
  const [bezig, setBezig] = useState(false);

  const laad = async () => {
    // Vorm bewaken: een onverwacht antwoord (oude server, mock zonder route)
    // mag de hele pagina niet laten omvallen op `aanmeldingen.length`.
    try {
      const b = await apiJson<Beveiliging>('/api/me/beveiliging');
      setInfo(b && Array.isArray(b.aanmeldingen) ? b : null);
    } catch { setInfo(null); }
    if (staf) setStatus(await leesTweeStapsStatus());
  };
  useEffect(() => { void laad(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [user.id]);

  const tweeStapsAan = !!status?.factorId;
  const uitschakelen = async () => {
    if (!status?.factorId) return;
    setBezig(true);
    try {
      await schakelUit(status.factorId);
      notify('Twee-stapsverificatie staat uit.', 'success');
      setModal(null);
      await laad();
    } catch (err) {
      meldSchrijffout('Twee-stapsverificatie uitschakelen', err, () => void uitschakelen());
    } finally {
      setBezig(false);
    }
  };

  const tweeStapsUitleg = status === undefined
    ? 'Status ophalen…'
    : status === null
      ? 'Status kon niet gelezen worden. Vernieuw de pagina en probeer opnieuw.'
      : tweeStapsAan
        ? `Aan. Bij elke aanmelding vraagt het portaal naast je wachtwoord een code uit je authenticator-app.${info?.mfaVerplicht ? ' Verplicht voor planners en beheerders.' : ''}`
        : info?.mfaVerplicht
          ? 'Verplicht voor planners en beheerders, maar nog niet ingesteld op dit account.'
          : 'Uit. Voeg een code uit een authenticator-app toe aan je wachtwoord; een gestolen wachtwoord alleen is dan niet genoeg.';

  return (
    <>
      <Card>
        <CardHeader title="Beveiliging" description="Wachtwoord, twee-stapsverificatie en wie zich wanneer aanmeldde." />
        <div className="mt-4">
          <Rij
            icoon={<KeyRound size={16} />}
            titel="Wachtwoord"
            uitleg={user.email || 'Geen e-mailadres bekend.'}
            rechts={<Button variant="secondary" size="sm" onClick={onChangePassword}>Wijzigen</Button>}
          />
          {staf && (
            <Rij
              icoon={<ShieldCheck size={16} />}
              titel={(
                <span className="flex flex-wrap items-center gap-2">
                  Twee-stapsverificatie
                  {status !== undefined && status !== null && (tweeStapsAan ? <Badge tone="emerald" stil>Aan</Badge> : <Badge tone={info?.mfaVerplicht ? 'amber' : 'slate'} stil>Uit</Badge>)}
                </span>
              )}
              uitleg={tweeStapsUitleg}
              rechts={tweeStapsAan
                ? (info?.mfaVerplicht
                  ? <Chip tone="slate" mono={false}>Verplicht</Chip>
                  : <Button variant="secondary" size="sm" disabled={bezig} onClick={() => setModal('uitschakelen')}>Uitschakelen</Button>)
                : <Button variant={info?.mfaVerplicht ? 'primary' : 'secondary'} size="sm" disabled={status === undefined || status === null} onClick={() => setModal('inschrijven')}>Instellen</Button>}
            />
          )}
          <Rij
            icoon={<Users size={16} />}
            titel="Gedeeld toestel"
            uitleg={gedeeld
              ? 'Aan. Na een half uur zonder activiteit meldt het portaal je op dit toestel automatisch af.'
              : 'Uit. Zet dit aan op een toestel dat meerdere collega’s gebruiken, zoals de tablet in het lokaal.'}
            rechts={<Switch checked={gedeeld} onChange={() => { const naar = !gedeeld; setGedeeld(naar); zetGedeeldToestel(naar); }} label="Gedeeld toestel" />}
          />
          <Rij
            icoon={<Clock size={16} />}
            titel="Laatste aanmeldingen"
            uitleg={info === null
              ? 'Aanmeldingen konden niet geladen worden.'
              : info.aanmeldingen.length === 0
                ? 'Nog geen aanmeldingen geregistreerd.'
                : 'De recentste momenten waarop dit account zich aanmeldde of actief werd. Herken je er een niet, log dan overal uit en wijzig je wachtwoord.'}
            rechts={<span />}
          />
          {info && info.aanmeldingen.length > 0 && (
            <ul className="mt-1 grid gap-1 pl-11 text-sm text-slate-600 sm:grid-cols-2">
              {info.aanmeldingen.map((a) => (
                <li key={a.at} className="flex items-center gap-2">
                  <span className="text-slate-900">{formatRelatief(a.at)}</span>
                  <span className="text-micro">{a.action === 'Actief' ? 'actief' : 'aangemeld'}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>

      <Modal open={modal === 'inschrijven'} onClose={() => setModal(null)} maxWidth="sm" ariaLabel="Twee-stapsverificatie instellen">
        <ModalHeader title="Twee-stapsverificatie instellen" onClose={() => setModal(null)} />
        <div className="p-6">
          <TweeStapsInschrijving
            onAnnuleer={() => setModal(null)}
            onKlaar={() => {
              setModal(null);
              notify('Twee-stapsverificatie staat aan. Bij je volgende aanmelding vraagt het portaal de code.', 'success');
              void laad();
            }}
          />
        </div>
      </Modal>

      <Modal open={modal === 'uitschakelen'} onClose={() => setModal(null)} maxWidth="sm" ariaLabel="Twee-stapsverificatie uitschakelen">
        <ModalHeader title="Twee-stapsverificatie uitschakelen" description="Daarna is je wachtwoord weer de enige sleutel. Bevestig eerst met een code uit je app." onClose={() => setModal(null)} />
        <div className="p-6">
          {status?.factorId && status.huidig !== 'aal2'
            ? <TweeStapsCode factorId={status.factorId} annuleerLabel="Annuleren" onAnnuleer={() => setModal(null)} onKlaar={() => { void laad().then(() => void uitschakelen()); }} />
            : (
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setModal(null)} disabled={bezig}>Annuleren</Button>
                <Button variant="danger" onClick={() => { void uitschakelen(); }} disabled={bezig}>Uitschakelen</Button>
              </div>
            )}
        </div>
      </Modal>
    </>
  );
}
