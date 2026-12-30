import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiJsonMock, metaMock, bytesMock, getDocumentMock, workers } = vi.hoisted(() => ({
  apiJsonMock: vi.fn(),
  metaMock: vi.fn(),
  bytesMock: vi.fn(),
  getDocumentMock: vi.fn(),
  workers: [] as { terminate: () => void; addEventListener: () => void }[],
}));
vi.mock('./api', () => ({ apiJson: apiJsonMock, apiFetch: vi.fn() }));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?worker', () => ({
  default: class {
    terminate = vi.fn();
    addEventListener = vi.fn();
    constructor() { workers.push(this); }
  },
}));
const wrapperWeg = vi.fn();
vi.mock('./ritbladPaginas', async (origineel) => ({
  ...await origineel<typeof import('./ritbladPaginas')>(),
  haalRitbladMeta: metaMock,
  haalBundelBytes: bytesMock,
  laadPdfjs: async () => ({ getDocument: getDocumentMock, PDFWorker: { create: () => ({ destroy: wrapperWeg }) } }),
}));

import { controleerRitbladen, nummersMetRitblad, vergelijkRitbladen } from './ritbladControle';
import { MAX_NUMMERS_PER_BLAD, leesPaginaTeksten, zoekPaginasMetStatus, type RitbladDocument } from './ritbladPaginas';

/** Een blad met het nummer in de kop en daaronder genoeg tekst, zodat een
 *  vermelding onderaan niet meer in de kop valt. */
const VULLING = 'halte kerk halte markt halte station halte school halte depot '.repeat(6);
const blad = (nummer: string, onderaan = '') => `Ritblad dienst ${nummer} ${VULLING}${onderaan}`;
const maakDoc = (bladen: (string | Error)[]) => {
  const getPage = vi.fn(async (n: number) => ({
    getTextContent: async () => {
      const inhoud = bladen[n - 1];
      if (inhoud instanceof Error) throw inhoud;
      return { items: [{ str: inhoud }] };
    },
  }));
  return { numPages: bladen.length, getPage } satisfies RitbladDocument;
};

describe('nummersMetRitblad', () => {
  it('telt drie of vier cijfers, één keer, op volgorde; codes zonder ritten niet', () => {
    const diensten = ['2107', ' 2101 ', 'EEK6', 'BUR', '2101', '701', '', '21015', '2101A'].map((serviceNumber) => ({ serviceNumber }));
    expect(nummersMetRitblad(diensten)).toEqual(['701', '2101', '2107']);
  });
});

describe('vergelijkRitbladen', () => {
  it('noemt de diensten zonder blad', () => {
    expect(vergelijkRitbladen([blad('2101'), blad('2102')], ['2101', '2102', '2103'])).toEqual({
      soort: 'vergeleken', totaal: 3, gevonden: 2, zonder: ['2103'], vermeld: [], onleesbaar: [],
    });
  });

  it('een inhoudsopgave met alle nummers maakt niets compleet', () => {
    const inhoud = Array.from({ length: MAX_NUMMERS_PER_BLAD + 1 }, (_, i) => String(2101 + i)).join(' ');
    expect(vergelijkRitbladen([inhoud, blad('2101')], ['2101', '2102'])).toMatchObject({ gevonden: 1, zonder: ['2102'] });
  });

  it('een nummer dat alleen op andermans blad staat telt mee zoals in de viewer, en staat apart', () => {
    // 4511 is een loopnummer op het blad van 2101, en ook een dienst.
    expect(vergelijkRitbladen([blad('2101', 'loop 4511'), blad('2102', 'aflossing 2101')], ['2101', '2102', '4511']))
      .toMatchObject({ gevonden: 3, zonder: [], vermeld: ['4511'] });
  });

  it('een nummer dat nooit in de kop staat is geen vermelding als het blad van niemand anders is', () => {
    expect(vergelijkRitbladen([`${VULLING} dienst 2101`], ['2101'])).toMatchObject({ gevonden: 1, vermeld: [] });
  });

  it('een blad met een leesfout en een blad zonder tekst zijn allebei niet te lezen', () => {
    expect(vergelijkRitbladen([blad('2101'), null, ' \n '], ['2101', '2102'])).toMatchObject({ zonder: ['2102'], onleesbaar: [2, 3] });
  });

  it('een scan is niet te controleren, en zonder diensten valt er niets te vergelijken', () => {
    expect(vergelijkRitbladen(['', '  ', null], ['2101'])).toEqual({ soort: 'geen-tekst' });
    expect(vergelijkRitbladen([blad('2101')], [])).toEqual({ soort: 'geen-diensten' });
  });
});

describe('één bron met de viewer', () => {
  it('geeft voor elk nummer de bladen die de viewer vindt, met één lezing van het bestand', async () => {
    // Vaste reeks (geen Math.random): dezelfde bladen bij elke run.
    let zaad = 20261230;
    const kies = (n: number) => { zaad = (zaad * 1103515245 + 12345) % 2147483648; return zaad % n; };
    const nummers = Array.from({ length: 40 }, (_, i) => String(2101 + i)).concat(['701', '4511']);
    const bladen = Array.from({ length: 60 }, () => {
      if (kies(12) === 0) return new Error('kapot blad');
      if (kies(12) === 0) return '';
      const stukken = Array.from({ length: 1 + kies(11) }, () => `${['', 'x', '1', 'D-'][kies(4)]}${nummers[kies(nummers.length)]}${['', '/1', '9', 'a'][kies(4)]}`);
      return stukken.map((s) => `${s} ${VULLING.slice(0, kies(200))}`).join(' ');
    });
    const doc = maakDoc(bladen);
    const { teksten, fouten } = await leesPaginaTeksten(doc);
    expect(doc.getPage).toHaveBeenCalledTimes(bladen.length);
    const uitslag = vergelijkRitbladen(teksten, nummers);
    if (uitslag.soort !== 'vergeleken') throw new Error('niet vergeleken');
    let metBlad = 0;
    for (const nummer of nummers) {
      const viewer = await zoekPaginasMetStatus(maakDoc(bladen), nummer);
      expect(viewer.fouten).toBe(fouten);
      expect(uitslag.zonder.includes(nummer)).toBe(viewer.paginas.length === 0);
      if (viewer.paginas.length > 0) metBlad++;
    }
    expect(uitslag.gevonden).toBe(metBlad);
    // De reeks moet beide kanten raken, anders bewijst ze niets.
    expect(metBlad).toBeGreaterThan(0);
    expect(uitslag.zonder.length).toBeGreaterThan(0);
  });
});

describe('controleerRitbladen', () => {
  const bestand = { arrayBuffer: async () => new ArrayBuffer(4) } as File;
  const metBladen = (bladen: (string | Error)[]) => getDocumentMock.mockReturnValue({ promise: Promise.resolve(maakDoc(bladen)) });
  const vraag = (extra: Partial<Parameters<typeof controleerRitbladen>[0]> = {}) =>
    controleerRitbladen({ versieId: 'v-jan', datum: '2027-01-01', signal: new AbortController().signal, ...extra });

  beforeEach(() => {
    vi.clearAllMocks();
    workers.length = 0;
    apiJsonMock.mockResolvedValue([{ serviceNumber: '2101' }, { serviceNumber: '2102' }]);
    metaMock.mockResolvedValue({ url: 'https://x.test/b.pdf', versie: { id: 'v-jan' } });
    bytesMock.mockResolvedValue(new Uint8Array(4));
    metBladen([blad('2101')]);
  });

  it('leest het gekozen bestand zonder iets te downloaden, met de diensten van die versie', async () => {
    await expect(vraag({ bestand })).resolves.toMatchObject({ gevonden: 1, zonder: ['2102'] });
    expect(apiJsonMock.mock.calls[0][0]).toBe('/api/services?versie=v-jan');
    expect(metaMock).not.toHaveBeenCalled();
    expect(bytesMock).not.toHaveBeenCalled();
    expect(workers).toHaveLength(1);
    expect(workers[0].terminate).toHaveBeenCalled();
    expect(wrapperWeg).toHaveBeenCalled();
  });

  it('later: de bewaarde bundel van dezelfde versie', async () => {
    await expect(vraag()).resolves.toMatchObject({ gevonden: 1 });
    expect(metaMock).toHaveBeenCalledWith('2027-01-01');
  });

  it.each([
    ['terugval op de vorige', { url: 'u', versie: { id: 'v-jan' }, terugval: true }],
    ['een andere versie', { url: 'u', versie: { id: 'v-nov' } }],
    ['geen bundel', null],
  ])('weigert %s: die hoort niet naast deze diensten', async (_, meta) => {
    metaMock.mockResolvedValue(meta);
    await expect(vraag()).rejects.toThrow('Geen bundel van deze dienstregeling');
    expect(bytesMock).not.toHaveBeenCalled();
  });

  it('elk blad een leesfout is een mislukte controle, geen lijst van ontbrekende diensten', async () => {
    metBladen([new Error('stuk'), new Error('stuk')]);
    await expect(vraag({ bestand })).rejects.toThrow('stuk');
    expect(workers[0].terminate).toHaveBeenCalled();
  });

  it('een antwoord dat geen lijst is, is een fout en nooit "geen diensten"', async () => {
    apiJsonMock.mockResolvedValue({ error: 'x' });
    await expect(vraag({ bestand })).rejects.toThrow();
  });

  it('stopt midden in een blad zodra het signaal afgebroken is, en ruimt de worker op', async () => {
    getDocumentMock.mockReturnValue({ promise: Promise.resolve({ numPages: 1, getPage: () => new Promise(() => {}) }) });
    const afbreker = new AbortController();
    const lopend = vraag({ bestand, signal: afbreker.signal });
    await vi.waitFor(() => expect(getDocumentMock).toHaveBeenCalled());
    afbreker.abort();
    await expect(lopend).rejects.toMatchObject({ name: 'AbortError' });
    expect(workers[0].terminate).toHaveBeenCalled();
  });
});
