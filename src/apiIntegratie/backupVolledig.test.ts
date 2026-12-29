// @vitest-environment node
/**
 * De back-up bevat alles wat niemand opnieuw kan maken, en zegt het zelf als er
 * iets ontbreekt. Wat er per tabel hoort te gebeuren staat in
 * api/_lib/cron/backupLijst.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, mem } from './harnas';
import { buildBackupPayload } from '../../api/_lib/cron/backupInhoud';
import { mountHandmatigeBackup } from '../../api/_lib/cron/handmatigeBackup';
import { BACKUP_TABELLEN, INSTELLINGEN, naslagDelen } from '../../api/_lib/cron/backupLijst';
import { bouwHerstelPlan } from '../../shared/herstelPlan';
import { herstelVerzending } from '../lib/herstelBestand';

const CRON = { headers: { Authorization: 'Bearer test-cron-secret' } };
const ADMIN = { token: 'tok-admin' };
const opslag = async () => (await import('../../api/_lib/storage.js')) as any;
const nacht = async () => {
  const res = await api('GET', '/api/cron/backup', CRON);
  return { ...res, bestand: mem.laatsteBackup && JSON.parse(mem.laatsteBackup.body) };
};

/** Verzonnen rijen met een unieke, sorteerbare sleutel; de laatste sleutelkolom telt op. */
const verzonnen = (sorteer: string[], n: number) =>
  Array.from({ length: n }, (_, i) => ({ ...Object.fromEntries(sorteer.map((k) => [k, 'x'])), [sorteer[sorteer.length - 1]]: String(i).padStart(5, '0'), waarde: i }));
const zetNaslag = (n: number) => {
  for (const { tabel, sorteer } of naslagDelen()) mem.loonRijen[tabel] = verzonnen(sorteer, n);
  mem.loonRijen.app_settings = Object.keys(INSTELLINGEN).map((key) => ({ key, value: { van: key }, updated_at: '2026-06-01' }));
};

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); mem.hartslagen = []; });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe('wat er in de back-up zit', () => {
  it('heeft elk deel van de lijst, met al zijn rijen, ook voorbij de duizend', async () => {
    zetNaslag(1001);
    const { json, bestand } = await nacht();
    expect(json.integrity).toEqual({ ok: true, issues: [] });
    for (const [tabel, keuze] of Object.entries(BACKUP_TABELLEN)) {
      if ('in' in keuze) expect(bestand.delen, tabel).toHaveProperty(keuze.in);
      if ('niet' in keuze) expect(bestand.naslag, tabel).not.toHaveProperty(tabel);
    }
    for (const { tabel, sorteer } of naslagDelen().filter((d) => d.tabel !== 'app_settings')) {
      const { kolommen, rijen } = bestand.naslag[tabel];
      expect(rijen, tabel).toHaveLength(1001);
      expect(bestand.delen[tabel], tabel).toEqual({ rijen: 1001 });
      expect(rijen.map((r: unknown[]) => Object.fromEntries(kolommen.map((k: string, i: number) => [k, r[i]]))), tabel).toEqual(verzonnen(sorteer, 1001));
    }
  });

  it('neemt de instellingen die iemand gekozen heeft, en telt wat er bewust niet meegaat', async () => {
    zetNaslag(0);
    mem.loonRijen.app_settings.push({ key: 'onbekend', value: 'blijft-weg', updated_at: '2026-06-01' });
    const { bestand } = await nacht();
    const mee = Object.keys(INSTELLINGEN).filter((k) => INSTELLINGEN[k] === true).sort();
    expect(bestand.naslag.app_settings.rijen.map((r: unknown[]) => r[0])).toEqual(mee);
    expect(bestand.delen.app_settings).toEqual({ rijen: mee.length, weggelaten: Object.keys(INSTELLINGEN).length - mee.length + 1 });
    expect(JSON.stringify(bestand)).not.toContain('blijft-weg');
  });

  it('vraagt van een toestel en van een laadbeurt alleen wat bewaard mag en kan worden', async () => {
    zetNaslag(1);
    const lees = vi.spyOn(await opslag(), 'leesBackupTabel');
    await buildBackupPayload();
    const kolommen = (tabel: string) => String((lees.mock.calls.find(([t]) => t === tabel)![1] as any).kolommen).split(',');
    expect(kolommen('user_devices')).toEqual(['user_id', 'name', 'status', 'created_at', 'last_seen_at', 'approved_at', 'approved_by']);
    expect(kolommen('ocpi_sessions')).not.toContain('raw');
    expect(kolommen('ocpi_sessions')).toEqual(expect.arrayContaining(['id', 'kwh', 'evse_uid', 'start_date_time', 'end_date_time']));
  });

  it('telt per deel wat er gelezen is, ook van wat er al in zat', async () => {
    mem.coverageExpectations = { week: ['2101', '2102'], za: ['2101'] };
    const { bestand } = await nacht();
    const { coverageExpectations, ...lijsten } = bestand.collections;
    expect(bestand.delen.coverageExpectations).toEqual({ rijen: Object.keys(coverageExpectations).length });
    expect(Object.keys(coverageExpectations)).toEqual(['week', 'za']);
    for (const [naam, lijst] of Object.entries<unknown[]>(lijsten)) expect(bestand.delen[naam], naam).toEqual({ rijen: lijst.length });
    expect(bestand.delen.ritblaadje).toEqual({ rijen: 0 });
  });

  it('noemt in de logregel van de nacht het aantal delen, de grootte en de duur', async () => {
    await nacht();
    const regel = mem.hartslagen.find((h: any) => h.naam === 'backup')!.details;
    expect(regel).toMatch(/^vhb-backup-\d{4}-\d\d-\d\d\.json opgeslagen \(\d+ delen, \d+,\d MB in \d+ s, 0 oude opgeruimd\)\.$/);
  });
});

describe('een deel dat niet te lezen is', () => {
  const COLLECTIES: Array<[string, string]> = [
    ['users', 'getUsersData'], ['planning', 'getPlanningData'], ['services', 'getServicesAlle'], ['dienstregelingen', 'leesBackupDienstregelingen'],
    ['diversions', 'getDiversionsData'], ['updates', 'getUpdatesData'], ['leave', 'getLeaveData'], ['swaps', 'getSwapsData'],
    ['planningCodes', 'leesBackupPlanningscodes'], ['planningMatrixRows', 'leesBackupMatrix'], ['coverageExpectations', 'leesBackupDekking'], ['activityLog', 'getActivityLog'],
  ];
  const REFERENTIES: Array<[string, string]> = [
    ['authUsers', 'leesBackupAuthAccounts'], ['ocpiRegistration', 'leesBackupRegistratie'], ['userDocuments', 'listUserDocuments'],
    ['ritblaadje', 'leesBackupRitblaadje'], ['ritbladen', 'leesBackupRitbladen'],
  ];
  const mailTekst = () => mem.emailsSent.filter((m) => m.soort === 'backup-integriteit').map((m) => m.text).join('\n');

  it('de lijst hierboven is die van de back-up zelf', async () => {
    const { bestand } = await nacht();
    expect(Object.keys(bestand.collections).sort()).toEqual(COLLECTIES.map(([naam]) => naam).sort());
    expect(Object.keys(bestand.delen).sort()).toEqual([...COLLECTIES, ...REFERENTIES].map(([naam]) => naam).concat(naslagDelen().map((d) => d.tabel)).sort());
  });

  it.each(COLLECTIES)('%s: het bestand komt er, zonder dat deel, en de controle meldt het', async (naam, lezer) => {
    // Zijn de gebruikers niet te lezen, dan kent alleen dit adres nog een ontvanger.
    vi.stubEnv('ALERT_EMAIL', 'beheer@voorbeeld.test');
    vi.spyOn(await opslag(), lezer).mockRejectedValue(new Error('statement timeout'));
    const { status, json, bestand } = await nacht();
    expect(bestand.collections).not.toHaveProperty(naam);
    expect(bestand.delen[naam]).toEqual({ ontbreekt: 'kon niet gelezen worden' });
    expect(json.integrity.ok).toBe(false);
    expect(json.integrity.issues.filter((i: string) => i.includes(`'${naam}'`))).toHaveLength(1);
    expect(mailTekst()).toContain(`'${naam}'`);
    // De bewaking van de crons telt zo'n nacht niet als geslaagd, ook niet als de mail niet vertrekt.
    expect([status, json.success]).toEqual([500, false]);
    expect(mem.hartslagen.filter((h: any) => h.naam === 'backup')).toEqual([]);
    expect(mem.activity.find((r: any) => r.action === 'Back-up onvolledig')?.message).toMatch(/opgeslagen \(\d+ van \d+ delen.*integriteit/);
    // Een herstel laat zo'n collectie ongemoeid, het maakt ze niet leeg.
    const plan = bouwHerstelPlan({ backup: bestand.collections, live: {} });
    if (naam !== 'activityLog') expect(plan.regels.find((r) => r.collectie === naam)).toMatchObject({ inBackup: false });
    expect(plan.blokkades.filter((b) => b.includes(naam))).toEqual([]);
  });

  // Een herstel van versies zonder diensten wist de diensten van een versie die
  // intussen verdween; diensten zonder versies stranden halverwege.
  it.each([['services', 'getServicesAlle'], ['dienstregelingen', 'leesBackupDienstregelingen']])('de diensten en hun versies gaan samen: ontbreekt %s, dan ontbreken ze allebei', async (naam, lezer) => {
    vi.spyOn(await opslag(), lezer).mockRejectedValue(new Error('statement timeout'));
    const { json, bestand } = await nacht();
    const ander = naam === 'services' ? 'dienstregelingen' : 'services';
    expect(bestand.collections).not.toHaveProperty(ander);
    expect(bestand.delen[ander]).toEqual({ ontbreekt: 'hoort bij een deel dat niet gelezen kon worden' });
    for (const deel of [naam, ander]) expect(json.integrity.issues.filter((i: string) => i.includes(`'${deel}'`)), deel).toHaveLength(1);
  });

  it.each(REFERENTIES)('%s: is dan null, nooit een lege lijst, en de controle meldt het', async (naam, lezer) => {
    vi.spyOn(await opslag(), lezer).mockRejectedValue(new Error('statement timeout'));
    const { json, bestand } = await nacht();
    expect(bestand[naam]).toBeNull();
    expect(bestand.delen[naam]).toEqual({ ontbreekt: 'kon niet gelezen worden' });
    expect(json.integrity).toEqual({ ok: false, issues: [`deel '${naam}' ontbreekt: kon niet gelezen worden`] });
    expect(mailTekst()).toContain(`'${naam}'`);
  });

  it.each(naslagDelen().map((d) => d.tabel))('%s: houdt de rest niet tegen en wordt gemeld', async (tabel) => {
    zetNaslag(3);
    const goed = JSON.parse(JSON.stringify(await buildBackupPayload()));
    const echt = (await opslag()).leesBackupTabel;
    vi.spyOn(await opslag(), 'leesBackupTabel').mockImplementation(async (t: unknown, o: unknown) => { if (t === tabel) throw new Error('kapot'); return echt(t, o); });
    const { status, json, bestand } = await nacht();
    expect([status, json.success]).toEqual([200, true]);
    expect(mem.hartslagen.find((h: any) => h.naam === 'backup')!.details).toMatch(/opgeslagen \(\d+ van \d+ delen.*integriteit/);
    expect(bestand).toEqual({ ...goed, delen: { ...goed.delen, [tabel]: { ontbreekt: 'kon niet gelezen worden' } }, naslag: { ...goed.naslag, [tabel]: null } });
    expect(json.integrity).toEqual({ ok: false, issues: [`deel '${tabel}' ontbreekt: kon niet gelezen worden`] });
  });

  it('een deel dat blijft hangen houdt de rest niet op', async () => {
    zetNaslag(3);
    const echt = (await opslag()).leesBackupTabel;
    vi.spyOn(await opslag(), 'leesBackupTabel').mockImplementation(async (t: unknown, o: unknown) => (t === 'vehicles' ? new Promise(() => {}) : echt(t, o)));
    const { delen, naslag } = await buildBackupPayload({ naslagBudgetMs: 200 });
    expect(delen.vehicles).toEqual({ ontbreekt: 'niet op tijd gelezen' });
    expect(Object.entries(delen).filter(([, d]) => 'ontbreekt' in d).map(([naam]) => naam)).toEqual(['vehicles']);
    expect(naslag.ocpi_sessions!.rijen).toHaveLength(3);
  });

  it('dat duurt uit zichzelf hoogstens twintig seconden van de zestig', async () => {
    zetNaslag(1);
    const echt = (await opslag()).leesBackupTabel;
    vi.spyOn(await opslag(), 'leesBackupTabel').mockImplementation(async (t: unknown, o: unknown) => (t === 'vehicles' ? new Promise(() => {}) : echt(t, o)));
    vi.useFakeTimers();
    try {
      const klaar = buildBackupPayload();
      await vi.advanceTimersByTimeAsync(20_000);
      expect((await klaar).delen.vehicles).toEqual({ ontbreekt: 'niet op tijd gelezen' });
    } finally { vi.useRealTimers(); }
  });

  it.each(['activityLog', 'planning_notes', 'meldingen'])('ontbreekt %s, dan wordt er die nacht niets ouds opgeruimd, en dat staat in het log', async (naam) => {
    await nacht();
    expect(mem.cronVolgorde).toContain('opruiming: retentie');
    mem.cronVolgorde = [];
    const laag = await opslag();
    const echt = laag.leesBackupTabel;
    if (naam === 'activityLog') vi.spyOn(laag, 'getActivityLog').mockRejectedValue(new Error('statement timeout'));
    else vi.spyOn(laag, 'leesBackupTabel').mockImplementation(async (t: unknown, o: unknown) => { if (t === naam) throw new Error('kapot'); return echt(t, o); });
    const { json } = await nacht();
    expect(mem.cronVolgorde).not.toContain('opruiming: retentie');
    expect(json).toMatchObject({ success: naam !== 'activityLog', pruned: { activityLog: 0, meldingen: 0 } });
    expect(mem.hartslagen.find((h: any) => h.naam === 'retentie')?.details).toContain(naam);
  });

  it('is er geen enkele collectie te lezen, dan komt er geen bestand', async () => {
    const laag = await opslag();
    for (const [, lezer] of COLLECTIES) vi.spyOn(laag, lezer).mockRejectedValue(new Error('geen verbinding'));
    await expect(buildBackupPayload()).rejects.toThrow('geen verbinding');
  });

  it('de download met de hand geeft een fout als er een collectie ontbreekt, geen kort bestand', async () => {
    vi.spyOn(await opslag(), 'getLeaveData').mockRejectedValue(new Error('statement timeout'));
    const res = await api('GET', '/api/backup', ADMIN);
    expect([res.status, res.json]).toEqual([500, { error: 'Back-up genereren is mislukt' }]);
  });
});

describe('herstellen met een nieuw en met een oud bestand', () => {
  /** Zoals een back-up van vóór de nieuwe delen. */
  const oud = (nieuw: any) => { const { delen: _d, naslag: _n, ...rest } = nieuw; return rest; };
  const uitkomst = async (body: unknown) => {
    const droog = await api('POST', '/api/restore?droog=1', { ...ADMIN, body });
    const echt = await api('POST', '/api/restore', { ...ADMIN, body });
    expect([droog.status, echt.status]).toEqual([200, 200]);
    return [droog.json.plan, echt.json.summary];
  };

  it('de controle en de herstelproef keuren een oud bestand goed zoals vroeger', async () => {
    const { bestand } = await nacht();
    const { checkBackupIntegrity } = await opslag();
    expect(checkBackupIntegrity(oud(bestand))).toEqual({ ok: true, issues: [] });
    mem.laatsteBackup = { filename: 'vhb-backup-2026-06-01.json', body: JSON.stringify(oud(bestand)) };
    expect((await api('GET', '/api/cron/restore-proef', CRON)).json).toMatchObject({ success: true });
  });

  it('het scherm stuurt voor allebei hetzelfde op, en het plan en het herstel zijn gelijk', async () => {
    zetNaslag(3);
    const { bestand } = await nacht();
    expect(herstelVerzending(bestand)).toEqual(herstelVerzending(oud(bestand)));
    const metOud = await uitkomst(oud(bestand));
    expect(await uitkomst(bestand)).toEqual(metOud);
    expect(await uitkomst(herstelVerzending(bestand))).toEqual(metOud);
  });

  // Het verschil is de registratie van het laadplein, en die leest een herstel niet.
  it('een download van nu en een van vroeger geven hetzelfde plan en hetzelfde herstel', async () => {
    zetNaslag(3);
    const nu = (await api('GET', '/api/backup', ADMIN)).json;
    const vroeger = { ...nu, ocpiRegistration: { id: 'default', ocpi_version: '2.2' }, delen: { ...nu.delen, ocpiRegistration: { rijen: 1 } } };
    expect(nu).not.toHaveProperty('ocpiRegistration');
    expect((await opslag()).checkBackupIntegrity(nu)).toEqual({ ok: true, issues: [] });
    expect(herstelVerzending(nu)).toEqual(herstelVerzending(vroeger));
    const metVroeger = await uitkomst(vroeger);
    expect(await uitkomst(nu)).toEqual(metVroeger);
    expect(await uitkomst(herstelVerzending(nu))).toEqual(metVroeger);
  });

  it('een herstel leest de nieuwe delen niet', async () => {
    const { bestand } = await nacht();
    const lees = vi.spyOn(await opslag(), 'leesBackupTabel');
    await api('POST', '/api/restore?droog=1', { ...ADMIN, body: bestand });
    await api('GET', '/api/cron/restore-proef', CRON);
    expect(lees).not.toHaveBeenCalled();
  });

  it('een herstel stopt als de stand van nu niet te lezen is', async () => {
    const { bestand } = await nacht();
    vi.spyOn(await opslag(), 'getLeaveData').mockRejectedValue(new Error('statement timeout'));
    expect((await api('POST', '/api/restore?droog=1', { ...ADMIN, body: bestand })).status).toBe(500);
  });
});

describe('het bestand downloaden', () => {
  it('komt in stukken binnen en is samen het bestand van de nacht zonder de registratie, ook met letters van meer dan één byte', async () => {
    zetNaslag(0);
    mem.loonRijen.meldingen = Array.from({ length: 900 }, (_, i) => ({ id: String(i).padStart(4, '0'), tekst: '€é😀'.repeat(700) }));
    const res = await api('GET', '/api/backup', ADMIN);
    const { ocpiRegistration, ...verwacht } = { ...JSON.parse(JSON.stringify(await buildBackupPayload())), exportedAt: res.json.exportedAt };
    expect(ocpiRegistration).not.toBeUndefined();
    verwacht.delen.ocpiRegistration = { rijen: 0, weggelaten: 1 };
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(res.headers.get('content-length')).toBeNull();
    expect(JSON.stringify(res.json).length).toBeGreaterThan(2_000_000);
    expect(res.json).toEqual(verwacht);
  });

  it('elk stuk is klein genoeg voor wat er in één keer verstuurd mag worden', async () => {
    zetNaslag(0);
    mem.loonRijen.meldingen = Array.from({ length: 900 }, (_, i) => ({ id: String(i).padStart(4, '0'), tekst: '€é😀'.repeat(700) }));
    let antwoord: any;
    mountHandmatigeBackup({ get: (_pad: string, ...stappen: any[]) => { antwoord = stappen[stappen.length - 1]; } } as any);
    const stukken: Buffer[] = [];
    await antwoord({}, { setHeader: () => {}, write: (stuk: Buffer) => { stukken.push(stuk); }, end: () => {} });
    expect(stukken.length).toBeGreaterThan(5);
    expect(Math.max(...stukken.map((s) => s.length))).toBeLessThanOrEqual(1024 * 1024);
    expect(JSON.parse(Buffer.concat(stukken).toString('utf8')).naslag.meldingen.rijen).toHaveLength(900);
  });
});
