// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { getDagtypeKalender } from '../api/_lib/storage';
import { dagPlus, isIsoDag } from '../shared/rapporten/periode';
import { addDagen, isoDate } from './lib/datum';
import { minNaarHHMM } from './lib/dienst';
import { minNaarTijd } from './lib/dienstBalk';
import { schuifDag, vandaagIso } from './lib/loon';
import { dagVan } from './lib/meldingen';
import { vandaagIso as vandaagTechniek } from './lib/techniek';
import { vandaagLokaal } from './lib/verval';

const vraag = vi.hoisted(() => ({
  select: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(),
  gte: vi.fn().mockReturnThis(),
  lte: vi.fn().mockReturnThis(),
  range: vi.fn().mockResolvedValue({ data: [], error: null }),
}));
vi.mock('../api/_lib/db.js', () => ({ db: { from: () => vraag } }));
vi.mock('./lib/api', () => ({}));
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

// Een lokaal tijdstip blijft lokaal, ook als de UTC-datum anders is.
it.each([
  '2026-01-01T00:15:00', '2026-06-30T23:45:00',
  '2026-03-29T01:55:00', '2026-03-29T03:05:00',
  '2026-10-25T01:55:00', '2026-10-25T03:05:00',
])('loon, verval, techniek en meldingen gebruiken dezelfde lokale dag om %s', tijd => {
  const nu = new Date(tijd);
  vi.useFakeTimers({ toFake: ['Date'], now: nu });
  const dag = tijd.slice(0, 10);
  expect(isoDate(nu)).toBe(dag);
  expect(vandaagIso()).toBe(dag);
  expect(vandaagLokaal()).toBe(dag);
  expect(vandaagTechniek()).toBe(dag);
  expect(dagVan(nu.toISOString())).toBe(dag);
});

it.each([
  ['2026-03-29', '2026-03-30'],
  ['2026-10-25', '2026-10-26'],
  ['2024-02-28', '2024-02-29'],
  ['2024-02-29', '2024-03-01'],
  ['2026-12-31', '2027-01-01'],
])('een kalenderdag van %s naar %s en terug bij loon, kalender en rapporten', (van, tot) => {
  for (const schuif of [schuifDag, addDagen, dagPlus]) {
    expect(schuif(van, 1)).toBe(tot);
    expect(schuif(tot, -1)).toBe(van);
  }
});

it.each([
  ['2024-02-29', true], ['2026-02-29', false], ['2024-02-30', false],
  ['2026-04-31', false], ['2026-13-01', false], ['2026-01-00', false],
  ['2026-12-31', true], ['2026-1-01', false], ['2026-01-01T00:00:00Z', false],
] as const)('opslag en rapporten beoordelen %s op dezelfde manier', async (datum, geldig) => {
  await getDagtypeKalender({ van: datum, tot: datum });
  expect(vraag.range).toHaveBeenCalledOnce();
  const grens = geldig ? [['datum', datum]] : [];
  expect(vraag.gte.mock.calls).toEqual(grens);
  expect(vraag.lte.mock.calls).toEqual(grens);
  expect(isIsoDag(datum)).toBe(geldig);
});

it.each([
  [0, '00:00'], [65, '01:05'], [1439, '23:59'], [1440, '24:00'], [1576, '26:16'], [2879, '47:59'],
] as const)('de dienst en de tijdbalk tonen %i minuten als %s', (minuten, tijd) => {
  expect(minNaarHHMM(minuten)).toBe(tijd);
  expect(minNaarTijd(minuten)).toBe(tijd);
});
