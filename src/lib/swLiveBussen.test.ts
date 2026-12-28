// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KAART_DIENST, KAART_UITWIJK } from '../components/livebussen/kaartBron';

/**
 * Live voertuigen en de service worker (public/sw.js): de kaart komt van een andere
 * site en gaat er ongemoeid langs, en de plaats van een bus blijft nooit op het
 * toestel staan. De echte handler, met een nep-Cache Storage en nep-netwerk.
 */
function worker() {
  const bewaard: string[] = [];
  const caches = {
    open: async () => ({ match: async () => undefined, put: async (req: Request | string) => { bewaard.push(typeof req === 'string' ? req : req.url); }, keys: async () => [], delete: async () => false }),
    has: async () => false, keys: async () => [], delete: async () => false, match: async () => undefined,
  };
  type Handler = (event: Record<string, unknown>) => void;
  const handlers = new Map<string, Handler>();
  const self = { location: { origin: 'https://vhb.test' }, addEventListener: (naam: string, h: Handler) => handlers.set(naam, h) };
  for (const helper of ['sw-ritbladen.js', 'sw-bijlagen.js']) new Function('self', readFileSync(resolve(__dirname, '../../public', helper), 'utf8'))(self);
  const netwerk = async () => new Response('{}', { headers: { 'content-type': 'application/json' } });
  new Function('self', 'importScripts', 'caches', 'fetch', readFileSync(resolve(__dirname, '../../public/sw.js'), 'utf8'))(self, () => {}, caches, netwerk);
  return {
    bewaard,
    vraag: async (url: string) => {
      let antwoord: Promise<Response> | null = null;
      const later: Promise<unknown>[] = [];
      handlers.get('fetch')!({ request: new Request(url), respondWith: (p: Promise<Response>) => { antwoord = p; }, waitUntil: (p: Promise<unknown>) => later.push(p) });
      await antwoord;
      await Promise.all(later);
      return antwoord !== null;
    },
  };
}

describe('service worker en Live voertuigen', () => {
  it('laat de kaart ongemoeid, ook de uitwijkkaart', async () => {
    const sw = worker();
    for (const adres of [`${KAART_DIENST}/planet`, `${KAART_DIENST}/planet/20260101_000000_xx/10/521/342.pbf`, KAART_UITWIJK.replace('{z}/{x}/{y}', '10/521/342')]) {
      expect(await sw.vraag(adres), adres).toBe(false);
    }
    expect(sw.bewaard).toEqual([]);
  });
  it('bewaart nooit waar de bussen rijden; een ander adres bewaart hij wel (de proef kijkt dus echt)', async () => {
    const sw = worker();
    await sw.vraag('https://vhb.test/api/live-bussen');
    expect(sw.bewaard).toEqual([]);
    await sw.vraag('https://vhb.test/api/diversions');
    expect(sw.bewaard).toEqual(['https://vhb.test/api/diversions']);
  });
});
