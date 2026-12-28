import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LIVE_VERVERS_MS, type LiveBus, type LiveBussenAntwoord } from '../../shared/liveBussen';
import { BusRij } from '../components/livebussen/BusRij';
import { Callout } from '../components/Callout';
import { Skeleton } from '../components/Skeleton';
import { LijstKaart } from '../components/RecordRij';
import { EmptyState, Foutkaart, PageHeader, PageShell } from '../components/ui';
import { apiJson } from '../lib/api';
import { formatSyncedTime } from '../lib/format';
import { eigenRit, nieuwsteStand, schermStaat, sorteerBussen, tellingTekst, verdeelOpLeeftijd } from '../lib/liveBussen';
import { startRustigePoll } from '../lib/rustigePoll';
import { useZelfLadend } from '../lib/zelfLadend';
import type { Shift, User } from '../types';

/**
 * Live bussen (28-12): waar de eigen bussen nu rijden, voor iedereen op het
 * portaal. De lijst draagt alle informatie. Er staat nergens een naam: wie een
 * dienst rijdt zoek je op in de planning. Uitleg: docs/regels/live-bussen.md.
 *
 * Er wordt niets bewaard, ook niet in het geheugen van het scherm: een plaats
 * van een kwartier geleden zegt niets.
 */
export function LiveBussenView({ currentUser, shifts }: { currentUser: User; shifts: Shift[] }) {
  // De stand met het moment waarop ze op dit toestel binnenkwam: samen met het
  // uur van de server geeft dat het juiste uur, ook op een toestel dat voorloopt.
  const [binnen, setBinnen] = useState<{ stand: LiveBussenAntwoord; op: number } | null>(null);
  const [gekozen, setGekozen] = useState<string | null>(null);
  const [, tik] = useState(0);
  const bezig = useRef(false);

  const zl = useZelfLadend(async () => {
    bezig.current = true;
    try {
      const nieuw = await apiJson<LiveBussenAntwoord>('/api/live-bussen');
      setBinnen((vorig) => ({ stand: nieuwsteStand(vorig?.stand ?? null, nieuw), op: Date.now() }));
    } finally {
      bezig.current = false;
    }
  }, { boodschap: 'De plaats van de bussen kon niet laden.', focusRefresh: false });

  // Elke 20 seconden, alleen zolang het scherm in beeld is. De eerste oproep
  // van de poll valt samen met de eerste laad en doet dus niets.
  const { ververs, online } = zl;
  const onlineRef = useRef(online);
  onlineRef.current = online;
  useEffect(() => {
    let eerste = true;
    return startRustigePoll(() => {
      if (eerste) { eerste = false; return; }
      // Ook zonder nieuw antwoord worden de plaatsen op het scherm ouder.
      tik((n) => n + 1);
      if (onlineRef.current && !bezig.current) void ververs();
    }, { intervalMs: LIVE_VERVERS_MS, focusMinMs: LIVE_VERVERS_MS });
  }, [ververs]);

  const nuMs = binnen ? Date.parse(binnen.stand.nu) + Date.now() - binnen.op : 0;
  const staat = binnen ? schermStaat(binnen.stand, nuMs) : null;
  const { bussen, zonderPlaats } = binnen ? verdeelOpLeeftijd(binnen.stand, nuMs) : { bussen: [], zonderPlaats: [] };
  const mijnDiensten = useMemo(() => shifts.filter((s) => String(s.driverId) === String(currentUser.id)), [shifts, currentUser.id]);
  const eigen = (b: LiveBus) => eigenRit(b, mijnDiensten);
  const kies = useCallback((bus: string) => setGekozen((nu) => (nu === bus ? null : bus)), []);

  const metStand = staat === 'vers' || staat === 'oud';
  const om = formatSyncedTime(binnen?.stand.opgehaald ? Date.parse(binnen.stand.opgehaald) : null);

  return (
    <PageShell>
      <PageHeader
        view="live-bussen"
        title="Live bussen"
        description={metStand ? (
          <span className="inline-flex items-center gap-2">
            <span aria-hidden="true" className={staat === 'vers' ? 'h-2 w-2 shrink-0 rounded-full bg-emerald-500' : 'h-2 w-2 shrink-0 rounded-full bg-slate-400'} />
            <span>{tellingTekst(bussen)} · bijgewerkt om {om}</span>
          </span>
        ) : 'Waar onze bussen nu rijden.'}
      />

      {!binnen ? (
        zl.fout ? <Foutkaart boodschap={zl.fout} offline={!online} onOpnieuw={zl.opnieuw} bezig={zl.laden} /> : (
          <div className="space-y-3" role="status" aria-label="De bussen laden">
            {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-24 w-full rounded-2xl" />)}
          </div>
        )
      ) : staat === 'niet_gekoppeld' ? (
        <EmptyState title="Nog niet gekoppeld" message="Zodra de koppeling met De Lijn aan staat, zie je hier waar onze bussen rijden." />
      ) : staat === 'geen_antwoord' ? (
        <Foutkaart titel="Geen gegevens van De Lijn" boodschap="We krijgen nu niet te horen waar de bussen rijden. Het scherm probeert het vanzelf opnieuw." offline={!online} onOpnieuw={ververs} bezig={zl.verversen} />
      ) : (
        <div className="space-y-4">
          {staat === 'oud' && (
            <Callout tone="warning" compact role="status">
              {online ? 'Er komt nu niets nieuws binnen van De Lijn.' : 'Je hebt geen bereik.'} Dit is de stand van {om}.
            </Callout>
          )}
          {bussen.length === 0
            ? <EmptyState title="Er rijdt nu geen bus" message="Zodra een van onze bussen vertrekt, zie je hem hier." />
            : (
              <LijstKaart aria-label="Bussen">
                {sorteerBussen(bussen, eigen).map((b) => <BusRij key={b.bus} bus={b} eigen={eigen(b)} gekozen={gekozen === b.bus} nuMs={nuMs} onKies={kies} />)}
              </LijstKaart>
            )}
          <div className="space-y-1 text-body-sm text-slate-500">
            {zonderPlaats.length > 0 && <p>Zonder positie: <span className="font-mono text-xs">{zonderPlaats.join(' · ')}</span></p>}
            <p>Bron: De Lijn. Een positie kan tot een minuut oud zijn.</p>
          </div>
        </div>
      )}
    </PageShell>
  );
}
