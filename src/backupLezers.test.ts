// @vitest-environment node
/**
 * De lezers van de back-up: alles of een fout. Een lijst die korter terugkomt
 * dan de tabel is, of een antwoord zonder rijen en zonder fout, mag nooit als
 * een volledige (of lege) lijst in het bestand belanden.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Vraag = { tabel: string; kolommen: string; telling: any; of?: string; orde: Array<[string, boolean]>; van: number; tot: number };
type Antwoord = { data: any; error: any; count?: number | null };
const nep = vi.hoisted(() => ({ vragen: [] as Vraag[], antwoord: null as null | ((v: Vraag) => Antwoord), admin: null as any }));

vi.mock('../api/_lib/db.js', () => ({
  supabase: null,
  get supabaseAdmin() { return nep.admin; },
  db: {
    from: (tabel: string) => {
      const v: Vraag = { tabel, kolommen: '', telling: undefined, orde: [], van: 0, tot: 999 };
      const q: any = {
        select: (kolommen: string, telling?: unknown) => { v.kolommen = kolommen; v.telling = telling; return q; },
        order: (kolom: string, opties?: { ascending?: boolean }) => { v.orde.push([kolom, opties?.ascending !== false]); return q; },
        range: (van: number, tot: number) => { v.van = van; v.tot = tot; return q; },
        or: (of: string) => { v.of = of; return q; }, neq: () => q, gte: () => q, eq: () => q,
        then: (ja: any, nee: any) => { nep.vragen.push(v); return Promise.resolve(nep.antwoord!(v)).then(ja, nee); },
      };
      return q;
    },
  },
}));

const {
  leesGeteld, leesBackupTabel, leesBackupAuthAccounts, leesBackupDekking, leesBackupDienstregelingen, leesBackupMatrix, leesBackupPlanningscodes, leesBackupRegistratie,
  leesBackupRitblaadje, leesBackupRitbladen, getCoverageExpectations, getDienstregelingen, getPlanningCodesData, getPlanningMatrixRows, getRitbladRijen,
  getActivityLog, getDiversionsData, getLeaveData, getPlanningData, getServicesAlle, getSwapsData, getUpdatesData, getUsersData, listUserDocuments,
} = await import('../api/_lib/storage.js');

const { buildBackupPayload, leesCollecties } = await import('../api/_lib/cron/backupInhoud.js');

const rijen = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i).padStart(5, '0') }));
/** Zoals PostgREST: hoogstens 1000 rijen per antwoord, het totaal alleen op vraag. */
const tabelMet = (alle: any[]) => (v: Vraag): Antwoord => ({
  data: v.telling?.head ? null : alle.slice(v.van, Math.min(v.tot + 1, v.van + 1000)), error: null, count: v.telling ? alle.length : null,
});

beforeEach(() => { nep.vragen = []; nep.antwoord = tabelMet([]); nep.admin = null; });

describe('een tabel lezen voor de back-up', () => {
  it.each([0, 1, 1000, 1001, 7300])('geeft alle %i rijen, in volgorde en zonder dubbele', async (n) => {
    nep.antwoord = tabelMet(rijen(n));
    expect(await leesBackupTabel('vehicles', { sorteer: ['id'] })).toEqual(rijen(n));
  });

  it('vraagt elke pagina in de volgorde van de hele sleutel, met alle kolommen tenzij anders gezegd', async () => {
    nep.antwoord = tabelMet(rijen(1001));
    await leesBackupTabel('vehicle_expiries', { sorteer: ['vehicle_id', 'soort'] });
    await leesBackupTabel('user_devices', { sorteer: ['user_id'], kolommen: 'user_id,name' });
    expect(nep.vragen.map((v) => [v.tabel, v.kolommen])).toEqual([
      ['vehicle_expiries', '*'], ['vehicle_expiries', '*'], ['user_devices', 'user_id,name'], ['user_devices', 'user_id,name'],
    ]);
    for (const v of nep.vragen.slice(0, 2)) expect(v.orde).toEqual([['vehicle_id', true], ['soort', true]]);
  });

  const fout = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
  it.each<[string, (v: Vraag) => Antwoord]>([
    ['een fout op de eerste pagina', () => fout],
    ['een fout op een latere pagina', (v) => (v.van > 0 ? fout : tabelMet(rijen(2500))(v))],
    ['een tabel die niet bestaat', () => ({ data: null, error: { code: '42P01', message: 'relation does not exist' } })],
    ['een antwoord zonder rijen en zonder fout', () => ({ data: null, error: null })],
    ['minder rijen dan de tabel er telt', (v) => ({ data: rijen(500).slice(v.van), error: null, count: 900 })],
    ['een latere pagina die te kort blijft', (v) => ({ ...tabelMet(rijen(v.van === 1000 ? 1400 : 2500))(v), count: v.telling ? 2500 : null })],
  ])('gooit bij %s, en geeft nooit een kortere lijst', async (_naam, antwoord) => {
    nep.antwoord = antwoord;
    await expect(leesBackupTabel('vehicles', { sorteer: ['id'] })).rejects.toBeTruthy();
  });
});

describe('een deel dat de gewone lezer van het portaal haalt', () => {
  const GEWOON: Array<[tabel: string, lees: () => Promise<unknown[]>]> = [
    ['users', getUsersData], ['planning', getPlanningData], ['services', getServicesAlle], ['diversions', getDiversionsData], ['updates', getUpdatesData],
    ['leave', getLeaveData], ['swaps', getSwapsData], ['user_documents', listUserDocuments], ['activity_log', () => getActivityLog({ max: 5000 })],
  ];
  const zonderRijen = (v: Vraag): Antwoord => (v.telling?.head ? { data: null, error: null, count: 12 } : { data: null, error: null });

  it.each(GEWOON)('%s: een antwoord zonder rijen is geen lege lijst', async (tabel, lees) => {
    nep.antwoord = zonderRijen;
    expect(await lees()).toEqual([]);
    await expect(leesGeteld(tabel, lees)).rejects.toThrow(`${tabel}: 0 rijen gekregen`);
  });

  it.each(GEWOON.map(([tabel]) => tabel))('%s: en zo leest de back-up het ook echt', async (tabel) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    nep.admin = { auth: { admin: { listUsers: async () => ({ data: { users: [], total: 0 }, error: null }) } } };
    nep.antwoord = (v) => (v.tabel === tabel ? zonderRijen(v) : tabelMet([])(v));
    const { delen } = await buildBackupPayload();
    const naam = ({ user_documents: 'userDocuments', activity_log: 'activityLog' } as Record<string, string>)[tabel] ?? tabel;
    expect(Object.keys(delen).filter((d) => 'ontbreekt' in delen[d])).toEqual(tabel === 'services' ? ['services', 'dienstregelingen'] : [naam]);
    log.mockRestore();
  });

  it('en zo stopt een herstel als de stand van nu niet volledig te lezen is', async () => {
    nep.antwoord = (v) => (v.tabel === 'leave' ? zonderRijen(v) : tabelMet([])(v));
    await expect(leesCollecties()).rejects.toThrow('leave: 0 rijen gekregen');
  });

  it('een echt lege tabel is wel een lege lijst, en een volle komt er helemaal in', async () => {
    expect(await leesGeteld('leave', getLeaveData)).toEqual([]);
    nep.antwoord = tabelMet(rijen(2500));
    expect(await leesGeteld('leave', getLeaveData)).toHaveLength(2500);
  });

  it.each<[string, Antwoord]>([
    ['een fout geeft', { data: null, error: { message: 'geen verbinding' } }], ['niets zegt', { data: null, error: null, count: null }],
  ])('kan de telling zelf niet, omdat ze %s, dan is dat een fout', async (_naam, telling) => {
    nep.antwoord = (v) => (v.telling?.head ? telling : tabelMet(rijen(3))(v));
    await expect(leesGeteld('leave', getLeaveData)).rejects.toBeTruthy();
  });

  it('gaat er tijdens het lezen een rij weg, dan is dat geen fout', async () => {
    let tellingen = 0;
    nep.antwoord = (v) => (v.telling?.head ? { data: null, error: null, count: tellingen++ === 0 ? 4 : 3 } : tabelMet(rijen(3))(v));
    expect(await leesGeteld('leave', getLeaveData)).toHaveLength(3);
  });

  it('het logboek telt dezelfde regels als het leest', async () => {
    await leesCollecties();
    const vragen = nep.vragen.filter((v) => v.tabel === 'activity_log');
    expect(vragen).toHaveLength(2);
    expect(vragen[0].of).toBeTruthy();
    expect(vragen[1].of).toBe(vragen[0].of);
  });
});

describe('de bestaande delen die een fout inslikten of op duizend rijen stopten', () => {
  const LEZERS: Array<[string, () => Promise<unknown>]> = [
    ['de dienstregelingen', leesBackupDienstregelingen], ['de planningscodes', leesBackupPlanningscodes], ['de planningsmatrix', leesBackupMatrix],
    ['de dekkingsverwachting', leesBackupDekking], ['de registratie van het laadplein', leesBackupRegistratie],
    ['de oude rij van het ritblad', leesBackupRitblaadje], ['de ritbladbundels', leesBackupRitbladen],
  ];
  it.each(LEZERS)('%s gooien bij een fout', async (_naam, lees) => {
    nep.antwoord = () => ({ data: null, error: { code: '42P01', message: 'relation does not exist' } });
    await expect(lees()).rejects.toBeTruthy();
  });

  it.each([['de matrix', leesBackupMatrix], ['de ritbladbundels', leesBackupRitbladen]])('%s komen er voorbij de duizend allemaal in', async (_naam, lees) => {
    nep.antwoord = tabelMet(rijen(1001));
    expect(await lees()).toHaveLength(1001);
  });

  // Een herstel leest deze vorm terug: ze moet gelijk blijven aan die van de gewone lezers.
  it.each<[string, () => Promise<unknown>, () => Promise<unknown>, any[]]>([
    ['dienstregelingen', leesBackupDienstregelingen, getDienstregelingen, [{ id: 'v1', naam: 'Zomer', geldig_vanaf: '2026-07-01', created_at: '2026-06-01', created_by: 'An' }]],
    ['planningscodes', leesBackupPlanningscodes, getPlanningCodesData, [{ code: 'bv', category: 'verlof', description: 'Betaald verlof', countsAsShift: false, isPaidAbsence: true, isDayOff: false }]],
    ['matrix', leesBackupMatrix, getPlanningMatrixRows, [{ id: 'm1', source_date: '2026-06-01', day_type: 'week', assignments: { An: '2101' }, raw_row: 'x' }]],
    ['dekkingsverwachting', leesBackupDekking, getCoverageExpectations, [{ day_type: ' week ', service_numbers: [2101, '2102'] }, { day_type: '', service_numbers: ['x'] }, { day_type: 'za', service_numbers: null }]],
    ['ritbladbundels', leesBackupRitbladen, getRitbladRijen, [{ id: 'current', filename: 'a.pdf', storage_path: 'p/a.pdf', uploaded_at: '2026-06-01', uploaded_by: 'An', size_bytes: 5, dienstregeling_id: null }]],
  ])('%s: zelfde vorm als de gewone lezer', async (_naam, voorBackup, gewoon, data) => {
    nep.antwoord = tabelMet(data);
    const uit = await voorBackup();
    expect(uit).toEqual(await gewoon());
    expect(Object.keys(uit as object).length).toBeGreaterThan(0);
  });

  it('zonder rij is de registratie leeg, en dat is geen fout', async () => {
    expect(await leesBackupRegistratie()).toBeNull();
  });
});

describe('veel rijen op hetzelfde tijdstip', () => {
  /** Zoals een database: wat de sortering gelijk laat, staat bij elke vraag in een andere volgorde. */
  const metWillekeur = (alle: any[]) => (v: Vraag): Antwoord => {
    const stap = nep.vragen.length * 137;
    const geschud = [...alle.slice(stap), ...alle.slice(0, stap)].sort((a, b) => {
      for (const [kolom, op] of v.orde) if (a[kolom] !== b[kolom]) return (a[kolom] < b[kolom] ? -1 : 1) * (op ? 1 : -1);
      return 0;
    });
    return tabelMet(geschud)(v);
  };
  const zelfdeTijd = (n: number, kolom: string) => rijen(n).map((rij) => ({ ...rij, [kolom]: '2026-06-01T03:00:00+00:00' }));

  it.each<[string, string, () => Promise<Array<{ id: string }>>]>([
    ['het logboek', 'created_at', () => getActivityLog({ sinceIso: null, max: Number.MAX_SAFE_INTEGER, metRuilBekeken: true }) as any],
    ['de documenten', 'uploaded_at', () => listUserDocuments() as any],
    ['de ritbladbundels', 'uploaded_at', () => leesBackupRitbladen()],
  ])('%s: geen enkele dubbel en geen enkele weg', async (_naam, kolom, lees) => {
    nep.antwoord = metWillekeur(zelfdeTijd(2500, kolom));
    const uit = (await lees()).map((r) => r.id);
    expect(uit).toHaveLength(2500);
    expect(new Set(uit).size).toBe(2500);
  });
});

describe('de aanmeldaccounts', () => {
  const accounts = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `u${i}`, email: i % 2 ? `u${i}@example.com` : undefined }));
  const admin = (alle: any[], faaltOp = 0) => ({ auth: { admin: { listUsers: async ({ page, perPage }: { page: number; perPage: number }) => (page === faaltOp
    ? { data: { users: [] }, error: { message: 'gateway timeout' } }
    : { data: { users: alle.slice((page - 1) * perPage, page * perPage) }, error: null }) } } });

  it('komen er allemaal in, ook voorbij de eerste duizend', async () => {
    nep.admin = admin(accounts(2001));
    const uit = await leesBackupAuthAccounts();
    expect(uit).toHaveLength(2001);
    expect(uit.slice(0, 2)).toEqual([{ id: 'u0', email: null }, { id: 'u1', email: 'u1@example.com' }]);
  });

  it.each([1, 2])('gooien als pagina %i een fout geeft', async (pagina) => {
    nep.admin = admin(accounts(1500), pagina);
    await expect(leesBackupAuthAccounts()).rejects.toBeTruthy();
  });

  it.each([[0, 5], [3, 5], [1000, 1500]])('gooien als er maar %i van de %i komen, zonder fout', async (gekregen, totaal) => {
    nep.admin = { auth: { admin: { listUsers: async ({ page }: { page: number }) => ({ data: { users: page === 1 ? accounts(gekregen) : [], total: totaal }, error: null }) } } };
    await expect(leesBackupAuthAccounts()).rejects.toThrow(`${gekregen} van de ${totaal}`);
  });

  it('gooien zonder beheerclient', async () => {
    await expect(leesBackupAuthAccounts()).rejects.toBeTruthy();
  });
});
