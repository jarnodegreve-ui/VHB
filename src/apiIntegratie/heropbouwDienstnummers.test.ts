// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { dienstoverzichtToast } from '../lib/dienstoverzichtToast';
import { api, invalidateUsersCache, mem } from './harnas';

const dag = '2027-01-13';
const morgen = '2027-01-14';
const ruil = {
  id: 's1', shiftId: 'oud', requesterId: '3', targetDriverId: '4', status: 'approved', swapType: 'overname',
  shiftDate: dag, shiftLine: '2101', createdAt: '2027-01-04T09:10:00Z', decidedAt: '2027-01-04T09:30:00Z',
};
const rij = (a: string, b: string, c = 'vrij', datum = dag) => ({
  id: 'm-' + datum, source_date: datum, day_type: '23', raw_row: '',
  assignments: { 'Chauffeur A': a, 'Chauffeur B': b, 'Chauffeur C': c },
});
const bouw = (droog = false) => api('POST', '/api/planning/sync-from-matrix' + (droog ? '?droog=1' : ''), { token: 'tok-admin' });
const tijdenOpslaan = (extra = {}) => api('POST', '/api/services', {
  token: 'tok-planner', body: mem.services.map(s => s.serviceNumber === '2101' ? { ...s, startTime: '06:15', ...extra } : s),
});
const stand = () => structuredClone({
  rooster: mem.planning, matrix: mem.planningMatrix, aanvragen: mem.swaps, verlof: mem.leave, berichten: mem.meldingen,
  wachtrij: mem.appSettings.rooster_melding_wachtrij, pushes: mem.pushesSent, historiek: mem.importHistory, kopie: mem.snapshots,
});

beforeEach(() => {
  mem.users.push({ id: '7', name: 'Chauffeur C', email: 'c@vhb.invalid', role: 'chauffeur', isActive: true });
  invalidateUsersCache();
  mem.planningCodes = [{ code: 'vrij', category: 'absence', description: 'Geen dienst', countsAsShift: false, isPaidAbsence: false, isDayOff: true }];
  mem.services = [
    { id: 'x', serviceNumber: '2101', startTime: '06:10', endTime: '09:15', startTime2: '14:20', endTime2: '17:30' },
    { id: 'y', serviceNumber: '2102', startTime: '19:00', endTime: '22:10' },
    { id: 'z', serviceNumber: '2304', startTime: '07:00', endTime: '13:00' },
  ];
  mem.planningMatrix = [rij('2101', '2102')];
  mem.swaps = [{ ...ruil }];
});

describe('heropbouw controleert de eindverdeling na de laatste ruil', () => {
  it('stopt bij herhaalde tijdvakken in het voorbeeld, bij bevestiging en bij automatische heropbouw', async () => {
    mem.planningMatrix = [rij('2101', '2101')];
    const voor = stand();
    for (const droog of [true, false]) {
      const res = await bouw(droog);
      expect(res.status).toBe(400);
      expect(res.json.blocked).toBe(true);
      expect(res.json.error).toMatch(/Chauffeur B.*13\/01\/2027.*2101.*06:10.*09:15.*dubbel/);
      expect(res.json.plan).toBeUndefined();
      expect(stand()).toEqual(voor);
    }
    const auto = await tijdenOpslaan();
    expect(auto.json.planning).toMatchObject({ status: 'geblokkeerd', reden: 'dubbele-diensten' });
    expect(auto.json.planning.melding).toMatch(/Chauffeur B.*2101.*06:15.*09:15.*dubbel/);
    expect(stand()).toEqual(voor);
  });

  it.each(['approved', 'completed'])('blokkeert voorbeeld én rechtstreekse opbouw zonder overlap (%s)', async status => {
    mem.swaps[0].status = status;
    const voor = stand();
    const log = structuredClone(mem.activity);
    for (const droog of [true, false]) {
      const res = await bouw(droog);
      expect(res.status).toBe(400);
      expect(res.json).toMatchObject({ blocked: true, unknownCodes: [], unmatchedDrivers: [] });
      expect(res.json.plan).toBeUndefined();
      expect(res.json.error).toContain('Chauffeur B');
      expect(res.json.error).toContain('13/01/2027');
      expect(res.json.error).toContain('2101');
      expect(res.json.error).toContain('2102');
      expect(res.json.error).toMatch(/roosters.+ongewijzigd/i);
      expect(stand()).toEqual(voor);
      expect(mem.activity).toEqual(log);
    }
  });

  it.each([['2101', 'school'], ['school', '2102']])('houdt de roosters intact bij overname van %s naast %s', async (a, b) => {
    mem.planningCodes.push({ code: 'school', category: 'service', countsAsShift: true, description: 'Schoolrit' });
    mem.planningMatrix = [rij(a, b)];
    mem.swaps[0].shiftLine = a;
    const voor = stand();
    for (const droog of [true, false]) {
      const res = await bouw(droog);
      expect(res.status).toBe(400);
      expect(res.json.error).toContain('Chauffeur B');
      expect(res.json.error).toContain('school');
      expect(res.json.plan).toBeUndefined();
      expect(stand()).toEqual(voor);
    }
    const auto = await tijdenOpslaan();
    expect(auto.json.planning).toMatchObject({ status: 'geblokkeerd', reden: 'dubbele-diensten' });
    expect(auto.json.planning.melding).toContain('school');
    expect(stand()).toEqual(voor);
  });

  it('waarschuwt ook zonder wijziging in tijdregels als een bekende dienst geen uren heeft', async () => {
    mem.services.push({ id: 'm', serviceNumber: 'school', startTime: '', endTime: '' });
    mem.planningCodes.push({ code: 'school', category: 'service', countsAsShift: true, description: 'Schoolrit' });
    mem.planningMatrix = [rij('2101', 'school')];
    const plan = await bouw(true);
    expect(plan.json.plan.controleMelding).toMatch(/zonder geldige uren.+school/);
    const handmatig = await bouw();
    expect(handmatig.json.controleMelding).toBe(plan.json.plan.controleMelding);
    const auto = await tijdenOpslaan();
    expect(auto.json.planning.status).toBe('bijgewerkt');
    expect(dienstoverzichtToast(auto.json.planning)).toMatchObject({ toon: 'info', tekst: expect.stringContaining('school') });
    expect(mem.planning.map(p => p.line)).toEqual(['2101', '2101']);
  });

  it('herberekent bij bevestigen als de aanvraag intussen is goedgekeurd', async () => {
    mem.swaps[0].status = 'accepted';
    expect((await bouw(true)).json.plan).toBeDefined();
    mem.swaps[0].status = 'approved';
    const voor = stand();
    expect((await bouw()).status).toBe(400);
    expect(stand()).toEqual(voor);
  });

  it('controleert ook de ontvanger van de terugdienst op een andere dag', async () => {
    mem.planningMatrix = [rij('2101', 'vrij'), rij('2304', '2102', 'vrij', morgen)];
    mem.swaps[0] = { ...ruil, swapType: 'ruil', returnCode: '2102', returnDate: morgen };
    const voor = stand();
    const res = await bouw();
    expect(res.status).toBe(400);
    expect(res.json.error).toMatch(/Chauffeur A/);
    expect(res.json.error).toContain('14/01/2027');
    expect(res.json.error).toContain('2304');
    expect(res.json.error).toContain('2102');
    expect(stand()).toEqual(voor);
  });

  it('telt pas na doorgeven aan C en laat twee delen met hetzelfde nummer toe', async () => {
    mem.swaps.unshift({ ...ruil, id: 's2', requesterId: '4', targetDriverId: '7', decidedAt: '2027-01-05T09:30:00Z' });
    const aanvragen = structuredClone(mem.swaps);
    expect((await bouw(true)).json.plan).toBeDefined();
    expect((await bouw()).status).toBe(200);
    expect(mem.planning.filter(p => p.driverId === '4').map(p => p.line)).toEqual(['2102']);
    expect(mem.planning.filter(p => p.driverId === '7').map(p => p.line)).toEqual(['2101', '2101']);
    mem.planningMatrix = [rij('2101', '2102', '2304')];
    const voor = stand();
    const res = await bouw(true);
    expect(res.status).toBe(400);
    expect(res.json.error).toContain('Chauffeur C');
    expect(res.json.error).not.toContain('Chauffeur B');
    expect(stand()).toEqual(voor);
    expect(mem.swaps).toEqual(aanvragen);
  });

  it('bewaart de dienstwijziging maar vervangt geen dubbel rooster, zelfs bij ongewijzigde houders', async () => {
    // De gewone controle op een wijziging van houder ziet een reeds dubbele verdeling niet.
    mem.planning = [
      { id: 'a', date: dag, line: '2101', driverId: '4', startTime: '06:10', endTime: '09:15' },
      { id: 'b', date: dag, line: '2101', driverId: '4', startTime: '14:20', endTime: '17:30' },
      { id: 'c', date: dag, line: '2102', driverId: '4', startTime: '19:00', endTime: '22:10' },
    ];
    mem.appSettings.rooster_melding_wachtrij = { basis: { '4': {} }, laatsteWijziging: new Date().toISOString() };
    const voor = stand();
    const res = await tijdenOpslaan();
    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect(mem.services.find(s => s.serviceNumber === '2101').startTime).toBe('06:15');
    expect(res.json.planning).toMatchObject({ status: 'geblokkeerd', reden: 'dubbele-diensten' });
    const toast = dienstoverzichtToast(res.json.planning);
    expect(toast.tekst).toContain('Dienstoverzicht opgeslagen.');
    expect(toast.tekst).toMatch(/roosters.+ongewijzigd/i);
    expect(toast.tekst).toContain('Chauffeur B');
    expect(toast.tekst).toContain('13/01/2027');
    expect(toast.naarRoosters).toBe(true);
    expect(stand()).toEqual(voor);
    expect(mem.activity.filter(a => a.action === 'Planning niet automatisch bijgewerkt')).toHaveLength(1);
  });

  it('toont alle conflictdagen in het voorbeeld en beperkt de automatische melding tot de eerste met het totaal', async () => {
    mem.planningMatrix.push(rij('2101', '2102', 'vrij', morgen));
    mem.swaps.push({ ...ruil, id: 's2', shiftDate: morgen });
    const voor = stand();
    const vb = await bouw(true);
    expect(vb.status).toBe(400);
    expect(vb.json.error).toContain('13/01/2027');
    expect(vb.json.error).toContain('14/01/2027');
    const res = await tijdenOpslaan();
    expect(res.json.planning.melding).toContain('2 conflicten');
    expect(res.json.planning.melding).not.toContain('14/01/2027');
    expect(stand()).toEqual(voor);
  });

  it('bewaakt ook de automatische heropbouw bij het verplaatsen en verwijderen van een toekomstige dienstregeling', async () => {
    const token = 'tok-admin';
    const nieuw = await api('POST', '/api/dienstregelingen', { token, body: { geldigVanaf: '2027-01-01' } });
    expect(nieuw.status).toBe(201);
    const pad = '/api/dienstregelingen/' + nieuw.json.id;
    const voor = stand();
    const wijzig = await api('PATCH', pad, { token, body: { geldigVanaf: '2027-01-02' } });
    expect(wijzig.status).toBe(200);
    expect(wijzig.json.planning).toMatchObject({ status: 'geblokkeerd', reden: 'dubbele-diensten' });
    expect(stand()).toEqual(voor);
    const weg = await api('DELETE', pad, { token });
    expect(weg.status).toBe(200);
    expect(weg.json.planning).toMatchObject({ status: 'geblokkeerd', reden: 'dubbele-diensten' });
    expect(stand()).toEqual(voor);
  });

  it('werkt delen en tijden bij dezelfde houder bij, maar wisselt geen chauffeur automatisch', async () => {
    mem.planningMatrix = [rij('2101', 'vrij')];
    expect((await bouw()).status).toBe(200);
    const res = await tijdenOpslaan({ startTime3: '20:00', endTime3: '21:00' });
    expect(res.json.planning.status).toBe('bijgewerkt');
    expect(mem.planning.map(p => [p.driverId, p.line, p.startTime])).toEqual([
      ['4', '2101', '06:15'], ['4', '2101', '14:20'], ['4', '2101', '20:00'],
    ]);
    mem.swaps[0].status = 'cancelled';
    const voor = stand();
    const blok = await tijdenOpslaan({ startTime: '06:25' });
    expect(blok.json.planning).toMatchObject({ status: 'geblokkeerd', reden: 'toewijzing' });
    expect(stand()).toEqual(voor);
  });
});
