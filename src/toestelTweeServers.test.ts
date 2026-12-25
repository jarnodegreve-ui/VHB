// @vitest-environment node
/**
 * Van de server draaien er meerdere naast elkaar, en elk onthoudt een toestel
 * een halve minuut (28C). Een beheerder praat maar met één ervan. De andere
 * zien aan een gedeelde teller dat er iets wijzigde, en vergeten dan wat ze
 * onthielden. Hier staan er twee naast elkaar, met de teller en de tabel in het
 * geheugen.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const tabel = vi.hoisted(() => ({ stand: 'approved' }));
vi.mock('../api/_lib/storage.js', () => ({
  getUsersData: async () => [],
  getDevice: async () => ({ userId: '3', deviceToken: 'toestel', status: tabel.stand }),
  listRevokedSessionIds: async () => (tabel.stand === 'revoked' ? ['s-1'] : []),
}));

const BEGIN = Date.parse('2026-06-15T10:00:00Z');
const na = (seconden: number) => vi.setSystemTime(BEGIN + seconden * 1000);
/** De gedeelde teller, met de naam erbij: verhoogt de ene server een andere dan de andere leest, dan ziet die niets. */
const teller = { standen: {} as Record<string, number>, bereikbaar: true };

/** Een server met een eigen geheugen. Een verzoek leest eerst de gebruikers en dan het toestel, zoals de aanmelding. */
const server = async () => {
  vi.resetModules();
  const { getDeviceCached, isSessieIngetrokken, meldToestelWijziging } = await import('../api/_lib/deviceCache.js');
  const { getUsersCached } = await import('../api/_lib/userCache.js');
  return {
    meldt: meldToestelWijziging,
    ziet: async () => { await getUsersCached(); return [(await getDeviceCached('3', 'toestel'))?.status, await isSessieIngetrokken('s-1')]; },
  };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  na(0);
  tabel.stand = 'approved';
  Object.assign(teller, { standen: {}, bereikbaar: true });
  vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://teller.example.test');
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'nep');
  vi.stubGlobal('fetch', async (_adres: string, { body }: { body: string }) => {
    if (!teller.bereikbaar) return { ok: false, status: 503 };
    const antwoorden = (JSON.parse(body) as string[][]).map(([opdracht, naam]) => {
      if (opdracht === 'INCR') teller.standen[naam] = (teller.standen[naam] ?? 0) + 1;
      return { result: teller.standen[naam] ?? null };
    });
    return { ok: true, status: 200, json: async () => antwoorden };
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('blokkeert de ene server een toestel, dan geldt dat daar meteen en op de andere na enkele tellen', async () => {
  const [ene, andere] = [await server(), await server()];
  expect([await ene.ziet(), await andere.ziet()]).toEqual([['approved', false], ['approved', false]]);
  tabel.stand = 'revoked';
  na(5);
  // Zolang niemand iets meldt, onthouden ze het toestel allebei.
  expect([await ene.ziet(), await andere.ziet()]).toEqual([['approved', false], ['approved', false]]);
  ene.meldt();
  expect(await ene.ziet()).toEqual(['revoked', true]);
  await vi.waitFor(() => expect(Object.values(teller.standen)).toEqual([1]));
  na(8);
  expect(await andere.ziet()).toEqual(['revoked', true]);
});

it('is de teller niet te bereiken, dan geldt het op de andere na een halve minuut', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  teller.bereikbaar = false;
  const [ene, andere] = [await server(), await server()];
  expect(await andere.ziet()).toEqual(['approved', false]);
  tabel.stand = 'revoked';
  ene.meldt();
  expect(await ene.ziet()).toEqual(['revoked', true]);
  na(29);
  expect(await andere.ziet()).toEqual(['approved', false]);
  na(31);
  expect(await andere.ziet()).toEqual(['revoked', true]);
});
