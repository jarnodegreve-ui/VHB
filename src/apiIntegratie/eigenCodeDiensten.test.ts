// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { api, mem } from './harnas';

const pad = '/api/planning/codediensten';
const dag = '2027-01-13';
const haal = (token = 'tok-a', id = '3') => api('GET', pad + '?driverId=' + id, { token });
const school = { date: dag, code: 'EEK6', label: 'Schoolrit' };
const overdracht = {
  id: 'ab', shiftId: 'school', requesterId: '3', targetDriverId: '4', swapType: 'overname',
  status: 'approved', shiftDate: dag, shiftLine: 'EEK6', decidedAt: '2027-01-04T09:00:00Z',
};
const rij = (source_date: string, a: string, b = 'vrij') => ({
  source_date, assignments: { 'Chauffeur A': a, 'Chauffeur B': b },
});
beforeEach(() => {
  mem.planningMatrix = [rij(dag, 'EEK6')];
  mem.swaps = [];
  mem.leave = [];
  mem.services = [{ serviceNumber: '2101', startTime: '08:00', endTime: '09:00' }];
  mem.planningCodes = ['EEK6', 'GAR', 'BUR', 'vrij', '2101'].map(code => ({
    code: code.toLowerCase(), category: code === 'vrij' ? 'absence' : 'service',
    description: code === 'EEK6' ? 'Schoolrit' : code,
  }));
});

describe('eigen codediensten op het rooster', () => {
  it('geeft alleen de eigen datum, code en omschrijving, ook in de eigen historiek', async () => {
    mem.planningMatrix.push(rij('2020-05-01', 'GAR', 'BUR'), rij('2020-05-02', 'vrij', 'EEK6'));
    expect(await haal()).toMatchObject({ status: 200, json: [{ date: '2020-05-01', code: 'GAR', label: 'GAR' }, school] });
    expect((await haal('tok-a', '4')).status).toBe(403);
    expect((await api('GET', pad, { token: 'tok-a' })).status).toBe(403);
    expect((await api('GET', pad)).status).toBe(401);
    expect((await haal('tok-planner', '2')).status).toBe(403);
  });

  it('volgt een keten in beslisvolgorde, ook als het eerste been geen eigen ruil van de ontvanger is', async () => {
    mem.users.push({ id: '7', name: 'Chauffeur C', role: 'chauffeur', isActive: true });
    mem.planningMatrix[0].assignments = { 'Chauffeur C': 'EEK6', 'Chauffeur A': 'vrij', 'Chauffeur B': 'vrij' };
    mem.swaps = [overdracht, { ...overdracht, id: 'ca', requesterId: '7', targetDriverId: '3',
      decidedAt: '2027-01-04T08:00:00Z', status: 'completed' }];
    expect((await haal()).json).toEqual([]);
    expect((await haal('tok-b', '4')).json).toEqual([school]);
    const bord = await api('GET', '/api/month-planning?month=2027-01', { token: 'tok-planner' });
    expect(bord.json.cells['4'][dag].codeDienst).toBe(true);
    expect(bord.json.cells['3'][dag].codeDienst).toBeUndefined();
  });

  it('toont een goedgekeurde overname tot de ontvanger afwezig is en lekt geen verborgen dienst', async () => {
    mem.swaps = [overdracht];
    const verlof = { userId: '4', startDate: dag, endDate: dag, type: 'betaald_verlof', status: 'pending' };
    mem.leave = [verlof];
    expect((await haal('tok-b', '4')).json).toEqual([school]);
    verlof.status = 'approved';
    expect((await haal('tok-b', '4')).json).toEqual([]);
    mem.leave.push({ ...verlof, type: 'ziekte' });
    expect((await haal('tok-b', '4')).json).toEqual([]);
    expect((await haal()).json).toEqual([]);
    const bord = await api('GET', '/api/month-planning?month=2027-01', { token: 'tok-admin' });
    expect(bord.json.cells['4'][dag]).toMatchObject({ code: 'ziek', hiddenService: 'EEK6' });
    expect(bord.json.cells['4'][dag].codeDienst).toBeUndefined();
  });

  it('gebruikt de dagversie, ook bij een dienst zonder uren, en negeert onbekend en vrij', async () => {
    mem.dienstregelingen = [{ id: 'v1', geldigVanaf: '2027-01-01' }, { id: 'v2', geldigVanaf: '2027-01-14' }];
    mem.services.push({ serviceNumber: 'EEK6', dienstregelingId: 'v2' });
    mem.planningMatrix.push(rij('2027-01-14', 'EEK6'), rij('2027-01-12', '2101'), rij('2027-01-15', '??'), rij('2027-01-16', 'vrij'));
    expect((await haal()).json).toEqual([school]);
  });
});
