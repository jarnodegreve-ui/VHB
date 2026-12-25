// @vitest-environment node
import { api, mem } from './harnas';
import { expect, it } from 'vitest';

const zes = (maak: (nummer: number) => object) => Array.from({ length: 6 }, (_, i) => maak(i + 1));
const aanvragen = () => zes(n => ({
  ...mem.leave[0], id: 'v-' + n, startDate: '2026-09-0' + n, endDate: '2026-09-0' + n,
}));

it.each([
  ['leave', 'verlofaanvragen', aanvragen],
  ['swaps', 'dienstruilen', () => zes(n => ({
    ...mem.swaps[0], id: 'r-' + n, shiftId: 's-' + n, shiftDate: '2026-07-0' + n,
  }))],
  ['diversions', 'omleidingen', () => zes(n => ({
    id: 'o-' + n, title: 'Omweg ' + n, description: 'Proef', line: String(70 + n), startDate: '2026-07-01',
  }))],
] as const)('bewaart geen gedeeltelijk geladen lijst bij /api/%s', async (lijst, woord, maak) => {
  mem[lijst] = maak();
  const voor = structuredClone(mem[lijst]);
  expect(voor).toHaveLength(6);
  const res = await api('POST', '/api/' + lijst, { token: 'tok-admin', body: voor.slice(0, 2) });
  expect(res.status).toBe(409);
  expect(res.json).toEqual({
    error: 'Bulk-verwijdering geblokkeerd',
    details: 'Deze opslag zou 4 van de 6 ' + woord + ' verwijderen. Vermoedelijk was je scherm niet volledig geladen, vernieuw de pagina en probeer opnieuw, of verwijder in kleinere stappen.',
  });
  expect(mem[lijst]).toEqual(voor);
  expect(mem.activity).toEqual([]);
  expect(mem.meldingen).toEqual([]);
  expect(mem.pushesSent).toEqual([]);
  expect(mem.emailsSent).toEqual([]);
});

it('precies de helft van de verlofaanvragen verwijderen mag wel', async () => {
  mem.leave = aanvragen();
  const over = structuredClone(mem.leave.slice(0, 3));
  const res = await api('POST', '/api/leave', { token: 'tok-admin', body: over });
  expect(res.status).toBe(200);
  expect(mem.leave).toEqual(over);
});
