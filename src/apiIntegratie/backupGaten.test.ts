// @vitest-environment node
/**
 * De back-up die de beheerder zelf downloadt, zegt in een kop van het antwoord
 * welke delen niet gelezen konden worden. Het scherm leest die kop en niet het
 * bestand, dat is te groot. Alleen verzonnen gegevens.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, invalidateUsersCache, mem } from './harnas';
import { buildBackupPayload } from '../../api/_lib/cron/backupInhoud';
import { mountHandmatigeBackup } from '../../api/_lib/cron/handmatigeBackup';
import { naslagDelen } from '../../api/_lib/cron/backupLijst';

const KOP = 'x-backup-ontbreekt';
const ADMIN = { token: 'tok-admin' };
const opslag = async () => (await import('../../api/_lib/storage.js')) as any;
const download = () => api('GET', '/api/backup', ADMIN);

/** De namen in de kop, of de tekst "geen kop". */
const ontbreekt = ({ headers }: { headers: Headers }): string[] | 'geen kop' => {
  const kop = headers.get(KOP);
  return kop === null ? 'geen kop' : JSON.parse(decodeURIComponent(kop));
};
/** Alles wat er naast het bestand in het antwoord staat. */
const koppen = ({ headers }: { headers: Headers }) => [...headers].map(([naam, waarde]) => `${naam}: ${decodeURIComponent(waarde)}`).join('\n');

/** Wat geen tabel is, met de lezer uit de opslag. */
const REFERENTIES: Record<string, string> = {
  authUsers: 'leesBackupAuthAccounts', userDocuments: 'listUserDocuments', ritblaadje: 'leesBackupRitblaadje', ritbladen: 'leesBackupRitbladen',
};
const DELEN = [...Object.keys(REFERENTIES), ...naslagDelen().map((d) => d.tabel)];

/** Maakt deze delen onleesbaar, met een fout zoals de databank ze geeft. */
const maakStuk = async (delen: readonly string[], fout = 'statement timeout') => {
  const laag = await opslag();
  const echt = laag.leesBackupTabel;
  vi.spyOn(laag, 'leesBackupTabel').mockImplementation(async (tabel: any, opties: any) => {
    if (delen.includes(tabel)) throw new Error(fout);
    return echt(tabel, opties);
  });
  for (const deel of delen) if (REFERENTIES[deel]) vi.spyOn(laag, REFERENTIES[deel]).mockRejectedValue(new Error(fout));
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const { tabel, sorteer } of naslagDelen()) {
    mem.loonRijen[tabel] = [1, 2, 3].map((n) => ({ ...Object.fromEntries(sorteer.map((sleutel) => [sleutel, String(n)])), waarde: n }));
  }
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('er ontbreekt een deel', () => {
  it('werkprestaties, defecten en looncodes: het bestand komt er, en de kop noemt ze', async () => {
    await maakStuk(['vehicle_work', 'vehicle_defects', 'loon_codes']);
    const res = await download();
    expect(res.status).toBe(200);
    expect([res.json.naslag.vehicle_work, res.json.naslag.vehicle_defects, res.json.naslag.loon_codes]).toEqual([null, null, null]);
    expect(ontbreekt(res)).toEqual(['defecten', 'werkprestaties', 'looncodes']);
  });

  it('de lijst van deze proef is die van de back-up zelf', async () => {
    const { json } = await download();
    expect(Object.keys(json.delen).filter((naam) => !(naam in json.collections) && naam !== 'ocpiRegistration').sort()).toEqual([...DELEN].sort());
  });

  it.each(DELEN)('%s: de kop noemt precies dat ene deel, in gewone woorden', async (deel) => {
    await maakStuk([deel]);
    const res = await download();
    expect([res.status, res.json.delen[deel]]).toEqual([200, { ontbreekt: 'kon niet gelezen worden' }]);
    const namen = ontbreekt(res);
    expect(namen).toHaveLength(1);
    expect(namen[0]).toMatch(/^[a-z][a-z -]+$/);
    // Zonder eigen naam heet een deel zo. Elk deel van nu heeft er een.
    expect(namen[0]).not.toBe('een ander deel');
  });

  it('alles wat kan ontbreken tegelijk: elke naam één keer, en de kop blijft klein', async () => {
    await maakStuk(DELEN);
    const res = await download();
    const namen = ontbreekt(res) as string[];
    expect(new Set(namen).size).toBe(namen.length);
    // De oude ritbladen en die van nu zijn voor de beheerder hetzelfde.
    expect(namen).toHaveLength(DELEN.length - 1);
    expect(res.headers.get(KOP)).toMatch(/^[\x21-\x7e]+$/);
    expect(res.headers.get(KOP)!.length).toBeLessThan(2000);
  });

  it('geen fouttekst van de databank en geen naam van iemand', async () => {
    await maakStuk(DELEN, 'relation "public.vehicle_work" does not exist (rij van Anna Voorbeeld, anna@voorbeeld.test)');
    const res = await download();
    expect(ontbreekt(res)).toContain('werkprestaties');
    expect(koppen(res)).not.toMatch(/relation|exist|public|vehicle|_work|Anna|@|gelezen/i);
  });
});

describe('alles zit erin', () => {
  it('dan zegt de kop dat ook: een lege lijst, niet geen kop', async () => {
    const res = await download();
    expect(Object.values<object>(res.json.delen).filter((deel) => 'ontbreekt' in deel)).toEqual([]);
    expect(ontbreekt(res)).toEqual([]);
  });

  it('de registratie van het laadplein blijft er bewust uit en is geen gat, ook niet als ze niet te lezen is', async () => {
    const lees = vi.spyOn(await opslag(), 'leesBackupRegistratie').mockRejectedValue(new Error('statement timeout'));
    const volledig = await download();
    expect(ontbreekt(volledig)).toEqual([]);
    await maakStuk(['vehicle_work']);
    const met = await download();
    expect(ontbreekt(met)).toEqual(['werkprestaties']);
    for (const res of [volledig, met]) expect(koppen(res)).not.toMatch(/registrat|ocpi|laadplein/i);
    expect(lees).not.toHaveBeenCalled();
  });

  it('instellingen die er bewust niet in zitten zijn geen gat', async () => {
    mem.loonRijen.app_settings = [{ key: 'filmnummers', value: 1 }, { key: 'rooster_melding_wachtrij', value: 1 }];
    const res = await download();
    expect(res.json.delen.app_settings).toEqual({ rijen: 1, weggelaten: 1 });
    expect(ontbreekt(res)).toEqual([]);
  });
});

describe('wat niet verandert', () => {
  /** Roept de route op met een antwoord dat alles bijhoudt, in volgorde. */
  const rechtstreeks = async () => {
    let route: any;
    mountHandmatigeBackup({ get: (_pad: string, ...stappen: any[]) => { route = stappen[stappen.length - 1]; } } as any);
    const volgorde: string[] = [];
    const stukken: Buffer[] = [];
    await route({}, {
      setHeader: (naam: string) => { volgorde.push(naam.toLowerCase()); },
      write: (stuk: Buffer) => { volgorde.push('stuk'); stukken.push(stuk); },
      end: () => { volgorde.push('einde'); },
    });
    return { volgorde, stukken };
  };

  it.each([['volledig', []], ['met een gat', ['vehicle_work', 'authUsers']]])('het bestand is letterlijk wat de back-up geeft, in stukken: %s', async (_geval, stuk) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-15T10:00:00Z') });
    mem.loonRijen.meldingen = Array.from({ length: 900 }, (_, i) => ({ id: String(i).padStart(4, '0'), tekst: '€é😀'.repeat(700) }));
    await maakStuk(stuk);
    const verwacht = JSON.stringify(await buildBackupPayload({ strikt: true, zonder: ['ocpiRegistration'] }));
    const { volgorde, stukken } = await rechtstreeks();
    expect(Buffer.concat(stukken).equals(Buffer.from(verwacht, 'utf8'))).toBe(true);
    expect(stukken.length).toBeGreaterThan(5);
    expect(Math.max(...stukken.map((s) => s.length))).toBeLessThanOrEqual(1024 * 1024);
    // Alle koppen gaan voor het eerste stuk, en daarna komt alleen nog het bestand.
    expect(volgorde.slice(volgorde.indexOf('stuk'))).toEqual([...stukken.map(() => 'stuk'), 'einde']);
  });

  it.each([['een planner', 'tok-planner', 403], ['een chauffeur', 'tok-a', 403], ['wie niet aangemeld is', undefined, 401]])('%s krijgt niets, ook geen kop', async (_wie, token, status) => {
    await maakStuk(['vehicle_work']);
    const res = await api('GET', '/api/backup', { token });
    expect([res.status, ontbreekt(res)]).toEqual([status, 'geen kop']);
    expect(res.json).not.toHaveProperty('delen');
  });

  it('een technieker met een goedgekeurd toestel krijgt niets, en dat komt door de rol', async () => {
    const tom = { id: '5', name: 'Tom Technieker', email: 'tech@vhb.be', role: 'technieker', isActive: true };
    mem.users.push(tom);
    mem.devices.push({ userId: '5', deviceToken: 'dev-ok', name: 'Tablet garage', status: 'approved', createdAt: '', lastSeenAt: '', approvedAt: '', approvedBy: 'auto' });
    invalidateUsersCache();
    await maakStuk(['vehicle_work']);
    const res = await api('GET', '/api/backup', { token: 'tok-tech' });
    expect([res.status, res.json, ontbreekt(res)]).toEqual([403, { error: 'Onvoldoende rechten.' }, 'geen kop']);
    // Dezelfde persoon op hetzelfde toestel, maar dan als beheerder.
    tom.role = 'admin';
    invalidateUsersCache();
    expect((await api('GET', '/api/backup', { token: 'tok-tech' })).status).toBe(200);
  });

  it('ontbreekt er iets wat een herstel terugzet, dan komt er geen bestand en ook geen kop', async () => {
    vi.spyOn(await opslag(), 'getLeaveData').mockRejectedValue(new Error('statement timeout'));
    const res = await download();
    expect([res.status, res.json, ontbreekt(res)]).toEqual([500, { error: 'Back-up genereren is mislukt' }, 'geen kop']);
  });
});
