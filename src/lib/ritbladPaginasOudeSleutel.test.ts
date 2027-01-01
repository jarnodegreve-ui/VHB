import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PAGINAS_CACHE_KEY, zoekPaginasGecachedMetStatus, type RitbladDocument } from './ritbladPaginas';

// apiFetch trekt de Supabase-client mee; hier wordt niets opgehaald.
vi.mock('./api', () => ({ apiFetch: vi.fn() }));

/** De naam waaronder een toestel zijn bladen onthield tot 1 januari 2027.
 *  Bewust uitgeschreven: de proef moet de oude naam kennen, niet de huidige. */
const OUDE_SLEUTEL = 'vhb-ritblad-paginas';
const BUNDEL = '2026-12-04T08:00:00Z';

const maakDoc = (paginas: string[][]): RitbladDocument => ({
  numPages: paginas.length,
  getPage: async (n: number) => ({
    getTextContent: async () => ({ items: paginas[n - 1].map((str) => ({ str })) }),
  }),
});

/** Het eigen blad van een late dienst: meer dan acht nummers van vier cijfers,
 *  dus tot 30-12 overgeslagen. */
const EIGEN_BLAD = [
  'Ritblad', 'Dienst', '2517', 'Loop', '4513', 'Loop', '4514',
  ...[1021, 1023, 1040, 1042, 1081, 1141].map((rit) => `rit ${rit}`),
];
/** Andermans blad, dat de late dienst alleen onderaan noemt (een aflossing). */
const ANDER_BLAD = [
  'Ritblad', 'Dienst', '2114', ...Array.from({ length: 20 }, (_, i) => `06:${10 + i} halte ${i}`),
  'aflossing', 'dienst', '2517',
];
const BLADEN = [EIGEN_BLAD, ANDER_BLAD];

/** In-memory localStorage: Node ≥ 22 zet zelf een functieloze
 *  `localStorage`-global die jsdom's exemplaar in vitest verdringt. */
const zetOpslag = () => {
  const data = new Map<string, string>();
  const opslag = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, String(v)); },
    removeItem: (k: string) => { data.delete(k); },
  };
  vi.stubGlobal('localStorage', opslag);
  if (window !== (globalThis as unknown as Window)) Object.defineProperty(window, 'localStorage', { value: opslag, configurable: true });
};

describe('een blad dat het toestel met de oude herkenning onthield', () => {
  beforeEach(() => {
    zetOpslag();
    // Zoals een toestel het bewaarde: de late dienst op het blad van een ander.
    window.localStorage.setItem(OUDE_SLEUTEL, JSON.stringify({ uploadedAt: BUNDEL, paginas: { '2517': [2] } }));
  });

  it('telt niet meer mee: de dienst krijgt haar eigen blad', async () => {
    await expect(zoekPaginasGecachedMetStatus(maakDoc(BLADEN), '2517', BUNDEL)).resolves.toEqual({ paginas: [1], fouten: 0, uitCache: false });
    // Daarna onthoudt het toestel het juiste blad.
    await expect(zoekPaginasGecachedMetStatus(maakDoc(BLADEN), '2517', BUNDEL)).resolves.toMatchObject({ paginas: [1], uitCache: true });
  });

  it('is van het toestel weg zodra er een blad gezocht wordt, ook zonder resultaat', async () => {
    await zoekPaginasGecachedMetStatus(maakDoc([['zonder tekst']]), '2517', BUNDEL);
    expect(window.localStorage.getItem(OUDE_SLEUTEL)).toBeNull();
    expect(window.localStorage.getItem(PAGINAS_CACHE_KEY)).toBeNull();
  });
});
