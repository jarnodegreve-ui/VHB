// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { api, invalidateUsersCache, mem } from './harnas';

// Een dienst die open staat omdat de chauffeur er niet is, staat nog op diens naam.
// Openstaande diensten toont wie dat is, en een admin zet hem vandaar over. Elke test
// neemt de id uit het antwoord van de dekking en stuurt net die mee naar de wissel: de
// dekking rekent met de Excel en de ruilen, de wissel met de planning en het bord, en die
// twee moeten het over de houder eens zijn.
const DAG = '2026-07-15'; // Een woensdag, een maand na de klok van het harnas.
const [ANNA, BERT, CELIA, DORA, EVI] = ['101', '102', '103', '104', '105'];
const NAMEN = { [ANNA]: 'Anna Voorbeeld', [BERT]: 'Bert Voorbeeld', [CELIA]: 'Celia Voorbeeld', [DORA]: 'Dora Vertrokken', [EVI]: 'Evi Voorbeeld' };
const KOLOMMEN = [ANNA, BERT, CELIA, EVI];
const naam = (id: string) => (NAMEN as Record<string, string>)[id];

/** Wie er in de Excel staat: Anna, Bert, Celia en Evi, in die volgorde. */
let excel: string[];
const zetExcel = (...codes: string[]) => {
  excel = codes;
  mem.planningMatrix = [{ id: 'm-dag', source_date: DAG, day_type: 'week', assignments: Object.fromEntries(KOLOMMEN.map((id, i) => [naam(id), codes[i]])), raw_row: '' }];
};
const rijen = (driverId: string, line: string) => (line === '2101'
  ? [['06:10', '09:15'], ['14:20', '17:30']]
  : [['07:00', '13:00']]).map(([startTime, endTime], i) => ({ id: `${DAG}-${line}-${i + 1}`, date: DAG, driverId, line, startTime, endTime }));
const weg = (userId: string, type = 'ziekte') => ({ id: `l-${userId}`, userId, startDate: DAG, endDate: DAG, type, status: 'approved', comment: '', createdAt: '2026-06-10T08:00:00Z', decidedAt: '2026-06-10T08:00:00Z' });
const overname = (requesterId: string, targetDriverId: string, shiftLine = '2101') => ({
  id: `s-${requesterId}-${targetDriverId}`, shiftId: `${DAG}-${shiftLine}-1`, requesterId, targetDriverId, status: 'approved', reason: 'Ruil', swapType: 'overname',
  createdAt: '2026-06-01T08:00:00Z', decidedAt: '2026-06-02T08:00:00Z', shiftDate: DAG, shiftLine,
});

const TERUG = 'Een admin draait eerst de wissel terug, in de Maandplanning bij de chauffeur die de dienst weggaf of via Dienstruil.';
const dag = async () => (await api('GET', `/api/coverage-gaps?from=${DAG}&to=${DAG}`, { token: 'tok-admin' })).json.days[0] as { missing: string[]; uitval?: Record<string, { id?: string; name: string; reason: string; vast?: string }> };
/** Zet een open dienst over zoals het scherm dat doet: met de id die de dekking gaf. */
const zetOver = async (code: string, toDriverId: string, token = 'tok-admin') => {
  const van = (await dag()).uitval?.[code.toLowerCase()];
  return api('POST', '/api/admin/shift-swap', { token, body: { date: DAG, line: code, fromDriverId: van?.id, toDriverId, reason: 'Afwezig' } });
};
const rijdt = (line: string) => [...new Set(mem.planning.filter((r) => r.date === DAG && r.line === line).map((r) => String(r.driverId)))];
const opBord = async (id: string) => (await api('GET', '/api/month-planning?month=2026-07', { token: 'tok-admin' })).json.cells[id]?.[DAG];
/** Leest dezelfde Excel opnieuw in. */
const importeerOpnieuw = async () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['datum', 'dagtype', ...KOLOMMEN.map(naam), 'aantal'],
    [Date.parse(DAG) / 86400000 + 25569, 'week', ...excel, 1],
  ]), 'praktijk');
  const res = await api('POST', '/api/planning-matrix/import', { token: 'tok-admin', body: { xlsxBase64: XLSX.write(wb, { type: 'base64', bookType: 'xlsx' }), periode: { van: DAG, tot: DAG } } });
  expect([res.status, res.json.error]).toEqual([200, undefined]);
};

beforeEach(() => {
  mem.users = [
    ...mem.users.filter((u: any) => u.role !== 'chauffeur'),
    ...Object.entries(NAMEN).map(([id, name]) => ({ id, name, email: `${id}@voorbeeld.test`, role: 'chauffeur', isActive: id !== DORA })),
  ];
  invalidateUsersCache();
  mem.services = [
    { id: 'x', serviceNumber: '2101', startTime: '06:10', endTime: '09:15', startTime2: '14:20', endTime2: '17:30' },
    { id: 'y', serviceNumber: '2102', startTime: '07:00', endTime: '13:00' },
  ];
  mem.planningCodes = [
    { code: 'vrij', category: 'absence', description: 'Vrij', countsAsShift: false, isDayOff: true },
    { code: 'eek6', category: 'service', description: 'Schoolrit', countsAsShift: true },
  ];
  mem.periodeImportGetrouw = true;
  mem.coverageExpectations = { week: ['2101'] } as any;
  zetExcel('2101', 'vrij', 'vrij', 'vrij');
  mem.planning = rijen(ANNA, '2101');
  mem.leave = [];
  mem.swaps = [];
});

describe('een open dienst overzetten met wat de dekking teruggeeft', () => {
  it.each([['ziekte', 'ziek'], ['betaald_verlof', 'verlof'], ['klein_verlet', 'klein verlet']])('%s: de dekking zegt van wie, de dienst verdwijnt uit de lijst en een nieuwe import verandert dat niet', async (type, reason) => {
    mem.leave = [weg(ANNA, type)];
    expect(await dag()).toMatchObject({ missing: ['2101'], uitval: { '2101': { id: ANNA, name: 'Anna Voorbeeld', reason } } });

    expect((await zetOver('2101', CELIA)).status).toBe(200);
    expect(await dag()).toMatchObject({ missing: [] });
    expect((await dag()).uitval).toBeUndefined();
    expect(rijdt('2101')).toEqual([CELIA]);
    // Beide chauffeurs krijgen een melding, en geen van de twee leest waarom Anna er niet is.
    expect(mem.pushesSent.at(-1)!.userIds).toEqual([ANNA, CELIA]);
    expect(mem.pushesSent.at(-1)!.payload.body).toBe('Dienst 2101 op 15/07/2026 is overgezet van Anna Voorbeeld naar Celia Voorbeeld. Reden: Afwezig.');

    await importeerOpnieuw();
    expect(rijdt('2101')).toEqual([CELIA]);
    expect(await dag()).toMatchObject({ missing: [] });
  });

  it('een dienst die al eerder overgezet was: de houder van nu telt, niet de naam in de Excel', async () => {
    mem.swaps = [overname(ANNA, BERT)];
    mem.planning = rijen(BERT, '2101');
    mem.leave = [weg(ANNA), weg(BERT)];
    expect((await dag()).uitval).toEqual({ '2101': { id: BERT, name: 'Bert Voorbeeld', reason: 'ziek' } });
    expect((await zetOver('2101', CELIA)).status).toBe(200);
    expect(await dag()).toMatchObject({ missing: [] });
    await importeerOpnieuw();
    expect(rijdt('2101')).toEqual([CELIA]);
    expect(await dag()).toMatchObject({ missing: [] });
  });

  it('nam iemand van de planning de dienst over en is die er zelf niet, dan staat er die naam', async () => {
    mem.swaps = [overname(ANNA, '2')];
    mem.planning = rijen('2', '2101');
    mem.leave = [weg('2', 'betaald_verlof')];
    expect((await dag()).uitval).toEqual({ '2101': { id: '2', name: 'Pieter Planner', reason: 'verlof' } });
    expect((await zetOver('2101', CELIA)).status).toBe(200);
    expect(rijdt('2101')).toEqual([CELIA]);
    expect(await dag()).toMatchObject({ missing: [] });
  });

  it('iemand uit dienst: de dienst gaat rechtstreeks over', async () => {
    mem.swaps = [overname(ANNA, DORA)];
    mem.planning = rijen(DORA, '2101');
    expect((await dag()).uitval).toEqual({ '2101': { id: DORA, name: 'Dora Vertrokken', reason: 'uit dienst' } });
    expect((await zetOver('2101', CELIA)).status).toBe(200);
    expect(await dag()).toMatchObject({ missing: [] });
    await importeerOpnieuw();
    expect(rijdt('2101')).toEqual([CELIA]);
    expect(await dag()).toMatchObject({ missing: [] });
  });

  it('een verwijderd account zit vast, overzetten kan niet; na het terugdraaien van die wissel is de dienst weer van wie hem gaf', async () => {
    mem.swaps = [overname(ANNA, '999')];
    mem.planning = rijen('999', '2101');
    expect((await dag()).uitval).toEqual({ '2101': { name: 'Onbekend', reason: 'account verwijderd', vast: TERUG } });
    // Zo staat het in de cel van Anna, waar een admin de wissel terugdraait.
    expect(await opBord(ANNA)).toMatchObject({ swapId: `s-${ANNA}-999` });
    expect((await api('PATCH', `/api/swaps/s-${ANNA}-999`, { token: 'tok-admin', body: { status: 'cancelled', ifStatus: 'approved' } })).status).toBe(200);
    expect(rijdt('2101')).toEqual([ANNA]);
    expect(await dag()).toMatchObject({ missing: [] });
    // Is Anna er zelf ook niet, dan kan de dienst van daar gewoon over.
    mem.leave = [weg(ANNA)];
    expect((await zetOver('2101', CELIA)).status).toBe(200);
    expect(rijdt('2101')).toEqual([CELIA]);
  });

  describe('een gewone dienst op naam van een afwezige, maar zonder rijen in de planning', () => {
    // Zo komt dat: bij het inlezen van de Excel had de dienst nog geen uren in het
    // dienstoverzicht, en die zijn er later bijgezet. Er is dan niets om over te zetten,
    // de dienst wordt gewoon toegewezen, ook door een planner.
    const wijsToe = (token: string, driverId = CELIA) => api('POST', '/api/planning/assign-service', { token, body: { date: DAG, serviceNumber: '2101', driverId } });
    beforeEach(() => { mem.planning = []; });

    it.each([['ziek', 'Anna Voorbeeld'], ['uit dienst', 'Dora Vertrokken']])('%s: de dekking noemt wie, zonder id en zonder slot', async (reason, name) => {
      if (reason === 'ziek') mem.leave = [weg(ANNA)];
      else mem.swaps = [overname(ANNA, DORA)];
      expect((await dag()).uitval).toEqual({ '2101': { name, reason } });
    });

    it.each(['tok-admin', 'tok-planner'])('toewijzen werkt (%s), en de dienst verdwijnt uit de lijst', async (token) => {
      mem.leave = [weg(ANNA)];
      expect((await wijsToe(token)).status).toBe(200);
      expect(rijdt('2101')).toEqual([CELIA]);
      expect(await dag()).toMatchObject({ missing: [] });
    });

    it('zijn er nog altijd geen uren, dan zegt de server dat', async () => {
      mem.leave = [weg(ANNA)];
      mem.services = mem.services.map((s: any) => (s.serviceNumber === '2101' ? { ...s, startTime: '', endTime: '', startTime2: '', endTime2: '' } : s));
      const res = await wijsToe('tok-admin');
      expect(res.status).toBe(400);
      expect(res.json.error).toContain('geen tijdsblokken');
    });
  });

  it('is de planning even niet te lezen, dan toont de dekking de open dienst toch, met wie, en zonder overzetten aan te bieden', async () => {
    mem.leave = [weg(ANNA)];
    mem.planningLezing = 'faalt';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(await dag()).toMatchObject({ missing: ['2101'], uitval: { '2101': { name: 'Anna Voorbeeld', reason: 'ziek' } } });
      expect((await dag()).uitval!['2101'].id).toBeUndefined();
      expect(warn.mock.calls.some((c) => String(c[0]).includes('[dekking]'))).toBe(true);
    } finally {
      warn.mockRestore();
    }
    // Wie dan toch toewijst, leest van de server wat er moet gebeuren.
    const res = await api('POST', '/api/planning/assign-service', { token: 'tok-admin', body: { date: DAG, serviceNumber: '2101', driverId: CELIA } });
    expect([res.status, res.json.error]).toEqual([409, 'Dienst 2101 op 15/07/2026 staat nog op naam van Anna Voorbeeld, die er dan niet is. Een admin kan hem overzetten in Openstaande diensten, vernieuw daar eerst de pagina.']);
  });

  it('een dienst op niemand heeft geen houder en wordt toegewezen zoals altijd', async () => {
    mem.coverageExpectations = { week: ['2101', '2102'] } as any;
    const { missing, uitval } = await dag();
    expect([missing, uitval]).toEqual([['2102'], undefined]);
    expect((await api('POST', '/api/planning/assign-service', { token: 'tok-planner', body: { date: DAG, serviceNumber: '2102', driverId: CELIA } })).status).toBe(200);
    expect(await dag()).toMatchObject({ missing: [] });
  });

  it('een schoolrit bestaat alleen als code: ook die gaat over, en blijft daar na een nieuwe import', async () => {
    mem.coverageExpectations = { week: ['EEK6'] } as any;
    zetExcel('EEK6', 'vrij', 'vrij', 'vrij');
    mem.planning = [];
    mem.leave = [weg(ANNA)];
    expect((await dag()).uitval).toEqual({ eek6: { id: ANNA, name: 'Anna Voorbeeld', reason: 'ziek' } });
    expect((await zetOver('EEK6', CELIA)).status).toBe(200);
    expect(await dag()).toMatchObject({ missing: [] });
    expect((await opBord(CELIA)).code).toBe('EEK6');
    await importeerOpnieuw();
    expect(await dag()).toMatchObject({ missing: [] });
    expect((await opBord(CELIA)).code).toBe('EEK6');
  });

  it('een schoolrit op naam van iemand uit dienst gaat niet rechtstreeks over: er wijzigt niets, en de wissel terugdraaien werkt wel', async () => {
    mem.coverageExpectations = { week: ['EEK6'] } as any;
    zetExcel('EEK6', 'vrij', 'vrij', 'vrij');
    mem.planning = [];
    mem.swaps = [overname(ANNA, DORA, 'EEK6')];
    // Wie uit dienst is, staat niet op het bord, en een schoolrit bestaat alleen daar: de
    // dienst zit vast en het scherm biedt niets aan. Ook met de id weigert de server het.
    expect((await dag()).uitval).toEqual({ eek6: { name: 'Dora Vertrokken', reason: 'uit dienst', vast: TERUG } });
    expect((await api('POST', '/api/admin/shift-swap', { token: 'tok-admin', body: { date: DAG, line: 'EEK6', fromDriverId: DORA, toDriverId: CELIA, reason: 'Afwezig' } })).status).toBe(409);
    expect(mem.swaps).toHaveLength(1);
    expect(await opBord(ANNA)).toMatchObject({ swapId: `s-${ANNA}-${DORA}` });
    expect((await api('PATCH', `/api/swaps/s-${ANNA}-${DORA}`, { token: 'tok-admin', body: { status: 'cancelled', ifStatus: 'approved' } })).status).toBe(200);
    expect(await dag()).toMatchObject({ missing: [] });
  });

  it('een hele dag, één voor één: wie de eerste kreeg, krijgt de tweede niet, en een planner mag geen van beide', async () => {
    mem.coverageExpectations = { week: ['2101', '2102'] } as any;
    zetExcel('2101', '2102', 'vrij', 'vrij');
    mem.planning = [...rijen(ANNA, '2101'), ...rijen(BERT, '2102')];
    mem.leave = [weg(ANNA), weg(BERT, 'betaald_verlof')];
    // Of er iets over te zetten is, leest de dekking uit de planning: hooguit één lezing per houder en maand.
    mem.planningMaandFilters = [];
    await api('GET', '/api/coverage-gaps?from=2026-07-01&to=2026-07-31', { token: 'tok-admin' });
    expect(mem.planningMaandFilters).toEqual(['2026-07', '2026-07']);
    expect((await zetOver('2101', CELIA, 'tok-planner')).status).toBe(403);
    expect(mem.swaps).toEqual([]);

    expect((await zetOver('2101', CELIA)).status).toBe(200);
    const dubbel = await zetOver('2102', CELIA);
    expect([dubbel.status, dubbel.json.error]).toEqual([409, 'Celia Voorbeeld rijdt op 15/07/2026 al dienst 2101, deze wissel zou een dubbele inplanning geven. Zet die dienst eerst weg, kies iemand anders, of wissel de twee diensten 1-op-1.']);
    expect(await dag()).toMatchObject({ missing: ['2102'], uitval: { '2102': { id: BERT } } });
    expect((await zetOver('2102', EVI)).status).toBe(200);
    expect(await dag()).toMatchObject({ missing: [] });
    expect([rijdt('2101'), rijdt('2102')]).toEqual([[CELIA], [EVI]]);
  });
});
