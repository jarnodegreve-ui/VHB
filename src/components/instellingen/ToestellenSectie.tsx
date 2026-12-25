import { useEffect, useState } from 'react';
import { LogOut, Monitor, Smartphone, Tablet } from 'lucide-react';
import { TOESTEL_STATUS } from '../../../shared/status';
import { Card, CardHeader } from '../Card';
import { ConfirmationModal } from '../ui';
import { Badge, Button, StatusBadge } from '../primitives';
import { ActieMenu } from '../ActieMenu';
import { apiJson } from '../../lib/api';
import { formatRelatief } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import { notify } from '../../lib/ui';
import { meldSchrijffout } from '../../lib/fouten';
import { Rij } from './Rij';

// --- Toestellen en sessies (GET /api/me/toestellen) ---
type EigenToestel = {
  id: string;
  naam: string;
  platform: string;
  kanaal: 'app' | 'browser' | null;
  status: 'approved' | 'pending' | 'revoked';
  aangemaakt: string;
  laatstGezien: string;
  ditToestel: boolean;
};
type ToestellenAntwoord = { beschikbaar: boolean; gateActief: boolean; toestellen: EigenToestel[] };

const toestelIcoon = (platform: string) =>
  /ipad|tablet/i.test(platform) ? <Tablet size={16} /> : /iphone|android|toestel/i.test(platform) ? <Smartphone size={16} /> : <Monitor size={16} />;

export function ToestellenSectie() {
  const [data, setData] = useState<ToestellenAntwoord | null>(null);
  const [fout, setFout] = useState(false);
  const [bezig, setBezig] = useState<string | null>(null);
  const [bevestigAnderen, setBevestigAnderen] = useState(false);

  const laad = async () => {
    try {
      setData(await apiJson<ToestellenAntwoord>('/api/me/toestellen'));
    } catch {
      setFout(true);
    }
  };
  useEffect(() => { void laad(); }, []);

  const uitloggen = async (t: EigenToestel) => {
    setBezig(t.id);
    try {
      await apiJson(`/api/me/toestellen/${t.id}/uitloggen`, { method: 'POST' });
      notify(`${t.naam} is uitgelogd.`, 'success');
      await laad();
    } catch (err) {
      meldSchrijffout(`${t.naam} uitloggen`, err);
    } finally {
      setBezig(null);
    }
  };

  const uitloggenAnderen = async () => {
    setBevestigAnderen(false);
    setBezig('anderen');
    try {
      // Toestel-kant (whitelist) én sessie-kant (Supabase): allebei, anders
      // blijft een ander tabblad met een geldig token gewoon doorwerken.
      const res = await apiJson<{ aantal: number }>('/api/me/toestellen/uitloggen-anderen', { method: 'POST' });
      const { error } = (await supabase?.auth.signOut({ scope: 'others' })) ?? { error: null };
      if (error) throw error;
      notify(res.aantal > 0 ? `Uitgelogd op ${res.aantal} ${res.aantal === 1 ? 'ander toestel' : 'andere toestellen'}.` : 'Alle andere sessies zijn beëindigd.', 'success');
      await laad();
    } catch (err) {
      meldSchrijffout('Uitloggen op andere toestellen', err);
    } finally {
      setBezig(null);
    }
  };

  const toestellen = data?.toestellen ?? [];
  const anderenActief = toestellen.filter((t) => !t.ditToestel && t.status !== 'revoked').length;
  const uitleg = !data
    ? ''
    : !data.beschikbaar
      ? 'Toestelregistratie staat uit op deze server; alleen de sessie op dit toestel is bekend.'
      : data.gateActief
        ? 'Toestellen waarop je bent aangemeld. Een toestel uitloggen beëindigt de aanmelding op dat toestel; daar meld je je daarna gewoon opnieuw aan.'
        : 'Toestel-goedkeuring staat uit, dus elk toestel wordt bij aanmelden meteen toegelaten; dit is wat er bekend is.';

  return (
    <Card>
      <CardHeader title="Toestellen en sessies" description={uitleg || undefined} />
      <div className="mt-4">
        {/* Eigen wrapper voor de rijen: zo blijft `last:border-b-0` van Rij
            werken naast het voetje (anders een dubbele haarlijn). */}
        <div>
        {fout ? (
          <p className="text-body-sm text-slate-500">Toestellen konden niet geladen worden.</p>
        ) : data === null ? (
          <p className="text-body-sm text-slate-500">Laden…</p>
        ) : toestellen.length === 0 ? (
          <p className="text-body-sm text-slate-500">Alleen de sessie op dit toestel is bekend.</p>
        ) : (
          toestellen.map((t) => {
            const ingetrokken = t.status === 'revoked';
            return (
              <Rij
                key={t.id}
                icoon={toestelIcoon(t.platform)}
                titel={(
                  <span className="flex flex-wrap items-center gap-2">
                    <span className={ingetrokken ? 'text-slate-500 line-through decoration-slate-300' : undefined}>{t.naam}</span>
                    {t.ditToestel && <Badge tone="oker" stil>Dit toestel</Badge>}
                    {t.status !== 'approved' && <StatusBadge status={t.status} map={TOESTEL_STATUS} stil />}
                  </span>
                )}
                uitleg={`${t.platform}${t.kanaal ? ` · ${t.kanaal === 'app' ? 'app op beginscherm' : 'browser'}` : ''} · laatst gezien ${formatRelatief(t.laatstGezien)}`}
                rechts={(
                  <ActieMenu
                    label={`Acties voor ${t.naam}`}
                    size="sm"
                    items={[{
                      label: t.ditToestel ? 'Dit toestel: gebruik Uitloggen hieronder' : ingetrokken ? 'Al uitgelogd' : 'Uitloggen',
                      icon: <LogOut size={16} />,
                      gevaarlijk: !t.ditToestel && !ingetrokken,
                      disabled: t.ditToestel || ingetrokken || bezig !== null,
                      onClick: () => { void uitloggen(t); },
                    }]}
                  />
                )}
              />
            );
          })
        )}
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-hairline-subtle pt-4">
          <p className="text-body-sm text-slate-500">Beëindigt ook sessies in andere browsers en tabbladen; dit toestel blijft aangemeld.</p>
          <Button variant="secondary" size="sm" icon={<LogOut size={14} />} disabled={bezig !== null || (data !== null && data.beschikbaar && anderenActief === 0 && toestellen.length > 0)} onClick={() => setBevestigAnderen(true)}>
            Uitloggen op alle andere toestellen
          </Button>
        </div>
      </div>
      <ConfirmationModal
        open={bevestigAnderen}
        onClose={() => setBevestigAnderen(false)}
        onConfirm={() => { void uitloggenAnderen(); }}
        title="Uitloggen op alle andere toestellen?"
        variant="warning"
        confirmText="Ja, uitloggen"
        message={anderenActief > 0
          ? `${anderenActief} ${anderenActief === 1 ? 'ander toestel wordt' : 'andere toestellen worden'} uitgelogd, plus alle andere open sessies. Dit toestel blijft aangemeld.`
          : 'Alle andere open sessies (andere browsers of tabbladen) worden beëindigd. Dit toestel blijft aangemeld.'}
      />
    </Card>
  );
}
