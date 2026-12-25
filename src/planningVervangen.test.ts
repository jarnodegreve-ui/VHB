// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { replacePlanningAndMatrix, replacePlanningData, restorePlanningAndMatrixSnapshot } from '../api/_lib/storage';

// Leg ook een mislukte opdracht vast. Zo zien we of er na een fout toch gewist wordt.
const opdracht = vi.hoisted(() => vi.fn());
vi.mock('../api/_lib/db.js', () => ({
  db: {
    rpc: opdracht,
    from: (tabel: string) => ({
      delete: () => ({
        neq: (veld: string, waarde: string) => opdracht('wis alles', tabel, veld, waarde),
        gte: (veld: string, van: string) => ({
          lte: (eindveld: string, tot: string) => opdracht('wis periode', tabel, veld, van, eindveld, tot),
        }),
      }),
      insert: (rijen: unknown[]) => opdracht('voeg toe', tabel, rijen),
    }),
  },
}));

const van = '2026-12-31';
const tot = '2027-01-02';
const matrix = [tot, van, '2027-01-01'].map(source_date => ({
  id: 'm-' + source_date, source_date, day_type: '', raw_row: '',
  assignments: { Proef: source_date === van ? '71' : 'vrij' },
}));
const diensten = [{
  id: 'dienst', driverId: 'a', date: van, line: '71', busNumber: '88', loopnr: 'L1',
  startTime: '22:10', endTime: '26:05',
}];
const zetTerug = (matrixRows = matrix) => restorePlanningAndMatrixSnapshot({
  createdAt: '2026-12-30T12:00:00Z', matrixRows, planning: diensten,
});
const invoer = 'replace_planning_and_matrix_periode';
const ontbreekt = { code: 'PGRST202' };
const storing = { code: '23505', message: 'Dubbele rij' };

beforeEach(() => {
  opdracht.mockReset().mockResolvedValue({ error: null });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

it('bij een fout op de import gaan de twee lijsten samen één keer naar de database, zonder losse wisactie', async () => {
  const verwacht = structuredClone({ matrix_rows: matrix, shifts: diensten });
  opdracht.mockResolvedValueOnce({ error: storing });
  await expect(replacePlanningAndMatrix(matrix, diensten)).rejects.toBe(storing);
  expect(opdracht.mock.calls).toEqual([[invoer, verwacht]]);
});

it('een periode met alleen vrije dagen bewaart de matrix met een lege dienstenlijst', async () => {
  const vrij = matrix.filter(r => r.source_date !== van);
  await replacePlanningAndMatrix(vrij, []);
  expect(opdracht.mock.calls).toEqual([[invoer, { matrix_rows: vrij, shifts: [] }]]);
});

it.each([
  { naam: 'import', doe: () => replacePlanningAndMatrix([], diensten), fout: /Lege matrix-set/ },
  { naam: 'heropbouw', doe: () => replacePlanningData([]), fout: /Lege planning-set/ },
  { naam: 'terugzetten', doe: () => zetTerug([]), fout: /Lege matrix-set/ },
])('een lege bron bij $naam stopt vóór de eerste databaseopdracht', async ({ doe, fout }) => {
  await expect(doe()).rejects.toThrow(fout);
  expect(opdracht).not.toHaveBeenCalled();
});

// Alleen zonder de databasefunctie mag de server zelf wissen en invoegen.
const periode = [
  [invoer, { matrix_rows: matrix, shifts: diensten }],
  ['wis periode', 'planning_matrix_rows', 'source_date', van, 'source_date', tot],
  ['voeg toe', 'planning_matrix_rows', matrix],
  ['wis periode', 'planning', 'date', van, 'date', tot],
  ['voeg toe', 'planning', diensten],
];

it('zonder importfunctie bepalen de uiterste dagen de grenzen voor beide tabellen', async () => {
  opdracht.mockResolvedValueOnce({ error: ontbreekt });
  await replacePlanningAndMatrix(matrix, diensten);
  expect(opdracht.mock.calls).toEqual(periode);
});

it('zonder importfunctie en met alleen vrije dagen vervalt de laatste invoeging', async () => {
  const vrij = matrix.map(r => ({ ...r, assignments: { Proef: 'vrij' } }));
  opdracht.mockResolvedValueOnce({ error: ontbreekt });
  await replacePlanningAndMatrix(vrij, []);
  expect(opdracht.mock.calls).toEqual([
    [invoer, { matrix_rows: vrij, shifts: [] }], periode[1],
    ['voeg toe', 'planning_matrix_rows', vrij], periode[3],
  ]);
});

it('zonder grensdatum start de oude importweg geen wisactie', async () => {
  opdracht.mockResolvedValueOnce({ error: ontbreekt });
  await expect(replacePlanningAndMatrix([{ ...matrix[0], source_date: '' }], diensten))
    .rejects.toThrow(/periode niet af te leiden/);
  expect(opdracht).toHaveBeenCalledOnce();
});

const herstel = [
  ['replace_planning_matrix_rows', { rows: matrix }],
  ['wis alles', 'planning_matrix_rows', 'id', '__never__'],
  ['voeg toe', 'planning_matrix_rows', matrix],
];
const opbouw = [
  ['replace_planning', { rows: diensten }],
  ['wis alles', 'planning', 'id', '__never__'],
  ['voeg toe', 'planning', diensten],
];

for (const { naam, doe, stappen } of [
  { naam: 'import', doe: () => replacePlanningAndMatrix(matrix, diensten), stappen: periode },
  { naam: 'heropbouw', doe: () => replacePlanningData(diensten), stappen: opbouw },
  { naam: 'terugzetten', doe: () => zetTerug(), stappen: herstel },
]) {
  for (let i = 1; i < stappen.length; i++) {
    it(naam + ' zonder databasefunctie stopt bij een fout in stap ' + i, async () => {
      opdracht.mockResolvedValueOnce({ error: ontbreekt });
      for (let j = 1; j < i; j++) opdracht.mockResolvedValueOnce({ error: null });
      opdracht.mockResolvedValueOnce({ error: storing });
      await expect(doe()).rejects.toBe(storing);
      expect(opdracht.mock.calls).toEqual(stappen.slice(0, i + 1));
    });
  }
}
