// @vitest-environment node
import { api, mem } from './harnas';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.restoreAllMocks(); });

it.each([
  ['2025-12-31', '71', '06:00'],
  ['2026-01-01', '82', '13:00'],
  ['2026-01-02', '82', '13:00'],
])('Dagadministratie gebruikt bij het voorstel, openen en overnemen de dienstregeling van %s', async (datum, nummer, begin) => {
  mem.dienstregelingen = [
    { id: 'oud', geldigVanaf: '2025-01-01' },
    { id: 'nieuw', geldigVanaf: '2026-01-01' },
    // De klok van het harnas staat in juni. Vandaag geldt dus een derde versie.
    { id: 'zomer', geldigVanaf: '2026-06-01' },
  ];
  mem.services = [
    { dienstregelingId: 'oud', serviceNumber: '71', startTime: '06:00', endTime: '12:00' },
    { dienstregelingId: 'nieuw', serviceNumber: '82', startTime: '13:00', endTime: '18:00' },
    { dienstregelingId: 'zomer', serviceNumber: '93', startTime: '15:00', endTime: '20:00' },
  ];
  const rij = { source_date: datum, assignments: { 'Chauffeur A': nummer } };
  mem.planningMatrix = [rij];
  mem.swaps = [];
  mem.leave = [];
  const pad = '/api/dagafsluiting/' + datum;
  const token = 'tok-planner';
  const opslag = await import('../../api/_lib/storage.js');
  const lees = vi.spyOn(opslag, 'getServicesData');
  // Het antwoord bevat alleen de code uit de matrix. Controleer ook de echt opgehaalde diensten.
  const gekozenDag = async () => {
    expect(lees).toHaveBeenCalledWith({ datum });
    expect(await lees.mock.results[0].value).toMatchObject([{ serviceNumber: nummer, startTime: begin }]);
    lees.mockClear();
  };

  const voorstel = await api('GET', pad, { token });
  expect(voorstel.status).toBe(404);
  expect(voorstel.json.voorstel).toContainEqual(expect.objectContaining({ userId: '3', planningCode: nummer }));
  await gekozenDag();

  const open = await api('POST', pad + '/openen', { token });
  expect(open.status).toBe(201);
  expect(open.json.rijen).toContainEqual(expect.objectContaining({ userId: '3', planningCode: nummer, geredenCode: nummer }));
  await gekozenDag();

  rij.assignments['Chauffeur A'] = 'vrij';
  const overname = await api('POST', pad + '/planning-overnemen', { token });
  expect(overname).toMatchObject({ status: 200, json: { aangepast: 1 } });
  await gekozenDag();

  const sluit = await api('POST', pad + '/afsluiten', { token });
  expect(sluit).toMatchObject({ status: 200, json: { datum, status: 'afgesloten' } });
  const terug = await api('GET', pad, { token });
  expect(terug.status).toBe(200);
  expect(terug.json.rijen).toContainEqual(expect.objectContaining({ userId: '3', planningCode: 'vrij', geredenCode: 'vrij' }));
  expect(terug.json.planningAfwijkingen).toEqual([]);
  await gekozenDag();
});
