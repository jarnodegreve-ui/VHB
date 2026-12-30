import { useEffect, useRef, useState } from 'react';
import { Gauge, DownloadCloud, FlaskConical, Mail, Palette, Plus, Trash2, UploadCloud } from 'lucide-react';
import type { Service, Shift, User, View } from '../../types';
import { routeVan } from '../../app/routes';
import { cn, downloadBlob, notify } from '../../lib/ui';
import { Foutkaart, PageHeader, PageShell, VersheidRegel } from '../../components/ui';
import { useZelfLadend } from '../../lib/zelfLadend';
import { apiFetch, apiJson } from '../../lib/api';
import { Badge, Button, Chip } from '../../components/primitives';
import { Card, CardHeader } from '../../components/Card';
import { InfoTip } from '../../components/InfoTip';
import { ActieMenu } from '../../components/ActieMenu';
import type { SchemaStatus } from '../../components/systeemstatus/schemaStatus';
import { getServiceWorkerVersion } from '../../lib/appVersion';
import { isoDate } from '../../lib/availability';
import { formatDatumDMJ } from '../../lib/format';
import { OcpiCard } from './OcpiCard';
import { HerstelPlanModal } from '../../components/HerstelPlanModal';
import type { HerstelPlan } from '../../../shared/herstelPlan';
import { herstelVerzending, type HerstelBestand } from '../../lib/herstelBestand';
import { meldSchrijffout, schrijffout } from '../../lib/fouten';
import { vandaagBrussel } from '../../lib/brussel';
import { FoutenSectie, type PlatteFout } from '../../components/systeemstatus/FoutenSectie';
import { VersieKaart } from '../../components/systeemstatus/VersieKaart';
import { SysteemKaarten } from '../../components/systeemstatus/SysteemKaarten';
import { Rij } from '../../components/instellingen/Rij';

const COLLECTION_LABELS: Record<string, string> = {
  users: 'Gebruikers',
  planning: 'Planning (diensten)',
  dienstregelingen: 'Dienstregelingversies',
  services: 'Dienstoverzicht',
  diversions: 'Omleidingen',
  updates: 'Updates',
  leave: 'Verlofaanvragen',
  swaps: 'Dienstruilen',
  planningCodes: 'Planningscodes',
  planningMatrixRows: 'Planning-matrix',
  coverageExpectations: 'Dekkingsverwachtingen',
};

const TEST_SHIFT_ID_PREFIX = 'test-shift-';

const leesSchemaStatus = async (): Promise<SchemaStatus> => {
  try {
    const response = await apiFetch('/api/health/schema');
    if (!response.ok) return { fout: `HTTP ${response.status}` };
    const data = await response.json();
    if (!data || typeof data !== 'object' || !data.migraties) return { fout: 'onverwacht antwoord' };
    return { ok: Boolean(data.ok), probes: data.probes ?? [], migraties: data.migraties };
  } catch {
    return { fout: 'geen antwoord' };
  }
};

// --- Laadtijd bij gebruikers (ronde 3, 19-09) ---
// De prestatiebewaking (src/lib/monitoring.ts) meldt een sessie alleen als ze
// bóven de drempel zit (LCP > 4 s of INP > 300 ms op Mijn dag, één keer per
// sessie). Dit blok telt die meldingen per dag over de laatste 14 dagen, zodat
// "het voelt trager" een getal wordt en een verbetering (regio, boot) zichtbaar
// is. Bron = de platte foutenlijst (laatste 100 rapporten); staan er veel
// andere fouten tussen, dan dekt de lijst minder dagen en zegt de voetregel dat.
const PRESTATIE_DAGEN = 14;
function PrestatieTrend() {
  const [rijen, setRijen] = useState<PlatteFout[] | null>(null);
  useEffect(() => {
    let weg = false;
    void (async () => {
      try {
        const json = await apiJson<unknown>('/api/client-errors');
        if (!weg && Array.isArray(json)) setRijen(json as PlatteFout[]);
      } catch {
        if (!weg) setRijen([]);
      }
    })();
    return () => { weg = true; };
  }, []);
  if (rijen === null) return null;

  const dagen: string[] = [];
  for (let i = PRESTATIE_DAGEN - 1; i >= 0; i -= 1) dagen.push(isoDate(new Date(Date.now() - i * 86_400_000)));
  const perDag = new Map(dagen.map((d) => [d, { lcp: 0, inp: 0, traagste: 0 }]));
  for (const r of rijen) {
    if (r.source !== 'prestatie') continue;
    const dag = perDag.get(isoDate(new Date(r.createdAt)));
    if (!dag) continue;
    const ms = Number(/(\d+)\s*ms/.exec(r.message)?.[1] ?? 0);
    if (r.message.includes('LCP')) { dag.lcp += 1; dag.traagste = Math.max(dag.traagste, ms); } else dag.inp += 1;
  }
  const totaalLcp = dagen.reduce((n, d) => n + perDag.get(d)!.lcp, 0);
  const totaalInp = dagen.reduce((n, d) => n + perDag.get(d)!.inp, 0);
  const traagste = Math.max(0, ...dagen.map((d) => perDag.get(d)!.traagste));
  const piek = Math.max(1, ...dagen.map((d) => perDag.get(d)!.lcp + perDag.get(d)!.inp));
  const oudste = rijen.length > 0 ? rijen[rijen.length - 1]!.createdAt : null;
  const dektAlles = !oudste || isoDate(new Date(oudste)) <= dagen[0]! || rijen.length < 100;

  return (
    <Card padding="lg">
      <CardHeader
        icon={<Gauge size={16} />}
        title="Laadtijd bij gebruikers"
        description="Sessies op Mijn dag die trager waren dan de drempel (start boven 4 s, reactie boven 300 ms), per dag."
        aside={<Badge tone={totaalLcp + totaalInp > 0 ? 'amber' : 'emerald'} stil>{totaalLcp + totaalInp} in {PRESTATIE_DAGEN} dagen</Badge>}
      />
      <div className="mt-4 flex h-16 items-end gap-1" role="img" aria-label={`${totaalLcp} trage starts en ${totaalInp} trage reacties in de laatste ${PRESTATIE_DAGEN} dagen`}>
        {dagen.map((d) => {
          const v = perDag.get(d)!;
          const n = v.lcp + v.inp;
          return (
            <div key={d} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${formatDatumDMJ(d)}: ${v.lcp} trage start${v.lcp === 1 ? '' : 's'}, ${v.inp} trage reactie${v.inp === 1 ? '' : 's'}${v.traagste ? `, traagste ${(v.traagste / 1000).toLocaleString('nl-BE', { maximumFractionDigits: 1 })} s` : ''}`}>
              <div className={cn('w-full rounded-md', n > 0 ? 'bg-amber-500' : 'bg-surface-muted')} style={{ height: n > 0 ? `${Math.max(12, (n / piek) * 100)}%` : '4px' }} />
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-xs font-medium text-slate-500">
        {totaalLcp} trage start{totaalLcp === 1 ? '' : 's'}, {totaalInp} trage reactie{totaalInp === 1 ? '' : 's'}
        {traagste > 0 ? `, traagste start ${(traagste / 1000).toLocaleString('nl-BE', { maximumFractionDigits: 1 })} s` : ''}.
        {!dektAlles && ' De lijst bevat de laatste 100 rapporten en dekt daardoor niet alle 14 dagen.'}
      </p>
    </Card>
  );
}

// onSaveShifts geeft in de praktijk savePlanning door, en dat is een
// Promise<boolean> (false = de save is afgewezen). Het type stond op
// Promise<void> en verzweeg dat — zichtbaar geworden toen de React-types
// eindelijk meededen. Zelfde vorm als onSave elders in de app.
export function DebugView({ currentUser, shifts, services, onSaveShifts, onNavigate }: { currentUser: User; shifts: Shift[]; services: Service[]; onSaveShifts: (s: Shift[]) => void | boolean | Promise<void | boolean>; onNavigate: (view: View) => void }) {
  const [healthData, setHealthData] = useState<any>(null);
  const [schemaStatus, setSchemaStatus] = useState<SchemaStatus | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [mailTest, setMailTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [isMailTesting, setIsMailTesting] = useState(false);
  const [swVersion, setSwVersion] = useState<string | null>(null);

  // Restore-flow: bestand inlezen → preview tonen → bevestigen → toepassen.
  const restoreInputRef = useRef<HTMLInputElement>(null);
  const [pendingRestore, setPendingRestore] = useState<HerstelBestand | null>(null);
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  // Droge run van de server: wat het herstel zou doen, vóór de bevestiging.
  const [herstelPlan, setHerstelPlan] = useState<HerstelPlan | null>(null);
  const [planLaden, setPlanLaden] = useState(false);

  const handleRestoreFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed?.collections || typeof parsed.collections !== 'object') {
        notify('Dit lijkt geen geldig VHB-back-upbestand (geen “collections”).', 'error');
        return;
      }
      const users = parsed.collections.users;
      if (Array.isArray(users) && !users.some((u: any) => u?.role === 'admin')) {
        notify('Herstel geweigerd: deze back-up bevat geen admin-account.', 'error');
        return;
      }
      setPlanLaden(true);
      // Alleen wat het herstel terugzet gaat naar de server: zonder het
      // activiteitenlog past het bestand jaren langer in één verzoek.
      const verzending = herstelVerzending(parsed);
      const droog = await apiFetch('/api/restore?droog=1', { method: 'POST', body: JSON.stringify(verzending) });
      if (droog.status === 413) {
        notify('De back-up is te groot om te herstellen via de browser. Neem contact op zodat we hem rechtstreeks kunnen terugzetten.', 'error');
        return;
      }
      const antwoord = await droog.json().catch(() => ({} as any));
      if (!droog.ok || !antwoord?.plan) {
        notify(`${schrijffout('De droge herstelrun', { status: droog.status, message: antwoord?.error })} Er is niets gewijzigd.`, 'error');
        return;
      }
      setHerstelPlan(antwoord.plan as HerstelPlan);
      setPendingRestore(verzending);
      setRestoreConfirmOpen(true);
    } catch {
      notify('Kon het bestand niet lezen, is het een geldig JSON-back-upbestand?', 'error');
    } finally {
      setPlanLaden(false);
      if (restoreInputRef.current) restoreInputRef.current.value = '';
    }
  };

  const applyRestore = async () => {
    if (!pendingRestore) return;
    try {
      setIsRestoring(true);
      const response = await apiFetch('/api/restore', {
        method: 'POST',
        body: JSON.stringify(pendingRestore),
      });
      if (response.status === 413) {
        notify('De back-up is te groot om te herstellen via de browser. Neem contact op zodat we hem rechtstreeks kunnen terugzetten.', 'error');
        return;
      }
      const data = await response.json().catch(() => ({} as any));
      if (!response.ok) {
        const partial = data.appliedSoFar && Object.keys(data.appliedSoFar).length
          ? ` Al teruggezet: ${Object.entries(data.appliedSoFar).map(([k, v]) => `${k} (${v})`).join(', ')}.`
          : '';
        notify(schrijffout('Herstellen', { status: response.status, message: data.details || data.error }) + partial, 'error');
        return;
      }
      notify('Back-up hersteld. De pagina wordt herladen…', 'success');
      // Alle collecties zijn vervangen — een harde reload is de eenvoudigste,
      // betrouwbaarste manier om de hele app-state opnieuw op te bouwen.
      setTimeout(() => window.location.reload(), 1200);
    } catch (err) {
      meldSchrijffout('Herstellen', err);
    } finally {
      setIsRestoring(false);
      setPendingRestore(null);
      setHerstelPlan(null);
      setRestoreConfirmOpen(false);
    }
  };

  const downloadBackup = async () => {
    try {
      setIsExporting(true);
      const response = await apiFetch('/api/backup');
      if (!response.ok) {
        const err = await response.json().catch(() => ({} as any));
        meldSchrijffout('Back-up downloaden', { status: response.status, message: err.details || err.error }, () => void downloadBackup());
        return;
      }
      // downloadBlob i.p.v. een handmatige <a download>: dezelfde iOS-share-
      // route, revokeObjectURL en bevestigings-toast als de andere exports.
      await downloadBlob(`vhb-backup-${vandaagBrussel()}.json`, await response.blob());
    } catch (err) {
      meldSchrijffout('Back-up downloaden', err, () => void downloadBackup());
    } finally {
      setIsExporting(false);
    }
  };

  // Testmail: de enige echte bevestiging dat de SMTP-gegevens kloppen —
  // zonder verzenden lijkt alles te werken (sendEmail logt dan alleen).
  const sendTestEmail = async () => {
    setIsMailTesting(true);
    setMailTest(null);
    try {
      const res = await apiFetch('/api/admin/test-email', {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      setMailTest(res.ok
        ? { ok: true, message: data.message || 'Testmail verstuurd.' }
        : { ok: false, message: data.error || `Verzenden mislukt (${res.status}).` });
    } catch (err: any) {
      setMailTest({ ok: false, message: err?.message || 'Netwerkfout bij het versturen.' });
    } finally {
      setIsMailTesting(false);
    }
  };

  // Zelf-ladend (golf 3): de status laadt bij het openen en stil bij
  // terugkeer naar het tabblad; versheid in de kop, een laadfout is een
  // Foutkaart (vroeger bleef de sectie dan stil weg). Geen eigen
  // "Status verversen"-knop meer: het is een lezing, geen actie.
  const zlHealth = useZelfLadend(async () => {
    // Het publieke /api/health is bewust kaal (alleen status+tijd, geen
    // info-disclosure); de config-/tabelstatussen zitten in het admin-only
    // details-endpoint.
    // De schema-controle (tabellen, RPC's, migraties) loopt ernaast: hij doet
    // tientallen probes en mag de rest van het scherm niet meenemen als hij faalt.
    const [response, schema] = await Promise.all([apiFetch('/api/health/details'), leesSchemaStatus()]);
    if (!response.ok) throw new Error(String(response.status));
    setHealthData(await response.json());
    setSchemaStatus(schema);
  }, { boodschap: 'Kon de systeemstatus niet laden.' });

  const testWrite = async () => {
    try {
      setIsTesting(true);
      setTestResult(null);

      const testResponse = await apiFetch('/api/health/echo', {
        method: 'POST',
        body: JSON.stringify({ test: true }),
      });

      if (!testResponse.ok) {
        setTestResult(`Algemene POST-test mislukt (${testResponse.status}). Dit duidt op een server-/Vercel-configuratieprobleem.`);
        return;
      }

      // Bewust GEEN schrijftest meer via POST /api/users: dat endpoint heeft
      // replace-all-semantiek (één testgebruiker insturen = alle anderen
      // verwijderen) en werd alleen door de minimum-één-admin-vangrail
      // tegengehouden — de test faalde daardoor ook altijd. De health-check
      // hieronder dekt de databaseverbinding al af.
      setTestResult('Succes: API bereikbaar en POST-routing werkt.');
    } catch (error: any) {
      setTestResult(`Fout: ${error.message}`);
    } finally {
      setIsTesting(false);
    }
  };

  const myTestShifts = shifts.filter((s) => s.driverId === currentUser.id && s.id.startsWith(TEST_SHIFT_ID_PREFIX));

  const [testBezig, setTestBezig] = useState<'add' | 'clear' | null>(null);
  const addTestShift = async () => {
    setTestBezig('add');
    try { await addTestShiftInner(); } finally { setTestBezig(null); }
  };
  const addTestShiftInner = async () => {
    if (services.length === 0) {
      notify('Geen diensten beschikbaar, voeg eerst een dienst toe via Dienstoverzicht.', 'error');
      return;
    }
    const sample = services[0];
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const dateStr = isoDate(tomorrow); // lokale datum (niet UTC)
    const newShift: Shift = {
      id: `${TEST_SHIFT_ID_PREFIX}${Date.now()}`,
      date: dateStr,
      startTime: sample.startTime,
      endTime: sample.endTime,
      line: sample.serviceNumber,
      busNumber: 'TEST',
      loopnr: '1',
      driverId: currentUser.id,
    };
    await onSaveShifts([...shifts, newShift]);
    notify(`Fictieve dienst ${sample.serviceNumber} (${sample.startTime}-${sample.endTime}) toegevoegd op ${formatDatumDMJ(dateStr)}.`, 'success');
  };

  const clearTestShifts = async () => {
    setTestBezig('clear');
    try { await clearTestShiftsInner(); } finally { setTestBezig(null); }
  };
  const clearTestShiftsInner = async () => {
    if (myTestShifts.length === 0) {
      notify('Geen fictieve diensten op je naam gevonden.', 'info');
      return;
    }
    const remaining = shifts.filter((s) => !(s.driverId === currentUser.id && s.id.startsWith(TEST_SHIFT_ID_PREFIX)));
    await onSaveShifts(remaining);
    notify(`${myTestShifts.length} fictieve dienst${myTestShifts.length === 1 ? '' : 'en'} verwijderd.`, 'success');
  };

  useEffect(() => {
    getServiceWorkerVersion().then(setSwVersion);
  }, []);

  const testOk = Boolean(testResult && testResult.startsWith('Succes'));

  return (
    <PageShell>
      <PageHeader
        view="beheer-debug"
        title="Systeemstatus"
        actions={(
          <>
            <VersheidRegel {...zlHealth.versheid} />
            {/* De schrijftest zit in het "…"-menu (afwerking 04-09, nr. 7). */}
            <ActieMenu
              label="Meer acties"
              align="left"
              items={[
                { label: isTesting ? 'Testen…' : 'Test schrijven', icon: <FlaskConical size={16} />, disabled: isTesting, onClick: () => { void testWrite(); } },
              ]}
            />
          </>
        )}
      />

      {testResult && (
        <Card tone={testOk ? 'success' : 'danger'} padding="sm" role="status">
          <p className={cn('text-sm font-semibold', testOk ? 'text-emerald-700' : 'text-red-700')}>{testResult}</p>
        </Card>
      )}

      <VersieKaart swVersion={swVersion} />

      {zlHealth.fout && (
        <Foutkaart compact={!!healthData} boodschap={zlHealth.fout} offline={!zlHealth.online} onOpnieuw={zlHealth.opnieuw} bezig={zlHealth.laden} />
      )}
      {healthData && (
        <SysteemKaarten healthData={healthData} schemaStatus={schemaStatus}>
          <>
            <Button
              variant="secondary"
              size="sm"
              className="w-full sm:w-auto"
              onClick={sendTestEmail}
              disabled={isMailTesting}
              icon={<Mail size={14} />}
            >
              {isMailTesting ? 'Versturen…' : 'Stuur testmail naar mezelf'}
            </Button>
            {mailTest && (
              <Card tone={mailTest.ok ? 'success' : 'danger'} padding="sm" role="status">
                <p className={cn('break-words text-xs font-medium', mailTest.ok ? 'text-emerald-700' : 'text-red-700')}>{mailTest.message}</p>
              </Card>
            )}
          </>
        </SysteemKaarten>
      )}

      <OcpiCard />

      <Card padding="lg">
        <CardHeader
          icon={<DownloadCloud size={16} />}
          title="Back-up"
          description="De gegevens als één JSON-bestand, je herstelpad als er iets misgaat."
          aside={(
            <InfoTip label="Wat zit er in de back-up?" align="right">
              <p>Een herstel zet gebruikers, planning, planningscodes, diensten, dekking, omleidingen, updates, verlof en dienstruilen terug. Techniek, loon, laadplein en instellingen staan erin om op te zoeken. Bewaar het bestand op een veilige plek.</p>
              <p className="mt-2">De PDF’s zelf zitten er niet in.</p>
            </InfoTip>
          )}
        />
        <div className="mt-4">
          <Button variant="secondary" onClick={downloadBackup} disabled={isExporting} icon={<DownloadCloud size={16} />}>
            {isExporting ? 'Exporteren…' : 'Download back-up'}
          </Button>
        </div>
      </Card>

      {/* Gevarenzone: compact — één regel, uitleg in de popover, knop rechts. */}
      <Card tone="danger">
        <CardHeader
          icon={<UploadCloud size={16} />}
          title="Herstellen vanuit back-up"
          description="Overschrijft de huidige gegevens met een back-upbestand; je bevestigt eerst een overzicht."
          aside={(
            <>
              <InfoTip label="Uitleg bij herstellen" align="right">
                <p>Zet planning, gebruikers, verlof, dienstruilen en de andere collecties terug naar de inhoud van het bestand, gebruik dit enkel om een verlies te herstellen.</p>
                <p className="mt-2">De audit-log en de import-historiek blijven ongewijzigd.</p>
              </InfoTip>
              <Button variant="danger" size="sm" bezig={planLaden} disabled={planLaden} onClick={() => restoreInputRef.current?.click()}>
                Kies back-upbestand…
              </Button>
            </>
          )}
        />
        <input
          ref={restoreInputRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => handleRestoreFile(e.target.files?.[0])}
        />
      </Card>

      <PrestatieTrend />

      <FoutenSectie />

      <Card padding="lg">
        <CardHeader
          icon={<FlaskConical size={16} />}
          title="Testomgeving"
          description="Een fictieve dienst op je eigen account om de chauffeursflows te testen."
          aside={(
            <InfoTip label="Uitleg bij de testomgeving" align="right">
              Dienstnummer en tijden komen van een bestaande dienst zodat het realistisch oogt. Busnummer <Chip>TEST</Chip> markeert het als testdata; de opruimknop verwijdert al je fictieve diensten in één keer.
            </InfoTip>
          )}
        />
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button variant="secondary" icon={<Plus size={16} />} onClick={addTestShift} bezig={testBezig === 'add'} disabled={testBezig === 'clear'}>
            Fictieve dienst aanmaken
          </Button>
          <Button variant="secondary" icon={<Trash2 size={16} />} onClick={clearTestShifts} bezig={testBezig === 'clear'} disabled={myTestShifts.length === 0 || testBezig === 'add'}>
            Fictieve diensten verwijderen ({myTestShifts.length})
          </Button>
        </div>
      </Card>

      {/* Het Designsysteem staat niet in het menu (30-12, keuze Jarno): dit is
          de weg erheen, ook als de status hierboven niet te lezen was. */}
      <Card padding="lg">
        <Rij
          icoon={<Palette size={16} />}
          titel={routeVan('designsysteem').label}
          uitleg={routeVan('designsysteem').omschrijving}
          rechts={<Button variant="secondary" size="sm" onClick={() => onNavigate('designsysteem')}>Bekijken</Button>}
        />
      </Card>

      <HerstelPlanModal
        open={restoreConfirmOpen}
        plan={herstelPlan}
        labels={COLLECTION_LABELS}
        bezig={isRestoring}
        onClose={() => { setRestoreConfirmOpen(false); setPendingRestore(null); setHerstelPlan(null); }}
        onBevestig={applyRestore}
      />
    </PageShell>
  );
}
