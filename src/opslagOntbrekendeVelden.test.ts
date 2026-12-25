// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { isMissingColumnError as kolomBijToestellen, isMissingTableError } from '../api/_lib/deviceGate';
import { getDienstregelingen } from '../api/_lib/opslag/diensten';
import { isMissingColumnError as kolomBijFouten } from '../api/_lib/opslag/fouten';

const antwoord = vi.hoisted(() => vi.fn());
vi.mock('../api/_lib/db.js', () => ({
  db: { from: () => ({ select: () => ({ order: antwoord }) }) },
}));

it.each([
  ['Postgres tabel', { code: '42P01' }, true, false],
  ['PostgREST tabel', { code: 'PGRST205' }, true, false],
  ['Postgres tabeltekst', { message: 'RELATION "dienstregelingen" DOES NOT EXIST' }, true, false],
  ['PostgREST tabeltekst', { message: 'Could not find the table dienstregelingen' }, true, false],
  ['Postgres kolom', { code: '42703' }, false, true],
  ['PostgREST kolom', { code: 'PGRST204' }, false, true],
  ['Postgres kolomtekst', { message: 'COLUMN "voorbeeld" DOES NOT EXIST' }, false, true],
  ['PostgREST kolomtekst', { message: "Could not find the 'voorbeeld' column" }, false, true],
  ['storing', { message: 'Verbinding verbroken' }, false, false],
  ['geen leesrecht', { code: '42501' }, false, false],
] as const)('%s wordt bij diensten, toestellen en fouten op dezelfde manier herkend', async (_, fout, tabel, kolom) => {
  expect(kolomBijToestellen(fout)).toBe(kolom);
  expect(kolomBijFouten(fout)).toBe(kolom);
  expect(isMissingTableError(fout)).toBe(tabel);
  antwoord.mockResolvedValueOnce({ data: null, error: fout });
  if (tabel) await expect(getDienstregelingen()).resolves.toEqual([]);
  else await expect(getDienstregelingen()).rejects.toBe(fout);
});

it('een bestaande dienstregeling komt terug als de opslag bereikbaar is', async () => {
  antwoord.mockResolvedValueOnce({ data: [{ id: 'versie', geldig_vanaf: '2027-01-01' }], error: null });
  await expect(getDienstregelingen()).resolves.toMatchObject([{ id: 'versie', geldigVanaf: '2027-01-01' }]);
});
