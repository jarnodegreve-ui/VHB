// @vitest-environment node
import {
  api,
  baseUrl,
  invalidateUsersCache,
  mem,
} from './harnas';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { gzipSync } from 'node:zlib';
import { PLATFORM_GRENS_BYTES, matrixVerzoek, pakBestandIn } from '../lib/bestandInpakken';

/** Een import gaat nooit zonder periode. Deze is ruimer dan elk bestand hier, dus het hele bestand telt. */
const HEEL_BESTAND = { van: '2020-01-01', tot: '2039-12-31' };

describe('beschikbaarheid, wie geen staf is krijgt geen dag van vóór de maandag van deze week (Jarno 02-10)', () => {
  // Zelfde terugblikregel als de Maandplanning: /api/availability gaf elke
  // ingelogde gebruiker per dag wie reed en met welke dienst, ook voor een
  // periode die al lang voorbij is. De wizard van de dienstruil vraagt alleen
  // vandaag en later; een kale fetch op een oude periode mag niets teruggeven.
  // Vrijdag 02/10/2026, 11:00 in Brussel: de grens is maandag 28/09.
  const GRENS = '2026-09-28';
  const NIET_STAF = [
    ['chauffeur', 'tok-a'],
    ['technieker', 'tok-tech'],
    ['chauffeur met "Ook technieker"', 'tok-b'],
  ] as const;
  const STAF = [['planner', 'tok-planner'], ['admin', 'tok-admin']] as const;
  const bereik = (from: string, to: string, token: string, extra = '') =>
    api('GET', `/api/availability?from=${from}&to=${to}${extra}`, { token });
  const dagenVan = (res: { json: any }) => res.json.days.map((d: any) => d.date);
  const reeks = (van: string, aantal: number) => Array.from({ length: aantal }, (_, i) => {
    const d = new Date(`${van}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return d.toISOString().slice(0, 10);
  });

  beforeEach(() => {
    vi.setSystemTime(new Date('2026-10-02T09:00:00Z'));
    mem.users = [
      ...mem.users.map((u: any) => (u.id === '4' ? { ...u, ookTechnieker: true } : u)),
      { id: '5', name: 'Toon Technieker', email: 'tech@vhb.be', role: 'technieker', isActive: true },
    ];
    // Een technieker valt onder dezelfde toestel-gate als een chauffeur.
    mem.devices.push({ userId: '5', deviceToken: 'dev-ok', name: 'Windows-pc · browser', status: 'approved', createdAt: '', lastSeenAt: '', approvedAt: '', approvedBy: 'auto' });
    invalidateUsersCache();
    mem.planning = [
      { id: 'v-1', driverId: '3', date: '2026-09-14', line: '12' },
      { id: 'v-2', driverId: '4', date: '2026-09-27', line: '14' },
      { id: 'v-3', driverId: '3', date: '2026-09-28', line: '12' },
      { id: 'v-4', driverId: '4', date: '2026-10-01', line: '14' },
      { id: 'v-5', driverId: '3', date: '2026-10-05', line: '12' },
    ];
    // 14/09: B staat op bv (een overname kon die dag); 05/10 ook.
    mem.planningMatrix = [
      { id: 'm-oud', source_date: '2026-09-14', day_type: 'week', assignments: { 'Chauffeur A': '12', 'Chauffeur B': 'bv' }, raw_row: '' },
      { id: 'm-nieuw', source_date: '2026-10-05', day_type: 'week', assignments: { 'Chauffeur A': '12', 'Chauffeur B': 'bv' }, raw_row: '' },
    ];
    // Verlof van vóór de grens: ook wie afwezig was hoort bij het verleden.
    mem.leave = [
      { id: 'l-oud', userId: '4', startDate: '2026-09-21', endDate: '2026-09-22', type: 'betaald_verlof', status: 'approved', comment: '', createdAt: '2026-09-01T08:00:00Z', decidedAt: '2026-09-02T08:00:00Z' },
    ];
    mem.swaps = [];
  });

  for (const [wie, token] of NIET_STAF) {
    it(`${wie}: een bereik dat helemaal voorbij is geeft dezelfde vorm zonder dagen, geen fout, en laadt niets`, async () => {
      const res = await bereik('2026-09-01', '2026-09-27', token);
      expect(res.status).toBe(200);
      expect(res.json).toEqual({ from: '2026-09-01', to: '2026-09-27', drivers: [], days: [], zichtbaarVanaf: GRENS });
      // Ook de dag vlak vóór de grens, en met de overname-vlag erbij.
      const zondag = await bereik('2026-09-27', '2026-09-27', token, '&takeover=1');
      expect(zondag.status).toBe(200);
      expect(zondag.json.days).toEqual([]);
      const oud = await bereik('2026-09-14', '2026-09-14', token, '&takeover=1');
      expect(oud.json.days).toEqual([]);
      // Geen planning en geen matrix opgehaald voor een antwoord zonder dagen.
      expect(mem.planningMaandFilters).toEqual([]);
      expect(mem.matrixMaandFilters).toEqual([]);
    });

    it(`${wie}: een bereik over de grens begint op de maandag van deze week`, async () => {
      const res = await bereik('2026-09-14', '2026-10-05', token, '&takeover=1');
      expect(res.status).toBe(200);
      expect(dagenVan(res)).toEqual(reeks(GRENS, 8));
      expect(res.json.zichtbaarVanaf).toBe(GRENS);
      // Niets van vóór de grens: geen dag, geen dienst, geen verlof, geen overname.
      const dagen = JSON.stringify(res.json.days);
      for (const oud of ['2026-09-14', '2026-09-21', '2026-09-22', '2026-09-27']) expect(dagen).not.toContain(oud);
      expect(res.json.days.every((d: any) => d.leave.length === 0)).toBe(true);
      // De dagen erna zijn volledig, zoals voorheen.
      expect(res.json.days[0]).toMatchObject({ date: GRENS, working: ['3'], lines: { '3': '12' } });
      expect(res.json.days[7]).toMatchObject({ date: '2026-10-05', working: ['3'], lines: { '3': '12' }, takeover: { '4': 'bv' } });
      expect(res.json.drivers.map((d: any) => d.id)).toEqual(['3', '4']);
      // De planning van september wordt nog gelezen (28/09 tot 30/09 hoort erbij),
      // maar alleen de rijen vanaf de grens komen in het antwoord.
      expect([...mem.planningMaandFilters].sort()).toEqual(['2026-09', '2026-10']);
    });

    it(`${wie}: de lopende week blijft volledig, ook de dagen die al voorbij zijn, en de toekomst ook`, async () => {
      const week = await bereik(GRENS, '2026-10-04', token);
      expect(dagenVan(week)).toEqual(reeks(GRENS, 7));
      // Donderdag 01/10 is voorbij maar hoort bij de lopende week.
      expect(week.json.days[3]).toMatchObject({ date: '2026-10-01', working: ['4'], lines: { '4': '14' } });
      // Wat de wizard echt vraagt: vandaag tot en met 56 dagen verder.
      const wizard = await bereik('2026-10-02', '2026-11-27', token);
      expect(wizard.status).toBe(200);
      expect(dagenVan(wizard)).toEqual(reeks('2026-10-02', 57));
      expect(wizard.json.days[3]).toMatchObject({ date: '2026-10-05', working: ['3'], lines: { '3': '12' }, free: ['4'] });
    });
  }

  for (const [wie, token] of STAF) {
    it(`${wie} ziet alles zoals voorheen, zonder grens in het antwoord`, async () => {
      const voor = await bereik('2026-09-01', '2026-09-27', token);
      expect(voor.status).toBe(200);
      expect(dagenVan(voor)).toEqual(reeks('2026-09-01', 27));
      expect(Object.keys(voor.json).sort()).toEqual(['days', 'drivers', 'from', 'to']);
      expect(voor.json.days[13]).toMatchObject({ date: '2026-09-14', working: ['3'], lines: { '3': '12' } });
      expect(voor.json.days[20]).toMatchObject({ date: '2026-09-21', leave: ['4'] });
      expect(voor.json.days[26]).toMatchObject({ date: '2026-09-27', working: ['4'], lines: { '4': '14' } });

      const over = await bereik('2026-09-14', '2026-10-05', token, '&takeover=1');
      expect(dagenVan(over)).toEqual(reeks('2026-09-14', 22));
      expect(over.json.days[0]).toMatchObject({ date: '2026-09-14', working: ['3'], takeover: { '4': 'bv' } });
      expect(over.json).not.toHaveProperty('zichtbaarVanaf');

      const na = await bereik('2026-10-05', '2026-10-06', token);
      expect(dagenVan(na)).toEqual(['2026-10-05', '2026-10-06']);
    });
  }

  it('de week wisselt om middernacht in Brussel: zondagavond telt de voorbije week nog, maandag 00:30 niet meer', async () => {
    // Zondag 04/10, 23:30 in Brussel.
    vi.setSystemTime(new Date('2026-10-04T21:30:00Z'));
    const zondag = await bereik('2026-09-25', '2026-10-06', 'tok-a');
    expect(zondag.json.zichtbaarVanaf).toBe(GRENS);
    expect(dagenVan(zondag)).toEqual(reeks(GRENS, 9));
    // Maandag 05/10, 00:30 in Brussel; de klok van de server (UTC) staat nog op zondag.
    vi.setSystemTime(new Date('2026-10-04T22:30:00Z'));
    const maandag = await bereik('2026-09-25', '2026-10-06', 'tok-a');
    expect(maandag.json.zichtbaarVanaf).toBe('2026-10-05');
    expect(dagenVan(maandag)).toEqual(['2026-10-05', '2026-10-06']);
    expect(JSON.stringify(maandag.json.days)).not.toContain('2026-10-01');
    // De week die net voorbij is geeft nu niets meer.
    expect((await bereik(GRENS, '2026-10-04', 'tok-a')).json.days).toEqual([]);
  });

  it('de grens van 120 dagen en de datumcontrole gelden vóór de knip, voor iedereen', async () => {
    for (const token of ['tok-a', 'tok-planner']) {
      const teBreed = await bereik('2026-06-01', '2026-10-05', token);
      expect(teBreed.status).toBe(400);
      expect(teBreed.json.error).toContain('maximaal 120 dagen');
      expect((await bereik('2026-10-05', '2026-10-01', token)).status).toBe(400);
    }
    expect(mem.planningMaandFilters).toEqual([]);
  });
});

describe('planning automatisch bijwerken na het dienstoverzicht', () => {
  const WACHTRIJ = 'rooster_melding_wachtrij';
  const CRON = { headers: { Authorization: 'Bearer test-cron-secret' } };
  const metDienst12 = (patch: Record<string, unknown>) =>
    mem.services.map((s: any) => (s.serviceNumber === '12' ? { ...s, ...patch } : s));
  const automatischLog = () => mem.activity.filter((a: any) => String(a.action).startsWith('Planning automatisch') || String(a.action).startsWith('Planning niet automatisch'));
  const roosterPushes = () => mem.pushesSent.filter((p: any) => p.payload.title === 'Rooster bijgewerkt');
  /** Wachtrij oud genoeg maken zonder de klok te verzetten: de cron kijkt naar `laatsteWijziging`. */
  const maakWachtrijRijp = () => {
    const w: any = mem.appSettings[WACHTRIJ];
    mem.appSettings[WACHTRIJ] = { ...w, laatsteWijziging: new Date(Date.now() - 11 * 60 * 1000).toISOString() };
  };

  // Uitgangspunt van elke test: een planning die klopt met matrix en
  // dienstoverzicht (zoals in productie na een import of heropbouw).
  // 01/07: A rijdt 12, B rijdt 14. 08/07: A rijdt 12, B heeft bv.
  beforeEach(async () => {
    mem.planningCodes = [
      { code: 'bv', category: 'absence', description: 'Betaald verlof', countsAsShift: false, isPaidAbsence: true, isDayOff: false },
      { code: 'vrij', category: 'absence', description: 'Geen dienst', countsAsShift: false, isPaidAbsence: false, isDayOff: true },
    ];
    mem.swaps = [];
    const opbouw = await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
    expect(opbouw.status).toBe(200);
    mem.activity = [];
    mem.pushesSent = [];
    mem.meldingen = [];
    mem.appSettings = {};
  });

  it('de knop met ?droog=1 schrijft niets en geeft per chauffeur de dagen die zouden veranderen (09-10)', async () => {
    // Dienst 12 (chauffeur A, 01/07 en 08/07) krijgt een andere starttijd in
    // het dienstoverzicht; de planning is nog niet bijgewerkt.
    mem.services = metDienst12({ startTime: '08:45' });
    const voor = JSON.stringify(mem.planning);
    const res = await api('POST', '/api/planning/sync-from-matrix?droog=1', { token: 'tok-admin' });
    expect(res.status).toBe(200);
    expect(res.json.droog).toBe(true);
    expect(res.json.plan.totaal).toEqual({ chauffeurs: 1, dagen: 2, erbij: 0, weg: 0, gewijzigd: 2 });
    expect(res.json.plan.chauffeurs).toHaveLength(1);
    expect(res.json.plan.chauffeurs[0]).toMatchObject({ id: '3', naam: 'Chauffeur A' });
    expect(res.json.plan.chauffeurs[0].dagen.map((d: any) => d.dag)).toEqual(['2026-07-01', '2026-07-08']);
    expect(res.json.plan.chauffeurs[0].dagen[0].was[0]).toContain('dienst 12');
    expect(res.json.plan.chauffeurs[0].dagen[0].wordt[0]).toContain('08:45');
    expect(res.json.plan.diensten).toBeGreaterThan(0);
    // Niets geschreven, gelogd of gemeld.
    expect(JSON.stringify(mem.planning)).toBe(voor);
    expect(mem.activity.filter((a: any) => a.action === 'Planning opnieuw opgebouwd')).toEqual([]);
    expect(roosterPushes()).toHaveLength(0);
    // Na de echte heropbouw is er niets meer te doen.
    expect((await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' })).status).toBe(200);
    const leeg = await api('POST', '/api/planning/sync-from-matrix?droog=1', { token: 'tok-admin' });
    expect(leeg.json.plan.totaal.chauffeurs).toBe(0);
    expect(leeg.json.plan.chauffeurs).toEqual([]);
  });

  it('(a) een gewijzigde dienst herbouwt de planning, logt de automatische bron en stelt de melding uit', async () => {
    const res = await api('POST', '/api/services', { token: 'tok-planner', body: metDienst12({ startTime: '08:30', endTime: '16:30' }) });
    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect(res.json.planning).toMatchObject({ status: 'bijgewerkt', gewijzigdeChauffeurs: 1, meldingUitgesteld: true, meldingNaMinuten: 10 });
    const dienst12 = mem.planning.filter((p: any) => String(p.line) === '12');
    expect(dienst12).toHaveLength(2);
    for (const rij of dienst12) expect(rij).toMatchObject({ driverId: '3', startTime: '08:30', endTime: '16:30' });
    // Dienst 14 van chauffeur B is niet aangeraakt.
    expect(mem.planning.find((p: any) => String(p.line) === '14')).toMatchObject({ driverId: '4', startTime: '10:00', endTime: '18:00' });
    // Het logboek noemt de bron; de handmatige knop heeft een andere actie.
    const log = automatischLog();
    expect(log).toHaveLength(1);
    expect(log[0].action).toBe('Planning automatisch bijgewerkt');
    expect(log[0].message).toContain('wijziging in het dienstoverzicht');
    expect(mem.activity.some((a: any) => a.action === 'Planning opnieuw opgebouwd')).toBe(false);
    // Nog geen push: chauffeur A staat in de wachtrij.
    expect(roosterPushes()).toHaveLength(0);
    expect(Object.keys((mem.appSettings[WACHTRIJ] as any).basis)).toEqual(['3']);
  });

  it('(b) een save zonder inhoudelijk verschil bouwt niets op', async () => {
    const voor = mem.planning;
    const res = await api('POST', '/api/services', { token: 'tok-planner', body: mem.services.map((s: any) => ({ ...s })) });
    expect(res.status).toBe(200);
    expect(res.json.planning).toEqual({ status: 'niet-nodig' });
    expect(mem.planning).toBe(voor);
    expect(automatischLog()).toHaveLength(0);
    expect(mem.appSettings[WACHTRIJ]).toBeUndefined();
  });

  it('(b) verse ids bij een Excel-import van identieke diensten tellen niet als wijziging', async () => {
    const voor = mem.planning;
    const res = await api('POST', '/api/services', {
      token: 'tok-admin', headers: { 'x-bulk-replace': '1', 'x-dienstregeling': 'dr-sep', 'x-collection-revision': (await api('GET', '/api/services', { token: 'tok-admin' })).headers.get('x-collection-revision')! },
      body: mem.services.map((s: any, i: number) => ({ ...s, id: `vers-${i}` })),
    });
    expect(res.status).toBe(200);
    expect(res.json.planning).toEqual({ status: 'niet-nodig' });
    expect(mem.planning).toBe(voor);
  });

  it('(b) een gewijzigde dienst die niemand rijdt schrijft de planning niet opnieuw weg', async () => {
    const voor = mem.planning;
    const res = await api('POST', '/api/services', {
      token: 'tok-planner',
      body: mem.services.map((s: any) => (s.serviceNumber === '10' ? { ...s, startTime: '05:45' } : s)),
    });
    expect(res.status).toBe(200);
    expect(res.json.planning).toEqual({ status: 'ongewijzigd' });
    expect(mem.planning).toBe(voor);
    expect(roosterPushes()).toHaveLength(0);
  });

  it('(c) een geblokkeerde heropbouw laat de save slagen en meldt de blokkade', async () => {
    mem.planningMatrix = [...mem.planningMatrix, { id: 'm-x', source_date: '2026-07-09', day_type: 'week', assignments: { 'Chauffeur A': 'XYZ' }, raw_row: '' }];
    const voor = mem.planning;
    const res = await api('POST', '/api/services', { token: 'tok-planner', body: metDienst12({ startTime: '08:30' }) });
    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    // De diensten zijn wél opgeslagen…
    expect(mem.services.find((s: any) => s.serviceNumber === '12').startTime).toBe('08:30');
    // …de planning niet, en het antwoord zegt waarom en waarheen.
    expect(res.json.planning).toMatchObject({ status: 'geblokkeerd', reden: 'onbekende-codes', unknownCodes: ['XYZ'] });
    expect(res.json.planning.melding).toContain('XYZ');
    expect(res.json.planning.melding).toContain('Beheer planning');
    expect(mem.planning).toBe(voor);
    expect(automatischLog().map((a: any) => a.action)).toEqual(['Planning niet automatisch bijgewerkt']);
    expect(roosterPushes()).toHaveLength(0);
  });

  it('(c) weigert automatisch te herverdelen: een dienst die de heropbouw zou laten verdwijnen blokkeert', async () => {
    // Testdienst die niet in de matrix staat (System Debug): de knop zou hem
    // wissen, de automatische weg blijft eraf.
    mem.planning = [...mem.planning, { id: 'test-1', driverId: '4', date: '2026-07-09', line: '15', startTime: '11:00', endTime: '19:00' }];
    const voor = mem.planning;
    const res = await api('POST', '/api/services', { token: 'tok-planner', body: metDienst12({ startTime: '08:30' }) });
    expect(res.status).toBe(200);
    expect(res.json.planning).toMatchObject({ status: 'geblokkeerd', reden: 'toewijzing' });
    expect(res.json.planning.melding).toContain('09/07/2026 dienst 15');
    expect(mem.planning).toBe(voor);
  });

  it('(c) vult een gewiste planning niet stil opnieuw', async () => {
    mem.planning = [];
    const res = await api('POST', '/api/services', { token: 'tok-planner', body: metDienst12({ startTime: '08:30' }) });
    expect(res.status).toBe(200);
    expect(res.json.planning).toMatchObject({ status: 'overgeslagen', reden: 'lege-planning' });
    expect(mem.planning).toEqual([]);
  });

  it('(c) zonder matrix valt er niets bij te werken, en dat is geen fout', async () => {
    mem.planningMatrix = [];
    const voor = mem.planning;
    const res = await api('POST', '/api/services', { token: 'tok-planner', body: metDienst12({ startTime: '08:30' }) });
    expect(res.status).toBe(200);
    expect(res.json.planning).toMatchObject({ status: 'overgeslagen', reden: 'geen-matrix' });
    expect(mem.planning).toBe(voor);
    expect(automatischLog()).toHaveLength(0);
  });

  it('(c) een databasefout in de heropbouw laat de save niet mislukken', async () => {
    mem.planningVervangenFaalt = true;
    const voor = mem.planning;
    const res = await api('POST', '/api/services', { token: 'tok-planner', body: metDienst12({ startTime: '08:30' }) });
    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect(mem.services.find((s: any) => s.serviceNumber === '12').startTime).toBe('08:30');
    expect(res.json.planning.status).toBe('mislukt');
    expect(res.json.planning.melding).toContain('Beheer planning');
    expect(mem.planning).toBe(voor);
    expect(automatischLog().map((a: any) => a.action)).toEqual(['Planning niet automatisch bijgewerkt']);
  });

  it('(d) een goedgekeurde en een afgehandelde ruil overleven de automatische heropbouw', async () => {
    // Overname 08/07 (goedgekeurd): dienst 12 van A naar B. Handmatige wissel
    // 01/07 (afgehandeld): dienst 14 van B naar A. Eerst opbouwen mét de
    // ruilen, zodat de planning de wissels al bevat zoals na een goedkeuring.
    mem.planningMatrix = mem.planningMatrix.map((r: any) => (r.id === 'm-1' ? { ...r, assignments: { 'Chauffeur A': '12', 'Chauffeur B': 'vrij' } } : r));
    mem.swaps = [
      { id: 's-goed', shiftId: 'x', requesterId: '3', targetDriverId: '4', status: 'approved', reason: '', createdAt: '2026-06-20T08:00:00', decidedAt: '2026-06-21T08:00:00', swapType: 'overname', shiftDate: '2026-07-08', shiftLine: '12' },
      { id: 's-klaar', shiftId: 'y', requesterId: '4', targetDriverId: '3', status: 'completed', reason: '', createdAt: '2026-06-22T08:00:00', decidedAt: '2026-06-23T08:00:00', swapType: 'overname', shiftDate: '2026-07-01', shiftLine: '14' },
    ];
    // Als overname zou A op 01/07 zowel 12 als 14 krijgen. De geldige
    // handmatige wissel geeft 12 in ruil voor 14.
    const voor = structuredClone(mem.planning);
    const dubbel = await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
    expect(dubbel.status).toBe(400);
    expect(dubbel.json.error).toContain('01/07/2026');
    expect(mem.planning).toEqual(voor);
    mem.swaps[1] = { ...mem.swaps[1], swapType: 'ruil', returnDate: '2026-07-01', returnCode: '12' };
    const geldig = await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
    expect(geldig.status).toBe(200);
    mem.pushesSent = [];
    mem.appSettings = {};
    expect(mem.planning.find((p: any) => p.date === '2026-07-08' && String(p.line) === '12').driverId).toBe('4');

    const res = await api('POST', '/api/services', {
      token: 'tok-planner',
      body: mem.services.map((s: any) => (s.serviceNumber === '12' ? { ...s, startTime: '08:30' } : s.serviceNumber === '14' ? { ...s, endTime: '18:30' } : s)),
    });
    expect(res.status).toBe(200);
    expect(res.json.planning.status).toBe('bijgewerkt');
    // Nieuwe tijden, en de gewisselde diensten staan nog bij de overnemer.
    expect(mem.planning.find((p: any) => p.date === '2026-07-08' && String(p.line) === '12')).toMatchObject({ driverId: '4', startTime: '08:30' });
    expect(mem.planning.find((p: any) => p.date === '2026-07-01' && String(p.line) === '14')).toMatchObject({ driverId: '3', endTime: '18:30' });
    expect(mem.planning.find((p: any) => p.date === '2026-07-01' && String(p.line) === '12')).toMatchObject({ driverId: '4', startTime: '08:30' });
  });

  it('de knop meldt alleen wie iets ziet veranderen, met de dagen en wat er nu staat (09-10, ronde 6)', async () => {
    // Dienst 12 (chauffeur A, 01/07 en 08/07) krijgt een andere starttijd;
    // dienst 14 (chauffeur B) blijft gelijk.
    mem.services = metDienst12({ startTime: '08:45' });
    const res = await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
    expect(res.status).toBe(200);
    expect(res.json.notifiedDrivers).toBe(1);
    expect(roosterPushes()).toHaveLength(1);
    expect(roosterPushes()[0].userIds).toEqual(['3']);
    expect(roosterPushes()[0].payload.body).toBe('Je rooster is gewijzigd: wo 01/07 dienst 12, wo 08/07 dienst 12. Bekijk je rooster.');
    // Niets gewijzigd = niemand een melding.
    mem.pushesSent = [];
    await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
    expect(roosterPushes()).toHaveLength(0);
  });

  it('een wachtrij van vóór 09-10 (één afdruk per chauffeur) meldt nog, zonder dagen', async () => {
    mem.appSettings[WACHTRIJ] = { laatsteWijziging: new Date(Date.now() - 11 * 60 * 1000).toISOString(), basis: { '3': 'afdruk-van-vroeger', '4': 'ook-oud' } };
    // Chauffeur B wordt tegen de oude afdruk vergeleken: die kan nooit gelijk
    // zijn aan een verzonnen tekst, dus ook hij hoort het. Dat is de prijs van
    // één overgang; daarna draagt elke wachtrij dag-afdrukken.
    const rijp = await api('GET', '/api/cron/rooster-meldingen', CRON);
    expect(rijp.json).toMatchObject({ status: 'verstuurd', ontvangers: 2 });
    expect(roosterPushes()).toHaveLength(1);
    expect(roosterPushes()[0].userIds.sort()).toEqual(['3', '4']);
    expect(roosterPushes()[0].payload.body).toBe('Je rooster is gewijzigd, bekijk je diensten.');
    expect(mem.appSettings[WACHTRIJ]).toEqual({ laatsteWijziging: null, basis: {} });
  });

  it('geen salvo: drie saves na elkaar geven na de rust één melding per chauffeur', async () => {
    for (const startTime of ['08:10', '08:20', '08:30']) {
      const res = await api('POST', '/api/services', { token: 'tok-planner', body: metDienst12({ startTime }) });
      expect(res.json.planning.status).toBe('bijgewerkt');
    }
    expect(roosterPushes()).toHaveLength(0);
    // Te vroeg: de cron wacht.
    const vroeg = await api('GET', '/api/cron/rooster-meldingen', CRON);
    expect(vroeg.json).toMatchObject({ status: 'wacht', ontvangers: 0 });
    expect(roosterPushes()).toHaveLength(0);

    maakWachtrijRijp();
    const rijp = await api('GET', '/api/cron/rooster-meldingen', CRON);
    expect(rijp.json).toMatchObject({ status: 'verstuurd', ontvangers: 1 });
    expect(roosterPushes()).toHaveLength(1);
    expect(roosterPushes()[0].userIds).toEqual(['3']);
    // Met de dagen en de dienst erbij (09-10, ronde 6): chauffeur A rijdt dienst 12 op 01/07 en 08/07.
    expect(roosterPushes()[0].payload.body).toBe('Je rooster is gewijzigd: wo 01/07 dienst 12, wo 08/07 dienst 12. Bekijk je rooster.');
    // Wachtrij leeg: een volgende beurt verstuurt niets meer.
    const daarna = await api('GET', '/api/cron/rooster-meldingen', CRON);
    expect(daarna.json).toMatchObject({ status: 'leeg' });
    expect(roosterPushes()).toHaveLength(1);
  });

  it('geen salvo: wie na een vergissing weer zijn oude rooster heeft, krijgt geen melding', async () => {
    await api('POST', '/api/services', { token: 'tok-planner', body: metDienst12({ startTime: '09:00' }) });
    await api('POST', '/api/services', { token: 'tok-planner', body: metDienst12({ startTime: '08:00' }) });
    maakWachtrijRijp();
    const res = await api('GET', '/api/cron/rooster-meldingen', CRON);
    expect(res.json).toMatchObject({ status: 'verstuurd', ontvangers: 0 });
    expect(roosterPushes()).toHaveLength(0);
  });

  it('de cron is afgeschermd met het cron-geheim', async () => {
    expect((await api('GET', '/api/cron/rooster-meldingen')).status).toBe(401);
    expect((await api('GET', '/api/cron/rooster-meldingen', { token: 'tok-admin' })).status).toBe(401);
  });

  it('de handmatige knop neemt de wachtrij mee: meteen één melding, daarna niets meer van de cron', async () => {
    await api('POST', '/api/services', { token: 'tok-planner', body: metDienst12({ startTime: '08:30' }) });
    expect(roosterPushes()).toHaveLength(0);
    // De knop zelf wijzigt niets meer (de planning is al actueel), maar
    // chauffeur A wacht nog op zijn melding.
    const knop = await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
    expect(knop.status).toBe(200);
    expect(knop.json.notifiedDrivers).toBe(1);
    expect(roosterPushes().map((p: any) => p.userIds)).toEqual([['3']]);
    expect(mem.activity.some((a: any) => a.action === 'Planning opnieuw opgebouwd')).toBe(true);
    const cron = await api('GET', '/api/cron/rooster-meldingen', CRON);
    expect(cron.json).toMatchObject({ status: 'leeg' });
    expect(roosterPushes()).toHaveLength(1);
  });

  it('schreef iemand anders tijdens het rekenen in de planning, dan rekent de heropbouw één keer opnieuw', async () => {
    // Lezingen: poging 1 vóór = 7, vlak voor het schrijven = 8 (import of
    // ruil kwam ertussen) → opnieuw; poging 2 vóór = 8, daarna = 8 → schrijven.
    mem.planningVersies = [7, 8, 8];
    const res = await api('POST', '/api/services', { token: 'tok-planner', body: metDienst12({ startTime: '08:30' }) });
    expect(res.status).toBe(200);
    expect(res.json.planning.status).toBe('bijgewerkt');
    expect(mem.planning.filter((p: any) => String(p.line) === '12').every((p: any) => p.startTime === '08:30')).toBe(true);
  });

  it('blijft de planning wijzigen tijdens het rekenen, dan schrijft de heropbouw niet en slaagt de save toch', async () => {
    mem.planningVersies = 'loopt';
    const voor = mem.planning;
    const res = await api('POST', '/api/services', { token: 'tok-planner', body: metDienst12({ startTime: '08:30' }) });
    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect(res.json.planning.status).toBe('bezet');
    expect(res.json.planning.melding).toContain('Beheer planning');
    expect(mem.planning).toBe(voor);
    // Dezelfde toestand op de knop: 409, niets geschreven.
    const knop = await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
    expect(knop.status).toBe(409);
    expect(mem.planning).toBe(voor);
  });
});

describe('delta-endpoints (PATCH per record, anti-race)', () => {
  it('laat de planner een verlofaanvraag goedkeuren via PATCH', async () => {
    const res = await api('PATCH', '/api/leave/l-a1', { token: 'tok-planner', body: { status: 'approved', ifStatus: 'pending' } });
    expect(res.status).toBe(200);
    expect(res.json.leave.status).toBe('approved');
    expect(res.json.leave.decidedAt).toBeTruthy();
    expect(mem.leave.find((l) => l.id === 'l-a1')?.status).toBe('approved');
    // De aanvrager kreeg e-mail-equivalent push.
    expect(mem.pushesSent.find((p) => p.payload.title === 'Verlof goedgekeurd')?.userIds).toEqual(['3']);
  });

  it('bewaart de reden bij een afwijzing via PATCH: op het record, in het log, in de mail en de push', async () => {
    const { sendLeaveDecisionEmail } = await import('../../api/_lib/email.js');
    vi.mocked(sendLeaveDecisionEmail).mockClear();
    const res = await api('PATCH', '/api/leave/l-a1', { token: 'tok-planner', body: { status: 'rejected', ifStatus: 'pending', reden: "  Die week zijn er al te veel collega's vrij.  " } });
    expect(res.status).toBe(200);
    const reden = "Die week zijn er al te veel collega's vrij.";
    expect(res.json.leave.beslisReden).toBe(reden);
    expect(mem.leave.find((l) => l.id === 'l-a1')?.beslisReden).toBe(reden);
    expect(mem.activity.find((a: any) => a.action === 'Verlof afgewezen' && a.entityId === 'l-a1')?.message).toContain(`Reden: ${reden}`);
    expect(vi.mocked(sendLeaveDecisionEmail).mock.calls[0]?.[0]).toMatchObject({ action: 'rejected', reden });
    expect(mem.pushesSent.find((p) => p.payload.title === 'Verlof afgewezen')?.payload.body).toContain(`Reden: ${reden}`);
  });

  it('negeert de reden bij een goedkeuring en weigert een te lange of niet-tekstuele reden (400)', async () => {
    const goed = await api('PATCH', '/api/leave/l-a1', { token: 'tok-planner', body: { status: 'approved', ifStatus: 'pending', reden: 'hoort er niet bij' } });
    expect(goed.status).toBe(200);
    expect(goed.json.leave.beslisReden).toBeUndefined();
    expect(mem.activity.find((a: any) => a.action === 'Verlof goedgekeurd' && a.entityId === 'l-a1')?.message).not.toContain('Reden');

    const teLang = await api('PATCH', '/api/leave/l-b1', { token: 'tok-planner', body: { status: 'rejected', ifStatus: 'pending', reden: 'x'.repeat(501) } });
    expect(teLang.status).toBe(400);
    const geenTekst = await api('PATCH', '/api/leave/l-b1', { token: 'tok-planner', body: { status: 'rejected', ifStatus: 'pending', reden: { tekst: 'nee' } } });
    expect(geenTekst.status).toBe(400);
    expect(mem.leave.find((l) => l.id === 'l-b1')?.status).toBe('pending');
  });

  it('detecteert een race: tweede beslisser krijgt 409 en de eerste beslissing blijft staan', async () => {
    const eerste = await api('PATCH', '/api/leave/l-a1', { token: 'tok-planner', body: { status: 'approved', ifStatus: 'pending' } });
    expect(eerste.status).toBe(200);
    const tweede = await api('PATCH', '/api/leave/l-a1', { token: 'tok-admin', body: { status: 'rejected', ifStatus: 'pending' } });
    expect(tweede.status).toBe(409);
    expect(tweede.json.currentStatus).toBe('approved');
    expect(mem.leave.find((l) => l.id === 'l-a1')?.status).toBe('approved');
  });

  it('weigert een leave-PATCH zonder ifStatus (400), spiegel van de swaps-guard', async () => {
    const res = await api('PATCH', '/api/leave/l-a1', { token: 'tok-planner', body: { status: 'approved' } });
    expect(res.status).toBe(400);
    expect(mem.leave.find((l) => l.id === 'l-a1')?.status).toBe('pending');
  });

  it('weigert een overgang uit een afgehandelde leave-status, rejected → approved (409)', async () => {
    mem.leave = [{ id: 'l-r', userId: '3', startDate: '2026-08-10', endDate: '2026-08-12', type: 'betaald_verlof', status: 'rejected', createdAt: '2026-07-01T08:00:00Z', decidedAt: '2026-07-02T08:00:00Z' }];
    const res = await api('PATCH', '/api/leave/l-r', { token: 'tok-admin', body: { status: 'approved', ifStatus: 'rejected' } });
    expect(res.status).toBe(409);
    expect(mem.leave.find((l) => l.id === 'l-r')?.status).toBe('rejected');
  });

  it('geeft 404 voor een intussen ingetrokken aanvraag en 403 voor chauffeurs', async () => {
    const weg = await api('PATCH', '/api/leave/bestaat-niet', { token: 'tok-planner', body: { status: 'approved', ifStatus: 'pending' } });
    expect(weg.status).toBe(404);
    const chauffeur = await api('PATCH', '/api/leave/l-a1', { token: 'tok-a', body: { status: 'approved', ifStatus: 'pending' } });
    expect(chauffeur.status).toBe(403);
  });

  it('laat de aangezochte collega accepteren via PATCH (zonder decidedAt) en de planner daarna goedkeuren', async () => {
    const accept = await api('PATCH', '/api/swaps/s-1', { token: 'tok-b', body: { status: 'accepted', ifStatus: 'pending' } });
    expect(accept.status).toBe(200);
    expect(accept.json.swap.status).toBe('accepted');
    expect(accept.json.swap.decidedAt).toBeFalsy();

    const approve = await api('PATCH', '/api/swaps/s-1', { token: 'tok-planner', body: { status: 'approved', ifStatus: 'accepted' } });
    expect(approve.status).toBe(200);
    expect(approve.json.swap.decidedAt).toBeTruthy();
    expect(mem.swaps.find((s) => s.id === 's-1')?.status).toBe('approved');
  });

  it('handhaaft de force-approve-regel ook op het delta-pad', async () => {
    const planner = await api('PATCH', '/api/swaps/s-1', { token: 'tok-planner', body: { status: 'approved', ifStatus: 'pending' } });
    expect(planner.status).toBe(403);
    const admin = await api('PATCH', '/api/swaps/s-1', { token: 'tok-admin', body: { status: 'approved', ifStatus: 'pending' } });
    expect(admin.status).toBe(200);
  });

  it('weigert een PATCH zonder ifStatus (400), anders geldt stil last-write-wins', async () => {
    const res = await api('PATCH', '/api/swaps/s-1', { token: 'tok-planner', body: { status: 'approved' } });
    expect(res.status).toBe(400);
  });

  it('weigert een chauffeur die niet de aangezochte collega is (403)', async () => {
    // Chauffeur A is requester van s-1, niet target — accepteren mag niet.
    const res = await api('PATCH', '/api/swaps/s-1', { token: 'tok-a', body: { status: 'accepted', ifStatus: 'pending' } });
    expect(res.status).toBe(403);
  });

  it('laat geen enkele stafrol "accepted" schrijven, instemming is niet te vervalsen', async () => {
    // De force-approve-regel blokkeerde alleen pending → approved in één stap.
    // Via pending → accepted → approved was instemming alsnog te faken, mét
    // een push "<collega> accepteerde de ruil" naar de aanvrager als bewijs.
    const planner = await api('PATCH', '/api/swaps/s-1', { token: 'tok-planner', body: { status: 'accepted', ifStatus: 'pending' } });
    expect(planner.status).toBe(403);

    // Ook een admin niet: die heeft de directe pending → approved-weg al.
    const admin = await api('PATCH', '/api/swaps/s-1', { token: 'tok-admin', body: { status: 'accepted', ifStatus: 'pending' } });
    expect(admin.status).toBe(403);

    // De ruil staat dus nog steeds op pending — stap 2 kan niet volgen.
    expect(mem.swaps.find((s) => s.id === 's-1')?.status).toBe('pending');
  });

  it('blokkeert de twee-staps-vervalsing ook op het array-pad (POST)', async () => {
    const scoped = mem.swaps.map((s) => (s.id === 's-1' ? { ...s, status: 'accepted' } : s));
    const res = await api('POST', '/api/swaps', { token: 'tok-planner', body: scoped });
    expect(res.status).toBe(403);
    expect(mem.swaps.find((s) => s.id === 's-1')?.status).toBe('pending');
  });
});

describe('optimistic concurrency (revisie-tokens, anti-overschrijf)', () => {
  const REV = 'x-collection-revision';

  it('GET /api/services geeft een revisie-header', async () => {
    const res = await api('GET', '/api/services', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    expect(res.headers.get(REV)).toBeTruthy();
  });

  it('dezelfde data geeft een stabiele revisie (geen vals conflict)', async () => {
    const a = await api('GET', '/api/services', { token: 'tok-planner' });
    const b = await api('GET', '/api/services', { token: 'tok-admin' });
    expect(a.headers.get(REV)).toBe(b.headers.get(REV));
  });

  it('POST met de juiste base-revisie slaagt en geeft een nieuwe revisie terug', async () => {
    const get = await api('GET', '/api/services', { token: 'tok-planner' });
    const rev = get.headers.get(REV)!;
    const edited = mem.services.map((s, i) => (i === 0 ? { ...s, startTime: '05:30' } : s));
    const res = await api('POST', '/api/services', { token: 'tok-planner', body: edited, headers: { [REV]: rev } });
    expect(res.status).toBe(200);
    const newRev = res.headers.get(REV);
    expect(newRev).toBeTruthy();
    expect(newRev).not.toBe(rev); // inhoud veranderde → andere revisie
    expect(mem.services[0].startTime).toBe('05:30');
  });

  it('POST met een verouderde base-revisie geeft 409 en slaat niets op', async () => {
    const edited = mem.services.map((s, i) => (i === 0 ? { ...s, startTime: '05:30' } : s));
    const res = await api('POST', '/api/services', { token: 'tok-planner', body: edited, headers: { [REV]: 'verouderd-token', 'x-dienstregeling': 'dr-sep' } });
    expect(res.status).toBe(409);
    expect(res.json.conflict).toBe('revision');
    expect(mem.services[0].startTime).toBe('06:00');
  });

  it('POST zonder revisie-header wordt geweigerd met 428 en slaat niets op (controle-ronde 05-09, punt 8)', async () => {
    const edited = mem.services.map((s, i) => (i === 0 ? { ...s, startTime: '05:30' } : s));
    const res = await api('POST', '/api/services', { token: 'tok-planner', body: edited, revisie: null, headers: { 'x-dienstregeling': 'dr-sep' } });
    expect(res.status).toBe(428);
    expect(res.json.conflict).toBe('revision-missing');
    expect(mem.services[0].startTime).toBe('06:00');
  });

  it('chauffeur-payloads (swaps/leave, delta-gereconstrueerd) hebben geen revisie nodig', async () => {
    const own = mem.leave.filter((l: any) => String(l.userId) === '3');
    const res = await api('POST', '/api/leave', { token: 'tok-a', body: own, revisie: null });
    expect(res.status).toBe(200);
  });

  it('twee-beheerders-race: de tweede save overschrijft de eerste niet (409)', async () => {
    const a = await api('GET', '/api/services', { token: 'tok-admin' });
    const revA = a.headers.get(REV)!;
    // Beheerder B laadt vers en slaat op.
    const b = await api('GET', '/api/services', { token: 'tok-planner' });
    const editedB = mem.services.map((s, i) => (i === 0 ? { ...s, serviceNumber: 'B' } : s));
    const bSave = await api('POST', '/api/services', { token: 'tok-planner', body: editedB, headers: { [REV]: b.headers.get(REV)! } });
    expect(bSave.status).toBe(200);
    // Beheerder A slaat op met de inmiddels verouderde revisie → geweigerd.
    const editedA = mem.services.map((s, i) => (i === 0 ? { ...s, serviceNumber: 'A' } : s));
    const aSave = await api('POST', '/api/services', { token: 'tok-admin', body: editedA, headers: { [REV]: revA } });
    expect(aSave.status).toBe(409);
    expect(mem.services[0].serviceNumber).toBe('B'); // B's wijziging blijft staan
  });

  // Tot 26-12 sloeg een import de revisiecheck over. Maar hij neemt de afwijkende uren per dagtype over van de lijst op het scherm.
  it('een import vervangt alleen de lijst die op het scherm stond: een oude revisie is een 409, de verse gaat door', async () => {
    const importeer = (rev: string) => api('POST', '/api/services', { token: 'tok-admin', body: mem.services.slice(0, 2), headers: { [REV]: rev, 'x-bulk-replace': '1', 'x-dienstregeling': 'dr-sep' } });
    const voor = mem.services;
    expect((await importeer('maakt-wel-uit')).status).toBe(409);
    expect(mem.services).toBe(voor);
    expect((await importeer((await api('GET', '/api/services', { token: 'tok-admin' })).headers.get(REV)!)).status).toBe(200);
    expect(mem.services).toHaveLength(2);
  });

  it('gebruikers: een login (lastLogin/activeSessions) verandert de revisie niet, geen valse 409 (controle-ronde 27-08)', async () => {
    const get = await api('GET', '/api/users', { token: 'tok-admin' });
    expect(get.status).toBe(200);
    const rev = get.headers.get(REV)!;
    expect(rev).toBeTruthy();
    // Iemand logt in: sessie-velden muteren server-side, buiten gebruikersbeheer om.
    mem.users = mem.users.map((u: any, i: number) => (i === 0 ? { ...u, lastLogin: '2026-08-27T21:00:00.000Z', activeSessions: (u.activeSessions ?? 0) + 1 } : u));
    const again = await api('GET', '/api/users', { token: 'tok-admin' });
    expect(again.headers.get(REV)).toBe(rev);
    // De admin-save met de "oude" revisie mag gewoon door.
    const edited = mem.users.map((u: any, i: number) => (i === 0 ? { ...u, phone: '0470 00 00 00' } : u));
    const save = await api('POST', '/api/users', { token: 'tok-admin', body: edited, headers: { [REV]: rev } });
    expect(save.status).toBe(200);
    expect(mem.users[0].phone).toBe('0470 00 00 00');
    // Een échte wijziging door een ander (naam) blijft wél een conflict.
    mem.users = mem.users.map((u: any, i: number) => (i === 1 ? { ...u, name: `${u.name} (gewijzigd)` } : u));
    const stale = await api('POST', '/api/users', { token: 'tok-admin', body: edited, headers: { [REV]: rev } });
    expect(stale.status).toBe(409);
  });

  it('handhaaft de revisie ook op updates en planningscodes', async () => {
    const upd = await api('POST', '/api/updates', { token: 'tok-planner', body: mem.updates, headers: { [REV]: 'oud' } });
    expect(upd.status).toBe(409);
    mem.planningCodes = [{ code: 'V', description: 'Verlof', category: 'absence' }];
    const pc = await api('POST', '/api/planning-codes', { token: 'tok-planner', body: [], headers: { [REV]: 'oud' } });
    expect(pc.status).toBe(409);
  });
});

describe('planning-horizon (x-planning-tot)', () => {
  // Jarno 22-11: de planning loopt tot de laatste dag met minstens één dienst.
  // Lege dagen en dagen met alleen afwezigheid op het einde van de matrix
  // tellen niet. De mock draait de échte beslissing (api/_lib/planningGrens.ts);
  // de opgebouwde planning volgt de matrix, zoals na elke import.
  const rij = (dag: string, assignments: Record<string, string>) => ({ id: `m-${dag}`, source_date: dag, day_type: 'week', assignments, raw_row: '' });
  const dienst = (dag: string, line = '12') => ({ id: `p-${dag}`, driverId: '3', date: dag, line, startTime: '08:00', endTime: '16:00' });
  const horizon = async (token = 'tok-a') => {
    const res = await api('GET', '/api/planning', { token });
    expect(res.status).toBe(200);
    return res.headers.get('x-planning-tot');
  };
  const laatsteVanBord = async () => (await api('GET', '/api/month-planning?month=2027-01', { token: 'tok-planner' })).json.geimporteerd.laatste;

  beforeEach(() => {
    mem.planningCodes = [
      { code: 'bv', description: 'Betaald verlof', category: 'leave' },
      { code: 'ziek', description: 'Ziek', category: 'absence' },
      { code: 'vrij', description: 'Vrij', category: 'absence' },
      { code: 'opl', description: 'Opleiding', category: 'training' },
      { code: 'eek1', description: 'Schoolrit Eeklo', category: 'service' },
    ];
  });

  it('GET /api/planning geeft de laatste dag met een dienst mee, ook aan een chauffeur', async () => {
    mem.planningMatrix = [rij('2026-08-05', { 'Chauffeur A': '12' }), rij('2026-11-08', { 'Chauffeur A': '12' })];
    mem.planning = [dienst('2026-08-05'), dienst('2026-11-08')];
    expect(await horizon()).toBe('2026-11-08');
    expect(await horizon('tok-planner')).toBe('2026-11-08');
  });

  it('lege dagen op het einde van de matrix tellen niet (de upload van Jarno: planning tot 03/01, rijen tot 31/01)', async () => {
    const leeg = Array.from({ length: 28 }, (_, i) => rij(`2027-01-${String(i + 4).padStart(2, '0')}`, i % 2 ? {} : { 'Chauffeur A': '', 'Chauffeur B': ' ' }));
    mem.planningMatrix = [rij('2027-01-02', { 'Chauffeur A': '12' }), rij('2027-01-03', { 'Chauffeur A': '12', 'Chauffeur B': 'vrij' }), ...leeg];
    mem.planning = [dienst('2027-01-02'), dienst('2027-01-03')];
    expect(await horizon()).toBe('2027-01-03');
    // Het rooster en de maandplanning lezen dezelfde dag.
    expect(await laatsteVanBord()).toBe('2027-01-03');
  });

  it('dagen met alleen afwezigheid, leestekens of een onbekende code op het einde tellen evenmin', async () => {
    mem.planningMatrix = [
      rij('2027-01-03', { 'Chauffeur A': '12' }),
      rij('2027-01-04', { 'Chauffeur A': 'BV', 'Chauffeur B': 'ziek' }),
      rij('2027-01-05', { 'Chauffeur A': 'vrij', 'Chauffeur B': 'OPL' }),
      rij('2027-01-06', { 'Chauffeur A': '-', 'Chauffeur B': '?' }),
      rij('2027-01-07', { 'Chauffeur A': 'xyz' }),
    ];
    mem.planning = [dienst('2027-01-03')];
    expect(await horizon()).toBe('2027-01-03');
    expect(await laatsteVanBord()).toBe('2027-01-03');
  });

  it('een code-dienst (schoolrit, zonder rijen in de planning) na de laatste planningdag telt wel', async () => {
    mem.planningMatrix = [
      rij('2027-01-03', { 'Chauffeur A': '12' }),
      rij('2027-01-04', { 'Chauffeur A': 'bv' }),
      rij('2027-01-05', { 'Chauffeur A': 'bv', 'Chauffeur B': 'EEK1' }),
      rij('2027-01-06', { 'Chauffeur A': 'bv' }),
    ];
    mem.planning = [dienst('2027-01-03')];
    expect(await horizon()).toBe('2027-01-05');
    expect(await laatsteVanBord()).toBe('2027-01-05');
  });

  it('lege dagen midden in de planning veranderen niets: alleen het einde telt', async () => {
    mem.planningMatrix = [rij('2027-01-03', { 'Chauffeur A': '12' }), rij('2027-01-04', {}), rij('2027-01-05', { 'Chauffeur A': '12' })];
    mem.planning = [dienst('2027-01-03'), dienst('2027-01-05')];
    expect(await horizon()).toBe('2027-01-05');
  });

  // Gewijzigd na de tegenlezing (was: geen horizon, `laatste: null`). Zonder
  // één planningrij kent de regel de gewone diensten niet; dan geldt de grens
  // van vóór 22-11, de laatste matrixrij.
  it('een matrix zonder opgebouwde planning houdt de grens van vroeger: de laatste matrixrij', async () => {
    mem.planningMatrix = [rij('2027-01-04', { 'Chauffeur A': 'bv' }), rij('2027-01-05', {})];
    mem.planning = [];
    expect(await horizon()).toBe('2027-01-05');
    expect((await api('GET', '/api/month-planning?month=2027-01', { token: 'tok-planner' })).json.geimporteerd).toEqual({ eerste: '2027-01-04', laatste: '2027-01-05' });
  });

  it('planning gewist terwijl de matrix er staat: de grens valt niet op de laatste schoolrit en Openstaande diensten houdt zijn bereik', async () => {
    // Gewone diensten t/m 03/01, de laatste schoolrit op 18/12.
    mem.planningMatrix = [
      rij('2026-12-18', { 'Chauffeur A': '12', 'Chauffeur B': 'EEK1' }),
      rij('2026-12-19', { 'Chauffeur A': '12' }),
      rij('2027-01-03', { 'Chauffeur A': '12' }),
    ];
    mem.planning = [];
    expect(await horizon()).toBe('2027-01-03');
    expect(await laatsteVanBord()).toBe('2027-01-03');
    // Openstaande diensten gaf zonder grens geen rijen en geen bereik meer. Overzicht per
    // chauffeur leest dezelfde `geimporteerd`-grenzen (eerste en laatste, hierboven getoetst);
    // zijn lader leest de medewerkers buiten de opslagmock en draait hier niet.
    const res = await api('GET', '/api/rapporten/openstaande-diensten?van=2026-12-01&tot=2027-01-31', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    expect(res.json.bereik?.tot).toBe('2027-01-03');
  });

  it('een staart langer dan het maximum valt terug op de laatste matrixrij', async () => {
    const dagNa = (n: number) => new Date(Date.UTC(2027, 0, 3 + n)).toISOString().slice(0, 10);
    mem.planningMatrix = [rij('2027-01-03', { 'Chauffeur A': '12' }), ...Array.from({ length: 150 }, (_, i) => rij(dagNa(i + 1), {}))];
    mem.planning = [dienst('2027-01-03')];
    expect(await horizon()).toBe(dagNa(150));
  });

  it('zonder matrix valt hij terug op de laatste opgebouwde dienst', async () => {
    mem.planningMatrix = [];
    const res = await api('GET', '/api/planning', { token: 'tok-a' });
    expect(res.status).toBe(200);
    const laatste = mem.planning.map((r: any) => String(r.date ?? '')).sort().pop();
    expect(res.headers.get('x-planning-tot')).toBe(laatste);
  });
});

describe('de grens van de planning in het import-voorbeeld, het Maandoverzicht en de rapporten (Jarno 24-11)', () => {
  // De upload van Jarno: matrixrijen tot en met 31/01/2027, maar van 04/01 tot
  // 31/01 staat er in geen enkele cel iets. De grens is 03/01 (#841). De mock
  // draait de échte beslissing (api/_lib/planningGrens.ts); de opgebouwde
  // planning volgt de matrix, zoals na elke import.
  const rij = (dag: string, assignments: Record<string, string>) => ({ id: `m-${dag}`, source_date: dag, day_type: 'week', assignments, raw_row: '' });
  const dienst = (dag: string, driverId: string, line: string) => ({ id: `p-${dag}-${driverId}`, driverId, date: dag, line, startTime: '08:00', endTime: '16:00' });
  const LEEG = Array.from({ length: 28 }, (_, i) => rij(`2027-01-${String(i + 4).padStart(2, '0')}`, {}));
  const verlof = (id: string, userId: string, startDate: string, endDate: string, type: string) => ({
    id, userId, startDate, endDate, type, status: 'approved', comment: '', createdAt: '2026-12-01T08:00:00Z', decidedAt: '2026-12-02T08:00:00Z',
  });

  beforeEach(() => {
    mem.planningCodes = [
      { code: 'bv', description: 'Betaald verlof', category: 'leave', isPaidAbsence: true },
      { code: 'ziek', description: 'Ziek', category: 'absence' },
      { code: 'vrij', description: 'Vrij', category: 'absence', isDayOff: true },
    ];
    mem.planningMatrix = [
      rij('2027-01-01', { 'Chauffeur A': '12', 'Chauffeur B': 'vrij' }),
      rij('2027-01-02', { 'Chauffeur A': '12', 'Chauffeur B': '14' }),
      rij('2027-01-03', { 'Chauffeur A': '12', 'Chauffeur B': '14' }),
      ...LEEG,
    ];
    mem.planning = [
      dienst('2027-01-01', '3', '12'), dienst('2027-01-02', '3', '12'), dienst('2027-01-03', '3', '12'),
      dienst('2027-01-02', '4', '14'), dienst('2027-01-03', '4', '14'),
    ];
    mem.leave = [];
    mem.swaps = [];
  });

  describe('import-voorbeeld', () => {
    const KOP = ['datum', 'dagtype', 'Chauffeur A', 'Chauffeur B', 'aantal'];
    const serial = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse('1899-12-30T00:00:00Z')) / 86400000);
    const voorbeeld = async (dagen: string[]) => {
      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([KOP, ...dagen.map((d) => [serial(d), 'W', '12', '14', 2])]), 'praktijk');
      const xlsxBase64 = (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
      const res = await api('POST', '/api/planning-matrix/preview', { token: 'tok-planner', body: { xlsxBase64 } });
      expect(res.status).toBe(200);
      return res.json;
    };
    /** De dagen strikt tussen twee dagen: wat het scherm "dagen zonder planning" noemt. */
    const tussen = (van: string, tot: string) => Math.round((Date.parse(tot) - Date.parse(van)) / 86400000) - 1;

    it('actief t/m de laatste dag met een dienst; een bestand vanaf 01/02 laat de 28 lege dagen als gat zien', async () => {
      const vb = await voorbeeld(['2027-02-01', '2027-02-02']);
      expect(vb.existingStart).toBe('2027-01-01');
      expect(vb.existingEnd).toBe('2027-01-03');
      expect(vb.startDate).toBe('2027-02-01');
      expect(tussen(vb.existingEnd, vb.startDate)).toBe(28);
      // De tellingen blijven matrixrijen: niets in het bereik, alle 31 rijen van januari blijven staan (ook de lege).
      expect(vb.replacedExistingDays).toBe(0);
      expect(vb.retainedDays).toBe(31);
    });

    it('een bestand vanaf 04/01 sluit aan: geen gat, en de lege rijen in het bereik tellen als vervangen', async () => {
      const vb = await voorbeeld(['2027-01-04', '2027-01-05']);
      expect(vb.existingEnd).toBe('2027-01-03');
      expect(tussen(vb.existingEnd, vb.startDate)).toBe(0);
      expect(vb.replacedExistingDays).toBe(2);
      expect(vb.retainedDays).toBe(29);
    });

    it('een bestand dat midden in de lege rijen begint, telt de lege dagen ervoor als gat', async () => {
      const vb = await voorbeeld(['2027-01-15']);
      expect(tussen(vb.existingEnd, vb.startDate)).toBe(11);
      expect(vb.retainedDays).toBe(30);
    });

    it('een grens die niet te lezen is geeft het voorbeeld van vóór 24-11: de laatste matrixrij, met een waarschuwing', async () => {
      const storage = await import('../../api/_lib/storage.js');
      const spion = vi.spyOn(storage, 'getPlanningMatrixGrenzen').mockRejectedValueOnce(new Error('verbinding weg'));
      const waarschuwing = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const vb = await voorbeeld(['2027-02-01']);
        expect(vb.existingStart).toBe('2027-01-01');
        expect(vb.existingEnd).toBe('2027-01-31');
        expect(vb.retainedDays).toBe(31);
        expect(spion).toHaveBeenCalled();
        expect(waarschuwing.mock.calls.some((c) => String(c[0]).includes('grens van de planning is niet gelezen'))).toBe(true);
      } finally {
        spion.mockRestore();
        waarschuwing.mockRestore();
      }
    });

    it('een grens buiten de gelezen matrix (een import ertussen) valt ook terug op de laatste matrixrij', async () => {
      const storage = await import('../../api/_lib/storage.js');
      const spion = vi.spyOn(storage, 'getPlanningMatrixGrenzen').mockResolvedValueOnce({ eerste: '2027-01-01', laatste: '2027-03-31' });
      const waarschuwing = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const vb = await voorbeeld(['2027-02-01']);
        expect(vb.existingEnd).toBe('2027-01-31');
        expect(waarschuwing.mock.calls.some((c) => String(c[0]).includes('valt buiten de gelezen matrix'))).toBe(true);
      } finally {
        spion.mockRestore();
        waarschuwing.mockRestore();
      }
    });

    it('zonder matrix: geen bestaande planning, zoals vroeger', async () => {
      mem.planningMatrix = [];
      const vb = await voorbeeld(['2027-02-01']);
      expect(vb.existingStart).toBeNull();
      expect(vb.existingEnd).toBeNull();
      expect(vb.retainedDays).toBe(0);
    });
  });

  describe('Maandoverzicht (format=summary), tweede Excel-tabblad en Overzicht per chauffeur', () => {
    beforeEach(() => {
      mem.leave = [
        // B: betaald verlof over de grens heen (03/01 overdekt zijn 14, daarna lege rijen).
        verlof('l-g1', '4', '2027-01-03', '2027-01-12', 'betaald_verlof'),
        // A: ziek alleen na de grens.
        verlof('l-g2', '3', '2027-01-20', '2027-01-21', 'ziekte'),
      ];
    });
    const CIJFERS = ['diensten', 'minuten', 'anderWerk', 'ziek', 'betaald', 'vrij', 'dagen'] as const;
    const xlsx = async () => {
      const raw = await fetch(`${baseUrl}/api/month-planning?month=2027-01&format=xlsx`, { headers: { Authorization: 'Bearer tok-planner', 'X-Device-Token': 'dev-ok' } });
      expect(raw.status).toBe(200);
      const XLSX = await import('xlsx');
      const wb = XLSX.read(Buffer.from(await raw.arrayBuffer()), { type: 'buffer' });
      return {
        praktijk: XLSX.utils.sheet_to_json<any[]>(wb.Sheets['praktijk'], { header: 1, raw: true }),
        overzicht: XLSX.utils.sheet_to_json<any[]>(wb.Sheets['maandoverzicht'], { header: 1, raw: true }),
      };
    };

    it('scherm, export en rapport tellen tot en met 03/01, zonder het verlof en de ziekte erna', async () => {
      const summary = (await api('GET', '/api/month-planning?month=2027-01&format=summary', { token: 'tok-planner' })).json;
      const perNaam = Object.fromEntries(summary.rijen.map((r: any) => [r.naam, r]));
      expect(perNaam['Chauffeur A']).toMatchObject({ diensten: 3, ziek: 0, betaald: 0, dagen: 3 });
      expect(perNaam['Chauffeur B']).toMatchObject({ diensten: 1, vrij: 1, betaald: 1, ziek: 0, dagen: 3 });
      expect(summary.totaal).toMatchObject({ diensten: 4, ziek: 0, betaald: 1, vrij: 1, dagen: 6 });
      // `dagen` = de getelde dagen van de maand.
      expect(summary.dagen).toBe(3);

      // Tweede tabblad: dezelfde cijfers, en de kop zegt over hoeveel dagen en
      // sinds 26-11 ook tot wanneer (de maand is op de grens gekapt).
      const { praktijk, overzicht } = await xlsx();
      expect(overzicht[1][0]).toBe('Stand ná dienstruilen, toewijzingen en geregistreerde afwezigheden (3 dagen, t/m 03/01/2027). Uren = som van de dienstsegmenten uit het Dienstoverzicht; diensten zonder tijden tellen alleen in de dagtelling.');
      const kop = (overzicht[3] as any[]).map(String);
      const kolom = (naam: string) => kop.indexOf(naam);
      for (const naam of ['Chauffeur A', 'Chauffeur B']) {
        const r = overzicht.find((x) => x[0] === naam)!;
        expect([r[kolom('diensten')], r[kolom('ziek')], r[kolom('betaalde afwezigheid')], r[kolom('vrij')], r[kolom('dagen ingepland')]], naam)
          .toEqual([perNaam[naam].diensten, perNaam[naam].ziek, perNaam[naam].betaald, perNaam[naam].vrij, perNaam[naam].dagen]);
      }

      // Rapport Overzicht per chauffeur: de pure opbouw met de bronnen van zijn lader (de lader
      // zelf leest de medewerkers buiten de opslagmock) en de grenzen die de route geeft.
      const bord = (await api('GET', '/api/month-planning?month=2027-01', { token: 'tok-planner' })).json;
      expect(bord.geimporteerd).toEqual({ eerste: '2027-01-01', laatste: '2027-01-03' });
      const { bouwOverzichtPerChauffeur } = await import('../../api/_lib/rapporten/planning');
      const rapport = bouwOverzichtPerChauffeur({
        rows: mem.planningMatrix, users: mem.users, services: mem.services, codes: mem.planningCodes, leave: mem.leave, swaps: mem.swaps, grenzen: bord.geimporteerd,
      } as any, { van: '2027-01-01', tot: '2027-01-31', keuzes: {} });
      for (const r of summary.rijen) {
        const rij = rapport.rijen.find((x) => x.id === r.driverId)!;
        for (const cijfer of CIJFERS) expect(rij[cijfer], `${r.naam}: ${cijfer}`).toBe(r[cijfer]);
      }

      // Niet afgekapt: het bord (de client dempt de dagen na de grens zelf) en het eerste tabblad.
      expect(bord.dates).toHaveLength(31);
      expect(bord.cells['4']['2027-01-05'].code).toBe('bv');
      expect(bord.cells['3']['2027-01-20'].code).toBe('ziek');
      expect(praktijk).toHaveLength(32);
      const kolomB = (praktijk[0] as any[]).map(String).indexOf('Chauffeur B');
      const serial0105 = Math.round((Date.parse('2027-01-05T00:00:00Z') - Date.parse('1899-12-30T00:00:00Z')) / 86400000);
      expect(praktijk.find((x) => Number(x[0]) === serial0105)![kolomB]).toBe('bv');
    });

    it('ook wat de Excel zelf na de grens zet telt niet: verlof, vrij, opleiding die als dienst telt en een dienst zonder uren', async () => {
      // Tegenlezing 24-11: de kap haalt alles na de grens weg, niet alleen de overlay.
      mem.leave = [];
      mem.planningCodes = [...mem.planningCodes, { code: 'opl', description: 'Opleiding', category: 'training', countsAsShift: true }];
      // Een dienst zonder geldige uren: de opbouw maakt er geen planningrij van, dus hij verlegt de grens niet.
      mem.services = [...mem.services, { id: 'd99', serviceNumber: '99', startTime: '', endTime: '' }];
      const naGrens: Record<string, Record<string, string>> = {
        '2027-01-05': { 'Chauffeur B': 'bv' },
        '2027-01-06': { 'Chauffeur A': 'opl' },
        '2027-01-07': { 'Chauffeur B': 'vrij' },
        '2027-01-08': { 'Chauffeur A': '99' },
      };
      mem.planningMatrix = mem.planningMatrix.map((r: any) => (naGrens[r.source_date] ? { ...r, assignments: naGrens[r.source_date] } : r));

      // Eerst: de grens blijft 03/01, anders bewijst de rest niets.
      const bord = (await api('GET', '/api/month-planning?month=2027-01', { token: 'tok-planner' })).json;
      expect(bord.geimporteerd).toEqual({ eerste: '2027-01-01', laatste: '2027-01-03' });
      // Het bord toont ze nog (de client dempt de dagen na de grens zelf), en het eerste tabblad ook.
      expect([bord.cells['4']['2027-01-05'].code, bord.cells['3']['2027-01-06'].code, bord.cells['4']['2027-01-07'].code, bord.cells['3']['2027-01-08'].code])
        .toEqual(['bv', 'opl', 'vrij', '99']);
      const { praktijk, overzicht } = await xlsx();
      const kolomA = (praktijk[0] as any[]).map(String).indexOf('Chauffeur A');
      const serial0106 = Math.round((Date.parse('2027-01-06T00:00:00Z') - Date.parse('1899-12-30T00:00:00Z')) / 86400000);
      expect(praktijk.find((x) => Number(x[0]) === serial0106)![kolomA]).toBe('opl');

      // Scherm, tweede tabblad en rapport: alleen 01/01 tot 03/01.
      const summary = (await api('GET', '/api/month-planning?month=2027-01&format=summary', { token: 'tok-planner' })).json;
      const perNaam = Object.fromEntries(summary.rijen.map((r: any) => [r.naam, r]));
      expect(perNaam['Chauffeur A']).toMatchObject({ diensten: 3, anderWerk: 0, dagen: 3 });
      expect(perNaam['Chauffeur B']).toMatchObject({ diensten: 2, betaald: 0, vrij: 1, dagen: 3 });
      expect(summary.totaal).toMatchObject({ diensten: 5, anderWerk: 0, betaald: 0, vrij: 1, dagen: 6 });
      expect(summary.dagen).toBe(3);
      expect(String(overzicht[1][0])).toContain('(3 dagen, t/m 03/01/2027)');
      const kop = (overzicht[3] as any[]).map(String);
      const kolom = (naam: string) => kop.indexOf(naam);
      for (const naam of ['Chauffeur A', 'Chauffeur B']) {
        const r = overzicht.find((x) => x[0] === naam)!;
        expect([r[kolom('diensten')], r[kolom('ander werk')], r[kolom('betaalde afwezigheid')], r[kolom('vrij')], r[kolom('dagen ingepland')]], naam)
          .toEqual([perNaam[naam].diensten, perNaam[naam].anderWerk, perNaam[naam].betaald, perNaam[naam].vrij, perNaam[naam].dagen]);
      }
      const { bouwOverzichtPerChauffeur, maandoverzichtVan } = await import('../../api/_lib/rapporten/planning');
      const bron = { rows: mem.planningMatrix, users: mem.users, services: mem.services, codes: mem.planningCodes, leave: mem.leave, swaps: mem.swaps, grenzen: bord.geimporteerd } as any;
      const rapport = bouwOverzichtPerChauffeur(bron, { van: '2027-01-01', tot: '2027-01-31', keuzes: {} });
      for (const r of summary.rijen) {
        const rij = rapport.rijen.find((x) => x.id === r.driverId)!;
        for (const cijfer of CIJFERS) expect(rij[cijfer], `${r.naam}: ${cijfer}`).toBe(r[cijfer]);
      }

      // Wat de kap weghaalt: zonder grens telden de vier codes wel mee.
      const vroeger = Object.fromEntries(maandoverzichtVan('2027-01', bron, null).rijen.map((r) => [r.naam, r]));
      expect(vroeger['Chauffeur A']).toMatchObject({ diensten: 4, anderWerk: 1, dagen: 5 });
      expect(vroeger['Chauffeur B']).toMatchObject({ diensten: 2, betaald: 1, vrij: 2, dagen: 5 });
    });

    it('zonder enige dienstregeling tellen scherm en Excel met de gewone dienstenlijst: dezelfde cijfers', async () => {
      const telling = async () => ({ scherm: (await api('GET', '/api/month-planning?month=2027-01&format=summary', { token: 'tok-planner' })).json, excel: (await xlsx()).overzicht });
      const met = await telling();
      expect(met.scherm.totaal).toMatchObject({ diensten: 4, minuten: 4 * 480 });
      mem.dienstregelingen = [];
      expect(await telling()).toEqual(met);
    });

    it('een afwijking per dagtype samen met een nieuwe dienstregeling: het hele antwoord, het hele tabblad en de opbouw van het rapport', async () => {
      // Dienst 12 rijdt op woensdag (23) korter. Vanaf 11/01 geldt een nieuwe dienstregeling: andere uren, ook op woensdag.
      mem.dienstregelingen = [{ id: 'dr-oud', geldigVanaf: '2026-09-01' }, { id: 'dr-nieuw', geldigVanaf: '2027-01-11' }];
      mem.services = [
        { id: 'o1', dienstregelingId: 'dr-oud', serviceNumber: '12', startTime: '08:00', endTime: '16:00', varianten: [{ dagtypes: ['23'], startTime: '08:00', endTime: '12:15' }] },
        { id: 'n1', dienstregelingId: 'dr-nieuw', serviceNumber: '12', startTime: '22:00', endTime: '02:30', varianten: [{ dagtypes: ['23'], startTime: '07:00', endTime: '08:10', startTime2: '15:30', endTime2: '17:00' }] },
      ];
      mem.planningCodes = [...mem.planningCodes, { code: 'eek', description: 'Ander werk', category: 'service', countsAsShift: true }];
      // Een naam en een code die in Excel met een formule verward kunnen worden.
      mem.users = mem.users.map((u: any) => (u.id === '4' ? { ...u, name: '=Chauffeur B' } : u));
      mem.leave = [verlof('l-g4', '4', '2027-01-12', '2027-01-12', 'ziekte')];
      const dag = (datum: string, dagtype: string, a: string, b: string) => ({ ...rij(datum, { 'Chauffeur A': a, '=Chauffeur B': b }), day_type: dagtype });
      mem.planningMatrix = [
        dag('2027-01-05', '22', '12', '12'), dag('2027-01-06', '23', '12', 'vrij'), dag('2027-01-07', '24', 'EEK', '+ta'),
        dag('2027-01-12', '22', '12', '12'), dag('2027-01-13', '23', '12', 'bv'), dag('2027-01-14', '24', '', '+ta'),
        // Na de grens van de planning: telt niet meer mee.
        dag('2027-01-15', '25', 'vrij', 'vrij'),
      ];
      mem.planning = [dienst('2027-01-05', '3', '12'), dienst('2027-01-14', '3', '12')];

      const summary = (await api('GET', '/api/month-planning?month=2027-01&format=summary', { token: 'tok-planner' })).json;
      const rijA = { driverId: '3', naam: 'Chauffeur A', diensten: 4, minuten: 480 + 255 + 270 + 160, anderWerk: 1, ziek: 0, betaald: 0, vrij: 0, overig: [], dagen: 5 };
      const rijB = { driverId: '4', naam: '=Chauffeur B', diensten: 1, minuten: 480, anderWerk: 0, ziek: 1, betaald: 1, vrij: 1, overig: [{ code: '+ta', keren: 2 }], dagen: 6 };
      expect(summary).toEqual({
        month: '2027-01', dagen: 6, rijen: [rijB, rijA],
        totaal: { diensten: 5, minuten: 1645, anderWerk: 1, ziek: 1, betaald: 1, vrij: 1, overig: 2, dagen: 11 },
      });

      expect((await xlsx()).overzicht).toEqual([
        ['Maandoverzicht 2027-01'],
        ['Stand ná dienstruilen, toewijzingen en geregistreerde afwezigheden (6 dagen, t/m 14/01/2027). Uren = som van de dienstsegmenten uit het Dienstoverzicht; diensten zonder tijden tellen alleen in de dagtelling.'],
        [],
        ['chauffeur', 'diensten', 'uren diensten', 'ander werk', 'ziek', 'betaalde afwezigheid', 'vrij', 'overig', 'dagen ingepland'],
        ["'=Chauffeur B", 1, '8:00', 0, 1, 1, 1, "'+ta×2", 6],
        ['Chauffeur A', 4, '19:25', 1, 0, 0, 0, '', 5],
        [],
        ['totaal', 5, '27:25', 1, 1, 1, 1, 2, 11],
      ]);

      const { bouwOverzichtPerChauffeur } = await import('../../api/_lib/rapporten/planning');
      const { getServicesPerVersie } = await import('../../api/_lib/storage.js');
      const rapport = bouwOverzichtPerChauffeur({
        rows: mem.planningMatrix, users: mem.users, ...(await getServicesPerVersie()), codes: mem.planningCodes, leave: mem.leave, swaps: mem.swaps, grenzen: { eerste: '2027-01-05', laatste: '2027-01-14' },
      } as any, { van: '2027-01-01', tot: '2027-01-31', keuzes: {} });
      const inRapport = ({ driverId, overig, ...cijfers }: any) => ({ id: driverId, sectie: null, ...cijfers, overig: overig.reduce((n: number, o: any) => n + o.keren, 0) });
      expect(rapport.rijen).toEqual([inRapport(rijB), inRapport(rijA)]);
    });

    it('zonder grens (laatste null) terwijl de matrix er staat: niets wordt afgekapt, het gedrag van vóór 24-11', async () => {
      const storage = await import('../../api/_lib/storage.js');
      // Twee verzoeken (summary en xlsx): een blijvende mock, hersteld in finally.
      const spion = vi.spyOn(storage, 'getPlanningMatrixGrenzen').mockResolvedValue({ eerste: '2027-01-01', laatste: null });
      try {
        const summary = (await api('GET', '/api/month-planning?month=2027-01&format=summary', { token: 'tok-planner' })).json;
        expect(summary.dagen).toBe(31);
        const perNaam = Object.fromEntries(summary.rijen.map((r: any) => [r.naam, r]));
        // A: de ziekte van 20 en 21/01 telt mee. B: het betaald verlof van 03/01 tot 12/01 telt helemaal.
        expect(perNaam['Chauffeur A']).toMatchObject({ diensten: 3, ziek: 2, dagen: 5 });
        expect(perNaam['Chauffeur B']).toMatchObject({ diensten: 1, vrij: 1, betaald: 10, dagen: 12 });
        const { overzicht } = await xlsx();
        expect(String(overzicht[1][0])).toContain('(31 dagen)');
        const kop = (overzicht[3] as any[]).map(String);
        const b = overzicht.find((x) => x[0] === 'Chauffeur B')!;
        expect([b[kop.indexOf('betaalde afwezigheid')], b[kop.indexOf('dagen ingepland')]]).toEqual([10, 12]);
        expect(spion).toHaveBeenCalledTimes(2);
      } finally {
        spion.mockRestore();
      }
    });

    it('een maand na de grens telt niets; zonder matrix een lege telling', async () => {
      mem.planningMatrix = [...mem.planningMatrix, rij('2027-02-01', {}), rij('2027-02-02', {})];
      mem.leave = [verlof('l-g3', '4', '2027-02-01', '2027-02-02', 'betaald_verlof')];
      const feb = (await api('GET', '/api/month-planning?month=2027-02&format=summary', { token: 'tok-planner' })).json;
      expect(feb.dagen).toBe(0);
      expect(feb.totaal.betaald).toBe(0);
      mem.planningMatrix = [];
      const leeg = (await api('GET', '/api/month-planning?month=2027-01&format=summary', { token: 'tok-planner' })).json;
      expect(leeg).toMatchObject({ dagen: 0, totaal: { dagen: 0 } });
    });

    it('de kop van het tweede tabblad noemt de grens zodra de maand erover loopt, ook als de matrix op de grens stopt (26-11)', async () => {
      const KOP = (telling: string) => `Stand ná dienstruilen, toewijzingen en geregistreerde afwezigheden (${telling}). Uren = som van de dienstsegmenten uit het Dienstoverzicht; diensten zonder tijden tellen alleen in de dagtelling.`;
      const tabbladen = async (maand: string) => {
        const raw = await fetch(`${baseUrl}/api/month-planning?month=${maand}&format=xlsx`, { headers: { Authorization: 'Bearer tok-planner', 'X-Device-Token': 'dev-ok' } });
        expect(raw.status).toBe(200);
        const XLSX = await import('xlsx');
        const wb = XLSX.read(Buffer.from(await raw.arrayBuffer()), { type: 'buffer' });
        return {
          praktijk: XLSX.utils.sheet_to_json<any[]>(wb.Sheets['praktijk'], { header: 1, raw: true }),
          overzicht: XLSX.utils.sheet_to_json<any[]>(wb.Sheets['maandoverzicht'], { header: 1, raw: true }),
        };
      };
      const december = Array.from({ length: 31 }, (_, i) => rij(`2026-12-${String(i + 1).padStart(2, '0')}`, { 'Chauffeur A': '12' }));
      mem.planningMatrix = [...december, ...mem.planningMatrix, rij('2027-02-01', {}), rij('2027-02-02', {})];
      // Eerst: de grens blijft 03/01, anders bewijst de rest niets.
      expect((await api('GET', '/api/month-planning?month=2027-01', { token: 'tok-planner' })).json.geimporteerd.laatste).toBe('2027-01-03');

      // Een maand helemaal vóór de grens: de kop van vroeger, byte voor byte.
      expect((await tabbladen('2026-12')).overzicht[1][0]).toBe(KOP('31 dagen'));
      // Een maand helemaal na de grens: met lege rijen (02/2027) en zonder rijen (03/2027).
      expect((await tabbladen('2027-02')).overzicht[1][0]).toBe(KOP('0 dagen, t/m 03/01/2027'));
      expect((await tabbladen('2027-03')).overzicht[1][0]).toBe(KOP('0 dagen, t/m 03/01/2027'));
      // Alleen de kop wijzigt: de rest van het tabblad is de telling van de dagen tot de grens.
      const jan = await tabbladen('2027-01');
      expect(jan.overzicht[1][0]).toBe(KOP('3 dagen, t/m 03/01/2027'));
      const summary = (await api('GET', '/api/month-planning?month=2027-01&format=summary', { token: 'tok-planner' })).json;
      const kop = (jan.overzicht[3] as any[]).map(String);
      const totaalRij = jan.overzicht[jan.overzicht.length - 1] as any[];
      expect(totaalRij[0]).toBe('totaal');
      expect(totaalRij[kop.indexOf('dagen ingepland')]).toBe(summary.totaal.dagen);
      expect(totaalRij[kop.indexOf('diensten')]).toBe(summary.totaal.diensten);

      // Stopt de matrix zelf op de grens, dan noemt de kop de grens toch: januari
      // loopt erover, en of er na de grens nog lege rijen staan ziet de
      // loonadministratie niet (tegenlezing 26-11). Dezelfde cijfers geven
      // hetzelfde tabblad; het eerste tabblad toont alleen die drie dagen.
      mem.planningMatrix = mem.planningMatrix.filter((r: any) => r.source_date <= '2027-01-03');
      const kort = await tabbladen('2027-01');
      expect(kort.overzicht[1][0]).toBe(KOP('3 dagen, t/m 03/01/2027'));
      expect(kort.overzicht).toEqual(jan.overzicht);
      expect(kort.praktijk).toHaveLength(4);
    });

    it('valt de grens op de laatste dag van de maand, dan loopt de maand er niet over: de kop van vroeger (26-11)', async () => {
      const januari = Array.from({ length: 31 }, (_, i) => `2027-01-${String(i + 1).padStart(2, '0')}`);
      mem.planningMatrix = januari.map((d) => rij(d, { 'Chauffeur A': '12' }));
      mem.planning = januari.map((d) => dienst(d, '3', '12'));
      const grens = async () => (await api('GET', '/api/month-planning?month=2027-01', { token: 'tok-planner' })).json.geimporteerd.laatste;
      const kop = async () => String((await xlsx()).overzicht[1][0]);
      expect(await grens()).toBe('2027-01-31');
      expect(await kop()).toContain('afwezigheden (31 dagen). Uren');

      // Een dag eerder, en de matrix stopt ook daar: januari loopt één dag over de grens.
      mem.planningMatrix = mem.planningMatrix.filter((r: any) => r.source_date < '2027-01-31');
      mem.planning = mem.planning.filter((p: any) => p.date < '2027-01-31');
      expect(await grens()).toBe('2027-01-30');
      expect(await kop()).toContain('afwezigheden (30 dagen, t/m 30/01/2027). Uren');
    });
  });

  describe('Openstaande diensten', () => {
    beforeEach(() => {
      mem.coverageExpectations = { week: ['12', '14'] } as any;
    });

    it('het rapport noemt geen dienst na de grens; het scherm (de dekking zelf) stopt er sinds 24-11 ook', async () => {
      const res = await api('GET', '/api/rapporten/openstaande-diensten?van=2027-01-01&tot=2027-01-31', { token: 'tok-planner' });
      expect(res.status).toBe(200);
      // Alleen 01/01: B is vrij en dienst 14 staat open. Van 04/01 tot 31/01 niets.
      expect(res.json.rijen.map((r: any) => [r.datum, r.dienst, r.reden])).toEqual([['2027-01-01', '14', 'Niet toegewezen']]);
      expect(res.json.bereik).toEqual({ van: '2027-01-01', tot: '2027-01-03' });
      // berekenDekkingsGaten stopt op dezelfde grens (24-11): dagen t/m 03/01,
      // de grens in `planningTot`, en geen lege rij van 04/01 met elke dienst open.
      const scherm = (await api('GET', '/api/coverage-gaps?from=2027-01-01&to=2027-01-31', { token: 'tok-planner' })).json;
      expect(scherm.days.map((d: any) => d.date)).toEqual(['2027-01-01', '2027-01-02', '2027-01-03']);
      expect(scherm.planningTot).toBe('2027-01-03');
      expect(scherm.days.find((d: any) => d.date === '2027-01-04')).toBeUndefined();
      // Tot de grens zoals vroeger: op 01/01 staat dienst 14 open, net als in het rapport.
      expect(scherm.days.map((d: any) => [d.date, d.missing])).toEqual([['2027-01-01', ['14']], ['2027-01-02', []], ['2027-01-03', []]]);
    });

    it('met de grens op de laatste matrixrij: het gedrag van vroeger', async () => {
      mem.planningMatrix = mem.planningMatrix.filter((r: any) => r.source_date <= '2027-01-03');
      mem.planningMatrix.push(rij('2027-01-04', { 'Chauffeur A': '12' }));
      mem.planning.push(dienst('2027-01-04', '3', '12'));
      const res = await api('GET', '/api/rapporten/openstaande-diensten?van=2027-01-01&tot=2027-01-31', { token: 'tok-planner' });
      expect(res.json.rijen.map((r: any) => [r.datum, r.dienst])).toEqual([['2027-01-01', '14'], ['2027-01-04', '14']]);
      expect(res.json.bereik).toEqual({ van: '2027-01-01', tot: '2027-01-04' });
    });
  });
});

// Beveiligingsscan 01-10: deze route schreef de rijen ongezien weg, en een
// tijd als "Infinity:00" liet daarna de agenda-feed van die chauffeur hangen.
// De regel zelf (alle vormen) staat in src/planningTijden.test.ts.
describe('handmatige planning-save: tijden (POST /api/planning)', () => {
  const nieuweRij = (over: Record<string, unknown> = {}) => ({ id: 'sh-nieuw', driverId: '3', date: '2026-07-09', line: '4103', startTime: '05:11', endTime: '13:11', ...over });
  let bewaard: any[] | null = null;
  const spionnen: Array<{ mockRestore: () => void }> = [];
  beforeEach(async () => {
    bewaard = null;
    // De mock kent geen planning-tabel; hier vangen we alleen op wat de route
    // zou wegschrijven.
    const storage = await import('../../api/_lib/storage.js');
    spionnen.push(vi.spyOn(storage, 'savePlanningData').mockImplementation(async (data: any) => { bewaard = data; }));
  });
  afterEach(() => { for (const spion of spionnen.splice(0)) spion.mockRestore(); });

  it.each([
    ['tok-admin', 'endTime', 'Infinity:00'],
    ['tok-planner', 'startTime', '1e300:00'],
    ['tok-admin', 'startTime', '99999999:00'],
    ['tok-planner', 'endTime', '48:00'],
    ['tok-admin', 'endTime', 800],
  ])('%s: een nieuwe rij met %s = %s wordt geweigerd (400), er wordt niets geschreven', async (token, veld, tijd) => {
    const res = await api('POST', '/api/planning', { token, body: [...mem.planning, nieuweRij({ [veld]: tijd })] });
    expect(res.status).toBe(400);
    expect(res.json.error).toBe('Ongeldige tijd in de planning bij dienst 4103: gebruik uu:mm, van 00:00 tot en met 47:59.');
    expect(bewaard).toBeNull();
    expect(mem.activity.some((a: any) => a.action === 'Planning opgeslagen')).toBe(false);
  });

  it('geldige tijden (ook busvak-notatie tot 47:59) en rijen zonder tijden gaan door', async () => {
    const body = [...mem.planning, nieuweRij(), nieuweRij({ id: 'sh-nacht', startTime: '15:41', endTime: '26:16' }), nieuweRij({ id: 'sh-laat', startTime: '24:00', endTime: '47:59' }), nieuweRij({ id: 'sh-leeg', startTime: '', endTime: '' })];
    const res = await api('POST', '/api/planning', { token: 'tok-admin', body });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ success: true, count: body.length });
    expect(bewaard).toEqual(body);
  });

  it('wat de debugpagina doet (de hele lijst met één testdienst erbij) blijft werken, ook met een oude rij die al zo opgeslagen staat', async () => {
    mem.planning = [...mem.planning, { id: 'sh-oud', driverId: '4', date: '2026-07-03', line: '14', startTime: '08:00:00', endTime: '16:00:00' }];
    const body = [...mem.planning, nieuweRij({ id: 'test-shift-1' })];
    const res = await api('POST', '/api/planning', { token: 'tok-admin', body });
    expect(res.status).toBe(200);
    expect(bewaard).toEqual(body);
    // Dezelfde oude rij met een andere foute tijd is een wijziging: geweigerd.
    const gewijzigd = await api('POST', '/api/planning', { token: 'tok-admin', body: body.map((r: any) => (r.id === 'sh-oud' ? { ...r, endTime: '99:00' } : r)) });
    expect(gewijzigd.status).toBe(400);
  });

  it('de lege lijst blijft de wis-actie van de admin, zonder tijdcontrole', async () => {
    const storage = await import('../../api/_lib/storage.js');
    const wis = vi.spyOn(storage, 'clearPlanningData').mockImplementation(async () => undefined as never);
    spionnen.push(wis);
    const res = await api('POST', '/api/planning', { token: 'tok-admin', body: [] });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ success: true, count: 0 });
    expect(wis).toHaveBeenCalledTimes(1);
  });
});

describe('dienstnotities (planning_notes)', () => {
  it('planner plaatst een notitie; de chauffeur ziet alleen zijn eigen', async () => {
    const put = await api('PUT', '/api/planning-notes', { token: 'tok-planner', body: { driverId: '3', date: '2026-08-05', note: 'Neem bus 412' } });
    expect(put.status).toBe(200);
    await api('PUT', '/api/planning-notes', { token: 'tok-planner', body: { driverId: '4', date: '2026-08-05', note: 'Ander bericht' } });
    const eigen = await api('GET', '/api/planning-notes?from=2026-08-01&to=2026-08-31', { token: 'tok-a' });
    expect(eigen.status).toBe(200);
    expect(eigen.json).toEqual([{ driverId: '3', date: '2026-08-05', note: 'Neem bus 412' }]);
    const alles = await api('GET', '/api/planning-notes?from=2026-08-01&to=2026-08-31', { token: 'tok-planner' });
    expect(alles.json).toHaveLength(2);
  });

  it('chauffeurs mogen niet schrijven (403) en een lege notitie verwijdert', async () => {
    const put = await api('PUT', '/api/planning-notes', { token: 'tok-a', body: { driverId: '3', date: '2026-08-05', note: 'x' } });
    expect(put.status).toBe(403);
    await api('PUT', '/api/planning-notes', { token: 'tok-planner', body: { driverId: '3', date: '2026-08-06', note: 'weg straks' } });
    const del = await api('PUT', '/api/planning-notes', { token: 'tok-planner', body: { driverId: '3', date: '2026-08-06', note: '  ' } });
    expect(del.status).toBe(200);
    expect(mem.planningNotes).toHaveLength(0);
  });

  it('valideert de datum-shape (400)', async () => {
    const res = await api('PUT', '/api/planning-notes', { token: 'tok-planner', body: { driverId: '3', date: '05/08/2026', note: 'x' } });
    expect(res.status).toBe(400);
  });
});

describe('maandplanning, afwezigheidscodes zijn voor iedereen zichtbaar', () => {
  // BEWUSTE KEUZE (Jarno, 01-08-2026): het maandrooster toont dezelfde codes
  // als de fysieke planning in het chauffeurslokaal, ziekte incluis. Er is kort
  // een maskering voor chauffeurs geweest (#290) die er op verzoek weer uit is.
  // Deze test legt de keuze vast, zodat een volgende opruimronde hem niet
  // ongemerkt terugdraait — en zodat je het bewust doet als je hem wél wil.
  beforeEach(() => {
    mem.planningCodes = [
      { id: 'pc-ziek', code: 'ziek', description: 'Ziek', category: 'absence' },
      { id: 'pc-bv', code: 'bv', description: 'Betaald Verlof', category: 'leave' },
    ];
    mem.planningMatrix = [
      { id: 'm-z', source_date: '2026-07-15', day_type: 'week', assignments: { 'Chauffeur A': 'ziek', 'Chauffeur B': 'ziek' }, raw_row: '' },
      { id: 'm-v', source_date: '2026-07-16', day_type: 'week', assignments: { 'Chauffeur B': 'bv' }, raw_row: '' },
    ];
  });

  it('leest alleen de matrixrijen van de gevraagde maand', async () => {
    // De matrix groeit met elke ET-import en dekte op 18-09 al vier maanden;
    // berekenCelWaarheid gooide alles buiten de maand tóch weg, maar pas ná
    // het transport uit Supabase. Zonder deze test glijdt die grens er bij
    // een refactor zo weer uit en wordt het maandbord traag met de leeftijd
    // van het portaal.
    mem.planningMatrix = [
      ...mem.planningMatrix,
      { id: 'm-aug', source_date: '2026-08-03', day_type: 'week', assignments: { 'Chauffeur A': 'ziek' }, raw_row: '' },
    ];
    const res = await api('GET', '/api/month-planning?month=2026-07', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    expect(mem.matrixMaandFilters).toContain('2026-07');
    expect(mem.matrixMaandFilters).not.toContain(null);
    // En de augustusdag zit niet in het antwoord.
    expect(res.json.dates).toEqual(['2026-07-15', '2026-07-16']);
  });

  it('draagt de grenzen van de geïmporteerde planning mee, zodat het bord niet verder bladert dan de import', async () => {
    // Jarno 18-09: je kon in de maandplanning voorbij de laatste geïmporteerde
    // dag scrollen; het bord stond dan leeg alsof er niemand ingepland was.
    mem.planningMatrix = [
      ...mem.planningMatrix,
      { id: 'm-nov', source_date: '2026-11-08', day_type: 'week', assignments: { 'Chauffeur A': '12' }, raw_row: '' },
    ];
    // De opgebouwde planning volgt de matrix: de grens is de laatste dag met een dienst (22-11).
    mem.planning = [...mem.planning, { id: 'p-nov', driverId: '3', date: '2026-11-08', line: '12', startTime: '08:00', endTime: '16:00' }];
    const res = await api('GET', '/api/month-planning?month=2026-07', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    expect(res.json.geimporteerd).toEqual({ eerste: '2026-07-15', laatste: '2026-11-08' });
  });

  it('een chauffeur ziet de code van een collega ongewijzigd', async () => {
    const res = await api('GET', '/api/month-planning?month=2026-07', { token: 'tok-a' });
    expect(res.status).toBe(200);
    expect(res.json.cells['3']['2026-07-15']).toMatchObject({ code: 'ziek', kind: 'absence', label: 'Ziek' });
    expect(res.json.cells['4']['2026-07-15']).toMatchObject({ code: 'ziek', kind: 'absence', label: 'Ziek' });
    expect(res.json.cells['4']['2026-07-16']).toMatchObject({ code: 'bv', kind: 'leave' });
  });

  it('planner en admin zien hetzelfde', async () => {
    for (const token of ['tok-planner', 'tok-admin']) {
      const res = await api('GET', '/api/month-planning?month=2026-07', { token });
      expect(res.json.cells['3']['2026-07-15']).toMatchObject({ code: 'ziek', label: 'Ziek' });
      expect(res.json.cells['4']['2026-07-15']).toMatchObject({ code: 'ziek', label: 'Ziek' });
    }
  });
});

describe('maandplanning, wie geen staf is kijkt niet verder terug dan de maandag van deze week (Jarno 02-10)', () => {
  // Een chauffeur ziet de lopende week (ook de dagen die al voorbij zijn) en
  // wat daarna komt, niet wat collega's vroeger reden. De server knipt, het
  // scherm alleen volgt: een kale fetch op een oude maand mag niets teruggeven.
  // Vrijdag 02/10/2026, 11:00 in Brussel: de grens is maandag 28/09, dus de
  // week loopt over de maandgrens en september is de maand die ervoor begint
  // en erna eindigt.
  const DAGEN = ['2026-08-31', '2026-09-14', '2026-09-27', '2026-09-28', '2026-09-30', '2026-10-01', '2026-10-02', '2026-10-12', '2026-11-03'];
  const NIET_STAF = [
    ['chauffeur', 'tok-a'],
    ['technieker', 'tok-tech'],
    ['chauffeur met "Ook technieker"', 'tok-b'],
  ] as const;
  const STAF = [['planner', 'tok-planner'], ['admin', 'tok-admin']] as const;
  const maand = (m: string, token: string) => api('GET', `/api/month-planning?month=${m}`, { token });
  const dagenIn = (m: string) => DAGEN.filter((d) => d.startsWith(m));

  beforeEach(() => {
    vi.setSystemTime(new Date('2026-10-02T09:00:00Z'));
    mem.users = [
      ...mem.users.map((u: any) => (u.id === '4' ? { ...u, ookTechnieker: true } : u)),
      { id: '5', name: 'Toon Technieker', email: 'tech@vhb.be', role: 'technieker', isActive: true },
    ];
    // Een technieker valt onder dezelfde toestel-gate als een chauffeur.
    mem.devices.push({ userId: '5', deviceToken: 'dev-ok', name: 'Windows-pc · browser', status: 'approved', createdAt: '', lastSeenAt: '', approvedAt: '', approvedBy: 'auto' });
    invalidateUsersCache();
    mem.planningMatrix = DAGEN.map((dag, i) => ({
      id: `m-${i}`, source_date: dag, day_type: 'week', assignments: { 'Chauffeur A': '12', 'Chauffeur B': '14' }, raw_row: '',
    }));
    // De opgebouwde planning volgt de matrix, zoals na elke import: de grens
    // achteraan is de laatste dag met een dienst (22-11).
    mem.planning = DAGEN.map((dag, i) => ({ id: `p-${i}`, driverId: '3', date: dag, line: '12', startTime: '08:00', endTime: '16:00' }));
    // Een doorgevoerde ruil en een ziekte van vóór de grens: ook die sporen
    // (wie nam over, wie was ziek) horen bij het verleden.
    mem.swaps = [{
      id: 's-oud', shiftId: 'sh-oud', requesterId: '3', targetDriverId: '4', status: 'approved', reason: 'Ruil',
      createdAt: '2026-09-10T08:00:00Z', decidedAt: '2026-09-11T08:00:00Z', shiftDate: '2026-09-14', shiftLine: '12', swapType: 'overname',
    }];
    mem.leave = [
      { id: 'l-oud', userId: '4', startDate: '2026-09-27', endDate: '2026-09-27', type: 'ziekte', status: 'approved', comment: '', createdAt: '2026-09-27T05:00:00Z', decidedAt: '2026-09-27T05:00:00Z' },
    ];
    mem.planningCodes = [{ id: 'pc-ziek', code: 'ziek', description: 'Ziek', category: 'absence' }];
  });

  for (const [wie, token] of NIET_STAF) {
    it(`${wie}: een maand die helemaal voorbij is geeft dezelfde vorm zonder dagen of cellen, geen fout`, async () => {
      const res = await maand('2026-08', token);
      expect(res.status).toBe(200);
      expect(res.json.month).toBe('2026-08');
      expect(res.json.dates).toEqual([]);
      expect(res.json.cells).toEqual({});
      expect(res.json.zichtbaarVanaf).toBe('2026-09-28');
      // De lijst chauffeurs zegt niets over wie wanneer reed en blijft.
      expect(res.json.drivers.map((d: any) => d.id)).toEqual(['3', '4']);
    });

    it(`${wie}: de maand waarin de grens valt begint op de maandag van deze week`, async () => {
      const res = await maand('2026-09', token);
      expect(res.status).toBe(200);
      expect(res.json.dates).toEqual(['2026-09-28', '2026-09-30']);
      for (const id of ['3', '4']) expect(Object.keys(res.json.cells[id]).sort()).toEqual(['2026-09-28', '2026-09-30']);
      // Niets van vóór de grens in het hele antwoord: geen dag, geen cel,
      // geen spoor van de ruil van 14/09 of de ziekte van 27/09.
      const alles = JSON.stringify(res.json);
      for (const oud of ['2026-09-14', '2026-09-27', 's-oud', 'ziek']) expect(alles).not.toContain(oud);
    });

    it(`${wie}: de lopende week blijft volledig, ook de dagen die al voorbij zijn, en de toekomst ook`, async () => {
      const okt = await maand('2026-10', token);
      // Donderdag 01/10 is voorbij maar hoort bij de lopende week.
      expect(okt.json.dates).toEqual(['2026-10-01', '2026-10-02', '2026-10-12']);
      expect(okt.json.cells['4']['2026-10-01']).toMatchObject({ code: '14', kind: 'service' });
      const nov = await maand('2026-11', token);
      expect(nov.json.dates).toEqual(['2026-11-03']);
      expect(nov.json.cells['3']['2026-11-03']).toMatchObject({ code: '12' });
      expect(nov.json.zichtbaarVanaf).toBe('2026-09-28');
    });

    it(`${wie}: het begin van de import ligt op de grens, zodat het bord daar stopt met bladeren`, async () => {
      for (const m of ['2026-08', '2026-09', '2026-10']) {
        expect((await maand(m, token)).json.geimporteerd).toEqual({ eerste: '2026-09-28', laatste: '2026-11-03' });
      }
    });
  }

  for (const [wie, token] of STAF) {
    it(`${wie} ziet alles zoals voorheen, zonder grens in het antwoord`, async () => {
      for (const m of ['2026-08', '2026-09', '2026-10', '2026-11']) {
        const res = await maand(m, token);
        expect(res.status).toBe(200);
        expect(res.json.dates).toEqual(dagenIn(m));
        expect(res.json).not.toHaveProperty('zichtbaarVanaf');
        expect(res.json.geimporteerd).toEqual({ eerste: '2026-08-31', laatste: '2026-11-03' });
        expect(Object.keys(res.json).sort()).toEqual(['cells', 'dagtypes', 'dates', 'drivers', 'geimporteerd', 'month']);
      }
      const sep = await maand('2026-09', token);
      // De ruil van 14/09 en de ziekte van 27/09 staan er voor staf gewoon in.
      expect(sep.json.cells['4']['2026-09-14']).toMatchObject({ code: '12', swapId: 's-oud', swapFrom: 'Chauffeur A' });
      expect(sep.json.cells['4']['2026-09-27']).toMatchObject({ code: 'ziek', hiddenService: '14' });
    });
  }

  it('de week wisselt om middernacht in Brussel: zondagavond telt de voorbije week nog, maandag 00:30 niet meer', async () => {
    // Zondag 04/10, 23:30 in Brussel.
    vi.setSystemTime(new Date('2026-10-04T21:30:00Z'));
    const zondag = await maand('2026-10', 'tok-a');
    expect(zondag.json.zichtbaarVanaf).toBe('2026-09-28');
    expect(zondag.json.dates).toEqual(['2026-10-01', '2026-10-02', '2026-10-12']);
    // Maandag 05/10, 00:30 in Brussel; de klok van de server (UTC) staat nog op zondag.
    vi.setSystemTime(new Date('2026-10-04T22:30:00Z'));
    const maandag = await maand('2026-10', 'tok-a');
    expect(maandag.json.zichtbaarVanaf).toBe('2026-10-05');
    expect(maandag.json.dates).toEqual(['2026-10-12']);
    expect(maandag.json.geimporteerd.eerste).toBe('2026-10-05');
    expect(JSON.stringify(maandag.json.cells)).not.toContain('2026-10-02');
    // September is nu helemaal voorbij.
    expect((await maand('2026-09', 'tok-a')).json).toMatchObject({ dates: [], cells: {} });
  });

  it('de twee staf-formaten blijven dicht voor wie geen staf is', async () => {
    for (const [, token] of NIET_STAF) {
      for (const formaat of ['summary', 'xlsx']) {
        const res = await api('GET', `/api/month-planning?month=2026-09&format=${formaat}`, { token });
        expect(res.status).toBe(403);
        expect(JSON.stringify(res.json)).not.toContain('2026-09');
      }
    }
  });
});

describe('dubbele inplanning met een code-dienst: het bord is de waarheid (controle 29-09)', () => {
  // Een schoolrit (EEK6) heeft geen rijen in `planning`. De conflictcontroles
  // op de ONTVANGER lazen alleen die rijen, of de rauwe matrixcel: wie de rit
  // via een wissel kreeg (matrix toont nog 'vrij') of ze in de matrix had
  // staan, kreeg er stil een tweede dienst bij, en het bord schoof de
  // schoolrit door naar wie de dienst afgaf. Nu telt wat de ontvanger die dag
  // volgens het bord rijdt: matrixcel met de ruilen en wissels erover.
  const DAG = '2026-07-24';
  const A = '3';
  const B = '4';
  const C = '5';
  const wissel = (body: Record<string, unknown>) =>
    api('POST', '/api/admin/shift-swap', { token: 'tok-admin', body: { date: DAG, reason: 'Ziekte', ...body } });
  const bord = async () => (await api('GET', '/api/month-planning?month=2026-07', { token: 'tok-planner' })).json.cells;
  const matrix = (assignments: Record<string, string>) => {
    mem.planningMatrix = [{ id: 'm-dubbel', source_date: DAG, day_type: 'week', assignments, raw_row: '' }];
  };
  const ziek = (userId: string) => {
    mem.leave = [{ id: `l-ziek-${userId}`, userId, startDate: DAG, endDate: DAG, type: 'ziekte', status: 'approved', comment: '', createdAt: `${DAG}T05:00:00Z`, decidedAt: `${DAG}T05:00:00Z` }];
  };
  /** A geeft de schoolrit aan B, via de handmatige wissel van #654. */
  const geefSchoolritAanB = async () => {
    expect((await wissel({ line: 'EEK6', fromDriverId: A, toDriverId: B })).status).toBe(200);
  };

  beforeEach(() => {
    mem.users = [...mem.users, { id: C, name: 'Chauffeur C', email: 'c@vhb.be', role: 'chauffeur', isActive: true }];
    mem.planningCodes = [
      { code: 'eek5', category: 'service', description: 'Schoolrit', countsAsShift: true },
      { code: 'eek6', category: 'service', description: 'Schoolrit', countsAsShift: true },
      { code: 'vrij', category: 'absence', description: 'Geen dienst', isDayOff: true },
      { code: 'ziek', category: 'absence', description: 'Ziek', isDayOff: true },
    ];
    mem.swaps = [];
    mem.leave = [];
    // A rijdt de schoolrit, B is vrij, C rijdt de gewone dienst 14.
    matrix({ 'Chauffeur A': 'EEK6', 'Chauffeur B': 'vrij', 'Chauffeur C': '14' });
    mem.planning = [{ id: 'sh-c14', driverId: C, date: DAG, line: '14', startTime: '10:00', endTime: '18:00' }];
  });

  describe('de vier situaties uit de controle', () => {
    it('na de wissel EEK6 van A naar B: A vrij (weggeruild), B rijdt EEK6, C rijdt 14', async () => {
      await geefSchoolritAanB();
      const cells = await bord();
      expect(cells[A][DAG]).toMatchObject({ code: 'vrij', swapAway: true });
      expect(cells[B][DAG]).toMatchObject({ code: 'EEK6', kind: 'service' });
      expect(cells[C][DAG]).toMatchObject({ code: '14', kind: 'service' });
    });

    it('daarna 14 van de zieke C naar B: geweigerd, de schoolrit blijft bij B', async () => {
      await geefSchoolritAanB();
      ziek(C);
      const planningVoor = JSON.stringify(mem.planning);
      const res = await wissel({ line: '14', fromDriverId: C, toDriverId: B });
      // Vóór de controle: 200, en het bord toonde B op 14 en de schoolrit
      // als verborgen dienst onder de zieke C.
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe('Chauffeur B rijdt op 24/07/2026 al dienst EEK6, deze wissel zou een dubbele inplanning geven. Zet die dienst eerst weg, kies iemand anders, of wissel de twee diensten 1-op-1.');
      expect(JSON.stringify(mem.planning)).toBe(planningVoor);
      expect(mem.swaps).toHaveLength(1);
      const cells = await bord();
      expect(cells[A][DAG]).toMatchObject({ code: 'vrij', swapAway: true });
      expect(cells[B][DAG]).toMatchObject({ code: 'EEK6', kind: 'service' });
      expect(cells[C][DAG]).toMatchObject({ code: 'ziek', hiddenService: '14' });
    });

    it('variant dienst toewijzen: de onbemande 14 naar B, geweigerd, de matrixcel van B blijft staan', async () => {
      // Dienst 14 staat op niemand; B staat in de matrix op vrij maar rijdt
      // door de wissel de schoolrit.
      matrix({ 'Chauffeur A': 'EEK6', 'Chauffeur B': 'vrij', 'Chauffeur C': 'vrij' });
      mem.planning = [];
      await geefSchoolritAanB();
      const res = await api('POST', '/api/planning/assign-service', { token: 'tok-planner', body: { date: DAG, serviceNumber: '14', driverId: B } });
      // Vóór de controle: 200, de cel van B werd 14, en het bord toonde A op
      // 14 en B op EEK6.
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe('Chauffeur B rijdt op 24/07/2026 al dienst EEK6, dubbele inplanning kan niet.');
      expect(mem.planningMatrix[0].assignments['Chauffeur B']).toBe('vrij');
      expect(mem.planning).toHaveLength(0);
      const cells = await bord();
      expect(cells[A][DAG]).toMatchObject({ code: 'vrij', swapAway: true });
      expect(cells[B][DAG]).toMatchObject({ code: 'EEK6', kind: 'service' });
    });

    it('B had EEK6 al in de matrix, zonder eerdere wissel: 14 van de zieke C naar B wordt geweigerd', async () => {
      // Dit gat is ouder dan #654: er is geen wissel aan te pas gekomen.
      matrix({ 'Chauffeur A': 'vrij', 'Chauffeur B': 'EEK6', 'Chauffeur C': '14' });
      ziek(C);
      const res = await wissel({ line: '14', fromDriverId: C, toDriverId: B });
      // Vóór de controle: 200, B op 14 en de schoolrit onder de zieke C.
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toContain('al dienst EEK6');
      expect(String(res.json?.error)).toContain('dubbele inplanning');
      expect(mem.swaps).toHaveLength(0);
      expect(mem.planning.find((r: any) => r.id === 'sh-c14')?.driverId).toBe(C);
      const cells = await bord();
      expect(cells[B][DAG]).toMatchObject({ code: 'EEK6', kind: 'service' });
      expect(cells[C][DAG]).toMatchObject({ code: 'ziek', hiddenService: '14' });
    });
  });

  describe('handmatige wissel (POST /api/admin/shift-swap)', () => {
    it('weigert ook een schoolrit naar iemand die al een schoolrit rijdt', async () => {
      matrix({ 'Chauffeur A': 'EEK6', 'Chauffeur B': 'EEK5', 'Chauffeur C': '14' });
      const res = await wissel({ line: 'EEK6', fromDriverId: A, toDriverId: B });
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toContain('al dienst EEK5');
      expect(mem.swaps).toHaveLength(0);
    });

    it('afwezigheid eerst: een zieke ontvanger met een schoolrit eronder krijgt de afwezigheidsmelding', async () => {
      // Zoals vóór de controle, en zoals goedkeuren en toewijzen het doen: de
      // planner leest waarom B niet kan, niet welke dienst hij moet wegzetten.
      matrix({ 'Chauffeur A': 'vrij', 'Chauffeur B': 'EEK6', 'Chauffeur C': '14' });
      ziek(B);
      expect((await bord())[B][DAG]).toMatchObject({ code: 'ziek', hiddenService: 'EEK6' });
      const res = await wissel({ line: '14', fromDriverId: C, toDriverId: B });
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe('Chauffeur B is ziek gemeld op 24/07/2026, deze ruil kan niet doorgaan.');
      expect(mem.planning.find((r: any) => r.id === 'sh-c14')?.driverId).toBe(C);
      expect(mem.swaps).toHaveLength(0);
    });

    it('afwezigheid eerst, ook met verlof: de schoolrit die B via een wissel kreeg verandert de melding niet', async () => {
      await geefSchoolritAanB();
      mem.leave = [{ id: 'l-bv-b', userId: B, startDate: DAG, endDate: DAG, type: 'betaald_verlof', status: 'approved', comment: '', createdAt: `${DAG}T05:00:00Z`, decidedAt: `${DAG}T05:00:00Z` }];
      const res = await wissel({ line: '14', fromDriverId: C, toDriverId: B });
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe('Chauffeur B is met verlof op 24/07/2026, deze ruil kan niet doorgaan.');
      expect(mem.swaps).toHaveLength(1);
    });

    it('de rijen in de planning blijven vóór de afwezigheid gaan, zoals altijd', async () => {
      // Bestaand gedrag: een zieke ontvanger met een dienst in de planning
      // krijgt de melding over die dienst.
      mem.planning.push({ id: 'sh-b12', driverId: B, date: DAG, line: '12' });
      ziek(B);
      const res = await wissel({ line: '14', fromDriverId: C, toDriverId: B });
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toContain('Chauffeur B rijdt op 24/07/2026 al dienst 12');
    });

    it('1-op-1, afwezigheid eerst: een zieke gever met een schoolrit eronder krijgt de afwezigheidsmelding', async () => {
      // C is ziek, rijdt 14 (rijen) en draagt op het bord nog een schoolrit.
      matrix({ 'Chauffeur A': 'vrij', 'Chauffeur B': '12', 'Chauffeur C': 'EEK6' });
      mem.planning = [
        { id: 'sh-c14', driverId: C, date: DAG, line: '14' },
        { id: 'sh-b12', driverId: B, date: DAG, line: '12' },
      ];
      ziek(C);
      const res = await wissel({ line: '14', fromDriverId: C, toDriverId: B, returnLine: '12' });
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe('Chauffeur C is ziek gemeld op 24/07/2026, deze ruil kan niet doorgaan.');
      expect(mem.planning.find((r: any) => r.id === 'sh-c14')?.driverId).toBe(C);
    });

    it('het gewone geval blijft werken: 14 van C naar wie vrij is', async () => {
      const res = await wissel({ line: '14', fromDriverId: C, toDriverId: B });
      expect(res.status).toBe(200);
      expect(mem.planning.find((r: any) => r.id === 'sh-c14')?.driverId).toBe(B);
      const cells = await bord();
      expect(cells[B][DAG]).toMatchObject({ code: '14', kind: 'service' });
      expect(cells[C][DAG]).toMatchObject({ code: 'vrij', swapAway: true });
    });

    it('wie zijn schoolrit afgaf is vrij en kan een dienst krijgen, ook al toont de matrix de rit nog', async () => {
      await geefSchoolritAanB();
      const res = await wissel({ line: '14', fromDriverId: C, toDriverId: A });
      expect(res.status).toBe(200);
      expect(mem.planning.find((r: any) => r.id === 'sh-c14')?.driverId).toBe(A);
      const cells = await bord();
      expect(cells[A][DAG]).toMatchObject({ code: '14', kind: 'service' });
      expect(cells[B][DAG]).toMatchObject({ code: 'EEK6', kind: 'service' });
      expect(cells[C][DAG]).toMatchObject({ code: 'vrij', swapAway: true });
    });

    it('1-op-1 blijft mogelijk: 14 van C tegen de schoolrit die B via een wissel kreeg', async () => {
      await geefSchoolritAanB();
      const res = await wissel({ line: '14', fromDriverId: C, toDriverId: B, returnLine: 'EEK6' });
      expect(res.status).toBe(200);
      expect(mem.planning.find((r: any) => r.id === 'sh-c14')?.driverId).toBe(B);
      const cells = await bord();
      expect(cells[B][DAG]).toMatchObject({ code: '14', kind: 'service' });
      expect(cells[C][DAG]).toMatchObject({ code: 'EEK6', kind: 'service' });
      expect(cells[A][DAG]).toMatchObject({ code: 'vrij', swapAway: true });
    });

    it('1-op-1: de gever die volgens het bord nog een schoolrit rijdt, krijgt er geen terugdienst bij', async () => {
      // C rijdt 14 (rijen) en kreeg daarbovenop de schoolrit van A: een
      // dubbele inplanning van vóór de controle. B rijdt 12.
      matrix({ 'Chauffeur A': 'EEK6', 'Chauffeur B': '12', 'Chauffeur C': 'vrij' });
      mem.planning = [
        { id: 'sh-c14', driverId: C, date: DAG, line: '14' },
        { id: 'sh-b12', driverId: B, date: DAG, line: '12' },
      ];
      mem.swaps = [{ id: 's-oud', shiftId: `${DAG}-3-EEK6-bord`, requesterId: A, targetDriverId: C, status: 'approved', swapType: 'overname', shiftDate: DAG, shiftLine: 'EEK6', createdAt: '2026-07-20T08:00:00Z', decidedAt: '2026-07-20T08:00:00Z', reason: 'Handmatige wissel door Annelies Admin, test' }];
      const res = await wissel({ line: '14', fromDriverId: C, toDriverId: B, returnLine: '12' });
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toContain('Chauffeur C rijdt op 24/07/2026 ook dienst EEK6');
      expect(mem.planning.find((r: any) => r.id === 'sh-c14')?.driverId).toBe(C);
      expect(mem.swaps).toHaveLength(1);
    });
  });

  describe('ruil goedkeuren (PATCH /api/swaps/:id en POST /api/swaps)', () => {
    // C biedt zijn dienst 14 aan B aan (overname), B accepteerde al.
    const aanvraag = (extra: Record<string, unknown> = {}) => ({
      id: 's-goed', shiftId: 'sh-c14', requesterId: C, targetDriverId: B, status: 'accepted', reason: '',
      createdAt: '2026-07-20T08:00:00Z', swapType: 'overname', shiftDate: DAG, shiftLine: '14', ...extra,
    });
    const keurGoed = () => api('PATCH', '/api/swaps/s-goed', { token: 'tok-admin', body: { status: 'approved', ifStatus: 'accepted' } });

    it('weigert als de collega intussen via een wissel een schoolrit kreeg', async () => {
      await geefSchoolritAanB();
      mem.swaps = [...mem.swaps, aanvraag()];
      const res = await keurGoed();
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe('Chauffeur B rijdt op 24/07/2026 al dienst EEK6, deze ruil zou een dubbele inplanning geven. Zet die dienst eerst weg.');
      expect(mem.planning.find((r: any) => r.id === 'sh-c14')?.driverId).toBe(C);
      expect(mem.swaps.find((s: any) => s.id === 's-goed')?.status).toBe('accepted');
    });

    it('weigert als de collega de schoolrit in de matrix heeft staan', async () => {
      matrix({ 'Chauffeur A': 'vrij', 'Chauffeur B': 'EEK6', 'Chauffeur C': '14' });
      mem.swaps = [aanvraag()];
      const res = await keurGoed();
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toContain('al dienst EEK6');
      expect(mem.planning.find((r: any) => r.id === 'sh-c14')?.driverId).toBe(C);
    });

    it('weigert ook langs de lijst-route (POST /api/swaps)', async () => {
      await geefSchoolritAanB();
      mem.swaps = [...mem.swaps, aanvraag()];
      const res = await api('POST', '/api/swaps', { token: 'tok-admin', body: mem.swaps.map((s: any) => (s.id === 's-goed' ? { ...s, status: 'approved' } : s)) });
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toContain('al dienst EEK6');
      expect(mem.planning.find((r: any) => r.id === 'sh-c14')?.driverId).toBe(C);
      expect(mem.swaps.find((s: any) => s.id === 's-goed')?.status).toBe('accepted');
    });

    it('het gewone geval blijft werken: de collega is vrij', async () => {
      mem.swaps = [aanvraag()];
      const res = await keurGoed();
      expect(res.status).toBe(200);
      expect(mem.planning.find((r: any) => r.id === 'sh-c14')?.driverId).toBe(B);
    });

    it('wie zijn schoolrit afgaf kan een dienst overnemen', async () => {
      await geefSchoolritAanB();
      mem.swaps = [...mem.swaps, aanvraag({ targetDriverId: A })];
      const res = await keurGoed();
      expect(res.status).toBe(200);
      expect(mem.planning.find((r: any) => r.id === 'sh-c14')?.driverId).toBe(A);
    });

    it('een 1-op-1 op dezelfde dag tegen de schoolrit van de collega is geen dubbele inplanning', async () => {
      // De terugruil telt niet mee, ook niet als ze alleen op het bord leeft.
      // Zo'n aanvraag indienen kan vandaag niet (de tegenprestatie moet rijen
      // in de planning hebben); de toets bewaakt de uitzondering zelf, zodat
      // de bordcontrole nooit strenger is dan de rijencontrole.
      matrix({ 'Chauffeur A': 'vrij', 'Chauffeur B': 'EEK6', 'Chauffeur C': '14' });
      mem.swaps = [aanvraag({ swapType: 'ruil', returnDate: DAG, returnCode: 'EEK6' })];
      const res = await keurGoed();
      expect(res.status).toBe(200);
      expect(mem.planning.find((r: any) => r.id === 'sh-c14')?.driverId).toBe(B);
      const cells = await bord();
      expect(cells[B][DAG]).toMatchObject({ code: '14', kind: 'service' });
      expect(cells[C][DAG]).toMatchObject({ code: 'EEK6', kind: 'service' });
    });
  });

  describe('lezingen buiten de lus', () => {
    // Het dienstoverzicht en de planningscodes zijn voor elke dag dezelfde:
    // een route die meerdere ruilen in één keer behandelt leest ze één keer.
    const DAG2 = '2026-07-25';
    const tel = () => ({ diensten: mem.servicesLezingen, codes: mem.codesLezingen, matrix: mem.matrixMaandFilters });
    const nulstand = () => { mem.servicesLezingen = 0; mem.codesLezingen = 0; mem.matrixMaandFilters = []; };

    beforeEach(() => {
      mem.planningMatrix = [
        { id: 'm-dag1', source_date: DAG, day_type: 'week', assignments: { 'Chauffeur A': 'EEK6', 'Chauffeur B': 'vrij', 'Chauffeur C': '14' }, raw_row: '' },
        { id: 'm-dag2', source_date: DAG2, day_type: 'week', assignments: { 'Chauffeur A': 'vrij', 'Chauffeur B': 'vrij', 'Chauffeur C': '15' }, raw_row: '' },
      ];
      mem.planning = [
        { id: 'sh-c14', driverId: C, date: DAG, line: '14', startTime: '10:00', endTime: '18:00' },
        { id: 'sh-c15', driverId: C, date: DAG2, line: '15', startTime: '11:00', endTime: '19:00' },
      ];
    });

    it('twee ruilen in één keer goedkeuren: dienstoverzicht en codes één keer, per dag één matrixrij', async () => {
      mem.swaps = [
        { id: 's-een', shiftId: 'sh-c14', requesterId: C, targetDriverId: B, status: 'accepted', reason: '', createdAt: '2026-07-20T08:00:00Z', swapType: 'overname', shiftDate: DAG, shiftLine: '14' },
        { id: 's-twee', shiftId: 'sh-c15', requesterId: C, targetDriverId: A, status: 'accepted', reason: '', createdAt: '2026-07-20T09:00:00Z', swapType: 'overname', shiftDate: DAG2, shiftLine: '15' },
      ];
      nulstand();
      const res = await api('POST', '/api/swaps', { token: 'tok-admin', body: mem.swaps.map((s: any) => ({ ...s, status: 'approved' })) });
      expect(res.status).toBe(200);
      expect(tel()).toEqual({ diensten: 1, codes: 1, matrix: [`${DAG}..${DAG}`, `${DAG2}..${DAG2}`] });
      // De uitkomst per ruil is dezelfde als één voor één.
      expect(mem.planning.find((r: any) => r.id === 'sh-c14')?.driverId).toBe(B);
      expect(mem.planning.find((r: any) => r.id === 'sh-c15')?.driverId).toBe(A);
      expect(mem.swaps.map((s: any) => s.status)).toEqual(['approved', 'approved']);
    });

    it('twee ruilen in één keer: de tweede strandt nog altijd op de schoolrit van de collega', async () => {
      // De eerste is in orde, de tweede gaat naar A, die de schoolrit rijdt.
      mem.planningMatrix[1].assignments = { 'Chauffeur A': 'EEK5', 'Chauffeur B': 'vrij', 'Chauffeur C': '15' };
      mem.swaps = [
        { id: 's-een', shiftId: 'sh-c14', requesterId: C, targetDriverId: B, status: 'accepted', reason: '', createdAt: '2026-07-20T08:00:00Z', swapType: 'overname', shiftDate: DAG, shiftLine: '14' },
        { id: 's-twee', shiftId: 'sh-c15', requesterId: C, targetDriverId: A, status: 'accepted', reason: '', createdAt: '2026-07-20T09:00:00Z', swapType: 'overname', shiftDate: DAG2, shiftLine: '15' },
      ];
      const res = await api('POST', '/api/swaps', { token: 'tok-admin', body: mem.swaps.map((s: any) => ({ ...s, status: 'approved' })) });
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe('Chauffeur A rijdt op 25/07/2026 al dienst EEK5, deze ruil zou een dubbele inplanning geven. Zet die dienst eerst weg.');
      // De controles lopen vóór de doorvoer: er is niets verplaatst.
      expect(mem.planning.map((r: any) => r.driverId)).toEqual([C, C]);
      expect(mem.swaps.map((s: any) => s.status)).toEqual(['accepted', 'accepted']);
    });

    it('een lijst zonder goedkeuring leest het bord niet', async () => {
      mem.swaps = [
        { id: 's-een', shiftId: 'sh-c14', requesterId: C, targetDriverId: B, status: 'accepted', reason: '', createdAt: '2026-07-20T08:00:00Z', swapType: 'overname', shiftDate: DAG, shiftLine: '14' },
      ];
      nulstand();
      const res = await api('POST', '/api/swaps', { token: 'tok-admin', body: mem.swaps.map((s: any) => ({ ...s, status: 'rejected' })) });
      expect(res.status).toBe(200);
      expect(tel()).toEqual({ diensten: 0, codes: 0, matrix: [] });
    });

    it('één ruil goedkeuren via PATCH: dienstoverzicht en codes één keer', async () => {
      mem.swaps = [
        { id: 's-een', shiftId: 'sh-c14', requesterId: C, targetDriverId: B, status: 'accepted', reason: '', createdAt: '2026-07-20T08:00:00Z', swapType: 'overname', shiftDate: DAG, shiftLine: '14' },
      ];
      nulstand();
      const res = await api('PATCH', '/api/swaps/s-een', { token: 'tok-admin', body: { status: 'approved', ifStatus: 'accepted' } });
      expect(res.status).toBe(200);
      expect(tel()).toEqual({ diensten: 1, codes: 1, matrix: [`${DAG}..${DAG}`] });
    });

    it('twee overnames in één keer aanvragen: dienstoverzicht en codes één keer', async () => {
      const nieuw = (id: string, shiftId: string, targetDriverId: string) => ({
        id, shiftId, requesterId: C, targetDriverId, status: 'pending', reason: '', createdAt: '2026-07-20T08:00:00Z', swapType: 'overname',
      });
      nulstand();
      const res = await api('POST', '/api/swaps', { token: 'tok-planner', body: [nieuw('s-o1', 'sh-c14', B), nieuw('s-o2', 'sh-c15', A)] });
      expect(res.status).toBe(200);
      expect(tel()).toEqual({ diensten: 1, codes: 1, matrix: [`${DAG}..${DAG}`, `${DAG2}..${DAG2}`] });
      expect(mem.swaps.map((s: any) => [s.id, s.status, s.shiftDate])).toEqual([['s-o1', 'pending', DAG], ['s-o2', 'pending', DAG2]]);
    });

    it('twee overnames in één keer: de tweede strandt nog altijd op de schoolrit van de collega', async () => {
      const nieuw = (id: string, shiftId: string, targetDriverId: string) => ({
        id, shiftId, requesterId: C, targetDriverId, status: 'pending', reason: '', createdAt: '2026-07-20T08:00:00Z', swapType: 'overname',
      });
      // Op de eerste dag rijdt A de schoolrit.
      const res = await api('POST', '/api/swaps', { token: 'tok-planner', body: [nieuw('s-o1', 'sh-c15', B), nieuw('s-o2', 'sh-c14', A)] });
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toContain("Chauffeur A staat op 24/07/2026 ingepland als 'EEK6'");
      expect(mem.swaps).toHaveLength(0);
    });
  });

  describe('overname aanvragen (POST /api/swaps, nieuwe aanvraag)', () => {
    // A (tok-a) rijdt hier de gewone dienst 12 en biedt die aan; C rijdt de
    // schoolrit.
    const overname = (targetDriverId: string) => ({
      id: 's-over-bord', shiftId: 'sh-a12', requesterId: A, targetDriverId, status: 'pending',
      reason: '', createdAt: '2026-07-20T08:00:00Z', swapType: 'overname',
    });
    const vraagAan = (targetDriverId: string) =>
      api('POST', '/api/swaps', { token: 'tok-a', body: [...mem.swaps.filter((s: any) => s.requesterId === A || s.targetDriverId === A), overname(targetDriverId)] });

    beforeEach(() => {
      matrix({ 'Chauffeur A': '12', 'Chauffeur B': 'vrij', 'Chauffeur C': 'EEK6' });
      mem.planning = [{ id: 'sh-a12', driverId: A, date: DAG, line: '12', startTime: '08:00', endTime: '16:00' }];
    });

    it('weigert als de collega via een wissel een schoolrit kreeg', async () => {
      expect((await wissel({ line: 'EEK6', fromDriverId: C, toDriverId: B })).status).toBe(200);
      const res = await vraagAan(B);
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe("Chauffeur B staat op 24/07/2026 ingepland als 'EEK6'. Ruilen zonder tegenprestatie kan alleen als de collega die dag vrij/bv/tk/ta staat.");
      expect(mem.swaps.find((s: any) => s.id === 's-over-bord')).toBeUndefined();
    });

    it('weigert als de collega de schoolrit in de matrix heeft staan (bestaand gedrag)', async () => {
      const res = await vraagAan(C);
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toContain("ingepland als 'EEK6'");
      expect(mem.swaps.find((s: any) => s.id === 's-over-bord')).toBeUndefined();
    });

    it('het gewone geval blijft werken: de collega staat op vrij', async () => {
      const res = await vraagAan(B);
      expect(res.status).toBe(200);
      expect(mem.swaps.find((s: any) => s.id === 's-over-bord')).toMatchObject({ status: 'pending', swapType: 'overname', shiftDate: DAG, shiftLine: '12' });
    });

    it('de collega heeft die dag al een rij met hetzelfde dienstnummer: geweigerd, zoals altijd', async () => {
      // Bij het INDIENEN telt elke rij van de collega op die dag, ook een met
      // het nummer van de aangeboden dienst: er is nog niets doorgevoerd, dus
      // van een herhaalde doorvoer is geen sprake (tegenlezing 29-09, punt 4).
      mem.planning = [...mem.planning, { id: 'sh-b12', driverId: B, date: DAG, line: '12', startTime: '17:00', endTime: '21:00' }];
      const res = await vraagAan(B);
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe('Chauffeur B heeft op 24/07/2026 toch een dienst in de planning staan, ruilen zonder tegenprestatie kan dan niet.');
      expect(mem.swaps.find((s: any) => s.id === 's-over-bord')).toBeUndefined();
    });

    it.each([
      { eerste: A, status: 409, ruil: 'accepted' },
      { eerste: B, status: 200, ruil: 'approved' },
    ])('gesplitste dienst met het tweede deel bij B en het eerste bij $eerste geeft $status', async ({ eerste, status, ruil }) => {
      // Alleen als beide delen al bij B staan, is de overdracht verwerkt.
      // Een rij-id bewijst niet dat het andere deel ook verplaatst mag worden.
      mem.planning = [
        { id: 'sh-a12', driverId: eerste, date: DAG, line: '12', startTime: '08:00', endTime: '12:00' },
        { id: 'sh-a12b', driverId: B, date: DAG, line: '12', startTime: '14:00', endTime: '18:00' },
      ];
      mem.swaps = [{ id: 's-half-deel', shiftId: 'sh-a12', requesterId: A, targetDriverId: B, status: 'accepted', reason: '', createdAt: '2026-07-20T08:00:00Z', swapType: 'overname', shiftDate: DAG, shiftLine: '12' }];
      const voor = structuredClone(mem.planning);
      const res = await api('PATCH', '/api/swaps/s-half-deel', { token: 'tok-admin', body: { status: 'approved', ifStatus: 'accepted' } });
      expect(res.status).toBe(status);
      expect(mem.swaps[0].status).toBe(ruil);
      expect(mem.planning).toEqual(voor);
    });

    it('wie zijn schoolrit afgaf mag een dienst overnemen, zoals de takeover-lijst hem toont', async () => {
      expect((await wissel({ line: 'EEK6', fromDriverId: C, toDriverId: B })).status).toBe(200);
      const lijst = await api('GET', `/api/availability?from=${DAG}&to=${DAG}&takeover=1`, { token: 'tok-a' });
      expect(lijst.json.days[0].takeover).toEqual({ [C]: 'vrij' });
      const res = await vraagAan(C);
      expect(res.status).toBe(200);
      expect(mem.swaps.find((s: any) => s.id === 's-over-bord')).toMatchObject({ status: 'pending', targetDriverId: C });
    });
  });

  describe('dienst toewijzen (POST /api/planning/assign-service)', () => {
    const wijsToe = (driverId: string, token = 'tok-planner') =>
      api('POST', '/api/planning/assign-service', { token, body: { date: DAG, serviceNumber: '15', driverId } });

    it('weigert wie via een wissel een schoolrit kreeg, ook voor een planner', async () => {
      await geefSchoolritAanB();
      const res = await wijsToe(B);
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toContain('al dienst EEK6');
      expect(mem.planningMatrix[0].assignments['Chauffeur B']).toBe('vrij');
      expect(mem.planning.some((r: any) => r.line === '15')).toBe(false);
    });

    it('weigert wie de schoolrit in de matrix heeft staan (bestaand gedrag, zelfde melding)', async () => {
      const res = await wijsToe(A);
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe("Chauffeur A staat op 2026-07-24 al op 'EEK6' in de planning, die cel kan niet stil overschreven worden.");
      expect(mem.planningMatrix[0].assignments['Chauffeur A']).toBe('EEK6');
    });

    it('het gewone geval blijft werken: wie vrij is krijgt de dienst, in matrix en planning', async () => {
      await geefSchoolritAanB();
      matrix({ 'Chauffeur A': 'EEK6', 'Chauffeur B': 'vrij', 'Chauffeur C': 'vrij' });
      mem.planning = [];
      const res = await wijsToe(C);
      expect(res.status).toBe(200);
      expect(mem.planningMatrix[0].assignments['Chauffeur C']).toBe('15');
      expect(mem.planning.find((r: any) => r.line === '15')).toMatchObject({ driverId: C, date: DAG });
      // De eerdere wissel van de schoolrit blijft op het bord staan.
      const cells = await bord();
      expect(cells[B][DAG]).toMatchObject({ code: 'EEK6', kind: 'service' });
      expect(cells[C][DAG]).toMatchObject({ code: '15', kind: 'service' });
    });

    it('de cel van wie zijn schoolrit afgaf wordt niet overschreven: de wissel hangt eraan', async () => {
      // Het bord toont A vrij, maar zijn matrixcel draagt de schoolrit waar de
      // wissel naar B op steunt. Overschrijven zou de rit van het bord halen.
      await geefSchoolritAanB();
      const res = await wijsToe(A);
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toContain("al op 'EEK6'");
      expect(mem.planningMatrix[0].assignments['Chauffeur A']).toBe('EEK6');
      expect((await bord())[B][DAG]).toMatchObject({ code: 'EEK6', kind: 'service' });
    });
  });

  describe('beschikbaarheid en advies lezen het bord', () => {
    const beschikbaar = async () => (await api('GET', `/api/availability?from=${DAG}&to=${DAG}&takeover=1`, { token: 'tok-a' })).json.days[0];
    const advies = async () => (await api('GET', `/api/coverage-advisor?date=${DAG}&code=15`, { token: 'tok-planner' })).json;

    it('zonder wissel: wie de schoolrit in de matrix heeft is niet vrij (bestaand gedrag)', async () => {
      const dag = await beschikbaar();
      expect(dag.free).toEqual([B]);
      expect(dag.working).toEqual([C]);
      expect(dag.takeover).toEqual({ [B]: 'vrij' });
      expect((await advies()).kandidaten.map((k: any) => k.name)).toEqual(['Chauffeur B']);
    });

    it('na de wissel: wie de schoolrit kreeg is niet meer vrij, wie ze afgaf wel', async () => {
      await geefSchoolritAanB();
      const dag = await beschikbaar();
      expect(dag.free).toEqual([A]);
      expect(dag.working).toEqual([C]);
      expect(dag.takeover).toEqual({ [A]: 'vrij' });
      expect((await advies()).kandidaten.map((k: any) => k.name)).toEqual(['Chauffeur A']);
    });

    it('het batch-advies (herverdelen) stelt wie de schoolrit kreeg niet voor', async () => {
      await geefSchoolritAanB();
      const res = await api('POST', '/api/coverage-advisor/batch', { token: 'tok-planner', body: { items: [{ date: DAG, code: '15' }] } });
      expect(res.status).toBe(200);
      const tekst = JSON.stringify(res.json);
      expect(tekst).toContain('Chauffeur A');
      expect(tekst).not.toContain('Chauffeur B');
    });

    it('na terugdraaien van de wissel staat alles weer zoals de matrix zegt', async () => {
      await geefSchoolritAanB();
      const id = String(mem.swaps[0].id);
      expect((await api('PATCH', `/api/swaps/${id}`, { token: 'tok-admin', body: { status: 'cancelled', ifStatus: 'approved' } })).status).toBe(200);
      const dag = await beschikbaar();
      expect(dag.free).toEqual([B]);
      expect(dag.takeover).toEqual({ [B]: 'vrij' });
    });

    it('ook een gewone dienst: wie hem afgaf is vrij, al toont de matrix zijn nummer nog', async () => {
      expect((await wissel({ line: '14', fromDriverId: C, toDriverId: B })).status).toBe(200);
      const dag = await beschikbaar();
      expect(dag.free).toEqual([C]);
      expect(dag.working).toEqual([B]);
      expect(dag.lines).toEqual({ [B]: '14' });
    });
  });
});

describe('dubbele inplanning: gewone gevallen die blijven doorgaan (tegenlezing 29-09)', () => {
  // De tegenlezer mat deze gevallen vóór en na de controle van 29-09, telkens
  // 200. Ze liggen hier vast, zodat een strengere regel ze niet stil omver
  // duwt. Elk geval slaagt ook op de code van vóór de invariant.
  const DAG = '2026-07-24';
  const A = '3';
  const B = '4';
  const C = '5';
  const D = '6';
  const wissel = (body: Record<string, unknown>) =>
    api('POST', '/api/admin/shift-swap', { token: 'tok-admin', body: { date: DAG, reason: 'Ziekte', ...body } });
  const bord = async () => (await api('GET', '/api/month-planning?month=2026-07', { token: 'tok-planner' })).json.cells;
  const matrix = (assignments: unknown) => {
    mem.planningMatrix = [{ id: 'm-gewoon', source_date: DAG, day_type: 'week', assignments, raw_row: '' }];
  };
  const rij = (id: string, driverId: string, line: string, date = DAG) => ({ id, driverId, date, line, startTime: '10:00', endTime: '18:00' });
  const eigenaar = (id: string) => mem.planning.find((r: any) => r.id === id)?.driverId;

  beforeEach(() => {
    mem.users = [
      ...mem.users,
      { id: C, name: 'Chauffeur C', email: 'c@vhb.be', role: 'chauffeur', isActive: true },
      { id: D, name: 'Chauffeur D', email: 'd@vhb.be', role: 'chauffeur', isActive: true },
    ];
    mem.planningCodes = [
      { code: 'eek5', category: 'service', description: 'Schoolrit', countsAsShift: true },
      { code: 'eek6', category: 'service', description: 'Schoolrit', countsAsShift: true },
      { code: 'vrij', category: 'absence', description: 'Geen dienst', isDayOff: true },
      { code: 'ziek', category: 'absence', description: 'Ziek', isDayOff: true },
    ];
    mem.swaps = [];
    mem.leave = [];
    matrix({ 'Chauffeur A': 'EEK6', 'Chauffeur B': 'vrij', 'Chauffeur C': '14', 'Chauffeur D': 'vrij' });
    mem.planning = [rij('sh-c14', C, '14')];
  });

  it('1-op-1 met twee code-diensten', async () => {
    matrix({ 'Chauffeur A': 'EEK6', 'Chauffeur B': 'EEK5' });
    expect((await wissel({ line: 'EEK6', fromDriverId: A, toDriverId: B, returnLine: 'EEK5' })).status).toBe(200);
    const cells = await bord();
    expect([cells[A][DAG].code, cells[B][DAG].code]).toEqual(['EEK5', 'EEK6']);
  });

  it('1-op-1 gemengd: schoolrit tegen een dienst met rijen', async () => {
    matrix({ 'Chauffeur A': 'EEK6', 'Chauffeur C': '14' });
    expect((await wissel({ line: 'EEK6', fromDriverId: A, toDriverId: C, returnLine: '14' })).status).toBe(200);
    expect(eigenaar('sh-c14')).toBe(A);
  });

  it('1-op-1 gemengd: dienst met rijen tegen een schoolrit', async () => {
    matrix({ 'Chauffeur A': 'EEK6', 'Chauffeur C': '14' });
    expect((await wissel({ line: '14', fromDriverId: C, toDriverId: A, returnLine: 'EEK6' })).status).toBe(200);
    expect(eigenaar('sh-c14')).toBe(A);
    expect((await bord())[C][DAG].code).toBe('EEK6');
  });

  it('gesplitste dienst in drie delen: heen en terug', async () => {
    mem.planning = [rij('d1', C, '14'), { ...rij('d2', C, '14'), startTime: '12:00' }, { ...rij('d3', C, '14'), startTime: '16:00' }];
    expect((await wissel({ line: '14', fromDriverId: C, toDriverId: B })).status).toBe(200);
    expect(mem.planning.map((r: any) => r.driverId)).toEqual([B, B, B]);
    expect((await wissel({ line: '14', fromDriverId: B, toDriverId: C })).status).toBe(200);
    expect(mem.planning.map((r: any) => r.driverId)).toEqual([C, C, C]);
  });

  it('wissel annuleren en opnieuw doen', async () => {
    expect((await wissel({ line: '14', fromDriverId: C, toDriverId: B })).status).toBe(200);
    const id = String(mem.swaps[0].id);
    expect((await api('PATCH', `/api/swaps/${id}`, { token: 'tok-admin', body: { status: 'cancelled', ifStatus: 'approved' } })).status).toBe(200);
    expect(eigenaar('sh-c14')).toBe(C);
    expect((await wissel({ line: '14', fromDriverId: C, toDriverId: B })).status).toBe(200);
    expect(eigenaar('sh-c14')).toBe(B);
  });

  it('code-dienst heen en weer, daarna een dienst naar de eerste ontvanger', async () => {
    expect((await wissel({ line: 'EEK6', fromDriverId: A, toDriverId: B })).status).toBe(200);
    expect((await wissel({ line: 'EEK6', fromDriverId: B, toDriverId: A })).status).toBe(200);
    expect((await wissel({ line: '14', fromDriverId: C, toDriverId: B })).status).toBe(200);
    const cells = await bord();
    expect([cells[A][DAG].code, cells[B][DAG].code]).toEqual(['EEK6', '14']);
  });

  it('ketting B naar D naar C, met een dienst met rijen', async () => {
    mem.planning = [rij('sh-b14', B, '14')];
    matrix({ 'Chauffeur B': '14', 'Chauffeur C': 'vrij', 'Chauffeur D': 'vrij' });
    expect((await wissel({ line: '14', fromDriverId: B, toDriverId: D })).status).toBe(200);
    expect((await wissel({ line: '14', fromDriverId: D, toDriverId: C })).status).toBe(200);
    expect(eigenaar('sh-b14')).toBe(C);
  });

  it('ketting B naar D naar C, met een schoolrit', async () => {
    matrix({ 'Chauffeur B': 'EEK6', 'Chauffeur C': 'vrij', 'Chauffeur D': 'vrij' });
    mem.planning = [];
    expect((await wissel({ line: 'EEK6', fromDriverId: B, toDriverId: D })).status).toBe(200);
    expect((await wissel({ line: 'EEK6', fromDriverId: D, toDriverId: C })).status).toBe(200);
    expect((await bord())[C][DAG]).toMatchObject({ code: 'EEK6', kind: 'service' });
  });

  it('halve doorvoer goedkeuren: de planning is al gewisseld, de status nog niet', async () => {
    mem.planning = [rij('sh-c14', B, '14')];
    mem.swaps = [{ id: 's-half', shiftId: 'sh-c14', requesterId: C, targetDriverId: B, status: 'accepted', reason: '', createdAt: '2026-07-20T08:00:00Z', swapType: 'overname', shiftDate: DAG, shiftLine: '14' }];
    const res = await api('PATCH', '/api/swaps/s-half', { token: 'tok-admin', body: { status: 'approved', ifStatus: 'accepted' } });
    expect(res.status).toBe(200);
    expect(eigenaar('sh-c14')).toBe(B);
  });

  it('dag zonder matrixrij', async () => {
    mem.planningMatrix = [];
    expect((await wissel({ line: '14', fromDriverId: C, toDriverId: B })).status).toBe(200);
    expect(eigenaar('sh-c14')).toBe(B);
  });

  it('lege planningscodes: vrij en bv blijven vrij', async () => {
    mem.planningCodes = [];
    matrix({ 'Chauffeur A': 'vrij', 'Chauffeur B': 'bv', 'Chauffeur C': '14' });
    expect((await wissel({ line: '14', fromDriverId: C, toDriverId: B })).status).toBe(200);
    expect(eigenaar('sh-c14')).toBe(B);
  });

  it('ontvanger niet in de matrix', async () => {
    matrix({ 'Chauffeur C': '14' });
    expect((await wissel({ line: '14', fromDriverId: C, toDriverId: B })).status).toBe(200);
    expect(eigenaar('sh-c14')).toBe(B);
  });

  it('ontvanger is planner', async () => {
    expect((await wissel({ line: '14', fromDriverId: C, toDriverId: '2' })).status).toBe(200);
    expect(eigenaar('sh-c14')).toBe('2');
  });

  it.each([['null', null], ['een tekst', 'kapot'], ['een lijst', ['14']]])('matrixrij met kapotte assignments (%s)', async (_naam, assignments) => {
    matrix(assignments);
    expect((await wissel({ line: '14', fromDriverId: C, toDriverId: B })).status).toBe(200);
    expect(eigenaar('sh-c14')).toBe(B);
  });

  it('oude ruilen zonder dienst-info in de lijst', async () => {
    mem.swaps = [
      { id: 's-oud-1', shiftId: 'sh-weg', requesterId: A, targetDriverId: B, status: 'approved', reason: '', createdAt: '2026-05-01T08:00:00Z', decidedAt: '2026-05-02T08:00:00Z' },
      { id: 's-oud-2', shiftId: 'sh-weg-2', requesterId: B, targetDriverId: C, status: 'completed', reason: '', createdAt: '2026-05-01T08:00:00Z', decidedAt: '2026-05-03T08:00:00Z', returnDate: DAG, returnCode: 'VRIJ' },
    ];
    expect((await wissel({ line: '14', fromDriverId: C, toDriverId: B })).status).toBe(200);
    expect(eigenaar('sh-c14')).toBe(B);
  });

  it('een oude ruil zonder dienst-info goedkeuren', async () => {
    mem.swaps = [{ id: 's-oud', shiftId: 'sh-c14', requesterId: C, targetDriverId: B, status: 'accepted', reason: '', createdAt: '2026-05-01T08:00:00Z', returnDate: '2026-07-25', returnCode: '12' }];
    const res = await api('PATCH', '/api/swaps/s-oud', { token: 'tok-admin', body: { status: 'approved', ifStatus: 'accepted' } });
    expect(res.status).toBe(200);
  });

  it('code die ook in het dienstoverzicht staat: het dienstoverzicht wint, geen code-dienst', async () => {
    mem.planningCodes = [...mem.planningCodes, { code: '13', category: 'service', description: 'Dienst 13', countsAsShift: true }];
    matrix({ 'Chauffeur B': '13', 'Chauffeur C': '14' });
    expect((await wissel({ line: '14', fromDriverId: C, toDriverId: B })).status).toBe(200);
    expect(eigenaar('sh-c14')).toBe(B);
  });

  it('1-op-1 over twee dagen goedkeuren, zonder dubbele inplanning', async () => {
    const DAG2 = '2026-07-25';
    mem.planningMatrix = [
      { id: 'm-d1', source_date: DAG, day_type: 'week', assignments: { 'Chauffeur B': 'vrij', 'Chauffeur C': '14' }, raw_row: '' },
      { id: 'm-d2', source_date: DAG2, day_type: 'week', assignments: { 'Chauffeur B': '12', 'Chauffeur C': 'vrij' }, raw_row: '' },
    ];
    mem.planning = [rij('sh-c14', C, '14'), rij('sh-b12', B, '12', DAG2)];
    mem.swaps = [{ id: 's-twee-dagen', shiftId: 'sh-c14', requesterId: C, targetDriverId: B, status: 'accepted', reason: '', createdAt: '2026-07-20T08:00:00Z', swapType: 'ruil', shiftDate: DAG, shiftLine: '14', returnDate: DAG2, returnCode: '12' }];
    const res = await api('PATCH', '/api/swaps/s-twee-dagen', { token: 'tok-admin', body: { status: 'approved', ifStatus: 'accepted' } });
    expect(res.status).toBe(200);
    expect([eigenaar('sh-c14'), eigenaar('sh-b12')]).toEqual([B, C]);
  });

  it('1-op-1 op dezelfde dag goedkeuren', async () => {
    matrix({ 'Chauffeur B': '12', 'Chauffeur C': '14' });
    mem.planning = [rij('sh-c14', C, '14'), rij('sh-b12', B, '12')];
    mem.swaps = [{ id: 's-zelfde', shiftId: 'sh-c14', requesterId: C, targetDriverId: B, status: 'accepted', reason: '', createdAt: '2026-07-20T08:00:00Z', swapType: 'ruil', shiftDate: DAG, shiftLine: '14', returnDate: DAG, returnCode: '12' }];
    const res = await api('PATCH', '/api/swaps/s-zelfde', { token: 'tok-admin', body: { status: 'approved', ifStatus: 'accepted' } });
    expect(res.status).toBe(200);
    expect([eigenaar('sh-c14'), eigenaar('sh-b12')]).toEqual([B, C]);
  });

  it('een admin keurt rechtstreeks goed, zonder akkoord van de collega', async () => {
    mem.swaps = [{ id: 's-direct', shiftId: 'sh-c14', requesterId: C, targetDriverId: B, status: 'pending', reason: '', createdAt: '2026-07-20T08:00:00Z', swapType: 'overname', shiftDate: DAG, shiftLine: '14' }];
    const res = await api('PATCH', '/api/swaps/s-direct', { token: 'tok-admin', body: { status: 'approved', ifStatus: 'pending' } });
    expect(res.status).toBe(200);
    expect(eigenaar('sh-c14')).toBe(B);
  });
});

describe('de invariant: geen chauffeur met twee diensten op één dag (Jarno 29-09)', () => {
  // Eén regel voor elk schrijfpad (api/_lib/dubbeleInplanning.ts): wie door
  // de bewerking een dienst krijgt, mag die dag geen andere dienst hebben,
  // behalve wat hij in dezelfde beweging afgeeft. Drie varianten die tot
  // 29-09 doorgingen, elk door de echte routes.
  const DAG = '2026-07-24';
  const DAG2 = '2026-07-25';
  const A = '3';
  const B = '4';
  const C = '5';
  const D = '6';
  const wissel = (body: Record<string, unknown>) =>
    api('POST', '/api/admin/shift-swap', { token: 'tok-admin', body: { date: DAG, reason: 'Ziekte', ...body } });
  const keurGoed = (id: string, ifStatus = 'accepted') =>
    api('PATCH', `/api/swaps/${id}`, { token: 'tok-admin', body: { status: 'approved', ifStatus } });
  const keurGoedViaLijst = (id: string) =>
    api('POST', '/api/swaps', { token: 'tok-admin', body: mem.swaps.map((s: any) => (s.id === id ? { ...s, status: 'approved' } : s)) });
  const wijsToe = (driverId: string, serviceNumber = '15', date = DAG) =>
    api('POST', '/api/planning/assign-service', { token: 'tok-planner', body: { date, serviceNumber, driverId } });
  const dag = (id: string, date: string, assignments: unknown) => ({ id, source_date: date, day_type: 'week', assignments, raw_row: '' });
  const rij = (id: string, driverId: string, line: string, date = DAG, tijd: [string, string] = ['10:00', '18:00']) =>
    ({ id, driverId, date, line, startTime: tijd[0], endTime: tijd[1] });
  const ziek = (userId: string, date = DAG) => {
    mem.leave = [{ id: `l-ziek-${userId}`, userId, startDate: date, endDate: date, type: 'ziekte', status: 'approved', comment: '', createdAt: `${date}T05:00:00Z`, decidedAt: `${date}T05:00:00Z` }];
  };
  /** Momentopname van alles wat een geweigerde bewerking niet mag raken. */
  const stand = () => JSON.stringify({ planning: mem.planning, swaps: mem.swaps, matrix: mem.planningMatrix, log: mem.activity.length, pushes: mem.pushesSent.length });

  beforeEach(() => {
    mem.users = [
      ...mem.users,
      { id: C, name: 'Chauffeur C', email: 'c@vhb.be', role: 'chauffeur', isActive: true },
      { id: D, name: 'Chauffeur D', email: 'd@vhb.be', role: 'chauffeur', isActive: true },
    ];
    mem.planningCodes = [
      { code: 'eek5', category: 'service', description: 'Schoolrit', countsAsShift: true },
      { code: 'eek6', category: 'service', description: 'Schoolrit', countsAsShift: true },
      { code: 'vrij', category: 'absence', description: 'Geen dienst', isDayOff: true },
      { code: 'ziek', category: 'absence', description: 'Ziek', isDayOff: true },
    ];
    mem.swaps = [];
    mem.leave = [];
    mem.planningMatrix = [
      dag('m-d1', DAG, { 'Chauffeur A': 'EEK6', 'Chauffeur B': 'vrij', 'Chauffeur C': '14', 'Chauffeur D': 'vrij' }),
      dag('m-d2', DAG2, { 'Chauffeur A': 'vrij', 'Chauffeur B': '12', 'Chauffeur C': 'vrij', 'Chauffeur D': 'vrij' }),
    ];
    mem.planning = [rij('sh-c14', C, '14'), rij('sh-b12', B, '12', DAG2)];
  });

  describe('variant 1: de aanvrager op de terugdag', () => {
    // C geeft dienst 14 op dag 1 aan B en krijgt dienst 12 van B op dag 2.
    const ruil = (extra: Record<string, unknown> = {}) => ({
      id: 's-terug', shiftId: 'sh-c14', requesterId: C, targetDriverId: B, status: 'accepted', reason: '',
      createdAt: '2026-07-20T08:00:00Z', swapType: 'ruil', shiftDate: DAG, shiftLine: '14', returnDate: DAG2, returnCode: '12', ...extra,
    });
    const metSchoolritOpTerugdag = () => {
      mem.planningMatrix[1] = dag('m-d2', DAG2, { 'Chauffeur A': 'vrij', 'Chauffeur B': '12', 'Chauffeur C': 'EEK5', 'Chauffeur D': 'vrij' });
    };
    const nietsVerplaatst = () => {
      expect(mem.planning.map((r: any) => [r.id, r.driverId])).toEqual([['sh-c14', C], ['sh-b12', B]]);
      expect(mem.swaps.find((s: any) => s.id === 's-terug')?.status).toBe('accepted');
    };

    it('de aanvrager rijdt op de terugdag een schoolrit: goedkeuren wordt geweigerd', async () => {
      metSchoolritOpTerugdag();
      mem.swaps = [ruil()];
      const voor = stand();
      const res = await keurGoed('s-terug');
      // Vóór de invariant: 200, C reed op dag 2 de schoolrit én dienst 12, en
      // het bord schoof de schoolrit door naar B.
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe('Chauffeur C rijdt op 25/07/2026 al dienst EEK5, deze ruil zou een dubbele inplanning geven. Zet die dienst eerst weg.');
      expect(stand()).toBe(voor);
      nietsVerplaatst();
    });

    it('de aanvrager rijdt op de terugdag een gewone dienst met rijen: geweigerd', async () => {
      mem.planning.push(rij('sh-c13', C, '13', DAG2));
      mem.swaps = [ruil()];
      const voor = stand();
      const res = await keurGoed('s-terug');
      // Vóór de invariant: 200, C eindigde met dienst 13 én dienst 12 op dag 2.
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe('Chauffeur C rijdt op 25/07/2026 al dienst 13, deze ruil zou een dubbele inplanning geven. Zet die dienst eerst weg.');
      expect(stand()).toBe(voor);
    });

    it('de aanvrager kreeg de schoolrit op de terugdag via een wissel: geweigerd', async () => {
      mem.planningMatrix[1] = dag('m-d2', DAG2, { 'Chauffeur A': 'EEK5', 'Chauffeur B': '12', 'Chauffeur C': 'vrij', 'Chauffeur D': 'vrij' });
      expect((await wissel({ date: DAG2, line: 'EEK5', fromDriverId: A, toDriverId: C })).status).toBe(200);
      mem.swaps = [...mem.swaps, ruil()];
      const res = await keurGoed('s-terug');
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toContain('Chauffeur C rijdt op 25/07/2026 al dienst EEK5');
      nietsVerplaatst();
    });

    it('ook langs de lijst-route (POST /api/swaps)', async () => {
      metSchoolritOpTerugdag();
      mem.swaps = [ruil()];
      const res = await keurGoedViaLijst('s-terug');
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toContain('Chauffeur C rijdt op 25/07/2026 al dienst EEK5');
      nietsVerplaatst();
    });

    it('een admin die rechtstreeks goedkeurt krijgt dezelfde weigering', async () => {
      metSchoolritOpTerugdag();
      mem.swaps = [ruil({ status: 'pending' })];
      const res = await keurGoed('s-terug', 'pending');
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toContain('al dienst EEK5');
      expect(mem.swaps[0].status).toBe('pending');
    });

    it('1-op-1 op dezelfde dag: de aanvrager met een tweede dienst die dag wordt geweigerd', async () => {
      mem.planning = [rij('sh-c14', C, '14'), rij('sh-c15', C, '15', DAG, ['19:00', '22:00']), rij('sh-b12', B, '12')];
      mem.swaps = [ruil({ returnDate: DAG })];
      const res = await keurGoed('s-terug');
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toContain('Chauffeur C rijdt op 24/07/2026 al dienst 15');
      expect(mem.planning.map((r: any) => r.driverId)).toEqual([C, C, B]);
    });

    it('handmatige 1-op-1: de ontvanger met een tweede dienst die dag wordt geweigerd', async () => {
      // B rijdt 12 én 15 op dag 1 en ruilt 12 tegen de 14 van C: hij zou met
      // 14 én 15 eindigen. De regel geldt voor elke chauffeur die iets krijgt.
      mem.planning = [rij('sh-c14', C, '14'), rij('sh-b12', B, '12'), rij('sh-b15', B, '15', DAG, ['19:00', '22:00'])];
      const voor = stand();
      const res = await wissel({ line: '14', fromDriverId: C, toDriverId: B, returnLine: '12' });
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe('Chauffeur B rijdt op 24/07/2026 ook dienst 15, deze wissel zou een dubbele inplanning geven. Zet die dienst eerst weg.');
      expect(stand()).toBe(voor);
    });

    it('handmatige 1-op-1 op dezelfde dag blijft werken zonder tweede dienst', async () => {
      mem.planning = [rij('sh-c14', C, '14'), rij('sh-b12', B, '12')];
      const res = await wissel({ line: '14', fromDriverId: C, toDriverId: B, returnLine: '12' });
      expect(res.status).toBe(200);
      expect(mem.planning.map((r: any) => r.driverId)).toEqual([B, C]);
    });

    it('de afwezigheid komt eerst: een zieke aanvrager met een schoolrit op de terugdag', async () => {
      metSchoolritOpTerugdag();
      ziek(C, DAG2);
      mem.swaps = [ruil()];
      const res = await keurGoed('s-terug');
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe('Chauffeur C is ziek gemeld op 25/07/2026, deze ruil kan niet doorgaan.');
    });

    it('het gewone geval: de aanvrager is op de terugdag vrij', async () => {
      mem.swaps = [ruil()];
      const res = await keurGoed('s-terug');
      expect(res.status).toBe(200);
      expect(mem.planning.map((r: any) => [r.id, r.driverId])).toEqual([['sh-c14', B], ['sh-b12', C]]);
    });

    it('het gewone geval via de lijst-route, met één extra lezing voor de terugdag', async () => {
      mem.swaps = [ruil()];
      mem.servicesLezingen = 0; mem.codesLezingen = 0; mem.matrixMaandFilters = [];
      const res = await keurGoedViaLijst('s-terug');
      expect(res.status).toBe(200);
      expect(mem.planning.map((r: any) => [r.id, r.driverId])).toEqual([['sh-c14', B], ['sh-b12', C]]);
      // Dienstoverzicht en codes één keer; de matrix één rij per dag.
      expect({ diensten: mem.servicesLezingen, codes: mem.codesLezingen, matrix: [...mem.matrixMaandFilters].sort() })
        .toEqual({ diensten: 1, codes: 1, matrix: [`${DAG}..${DAG}`, `${DAG2}..${DAG2}`] });
    });

    it('herhaald goedkeuren na een halve doorvoer blijft slagen', async () => {
      // De planning is al gewisseld, de status bleef hangen.
      mem.planning = [rij('sh-c14', B, '14'), rij('sh-b12', C, '12', DAG2)];
      mem.swaps = [ruil()];
      expect((await keurGoed('s-terug')).status).toBe(200);
    });

    it('een tegenprestatie "vrij" toetst de aanvrager niet', async () => {
      metSchoolritOpTerugdag();
      mem.swaps = [ruil({ returnCode: 'vrij' })];
      expect((await keurGoed('s-terug')).status).toBe(200);
      expect(mem.planning.find((r: any) => r.id === 'sh-c14')?.driverId).toBe(B);
    });

    it('rusttijd blijft een waarschuwing: te weinig rust houdt de goedkeuring niet tegen', async () => {
      // B rijdt de avond vóór dag 1 tot 02:30 en krijgt op dag 1 een dienst om 10:00.
      mem.planning.push(rij('sh-b-laat', B, '15', '2026-07-23', ['17:00', '26:30']));
      mem.swaps = [ruil({ swapType: 'overname', returnDate: undefined, returnCode: undefined })];
      const lijst = await api('GET', '/api/swaps', { token: 'tok-planner' });
      expect(JSON.stringify(lijst.json.find((s: any) => s.id === 's-terug')?.rust ?? [])).toContain('"teKort":true');
      expect((await keurGoed('s-terug')).status).toBe(200);
    });
  });

  describe('variant 2: een code op het bord die het portaal niet kent', () => {
    const metCode = (code: string) => {
      mem.planningMatrix[0] = dag('m-d1', DAG, { 'Chauffeur A': 'EEK6', 'Chauffeur B': code, 'Chauffeur C': '14', 'Chauffeur D': 'vrij' });
    };
    const onbekend = (naam: string, datum: string, code: string) =>
      `${naam} staat op ${datum} op '${code}', en die code staat niet in het dienstoverzicht of de planningscodes. Voeg ze toe in Planningscodes en probeer opnieuw.`;
    const overname = (extra: Record<string, unknown> = {}) => ({
      id: 's-onb', shiftId: 'sh-c14', requesterId: C, targetDriverId: B, status: 'accepted', reason: '',
      createdAt: '2026-07-20T08:00:00Z', swapType: 'overname', shiftDate: DAG, shiftLine: '14', ...extra,
    });

    it('handmatige wissel naar wie op een onbekende code staat: geweigerd, met de code in de melding', async () => {
      metCode('FD');
      const voor = stand();
      const res = await wissel({ line: '14', fromDriverId: C, toDriverId: B });
      // Vóór de invariant: 200, en de code verdween van het bord.
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe(onbekend('Chauffeur B', '24/07/2026', 'FD'));
      expect(stand()).toBe(voor);
    });

    it.each(['eek 6', 'EEK-6', 'EEK6/2', 'EEK99'])('een schrijfwijze die het portaal nergens herkent (%s) is een onbekende code', async (code) => {
      // De import, de heropbouw en het bord zien deze schrijfwijzen ook niet
      // als EEK6: de normalisatie is bewust niet verruimd.
      metCode(code);
      const res = await wissel({ line: '14', fromDriverId: C, toDriverId: B });
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe(onbekend('Chauffeur B', '24/07/2026', code));
      expect(mem.swaps).toHaveLength(0);
    });

    it.each(['Eek6', ' EEK6 ', 'eek6'])('een schrijfwijze die het portaal wél herkent (%s) is de schoolrit', async (code) => {
      metCode(code);
      const res = await wissel({ line: '14', fromDriverId: C, toDriverId: B });
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toContain(`Chauffeur B rijdt op 24/07/2026 al dienst ${code.trim()}`);
    });

    it.each(['', ' ', '-', '...', '?', 'vrij', 'VRIJ', 'bv', 'TK', 'ta'])('een lege cel, leestekens of een overname-code (%j) is nooit bezet', async (code) => {
      // Ook zonder planningscodes: vrij, bv, tk en ta hoeven er niet in te staan.
      mem.planningCodes = mem.planningCodes.filter((c: any) => c.category === 'service');
      metCode(code);
      const res = await wissel({ line: '14', fromDriverId: C, toDriverId: B });
      expect(res.status).toBe(200);
      expect(mem.planning.find((r: any) => r.id === 'sh-c14')?.driverId).toBe(B);
    });

    it('een code die in Planningscodes staat, welke categorie ook, is bekend', async () => {
      mem.planningCodes = [...mem.planningCodes, { code: 'fd', category: 'unknown', description: 'Feestdag' }];
      metCode('FD');
      expect((await wissel({ line: '14', fromDriverId: C, toDriverId: B })).status).toBe(200);
    });

    it('de melding wijst de weg: na toevoegen in Planningscodes gaat dezelfde wissel door', async () => {
      metCode('FD');
      expect((await wissel({ line: '14', fromDriverId: C, toDriverId: B })).status).toBe(409);
      mem.planningCodes = [...mem.planningCodes, { code: 'fd', category: 'absence', description: 'Feestdag', isDayOff: true }];
      expect((await wissel({ line: '14', fromDriverId: C, toDriverId: B })).status).toBe(200);
    });

    it('1-op-1: de gever die op een onbekende code staat krijgt er geen terugdienst bij', async () => {
      // C rijdt 14 (rijen) maar zijn cel toont een code die het portaal niet kent.
      mem.planningMatrix[0] = dag('m-d1', DAG, { 'Chauffeur B': '12', 'Chauffeur C': 'FD' });
      mem.planning = [rij('sh-c14', C, '14'), rij('sh-b12', B, '12')];
      const res = await wissel({ line: '14', fromDriverId: C, toDriverId: B, returnLine: '12' });
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe(onbekend('Chauffeur C', '24/07/2026', 'FD'));
      expect(mem.planning.map((r: any) => r.driverId)).toEqual([C, B]);
    });

    it('de afwezigheid komt eerst, ook bij een onbekende code', async () => {
      metCode('FD');
      ziek(B);
      const res = await wissel({ line: '14', fromDriverId: C, toDriverId: B });
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe('Chauffeur B is ziek gemeld op 24/07/2026, deze ruil kan niet doorgaan.');
    });

    it('ruil goedkeuren (PATCH): de collega staat op een onbekende code', async () => {
      metCode('FD');
      mem.swaps = [overname()];
      const voor = stand();
      const res = await keurGoed('s-onb');
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe(onbekend('Chauffeur B', '24/07/2026', 'FD'));
      expect(stand()).toBe(voor);
    });

    it('ruil goedkeuren (lijst): de collega staat op een onbekende code', async () => {
      metCode('FD');
      mem.swaps = [overname()];
      const res = await keurGoedViaLijst('s-onb');
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe(onbekend('Chauffeur B', '24/07/2026', 'FD'));
      expect(mem.planning.find((r: any) => r.id === 'sh-c14')?.driverId).toBe(C);
    });

    it('ruil goedkeuren: de aanvrager staat op de terugdag op een onbekende code', async () => {
      mem.planningMatrix[1] = dag('m-d2', DAG2, { 'Chauffeur B': '12', 'Chauffeur C': 'FD' });
      mem.swaps = [overname({ swapType: 'ruil', returnDate: DAG2, returnCode: '12' })];
      const res = await keurGoed('s-onb');
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toBe(onbekend('Chauffeur C', '25/07/2026', 'FD'));
    });

    it('overname aanvragen weigerde een onbekende code al, met haar eigen melding (bestaand gedrag)', async () => {
      metCode('FD');
      const res = await api('POST', '/api/swaps', { token: 'tok-planner', body: [{ id: 's-nieuw', shiftId: 'sh-c14', requesterId: C, targetDriverId: B, status: 'pending', reason: '', createdAt: '2026-07-20T08:00:00Z', swapType: 'overname' }] });
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toContain("Chauffeur B staat op 24/07/2026 ingepland als 'FD'");
      expect(mem.swaps).toHaveLength(0);
    });

    it('dienst toewijzen weigerde een onbekende code al, met haar eigen melding (bestaand gedrag)', async () => {
      metCode('FD');
      const res = await wijsToe(B);
      expect(res.status).toBe(409);
      expect(String(res.json?.error)).toContain("Chauffeur B staat op 2026-07-24 al op 'FD' in de planning");
      expect(mem.planningMatrix[0].assignments['Chauffeur B']).toBe('FD');
    });
  });

  describe('variant 2, gemeten gevallen (tegenlezing 29-09)', () => {
    // Wat de tegenlezer mat, zwart op wit: welke cellen bij de ontvanger van
    // 200 naar 409 gingen en welke 200 bleven. De regel zelf is niet gewijzigd.
    // Of de matrix op productie zulke codes bevat, is niet nagekeken.
    const metCode = (code: string) => {
      mem.planningMatrix[0] = dag('m-d1', DAG, { 'Chauffeur A': 'EEK6', 'Chauffeur B': code, 'Chauffeur C': '14', 'Chauffeur D': 'vrij' });
    };
    const overname = () => ({ id: 's-gemeten', shiftId: 'sh-c14', requesterId: C, targetDriverId: B, status: 'accepted', reason: '', createdAt: '2026-07-20T08:00:00Z', swapType: 'overname', shiftDate: DAG, shiftLine: '14' });
    /** De twee paden die de tegenlezer mat: handmatige wissel en goedkeuren. */
    const beide = async () => {
      mem.swaps = [overname()];
      const goedkeuren = await keurGoed('s-gemeten');
      mem.swaps = [];
      mem.planning = [rij('sh-c14', C, '14'), rij('sh-b12', B, '12', DAG2)];
      const handmatig = await wissel({ line: '14', fromDriverId: C, toDriverId: B });
      return { goedkeuren, handmatig };
    };
    const verwacht = (r: { goedkeuren: any; handmatig: any }, status: number, inMelding?: string) => {
      expect([r.handmatig.status, r.goedkeuren.status]).toEqual([status, status]);
      if (inMelding) for (const res of [r.handmatig, r.goedkeuren]) expect(String(res.json?.error)).toContain(inMelding);
    };

    describe('met de planningscodes eek5, eek6, vrij, ziek en opl', () => {
      beforeEach(() => {
        mem.planningCodes = [
          { code: 'eek5', category: 'service', description: 'Schoolrit', countsAsShift: true },
          { code: 'eek6', category: 'service', description: 'Schoolrit', countsAsShift: true },
          { code: 'vrij', category: 'absence', description: 'Geen dienst', isDayOff: true },
          { code: 'ziek', category: 'absence', description: 'Ziek', isDayOff: true },
          { code: 'opl', category: 'training', description: 'Opleiding' },
        ];
      });

      it.each(['kv', 'fd', 'rec', 'R', 'X', '99', 'v', 'bv/2', 'eek 6', 'EEK-6', 'EEK6/2', 'naar garage brengen'])(
        "wordt geweigerd: de collega staat op '%s', een code die het portaal niet kent", async (code) => {
          metCode(code);
          verwacht(await beide(), 409, `Chauffeur B staat op 24/07/2026 op '${code}', en die code staat niet in het dienstoverzicht of de planningscodes.`);
        });

      it.each(['EEK6', 'eek5'])("wordt geweigerd: de collega rijdt de schoolrit '%s'", async (code) => {
        metCode(code);
        verwacht(await beide(), 409, `Chauffeur B rijdt op 24/07/2026 al dienst ${code}`);
      });

      it.each(['vrij', 'bv', 'tk', 'ta', '', '-', '/', 'opl', 'ziek', '13'])("blijft doorgaan: de collega staat op '%s'", async (code) => {
        // vrij/bv/tk/ta en een lege cel zijn nooit bezet. 'opl' en 'ziek'
        // staan in Planningscodes en zijn dus bekend: de handmatige wissel en
        // het goedkeuren toetsten een afwezigheidscode in de matrix nooit
        // (alleen de afwezigheid uit het portaal), en doen dat nog altijd niet.
        // '13' staat in het dienstoverzicht; zonder rijen is het geen conflict.
        metCode(code);
        verwacht(await beide(), 200);
      });
    });

    // Controle 29-09, 1c: een lege lijst is geen bewijs dat een code onbekend
    // is. Het blijft een weigering (409, er wordt niets geschreven), maar de
    // melding zegt wat er echt aan de hand is in plaats van "voeg de code toe
    // in Planningscodes". Een 409 en geen 503: de app toont de tekst van een
    // 409, en maakt van een 503 "het portaal is even in onderhoud".
    const leegMelding = (wat: string, plek: string) =>
      `${wat}, dus het portaal kan niet nagaan of Chauffeur B op 24/07/2026 al een dienst rijdt. Er is niets gewijzigd. Kijk ${plek} na en probeer opnieuw.`;
    const nietVoegToe = (r: { goedkeuren: any; handmatig: any }) => {
      for (const res of [r.handmatig, r.goedkeuren]) expect(String(res.json?.error)).not.toContain('Voeg ze');
    };

    describe('met een lege planningscodes-tabel', () => {
      beforeEach(() => { mem.planningCodes = []; });

      it.each(['opl', 'ziek', 'kv', 'fd', 'EEK6'])("wordt geweigerd met de melding dat de planningscodes leeg terugkwamen: '%s'", async (code) => {
        metCode(code);
        const r = await beide();
        verwacht(r, 409, leegMelding('De planningscodes kwamen leeg terug', 'Planningscodes'));
        nietVoegToe(r);
      });

      it.each(['vrij', 'bv', 'tk', 'ta', '', '13'])("blijft doorgaan: '%s'", async (code) => {
        metCode(code);
        verwacht(await beide(), 200);
      });

      it('elk schrijfpad weigert en schrijft niets; overname aanvragen en toewijzen houden hun eigen melding', async () => {
        metCode('kv');
        const leeg = leegMelding('De planningscodes kwamen leeg terug', 'Planningscodes');
        const nieuw = { id: 's-nieuw-leeg', shiftId: 'sh-c14', requesterId: C, targetDriverId: B, status: 'pending', reason: '', createdAt: '2026-07-20T08:00:00Z', swapType: 'overname' };
        const paden: Array<[string, any[], () => Promise<any>, string]> = [
          ['handmatige wissel', [], () => wissel({ line: '14', fromDriverId: C, toDriverId: B }), leeg],
          ['goedkeuren via PATCH', [overname()], () => keurGoed('s-gemeten'), leeg],
          ['goedkeuren via de lijst', [overname()], () => keurGoedViaLijst('s-gemeten'), leeg],
          // Deze twee weigerden een cel die geen overname-code is altijd al,
          // vóór de regel tegen dubbele inplanning, met hun eigen melding.
          ['overname aanvragen', [], () => api('POST', '/api/swaps', { token: 'tok-planner', body: [nieuw] }), "Chauffeur B staat op 24/07/2026 ingepland als 'kv'."],
          ['dienst toewijzen', [], () => wijsToe(B), "Chauffeur B staat op 2026-07-24 al op 'kv' in de planning, die cel kan niet stil overschreven worden."],
        ];
        for (const [naam, ruilen, doe, melding] of paden) {
          mem.swaps = ruilen;
          const voor = stand();
          const res = await doe();
          expect([naam, res.status]).toEqual([naam, 409]);
          expect(String(res.json?.error), naam).toContain(melding);
          expect(stand(), naam).toBe(voor);
        }
      });

      it('dienst toewijzen aan wie een schoolrit via een wissel kreeg: de melding over de lege lijst', async () => {
        // In de matrix staat B op vrij, op het bord rijdt hij EEK6 (van A).
        // Zonder planningscodes is EEK6 niet te beoordelen: vóór 1c zei de
        // melding "voeg de code toe in Planningscodes".
        mem.planningCodes = [
          { code: 'eek6', category: 'service', description: 'Schoolrit', countsAsShift: true },
          { code: 'vrij', category: 'absence', description: 'Geen dienst', isDayOff: true },
        ];
        expect((await wissel({ line: 'EEK6', fromDriverId: A, toDriverId: B })).status).toBe(200);
        mem.planningCodes = [];
        const voor = stand();
        const res = await wijsToe(B);
        expect(res.status).toBe(409);
        expect(String(res.json?.error)).toBe(leegMelding('De planningscodes kwamen leeg terug', 'Planningscodes'));
        expect(stand()).toBe(voor);
      });
    });

    describe('met een leeg dienstoverzicht', () => {
      beforeEach(() => { mem.services = []; });

      it('wordt geweigerd met de melding dat het dienstoverzicht leeg terugkwam', async () => {
        metCode('13');
        const r = await beide();
        verwacht(r, 409, leegMelding('Het dienstoverzicht kwam leeg terug', 'het Dienstoverzicht'));
        nietVoegToe(r);
      });

      it('blijft doorgaan: de collega staat op vrij', async () => {
        metCode('vrij');
        verwacht(await beide(), 200);
      });
    });

    describe('met beide lijsten leeg', () => {
      beforeEach(() => { mem.services = []; mem.planningCodes = []; });

      it('wordt geweigerd met de melding dat beide leeg terugkwamen', async () => {
        metCode('kv');
        const r = await beide();
        verwacht(r, 409, leegMelding('Het dienstoverzicht en de planningscodes kwamen leeg terug', 'beide lijsten'));
        nietVoegToe(r);
      });

      it.each(['vrij', 'bv', ''])("blijft doorgaan: '%s'", async (code) => {
        metCode(code);
        verwacht(await beide(), 200);
      });
    });

    describe('de lezing van de planningscodes of het dienstoverzicht faalt', () => {
      // De echte lezers gooien bij een databasefout (api/_lib/storage.ts:
      // getPlanningCodesData en paginatedFetch). Dat wordt een 500, geen
      // "alles is onbekend": er wordt niets geweigerd met een misleidende
      // melding over een onbekende code, en er wordt niets geschreven.
      const nieuw = () => ({ id: 's-nieuw-fout', shiftId: 'sh-c14', requesterId: C, targetDriverId: B, status: 'pending', reason: '', createdAt: '2026-07-20T08:00:00Z', swapType: 'overname' });
      // Per pad: de ruilen die er vooraf staan, en de bewerking.
      const paden = (): Array<[string, any[], () => Promise<any>]> => [
        ['handmatige wissel', [], () => wissel({ line: '14', fromDriverId: C, toDriverId: B })],
        ['goedkeuren via PATCH', [overname()], () => keurGoed('s-gemeten')],
        ['goedkeuren via de lijst', [overname()], () => keurGoedViaLijst('s-gemeten')],
        ['overname aanvragen', [], () => api('POST', '/api/swaps', { token: 'tok-planner', body: [nieuw()] })],
        ['dienst toewijzen', [], () => wijsToe(B)],
      ];

      it.each(['codesFaalt', 'servicesFaalt'] as const)('%s: elk schrijfpad geeft 500 en schrijft niets', async (welke) => {
        for (const [naam, ruilen, doe] of paden()) {
          mem.swaps = ruilen;
          const voor = JSON.stringify({ planning: mem.planning, swaps: mem.swaps, matrix: mem.planningMatrix });
          mem[welke] = true;
          const res = await doe();
          mem[welke] = false;
          expect([naam, res.status]).toEqual([naam, 500]);
          expect(String(res.json?.error), naam).not.toContain('niet in het dienstoverzicht of de planningscodes');
          expect(JSON.stringify({ planning: mem.planning, swaps: mem.swaps, matrix: mem.planningMatrix }), naam).toBe(voor);
        }
      });
    });
  });
});

describe('planning-import, periode-selectie', () => {
  // De planner maakt de Excel maanden vooruit, maar alleen het vaststaande
  // deel mag het portaal in: een meegegeven periode filtert de rijen vóór
  // opbouw én vervanging, alsof de rest niet in het bestand stond.
  const buildTweeMaandenXlsx = async () => {
    const XLSX = await import('xlsx');
    const serial = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse('1899-12-30T00:00:00Z')) / 86400000);
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['datum', 'dagtype', 'Chauffeur A', 'Chauffeur B', 'aantal'],
      [serial('2030-09-01'), 'W', '12', '', 1],
      [serial('2030-10-01'), 'W', '', '14', 1],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'praktijk');
    return (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
  };

  it('preview met periode filtert tot de gekozen dagen en meldt het volledige bestandsbereik', async () => {
    mem.leave = [];
    const res = await api('POST', '/api/planning-matrix/preview', {
      token: 'tok-planner',
      body: { xlsxBase64: await buildTweeMaandenXlsx(), periode: { van: '2030-09-01', tot: '2030-09-30' } },
    });
    expect(res.status).toBe(200);
    expect(res.json.importedDays).toBe(1);
    expect(res.json.startDate).toBe('2030-09-01');
    expect(res.json.endDate).toBe('2030-09-01');
    expect(res.json.fileStartDate).toBe('2030-09-01');
    expect(res.json.fileEndDate).toBe('2030-10-01');
  });

  it('import met periode schrijft alleen de geselecteerde dagen weg', async () => {
    mem.leave = [];
    mem.swaps = [];
    const res = await api('POST', '/api/planning-matrix/import', {
      token: 'tok-planner',
      body: { xlsxBase64: await buildTweeMaandenXlsx(), periode: { van: '2030-09-01', tot: '2030-09-30' } },
    });
    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect(res.json.importedDays).toBe(1);
    // De oktober-rij uit het bestand is genegeerd: matrix én planning bevatten
    // alleen september.
    expect(mem.planningMatrix.map((r: any) => r.source_date)).toEqual(['2030-09-01']);
    expect(mem.planning.every((r: any) => r.date === '2030-09-01')).toBe(true);
  });

  it('weigert een periode zonder dagen, met het bestandsbereik in de melding', async () => {
    const res = await api('POST', '/api/planning-matrix/preview', {
      token: 'tok-planner',
      body: { xlsxBase64: await buildTweeMaandenXlsx(), periode: { van: '2030-11-01', tot: '2030-11-30' } },
    });
    expect(res.status).toBe(400);
    expect(String(res.json.error)).toContain('Geen dagen binnen de gekozen periode');
    expect(String(res.json.error)).toContain('01/09/2030');
    expect(String(res.json.error)).toContain('01/10/2030');
  });

  it('weigert een periode met begindatum na einddatum', async () => {
    const res = await api('POST', '/api/planning-matrix/import', {
      token: 'tok-planner',
      body: { xlsxBase64: await buildTweeMaandenXlsx(), periode: { van: '2030-10-01', tot: '2030-09-01' } },
    });
    expect(res.status).toBe(400);
    expect(String(res.json.error)).toContain('begindatum ligt na de einddatum');
  });
});

describe('planning-import, ingepakt met gzip (413 van het platform, 29-09)', () => {
  // 29-09: Jarno kon de nieuwe planning niet meer uploaden. Het bestand (.xls,
  // ±3,5 MB en groeiend) ging als base64 in JSON en werd 4/3 groter: boven de
  // 4,5 MB request body die een Vercel-functie aanneemt, dus een 413 van het
  // platform nog vóór de route draaide. De client pakt nu in met gzip
  // (src/lib/bestandInpakken.ts), de server pakt uit met een grens per soort
  // (api/_lib/matrixUpload.ts). Alle werkmappen hier zijn synthetisch.
  const MIB = 1024 * 1024;
  const CHAUFFEURS = Array.from({ length: 24 }, (_, i) => `Testchauffeur ${String(i + 1).padStart(2, '0')}`);
  const CODES = ['2101', '2102', '2103', 'V', ''];
  const serial = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse('1899-12-30T00:00:00Z')) / 86400000);
  const dag = (n: number) => new Date(Date.UTC(2030, 8, 1 + n)).toISOString().slice(0, 10);
  const RAAD = 'Bewaar een kopie met alleen het tabblad “praktijk” en probeer het opnieuw.';

  const zaai = () => {
    mem.users.push(...CHAUFFEURS.map((name, i) => ({ id: String(100 + i), name, email: `tc${i}@vhb.be`, role: 'chauffeur', isActive: true })));
    mem.services = [
      { id: 'g1', serviceNumber: '2101', startTime: '06:15', endTime: '09:05', startTime2: '12:10', endTime2: '14:30', startTime3: '16:00', endTime3: '18:45', loopnr: '4500', loopnr2: '4611', loopnr3: '4702' },
      { id: 'g2', serviceNumber: '2102', startTime: '07:00', endTime: '10:00', startTime2: '15:00', endTime2: '19:00', loopnr: '4510', loopnr2: '4620' },
      { id: 'g3', serviceNumber: '2103', startTime: '05:30', endTime: '13:30', loopnr: '4520' },
    ];
    mem.planningCodes = [{ code: 'V', category: 'leave', description: 'Verlof', countsAsShift: false, isPaidAbsence: true, isDayOff: false }];
    mem.leave = [];
    mem.swaps = [];
    leegNaImport();
  };
  /** Wat een import schrijft, terug naar leeg (voor een tweede import in dezelfde test). */
  const leegNaImport = () => {
    mem.planning = [];
    mem.planningMatrix = [];
    mem.importHistory = [];
    mem.snapshots = {};
  };

  /** Een werkmap zoals die van de planning: "praktijk" (datum, dagtype, een
   *  kolom per chauffeur, "aantal") plus vulbladen die de import niet leest.
   *  Pseudo-willekeurig maar vast, en slechter comprimeerbaar dan de echte
   *  (±3,6× tegen 6× voor de werkmap van 19-08). */
  const werkmap = async (o: { dagen: number; vulbladen: number; rijen: number; soort: 'biff8' | 'xlsx' }) => {
    const XLSX = await import('xlsx');
    let x = 20260929;
    const kans = () => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return x / 2 ** 32; };
    const kies = <T,>(lijst: T[]) => lijst[Math.floor(kans() * lijst.length)];
    const praktijk: unknown[][] = [['datum', 'dagtype', ...CHAUFFEURS, 'aantal']];
    for (let d = 0; d < o.dagen; d++) {
      const codes = CHAUFFEURS.map(() => kies(CODES));
      praktijk.push([serial(dag(d)), 'schooldag', ...codes, codes.filter((c) => /^\d/.test(c)).length]);
    }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(praktijk), 'praktijk');
    for (let s = 1; s <= o.vulbladen; s++) {
      const blad: unknown[][] = [Array.from({ length: 20 }, (_, c) => `kolom ${c + 1}`)];
      for (let r = 0; r < o.rijen; r++) {
        blad.push(Array.from({ length: 20 }, (_, c) => (c % 3 === 0 ? kies(CODES) : Math.round(kans() * 100000) / 100)));
      }
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(blad), `vulblad ${s}`);
    }
    return XLSX.write(wb, { type: 'buffer', bookType: o.soort }) as Buffer;
  };
  const KLEIN = { dagen: 60, vulbladen: 2, rijen: 300 } as const;

  /** De ruwe body naar de route sturen, byte voor byte wat de client bouwde. */
  const stuur = async (pad: string, body: string) => {
    const res = await fetch(`${baseUrl}${pad}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-planner', 'X-Device-Token': 'dev-ok' },
      body,
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  /** Zoals de browser het verstuurt: dezelfde hulp, dezelfde body. */
  const alsClient = async (bestand: Buffer, extra?: Record<string, unknown>) => matrixVerzoek(await pakBestandIn(new Blob([bestand])), extra);
  const gzipVeld = (bestand: Buffer) => JSON.stringify({ xlsxGzipBase64: gzipSync(bestand).toString('base64') });
  /** Een bestand dat met de handtekening van een soort begint en verder leeg is. */
  const metKop = (bytes: number, kop: number[]) => { const b = Buffer.alloc(bytes); Buffer.from(kop).copy(b); return b; };
  const XLS_KOP = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

  it('het voorbeeld is met gzip exact hetzelfde als met de oude base64-vorm, voor een .xls en een .xlsx', async () => {
    zaai();
    for (const soort of ['biff8', 'xlsx'] as const) {
      const bestand = await werkmap({ ...KLEIN, soort });
      const periode = { van: dag(5), tot: dag(40) };
      const oud = await api('POST', '/api/planning-matrix/preview', { token: 'tok-planner', body: { xlsxBase64: bestand.toString('base64'), periode } });
      const nieuw = await stuur('/api/planning-matrix/preview', await alsClient(bestand, { periode }));
      expect(oud.status, soort).toBe(200);
      expect(nieuw.status, soort).toBe(200);
      expect(nieuw.json, soort).toEqual(oud.json);
      expect(nieuw.json, soort).toMatchObject({ importedDays: 36, startDate: dag(5), endDate: dag(40), fileStartDate: dag(0), fileEndDate: dag(59), unknownCodes: [], unmatchedDrivers: [] });
    }
  });

  it('de import met gzip schrijft hetzelfde als met base64: matrix, planning, historiek en herstelpunt', async () => {
    zaai();
    const bestand = await werkmap({ ...KLEIN, soort: 'biff8' });
    const extra = { filename: 'Dienstregeling test.xls', periode: { van: dag(0), tot: dag(29) } };
    const stand = () => JSON.parse(JSON.stringify({ matrix: mem.planningMatrix, planning: mem.planning, historiek: mem.importHistory, snapshots: mem.snapshots }));

    mem.planningMatrix = [{ id: 'm-oud', source_date: dag(0), day_type: 'W', assignments: { 'Testchauffeur 01': '2103' }, raw_row: '' }];
    const oud = await api('POST', '/api/planning-matrix/import', { token: 'tok-planner', body: { xlsxBase64: bestand.toString('base64'), ...extra } });
    expect(oud.status).toBe(200);
    const naOud = stand();

    leegNaImport();
    mem.planningMatrix = [{ id: 'm-oud', source_date: dag(0), day_type: 'W', assignments: { 'Testchauffeur 01': '2103' }, raw_row: '' }];
    const nieuw = await stuur('/api/planning-matrix/import', await alsClient(bestand, extra));
    expect(nieuw.status).toBe(200);
    expect(nieuw.json).toEqual(oud.json);
    expect(stand()).toEqual(naOud);
    expect(naOud.matrix).toHaveLength(30);
    expect(naOud.historiek[0]).toMatchObject({ filename: 'Dienstregeling test.xls', importedDays: 30, periodStart: dag(0), periodEnd: dag(29) });
  });

  it('regressiebewaker: een .xls van meer dan 4 MB gaat als verzoek ruim onder de 4,5 MB en de server haalt er dezelfde rijen uit', async () => {
    zaai();
    // Boven het breekpunt van 29-09 (±3,37 MB): als base64 zou dit verzoek
    // het platform nooit halen.
    const bestand = await werkmap({ dagen: 123, vulbladen: 8, rijen: 1500, soort: 'biff8' });
    expect(bestand.length).toBeGreaterThanOrEqual(4 * MIB);
    expect(bestand.subarray(0, 4).toString('hex')).toBe('d0cf11e0');
    expect(JSON.stringify({ xlsxBase64: bestand.toString('base64') }).length).toBeGreaterThan(PLATFORM_GRENS_BYTES);

    // Het verzoek zoals de client het bouwt (matrixVerzoek gooit boven de
    // eigen grens, dus dat hij iets teruggeeft is al de controle vooraf).
    const ingepakt = await pakBestandIn(new Blob([bestand]));
    expect(ingepakt.gzip).toBe(true);
    const body = matrixVerzoek(ingepakt, { filename: 'Dienstregeling test.xls', periode: { van: dag(0), tot: dag(122) } });
    const bytes = new TextEncoder().encode(body).length;
    expect(bytes).toBeLessThan(PLATFORM_GRENS_BYTES);
    expect(bytes).toBeLessThan(bestand.length / 2);

    // De server leest er exact de rijen uit die het bestand zelf geeft.
    const { parsePlanningMatrixXlsxMetWaarschuwingen } = await import('../../api/_lib/matrixXlsx');
    const { rows } = await parsePlanningMatrixXlsxMetWaarschuwingen(bestand);
    expect(rows).toHaveLength(123);

    const voorbeeld = await stuur('/api/planning-matrix/preview', body);
    expect(voorbeeld.status).toBe(200);
    expect(voorbeeld.json).toMatchObject({
      importedDays: 123,
      detectedDrivers: Object.keys(rows[0].assignments).length,
      startDate: dag(0),
      endDate: dag(122),
      unknownCodes: [],
      unmatchedDrivers: [],
    });

    const imp = await stuur('/api/planning-matrix/import', body);
    expect(imp.status).toBe(200);
    expect(imp.json).toMatchObject({ success: true, importedDays: 123 });
    expect(mem.planningMatrix).toEqual(rows);
    expect(mem.importHistory[0]).toMatchObject({ filename: 'Dienstregeling test.xls', importedDays: 123 });
    // Tijdslimiet 60 s, niet de standaard 5 s: de werkmap van 4,4 MB bouwen en
    // drie keer lezen (hier, in het voorbeeld, in de import) duurt ±2 s op een
    // laptop en 7 tot 12 s op een CI-runner (62 runs, 29-09 tot 02-10). 60 s
    // is vijf keer de traagste daarvan.
  }, 60_000);

  it('een gzip-bom (klein ingepakt, groot uitgepakt) geeft een 413 met leesbare melding, en de server draait door', async () => {
    zaai();
    const bom = metKop(64 * MIB, XLS_KOP);
    const ingepakt = gzipSync(bom);
    expect(ingepakt.length).toBeLessThan(MIB);

    const res = await stuur('/api/planning-matrix/preview', JSON.stringify({ xlsxGzipBase64: ingepakt.toString('base64') }));
    expect(res.status).toBe(413);
    expect(res.json.error).toBe(`Het Excel-bestand is 64 MB, de grens voor een .xls is 15 MB. ${RAAD}`);
    expect((await stuur('/api/planning-matrix/import', JSON.stringify({ xlsxGzipBase64: ingepakt.toString('base64') }))).status).toBe(413);

    // Een staart die liegt (ISIZE 1000): de rem op het uitpakken houdt hem tegen.
    const liegt = Buffer.from(ingepakt);
    liegt.writeUInt32LE(1000, liegt.length - 4);
    const res2 = await stuur('/api/planning-matrix/preview', JSON.stringify({ xlsxGzipBase64: liegt.toString('base64') }));
    expect(res2.status).toBe(413);
    expect(res2.json.error).toBe(`Het Excel-bestand is meer dan 15 MB, de grens voor een .xls is 15 MB. ${RAAD}`);

    // Geen crash: het volgende verzoek werkt gewoon.
    const daarna = await stuur('/api/planning-matrix/preview', await alsClient(await werkmap({ ...KLEIN, soort: 'biff8' })));
    expect(daarna.status).toBe(200);
    expect(daarna.json.importedDays).toBe(60);
  });

  it('een .xls boven 15 MB en een .xlsx boven 5 MB geven elk een 413 met hun eigen grens', async () => {
    const xls = await stuur('/api/planning-matrix/preview', gzipVeld(metKop(15 * MIB + 1, XLS_KOP)));
    expect(xls.status).toBe(413);
    expect(xls.json.error).toBe(`Het Excel-bestand is 15,1 MB, de grens voor een .xls is 15 MB. ${RAAD}`);

    const xlsx = await stuur('/api/planning-matrix/preview', gzipVeld(metKop(5 * MIB + 1, [0x50, 0x4b, 0x03, 0x04])));
    expect(xlsx.status).toBe(413);
    expect(xlsx.json.error).toBe(`Het Excel-bestand is 5,1 MB, de grens voor een .xlsx is 5 MB. ${RAAD}`);
  });

  it('een onbekend formaat gaat zoals vroeger naar de parser (400 van de parser), een beschadigde gzip geeft een nette 400', async () => {
    // Geen .xls en geen .xlsx: zoals vóór 29-09 beslist de parser (hier: geen
    // tabblad "praktijk"), in beide vormen met dezelfde melding.
    const tekst = Buffer.from('datum;dagtype;Testchauffeur 01;aantal\n01/09/2030;W;2101;1\n');
    for (const body of [gzipVeld(tekst), JSON.stringify({ xlsxBase64: tekst.toString('base64') })]) {
      const res = await stuur('/api/planning-matrix/preview', body);
      expect(res.status).toBe(400);
      expect(res.json.error).toMatch(/^Tabblad "praktijk" niet gevonden/);
    }
    // Groter dan de grens van vóór 29-09 (5 MB): 413 met die grens.
    const grootTekst = Buffer.alloc(5 * 1024 * 1024 + 1024, 0x41);
    const teGrootTekst = await stuur('/api/planning-matrix/preview', gzipVeld(grootTekst));
    expect(teGrootTekst.status).toBe(413);
    expect(teGrootTekst.json.error).toBe(`Het Excel-bestand is 5,1 MB, de grens is 5 MB. ${RAAD}`);
    const BESCHADIGD = 'Het ingepakte Excel-bestand is beschadigd. Kies het bestand opnieuw.';
    const geenGzip = await stuur('/api/planning-matrix/preview', JSON.stringify({ xlsxGzipBase64: tekst.toString('base64') }));
    expect(geenGzip.status).toBe(400);
    expect(geenGzip.json.error).toBe(BESCHADIGD);
    const afgebroken = gzipSync(await werkmap({ ...KLEIN, soort: 'biff8' })).subarray(0, 5000);
    const halve = await stuur('/api/planning-matrix/import', JSON.stringify({ xlsxGzipBase64: afgebroken.toString('base64') }));
    expect(halve.status).toBe(400);
    expect(halve.json.error).toBe(BESCHADIGD);
  });
});

describe('Excel-terugexport van de maandplanning', () => {
  beforeEach(() => {
    mem.planningMatrix = [
      { id: 'm-1', source_date: '2026-07-15', day_type: 'week', assignments: { 'Chauffeur A': '12', 'Chauffeur B': '11' }, raw_row: '' },
    ];
  });

  it('weigert een chauffeur (403)', async () => {
    const res = await api('GET', '/api/month-planning?month=2026-07&format=xlsx', { token: 'tok-a' });
    expect(res.status).toBe(403);
  });

  it('levert een geldig xlsx-bestand met de actuele cel-waarheid', async () => {
    // Wissel doorgevoerd ná de Excel-import: de export moet de áctuele stand
    // bevatten (dienst 12 bij chauffeur B), niet de originele upload.
    mem.swaps = [{
      id: 's-x', shiftId: 'sh-a', requesterId: '3', targetDriverId: '4', status: 'approved',
      reason: '', createdAt: '2026-07-01T08:00:00Z', decidedAt: '2026-07-02T08:00:00Z',
      shiftDate: '2026-07-15', shiftLine: '12', swapType: 'overname',
    }];
    const raw = await fetch(`${baseUrl}/api/month-planning?month=2026-07&format=xlsx`, {
      headers: { Authorization: 'Bearer tok-planner', 'X-Device-Token': 'dev-ok' },
    });
    expect(raw.status).toBe(200);
    expect(raw.headers.get('content-type')).toContain('spreadsheetml');
    expect(raw.headers.get('content-disposition')).toContain('planning-2026-07.xlsx');
    const XLSX = await import('xlsx');
    const wb = XLSX.read(Buffer.from(await raw.arrayBuffer()), { type: 'buffer' });
    const ws = wb.Sheets['praktijk'];
    expect(ws).toBeTruthy();
    const rows = XLSX.utils.sheet_to_json<any>(ws, { header: 1, raw: true });
    const header = (rows[0] as any[]).map((h: any) => String(h).toLowerCase());
    expect(header).toContain('chauffeur a');
    expect(header).toContain('chauffeur b');
    // Kolom A is een Excel-serial (zelfde formaat als de praktijk-tab-upload).
    const serial = Math.round((Date.parse('2026-07-15T00:00:00Z') - Date.parse('1899-12-30T00:00:00Z')) / 86400000);
    const dag = rows.find((r: any[]) => Number(r[0]) === serial) as any[];
    expect(dag).toBeTruthy();
    const colB = header.indexOf('chauffeur b');
    const colA = header.indexOf('chauffeur a');
    expect(String(dag[colB])).toBe('12');
    // Chauffeur A gaf de dienst weg (overname) → geen dienstcode meer.
    expect(String(dag[colA] ?? '')).not.toBe('12');
  });
});

describe('matrix-import: de melding noemt de dagen en gaat alleen naar wie iets ziet veranderen (09-10)', () => {
  const bouwXlsx = async (aoa: unknown[][]) => {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'praktijk');
    return (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
  };
  const serial = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse('1899-12-30T00:00:00Z')) / 86400000);
  const importeer = async (aoa: unknown[][]) => {
    mem.pushesSent = [];
    const res = await api('POST', '/api/planning-matrix/import', { token: 'tok-planner', body: { periode: HEEL_BESTAND, xlsxBase64: await bouwXlsx(aoa) } });
    expect(res.status).toBe(200);
    return mem.pushesSent.filter((p) => p.payload.title === 'Planning bijgewerkt');
  };
  const KOP = ['datum', 'dagtype', 'Chauffeur A', 'Chauffeur B', 'aantal'];

  beforeEach(() => {
    mem.leave = [];
    mem.swaps = [];
    mem.planning = [];
    mem.planningMatrix = [];
  });

  it('een verse periode: wie er diensten in krijgt hoort dat zijn planning klaarstaat', async () => {
    const pushes = await importeer([KOP, [serial('2030-08-03'), 'W', '12', '14', 2], [serial('2030-08-04'), 'W', '12', '14', 2]]);
    expect(pushes).toHaveLength(1);
    expect(pushes[0].userIds.sort()).toEqual(['3', '4']);
    expect(pushes[0].payload.body).toBe('Je planning van 03/08/2030 t/m 04/08/2030 staat klaar. Bekijk je rooster.');
    expect(pushes[0].payload.url).toBe('/?view=rooster');
  });

  it('dezelfde Excel nog eens: niemand een melding; één gewijzigde dag: alleen die chauffeur, met de dag', async () => {
    const basis = [KOP, [serial('2030-08-03'), 'W', '12', '14', 2], [serial('2030-08-04'), 'W', '12', '14', 2]];
    await importeer(basis);
    expect(await importeer(basis)).toEqual([]);
    // Chauffeur B rijdt op 04/08 voortaan dienst 15; A verandert niet.
    const pushes = await importeer([KOP, [serial('2030-08-03'), 'W', '12', '14', 2], [serial('2030-08-04'), 'W', '12', '15', 2]]);
    expect(pushes).toHaveLength(1);
    expect(pushes[0].userIds).toEqual(['4']);
    expect(pushes[0].payload.body).toBe('Je rooster is gewijzigd op zo 04/08: dienst 15, 11:00–19:00.');
  });
});

describe('roostermelding: wie welke melding krijgt, per weg (ronde 6, punt 11 stap 2)', () => {
  // Vastgelegd VÓÓR de tekst van de melding de nieuwe stand ging noemen: wie
  // een melding krijgt, met welke titel, soort en url, en in hoeveel
  // verzendingen. Bewust zonder de tekst zelf; die mag wijzigen, de rest niet.
  // De gevallen zijn zo gekozen dat het aantal verzendingen niet van de tekst
  // afhangt: één chauffeur, of chauffeurs die hoe dan ook dezelfde tekst lezen
  // (een verse maand, meer dan drie dagen, een wachtrij zonder dagen).
  // Daaronder, per weg, "wat de tekst zegt": de stand op het moment van
  // verzenden, uit de rijen die de weg op dat moment in handen heeft.
  const WACHTRIJ = 'rooster_melding_wachtrij';
  const CRON = { headers: { Authorization: 'Bearer test-cron-secret' } };
  const verzonden = () => mem.pushesSent.map((p: any) => ({ naar: [...p.userIds].sort(), titel: p.payload.title, soort: p.payload.soort, url: p.payload.url }));
  const naar = (ids: string[], titel = 'Rooster bijgewerkt') => ({ naar: ids, titel, soort: 'planning', url: '/?view=rooster' });
  const meldingRijen = () => mem.meldingen.map((m: any) => `${m.userId}|${m.titel}|${m.soort}|${m.doel}`).sort();
  /** Elke tekst is een gewone zin: geen rauwe ISO-datum en geen em dash. */
  const tekstenZijnZinnen = () => {
    for (const p of mem.pushesSent as any[]) {
      expect(typeof p.payload.body).toBe('string');
      expect(p.payload.body.length).toBeGreaterThan(10);
      expect(p.payload.body).not.toMatch(/\d{4}-\d{2}-\d{2}/);
      expect(p.payload.body).not.toContain('—');
    }
  };
  const metDienst = (nummer: string, patch: Record<string, unknown>, bron: any[] = mem.services) =>
    bron.map((s: any) => (s.serviceNumber === nummer ? { ...s, ...patch } : s));
  const maakWachtrijRijp = () => {
    const w: any = mem.appSettings[WACHTRIJ];
    mem.appSettings[WACHTRIJ] = { ...w, laatsteWijziging: new Date(Date.now() - 11 * 60 * 1000).toISOString() };
  };

  describe('de knop en de wachtrij met de cron', () => {
    // Vier dagen waarop A dienst 12 rijdt en B dienst 14: wijzigen beide
    // diensten, dan zien beide chauffeurs dezelfde vier dagen veranderen.
    const VIER_DAGEN = ['2026-07-01', '2026-07-02', '2026-07-03', '2026-07-06'];
    const vierDagenMatrix = () => VIER_DAGEN.map((dag, i) => ({ id: `m-v${i}`, source_date: dag, day_type: 'week', assignments: { 'Chauffeur A': '12', 'Chauffeur B': '14' }, raw_row: '' }));
    const opbouwen = async () => {
      const opbouw = await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
      expect(opbouw.status).toBe(200);
      mem.activity = [];
      mem.pushesSent = [];
      mem.meldingen = [];
      mem.appSettings = {};
    };

    // Uitgangspunt: een planning die klopt met matrix en dienstoverzicht.
    // 01/07: A rijdt 12, B rijdt 14. 08/07: A rijdt 12, B heeft bv.
    beforeEach(async () => {
      mem.planningCodes = [
        { code: 'bv', category: 'absence', description: 'Betaald verlof', countsAsShift: false, isPaidAbsence: true, isDayOff: false },
        { code: 'vrij', category: 'absence', description: 'Geen dienst', countsAsShift: false, isPaidAbsence: false, isDayOff: true },
      ];
      mem.swaps = [];
      await opbouwen();
    });

    it('de knop, één chauffeur ziet iets veranderen: één verzending naar hem alleen', async () => {
      mem.services = metDienst('12', { startTime: '08:45' });
      const res = await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
      expect(res.status).toBe(200);
      expect(res.json.notifiedDrivers).toBe(1);
      expect(verzonden()).toEqual([naar(['3'])]);
      expect(meldingRijen()).toEqual(['3|Rooster bijgewerkt|planning|rooster']);
      tekstenZijnZinnen();
    });

    it('de knop, twee chauffeurs met dezelfde vier dagen: samen in één verzending', async () => {
      mem.planningMatrix = vierDagenMatrix();
      await opbouwen();
      mem.services = metDienst('14', { endTime: '18:30' }, metDienst('12', { startTime: '08:45' }));
      const res = await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
      expect(res.status).toBe(200);
      expect(res.json.notifiedDrivers).toBe(2);
      expect(verzonden()).toEqual([naar(['3', '4'])]);
      expect(meldingRijen()).toEqual(['3|Rooster bijgewerkt|planning|rooster', '4|Rooster bijgewerkt|planning|rooster']);
      tekstenZijnZinnen();
    });

    it('de knop zonder verschil: niemand een melding', async () => {
      const res = await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
      expect(res.status).toBe(200);
      expect(res.json.notifiedDrivers).toBe(0);
      expect(verzonden()).toEqual([]);
    });

    it('de knop neemt wie in de wachtrij stond mee: één verzending, daarna is de wachtrij leeg', async () => {
      await api('POST', '/api/services', { token: 'tok-planner', body: metDienst('12', { startTime: '08:30' }) });
      expect(verzonden()).toEqual([]);
      const res = await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
      expect(res.json.notifiedDrivers).toBe(1);
      expect(verzonden()).toEqual([naar(['3'])]);
      expect(mem.appSettings[WACHTRIJ]).toEqual({ laatsteWijziging: null, basis: {} });
      expect((await api('GET', '/api/cron/rooster-meldingen', CRON)).json).toMatchObject({ status: 'leeg' });
      expect(verzonden()).toHaveLength(1);
      tekstenZijnZinnen();
    });

    it('de cron, één chauffeur: niets vóór de rust, daarna één verzending naar hem alleen', async () => {
      const save = await api('POST', '/api/services', { token: 'tok-planner', body: metDienst('12', { startTime: '08:30' }) });
      expect(save.json.planning).toMatchObject({ status: 'bijgewerkt', gewijzigdeChauffeurs: 1, meldingUitgesteld: true });
      expect((await api('GET', '/api/cron/rooster-meldingen', CRON)).json).toMatchObject({ status: 'wacht', ontvangers: 0 });
      expect(verzonden()).toEqual([]);
      maakWachtrijRijp();
      expect((await api('GET', '/api/cron/rooster-meldingen', CRON)).json).toMatchObject({ status: 'verstuurd', ontvangers: 1 });
      expect(verzonden()).toEqual([naar(['3'])]);
      expect(meldingRijen()).toEqual(['3|Rooster bijgewerkt|planning|rooster']);
      expect(mem.appSettings[WACHTRIJ]).toEqual({ laatsteWijziging: null, basis: {} });
      expect((await api('GET', '/api/cron/rooster-meldingen', CRON)).json).toMatchObject({ status: 'leeg' });
      expect(verzonden()).toHaveLength(1);
      tekstenZijnZinnen();
    });

    it('de cron, twee chauffeurs met dezelfde vier dagen: samen in één verzending', async () => {
      mem.planningMatrix = vierDagenMatrix();
      await opbouwen();
      const save = await api('POST', '/api/services', { token: 'tok-planner', body: metDienst('14', { endTime: '18:30' }, metDienst('12', { startTime: '08:30' })) });
      expect(save.json.planning).toMatchObject({ status: 'bijgewerkt', gewijzigdeChauffeurs: 2, meldingUitgesteld: true });
      // De wachtrij bewaart alleen afdrukken per dag, geen rijen.
      const basis = (mem.appSettings[WACHTRIJ] as any).basis;
      expect(Object.keys(basis).sort()).toEqual(['3', '4']);
      for (const id of ['3', '4']) {
        expect(Object.keys(basis[id]).sort()).toEqual(VIER_DAGEN);
        for (const afdruk of Object.values(basis[id])) expect(afdruk).toMatch(/^[0-9a-f]{16}$/);
      }
      maakWachtrijRijp();
      expect((await api('GET', '/api/cron/rooster-meldingen', CRON)).json).toMatchObject({ status: 'verstuurd', ontvangers: 2 });
      expect(verzonden()).toEqual([naar(['3', '4'])]);
      tekstenZijnZinnen();
    });

    it('de cron, een wachtrij van vóór 09-10 (één afdruk per chauffeur): één verzending naar beiden', async () => {
      mem.appSettings[WACHTRIJ] = { laatsteWijziging: new Date(Date.now() - 11 * 60 * 1000).toISOString(), basis: { '3': 'afdruk-van-vroeger', '4': 'ook-oud' } };
      expect((await api('GET', '/api/cron/rooster-meldingen', CRON)).json).toMatchObject({ status: 'verstuurd', ontvangers: 2 });
      expect(verzonden()).toEqual([naar(['3', '4'])]);
      tekstenZijnZinnen();
    });

    it('een rijpe wachtrij die de cron nog niet verstuurde gaat de deur uit bij de volgende automatische heropbouw', async () => {
      await api('POST', '/api/services', { token: 'tok-planner', body: metDienst('12', { startTime: '08:30' }) });
      maakWachtrijRijp();
      // Een nieuwe reeks: nu wijzigt dienst 14 van chauffeur B.
      const save = await api('POST', '/api/services', { token: 'tok-planner', body: metDienst('14', { endTime: '18:30' }) });
      expect(save.json.planning).toMatchObject({ status: 'bijgewerkt', gewijzigdeChauffeurs: 1, meldingUitgesteld: true });
      // Chauffeur A hoort over de vorige reeks; B wacht in de nieuwe wachtrij.
      expect(verzonden()).toEqual([naar(['3'])]);
      expect(Object.keys((mem.appSettings[WACHTRIJ] as any).basis)).toEqual(['4']);
      tekstenZijnZinnen();
    });

    it('is de wachtrij niet te bewaren, dan gaat de melding meteen uit, één verzending', async () => {
      // app_settings weigert de wachtrij te schrijven; lezen blijft werken.
      mem.appSettings = new Proxy({} as Record<string, unknown>, {
        set: (doel, sleutel, waarde) => {
          if (sleutel === WACHTRIJ) throw new Error('app_settings: connection failure');
          doel[String(sleutel)] = waarde;
          return true;
        },
      });
      const stil = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const save = await api('POST', '/api/services', { token: 'tok-planner', body: metDienst('12', { startTime: '08:30' }) });
        expect(save.status).toBe(200);
        expect(save.json.planning).toMatchObject({ status: 'bijgewerkt', gewijzigdeChauffeurs: 1, meldingUitgesteld: false });
      } finally {
        stil.mockRestore();
      }
      expect(verzonden()).toEqual([naar(['3'])]);
      tekstenZijnZinnen();
    });

    describe('veertig chauffeurs, één gewijzigde dag, elk een andere dienst (na de tegenlezing)', () => {
      // Het geval waarin het aantal verzendingen WEL wijzigde: tot ronde 6
      // lazen veertig chauffeurs met dezelfde gewijzigde dag dezelfde zin en
      // gingen ze samen in één verzending. Nu noemt de zin de eigen dienst, dus
      // zijn het veertig verzendingen. Ze vertrekken samen (hoogstens
      // ROOSTER_GELIJKTIJDIG tegelijk), niet na elkaar: zie ook
      // src/roosterMelding.test.ts voor de grens zelf.
      const N = 40;
      const twee = (n: number) => String(n).padStart(2, '0');
      const VEEL = Array.from({ length: N }, (_, i) => ({ id: String(101 + i), naam: `Chauffeur ${101 + i}`, dienst: String(2101 + i), start: `06:${twee(i)}`, einde: `14:${twee(i)}` }));
      const veelIds = VEEL.map((c) => c.id);
      const elkEen = veelIds.map((id) => `${id}|Rooster bijgewerkt|planning|rooster`);
      /** 01/07: chauffeur i rijdt de dienst van chauffeur i + verschuiving. */
      const matrix = (verschuiving: number) => [{
        id: 'm-veel', source_date: '2026-07-01', day_type: 'week', raw_row: '',
        assignments: Object.fromEntries(VEEL.map((c, i) => [c.naam, VEEL[(i + verschuiving) % N]!.dienst])),
      }];
      /** Elke dienst van de veertig begint een uur later: elke chauffeur één gewijzigde dag. */
      const alleDienstenLater = () => mem.services.map((s: any) => (String(s.serviceNumber).startsWith('21') ? { ...s, startTime: String(s.startTime).replace(/^06/, '07') } : s));
      const bodyVan = () => Object.fromEntries((mem.pushesSent as any[]).map((p) => [p.userIds.join('+'), p.payload.body]));
      const wachtrijIds = () => Object.keys((mem.appSettings[WACHTRIJ] as any)?.basis ?? {}).sort();

      beforeEach(async () => {
        mem.users = [...mem.users, ...VEEL.map((c) => ({ id: c.id, name: c.naam, email: `c${c.id}@vhb.be`, role: 'chauffeur', isActive: true }))];
        mem.services = [...mem.services, ...VEEL.map((c) => ({ id: `d-${c.dienst}`, serviceNumber: c.dienst, startTime: c.start, endTime: c.einde }))];
        mem.planningMatrix = matrix(0);
        await opbouwen();
      });

      it('de knop: iedereen precies één melding met zijn eigen dienst, het aantal klopt', async () => {
        mem.planningMatrix = matrix(1);
        const res = await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
        expect(res.status).toBe(200);
        expect(res.json.notifiedDrivers).toBe(N);
        // Veertig verzendingen, elk naar één chauffeur (vóór ronde 6: één naar alle veertig).
        expect(verzonden()).toHaveLength(N);
        expect(verzonden().map((v) => v.naar)).toEqual(veelIds.map((id) => [id]));
        expect(verzonden().every((v) => v.titel === 'Rooster bijgewerkt' && v.soort === 'planning' && v.url === '/?view=rooster')).toBe(true);
        expect(meldingRijen()).toEqual(elkEen);
        const body = bodyVan();
        for (const [i, c] of VEEL.entries()) {
          const nu = VEEL[(i + 1) % N]!;
          expect(body[c.id]).toBe(`Je rooster is gewijzigd op wo 01/07: dienst ${nu.dienst}, ${nu.start}–${nu.einde}.`);
        }
        tekstenZijnZinnen();
      });

      it('de knop neemt een wachtrij van veertig mee: iedereen één melding, daarna is de wachtrij leeg', async () => {
        const save = await api('POST', '/api/services', { token: 'tok-planner', body: alleDienstenLater() });
        expect(save.json.planning).toMatchObject({ status: 'bijgewerkt', gewijzigdeChauffeurs: N, meldingUitgesteld: true });
        expect(wachtrijIds()).toEqual(veelIds);
        expect(verzonden()).toEqual([]);
        const res = await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
        expect(res.json.notifiedDrivers).toBe(N);
        expect(verzonden().map((v) => v.naar)).toEqual(veelIds.map((id) => [id]));
        expect(meldingRijen()).toEqual(elkEen);
        expect(mem.appSettings[WACHTRIJ]).toEqual({ laatsteWijziging: null, basis: {} });
        expect((await api('GET', '/api/cron/rooster-meldingen', CRON)).json).toMatchObject({ status: 'leeg' });
        expect(verzonden()).toHaveLength(N);
      });

      it('de cron: iedereen precies één melding met zijn eigen dienst, het aantal klopt, daarna is de wachtrij leeg', async () => {
        await api('POST', '/api/services', { token: 'tok-planner', body: alleDienstenLater() });
        maakWachtrijRijp();
        expect((await api('GET', '/api/cron/rooster-meldingen', CRON)).json).toMatchObject({ status: 'verstuurd', ontvangers: N });
        // Vóór ronde 6: één verzending naar alle veertig (dezelfde dag, dezelfde zin).
        expect(verzonden().map((v) => v.naar)).toEqual(veelIds.map((id) => [id]));
        expect(meldingRijen()).toEqual(elkEen);
        const body = bodyVan();
        for (const c of VEEL) expect(body[c.id]).toBe(`Je rooster is gewijzigd op wo 01/07: dienst ${c.dienst}, ${c.start.replace(/^06/, '07')}–${c.einde}.`);
        expect(mem.appSettings[WACHTRIJ]).toEqual({ laatsteWijziging: null, basis: {} });
        expect((await api('GET', '/api/cron/rooster-meldingen', CRON)).json).toMatchObject({ status: 'leeg' });
        expect(verzonden()).toHaveLength(N);
        tekstenZijnZinnen();
      });

      for (const weg of ['de knop', 'de cron'] as const) {
        it(`${weg}: een verzending die blijft hangen houdt de andere negenendertig niet tegen`, async () => {
          const push = await import('../../api/_lib/push.js');
          const gewoon = push.sendPushToUsers;
          let laatLos = () => {};
          const hangt = new Promise<void>((los) => { laatLos = los; });
          // De eerste chauffeur van de lijst: na elkaar verstuurd zou niemand na hem iets krijgen.
          const spion = vi.spyOn(push, 'sendPushToUsers').mockImplementation(async (userIds: string[], payload: any) => {
            if (userIds.includes(veelIds[0]!)) await hangt;
            return gewoon(userIds, payload);
          });
          try {
            if (weg === 'de knop') mem.planningMatrix = matrix(1);
            else {
              await api('POST', '/api/services', { token: 'tok-planner', body: alleDienstenLater() });
              maakWachtrijRijp();
            }
            let klaar = false;
            const bezig = (weg === 'de knop'
              ? api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' })
              : api('GET', '/api/cron/rooster-meldingen', CRON)).then((res) => { klaar = true; return res; });
            // De andere negenendertig hebben hun melding terwijl de eerste nog hangt.
            await vi.waitFor(() => expect(mem.meldingen).toHaveLength(N - 1));
            expect(mem.meldingen.map((m: any) => m.userId).sort()).toEqual(veelIds.slice(1));
            expect(klaar).toBe(false);
            laatLos();
            const res = await bezig;
            expect(res.status).toBe(200);
            expect(weg === 'de knop' ? res.json.notifiedDrivers : res.json.ontvangers).toBe(N);
            expect(meldingRijen()).toEqual(elkEen);
          } finally {
            laatLos();
            spion.mockRestore();
          }
        });
      }

      it('de cron, een verzending mislukt: de cron meldt een fout, de wachtrij blijft staan en de volgende beurt probeert het opnieuw', async () => {
        await api('POST', '/api/services', { token: 'tok-planner', body: alleDienstenLater() });
        maakWachtrijRijp();
        const wachtrijVoor = JSON.parse(JSON.stringify(mem.appSettings[WACHTRIJ]));
        const push = await import('../../api/_lib/push.js');
        const gewoon = push.sendPushToUsers;
        const spion = vi.spyOn(push, 'sendPushToUsers').mockImplementation(async (userIds: string[], payload: any) => {
          if (userIds.includes(veelIds[2]!)) throw new Error('pushdienst onbereikbaar');
          return gewoon(userIds, payload);
        });
        const stil = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
          expect((await api('GET', '/api/cron/rooster-meldingen', CRON)).status).toBe(500);
        } finally {
          spion.mockRestore();
          stil.mockRestore();
        }
        // Na de fout start er geen nieuwe verzending meer; wat al onderweg was
        // is aangekomen. De wachtrij is niet aangeraakt.
        const eersteBeurt = mem.meldingen.map((m: any) => m.userId);
        expect(eersteBeurt).not.toContain(veelIds[2]);
        expect(eersteBeurt.length).toBeGreaterThan(0);
        expect(eersteBeurt.length).toBeLessThan(N);
        expect(mem.appSettings[WACHTRIJ]).toEqual(wachtrijVoor);
        // De volgende beurt begint opnieuw van voren, zoals vroeger: iedereen
        // krijgt zijn melding, wie ze al had krijgt ze een tweede keer.
        expect((await api('GET', '/api/cron/rooster-meldingen', CRON)).json).toMatchObject({ status: 'verstuurd', ontvangers: N });
        const perChauffeur = new Map<string, number>();
        for (const m of mem.meldingen as any[]) perChauffeur.set(m.userId, (perChauffeur.get(m.userId) ?? 0) + 1);
        expect([...perChauffeur.keys()].sort()).toEqual(veelIds);
        for (const id of veelIds) expect(perChauffeur.get(id)).toBe(eersteBeurt.includes(id) ? 2 : 1);
        expect(mem.appSettings[WACHTRIJ]).toEqual({ laatsteWijziging: null, basis: {} });
      });
    });

    describe('wat de tekst zegt', () => {
      const teksten = () => mem.pushesSent.map((p: any) => [[...p.userIds].sort(), p.payload.body]);
      const matrixDag = (id: string, cellen: Record<string, string>) => { mem.planningMatrix = mem.planningMatrix.map((r: any) => (r.id === id ? { ...r, assignments: cellen } : r)); };
      /** Alleen 01/07 in de matrix: chauffeur A rijdt dienst 12 op één dag. */
      const eenDag = async () => {
        mem.planningMatrix = mem.planningMatrix.filter((r: any) => r.id === 'm-2');
        await opbouwen();
      };

      it('de knop, één dag met een andere dienst: de dag, de dienst en de uren die nu in de planning staan', async () => {
        matrixDag('m-1', { 'Chauffeur A': '13', 'Chauffeur B': 'bv' });
        const voor = mem.planningMaandFilters.length;
        const res = await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
        expect(res.status).toBe(200);
        expect(teksten()).toEqual([[['3'], 'Je rooster is gewijzigd op wo 08/07: dienst 13, 09:00–17:00.']]);
        expect(mem.planning.filter((p: any) => p.driverId === '3' && p.date === '2026-07-08')).toMatchObject([{ line: '13', startTime: '09:00', endTime: '17:00' }]);
        // Eén lezing van de planning (de stand van vóór), geen extra voor de tekst.
        expect(mem.planningMaandFilters.length - voor).toBe(1);
      });

      it('de knop, een gesplitste dienst: alle delen', async () => {
        await eenDag();
        mem.services = metDienst('12', { startTime: '06:45', endTime: '10:00', startTime2: '15:45', endTime2: '19:35' });
        await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
        expect(teksten()).toEqual([[['3'], 'Je rooster is gewijzigd op wo 01/07: dienst 12, 06:45–10:00 en 15:45–19:35.']]);
      });

      it('de knop, een dag die leeg wordt: geen dienst meer in de planning, nooit "vrij"', async () => {
        matrixDag('m-1', { 'Chauffeur A': 'vrij', 'Chauffeur B': 'bv' });
        await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
        expect(teksten()).toEqual([[['3'], 'Je rooster is gewijzigd op wo 08/07: je hebt die dag geen dienst meer in de planning. Bekijk je rooster.']]);
        expect(mem.planning.filter((p: any) => p.driverId === '3' && p.date === '2026-07-08')).toEqual([]);
      });

      it('de knop, twee chauffeurs op dezelfde dag: elk zijn eigen stand, dus elk een eigen verzending', async () => {
        // Tot ronde 6 lazen beiden dezelfde zin (alleen de dag) en gingen ze
        // samen in één verzending. De regel is dezelfde, zelfde tekst = samen;
        // alleen is de tekst nu per chauffeur anders.
        matrixDag('m-2', { 'Chauffeur A': '13', 'Chauffeur B': '15' });
        const res = await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
        expect(res.json.notifiedDrivers).toBe(2);
        expect(verzonden()).toEqual([naar(['3']), naar(['4'])]);
        expect(teksten()).toEqual([
          [['3'], 'Je rooster is gewijzigd op wo 01/07: dienst 13, 09:00–17:00.'],
          [['4'], 'Je rooster is gewijzigd op wo 01/07: dienst 15, 11:00–19:00.'],
        ]);
        expect(meldingRijen()).toEqual(['3|Rooster bijgewerkt|planning|rooster', '4|Rooster bijgewerkt|planning|rooster']);
      });

      it('de knop, meer dan drie dagen: het aantal met de eerste en de laatste dag', async () => {
        mem.planningMatrix = vierDagenMatrix();
        await opbouwen();
        mem.services = metDienst('14', { endTime: '18:30' }, metDienst('12', { startTime: '08:45' }));
        await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
        expect(teksten()).toEqual([[['3', '4'], 'Je rooster is gewijzigd op 4 dagen tussen wo 01/07 en ma 06/07. Bekijk je diensten.']]);
      });

      it('de knop neemt de wachtrij mee: de tekst noemt wat de knop net schreef', async () => {
        await eenDag();
        await api('POST', '/api/services', { token: 'tok-planner', body: metDienst('12', { startTime: '08:30' }) });
        // Nog een wijziging, nu rechtstreeks in het dienstoverzicht en zonder
        // automatische heropbouw: de knop bouwt ze in.
        mem.services = metDienst('12', { startTime: '08:50' });
        await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
        expect(teksten()).toEqual([[['3'], 'Je rooster is gewijzigd op wo 01/07: dienst 12, 08:50–16:00.']]);
      });

      it('de cron noemt de eindtoestand, niet een tussenstand, en leest de planning één keer', async () => {
        await eenDag();
        for (const startTime of ['08:10', '08:20', '08:30']) {
          await api('POST', '/api/services', { token: 'tok-planner', body: metDienst('12', { startTime }) });
        }
        maakWachtrijRijp();
        const voor = mem.planningMaandFilters.length;
        expect((await api('GET', '/api/cron/rooster-meldingen', CRON)).json).toMatchObject({ status: 'verstuurd', ontvangers: 1 });
        expect(teksten()).toEqual([[['3'], 'Je rooster is gewijzigd op wo 01/07: dienst 12, 08:30–16:00.']]);
        expect(mem.planningMaandFilters.length - voor).toBe(1);
      });

      it('de cron noemt de planning van het moment van verzenden, ook als die sinds de wachtrij nog wijzigde', async () => {
        await api('POST', '/api/services', { token: 'tok-planner', body: metDienst('12', { startTime: '08:30' }) });
        // Tijdens de rust gaat dienst 12 van 01/07 naar chauffeur B (een
        // doorgevoerde ruil verplaatst de rij). B staat niet in de wachtrij en
        // krijgt van deze weg niets, zoals altijd; A leest de stand van nu.
        mem.planning = mem.planning.map((p: any) => (p.date === '2026-07-01' && String(p.line) === '12' ? { ...p, driverId: '4' } : p));
        maakWachtrijRijp();
        expect((await api('GET', '/api/cron/rooster-meldingen', CRON)).json).toMatchObject({ status: 'verstuurd', ontvangers: 1 });
        expect(teksten()).toEqual([[['3'], 'Je rooster is gewijzigd: wo 01/07 geen dienst meer, wo 08/07 dienst 12. Bekijk je rooster.']]);
      });

      it('een wachtrij van vóór 09-10 houdt de algemene tekst', async () => {
        mem.appSettings[WACHTRIJ] = { laatsteWijziging: new Date(Date.now() - 11 * 60 * 1000).toISOString(), basis: { '3': 'afdruk-van-vroeger' } };
        await api('GET', '/api/cron/rooster-meldingen', CRON);
        expect(teksten()).toEqual([[['3'], 'Je rooster is gewijzigd, bekijk je diensten.']]);
      });

      it('een rijpe wachtrij bij de volgende heropbouw noemt alleen de dagen: de stand van toen is niet meer waar', async () => {
        await eenDag();
        await api('POST', '/api/services', { token: 'tok-planner', body: metDienst('12', { startTime: '08:30' }) });
        maakWachtrijRijp();
        // De volgende reeks wijzigt dezelfde dienst opnieuw. De melding over de
        // vorige reeks vertrekt nu, maar 08:30 staat al niet meer in de planning.
        await api('POST', '/api/services', { token: 'tok-planner', body: metDienst('12', { startTime: '08:50' }) });
        expect(teksten()).toEqual([[['3'], 'Je rooster is gewijzigd op wo 01/07. Bekijk je diensten.']]);
        // De nieuwe reeks meldt de stand zodra het weer stil is.
        mem.pushesSent = [];
        maakWachtrijRijp();
        await api('GET', '/api/cron/rooster-meldingen', CRON);
        expect(teksten()).toEqual([[['3'], 'Je rooster is gewijzigd op wo 01/07: dienst 12, 08:50–16:00.']]);
      });

      it('is de wachtrij niet te bewaren, dan noemt de melding die meteen vertrekt de net geschreven planning', async () => {
        await eenDag();
        mem.appSettings = new Proxy({} as Record<string, unknown>, {
          set: (doel, sleutel, waarde) => {
            if (sleutel === WACHTRIJ) throw new Error('app_settings: connection failure');
            doel[String(sleutel)] = waarde;
            return true;
          },
        });
        const stil = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
          await api('POST', '/api/services', { token: 'tok-planner', body: metDienst('12', { startTime: '08:30' }) });
        } finally {
          stil.mockRestore();
        }
        expect(teksten()).toEqual([[['3'], 'Je rooster is gewijzigd op wo 01/07: dienst 12, 08:30–16:00.']]);
      });
    });
  });

  describe('de matrix-import', () => {
    const bouwXlsx = async (aoa: unknown[][]) => {
      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'praktijk');
      return (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
    };
    const serial = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse('1899-12-30T00:00:00Z')) / 86400000);
    const importeer = async (aoa: unknown[][]) => {
      mem.pushesSent = [];
      mem.meldingen = [];
      const res = await api('POST', '/api/planning-matrix/import', { token: 'tok-planner', body: { periode: HEEL_BESTAND, xlsxBase64: await bouwXlsx(aoa) } });
      expect(res.status).toBe(200);
    };
    const KOP = ['datum', 'dagtype', 'Chauffeur A', 'Chauffeur B', 'aantal'];
    const BASIS = [KOP, [serial('2030-08-03'), 'W', '12', '14', 2], [serial('2030-08-04'), 'W', '12', '14', 2]];

    beforeEach(() => {
      mem.leave = [];
      mem.swaps = [];
      mem.planning = [];
      mem.planningMatrix = [];
    });

    it('een verse periode: beide chauffeurs samen in één verzending "Planning bijgewerkt"', async () => {
      await importeer(BASIS);
      expect(verzonden()).toEqual([naar(['3', '4'], 'Planning bijgewerkt')]);
      expect(meldingRijen()).toEqual(['3|Planning bijgewerkt|planning|rooster', '4|Planning bijgewerkt|planning|rooster']);
      tekstenZijnZinnen();
    });

    it('dezelfde Excel nog eens: niemand een melding', async () => {
      await importeer(BASIS);
      await importeer(BASIS);
      expect(verzonden()).toEqual([]);
    });

    it('één gewijzigde dag bij één chauffeur: één verzending naar hem alleen', async () => {
      await importeer(BASIS);
      // Chauffeur B rijdt op 04/08 voortaan dienst 15; A verandert niet.
      await importeer([KOP, [serial('2030-08-03'), 'W', '12', '14', 2], [serial('2030-08-04'), 'W', '12', '15', 2]]);
      expect(verzonden()).toEqual([naar(['4'], 'Planning bijgewerkt')]);
      expect(meldingRijen()).toEqual(['4|Planning bijgewerkt|planning|rooster']);
      tekstenZijnZinnen();
    });

    describe('wat de tekst zegt', () => {
      const teksten = () => mem.pushesSent.map((p: any) => [[...p.userIds].sort(), p.payload.body]);

      it('een verse periode: de planning staat klaar, ongewijzigd', async () => {
        await importeer(BASIS);
        expect(teksten()).toEqual([[['3', '4'], 'Je planning van 03/08/2030 t/m 04/08/2030 staat klaar. Bekijk je rooster.']]);
      });

      it('één dag met een gesplitste dienst: de dag, de dienst en alle delen zoals ze net geschreven zijn', async () => {
        mem.services = [...mem.services, { id: 'd7', serviceNumber: '2116', startTime: '06:45', endTime: '10:00', startTime2: '15:45', endTime2: '19:35' }];
        await importeer(BASIS);
        const voor = mem.planningMaandFilters.length;
        await importeer([KOP, [serial('2030-08-03'), 'W', '12', '14', 2], [serial('2030-08-04'), 'W', '12', '2116', 2]]);
        expect(teksten()).toEqual([[['4'], 'Je rooster is gewijzigd op zo 04/08: dienst 2116, 06:45–10:00 en 15:45–19:35.']]);
        expect(mem.planning.filter((p: any) => p.driverId === '4' && p.date === '2030-08-04').map((p: any) => `${p.line} ${p.startTime}-${p.endTime}`).sort())
          .toEqual(['2116 06:45-10:00', '2116 15:45-19:35']);
        // Eén lezing van de planning (de stand van vóór de import), geen extra voor de tekst.
        expect(mem.planningMaandFilters.length - voor).toBe(1);
      });

      it('twee gewijzigde dagen bij één chauffeur: per dag het dienstnummer', async () => {
        await importeer(BASIS);
        await importeer([KOP, [serial('2030-08-03'), 'W', '12', '15', 2], [serial('2030-08-04'), 'W', '12', '13', 2]]);
        expect(teksten()).toEqual([[['4'], 'Je rooster is gewijzigd: za 03/08 dienst 15, zo 04/08 dienst 13. Bekijk je rooster.']]);
      });

      it('een dag die leeg wordt: geen dienst meer in de planning', async () => {
        mem.planningCodes = [{ code: 'vrij', category: 'absence', description: 'Geen dienst', countsAsShift: false, isPaidAbsence: false, isDayOff: true }];
        await importeer(BASIS);
        await importeer([KOP, [serial('2030-08-03'), 'W', '12', '14', 2], [serial('2030-08-04'), 'W', '12', 'vrij', 1]]);
        expect(teksten()).toEqual([[['4'], 'Je rooster is gewijzigd op zo 04/08: je hebt die dag geen dienst meer in de planning. Bekijk je rooster.']]);
      });

      it('twee chauffeurs op dezelfde dag: elk zijn eigen stand, dus elk een eigen verzending', async () => {
        await importeer(BASIS);
        await importeer([KOP, [serial('2030-08-03'), 'W', '12', '14', 2], [serial('2030-08-04'), 'W', '13', '15', 2]]);
        expect(verzonden()).toEqual([naar(['3'], 'Planning bijgewerkt'), naar(['4'], 'Planning bijgewerkt')]);
        expect(teksten()).toEqual([
          [['3'], 'Je rooster is gewijzigd op zo 04/08: dienst 13, 09:00–17:00.'],
          [['4'], 'Je rooster is gewijzigd op zo 04/08: dienst 15, 11:00–19:00.'],
        ]);
      });

      it('een goedgekeurde ruil die de import opnieuw doorvoert: de tekst noemt de stand ná de ruil', async () => {
        await importeer(BASIS);
        // De oude proef liet A na overname zowel 12 als 14 rijden. Die
        // herimport moet stoppen zonder een roosterbericht te versturen.
        mem.swaps = [{ id: 's-ov', shiftId: 'x', requesterId: '4', targetDriverId: '3', status: 'approved', reason: '', createdAt: '2030-07-20T08:00:00Z', decidedAt: '2030-07-21T08:00:00Z', swapType: 'overname', shiftDate: '2030-08-03', shiftLine: '14' }];
        mem.pushesSent = [];
        mem.meldingen = [];
        const fout = await api('POST', '/api/planning-matrix/import', { token: 'tok-planner', body: { periode: HEEL_BESTAND, xlsxBase64: await bouwXlsx(BASIS) } });
        expect(fout.status).toBe(400);
        expect(fout.json.dienstConflicten).toMatchObject([{ driverId: '3', diensten: ['12', '14'] }]);
        expect(mem.pushesSent).toEqual([]);
        expect(mem.meldingen).toEqual([]);
        // De gecorrigeerde Excel laat A vrij, de overname brengt 14 bij A.
        await importeer([KOP, [serial('2030-08-03'), 'W', '', '14', 1], BASIS[2]]);
        expect(teksten()).toEqual([
          [['3'], 'Je rooster is gewijzigd op za 03/08: dienst 14, 10:00–18:00.'],
          [['4'], 'Je rooster is gewijzigd op za 03/08: je hebt die dag geen dienst meer in de planning. Bekijk je rooster.'],
        ]);
        expect(mem.planning.filter((p: any) => p.date === '2030-08-03').map((p: any) => `${p.driverId}:${p.line}`)).toEqual(['3:14']);
      });
    });
  });
});

describe('matrix-import: een doorgevoerde ruil die de Excel tegenspreekt wordt bij naam gemeld (06-11)', () => {
  // 06-11: de planning zette dienst 2101 van de ene chauffeur op de andere en
  // importeerde twee minuten later een Excel waarin 2101 bij een derde stond.
  // De replay vond de dienst bij geen van beiden, telde stil
  // "(7 niet toepasbaar)" en de derde reed. Nu noemen voorbeeld, antwoord en
  // log de ruil en bij wie de dienst in de Excel staat. Waarschuwing, geen
  // blokkade.
  const bouwXlsx = async (aoa: unknown[][]) => {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'praktijk');
    return (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
  };
  const serial = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse('1899-12-30T00:00:00Z')) / 86400000);
  const KOP = ['datum', 'dagtype', 'Chauffeur A', 'Chauffeur B', 'Chauffeur C', 'aantal'];
  const DAG = '2030-11-16';
  const aNaarB = {
    id: 's-2101', shiftId: 'x', requesterId: '3', targetDriverId: '4', status: 'approved', swapType: 'overname',
    shiftDate: DAG, shiftLine: '12', reason: 'Handmatige wissel door Annelies Admin, progressief',
    createdAt: '2030-11-06T16:00:00Z', decidedAt: '2030-11-06T16:00:00Z',
  };
  const stuur = (pad: string, aoa: unknown[][]) => bouwXlsx(aoa).then((xlsxBase64) => api('POST', pad, { token: 'tok-planner', body: { xlsxBase64, ...(pad.endsWith('/import') && { periode: HEEL_BESTAND }) } }));
  const verwacht = { id: 's-2101', van: 'Chauffeur A', naar: 'Chauffeur B', dienst: '12', dag: DAG, been: 'aangeboden', dienstBij: ['Chauffeur C'], handmatig: true };

  beforeEach(() => {
    mem.users = [...mem.users, { id: '7', name: 'Chauffeur C', email: 'c@vhb.be', role: 'chauffeur', isActive: true }];
    invalidateUsersCache();
    mem.leave = [];
    mem.planning = [];
    mem.planningMatrix = [];
    mem.swaps = [aNaarB];
    mem.activity = [];
  });

  it('het voorbeeld noemt wie, welke dienst, welke dag en bij wie de dienst in de Excel staat', async () => {
    const res = await stuur('/api/planning-matrix/preview', [KOP, [serial(DAG), 'W', '', '', '12', 1]]);
    expect(res.status).toBe(200);
    expect(res.json.ruilenNietToepasbaar).toEqual([verwacht]);
    expect(res.json.reappliedSwaps).toMatchObject({ applied: 0, skipped: 1 });
  });

  it('de import gaat door (waarschuwing, geen blokkade), en antwoord én log noemen de ruil', async () => {
    const res = await stuur('/api/planning-matrix/import', [KOP, [serial(DAG), 'W', '', '', '12', 1]]);
    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect(res.json.ruilenNietToepasbaar).toEqual([verwacht]);
    // De Excel wint: C rijdt, de ruil blijft goedgekeurd staan.
    expect(mem.planning.find((p: any) => p.date === DAG && String(p.line) === '12')?.driverId).toBe('7');
    expect(mem.swaps.find((sw: any) => sw.id === 's-2101')?.status).toBe('approved');
    const log = mem.activity.find((a: any) => a.action === 'Matrix import bevestigd');
    expect(String(log?.message)).toContain('(1 niet toepasbaar). Let op, ruilen die de planning nu tegenspreekt: Chauffeur A naar Chauffeur B, dienst 12 op 16/11/2030: komt bij Chauffeur C te staan, niet bij Chauffeur B');
  });

  it('staat de dienst in de Excel al bij de ontvanger, dan is er niets te melden', async () => {
    const res = await stuur('/api/planning-matrix/preview', [KOP, [serial(DAG), 'W', '', '12', '', 1]]);
    expect(res.status).toBe(200);
    expect(res.json.ruilenNietToepasbaar).toEqual([]);
    expect(res.json.reappliedSwaps).toMatchObject({ applied: 0, skipped: 0, alVerwerkt: 1 });
  });

  it('een ketting A naar B, daarna B naar C, met de Excel al bij C: niets te melden (tegenlezing 06-11)', async () => {
    mem.swaps = [aNaarB, { ...aNaarB, id: 's-door', requesterId: '4', targetDriverId: '7', decidedAt: '2030-11-06T16:10:00Z' }];
    const res = await stuur('/api/planning-matrix/preview', [KOP, [serial(DAG), 'W', '', '', '12', 1]]);
    expect(res.status).toBe(200);
    expect(res.json.ruilenNietToepasbaar).toEqual([]);
    expect(res.json.reappliedSwaps).toMatchObject({ applied: 0, skipped: 1, alVerwerkt: 1 });
  });

  it('een voorbije dag wordt niet bij naam genoemd, telt wel mee; de rest staat op dag, eerstvolgende eerst', async () => {
    const voorbij = { ...aNaarB, id: 's-oud', shiftDate: '2020-01-06', decidedAt: '2019-12-20T08:00:00Z' };
    const later = { ...aNaarB, id: 's-later', shiftDate: '2030-11-17', decidedAt: '2030-11-06T15:00:00Z' };
    mem.swaps = [voorbij, later, aNaarB];
    const res = await stuur('/api/planning-matrix/preview', [KOP, [serial('2020-01-06'), 'W', '', '', '12', 1], [serial(DAG), 'W', '', '', '12', 1], [serial('2030-11-17'), 'W', '', '', '12', 1]]);
    expect(res.status).toBe(200);
    expect(res.json.reappliedSwaps).toMatchObject({ skipped: 3 });
    expect(res.json.ruilenNietToepasbaar.map((r: any) => r.id)).toEqual(['s-2101', 's-later']);
  });

  it('de droge heropbouw toont dezelfde ruil in het plan', async () => {
    const imp = await stuur('/api/planning-matrix/import', [KOP, [serial(DAG), 'W', '', '', '12', 1]]);
    expect(imp.status).toBe(200);
    const droog = await api('POST', '/api/planning/sync-from-matrix?droog=1', { token: 'tok-admin' });
    expect(droog.status).toBe(200);
    expect(droog.json.plan.ruilen.lijst).toEqual([verwacht]);
  });

  it('een latere ruil die de dienst alsnog bij de ontvanger brengt: niets te melden', async () => {
    mem.swaps = [aNaarB, { ...aNaarB, id: 's-later', requesterId: '7', decidedAt: '2030-11-06T16:10:00Z', reason: '' }];
    const res = await stuur('/api/planning-matrix/preview', [KOP, [serial(DAG), 'W', '', '', '12', 1]]);
    expect(res.status).toBe(200);
    expect(res.json.ruilenNietToepasbaar).toEqual([]);
    expect(res.json.reappliedSwaps).toMatchObject({ applied: 1, skipped: 1 });
  });
});

describe('import-voorbeeld: het plan per chauffeur per dag is wat de import doet (ronde 6, punt 18)', () => {
  // Het voorbeeld toont vóór het schrijven wat voor wie verandert. De hoofdtest
  // van elk scenario: eerst het voorbeeld, dan de echte import met exact
  // dezelfde body, en dan het verschil tussen de planning vóór en na, hier
  // zelf uitgerekend op de rijen (niet met bouwHeropbouwPlan). Dat verschil
  // moet exact zijn wat het plan voorspelde. De mock van de schrijfactie doet
  // hier wat de echte RPC doet (alleen het bereik van het bestand vervangen).
  const bouwXlsx = async (aoa: unknown[][]) => {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'praktijk');
    return (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
  };
  const serial = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse('1899-12-30T00:00:00Z')) / 86400000);
  const KOP = ['datum', 'dagtype', 'Chauffeur A', 'Chauffeur B', 'Chauffeur C', 'aantal'];
  const A = '3';
  const B = '4';
  const C = '7';
  const VR = '2030-08-02'; // vrijdag
  const ZA = '2030-08-03'; // zaterdag
  const rij = (dag: string, a: string, b: string, c: string, dagtype = 'W') => [serial(dag), dagtype, a, b, c, [a, b, c].filter(Boolean).length];

  /** Een dienst zoals een mens hem leest; de eigen lezing van deze test. */
  const leesbaar = (r: any) => {
    const loop = String(r.loopnr ?? '').trim();
    return `dienst ${r.line}, ${r.startTime} tot ${r.endTime}${loop ? ` (loop ${loop})` : ''}`;
  };
  const perChauffeurDag = (rijen: any[]) => {
    const uit = new Map<string, string[]>();
    for (const r of rijen) uit.set(`${r.driverId}|${r.date}`, [...(uit.get(`${r.driverId}|${r.date}`) ?? []), leesbaar(r)]);
    for (const [sleutel, diensten] of uit) uit.set(sleutel, diensten.sort());
    return uit;
  };
  /** Wat er tussen twee standen van de planning echt verschilt, per chauffeur per dag. */
  const echtVerschil = (voor: any[], na: any[]) => {
    const a = perChauffeurDag(voor);
    const b = perChauffeurDag(na);
    const uit: Record<string, { was: string[]; wordt: string[]; soort: string }> = {};
    for (const sleutel of new Set([...a.keys(), ...b.keys()])) {
      const was = a.get(sleutel) ?? [];
      const wordt = b.get(sleutel) ?? [];
      if (JSON.stringify(was) === JSON.stringify(wordt)) continue;
      uit[sleutel] = { was, wordt, soort: was.length === 0 ? 'erbij' : wordt.length === 0 ? 'weg' : 'gewijzigd' };
    }
    return uit;
  };
  const uitPlan = (plan: any) => Object.fromEntries(
    plan.chauffeurs.flatMap((c: any) => c.dagen.map((d: any) => [`${c.id}|${d.dag}`, { was: d.was, wordt: d.wordt, soort: d.soort }])),
  );
  /** Alles wat een voorbeeld niet mag raken: gegevens, log, pushes, meldingen, historiek, herstelpunten, instellingen. */
  const stand = () => JSON.stringify({
    planning: mem.planning, matrix: mem.planningMatrix, swaps: mem.swaps, leave: mem.leave, activity: mem.activity,
    pushes: mem.pushesSent, meldingen: mem.meldingen, historiek: mem.importHistory, snapshots: mem.snapshots, instellingen: mem.appSettings,
  });
  const voorbeeld = async (aoa: unknown[][], extra: Record<string, unknown> = {}) =>
    api('POST', '/api/planning-matrix/preview', { token: 'tok-planner', body: { xlsxBase64: await bouwXlsx(aoa), ...extra } });
  const importeer = async (aoa: unknown[][], extra: Record<string, unknown> = {}) => {
    const res = await api('POST', '/api/planning-matrix/import', { token: 'tok-planner', body: { periode: HEEL_BESTAND, xlsxBase64: await bouwXlsx(aoa), ...extra } });
    expect(res.status).toBe(200);
    return res;
  };
  /** Voorbeeld, dan de echte import met dezelfde body en een periode; geeft het plan en het echte verschil terug. */
  const voorspelEnImporteer = async (aoa: unknown[][], extra: Record<string, unknown> = {}) => {
    const body = { xlsxBase64: await bouwXlsx(aoa), ...extra };
    const voor = structuredClone(mem.planning);
    const onaangeroerd = stand();
    const vb = await api('POST', '/api/planning-matrix/preview', { token: 'tok-planner', body });
    expect(vb.status).toBe(200);
    // Het voorbeeld schreef, logde en pushte niets.
    expect(stand()).toBe(onaangeroerd);
    const plan = vb.json.plan;
    expect(plan).toBeTruthy();
    const imp = await api('POST', '/api/planning-matrix/import', { token: 'tok-planner', body: { periode: HEEL_BESTAND, ...body } });
    expect(imp.status).toBe(200);
    const verschil = echtVerschil(voor, mem.planning);
    // De kern: wat het plan voorspelde is exact wat de import veranderde.
    expect(uitPlan(plan)).toEqual(verschil);
    const soorten = Object.values(verschil).map((d) => d.soort);
    expect(plan.totaal).toEqual({
      chauffeurs: new Set(Object.keys(verschil).map((s) => s.split('|')[0])).size,
      dagen: soorten.length,
      erbij: soorten.filter((s) => s === 'erbij').length,
      weg: soorten.filter((s) => s === 'weg').length,
      gewijzigd: soorten.filter((s) => s === 'gewijzigd').length,
    });
    // Het plan noemt de set die de import wegschreef en zijn bereik.
    expect(plan.diensten).toBe(imp.json.generatedShifts);
    expect(plan.dagenInMatrix).toBe(imp.json.importedDays);
    expect(plan.periode).toEqual({ van: imp.json.startDate, tot: imp.json.endDate });
    return { plan, verschil, voor, vb, imp };
  };

  beforeEach(() => {
    mem.periodeImportGetrouw = true;
    mem.users = [...mem.users, { id: C, name: 'Chauffeur C', email: 'c@vhb.be', role: 'chauffeur', isActive: true }];
    invalidateUsersCache();
    mem.planningCodes = [
      { code: 'vrij', category: 'absence', description: 'Geen dienst', countsAsShift: false, isPaidAbsence: false, isDayOff: true },
      { code: 'bur', category: 'service', description: 'Bureau', countsAsShift: true },
    ];
    mem.leave = [];
    mem.swaps = [];
    mem.planning = [];
    mem.planningMatrix = [];
    mem.activity = [];
    mem.pushesSent = [];
    mem.meldingen = [];
  });

  it('een verse maand: iedereen met een dienst krijgt die dagen erbij', async () => {
    const { plan } = await voorspelEnImporteer([KOP, rij(VR, '12', '14', ''), rij(ZA, '12', 'vrij', '15')]);
    expect(plan.totaal).toEqual({ chauffeurs: 3, dagen: 4, erbij: 4, weg: 0, gewijzigd: 0 });
    expect(plan.chauffeurs.map((c: any) => c.naam)).toEqual(['Chauffeur A', 'Chauffeur B', 'Chauffeur C']);
    expect(plan.chauffeurs[0].dagen).toEqual([
      { dag: VR, was: [], wordt: ['dienst 12, 08:00 tot 16:00'], soort: 'erbij' },
      { dag: ZA, was: [], wordt: ['dienst 12, 08:00 tot 16:00'], soort: 'erbij' },
    ]);
  });

  it('dezelfde Excel nog eens: geen wijzigingen voor de chauffeurs, en ook dat schrijft niets', async () => {
    const aoa = [KOP, rij(VR, '12', '14', ''), rij(ZA, '12', 'vrij', '15')];
    await importeer(aoa);
    const { plan } = await voorspelEnImporteer(aoa);
    expect(plan.totaal).toEqual({ chauffeurs: 0, dagen: 0, erbij: 0, weg: 0, gewijzigd: 0 });
    expect(plan.chauffeurs).toEqual([]);
    expect(plan.diensten).toBe(4);
  });

  it('een gewijzigde dienst: een andere dienst in de Excel en andere uren in het dienstoverzicht', async () => {
    await importeer([KOP, rij(VR, '12', '14', ''), rij(ZA, '12', '14', '')]);
    // Dienst 12 begint voortaan om 08:45 (het dienstoverzicht), en B rijdt
    // zaterdag dienst 15 in plaats van 14 (de Excel).
    mem.services = mem.services.map((s: any) => (s.serviceNumber === '12' ? { ...s, startTime: '08:45' } : s));
    const { plan } = await voorspelEnImporteer([KOP, rij(VR, '12', '14', ''), rij(ZA, '12', '15', '')]);
    expect(plan.totaal).toEqual({ chauffeurs: 2, dagen: 3, erbij: 0, weg: 0, gewijzigd: 3 });
    expect(plan.chauffeurs.find((c: any) => c.id === A).dagen[0]).toEqual({ dag: VR, was: ['dienst 12, 08:00 tot 16:00'], wordt: ['dienst 12, 08:45 tot 16:00'], soort: 'gewijzigd' });
    expect(plan.chauffeurs.find((c: any) => c.id === B).dagen).toEqual([{ dag: ZA, was: ['dienst 14, 10:00 tot 18:00'], wordt: ['dienst 15, 11:00 tot 19:00'], soort: 'gewijzigd' }]);
  });

  it('een chauffeur erbij en een chauffeur weg: de ene verliest zijn dagen, de andere krijgt ze', async () => {
    await importeer([KOP, rij(VR, '12', '14', ''), rij(ZA, '12', '14', '')]);
    // A staat niet meer in het bestand (kolom weg), C komt erbij op dienst 12.
    const zonderA = ['datum', 'dagtype', 'Chauffeur B', 'Chauffeur C', 'aantal'];
    const { plan } = await voorspelEnImporteer([zonderA, [serial(VR), 'W', '14', '12', 2], [serial(ZA), 'W', '14', '12', 2]]);
    expect(plan.totaal).toEqual({ chauffeurs: 2, dagen: 4, erbij: 2, weg: 2, gewijzigd: 0 });
    expect(plan.chauffeurs.find((c: any) => c.id === A).dagen.map((d: any) => d.soort)).toEqual(['weg', 'weg']);
    expect(plan.chauffeurs.find((c: any) => c.id === C).dagen.map((d: any) => d.soort)).toEqual(['erbij', 'erbij']);
    expect(mem.planning.some((p: any) => p.driverId === A)).toBe(false);
  });

  describe('een goedgekeurde ruil die de Excel niet kent (06-11)', () => {
    const aNaarB = {
      id: 's-2101', shiftId: 'x', requesterId: A, targetDriverId: B, status: 'approved', swapType: 'overname',
      shiftDate: ZA, shiftLine: '12', reason: 'Handmatige wissel door Annelies Admin', createdAt: '2030-07-20T16:00:00Z', decidedAt: '2030-07-20T16:00:00Z',
    };
    // De stand na de ruil: de Excel zei A op 12, de ruil bracht hem bij B.
    beforeEach(async () => {
      mem.swaps = [aNaarB];
      await importeer([KOP, rij(ZA, '12', 'vrij', '')]);
      expect(mem.planning.find((p: any) => p.date === ZA && String(p.line) === '12')?.driverId).toBe(B);
      mem.activity = [];
      mem.pushesSent = [];
    });

    it('staat de dienst in de nieuwe Excel bij een derde, dan zegt het plan vooraf dat de ruil teruggedraaid wordt', async () => {
      const { plan } = await voorspelEnImporteer([KOP, rij(ZA, '', 'vrij', '12')]);
      expect(plan.totaal).toEqual({ chauffeurs: 2, dagen: 2, erbij: 1, weg: 1, gewijzigd: 0 });
      expect(plan.chauffeurs.find((c: any) => c.id === B).dagen).toEqual([{ dag: ZA, was: ['dienst 12, 08:00 tot 16:00'], wordt: [], soort: 'weg' }]);
      expect(plan.chauffeurs.find((c: any) => c.id === C).dagen).toEqual([{ dag: ZA, was: [], wordt: ['dienst 12, 08:00 tot 16:00'], soort: 'erbij' }]);
      // Zelfde ruil, bij naam, als in de bestaande waarschuwing van het voorbeeld.
      expect(plan.ruilen).toMatchObject({ toegepast: 0, nietToepasbaar: 1 });
      expect(plan.ruilen.lijst).toEqual([{ id: 's-2101', van: 'Chauffeur A', naar: 'Chauffeur B', dienst: '12', dag: ZA, been: 'aangeboden', dienstBij: ['Chauffeur C'], handmatig: true }]);
      // De Excel won: C rijdt, de ruil staat nog op goedgekeurd.
      expect(mem.planning.find((p: any) => p.date === ZA && String(p.line) === '12')?.driverId).toBe(C);
    });

    it('staat de dienst in de nieuwe Excel nog bij de gever, dan legt de import de ruil er weer over: geen wijziging', async () => {
      const { plan, vb } = await voorspelEnImporteer([KOP, rij(ZA, '12', 'vrij', '')]);
      expect(plan.totaal.chauffeurs).toBe(0);
      expect(plan.ruilen).toMatchObject({ toegepast: 1, nietToepasbaar: 0, lijst: [] });
      expect(vb.json.ruilenNietToepasbaar).toEqual([]);
      expect(mem.planning.find((p: any) => p.date === ZA && String(p.line) === '12')?.driverId).toBe(B);
    });
  });

  it('een dienst met een afwijking per dagtype: de zaterdag krijgt de uren van de afwijking', async () => {
    // Kolom B draagt het dagtype: 25 = vrijdag, 26 = zaterdag.
    const aoa = [KOP, rij(VR, '12', '', '', '25'), rij(ZA, '12', '', '', '26')];
    await importeer(aoa);
    // Sindsdien kreeg dienst 12 op zaterdag andere uren (afwijking per dagtype).
    mem.services = mem.services.map((s: any) => (s.serviceNumber === '12'
      ? { ...s, varianten: [{ dagtypes: ['26'], startTime: '09:30', endTime: '13:00', loopnr: '7' }] }
      : s));
    const { plan } = await voorspelEnImporteer(aoa);
    expect(plan.totaal).toEqual({ chauffeurs: 1, dagen: 1, erbij: 0, weg: 0, gewijzigd: 1 });
    expect(plan.chauffeurs[0].dagen).toEqual([{ dag: ZA, was: ['dienst 12, 08:00 tot 16:00'], wordt: ['dienst 12, 09:30 tot 13:00 (loop 7)'], soort: 'gewijzigd' }]);
  });

  it('een code-dienst zonder rijen: wie van een dienst naar bureau gaat, verliest in de planning zijn rijen', async () => {
    await importeer([KOP, rij(ZA, '12', '14', '')]);
    const { plan, imp } = await voorspelEnImporteer([KOP, rij(ZA, 'bur', '14', 'bur')]);
    // De code-dienst heeft geen rijen: het plan toont wat de planning toont.
    expect(plan.totaal).toEqual({ chauffeurs: 1, dagen: 1, erbij: 0, weg: 1, gewijzigd: 0 });
    expect(plan.chauffeurs[0]).toMatchObject({ id: A, dagen: [{ dag: ZA, was: ['dienst 12, 08:00 tot 16:00'], wordt: [], soort: 'weg' }] });
    expect(imp.json.unknownCodes).toEqual([]);
    expect(mem.planning.map((p: any) => `${p.driverId}|${p.line}`)).toEqual([`${B}|14`]);
  });

  it('de grens van het plan: een code-dienst die van chauffeur wisselt staat er niet in, het scherm zegt dat erbij', async () => {
    // Bureau heeft geen rijen in de planning, het bord (de matrix) is daar de
    // waarheid. Het plan vergelijkt rijen en ziet dus niet dat bureau van A
    // naar C gaat. Daarom zegt het scherm bij een leeg plan alleen "Geen
    // wijzigingen in de diensten met uren." en staat onder elk plan dat codes
    // zonder uren er niet in staan (tegenlezing ronde 6). Rekent het plan
    // ooit het bord mee, dan hoort deze test en die regel mee te veranderen.
    await importeer([KOP, rij(ZA, 'bur', '14', 'vrij')]);
    const { plan } = await voorspelEnImporteer([KOP, rij(ZA, 'vrij', '14', 'bur')]);
    expect(plan.totaal).toEqual({ chauffeurs: 0, dagen: 0, erbij: 0, weg: 0, gewijzigd: 0 });
    // De import verlegde bureau wel: de matrix draagt het nu bij C.
    const cellen = mem.planningMatrix.find((r: any) => r.source_date === ZA)?.assignments ?? {};
    expect([cellen['Chauffeur A'], cellen['Chauffeur C']].map((c) => String(c).toLowerCase())).toEqual(['vrij', 'bur']);
    expect(mem.planning.map((p: any) => `${p.driverId}|${p.line}`)).toEqual([`${B}|14`]);
  });

  it('lopen de dagen in het bestand niet op, dan is er geen plan: het zou dagen tonen die de import niet meeneemt', async () => {
    const DO = '2030-08-01';
    await importeer([KOP, rij(DO, '12', '14', ''), rij(VR, '12', '14', ''), rij(ZA, '12', '14', '')]);
    // Zelfde dagen, maar donderdag staat tussen vrijdag en zaterdag, en A
    // rijdt donderdag dienst 15. Begin en einde zijn de eerste en de laatste
    // rij (vrijdag en zaterdag); die periode stuurt het scherm mee met de import.
    const doorElkaar = [KOP, rij(VR, '12', '14', ''), rij(DO, '15', '14', ''), rij(ZA, '12', '14', '')];
    const onaangeroerd = stand();
    const lezingen = mem.planningLezingen;
    const vb = await voorbeeld(doorElkaar);
    expect(vb.status).toBe(200);
    expect(vb.json).toMatchObject({ success: true, importedDays: 3, startDate: VR, endDate: ZA, unknownCodes: [] });
    expect(vb.json.plan).toBeNull();
    // Geen plan betekent ook: de planning is er niet voor gelezen, en niets geschreven.
    expect(mem.planningLezingen).toBe(lezingen);
    expect(stand()).toBe(onaangeroerd);
    // Wat het scherm dan importeert (vrijdag tot zaterdag) raakt donderdag niet:
    // een plan over het hele bestand had A op donderdag als gewijzigd getoond.
    const voor = structuredClone(mem.planning);
    await importeer(doorElkaar, { periode: { van: vb.json.startDate, tot: vb.json.endDate } });
    expect(echtVerschil(voor, mem.planning)).toEqual({});
    // Dezelfde rijen in oplopende volgorde geven wel een plan, en dat klopt met de import.
    const { plan } = await voorspelEnImporteer([KOP, rij(DO, '15', '14', ''), rij(VR, '12', '14', ''), rij(ZA, '12', '14', '')]);
    expect(plan.totaal).toEqual({ chauffeurs: 1, dagen: 1, erbij: 0, weg: 0, gewijzigd: 1 });
    expect(plan.chauffeurs[0].dagen[0]).toMatchObject({ dag: DO, soort: 'gewijzigd' });
  });

  describe('een maandgrens', () => {
    const DAGEN = ['2030-08-30', '2030-08-31', '2030-09-01', '2030-09-02'];
    const buiten = (rijen: any[]) => JSON.stringify(rijen.filter((r: any) => (r.date ?? r.source_date) < '2030-08-31' || (r.date ?? r.source_date) > '2030-09-01'));

    it('een gekozen periode over de maandgrens: alleen die dagen staan in het plan, de rest blijft byte-gelijk staan', async () => {
      await importeer([KOP, ...DAGEN.map((d) => rij(d, '12', '14', ''))]);
      const planningBuiten = buiten(mem.planning);
      const matrixBuiten = buiten(mem.planningMatrix);
      // Het bestand wijzigt elke dag (B rijdt 15), maar alleen 31/08 en 01/09 worden gekozen.
      const { plan } = await voorspelEnImporteer([KOP, ...DAGEN.map((d) => rij(d, '12', '15', 'vrij'))], { periode: { van: '2030-08-31', tot: '2030-09-01' } });
      expect(plan.periode).toEqual({ van: '2030-08-31', tot: '2030-09-01' });
      expect(plan.totaal).toEqual({ chauffeurs: 1, dagen: 2, erbij: 0, weg: 0, gewijzigd: 2 });
      expect(plan.chauffeurs[0].dagen.map((d: any) => d.dag)).toEqual(['2030-08-31', '2030-09-01']);
      expect(buiten(mem.planning)).toBe(planningBuiten);
      expect(buiten(mem.planningMatrix)).toBe(matrixBuiten);
      expect(mem.planning.filter((p: any) => p.date === '2030-08-30' || p.date === '2030-09-02')).toHaveLength(4);
    });

    it('een 1-op-1-ruil over de maandgrens, met alleen de terugdienst in het bereik', async () => {
      // A gaf dienst 12 van 30/08 aan B en kreeg dienst 14 van 01/09 terug.
      mem.swaps = [{
        id: 's-grens', shiftId: 'x', requesterId: A, targetDriverId: B, status: 'approved', swapType: 'ruil',
        shiftDate: '2030-08-30', shiftLine: '12', returnDate: '2030-09-01', returnCode: '14',
        reason: '', createdAt: '2030-07-20T16:00:00Z', decidedAt: '2030-07-21T08:00:00Z',
      }];
      // Als beiden al op beide dagen rijden, levert elk been een conflict op.
      const vol = await voorbeeld([KOP, ...DAGEN.map((d) => rij(d, '12', '14', ''))]);
      expect(vol.json.dienstConflicten).toMatchObject([
        { date: '2030-08-30', driverId: B }, { date: '2030-09-01', driverId: A },
      ]);
      const geldig = [KOP, ...DAGEN.map(d => rij(d, d === '2030-09-01' ? 'vrij' : '12', d === '2030-08-30' ? 'vrij' : '14', ''))];
      await importeer(geldig);
      const op = (dag: string, lijn: string) => mem.planning.find((p: any) => p.date === dag && String(p.line) === lijn)?.driverId;
      expect([op('2030-08-30', '12'), op('2030-09-01', '14')]).toEqual([B, A]);
      const augustus = () => JSON.stringify(mem.planning.filter((p: any) => p.date < '2030-09-01'));
      const augustusVoor = augustus();
      // September opnieuw, de Excel kent de ruil niet: de import legt de
      // terugdienst er weer over, augustus (met de aangeboden dienst) blijft staan.
      const { plan } = await voorspelEnImporteer(geldig, { periode: { van: '2030-09-01', tot: '2030-09-02' } });
      expect(plan.totaal.chauffeurs).toBe(0);
      expect(augustus()).toBe(augustusVoor);
      expect([op('2030-08-30', '12'), op('2030-09-01', '14')]).toEqual([B, A]);
    });
  });

  it('een geblokkeerde import heeft geen plan: de import zou niets schrijven', async () => {
    await importeer([KOP, rij(ZA, '12', '14', '')]);
    const onbekend = await voorbeeld([KOP, rij(ZA, '12', 'xyz', '')]);
    expect(onbekend.status).toBe(200);
    expect(onbekend.json.unknownCodes).toEqual(['xyz']);
    expect(onbekend.json.plan).toBeNull();
    // Gepland verlof op de dag van een dienst blokkeert ook.
    mem.leave = [{ id: 'l-x', userId: A, startDate: ZA, endDate: ZA, type: 'betaald_verlof', status: 'approved', comment: '', createdAt: '2030-07-01T08:00:00Z' }];
    const verlof = await voorbeeld([KOP, rij(ZA, '12', '14', '')]);
    expect(verlof.json.verlofConflicts).toHaveLength(1);
    expect(verlof.json.plan).toBeNull();
  });

  it('lukt de lezing van de planning niet, dan gaat het voorbeeld door met de tellingen en zonder plan', async () => {
    await importeer([KOP, rij(ZA, '12', '14', '')]);
    const aoa = [KOP, rij(ZA, '12', '15', '')];
    mem.planningLezing = 'faalt';
    const fout = await voorbeeld(aoa);
    expect(fout.status).toBe(200);
    expect(fout.json.plan).toBeNull();
    expect(fout.json).toMatchObject({ success: true, importedDays: 1, generatedShifts: 2, unknownCodes: [] });
    // Komt de planning niet binnen het budget terug, dan wacht het voorbeeld er niet op.
    mem.planningLezing = 'hangt';
    const vorig = process.env.IMPORT_PLAN_BUDGET_MS;
    process.env.IMPORT_PLAN_BUDGET_MS = '40';
    try {
      const traag = await voorbeeld(aoa);
      expect(traag.status).toBe(200);
      expect(traag.json.plan).toBeNull();
      expect(traag.json).toMatchObject({ success: true, importedDays: 1, generatedShifts: 2 });
    } finally {
      if (vorig === undefined) delete process.env.IMPORT_PLAN_BUDGET_MS; else process.env.IMPORT_PLAN_BUDGET_MS = vorig;
    }
    // De import zelf hangt daar niet van af: met een gezonde lezing gaat hij gewoon door.
    mem.planningLezing = null;
    const { plan } = await voorspelEnImporteer(aoa);
    expect(plan.totaal).toEqual({ chauffeurs: 1, dagen: 1, erbij: 0, weg: 0, gewijzigd: 1 });
  });

  it('een maand met 60 chauffeurs: één lezing van de planning, geen lezing in een lus, en ruim binnen de tijd van een functie', async () => {
    const namen = Array.from({ length: 60 }, (_, i) => `Proefchauffeur ${String(i + 1).padStart(2, '0')}`);
    mem.users = [...mem.users, ...namen.map((name, i) => ({ id: `p${i + 1}`, name, email: `p${i + 1}@vhb.be`, role: 'chauffeur', isActive: true }))];
    invalidateUsersCache();
    const DIENSTEN = ['10', '11', '12', '13', '14', '15'];
    const kop = ['datum', 'dagtype', ...namen, 'aantal'];
    const dagen = Array.from({ length: 30 }, (_, i) => `2030-09-${String(i + 1).padStart(2, '0')}`);
    const maand = (schuif: number) => [kop, ...dagen.map((dag, d) => [serial(dag), 'W', ...namen.map((_, c) => ((c + d) % 7 === 6 ? 'vrij' : DIENSTEN[(c + d + schuif) % DIENSTEN.length])), 60])];
    // De stand: een volledige maand staat er al.
    await importeer(maand(0));
    expect(mem.planning.length).toBeGreaterThan(1500);

    const tel = async (aoa: unknown[][]) => {
      const voor = { planning: mem.planningLezingen, diensten: mem.servicesLezingen, codes: mem.codesLezingen };
      const start = performance.now();
      const res = await voorbeeld(aoa);
      const ms = performance.now() - start;
      expect(res.status).toBe(200);
      return { res, ms, planning: mem.planningLezingen - voor.planning, diensten: mem.servicesLezingen - voor.diensten, codes: mem.codesLezingen - voor.codes };
    };
    // Eén dag met één chauffeur tegenover de hele maand met zestig: evenveel lezingen.
    const klein = await tel([['datum', 'dagtype', namen[0], 'aantal'], [serial(dagen[0]), 'W', '10', 1]]);
    const groot = await tel(maand(1));
    expect(groot.planning).toBe(1);
    expect({ planning: groot.planning, diensten: groot.diensten, codes: groot.codes }).toEqual({ planning: klein.planning, diensten: klein.diensten, codes: klein.codes });
    // Elke chauffeur krijgt op elke werkdag een andere dienst: het zwaarste plan dat een maand kan geven.
    expect(groot.res.json.plan.totaal.chauffeurs).toBe(60);
    expect(groot.res.json.plan.totaal.dagen).toBeGreaterThan(1500);
    const kb = Buffer.byteLength(JSON.stringify(groot.res.json.plan)) / 1024;
    console.info(`[import-voorbeeld] maand met 60 chauffeurs: ${Math.round(groot.ms)} ms voor het hele voorbeeld (parsen, opbouw, replay, plan; opslag in het geheugen), plan ${Math.round(kb)} kB JSON, ${groot.res.json.plan.totaal.dagen} gewijzigde dagen`);
    // Ruime grens: de functie heeft 60 s, dit meet alleen het rekenwerk.
    expect(groot.ms).toBeLessThan(5000);
    expect(kb).toBeLessThan(1024);
  });
});

describe('verbeterronde 20-08, import-signalen & planning-aanwezigheid', () => {
  const bouwXlsx = async (aoa: unknown[][]) => {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'praktijk');
    return (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
  };
  const serial = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse('1899-12-30T00:00:00Z')) / 86400000);

  it('preview waarschuwt voor kolommen ná "aantal" en vergelijkt chauffeurs met de planning vlak vóór de periode', async () => {
    // Bestaande matrix (juli 2030, binnen het 60-dagen-venster) heeft
    // Chauffeur A + B; dit bestand (2030-08) heeft alleen A + een nieuwe C,
    // plus een kolom áchter aantal — precies het patroon waarmee een chauffeur
    // op 20-08 geruisloos verdween.
    mem.planningMatrix = [
      { id: 'm-jul', source_date: '2030-07-08', day_type: 'week', assignments: { 'Chauffeur A': '12', 'Chauffeur B': '14' }, raw_row: '' },
    ];
    const base64 = await bouwXlsx([
      ['datum', 'dagtype', 'Chauffeur A', 'Chauffeur C', 'aantal', 'Vergeten Chauffeur'],
      [serial('2030-08-03'), 'W', '12', '14', 2, '15'],
    ]);
    const res = await api('POST', '/api/planning-matrix/preview', { token: 'tok-planner', body: { xlsxBase64: base64 } });
    expect(res.status).toBe(200);
    expect(res.json.parserWaarschuwingen).toHaveLength(1);
    expect(res.json.parserWaarschuwingen[0]).toContain('Vergeten Chauffeur');
    expect(res.json.chauffeursVerdwenen).toEqual([{ naam: 'Chauffeur B', laatste: '2030-07-08' }]);
    expect(res.json.chauffeursNieuw).toEqual(['Chauffeur C']);
  });

  it('chauffeurs-vergelijking: oude planning buiten het venster telt niet mee; dekt het bestand alles, dan vergelijkt hij met de oude versie van de periode zelf', async () => {
    const base64 = await bouwXlsx([
      ['datum', 'dagtype', 'Chauffeur A', 'aantal'],
      [serial('2030-08-03'), 'W', '12', 1],
    ]);
    // Alleen jaren-oude rijen (ver buiten het 60-dagen-venster): geen ruis
    // over allang vertrokken collega's.
    mem.planningMatrix = [
      { id: 'm-oud', source_date: '2026-07-01', day_type: 'week', assignments: { 'Chauffeur A': '12', 'Chauffeur B': '14' }, raw_row: '' },
    ];
    const stil = await api('POST', '/api/planning-matrix/preview', { token: 'tok-planner', body: { xlsxBase64: base64 } });
    expect(stil.json.chauffeursVerdwenen).toEqual([]);
    expect(stil.json.chauffeursNieuw).toEqual([]);

    // Zelfde bestand, maar nu bestaat er een oude versie van exact deze
    // periode mét Chauffeur B: de fallback vergelijkt daarmee.
    mem.planningMatrix = [
      { id: 'm-zelfde', source_date: '2030-08-03', day_type: 'week', assignments: { 'Chauffeur A': '12', 'Chauffeur B': '14' }, raw_row: '' },
    ];
    const fallback = await api('POST', '/api/planning-matrix/preview', { token: 'tok-planner', body: { xlsxBase64: base64 } });
    expect(fallback.json.chauffeursVerdwenen).toEqual([{ naam: 'Chauffeur B', laatste: '2030-08-03' }]);
  });

  it('preview meldt Excel-"ziek" zonder geregistreerde ziekteperiode, en zwijgt mét', async () => {
    const base64 = await bouwXlsx([
      ['datum', 'dagtype', 'Chauffeur A', 'Chauffeur B', 'aantal'],
      [serial('2030-08-03'), 'W', 'ziek', '14', 1],
    ]);
    const zonder = await api('POST', '/api/planning-matrix/preview', { token: 'tok-planner', body: { xlsxBase64: base64 } });
    expect(zonder.status).toBe(200);
    expect(zonder.json.ziekTeRegistreren).toEqual([{ userId: '3', naam: 'Chauffeur A', van: '2030-08-03', tot: '2030-08-03', dagen: 1, actief: true, ambigu: false }]);

    mem.leave = [
      { id: 'l-z', userId: '3', startDate: '2030-08-01', endDate: '2030-08-10', type: 'ziekte', status: 'approved', comment: '', createdAt: '2030-07-30T06:00:00Z', decidedAt: '2030-07-30T06:00:00Z' },
    ];
    const met = await api('POST', '/api/planning-matrix/preview', { token: 'tok-planner', body: { xlsxBase64: base64 } });
    expect(met.json.ziekTeRegistreren).toEqual([]);
  });

  it('GET /api/coverage-expectation-check vindt structurele afwijkingen (en is staf-only)', async () => {
    mem.planningMatrix = [
      { id: 'm-a', source_date: '2030-09-01', day_type: 'school', assignments: { 'Chauffeur A': '2101', 'Chauffeur B': '2515' }, raw_row: '' },
      { id: 'm-b', source_date: '2030-09-02', day_type: 'school', assignments: { 'Chauffeur A': '2101', 'Chauffeur B': '2515' }, raw_row: '' },
    ];
    // Alleen een matrix, geen opgebouwde planning: de grens is dan de laatste
    // matrixrij (planningGrens.ts). De vaste planning van het harnas (tot
    // 08/07/2026) hoort bij zijn eigen matrix en legde de grens vóór deze.
    mem.planning = [];
    mem.coverageExpectations = { school: ['2101', '2114'] };
    const res = await api('GET', '/api/coverage-expectation-check?from=2030-09-01&to=2030-09-30', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    expect(res.json.afwijkingen).toEqual([
      { dayType: 'school', dagen: 2, nooitGereden: ['2114'], nietVerwacht: [{ code: '2515', dagen: 2 }] },
    ]);
    const verboden = await api('GET', '/api/coverage-expectation-check?from=2030-09-01&to=2030-09-30', { token: 'tok-a' });
    expect(verboden.status).toBe(403);
  });

  it('preview vergelijkt het bestand met de verwachte diensten, en na de import zegt de verwachtingscheck hetzelfde (22-12)', async () => {
    // Wat er nu staat wijkt anders af (2999): het voorbeeld kijkt alleen naar het bestand.
    mem.planningMatrix = ['2030-09-02', '2030-09-03'].map((source_date) => ({ id: source_date, source_date, day_type: '21', assignments: { 'Chauffeur A': '2999' }, raw_row: '' }));
    mem.planning = [];
    mem.leave = [];
    mem.swaps = [];
    mem.services = ['2101', '2515', '4101'].map((serviceNumber) => ({ id: serviceNumber, serviceNumber, startTime: '06:00', endTime: '12:00' }));
    mem.dagtypeKalender = [{ datum: '2030-09-05', typedag: '34', maxVerlof: 7, bron: 'csv' }];
    mem.coverageExpectations = {
      __weekdagen__: ['zondag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'zaterdag'],
      __uitzonderingen__: ['2030-09-04..2030-09-04|vakantie'],
      schooldag: ['2101', '2114'],
      vakantie: ['4101', '4102'],
    };
    const body = {
      periode: { van: '2030-09-02', tot: '2030-09-06' },
      xlsxBase64: await bouwXlsx([
        ['datum', 'dagtype', 'Chauffeur A', 'Chauffeur B', 'aantal'],
        [serial('2030-09-02'), '21', '2101', '2515', 2],
        [serial('2030-09-03'), '22', '2101', '2515', 2],
        // De planner zette hier een uitzondering op: vakantie, ook al zegt kolom B schooldag.
        [serial('2030-09-04'), '23', '4101', '', 1],
        // Geen code in kolom B: de dagtypekalender zegt schoolvakantie.
        [serial('2030-09-05'), '', '4101', '', 1],
        // Kolom B zegt schooldag, maar er rijdt een vakantiedienst: de dag herkent haar lijst.
        [serial('2030-09-06'), '25', '4101', '', 1],
      ]),
    };
    const verwacht = [
      { dayType: 'schooldag', dagen: 2, nooitGereden: ['2114'], nietVerwacht: [{ code: '2515', dagen: 2 }] },
      { dayType: 'vakantie', dagen: 3, nooitGereden: ['4102'], nietVerwacht: [] },
    ];

    // Alleen de lezingen van de controle: de opbouw van de planning heeft in het harnas haar eigen bron.
    const storage = await import('../../api/_lib/storage.js');
    const lezingen = [vi.spyOn(storage, 'getCoverageExpectations'), vi.spyOn(storage, 'getDagtypeKalender'), vi.spyOn(storage, 'laadDekkingCodeKoppeling')];
    try {
      const voorbeeld = await api('POST', '/api/planning-matrix/preview', { token: 'tok-planner', body });
      expect(voorbeeld.status).toBe(200);
      expect(voorbeeld.json.verwachtingsCheck).toEqual(verwacht);
      expect(lezingen.map((l) => l.mock.calls.length)).toEqual([1, 1, 1]);
    } finally {
      lezingen.forEach((l) => l.mockRestore());
    }

    expect((await api('POST', '/api/planning-matrix/import', { token: 'tok-planner', body })).status).toBe(200);
    const check = await api('GET', '/api/coverage-expectation-check?from=2030-09-01&to=2030-09-30', { token: 'tok-planner' });
    expect(check.json).toEqual({ from: '2030-09-01', to: '2030-09-30', dagen: 5, afwijkingen: verwacht });
  });

  it('preview zonder verwachte diensten heeft geen afwijkingen, en een onleesbare dagtypekalender houdt het voorbeeld niet tegen (22-12)', async () => {
    const body = {
      xlsxBase64: await bouwXlsx([
        ['datum', 'dagtype', 'Chauffeur A', 'Chauffeur B', 'aantal'],
        [serial('2030-09-02'), '', '2101', '', 1],
        [serial('2030-09-03'), '', '2101', '', 1],
      ]),
    };
    const voorbeeld = async () => {
      const res = await api('POST', '/api/planning-matrix/preview', { token: 'tok-planner', body });
      expect(res.status).toBe(200);
      return res.json.verwachtingsCheck;
    };
    mem.coverageExpectations = {};
    expect(await voorbeeld()).toEqual([]);

    mem.coverageExpectations = { schooldag: ['2101', '2114'], vakantie: ['4101'] };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const lezing = vi.spyOn(await import('../../api/_lib/storage.js'), 'getDagtypeKalender').mockRejectedValue(new Error('dagtype_kalender: connection failure'));
    try {
      expect(await voorbeeld()).toEqual([{ dayType: 'schooldag', dagen: 2, nooitGereden: ['2114'], nietVerwacht: [] }]);
      expect(warn).toHaveBeenCalledWith('Dagtypekalender niet gelezen:', 'dagtype_kalender: connection failure');
    } finally {
      warn.mockRestore();
      lezing.mockRestore();
    }
  });

  it('GET /api/ziekte-zonder-registratie kijkt alleen vooruit', async () => {
    mem.planningMatrix = [
      { id: 'm-verleden', source_date: '2020-01-01', day_type: '', assignments: { 'Chauffeur A': 'ziek' }, raw_row: '' },
      { id: 'm-toekomst', source_date: '2030-09-01', day_type: '', assignments: { 'Chauffeur A': 'ziek' }, raw_row: '' },
    ];
    const res = await api('GET', '/api/ziekte-zonder-registratie', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    expect(res.json.reeksen).toEqual([{ userId: '3', naam: 'Chauffeur A', van: '2030-09-01', tot: '2030-09-01', dagen: 1, actief: true, ambigu: false }]);
  });

  it('GET /api/planning-presence geeft per gematchte chauffeur de laatste datum in de matrix', async () => {
    const res = await api('GET', '/api/planning-presence', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    expect(res.json.van).toBe('2026-07-01');
    expect(res.json.tot).toBe('2026-07-08');
    const perUser = Object.fromEntries(res.json.perUser.map((p: { userId: string; laatste: string }) => [p.userId, p.laatste]));
    // Ook een afwezigheidscel (bv) telt als "komt voor in de planning".
    expect(perUser['3']).toBe('2026-07-08');
    expect(perUser['4']).toBe('2026-07-08');
  });
});

describe('import-keten, golden end-to-end (echte praktijk-structuur)', () => {
  // Grotere richting 01-09: de keten-bugs die Jarno echt raakten zaten
  // allemaal NÁ de parser (valse kolom-waarschuwingen op het tellingen-blok,
  // een verdwenen terugruil-been bij herimport, wegvallende chauffeurs) —
  // deze suite laat een structuurgetrouwe praktijk-tab door de échte
  // import-route lopen (parser → matrix → planning → ruil-replay) en
  // controleert het eindresultaat, niet de tussenstappen.
  const CHAUFFEURS = ['Testman Aa', 'Testman Ab', 'Testman Ac', 'Testman Ad', 'Testman Ae', 'Testman Af'];
  const DAGEN = ['2030-09-01', '2030-09-02', '2030-09-03', '2030-09-04', '2030-09-05'];
  // Expliciet codeplan (dag × chauffeur): dienstcodes met 3/2/1 tijdblokken,
  // 'V' = verlofcode (absence), '' = vrije dag (lege cel).
  const CODES: string[][] = [
    ['2101', '2102', '2103', 'V',    '',     '2103'],
    ['2102', '2101', 'V',    '2103', '2103', ''    ],
    ['2103', '',     '2101', '2102', 'V',    '2103'],
    ['V',    '2103', '2102', '2101', '2103', ''    ],
    ['2101', '2103', '',     'V',    '2102', '2103'],
  ];
  const SEGMENTEN: Record<string, number> = { 2101: 3, 2102: 2, 2103: 1 };
  const verwachteShifts = CODES.flat().reduce((n, c) => n + (SEGMENTEN[c] ?? 0), 0);
  const verwachteAbsences = CODES.flat().filter((c) => c === 'V').length;

  const seedKeten = () => {
    mem.users.push(...CHAUFFEURS.map((name, i) => ({ id: String(10 + i), name, email: `t${i}@vhb.be`, role: 'chauffeur', isActive: true })));
    mem.services = [
      { id: 'g1', serviceNumber: '2101', startTime: '06:15', endTime: '09:05', startTime2: '12:10', endTime2: '14:30', startTime3: '16:00', endTime3: '18:45', loopnr: '4500', loopnr2: '4611', loopnr3: '4702' },
      { id: 'g2', serviceNumber: '2102', startTime: '07:00', endTime: '10:00', startTime2: '15:00', endTime2: '19:00', loopnr: '4510', loopnr2: '4620' },
      { id: 'g3', serviceNumber: '2103', startTime: '05:30', endTime: '13:30', loopnr: '4520' },
    ];
    mem.planningCodes = [
      { code: 'V', category: 'leave', description: 'Verlof', countsAsShift: false, isPaidAbsence: true, isDayOff: false },
    ];
    mem.leave = [];
    mem.swaps = [];
    mem.planning = [];
    mem.planningMatrix = [];
  };

  /** Structuurgetrouwe praktijk-tab: chauffeurs vóór "aantal", daarna het
   *  tellingen-blok dat elke naam nóg drie keer als kopje herhaalt (de bron
   *  van de 114 valse waarschuwingen op 25-08). */
  const goldenXlsxBase64 = async (opts: { extraKolomNaAantal?: string } = {}) => {
    const XLSX = await import('xlsx');
    const serial = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse('1899-12-30T00:00:00Z')) / 86400000);
    const herhaald = opts.extraKolomNaAantal ? [...CHAUFFEURS, opts.extraKolomNaAantal] : CHAUFFEURS;
    const header = ['datum', 'dagtype', ...CHAUFFEURS, 'aantal', ...herhaald, 'uur', ...herhaald, '', ...herhaald];
    const rows: unknown[][] = [header];
    DAGEN.forEach((iso, dag) => {
      const codes = CODES[dag];
      const aantal = codes.filter((c) => /^\d+$/.test(c)).length;
      const tellingen = herhaald.map((_, i) => (codes[i] ? 1 : 0));
      rows.push([serial(iso), 'W', ...codes, aantal, ...tellingen, '', ...tellingen, '', ...tellingen]);
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'praktijk');
    return (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
  };

  const importeer = async (base64: string) =>
    api('POST', '/api/planning-matrix/import', { token: 'tok-planner', body: { periode: HEEL_BESTAND, xlsxBase64: base64, filename: 'golden.xlsx' } });

  it('bouwt de volledige planning uit de golden Excel: segmenten, afwezigheden, historiek, herstelpunt', async () => {
    seedKeten();
    const res = await importeer(await goldenXlsxBase64());
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      success: true,
      importedDays: 5,
      generatedShifts: verwachteShifts,
      skippedAbsences: verwachteAbsences,
      unknownCodes: [],
      unmatchedDrivers: [],
      servicesWithoutSegments: [],
      startDate: '2030-09-01',
      endDate: '2030-09-05',
    });
    // Het tellingen-blok ná "aantal" geeft géén valse waarschuwingen
    // (regressie 25-08: 114 × "kolom ná aantal" op de chauffeurskopjes).
    expect(res.json.parserWaarschuwingen ?? []).toEqual([]);

    // Matrix: 5 dagen, alleen de niet-lege codes per dag.
    expect(mem.planningMatrix).toHaveLength(5);
    expect(mem.planningMatrix[0].assignments).toEqual({
      'Testman Aa': '2101', 'Testman Ab': '2102', 'Testman Ac': '2103', 'Testman Ad': 'V', 'Testman Af': '2103',
    });

    // Planning: exact één rij per tijdblok. De gesplitste dienst 2101 van
    // Testman Aa op 01-09 = drie rijen met de juiste tijden én loopnummers.
    expect(mem.planning).toHaveLength(verwachteShifts);
    const aaDag1 = mem.planning
      .filter((r: any) => r.driverId === '10' && r.date === '2030-09-01')
      .sort((a: any, b: any) => a.startTime.localeCompare(b.startTime));
    expect(aaDag1.map((r: any) => [r.line, r.startTime, r.endTime, r.loopnr])).toEqual([
      ['2101', '06:15', '09:05', '4500'],
      ['2101', '12:10', '14:30', '4611'],
      ['2101', '16:00', '18:45', '4702'],
    ]);
    // De verlofcode levert géén planning-rij op (Testman Ad op 01-09).
    expect(mem.planning.some((r: any) => r.driverId === '13' && r.date === '2030-09-01')).toBe(false);

    // Historiek + herstelpunt: één entry met werkend snapshot-pad.
    expect(mem.importHistory).toHaveLength(1);
    expect(mem.importHistory[0]).toMatchObject({ importedDays: 5, generatedShifts: verwachteShifts, filename: 'golden.xlsx' });
    expect(mem.importHistory[0].snapshotPath).toBeTruthy();
    expect(mem.snapshots[mem.importHistory[0].snapshotPath]).toBeTruthy();
  });

  it('waarschuwt over een échte chauffeurskolom ná "aantal" (maar blokkeert niet)', async () => {
    seedKeten();
    // 'Testman Nieuw' bestaat als gebruiker maar staat alléén ná "aantal" —
    // vóór de waarschuwing (#386) viel zo'n chauffeur geruisloos uit de import.
    mem.users.push({ id: '20', name: 'Testman Nieuw', email: 'nieuw@vhb.be', role: 'chauffeur', isActive: true });
    const res = await importeer(await goldenXlsxBase64({ extraKolomNaAantal: 'Testman Nieuw' }));
    expect(res.status).toBe(200);
    const waarschuwingen: string[] = res.json.parserWaarschuwingen ?? [];
    expect(waarschuwingen.length).toBeGreaterThan(0);
    // …en élke waarschuwing gaat over de echte nieuwe kolom: de herhaalde
    // kopjes van de bestaande chauffeurs in het tellingen-blok blijven stil
    // (regressie 25-08: 114 valse meldingen).
    expect(waarschuwingen.every((w) => w.includes('Testman Nieuw') && w.includes('aantal'))).toBe(true);
  });

  it('herimport voert een goedgekeurde 1-op-1-ruil opnieuw door, beide benen', async () => {
    seedKeten();
    await importeer(await goldenXlsxBase64());
    // Aa (10) geeft zijn 2101 van 01-09 aan Ab (11) en neemt Ab's 2102 die
    // dag terug. De Excel weet hier niets van — de replay moet het doen.
    mem.swaps.push({
      id: 'gs-1', shiftId: 'x', requesterId: '10', targetDriverId: '11', status: 'approved',
      reason: '', createdAt: '2030-08-20T08:00:00Z', decidedAt: '2030-08-21T08:00:00Z',
      shiftDate: '2030-09-01', shiftLine: '2101', returnDate: '2030-09-01', returnCode: '2102',
    });
    const res = await importeer(await goldenXlsxBase64());
    expect(res.status).toBe(200);
    // Heen: alle DRIE de segmenten van 2101/01-09 staan op Ab…
    const heen = mem.planning.filter((r: any) => r.date === '2030-09-01' && r.line === '2101');
    expect(heen).toHaveLength(3);
    expect(heen.every((r: any) => r.driverId === '11')).toBe(true);
    // …en terug: beide segmenten van 2102/01-09 op Aa (regressie: het
    // terugruil-been verdween bij herimport — controle-ronde 27-08, nr. 8).
    const terug = mem.planning.filter((r: any) => r.date === '2030-09-01' && r.line === '2102');
    expect(terug).toHaveLength(2);
    expect(terug.every((r: any) => r.driverId === '10')).toBe(true);
    // De rest van de dag is onaangeraakt.
    expect(mem.planning.filter((r: any) => r.date === '2030-09-01' && r.line === '2103').every((r: any) => ['12', '15'].includes(r.driverId))).toBe(true);
  });

  it('herimport met verlof dat intussen is goedgekeurd blokkeert met het juiste onderscheid', async () => {
    seedKeten();
    await importeer(await goldenXlsxBase64());
    // Ná de eerste import keurt de planner verlof goed voor Testman Ab op
    // 02-09 — een conflict dat wél in de Excel zit (Ab staat daar op 2101).
    mem.leave = [
      { id: 'gl-1', userId: '11', startDate: '2030-09-02', endDate: '2030-09-02', type: 'betaald_verlof', status: 'approved', comment: '', createdAt: '2030-08-25T08:00:00Z', decidedAt: '2030-08-26T08:00:00Z' },
    ];
    const res = await importeer(await goldenXlsxBase64());
    expect(res.status).toBe(400);
    expect(res.json.blocked).toBe(true);
    expect(res.json.matrixVerlofConflicts).toHaveLength(1);
    expect(res.json.matrixVerlofConflicts[0]).toMatchObject({ driverName: 'Testman Ab', date: '2030-09-02', serviceNumber: '2101' });
    expect(res.json.ruilVerlofConflicts).toHaveLength(0);
    // De bestaande planning is NIET vervangen door de geweigerde import.
    expect(mem.planning).toHaveLength(verwachteShifts);
  });
});

describe('per-record API (PUT / POST one / DELETE), gebruikers, omleidingen, updates', () => {
  const REV = 'x-record-revision';
  const COLL = 'x-collection-revision';
  const revVan = async (pad: string, token: string, id: string): Promise<string> => {
    const res = await api('GET', pad, { token });
    expect(res.status).toBe(200);
    const rec = res.json.find((r: any) => String(r.id) === id);
    expect(rec?._rev).toBeTruthy();
    return rec._rev as string;
  };

  describe('gebruikers', () => {
    it('GET /api/users geeft per record een stabiele _rev die niet meebeweegt met een login', async () => {
      const a = await revVan('/api/users', 'tok-admin', '3');
      mem.users = mem.users.map((u: any) => (u.id === '3' ? { ...u, lastLogin: '2026-09-03T08:00:00Z', activeSessions: 1 } : u));
      expect(await revVan('/api/users', 'tok-admin', '3')).toBe(a);
      mem.users = mem.users.map((u: any) => (u.id === '3' ? { ...u, phone: '0470 11 22 33' } : u));
      expect(await revVan('/api/users', 'tok-admin', '3')).not.toBe(a);
    });

    it('PUT /api/users/:id met de juiste revisie slaat op, logt per gebruiker en geeft het canonieke record + nieuwe _rev terug', async () => {
      const rev = await revVan('/api/users', 'tok-admin', '3');
      const res = await api('PUT', '/api/users/3', { token: 'tok-admin', body: { ...mem.users[2], phone: '0470 99 88 77' }, headers: { [REV]: rev } });
      expect(res.status).toBe(200);
      expect(res.json.user.phone).toBe('0470 99 88 77');
      expect(res.json.user._rev).toBeTruthy();
      expect(res.json.user._rev).not.toBe(rev);
      expect(res.headers.get(COLL)).toBeTruthy();
      expect(mem.users.find((u: any) => u.id === '3')?.phone).toBe('0470 99 88 77');
      expect(mem.users).toHaveLength(4);
      expect(mem.activity.find((a) => a.action === 'Gebruiker gewijzigd' && a.entityId === '3')).toBeTruthy();
      // Geen collectie-samenvatting ("N gebruikers verwerkt") bij een per-record-save.
      expect(mem.activity.find((a) => a.action === 'Gebruikers opgeslagen')).toBeFalsy();
    });

    it('PUT met een verouderde revisie geeft 409 mét het actuele record en wijzigt niets', async () => {
      const rev = await revVan('/api/users', 'tok-admin', '3');
      // Collega wijzigt intussen de naam.
      mem.users = mem.users.map((u: any) => (u.id === '3' ? { ...u, name: 'Chauffeur A (collega)' } : u));
      const res = await api('PUT', '/api/users/3', { token: 'tok-admin', body: { ...mem.users[2], phone: '0470 00 00 00' }, headers: { [REV]: rev } });
      expect(res.status).toBe(409);
      expect(res.json.conflict).toBe('record');
      expect(res.json.record.name).toBe('Chauffeur A (collega)');
      expect(res.json.record._rev).toBeTruthy();
      expect(mem.users.find((u: any) => u.id === '3')?.phone).toBeUndefined();
    });

    it('PUT zonder revisie-header → 400; onbekend id → 404; planner → 403', async () => {
      const zonder = await api('PUT', '/api/users/3', { token: 'tok-admin', body: { ...mem.users[2] } });
      expect(zonder.status).toBe(400);
      const weg = await api('PUT', '/api/users/bestaat-niet', { token: 'tok-admin', body: { name: 'X' }, headers: { [REV]: 'x' } });
      expect(weg.status).toBe(404);
      const planner = await api('PUT', '/api/users/3', { token: 'tok-planner', body: { ...mem.users[2] }, headers: { [REV]: 'x' } });
      expect(planner.status).toBe(403);
    });

    it('PUT handhaaft het wachtwoordminimum en de laatste-admin-regel', async () => {
      const rev3 = await revVan('/api/users', 'tok-admin', '3');
      const kort = await api('PUT', '/api/users/3', { token: 'tok-admin', body: { ...mem.users[2], password: 'kort' }, headers: { [REV]: rev3 } });
      expect(kort.status).toBe(400);
      const rev1 = await revVan('/api/users', 'tok-admin', '1');
      const degradeer = await api('PUT', '/api/users/1', { token: 'tok-admin', body: { ...mem.users[0], role: 'chauffeur' }, headers: { [REV]: rev1 } });
      expect(degradeer.status).toBe(400);
      expect(mem.users.find((u: any) => u.id === '1')?.role).toBe('admin');
    });

    it('POST /api/users/one maakt één gebruiker aan (201) en stuurt de welkomstmail', async () => {
      const res = await api('POST', '/api/users/one', { token: 'tok-admin', body: { id: 'n-1', name: 'Nieuwe Collega', role: 'chauffeur', employeeId: 'VHB-9', email: 'nieuw@vhb.be', password: 'tijdelijk-wachtwoord' } });
      expect(res.status).toBe(201);
      expect(res.json.user.id).toBe('n-1');
      expect(res.json.user._rev).toBeTruthy();
      expect(mem.users).toHaveLength(5);
      expect(mem.emailsSent.find((m) => m.context === 'welcome:nieuw@vhb.be')).toBeTruthy();
      expect(mem.activity.find((a) => a.action === 'Gebruiker toegevoegd' && a.entityId === 'n-1')).toBeTruthy();
      // Zelfde id nog eens → 409, en een bezet e-mailadres → 409.
      expect((await api('POST', '/api/users/one', { token: 'tok-admin', body: { id: 'n-1', name: 'Dubbel' } })).status).toBe(409);
      expect((await api('POST', '/api/users/one', { token: 'tok-admin', body: { name: 'Dubbel', email: 'A@vhb.be' } })).status).toBe(409);
    });

    it('e-mailadres dat in Auth al bij een ánder account hoort → 409 (conflict: email), niets herkoppeld (controle 05-09, nr. 29)', async () => {
      mem.authEmailBezet = 'vreemd@vhb.be';
      const rev = await revVan('/api/users', 'tok-admin', '3');
      const put = await api('PUT', '/api/users/3', { token: 'tok-admin', body: { ...mem.users[2], email: 'Vreemd@vhb.be' }, headers: { [REV]: rev } });
      expect(put.status).toBe(409);
      expect(put.json.conflict).toBe('email');
      expect(put.json.error).toMatch(/al in gebruik bij een ander account/);
      expect(mem.users[2].email).toBe('a@vhb.be');
      const post = await api('POST', '/api/users/one', { token: 'tok-admin', body: { name: 'Nieuw', role: 'chauffeur', email: 'vreemd@vhb.be' } });
      expect(post.status).toBe(409);
      expect(post.json.conflict).toBe('email');
      expect(mem.users).toHaveLength(4);
      // Collectie-POST: zelfde 409 i.p.v. een 500.
      const bulk = await api('POST', '/api/users', { token: 'tok-admin', body: mem.users.map((u: any) => (u.id === '4' ? { ...u, email: 'vreemd@vhb.be' } : u)) });
      expect(bulk.status).toBe(409);
      expect(bulk.json.conflict).toBe('email');
    });

    it('POST /api/users/one weigert een kort wachtwoord (400) en een lijst (400)', async () => {
      expect((await api('POST', '/api/users/one', { token: 'tok-admin', body: { name: 'X', email: 'x@vhb.be', password: 'kort' } })).status).toBe(400);
      expect((await api('POST', '/api/users/one', { token: 'tok-admin', body: [{ name: 'X' }] })).status).toBe(400);
    });

    it('DELETE /api/users/:id verwijdert de gebruiker en ruimt zijn documenten op', async () => {
      mem.documents = [
        { id: 'd1', userId: '3', filename: 'a.pdf', storagePath: '3/a', uploadedAt: '2026-07-01T00:00:00Z' },
        { id: 'd2', userId: '4', filename: 'b.pdf', storagePath: '4/b', uploadedAt: '2026-07-01T00:00:00Z' },
      ];
      const rev = await revVan('/api/users', 'tok-admin', '3');
      const res = await api('DELETE', '/api/users/3', { token: 'tok-admin', headers: { [REV]: rev } });
      expect(res.status).toBe(200);
      expect(mem.users.map((u: any) => u.id)).toEqual(['1', '2', '4']);
      expect(mem.documents.map((d: any) => d.id)).toEqual(['d2']);
      expect(mem.activity.find((a) => a.action === 'Gebruiker verwijderd' && a.entityId === '3')).toBeTruthy();
      expect(mem.activity.find((a) => a.action === 'Documenten opgeruimd' && a.entityId === '3')).toBeTruthy();
    });

    it('DELETE: jezelf → 403 (ook met juiste revisie), verouderde revisie → 409, niets verwijderd', async () => {
      const revZelf = await revVan('/api/users', 'tok-admin', '1');
      expect((await api('DELETE', '/api/users/1', { token: 'tok-admin', headers: { [REV]: revZelf } })).status).toBe(403);
      const stale = await api('DELETE', '/api/users/3', { token: 'tok-admin', headers: { [REV]: 'oud' } });
      expect(stale.status).toBe(409);
      expect(stale.json.record.id).toBe('3');
      expect(mem.users).toHaveLength(4);
      // (De laatste-admin-regel op DELETE deelt laatsteAdminVerdwijnt met PUT — daar getest.)
    });
  });

  describe('omleidingen', () => {
    beforeEach(() => {
      mem.diversions = [
        { id: 'o-1', line: '12', title: 'Werken N70', description: 'Omrijden via …', startDate: '2026-07-01', endDate: '2026-07-31' },
        { id: 'o-2', line: '14', title: 'Kermis', description: 'Centrum afgesloten', startDate: '2026-08-01' },
      ];
    });

    it('GET geeft _rev per omleiding; POST one (201) logt en geeft het record terug', async () => {
      expect(await revVan('/api/diversions', 'tok-planner', 'o-1')).toBeTruthy();
      const res = await api('POST', '/api/diversions/one', { token: 'tok-planner', body: { line: '1', title: 'Nieuwe omleiding', description: 'x', startDate: '2026-09-10' } });
      expect(res.status).toBe(201);
      expect(res.json.diversion.title).toBe('Nieuwe omleiding');
      expect(res.json.diversion.id).toBeTruthy();
      expect(res.json.diversion._rev).toBeTruthy();
      expect(mem.diversions).toHaveLength(3);
      expect(mem.activity.find((a) => a.action === 'Omleiding toegevoegd')).toBeTruthy();
      expect(mem.activity.find((a) => a.action === 'Omleidingen opgeslagen')).toBeFalsy();
    });

    it('POST one pusht "Nieuwe omleiding" naar de actieve chauffeurs (niet naar staf), soort omleiding, naar /omleidingen/<id>', async () => {
      mem.users = [...mem.users, { id: '9', name: 'Gepauzeerde Chauffeur', email: 'pauze@vhb.be', role: 'chauffeur', isActive: false }];
      const res = await api('POST', '/api/diversions/one', { token: 'tok-planner', body: { line: '12', title: 'Werken Stationsstraat', description: 'x', startDate: '2026-09-10', endDate: '2026-09-20' } });
      expect(res.status).toBe(201);
      const pushes = mem.pushesSent.filter((p) => p.payload.title === 'Nieuwe omleiding');
      expect(pushes).toHaveLength(1);
      expect(pushes[0].userIds.sort()).toEqual(['3', '4']); // de twee actieve chauffeurs, geen admin, planner of gepauzeerd account
      expect(pushes[0].payload.soort).toBe('omleiding');
      // Titel, lijn en periode in dd/mm/jjjj, nooit ISO.
      expect(pushes[0].payload.body).toBe('Werken Stationsstraat (lijn 12), 10/09/2026 t/m 20/09/2026');
      expect(pushes[0].payload.url).toBe(`/omleidingen/${encodeURIComponent(res.json.diversion.id)}`);
    });

    it('een nieuwe omleiding via de lijst-POST pusht ook; wijzigen en verwijderen pushen niet', async () => {
      const nieuw = { id: 'o-3', line: 'Alle', title: 'Wegenwerken ring', description: 'x', startDate: '2026-10-01' };
      const bulk = await api('POST', '/api/diversions', { token: 'tok-admin', body: [...mem.diversions, nieuw] });
      expect(bulk.status).toBe(200);
      const push = mem.pushesSent.find((p) => p.payload.title === 'Nieuwe omleiding');
      expect(push?.userIds.sort()).toEqual(['3', '4']);
      expect(push?.payload.body).toBe('Wegenwerken ring (alle lijnen), 01/10/2026');
      expect(push?.payload.url).toBe('/omleidingen/o-3');

      mem.pushesSent = [];
      const rev = await revVan('/api/diversions', 'tok-planner', 'o-1');
      const put = await api('PUT', '/api/diversions/o-1', { token: 'tok-planner', body: { ...mem.diversions[0], endDate: '2026-08-15' }, headers: { [REV]: rev } });
      expect(put.status).toBe(200);
      expect(mem.pushesSent).toEqual([]);

      const revWeg = await revVan('/api/diversions', 'tok-planner', 'o-2');
      expect((await api('DELETE', '/api/diversions/o-2', { token: 'tok-planner', headers: { [REV]: revWeg } })).status).toBe(200);
      expect(mem.pushesSent).toEqual([]);
    });

    it('herstel na "Ongedaan maken" (X-Herstel: 1) logt "hersteld" en pusht niet', async () => {
      const res = await api('POST', '/api/diversions/one', { token: 'tok-planner', headers: { 'X-Herstel': '1' }, body: { id: 'o-2', line: '14', title: 'Kermis', description: 'Centrum afgesloten', startDate: '2026-08-01' } });
      // o-2 bestaat nog: eerst weg, dan terug.
      expect(res.status).toBe(409);
      const rev = await revVan('/api/diversions', 'tok-planner', 'o-2');
      expect((await api('DELETE', '/api/diversions/o-2', { token: 'tok-planner', headers: { [REV]: rev } })).status).toBe(200);
      const terug = await api('POST', '/api/diversions/one', { token: 'tok-planner', headers: { 'X-Herstel': '1' }, body: { id: 'o-2', line: '14', title: 'Kermis', description: 'Centrum afgesloten', startDate: '2026-08-01' } });
      expect(terug.status).toBe(201);
      expect(mem.activity.find((a) => a.action === 'Omleiding hersteld' && a.entityId === 'o-2')).toBeTruthy();
      expect(mem.pushesSent.filter((p) => p.payload.title === 'Nieuwe omleiding')).toEqual([]);
    });

    it('bijlagen komen uit Storage, nooit van de client: een meegestuurde lijst of oude pdfUrl wordt genegeerd bij POST one, PUT, bulk én GET (controle 05-09, nr. 28)', async () => {
      const nep = [{ slot: 1, filename: 'nep.pdf' }];
      const extern = 'https://kwaad.example/nep.pdf';
      const post = await api('POST', '/api/diversions/one', { token: 'tok-planner', body: { line: '1', title: 'Met lijst', description: 'x', startDate: '2026-09-10', bijlagen: nep, pdfUrl: extern } });
      expect(post.status).toBe(201);
      expect(post.json.diversion.bijlagen).toBeUndefined();
      expect(post.json.diversion.pdfUrl).toBeUndefined();
      const nieuw = mem.diversions.find((d: any) => d.id === post.json.diversion.id);
      expect(nieuw.bijlagen).toBeUndefined();
      expect(nieuw.pdfUrl).toBeUndefined();

      // Wat er écht hangt blijft, wat de client meestuurt telt niet.
      mem.opslag.add('diversions/o-1-2.pdf');
      mem.diversions[0].bijlagen = [{ slot: 2, filename: 'echt.pdf', sizeBytes: 10 }];
      const rev = await revVan('/api/diversions', 'tok-planner', 'o-1');
      const put = await api('PUT', '/api/diversions/o-1', { token: 'tok-planner', body: { ...mem.diversions[0], bijlagen: nep, pdfUrl: extern }, headers: { [REV]: rev } });
      expect(put.status).toBe(200);
      expect(put.json.diversion.bijlagen).toEqual([{ slot: 2, filename: 'echt.pdf', sizeBytes: 10, url: 'https://opslag.test/diversions/o-1-2.pdf?sig=test' }]);
      expect(mem.diversions.find((d: any) => d.id === 'o-1').bijlagen).toEqual([{ slot: 2, filename: 'echt.pdf', sizeBytes: 10 }]);

      const bulk = await api('POST', '/api/diversions', { token: 'tok-planner', body: mem.diversions.map((d: any) => ({ ...d, bijlagen: nep, pdfUrl: extern })) });
      expect(bulk.status).toBe(200);
      expect(mem.diversions.find((d: any) => d.id === 'o-1').bijlagen).toEqual([{ slot: 2, filename: 'echt.pdf', sizeBytes: 10 }]);
      expect(mem.diversions.filter((d: any) => d.id !== 'o-1').every((d: any) => d.bijlagen === undefined && d.pdfUrl === undefined)).toBe(true);

      // Een oude rij met een rauwe marker maar zonder bestand: niets, en de
      // marker zelf verlaat de server nooit.
      mem.diversions[1].pdfUrl = 'https://oud.example/publiek.pdf';
      const get = await api('GET', '/api/diversions', { token: 'tok-a' });
      expect(get.status).toBe(200);
      const o2 = get.json.find((d: any) => d.id === 'o-2');
      expect(o2.pdfUrl).toBeUndefined();
      expect(o2.bijlagen).toBeUndefined();
    });

    it('POST one valideert titel en datums (400) en weigert chauffeurs (403)', async () => {
      expect((await api('POST', '/api/diversions/one', { token: 'tok-planner', body: { line: '1', title: '', startDate: '2026-09-10' } })).status).toBe(400);
      expect((await api('POST', '/api/diversions/one', { token: 'tok-planner', body: { line: '1', title: 'X', startDate: '10/09/2026' } })).status).toBe(400);
      expect((await api('POST', '/api/diversions/one', { token: 'tok-a', body: { line: '1', title: 'X', startDate: '2026-09-10' } })).status).toBe(403);
    });

    it('PUT met juiste revisie slaat op; verouderde revisie → 409 met actueel record', async () => {
      const rev = await revVan('/api/diversions', 'tok-planner', 'o-1');
      const ok = await api('PUT', '/api/diversions/o-1', { token: 'tok-planner', body: { ...mem.diversions[0], endDate: '2026-08-15' }, headers: { [REV]: rev } });
      expect(ok.status).toBe(200);
      expect(ok.json.diversion.endDate).toBe('2026-08-15');
      expect(ok.json.diversion._rev).not.toBe(rev);
      expect(mem.diversions.find((d: any) => d.id === 'o-1')?.endDate).toBe('2026-08-15');
      expect(mem.activity.find((a) => a.action === 'Omleiding gewijzigd' && a.entityId === 'o-1')).toBeTruthy();
      // De oude revisie is nu verouderd.
      const stale = await api('PUT', '/api/diversions/o-1', { token: 'tok-admin', body: { ...mem.diversions[0], endDate: '2026-08-20' }, headers: { [REV]: rev } });
      expect(stale.status).toBe(409);
      expect(stale.json.conflict).toBe('record');
      expect(stale.json.record.endDate).toBe('2026-08-15');
      expect(mem.diversions.find((d: any) => d.id === 'o-1')?.endDate).toBe('2026-08-15');
    });

    it('DELETE verwijdert met juiste revisie; zonder header 400, onbekend 404', async () => {
      const rev = await revVan('/api/diversions', 'tok-planner', 'o-2');
      expect((await api('DELETE', '/api/diversions/o-2', { token: 'tok-planner' })).status).toBe(400);
      expect((await api('DELETE', '/api/diversions/o-9', { token: 'tok-planner', headers: { [REV]: 'x' } })).status).toBe(404);
      const res = await api('DELETE', '/api/diversions/o-2', { token: 'tok-planner', headers: { [REV]: rev } });
      expect(res.status).toBe(200);
      expect(res.headers.get(COLL)).toBeTruthy();
      expect(mem.diversions.map((d: any) => d.id)).toEqual(['o-1']);
      expect(mem.activity.find((a) => a.action === 'Omleiding verwijderd' && a.entityId === 'o-2')).toBeTruthy();
    });
  });

  describe('updates', () => {
    it('POST one publiceert bovenaan (201), logt en pusht naar actieve chauffeurs', async () => {
      const res = await api('POST', '/api/updates/one', { token: 'tok-planner', body: { date: '2026-09-03', title: 'Nieuwe regeling', content: 'Vanaf maandag …', isUrgent: false } });
      expect(res.status).toBe(201);
      expect(res.json.update.title).toBe('Nieuwe regeling');
      expect(res.json.update._rev).toBeTruthy();
      expect(mem.updates).toHaveLength(7);
      expect(mem.updates[0].title).toBe('Nieuwe regeling');
      expect(mem.activity.find((a) => a.action === 'Update toegevoegd')).toBeTruthy();
      const push = mem.pushesSent.find((p) => p.payload.title === 'Nieuwe update');
      expect(push?.userIds.sort()).toEqual(['3', '4']);
      // Naar het bericht zelf (golf 3, punt 13): /updates/<id>, niet het scherm.
      expect(push?.payload.url).toBe(`/updates/${encodeURIComponent(res.json.update.id)}`);
    });

    it('POST one valideert titel/inhoud (400) en weigert chauffeurs (403)', async () => {
      expect((await api('POST', '/api/updates/one', { token: 'tok-planner', body: { title: 'X', content: '' } })).status).toBe(400);
      expect((await api('POST', '/api/updates/one', { token: 'tok-a', body: { title: 'X', content: 'y' } })).status).toBe(403);
    });

    it('PUT met juiste revisie slaat op; twee-planners-race → de tweede krijgt 409', async () => {
      const rev = await revVan('/api/updates', 'tok-planner', 'u1');
      const revAdmin = await revVan('/api/updates', 'tok-admin', 'u1');
      expect(revAdmin).toBe(rev);
      const eerste = await api('PUT', '/api/updates/u1', { token: 'tok-planner', body: { ...mem.updates[0], title: 'Update 1 (planner)' }, headers: { [REV]: rev } });
      expect(eerste.status).toBe(200);
      expect(eerste.json.update.title).toBe('Update 1 (planner)');
      const tweede = await api('PUT', '/api/updates/u1', { token: 'tok-admin', body: { ...mem.updates[0], title: 'Update 1 (admin)' }, headers: { [REV]: revAdmin } });
      expect(tweede.status).toBe(409);
      expect(tweede.json.record.title).toBe('Update 1 (planner)');
      expect(mem.updates.find((u: any) => u.id === 'u1')?.title).toBe('Update 1 (planner)');
      expect(mem.activity.filter((a) => a.action === 'Update gewijzigd' && a.entityId === 'u1')).toHaveLength(1);
    });

    it('DELETE verwijdert één update en laat de rest staan', async () => {
      const rev = await revVan('/api/updates', 'tok-planner', 'u3');
      const res = await api('DELETE', '/api/updates/u3', { token: 'tok-planner', headers: { [REV]: rev } });
      expect(res.status).toBe(200);
      expect(mem.updates.map((u: any) => u.id)).toEqual(['u1', 'u2', 'u4', 'u5', 'u6']);
      expect(mem.activity.find((a) => a.action === 'Update verwijderd' && a.entityId === 'u3')).toBeTruthy();
      expect((await api('DELETE', '/api/updates/u3', { token: 'tok-planner', headers: { [REV]: rev } })).status).toBe(404);
    });
  });
});
