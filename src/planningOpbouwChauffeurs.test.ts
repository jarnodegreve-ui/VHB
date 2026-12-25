// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { bouwPlanningUitMatrix, buildPlanningFromMatrix, isValidHHMM } from '../api/_lib/storage';
import { leegToegang, toegang } from './apiIntegratie/toegangDatabase';

vi.mock('../api/_lib/db.js', async () => ({
  db: (await import('./apiIntegratie/toegangDatabase')).toegangDb,
}));
beforeEach(() => leegToegang());

const chauffeur = (id: string, name: string) => ({ id, name, employeeId: id, role: 'chauffeur' as const });
const dag = (source_date: string, assignments: Record<string, string>) => ({
  id: source_date, source_date, assignments, raw_row: '', day_type: 'week',
});
const dienst = { id: 's1', serviceNumber: '71', startTime: '19:20', endTime: '47:59' };

it('controleert ook bij rechtstreeks bewaren de uiterste uren en minuten', () => {
  expect(isValidHHMM('47:59')).toBe(true);
  expect(isValidHHMM('48:00')).toBe(false);
  expect(isValidHHMM('08:60')).toBe(false);
});

it('een dienst uit het overzicht gaat voor op een gelijknamige planningscode', () => {
  const datum = '2027-01-04';
  const { codeStand } = bouwPlanningUitMatrix({
    users: [chauffeur('a', 'Proef A'), chauffeur('b', 'Proef B')],
    rows: [dag(datum, { 'Proef A': '71', 'Proef B': 'GAR' })],
    services: [dienst],
    planningCodes: ['71', 'GAR'].map(code => ({
      code, category: 'service' as const, description: 'Proef', countsAsShift: true,
      isPaidAbsence: false, isDayOff: false,
    })),
  });
  expect(codeStand.isCodeDienst('71', datum)).toBe(false);
  expect(codeStand.isCodeDienst('GAR', datum)).toBe(true);
});

it('gebruikt de bewaarde matrix alleen als er geen rijen meegegeven zijn', async () => {
  toegang.rijen.planning_matrix_rows = [dag('2027-01-03', { Oud: '71' })];
  const nieuw = await buildPlanningFromMatrix([dag('2027-01-04', { Nieuw: '72' })]);
  expect(nieuw.summary.unmatchedDrivers).toEqual(['Nieuw']);
  expect((await buildPlanningFromMatrix([])).summary.importedDays).toBe(0);
  expect((await buildPlanningFromMatrix()).summary.unmatchedDrivers).toEqual(['Oud']);
});

it('meldt dubbelzinnige namen één keer per schrijfwijze en wijst hun dienst aan niemand toe', () => {
  const uit = bouwPlanningUitMatrix({
    users: [
      chauffeur('a', 'Gelijk Proef'), chauffeur('b', 'Gelijk Proef'),
      chauffeur('c', 'Wissel Voorbeeld'), chauffeur('d', 'Voorbeeld Wissel'),
    ],
    services: [dienst], planningCodes: [],
    rows: [
      dag('2027-01-04', { 'Gelijk Proef': '71', 'Wissel Voorbeeld': '71' }),
      dag('2027-01-05', { 'Gelijk Proef': '71', 'Voorbeeld Wissel': '71' }),
    ],
  });
  expect(uit.shifts).toEqual([]);
  expect(uit.summary.perDriver).toEqual([]);
  expect(uit.summary.unmatchedDrivers).toEqual(['Gelijk Proef', 'Voorbeeld Wissel', 'Wissel Voorbeeld']
    .map(naam => naam + ' (ambigu: meerdere gebruikers met deze naam, maak de namen uniek in gebruikersbeheer)'));
});

it('telt omgekeerde namen onder de juiste chauffeur en vermeldt beide redenen voor ontbrekende blokken', () => {
  const uit = bouwPlanningUitMatrix({
    users: [chauffeur('a', 'Proef Zilver'), chauffeur('b', 'Andere Test')],
    services: [
      dienst, { ...dienst, id: 's2', serviceNumber: '72', endTime: '48:00' },
      { ...dienst, id: 's3', serviceNumber: '73', startTime: '08:60' },
    ],
    planningCodes: [{
      code: 'XX', category: 'unknown', description: 'Proef',
      countsAsShift: false, isPaidAbsence: false, isDayOff: false,
    }],
    rows: [
      dag('2027-01-04', { 'Zilver Proef': '71', 'Andere Test': '73' }),
      dag('2027-01-05', { 'Proef Zilver': 'XX', 'Andere Test': '72' }),
    ],
  });
  expect(uit.shifts).toMatchObject([{ driverId: 'a', date: '2027-01-04', endTime: '47:59' }]);
  expect(uit.summary.perDriver).toEqual([
    { driverId: 'b', driverName: 'Andere Test', daysWithCode: 2, shiftsGenerated: 0, servicesMatched: 2, absences: 0, servicesWithoutSegments: 2 },
    { driverId: 'a', driverName: 'Proef Zilver', daysWithCode: 2, shiftsGenerated: 1, servicesMatched: 1, absences: 1, servicesWithoutSegments: 0 },
  ]);
  expect(uit.summary.controleMelding).toBe(
    'Controleer de diensten zonder geldige uren in het Dienstoverzicht (72, 73). Controleer de categorie in Planningscodes (XX).',
  );
});
