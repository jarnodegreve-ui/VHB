// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import {
  getPlanningBordRijen, getPlanningData, getPlanningMatrixRows,
  restorePlanningAndMatrixSnapshot, type ImportSnapshot,
} from '../api/_lib/storage.js';

const { rpc, from } = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock('../api/_lib/db.js', () => ({ db: { rpc, from }, supabase: null, supabaseAdmin: null }));

const herstelpunt: ImportSnapshot = {
  createdAt: '2026-03-01T10:00:00Z',
  matrixRows: [{ id: 'm', source_date: '2026-03-02', day_type: '1', assignments: { Proef: '4401' }, raw_row: '' }],
  planning: [{
    id: 'p', date: '2026-03-02', driverId: 'proef', line: '4401', startTime: '08:00', endTime: '12:00',
    busNumber: '', loopnr: '',
  }],
};

beforeEach(() => {
  from.mockReset();
  rpc.mockReset().mockResolvedValue({ error: null });
});

it('wacht op het antwoord over de matrix vóór de diensten van hetzelfde herstelpunt volgen', async () => {
  let gaDoor!: () => void;
  rpc.mockImplementationOnce(() => new Promise(resolve => {
    gaDoor = () => resolve({ error: null });
  }));
  const klaar = restorePlanningAndMatrixSnapshot(herstelpunt);
  await Promise.resolve();
  expect(rpc.mock.calls).toEqual([['replace_planning_matrix_rows', { rows: herstelpunt.matrixRows }]]);
  gaDoor();
  await klaar;
  expect(rpc.mock.calls).toEqual([
    ['replace_planning_matrix_rows', { rows: herstelpunt.matrixRows }],
    ['replace_planning', { rows: herstelpunt.planning }],
  ]);
  expect(from).not.toHaveBeenCalled();
});

it('stopt bij een fout op de eerste stap zonder de diensten aan te raken', async () => {
  const fout = new Error('proefstoring');
  rpc.mockResolvedValueOnce({ error: fout });
  await expect(restorePlanningAndMatrixSnapshot(herstelpunt)).rejects.toBe(fout);
  expect(rpc.mock.calls).toEqual([['replace_planning_matrix_rows', { rows: herstelpunt.matrixRows }]]);
  expect(from).not.toHaveBeenCalled();
});

it('geeft de drie lezingen elk hun eigen tabel, velden en periode', async () => {
  const select = vi.fn().mockReturnThis();
  const eq = vi.fn().mockReturnThis();
  const like = vi.fn().mockReturnThis();
  const gte = vi.fn().mockReturnThis();
  const lte = vi.fn().mockReturnThis();
  from.mockReturnValue({
    select, eq, like, gte, lte, order: vi.fn().mockReturnThis(), range: vi.fn().mockReturnThis(),
    data: [], error: null,
  });
  await getPlanningData({ driverId: 'proef', monthIso: '2026-03' });
  await getPlanningMatrixRows({ month: '2026-02' });
  await getPlanningBordRijen();
  expect(from.mock.calls).toEqual([['planning'], ['planning_matrix_rows'], ['planning_matrix_rows']]);
  expect(select.mock.calls).toEqual([['*', { count: 'exact' }], ['*'], ['source_date,day_type,assignments']]);
  expect(eq.mock.calls).toEqual([['driverId', 'proef']]);
  expect(like.mock.calls).toEqual([['date', '2026-03-%']]);
  expect(gte.mock.calls).toEqual([['source_date', '2026-02-01']]);
  expect(lte.mock.calls).toEqual([['source_date', '2026-02-28']]);
});
