// @vitest-environment node
/**
 * Back-ups en herstelpunten in de bestandsopslag: bewaren, opruimen en
 * teruglezen. De echte opslaglaag draait tegen een nabootsing van Supabase
 * Storage in het geheugen. De tests van src/apiIntegratie bootsen deze functies
 * zelf na, dus hier ligt vast welke map het is, welke naam een herstelpunt
 * krijgt en wat er opgeruimd wordt.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Stap = 'upload' | 'createBucket' | 'list' | 'download' | 'remove';
type Bestand = { inhoud: string; soort?: string };

const mem = vi.hoisted(() => ({
  // false = geen SUPABASE_SERVICE_ROLE_KEY, dan is er geen supabaseAdmin.
  sleutel: true,
  // map → bestanden. Een map die er niet in staat, bestaat nog niet.
  mappen: new Map<string, Map<string, Bestand>>(),
  // Per soort aanroep wat de volgende keren misloopt. null = die keer lukt het,
  // '' = geen fout en ook geen gegevens.
  mis: { upload: [], createBucket: [], list: [], download: [], remove: [] } as Record<Stap, Array<string | null>>,
  // Elke aanroep van de opslag, in volgorde. De opties bij het bewaren en bij de
  // lijst staan er niet bij: of die kloppen, blijkt uit wat er bewaard en gevonden wordt.
  stappen: [] as Array<[Stap, ...unknown[]]>,
}));

vi.mock('../api/_lib/db.js', () => {
  const fout = (tekst: string) => ({ data: null, error: tekst ? { message: tekst } : null });
  const stap = (soort: Stap, ...wat: unknown[]) => {
    mem.stappen.push([soort, ...wat]);
    const tekst = mem.mis[soort].shift() ?? null;
    return tekst === null ? null : fout(tekst);
  };
  const storage = {
    createBucket: async (map: string, opties?: unknown) => {
      const mislukt = stap('createBucket', map, opties);
      if (mislukt) return mislukt;
      if (mem.mappen.has(map)) return fout('The resource already exists');
      mem.mappen.set(map, new Map());
      return { data: { name: map }, error: null };
    },
    from: (map: string) => ({
      upload: async (naam: string, inhoud: Buffer, opties: { contentType?: string; upsert?: boolean } = {}) => {
        const mislukt = stap('upload', map, naam);
        if (mislukt) return mislukt;
        const bestanden = mem.mappen.get(map);
        if (!bestanden) return fout('Bucket not found');
        if (bestanden.has(naam) && !opties.upsert) return fout('The resource already exists');
        bestanden.set(naam, { inhoud: Buffer.from(inhoud).toString('utf8'), soort: opties.contentType });
        return { data: { path: naam }, error: null };
      },
      // Zoals Supabase: hoogstens honderd namen als er geen aantal gevraagd is.
      // Bewust in de volgorde van het bewaren, want sorteren doet de code zelf.
      // Een pad is een submap en geen begin van een naam. Submappen zijn er niet.
      list: async (pad?: string, opties: { limit?: number } = {}) => {
        const mislukt = stap('list', map);
        if (mislukt) return mislukt;
        const namen = pad ? [] : [...(mem.mappen.get(map)?.keys() ?? [])].slice(0, opties.limit ?? 100);
        return { data: namen.map((name) => ({ name })), error: null };
      },
      download: async (naam: string) => {
        const mislukt = stap('download', map, naam);
        if (mislukt) return mislukt;
        const bestand = mem.mappen.get(map)?.get(naam);
        return bestand ? { data: { text: async () => bestand.inhoud }, error: null } : fout('Object not found');
      },
      remove: async (namen: string[]) => {
        const mislukt = stap('remove', map, [...namen]);
        if (mislukt) return mislukt;
        for (const naam of namen) mem.mappen.get(map)?.delete(naam);
        return { data: namen.map((name) => ({ name })), error: null };
      },
    }),
  };
  return { supabase: null, db: null, get supabaseAdmin() { return mem.sleutel ? { storage } : null; } };
});

// Zoals op productie, zodat een andere map die alleen daar geldt ook opvalt.
Object.assign(process.env, { VERCEL: '1', VERCEL_ENV: 'production', NODE_ENV: 'production' });
const { getImportSnapshot, getLatestBackup, storeBackup, storeImportSnapshot } = await import('../api/_lib/storage.js');

const MAP = 'backups';
const zet = (naam: string, inhoud = '{}') => mem.mappen.get(MAP)!.set(naam, { inhoud, soort: 'application/json' });
const namen = () => [...mem.mappen.get(MAP)!.keys()].sort();
const soorten = () => mem.stappen.map(([soort]) => soort);
const nacht = (dag: string) => `vhb-backup-${dag}.json`;
const punt = (tijd: string) => `import-herstelpunt-${tijd}.json`;
const stand = (createdAt: string, extra: Record<string, unknown> = {}) => ({ createdAt, matrixRows: [], planning: [], ...extra }) as any;
// Genoeg andere bestanden om voorbij de eerste honderd namen te raken.
const vulMap = () => { for (let i = 0; i < 120; i++) zet(`ander-bestand-${i}.txt`); };

beforeEach(() => {
  mem.sleutel = true;
  mem.mappen.clear();
  mem.mappen.set(MAP, new Map());
  mem.mis = { upload: [], createBucket: [], list: [], download: [], remove: [] };
  mem.stappen = [];
  // De nachttaak loopt om twee uur UTC.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T02:00:00.000Z') });
});
afterEach(() => { vi.useRealTimers(); });

describe('een back-up bewaren', () => {
  const inhoud = JSON.stringify({ exportedAt: '2026-12-25T02:00:00.000Z', collections: { users: [{ name: 'Zoë Één', note: '€ 5, ‘ja’' }] } });

  it('zet de inhoud ongewijzigd als JSON in de map backups', async () => {
    expect(await storeBackup(nacht('2026-12-25'), inhoud)).toEqual({ removedOld: 0 });
    expect(mem.mappen).toEqual(new Map([[MAP, new Map([['vhb-backup-2026-12-25.json', { inhoud, soort: 'application/json' }]])]]));
    expect(mem.stappen).toEqual([['upload', MAP, 'vhb-backup-2026-12-25.json'], ['list', MAP]]);
  });

  it('vervangt een eerdere back-up van dezelfde dag', async () => {
    await storeBackup(nacht('2026-12-25'), '{"ronde":1}');
    await storeBackup(nacht('2026-12-25'), '{"ronde":2}');
    expect(namen()).toEqual([nacht('2026-12-25')]);
    expect(mem.mappen.get(MAP)!.get(nacht('2026-12-25'))!.inhoud).toBe('{"ronde":2}');
  });

  it('maakt de allereerste keer de map, niet openbaar, en bewaart dan alsnog', async () => {
    mem.mappen.clear();
    expect(await storeBackup(nacht('2026-12-25'), inhoud)).toEqual({ removedOld: 0 });
    expect(mem.stappen).toEqual([
      ['upload', MAP, nacht('2026-12-25')],
      ['createBucket', MAP, { public: false }],
      ['upload', MAP, nacht('2026-12-25')],
      ['list', MAP],
    ]);
    expect([...mem.mappen.keys()]).toEqual([MAP]);
    expect(mem.mappen.get(MAP)!.get(nacht('2026-12-25'))!.inhoud).toBe(inhoud);
  });

  it('zegt het als de map er niet kan komen, en probeert dan niet nog eens', async () => {
    mem.mappen.clear();
    mem.mis.createBucket = ['geen recht'];
    await expect(storeBackup(nacht('2026-12-25'), inhoud)).rejects.toThrow(/^Backups-bucket aanmaken mislukt: geen recht$/);
    expect(soorten()).toEqual(['upload', 'createBucket']);
  });

  it('zegt het als het bewaren ook in de nieuwe map mislukt', async () => {
    mem.mappen.clear();
    mem.mis.upload = [null, 'schijf vol'];
    await expect(storeBackup(nacht('2026-12-25'), inhoud)).rejects.toThrow(/^Back-up uploaden mislukt: schijf vol$/);
    expect(soorten()).toEqual(['upload', 'createBucket', 'upload']);
  });

  it('maakt bij een andere fout geen map en ruimt niets op', async () => {
    zet(nacht('2026-01-01'));
    mem.mis.upload = ['Payload too large'];
    await expect(storeBackup(nacht('2026-12-25'), inhoud)).rejects.toThrow(/^Back-up uploaden mislukt: Payload too large$/);
    expect(soorten()).toEqual(['upload']);
    expect(namen()).toEqual([nacht('2026-01-01')]);
  });
});

describe('oude back-ups opruimen', () => {
  it('houdt er om twee uur UTC dertig over, die van vannacht erbij', async () => {
    for (let d = 40; d >= 1; d--) zet(nacht(new Date(Date.UTC(2026, 11, 25 - d)).toISOString().slice(0, 10)));
    expect(await storeBackup(nacht('2026-12-25'), '{}')).toEqual({ removedOld: 11 });
    expect(namen()).toHaveLength(30);
    expect(namen()[0]).toBe(nacht('2026-11-26'));
    expect(namen()[29]).toBe(nacht('2026-12-25'));
  });

  it.each([
    ['precies dertig dagen oud blijft', '2026-12-25T00:00:00.000Z', true],
    ['één tel ouder gaat weg', '2026-12-25T00:00:00.001Z', false],
    ['een dag ouder gaat weg', '2026-12-26T00:00:00.000Z', false],
    ['één tel jonger blijft', '2026-12-24T23:59:59.999Z', true],
  ])('%s, gerekend vanaf middernacht UTC van de dag in de naam', async (_naam, nu, blijft) => {
    vi.setSystemTime(new Date(nu));
    zet(nacht('2026-11-25'));
    expect(await storeBackup('nieuw.json', '{}')).toEqual({ removedOld: blijft ? 0 : 1 });
    expect(namen()).toEqual(blijft ? ['nieuw.json', nacht('2026-11-25')] : ['nieuw.json']);
  });

  it('haalt alle oude in één keer weg, ook voorbij de eerste honderd namen', async () => {
    vulMap();
    for (const dag of ['2026-10-02', '2026-10-01', '2025-12-31']) zet(nacht(dag));
    expect(await storeBackup(nacht('2026-12-25'), '{}')).toEqual({ removedOld: 3 });
    expect(mem.stappen.filter(([soort]) => soort === 'remove')).toEqual([
      ['remove', MAP, [nacht('2026-10-02'), nacht('2026-10-01'), nacht('2025-12-31')]],
    ]);
    expect(namen()).toHaveLength(121);
  });

  it('blijft af van herstelpunten en van andere bestanden', async () => {
    const andere = [
      punt('2026-01-05T08-00-00-000Z'), 'kopie-vhb-backup-2026-01-05.json', 'VHB-backup-2026-01-05.json', 'leesmij.txt',
      'vhb-backup-2026-01-05.json.oud', 'vhb-backup-2026-01-05-voor-herstel.json', 'vhb-backup-2026-01-05xjson', 'vhb-backup-2026-1-5.json',
    ];
    for (const naam of andere) zet(naam);
    expect(await storeBackup(nacht('2026-12-25'), '{}')).toEqual({ removedOld: 0 });
    expect(soorten()).toEqual(['upload', 'list']);
    expect(namen()).toEqual([...andere, nacht('2026-12-25')].sort());
  });

  it.each([
    ['het weghalen mislukt', { remove: ['geen recht'] }, ['upload', 'list', 'remove']],
    ['de lijst mislukt', { list: ['storage onbereikbaar'] }, ['upload', 'list']],
    ['de lijst leeg terugkomt', { list: [''] }, ['upload', 'list']],
  ])('bewaart gewoon als %s, en telt dan niets', async (_naam, mis, stappen) => {
    zet(nacht('2026-01-01'));
    Object.assign(mem.mis, mis);
    expect(await storeBackup(nacht('2026-12-25'), '{}')).toEqual({ removedOld: 0 });
    expect(soorten()).toEqual(stappen);
    expect(namen()).toEqual([nacht('2026-01-01'), nacht('2026-12-25')]);
  });
});

describe('een herstelpunt bewaren', () => {
  const NU = '2026-12-24T22:41:07.123Z';
  const vol = stand(NU, {
    matrixRows: [{ sourceDate: '2026-12-28', assignments: { c1: '2101', c2: 'bv' } }],
    planning: [{ id: 'p1', date: '2026-12-28', line: '2101', driverId: 'c1', note: 'Zoë, € 5' }],
  });

  it('krijgt het tijdstip in de naam en komt er precies zo weer uit', async () => {
    const naam = await storeImportSnapshot(vol);
    expect(naam).toBe('import-herstelpunt-2026-12-24T22-41-07-123Z.json');
    expect(mem.stappen).toEqual([['upload', MAP, naam], ['list', MAP]]);
    expect(mem.mappen).toEqual(new Map([[MAP, new Map([[naam, { inhoud: JSON.stringify(vol), soort: 'application/json' }]])]]));
    expect(await getImportSnapshot(naam)).toEqual(vol);
  });

  it('vervangt een herstelpunt van hetzelfde tijdstip', async () => {
    await storeImportSnapshot(stand(NU));
    await storeImportSnapshot(vol);
    expect(namen()).toHaveLength(1);
    expect(await getImportSnapshot(punt('2026-12-24T22-41-07-123Z'))).toEqual(vol);
  });

  const dagen = ['03', '01', '05', '02', '04'].map((d) => punt(`2026-12-${d}T08-00-00-000Z`));

  it('houdt de vijf nieuwste en haalt de oudste weg', async () => {
    for (const naam of dagen) zet(naam);
    await storeImportSnapshot(vol);
    expect(namen()).toEqual([...dagen.filter((n) => !n.includes('12-01T')), punt('2026-12-24T22-41-07-123Z')].sort());
  });

  it('haalt niets weg zolang het er niet meer dan vijf zijn', async () => {
    // Een voor een erbij: ook met drie of vier mag er geen weg.
    for (const d of ['01', '02', '03', '04', '05']) await storeImportSnapshot(stand(`2026-12-${d}T08:00:00.000Z`));
    expect(namen()).toHaveLength(5);
    expect(soorten()).not.toContain('remove');
  });

  it('haalt er meer tegelijk weg als er te veel staan, ook voorbij de eerste honderd namen', async () => {
    vulMap();
    for (const naam of ['08', '06', '07'].map((d) => punt(`2026-11-${d}T08-00-00-000Z`)).concat(dagen)) zet(naam);
    await storeImportSnapshot(vol);
    expect(mem.stappen.at(-1)).toEqual(['remove', MAP, ['2026-11-06', '2026-11-07', '2026-11-08', '2026-12-01'].map((d) => punt(`${d}T08-00-00-000Z`))]);
    expect(namen().filter((n) => n.startsWith('import-herstelpunt-'))).toHaveLength(5);
  });

  it('telt een nachtelijke back-up of een ander bestand niet mee, en laat het staan', async () => {
    const andere = [nacht('2026-01-01'), nacht('2026-12-23'), nacht('2026-12-24'), 'import-verslag.json', 'oud-import-herstelpunt-1.json'];
    for (const naam of [...andere, ...dagen.slice(1)]) zet(naam);
    await storeImportSnapshot(vol);
    expect(soorten()).toEqual(['upload', 'list']);
    expect(namen()).toHaveLength(10);
  });

  it('maakt de allereerste keer de map, niet openbaar, en bewaart dan alsnog', async () => {
    mem.mappen.clear();
    const naam = await storeImportSnapshot(vol);
    expect(mem.stappen).toEqual([['upload', MAP, naam], ['createBucket', MAP, { public: false }], ['upload', MAP, naam], ['list', MAP]]);
    expect(await getImportSnapshot(naam)).toEqual(vol);
  });

  it.each([
    ['de map er niet kan komen', { createBucket: ['geen recht'] }, /^Backups-bucket aanmaken mislukt: geen recht$/, ['upload', 'createBucket']],
    ['het bewaren ook in de nieuwe map mislukt', { upload: [null, 'schijf vol'] }, /^Herstelpunt uploaden mislukt: schijf vol$/, ['upload', 'createBucket', 'upload']],
    ['het bewaren om iets anders mislukt', { upload: ['Payload too large'] }, /^Herstelpunt uploaden mislukt: Payload too large$/, ['upload']],
  ])('zegt het als %s', async (_naam, mis, tekst, stappen) => {
    mem.mappen.clear();
    Object.assign(mem.mis, mis);
    await expect(storeImportSnapshot(vol)).rejects.toThrow(tekst);
    expect(soorten()).toEqual(stappen);
  });

  it.each([
    ['het weghalen mislukt', { remove: ['geen recht'] }],
    ['de lijst mislukt', { list: ['storage onbereikbaar'] }],
    ['de lijst leeg terugkomt', { list: [''] }],
  ])('bewaart gewoon als %s', async (_naam, mis) => {
    for (const naam of dagen) zet(naam);
    Object.assign(mem.mis, mis);
    expect(await storeImportSnapshot(vol)).toBe(punt('2026-12-24T22-41-07-123Z'));
    expect(namen()).toHaveLength(6);
  });
});

describe('een herstelpunt teruglezen', () => {
  const NAAM = punt('2026-12-24T08-00-00-000Z');

  it('leest precies het gevraagde bestand uit de map backups', async () => {
    zet(punt('2026-12-24T09-00-00-000Z'), JSON.stringify(stand('later')));
    zet(NAAM, JSON.stringify(stand('gevraagd')));
    expect(await getImportSnapshot(NAAM)).toEqual(stand('gevraagd'));
    expect(mem.stappen).toEqual([['download', MAP, NAAM]]);
  });

  it.each([
    ['geen JSON', '{"matrixRows":[],"planning":['],
    ['leeg', ''],
    ['null', 'null'],
    ['zonder matrix', '{"createdAt":"x","planning":[]}'],
    ['zonder planning', '{"createdAt":"x","matrixRows":[]}'],
    ['met een matrix die geen lijst is', '{"createdAt":"x","matrixRows":{},"planning":[]}'],
    ['met een planning die geen lijst is', '{"createdAt":"x","matrixRows":[],"planning":{}}'],
  ])('geeft null bij een kapot of onvolledig herstelpunt: %s', async (_naam, inhoud) => {
    zet(NAAM, inhoud);
    expect(await getImportSnapshot(NAAM)).toBeNull();
  });

  it('geeft null als het bestand er niet is, niet gelezen kan worden of niets teruggeeft', async () => {
    // Er staat een ander naast, dat mag er niet stil voor in de plaats komen.
    zet(punt('2026-12-24T09-00-00-000Z'), JSON.stringify(stand('een ander')));
    expect(await getImportSnapshot(NAAM)).toBeNull();
    zet(NAAM, JSON.stringify(stand('wel goed')));
    mem.mis.download = ['storage onbereikbaar', ''];
    expect(await getImportSnapshot(NAAM)).toBeNull();
    expect(await getImportSnapshot(NAAM)).toBeNull();
    expect(await getImportSnapshot(NAAM)).toEqual(stand('wel goed'));
  });
});

describe('de laatste back-up teruglezen', () => {
  it('neemt de nieuwste op naam en leest alleen die', async () => {
    for (const dag of ['2026-12-23', '2026-12-24', '2025-12-31', '2026-09-30']) zet(nacht(dag), `inhoud van ${dag}, Zoë`);
    expect(await getLatestBackup()).toEqual({ filename: 'vhb-backup-2026-12-24.json', body: 'inhoud van 2026-12-24, Zoë' });
    expect(mem.stappen).toEqual([['list', MAP], ['download', MAP, 'vhb-backup-2026-12-24.json']]);
  });

  it('vindt wat er net bewaard is, ook voorbij de eerste honderd namen', async () => {
    vulMap();
    await storeBackup(nacht('2026-12-25'), '{"users":[]}');
    expect(await getLatestBackup()).toEqual({ filename: nacht('2026-12-25'), body: '{"users":[]}' });
  });

  it('kijkt niet naar herstelpunten of andere bestanden', async () => {
    const andere = [
      punt('2026-12-31T08-00-00-000Z'), 'vhb-backup-2026-12-31.json.oud', 'vhb-backup-nieuw.json',
      'vhb-backup-2026-12-31xjson', 'zz-vhb-backup-2026-12-31.json',
    ];
    for (const naam of andere) zet(naam);
    expect(await getLatestBackup()).toBeNull();
    expect(soorten()).toEqual(['list']);
    zet(nacht('2026-12-01'), 'de echte');
    expect(await getLatestBackup()).toEqual({ filename: nacht('2026-12-01'), body: 'de echte' });
  });

  it.each([
    ['een lege map', { list: [] }],
    ['een lijst zonder gegevens', { list: [''] }],
  ])('geeft null bij %s', async (_naam, mis) => {
    Object.assign(mem.mis, mis);
    expect(await getLatestBackup()).toBeNull();
  });

  it.each([
    ['de lijst mislukt', { list: ['storage onbereikbaar'] }, /^Back-uplijst ophalen mislukt: storage onbereikbaar$/],
    ['het ophalen mislukt', { download: ['Object not found'] }, /^Back-up downloaden mislukt: Object not found$/],
    ['het bestand niets teruggeeft', { download: [''] }, /^Back-up downloaden mislukt: leeg$/],
  ])('zegt het als %s', async (_naam, mis, tekst) => {
    // De vorige staat er nog, die mag er niet stil voor in de plaats komen.
    zet(nacht('2026-12-23'));
    zet(nacht('2026-12-24'));
    Object.assign(mem.mis, mis);
    await expect(getLatestBackup()).rejects.toThrow(tekst);
  });
});

describe('zonder de sleutel voor de server', () => {
  const BACKUP = /^Back-ups vereisen de service-role client \(SUPABASE_SERVICE_ROLE_KEY\)\.$/;
  const HERSTELPUNT = /^Herstelpunten vereisen de service-role client \(SUPABASE_SERVICE_ROLE_KEY\)\.$/;

  it.each([
    ['een back-up bewaren', () => storeBackup(nacht('2026-12-25'), '{}'), BACKUP],
    ['de laatste back-up teruglezen', () => getLatestBackup(), BACKUP],
    ['een herstelpunt bewaren', () => storeImportSnapshot(stand('2026-12-24T08:00:00.000Z')), HERSTELPUNT],
    ['een herstelpunt teruglezen', () => getImportSnapshot(punt('x')), HERSTELPUNT],
  ])('zegt %s wat er ontbreekt, en raakt de opslag niet aan', async (_naam, doe, tekst) => {
    mem.sleutel = false;
    await expect(doe()).rejects.toThrow(tekst);
    expect(mem.stappen).toEqual([]);
  });
});
