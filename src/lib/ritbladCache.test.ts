import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mem = vi.hoisted(() => ({ bundels: [] as Array<{ versie: { status: string } | null; bundel: { url?: string } | null }>, faalt: false, gevraagd: [] as string[], dagFaalt: null as string | null }));
vi.mock('./ritbladenApi', () => ({
  haalRitbladen: vi.fn(async () => {
    if (mem.faalt) throw new Error('offline');
    return { bundels: mem.bundels };
  }),
}));

// De vraag per dag ("welk blad geldt er?") gaat rechtstreeks langs de API.
vi.mock('./api', () => ({
  apiJson: vi.fn(async (pad: string) => {
    mem.gevraagd.push(pad);
    if (mem.dagFaalt && pad.endsWith(mem.dagFaalt)) throw new Error('offline');
    return null;
  }),
}));

import { _resetRitbladWarm, isRitbladOpgeslagen, meldRitbladenAanSw, ritbladCacheKey, verwijderRitbladUitCache, warmRitbladCache } from './ritbladCache';

const PDF = 'https://x.supabase.co/storage/v1/object/sign/ritblaadjes/bundel.pdf?token=abc';
const PDF_VOLGENDE = 'https://x.supabase.co/storage/v1/object/sign/ritblaadjes/januari.pdf?token=def';
const PDF_VORIGE = 'https://x.supabase.co/storage/v1/object/sign/ritblaadjes/september.pdf?token=ghi';

describe('ritbladCache (client → service worker)', () => {
  const berichten: unknown[] = [];
  beforeEach(() => {
    berichten.length = 0;
    // Huidige én toekomstige bundel gaan mee, de vorige niet (13-10).
    mem.bundels = [
      { versie: { status: 'verlopen' }, bundel: { url: PDF_VORIGE } },
      { versie: { status: 'huidig' }, bundel: { url: PDF } },
      { versie: { status: 'toekomstig' }, bundel: { url: PDF_VOLGENDE } },
      { versie: { status: 'toekomstig' }, bundel: null },
    ];
    mem.faalt = false;
    mem.dagFaalt = null;
    mem.gevraagd.length = 0;
    _resetRitbladWarm();
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { controller: { postMessage: (m: unknown) => berichten.push(m) } },
    });
  });
  afterEach(() => {
    // @ts-expect-error opruimen van de nep-SW
    delete navigator.serviceWorker;
  });

  it('sleutelt zonder query, zoals de SW', () => {
    expect(ritbladCacheKey(PDF)).toBe('https://x.supabase.co/storage/v1/object/sign/ritblaadjes/bundel.pdf');
  });

  it('meldt de huidige en de volgende bundel aan de SW en throttlet daarna een half uur', async () => {
    await warmRitbladCache();
    await warmRitbladCache();
    expect(berichten).toEqual([{ type: 'cache-ritbladen', urls: [PDF, PDF_VOLGENDE] }]);
    await warmRitbladCache({ force: true });
    expect(berichten).toHaveLength(2);
  });

  it('doet niets zonder actieve SW of zonder bundel, en probeert na een fout opnieuw', async () => {
    mem.bundels = [];
    await warmRitbladCache();
    expect(berichten).toEqual([]);
    _resetRitbladWarm();
    mem.faalt = true;
    await warmRitbladCache();
    mem.faalt = false;
    mem.bundels = [{ versie: null, bundel: { url: PDF } }];
    await warmRitbladCache(); // throttle is na de fout teruggezet
    expect(berichten).toHaveLength(1);
    // @ts-expect-error geen controller
    navigator.serviceWorker.controller = null;
    expect(meldRitbladenAanSw([PDF])).toBe(false);
  });

  // De PDF stond al op het toestel, maar zonder dit antwoord wist de
  // viewer zonder bereik niet welke PDF bij de dag hoort. Hij vraagt het per
  // dag, op precies deze adressen (haalRitbladMeta in ritbladPaginas.ts).
  it('vraagt ook welk blad er vandaag en morgen geldt, over de jaarwisseling heen, en niet vaker dan de lijst', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-31T23:30:00'), toFake: ['Date'] });
    await warmRitbladCache();
    expect(mem.gevraagd).toEqual(['/api/ritblaadje?datum=2026-12-31', '/api/ritblaadje?datum=2027-01-01']);
    await warmRitbladCache();
    expect(mem.gevraagd).toHaveLength(2);
    vi.useRealTimers();
  });

  it('valt het bereik weg tijdens die vraag, dan is de PDF toch al gemeld en vraagt de volgende opening opnieuw', async () => {
    mem.dagFaalt = new Date().toLocaleDateString('en-CA');
    await warmRitbladCache();
    expect(berichten).toHaveLength(1);
    expect(mem.gevraagd).toHaveLength(2);
    mem.dagFaalt = null;
    await warmRitbladCache();
    expect(mem.gevraagd).toHaveLength(4);
  });

  it('vraagt niets zonder actieve SW: dan bewaart niemand het antwoord', async () => {
    // @ts-expect-error geen controller
    navigator.serviceWorker.controller = null;
    await warmRitbladCache({ force: true });
    expect(mem.gevraagd).toEqual([]);
  });

  it('verwijderRitbladUitCache haalt het exemplaar op de query-loze sleutel weg en zegt of er iets stond', async () => {
    const gewist: string[] = [];
    vi.stubGlobal('caches', {
      open: async (naam: string) => {
        expect(naam).toBe('vhb-ritbladen');
        return { delete: async (key: string) => { gewist.push(key); return key.endsWith('bundel.pdf'); } };
      },
    });
    expect(await verwijderRitbladUitCache(PDF)).toBe(true);
    expect(gewist).toEqual(['https://x.supabase.co/storage/v1/object/sign/ritblaadjes/bundel.pdf']);
    expect(await verwijderRitbladUitCache('https://x.supabase.co/ritblaadjes/ander.pdf?x=1')).toBe(false);
    vi.unstubAllGlobals();
    // Zonder Cache API (privémodus): false, geen fout.
    vi.stubGlobal('caches', undefined);
    expect(await verwijderRitbladUitCache(PDF)).toBe(false);
    vi.unstubAllGlobals();
  });

  it('isRitbladOpgeslagen kijkt in de ritbladen-cache op de query-loze sleutel', async () => {
    const gevraagd: string[] = [];
    vi.stubGlobal('caches', {
      open: async (naam: string) => {
        expect(naam).toBe('vhb-ritbladen');
        return { match: async (key: string) => { gevraagd.push(key); return key.endsWith('bundel.pdf') ? {} : undefined; } };
      },
    });
    expect(await isRitbladOpgeslagen(PDF)).toBe(true);
    expect(gevraagd).toEqual(['https://x.supabase.co/storage/v1/object/sign/ritblaadjes/bundel.pdf']);
    expect(await isRitbladOpgeslagen('https://x.supabase.co/ritblaadjes/ander.pdf?x=1')).toBe(false);
    vi.unstubAllGlobals();
  });
});
