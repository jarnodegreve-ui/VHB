// @vitest-environment node
import { api, baseUrl, mem } from './harnas';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Live voertuigen: de velden van het antwoord als De Lijn alleen nog oude plaatsen
// van onze bussen doorgeeft. De lijst bij een verse bus staat in liveBussen.test.ts.
// De Lijn is hier een nagemaakt antwoord, en alle bussen zijn verzonnen.
const PAD = '/api/live-bussen';
const NU = Date.parse('2026-06-16T10:00:00Z');
const echteFetch = globalThis.fetch;
/** Hoe oud de plaats van onze twee bussen is, in minuten. */
let oud: [number, number];

beforeEach(() => {
  vi.setSystemTime(NU);
  vi.stubEnv('DELIJN_REALTIME_KEY', 'geheime-proefsleutel');
  mem.loonRijen.vehicles = ['990 001', '990002'].map((busnr, i) => ({ id: `v${i}`, busnr, status: 'actief', categorie: 'bus', type: 'lijnbus', nummerplaat: '1-PRO-001' }));
  vi.stubGlobal('fetch', (async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith(baseUrl)) return echteFetch(input, init);
    const plaats = (id: string, minuten: number) => ({ vehicle: { position: { latitude: 51.1, longitude: 3.5 }, timestamp: Date.now() / 1000 - minuten * 60, vehicle: { id }, driver: { name: 'Chauffeur A' } } });
    return new Response(JSON.stringify({ entity: [plaats('990001', oud[0]), plaats('990002', oud[1]), plaats('770001', 1)] }), { status: 200 });
  }) satisfies typeof fetch);
});
afterEach(() => { vi.unstubAllEnvs(); vi.stubGlobal('fetch', echteFetch); });

it('planner en admin krijgen het uur van de jongste plaats erbij, zonder bus en zonder naam', async () => {
  oud = [90, 25];
  for (const token of ['tok-planner', 'tok-admin']) {
    const { status, json } = await api('GET', PAD, { token });
    expect(status).toBe(200);
    expect(Object.keys(json).sort()).toEqual(['bussen', 'laatstGemeten', 'nu', 'opgehaald', 'staat', 'zonderPlaats']);
    expect(json).toMatchObject({ staat: 'vers', bussen: [], zonderPlaats: [], laatstGemeten: '2026-06-16T09:35:00.000Z' });
    expect(JSON.stringify(json)).not.toMatch(/9900|7700|Chauffeur|PRO|driver|proefsleutel/);
  }
});
it('is er een verse plaats, dan blijft het antwoord zoals het was', async () => {
  // Een half uur verder: de server heeft geen stand meer in het geheugen.
  vi.setSystemTime(NU + 30 * 60_000);
  oud = [90, 1];
  const { json } = await api('GET', PAD, { token: 'tok-planner' });
  expect(Object.keys(json).sort()).toEqual(['bussen', 'nu', 'opgehaald', 'staat', 'zonderPlaats']);
  expect(json.bussen.map((b: { bus: string }) => b.bus)).toEqual(['990002']);
});
