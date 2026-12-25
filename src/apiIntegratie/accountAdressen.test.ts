// @vitest-environment node
import { createHmac } from 'node:crypto';
import express from 'express';
import { MELDINGEN_IN_LIJST } from '../../shared/meldingenLijst';
import { api, invalidateUsersCache, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Het harnas laadt de server pas in zijn beforeAll: dit geheim is op tijd.
const GEHEIM = 'verzonnen-geheim-bij-de-start';
process.env.CALENDAR_FEED_SECRET = GEHEIM;

/**
 * De adressen van het eigen account (32A): wat nog in geen andere proef stond
 * toen accountRoutes.ts per onderwerp een eigen bestand kreeg. De sessie, push
 * en de meldingen staan verder in communicatie.test.ts, het profiel en de
 * voorkeuren in toegang.test.ts, de agenda in de drie bestanden met die naam.
 */
const opslag = async () => (await import('../../api/_lib/storage.js')) as any;
const push = async () => (await import('../../api/_lib/push.js')) as any;
const sessie = (action: string, device = 'dev-ok') => api('POST', '/api/auth/session', { token: 'tok-a', device, body: { action } });
const chauffeurA = () => mem.users.find((u: any) => u.id === '3');
const ONTBREEKT = { code: '42P01', message: 'relation does not exist' };

let stil: ReturnType<typeof vi.spyOn>;
beforeEach(() => { stil = vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

// De volgorde heeft vandaag geen gevolg: geen twee van deze adressen passen op
// hetzelfde verzoek. Ze ligt vast zodat ze niet ongemerkt wijzigt.
it('accountRoutes meldt deze adressen aan, in deze volgorde', async () => {
  const app = express();
  (await import('../../api/_lib/accountRoutes.js')).mountAccountRoutes(app);
  const lagen = (app as any)._router.stack.filter((laag: any) => laag.route);
  expect(lagen.map(({ route }: any) => `${Object.keys(route.methods).join('+')} ${route.path}`)).toEqual([
    'get /api/me', 'get /api/me/beveiliging', 'post /api/auth/session',
    'get /api/calendar-url', 'get /api/calendar/:userId/:token',
    'get /api/push/public-key', 'post /api/push/subscribe', 'get /api/push/subscribers', 'post /api/push/unsubscribe',
    'get /api/meldingen', 'post /api/meldingen/gelezen', 'delete /api/meldingen',
    'patch /api/me/voorkeuren',
  ]);
});

describe('de sessie', () => {
  it('de teller van open sessies: aanmelden telt één op, afmelden één af en nooit onder nul, hervatten telt niet', async () => {
    const teller = vi.spyOn(await opslag(), 'bumpActiveSessions');
    chauffeurA().activeSessions = 2;
    expect((await sessie('start')).json.activeSessions).toBe(3);
    expect((await sessie('end')).json.activeSessions).toBe(1);
    expect((await sessie('resume')).json.activeSessions).toBe(2);
    expect(teller.mock.calls).toEqual([['3', 1], ['3', -1]]);
    chauffeurA().activeSessions = 0;
    invalidateUsersCache();
    expect((await sessie('end')).json.activeSessions).toBe(0);
  });

  it.each([['net geen vijf minuten', 5 * 60_000 - 1, false], ['vijf minuten', 5 * 60_000, true]])(
    'hervatten schrijft „laatst actief” hoogstens één keer per vijf minuten: %s geleden', async (_wat, geleden, schrijft) => {
      const vorige = new Date(Date.now() - geleden).toISOString();
      const nu = new Date().toISOString(); // de klok van het harnas staat stil
      chauffeurA().lastLogin = vorige;
      expect((await sessie('resume')).json.lastLogin).toBe(schrijft ? nu : vorige);
      expect(mem.sessionMetaWrites).toEqual(schrijft ? [{ id: '3', lastLogin: nu }] : []);
    });

  it('ontbreekt de tabel met toestellen, dan komt het gewone antwoord, bij een storing alleen wie het is', async () => {
    const gewoon = (await sessie('start')).json;
    expect(gewoon.email).toBe('a@vhb.be');
    expect((await sessie('start', 'dev-missingtable')).json).toEqual(gewoon);
    mem.sessionMetaWrites = [];
    expect((await sessie('start', 'dev-dberror')).json).toEqual({ id: '3', name: 'Chauffeur A', role: 'chauffeur' });
    expect(mem.sessionMetaWrites).toEqual([]);
  });
});

describe('het profiel', () => {
  it('gebruikt het toestel dat al opgezocht was, ook als er tijdens dat zoeken iets wijzigde', async () => {
    const laag = await opslag();
    const echt = laag.getDevice;
    const zoek = vi.spyOn(laag, 'getDevice').mockImplementation(async (...vraag: unknown[]) => {
      const gevonden = await echt(...vraag);
      invalidateUsersCache(); // een ander verzoek wijzigde een toestel: dit antwoord wordt niet onthouden
      return gevonden;
    });
    expect((await api('GET', '/api/me', { token: 'tok-a' })).json.toestel).toEqual({ status: 'approved', gateActief: true });
    expect(zoek).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])('is er geen toestel of is het niet op te zoeken, dan krijgt de planning haar profiel toch, met of de toestelcontrole aanstaat (%s)', async (aan) => {
    mem.appSettings.device_gate = { enabled: aan };
    for (const device of [null, 'dev-dberror']) {
      const { status, json } = await api('GET', '/api/me', { token: 'tok-planner', device });
      expect([status, json.email, json.toestel]).toEqual([200, 'planner@vhb.be', { status: 'onbekend', gateActief: aan }]);
    }
  });

  it('het overzicht van de beveiliging toont de eigen aanmeldingen', async () => {
    const aanmeldingen = [{ at: '2026-06-14T06:00:00Z', action: 'Aangemeld' }];
    const lees = vi.spyOn(await opslag(), 'getRecentLogins').mockResolvedValue(aanmeldingen);
    const res = await api('GET', '/api/me/beveiliging', { token: 'tok-a' });
    expect(res.json).toEqual({ staf: false, mfaVerplicht: false, aal: 'aal1', aanmeldingen });
    expect(lees.mock.calls).toEqual([['3']]);
  });
});

it('de voorkeuren: wat bewaard is, staat meteen in het profiel, ook al was dat net onthouden', async () => {
  const profiel = async () => (await api('GET', '/api/me', { token: 'tok-a' })).json.dashboardVoorkeuren;
  // Zoals de database: er komt een nieuwe rij, wat de server onthield blijft de oude.
  vi.spyOn(await opslag(), 'updateUserDashboardVoorkeuren').mockImplementation(async (id: unknown, nieuw: unknown) => {
    mem.users = mem.users.map((u: any) => (u.id === id ? { ...u, dashboardVoorkeuren: nieuw } : u));
  });
  expect(await profiel()).not.toMatchObject({ verborgen: ['deze-maand'] });
  await api('PATCH', '/api/me/voorkeuren', { token: 'tok-a', body: { dashboard: { verborgen: ['deze-maand'] } } });
  expect(await profiel()).toMatchObject({ verborgen: ['deze-maand'] });
});

it('de agenda-link volgt het geheim van bij de start, ook als de omgeving daarna wijzigt', async () => {
  const kenmerk = createHmac('sha256', GEHEIM).update('calendar:3').digest('hex');
  vi.stubEnv('CALENDAR_FEED_SECRET', 'een ander geheim, na de start');
  const { url } = (await api('GET', '/api/calendar-url', { token: 'tok-a' })).json;
  expect(new URL(url).pathname).toBe(`/api/calendar/3/${kenmerk}.ics`);
  expect((await fetch(url)).status).toBe(200);
});

it('de meldingen: de lijst stopt bij haar grens, de teller telt ook wat er niet in staat', async () => {
  mem.meldingen = Array.from({ length: MELDINGEN_IN_LIJST + 1 }, (_, i) => ({
    id: `m-${i}`, userId: '3', titel: `Melding ${i}`, soort: 'planning', createdAt: new Date(Date.UTC(2026, 5, 1, 0, i)).toISOString(), gelezenOp: null,
  }));
  const { meldingen, ongelezen } = (await api('GET', '/api/meldingen', { token: 'tok-a' })).json;
  expect([meldingen.length, meldingen[0].id, ongelezen]).toEqual([MELDINGEN_IN_LIJST, `m-${MELDINGEN_IN_LIJST}`, MELDINGEN_IN_LIJST + 1]);
});

const ABONNEMENT = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'pk', auth: 'au' } };
const TABEL = { error: 'De meldingen-tabel bestaat nog niet: draai supabase/2026-09-06_meldingen.sql in de SQL Editor.' };
const KOLOM = { error: 'De kolom users.dashboardvoorkeuren bestaat nog niet: draai supabase/2026-09-06_meldingen.sql in de SQL Editor.' };

describe('als de database niet meewerkt', () => {
  it.each([
    ['GET', '/api/me/beveiliging', undefined, opslag, 'getRecentLogins', 'Beveiligingsoverzicht kon niet geladen worden.'],
    ['POST', '/api/auth/session', { action: 'start' }, opslag, 'bumpActiveSessions', 'Kon sessie niet bijwerken.'],
    ['POST', '/api/push/subscribe', ABONNEMENT, push, 'savePushSubscription', 'Abonneren mislukt'],
    ['GET', '/api/push/subscribers', undefined, push, 'getUsersMetPush', 'Kon niet ophalen wie meldingen aan heeft staan.'],
    ['GET', '/api/meldingen', undefined, opslag, 'getMeldingen', 'Meldingen laden is mislukt.'],
    ['POST', '/api/meldingen/gelezen', {}, opslag, 'markeerMeldingenGelezen', 'Meldingen bijwerken is mislukt.'],
    ['DELETE', '/api/meldingen', { ids: ['m-1'] }, opslag, 'verwijderMeldingen', 'Meldingen verwijderen is mislukt.'],
    ['PATCH', '/api/me/voorkeuren', { dashboard: { verborgen: [] } }, opslag, 'updateUserDashboardVoorkeuren', 'Voorkeuren opslaan is mislukt.'],
  ])('%s %s bij een storing: één gewone zin, de oorzaak alleen in het logboek van de server', async (methode, pad, body, laag, functie, zin) => {
    vi.spyOn(await laag(), functie).mockRejectedValue(new Error('verbinding met db-intern weggevallen'));
    const res = await api(methode, pad, { token: 'tok-planner', body });
    expect([res.status, res.json]).toEqual([500, { error: zin }]);
    expect(stil).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ message: 'verbinding met db-intern weggevallen' }));
  });

  it.each([
    ['GET', '/api/meldingen', undefined, 'getMeldingen', ONTBREEKT, 200, { meldingen: [], ongelezen: 0, migratie: '2026-09-06_meldingen.sql' }],
    ['POST', '/api/meldingen/gelezen', undefined, 'markeerMeldingenGelezen', ONTBREEKT, 503, TABEL],
    ['DELETE', '/api/meldingen', { ids: ['m-1'] }, 'verwijderMeldingen', ONTBREEKT, 503, TABEL],
    ['PATCH', '/api/me/voorkeuren', { dashboard: { verborgen: [] } }, 'updateUserDashboardVoorkeuren', ONTBREEKT, 503, KOLOM],
    ['PATCH', '/api/me/voorkeuren', { dashboard: { verborgen: [] } }, 'updateUserDashboardVoorkeuren', { code: 'PGRST204', message: 'kolom onbekend' }, 503, KOLOM],
    ['PATCH', '/api/me/voorkeuren', { dashboard: { verborgen: [] } }, 'updateUserDashboardVoorkeuren', { message: 'column users.dashboardVoorkeuren bestaat niet' }, 503, KOLOM],
  ])('%s %s als de tabel of de kolom nog niet bestaat', async (methode, pad, body, functie, fout, status, antwoord) => {
    vi.spyOn(await opslag(), functie).mockRejectedValue(fout);
    const res = await api(methode, pad, { token: 'tok-a', body });
    expect([res.status, res.json]).toEqual([status, antwoord]);
    expect(stil).not.toHaveBeenCalled();
  });
});

describe('een onvolledig verzoek', () => {
  it.each([
    ['/api/auth/session', { action: 'opnieuw' }, 'Ongeldige sessieactie.'],
    ['/api/auth/session', undefined, 'Ongeldige sessieactie.'],
    ['/api/push/subscribe', { endpoint: ABONNEMENT.endpoint, keys: { p256dh: 'pk' } }, 'Ongeldig push-abonnement.'],
    ['/api/push/unsubscribe', {}, 'endpoint is verplicht'],
  ])('POST %s krijgt een duidelijke weigering en bewaart niets', async (pad, body, zin) => {
    const res = await api('POST', pad, { token: 'tok-a', body });
    expect([res.status, res.json]).toEqual([400, { error: zin }]);
    expect([mem.pushSubscriptions, mem.sessionMetaWrites]).toEqual([[], []]);
  });

  it.each([[undefined], [[]]])('gelezen markeren zonder bruikbare inhoud (%j) markeert alles van jezelf, verwijderen niets', async (body) => {
    mem.meldingen = ['3', '3', '4'].map((userId, i) => ({ id: `m-${i}`, userId, titel: 'Melding', soort: 'planning', createdAt: '2026-06-01T08:00:00Z', gelezenOp: null }));
    expect((await api('DELETE', '/api/meldingen', { token: 'tok-a', body })).status).toBe(400);
    expect((await api('POST', '/api/meldingen/gelezen', { token: 'tok-a', body })).json).toEqual({ success: true, gelezen: 2 });
    expect(mem.meldingen.map((m: any) => m.gelezenOp !== null)).toEqual([true, true, false]);
  });
});
