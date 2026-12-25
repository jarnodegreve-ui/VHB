import { useEffect, useState } from 'react';
import { Bug } from 'lucide-react';
import { notify } from '../../lib/ui';
import { apiFetch, apiJson } from '../../lib/api';
import { Badge, Chip } from '../primitives';
import { Card, CardHeader } from '../Card';
import { InfoTip } from '../InfoTip';
import { FoutRijen } from './FoutRijen';
import type { FoutGroep, FoutStatus } from './foutGroep';
import { RELEASE } from '../../lib/appVersion';
import { formatMomentDMJ } from '../../lib/format';
import { meldSchrijffout } from '../../lib/fouten';
import { TableShell, Th } from '../TabelBasis';

// --- Fouten: gegroepeerd per oorzaak (GET /api/client-errors?groepeer=1) ---

type FoutenAntwoord = { groepen: FoutGroep[]; statusBeschikbaar: boolean };
export type PlatteFout = { id: string | number; createdAt: string; message: string; source?: string; url?: string; userId?: string };

export function FoutenSectie() {
  const [data, setData] = useState<FoutenAntwoord | null>(null);
  const [plat, setPlat] = useState<PlatteFout[] | null>(null);
  const [beschikbaar, setBeschikbaar] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const [bezig, setBezig] = useState<string | null>(null);

  const laad = async () => {
    try {
      const res = await apiFetch('/api/client-errors?groepeer=1');
      if (!res.ok) { setBeschikbaar(false); return; }
      const json = await res.json();
      if (json && Array.isArray(json.groepen)) {
        setData(json);
      } else if (Array.isArray(json)) {
        // Oudere server zonder groepering: de platte lijst als terugval.
        setPlat(json);
      }
    } catch {
      setBeschikbaar(false);
    }
  };
  useEffect(() => { void laad(); }, []);

  const zetStatus = async (groep: FoutGroep, status: FoutStatus) => {
    setBezig(groep.fingerprint);
    try {
      await apiJson('/api/client-errors/status', { method: 'POST', body: JSON.stringify({ fingerprint: groep.fingerprint, status, release: RELEASE }) });
      notify(status === 'opgelost' ? 'Gemarkeerd als opgelost, komt hij in een nieuwere release terug, dan heropent hij vanzelf.' : status === 'genegeerd' ? 'Genegeerd, blijft ook uit de weekmail.' : 'Heropend.', 'success');
      await laad();
    } catch (err) {
      meldSchrijffout('Status opslaan', err, () => void zetStatus(groep, status));
    } finally {
      setBezig(null);
    }
  };

  const groepen = data?.groepen ?? [];
  const openGroepen = groepen.filter((g) => g.status === 'open').length;

  return (
    <Card padding="lg">
      <CardHeader
        icon={<Bug size={16} />}
        title="Fouten"
        description="Gegroepeerd per oorzaak: dezelfde fout met andere getallen of id's is één rij. De gouden code is de referentie die de gebruiker op het foutscherm ziet."
        aside={(
          <>
            {groepen.length > 0 && <Badge tone={openGroepen > 0 ? 'amber' : 'emerald'} stil>{openGroepen} open</Badge>}
            <InfoTip label="Uitleg bij fouten" align="right">
              <p>Fouten die bij gebruikers in de browser optraden (crashes én fout-toasts) worden automatisch gerapporteerd, met release, scherm en de laatste tien stappen ervoor.</p>
              <p className="mt-2"><strong>Opgelost</strong> onthoudt de release; komt de fout in een nieuwere release terug, dan staat hij vanzelf weer open. <strong>Negeren</strong> haalt hem ook uit de weekmail.</p>
            </InfoTip>
          </>
        )}
      />
      <div className="mt-4 min-w-0">
        {!beschikbaar || (data === null && plat === null) ? (
          <p className="text-sm font-medium text-slate-500">Niet beschikbaar.</p>
        ) : plat !== null ? (
          plat.length === 0 ? (
            <p className="text-sm font-medium text-emerald-700">Geen fouten gerapporteerd.</p>
          ) : (
            <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {plat.slice(0, 25).map((e) => (
                <Card key={e.id} tone="muted" padding="sm" className="rounded-xl">
                  <div className="flex items-center justify-between gap-3">
                    <Badge tone="red" dot>{e.source || 'onbekend'}</Badge>
                    <span className="shrink-0 text-xs text-slate-500 tabular-nums">{formatMomentDMJ(e.createdAt)}</span>
                  </div>
                  <p className="mt-1.5 break-words text-xs font-medium text-slate-700">{e.message}</p>
                </Card>
              ))}
            </div>
          )
        ) : groepen.length === 0 ? (
          <p className="text-sm font-medium text-emerald-700">Geen fouten gerapporteerd.</p>
        ) : (
          <>
            {!data?.statusBeschikbaar && (
              <p className="mb-3 text-body-sm font-medium text-slate-500">
                Statussen bewaren vraagt de migratie <Chip>supabase/2026-09-06_client_errors_groepen.sql</Chip>; tot dan staat alles op Open.
              </p>
            )}
            <TableShell>
              <table className="w-full min-w-[46rem]">
                <thead className="[&_th]:border-b [&_th]:border-hairline">
                  <tr>
                    <Th className="w-8" />
                    <Th>Fout</Th>
                    <Th className="text-right">Aantal</Th>
                    <Th>Laatste</Th>
                    <Th>Releases</Th>
                    <Th>Status</Th>
                    <Th className="w-12" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {groepen.map((g) => {
                    const uit = open === g.fingerprint;
                    return (
                      <FoutRijen key={g.fingerprint} groep={g} uit={uit} onToggle={() => setOpen(uit ? null : g.fingerprint)} bezig={bezig === g.fingerprint} statusBeschikbaar={Boolean(data?.statusBeschikbaar)} onStatus={(st) => { void zetStatus(g, st); }} />
                    );
                  })}
                </tbody>
              </table>
            </TableShell>
          </>
        )}
      </div>
    </Card>
  );
}
