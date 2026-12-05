// @vitest-environment node
import { api, invalidateUsersCache, mem } from './harnas';
import { describe, it, expect, beforeEach } from 'vitest';
import { VERLOF_DICHT_CODE, VERLOF_DICHT_STATUS, VERLOF_DICHT_TITEL, VERLOF_DICHT_UITLEG, VERLOF_TOEGANG_KEY } from '../../shared/verlofToegang';

/**
 * Verlof dicht voor chauffeurs en techniekers (02-12, vraag Jarno): zolang
 * de beheerder aan het verlof werkt, kan wie geen staf is niets aanvragen,
 * intrekken of inkijken. Tegen de echte routes, zonder de opslag te raken.
 */
const TEKST = `${VERLOF_DICHT_TITEL}. ${VERLOF_DICHT_UITLEG}`;
const BEZETTING = '/api/leave/bezetting?van=2026-07-01&tot=2026-07-31';

const zetDicht = () => api('PUT', '/api/verlof/toegang', { token: 'tok-admin', body: { dicht: true } });
const zetOpen = () => api('PUT', '/api/verlof/toegang', { token: 'tok-admin', body: { dicht: false } });
const nieuweAanvraag = (id: string, userId: string) => ({ id, userId, startDate: '2027-09-01', endDate: '2027-09-02', type: 'betaald_verlof', status: 'pending', comment: '', createdAt: '2026-06-12T08:00:00Z' });

beforeEach(() => {
  mem.users.push({ id: '5', name: 'Tom Technieker', email: 'tech@vhb.be', role: 'technieker', isActive: true });
  // Een technieker valt onder dezelfde toestel-gate als een chauffeur.
  mem.devices.push({ userId: '5', deviceToken: 'dev-ok', name: 'Windows-pc · browser', status: 'approved', createdAt: '', lastSeenAt: '', approvedAt: '', approvedBy: 'auto' });
  invalidateUsersCache();
});

describe('verlof dicht: de schakelaar', () => {
  it('zonder instelling staat het verlof open, voor elke rol leesbaar, niet zonder sessie', async () => {
    expect((await api('GET', '/api/verlof/toegang')).status).toBe(401);
    for (const token of ['tok-a', 'tok-tech', 'tok-planner', 'tok-admin']) {
      const res = await api('GET', '/api/verlof/toegang', { token });
      expect(res.status, token).toBe(200);
      expect(res.json, token).toEqual({ dicht: false });
    }
  });

  it('alleen een admin zet om: chauffeur, technieker en planner krijgen 403 en er wordt niets bewaard', async () => {
    for (const token of ['tok-a', 'tok-tech', 'tok-planner']) {
      expect((await api('PUT', '/api/verlof/toegang', { token, body: { dicht: true } })).status, token).toBe(403);
    }
    expect(mem.appSettings[VERLOF_TOEGANG_KEY]).toBeUndefined();
    expect((await api('GET', '/api/verlof/toegang', { token: 'tok-a' })).json).toEqual({ dicht: false });
  });

  it('een admin zet dicht en weer open; elke lezer ziet het meteen en de omslag staat in de historiek', async () => {
    const dicht = await zetDicht();
    expect(dicht.status).toBe(200);
    expect(dicht.json).toEqual({ dicht: true });
    expect(mem.appSettings[VERLOF_TOEGANG_KEY]).toEqual({ dicht: true });
    expect((await api('GET', '/api/verlof/toegang', { token: 'tok-a' })).json).toEqual({ dicht: true });
    expect(mem.activity.some((r: any) => r.action === 'Verlof dichtgezet voor chauffeurs en techniekers')).toBe(true);

    // Nog eens dichtzetten is geen gebeurtenis.
    const voor = mem.activity.length;
    expect((await zetDicht()).status).toBe(200);
    expect(mem.activity.length).toBe(voor);

    expect((await zetOpen()).json).toEqual({ dicht: false });
    expect((await api('GET', '/api/verlof/toegang', { token: 'tok-a' })).json).toEqual({ dicht: false });
    expect(mem.activity.some((r: any) => r.action === 'Verlof opengezet voor chauffeurs en techniekers')).toBe(true);
  });

  it('weigert een body zonder geldige keuze (400) en bewaart niets', async () => {
    for (const body of [{}, { dicht: 'ja' }, { dicht: 1 }, { dicht: null }]) {
      const res = await api('PUT', '/api/verlof/toegang', { token: 'tok-admin', body });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(mem.appSettings[VERLOF_TOEGANG_KEY]).toBeUndefined();
  });

  it('rommel in de instelling telt als open: alleen een uitdrukkelijk dicht sluit', async () => {
    for (const waarde of ['dicht', true, [], { dicht: 'true' }, { dicht: 1 }, { open: false }]) {
      mem.appSettings[VERLOF_TOEGANG_KEY] = waarde;
      // De cache van 30 s omzeilen zoals een echte wijziging dat doet.
      const { invalidateVerlofToegangCache } = await import('../../api/_lib/verlofToegang');
      invalidateVerlofToegangCache();
      expect((await api('GET', '/api/verlof/toegang', { token: 'tok-a' })).json, JSON.stringify(waarde)).toEqual({ dicht: false });
    }
  });
});

describe('verlof dicht: wat de chauffeur en de technieker niet meer kunnen', () => {
  beforeEach(async () => { expect((await zetDicht()).status).toBe(200); });

  it('een nieuwe aanvraag wordt geweigerd met de vaste zin, er komt niets bij en niemand krijgt een melding', async () => {
    for (const [token, userId] of [['tok-a', '3'], ['tok-tech', '5']] as const) {
      const eigen = mem.leave.filter((l) => l.userId === userId);
      const voor = JSON.stringify(mem.leave);
      const pushes = mem.pushesSent.length;
      const res = await api('POST', '/api/leave', { token, body: [...eigen, nieuweAanvraag(`l-nieuw-${userId}`, userId)] });
      // 409 en geen 403: achter een 403 zet de app "Je hebt hiervoor geen
      // rechten. Vraag de planning als dat niet klopt.", wat de zin
      // tegenspreekt. Exact deze body: zonder `conflict` leest de datalaag
      // het niet als een revisieconflict.
      expect(VERLOF_DICHT_STATUS).toBe(409);
      expect(res.status, token).toBe(VERLOF_DICHT_STATUS);
      expect(res.json, token).toEqual({ error: TEKST, code: VERLOF_DICHT_CODE });
      expect(JSON.stringify(mem.leave), token).toBe(voor);
      expect(mem.pushesSent.length, token).toBe(pushes);
    }
  });

  it('ook een verzoek in een onverwachte vorm krijgt de vaste zin, geen melding over de vorm', async () => {
    const eigen = mem.leave.filter((l) => l.userId === '3');
    for (const body of [[...eigen, 'tekst'], [...eigen, { ...nieuweAanvraag('l-vorm', '3'), comment: ['a'] }]]) {
      const res = await api('POST', '/api/leave', { token: 'tok-a', body });
      expect(res.status).toBe(VERLOF_DICHT_STATUS);
      expect(res.json).toEqual({ error: TEKST, code: VERLOF_DICHT_CODE });
    }
  });

  it('een eigen wachtende aanvraag intrekken wordt geweigerd en de aanvraag blijft staan', async () => {
    // De chauffeur laat zijn wachtende l-a1 weg: open is dat een intrekking.
    const zonder = mem.leave.filter((l) => l.userId === '3' && l.id !== 'l-a1');
    const res = await api('POST', '/api/leave', { token: 'tok-a', body: zonder });
    expect(res.status).toBe(VERLOF_DICHT_STATUS);
    expect(res.json.code).toBe(VERLOF_DICHT_CODE);
    expect(mem.leave.find((l) => l.id === 'l-a1')?.status).toBe('pending');
  });

  it('de bezetting en de limieten zijn niet meer in te kijken (geweigerd met dezelfde zin)', async () => {
    for (const token of ['tok-a', 'tok-tech']) {
      for (const pad of [BEZETTING, '/api/verlof/limieten']) {
        const res = await api('GET', pad, { token });
        expect(res.status, `${token} ${pad}`).toBe(VERLOF_DICHT_STATUS);
        expect(res.json, `${token} ${pad}`).toEqual({ error: TEKST, code: VERLOF_DICHT_CODE });
      }
    }
  });

  it('het eigen verlof blijft leesbaar: Rooster, Mijn week en de ruilcontrole rekenen erop', async () => {
    const res = await api('GET', '/api/leave', { token: 'tok-a' });
    expect(res.status).toBe(200);
    expect(res.json.map((l: any) => l.id).sort()).toEqual(['l-a1', 'l-a2']);
    // De extra vrije dagen leest de datalaag bij elke start: die blijven ook.
    expect((await api('GET', '/api/verlof/feestdagen', { token: 'tok-a' })).status).toBe(200);
  });

  it('het profiel zegt dat het dicht staat, voor elke rol', async () => {
    for (const token of ['tok-a', 'tok-tech', 'tok-planner', 'tok-admin']) {
      const res = await api('GET', '/api/me', { token });
      expect(res.status, token).toBe(200);
      expect(res.json.verlofDicht, token).toBe(true);
    }
  });

  it('ook de sessiestart zegt het: na aanmelden via het formulier is dát antwoord het profiel in de app', async () => {
    // Tegenlezing 02-12: handleLogin zet de gebruiker uit dit antwoord. Zonder
    // het veld zag een chauffeur na het inloggen het echte verlofscherm tot
    // de stille navraag antwoordde.
    for (const token of ['tok-a', 'tok-tech', 'tok-planner', 'tok-admin']) {
      const res = await api('POST', '/api/auth/session', { token, body: { action: 'start' } });
      expect(res.status, token).toBe(200);
      expect(res.json.id, token).toBeTruthy();
      expect(res.json.verlofDicht, token).toBe(true);
    }
  });
});

describe('verlof dicht: planning en beheer werken door', () => {
  beforeEach(async () => { expect((await zetDicht()).status).toBe(200); });

  it('planner en admin lezen de bezetting, de limieten en alle aanvragen', async () => {
    for (const token of ['tok-planner', 'tok-admin']) {
      expect((await api('GET', BEZETTING, { token })).status, token).toBe(200);
      expect((await api('GET', '/api/verlof/limieten', { token })).status, token).toBe(200);
      const lijst = await api('GET', '/api/leave', { token });
      expect(lijst.status, token).toBe(200);
      expect(lijst.json.length, token).toBe(3);
    }
  });

  it('de planner registreert verlof voor een chauffeur', async () => {
    const res = await api('POST', '/api/leave', {
      token: 'tok-planner',
      body: [...mem.leave, { ...nieuweAanvraag('l-registratie', '3'), status: 'approved', decidedAt: '2026-06-15T10:00:00.000Z' }],
    });
    expect(res.status).toBe(200);
    expect(mem.leave.find((l) => l.id === 'l-registratie')?.status).toBe('approved');
  });

  it('de planner beslist een wachtende aanvraag en de chauffeur krijgt zijn melding zoals altijd', async () => {
    const res = await api('PATCH', '/api/leave/l-a1', { token: 'tok-planner', body: { status: 'approved', ifStatus: 'pending' } });
    expect(res.status).toBe(200);
    expect(mem.leave.find((l) => l.id === 'l-a1')?.status).toBe('approved');
    expect(mem.pushesSent.some((p) => p.userIds.includes('3') && p.payload.soort === 'verlof')).toBe(true);
  });
});

describe('verlof weer open: alles zoals voorheen', () => {
  it('na het openzetten kan de chauffeur weer aanvragen en inkijken, en het profiel draagt het veld niet meer', async () => {
    expect((await zetDicht()).status).toBe(200);
    expect((await zetOpen()).status).toBe(200);

    const eigen = mem.leave.filter((l) => l.userId === '3');
    const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...eigen, nieuweAanvraag('l-weer-open', '3')] });
    expect(res.status).toBe(200);
    expect(mem.leave.find((l) => l.id === 'l-weer-open')).toBeTruthy();
    expect((await api('GET', BEZETTING, { token: 'tok-a' })).status).toBe(200);
    expect((await api('GET', '/api/verlof/limieten', { token: 'tok-a' })).status).toBe(200);

    const profiel = await api('GET', '/api/me', { token: 'tok-a' });
    expect(profiel.status).toBe(200);
    expect('verlofDicht' in profiel.json).toBe(false);
    const sessie = await api('POST', '/api/auth/session', { token: 'tok-a', body: { action: 'start' } });
    expect(sessie.status).toBe(200);
    expect('verlofDicht' in sessie.json).toBe(false);
  });

  it('zonder instelling dragen het profiel en de sessiestart het veld niet', async () => {
    for (const token of ['tok-a', 'tok-admin']) {
      expect('verlofDicht' in (await api('GET', '/api/me', { token })).json, token).toBe(false);
      const sessie = await api('POST', '/api/auth/session', { token, body: { action: 'start' } });
      expect(sessie.status, token).toBe(200);
      expect('verlofDicht' in sessie.json, token).toBe(false);
    }
  });
});

describe('verlof dicht: een leesfout is geen open deur', () => {
  it('kan de instelling niet gelezen worden, dan gaat een aanvraag niet door en blijft het profiel werken', async () => {
    // De instelling is onleesbaar (geen ontbrekende tabel, een echte fout).
    Object.defineProperty(mem.appSettings, VERLOF_TOEGANG_KEY, { get() { throw new Error('db weg'); }, configurable: true, enumerable: true });
    const { invalidateVerlofToegangCache } = await import('../../api/_lib/verlofToegang');
    invalidateVerlofToegangCache();

    const eigen = mem.leave.filter((l) => l.userId === '3');
    const voor = mem.leave.length;
    const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...eigen, nieuweAanvraag('l-leesfout', '3')] });
    expect(res.status).toBe(500);
    expect(mem.leave.length).toBe(voor);
    expect((await api('GET', BEZETTING, { token: 'tok-a' })).status).toBe(500);
    expect((await api('GET', '/api/verlof/limieten', { token: 'tok-a' })).status).toBe(500);
    expect((await api('GET', '/api/verlof/toegang', { token: 'tok-a' })).status).toBe(500);

    // Het profiel is informatief: het laadt, zonder het veld. Aanmelden ook.
    const profiel = await api('GET', '/api/me', { token: 'tok-a' });
    expect(profiel.status).toBe(200);
    expect('verlofDicht' in profiel.json).toBe(false);
    const sessie = await api('POST', '/api/auth/session', { token: 'tok-a', body: { action: 'start' } });
    expect(sessie.status).toBe(200);
    expect('verlofDicht' in sessie.json).toBe(false);

    // Staf vraagt de instelling niet op en werkt door.
    expect((await api('GET', BEZETTING, { token: 'tok-planner' })).status).toBe(200);
  });
});
