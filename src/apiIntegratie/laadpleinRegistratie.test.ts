// @vitest-environment node
import { inspect } from 'node:util';
import { api, baseUrl, KLOK_ISO, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// De registratie van het laadplein: één rij met wat het portaal en de beheerder
// van de palen afspraken. Deze tests volgen die rij in alles wat ze gebruikt:
// de back-up, de stand voor beheerders, de toegang voor de andere kant, de
// aanmelding van de andere kant en het ophalen. De echte lezing draait hier
// tegen de nagebootste database van het harnas.
//
// Alle sleutels zijn verzonnen, en er gaat niets echt naar buiten.
const EERSTE = 'test-token-a'; // uit het harnas, geldt tot de registratie rond is
const EIGEN = 'test-token-b'; // gaf het portaal aan de andere kant
const ANDERE = 'test-token-c'; // kreeg het portaal van de andere kant
const NIEUWE = 'test-token-d';
const base64 = (tekst: string) => Buffer.from(tekst, 'utf8').toString('base64');
/** Elke verzonnen sleutel, gewoon en in base64. */
const SLEUTEL = /test-token|dGVzdC10b2tlbi/;

const PALEN = 'https://laadplein.example.com/ocpi/2.2.1';
const RIJ = {
  id: 'default',
  our_token_b: EIGEN,
  cpo_token_c: ANDERE,
  cpo_party_id: 'XYZ',
  cpo_country_code: 'NL',
  cpo_endpoints: [
    { identifier: 'credentials', role: 'RECEIVER', url: `${PALEN}/credentials` },
    { identifier: 'sessions', role: 'RECEIVER', url: `${PALEN}/ontvangst` },
    { identifier: 'sessions', role: 'SENDER', url: `${PALEN}/sessions` },
    { identifier: 'locations', url: `${PALEN}/locations` },
  ],
  ocpi_version: '2.2',
  registered_at: '2026-06-01T08:00:00+00:00',
  updated_at: '2026-06-01T08:00:05+00:00',
};
const zetRijen = (...rijen: Array<Record<string, unknown>>) => { mem.loonRijen.ocpi_registration = rijen; };

const ADMIN = { token: 'tok-admin' };
const CRON = { headers: { Authorization: 'Bearer test-cron-secret' } };
const metSleutel = (sleutel: string) => ({ headers: { Authorization: `Token ${sleutel}` } });

/** Zoals api(), maar in het antwoord mag geen enkele sleutel staan. Alleen het
 *  antwoord op een aanmelding geeft er een mee, zo hoort het. */
const vraag = async (...gevraagd: Parameters<typeof api>) => {
  const res = await api(...gevraagd);
  expect(JSON.stringify([res.json, [...res.headers]]), gevraagd[1]).not.toMatch(SLEUTEL);
  return res;
};
/** Wat elke sleutel krijgt, op beide adressen en in beide schrijfwijzen. */
const toegang = async (...sleutels: string[]) => {
  const uit = [];
  for (const sleutel of sleutels) {
    const antwoorden = new Set<number>();
    for (const pad of ['/api/ocpi/versions', '/api/ocpi/2.2.1']) {
      for (const vorm of [sleutel, base64(sleutel)]) antwoorden.add((await vraag('GET', pad, metSleutel(vorm))).status);
    }
    uit.push([...antwoorden].join(' en '));
  }
  return uit;
};
/** De registratie in de back-up van de nacht. De download geeft ze nooit mee,
 *  zegt dat zelf, en leest ze niet: hoe het met de rij staat maakt er niets uit. */
const inBackup = async (leesbaar = true) => {
  const vooraf = logboek.length;
  const download = await vraag('GET', '/api/backup', ADMIN);
  expect(download.status).toBe(200);
  expect(download.json).not.toHaveProperty('ocpiRegistration');
  expect(download.json.delen.ocpiRegistration).toEqual({ rijen: 0, weggelaten: 1 });
  expect(logboek.slice(vooraf).filter((regel) => /registrat/i.test(regel))).toEqual([]);
  const nacht = await vraag('GET', '/api/cron/backup', CRON);
  expect([nacht.status, nacht.json.success, nacht.json.integrity.ok]).toEqual([200, true, leesbaar]);
  // Een lezing die mislukt is niet hetzelfde als geen rij: de nachtelijke controle noemt het deel.
  if (leesbaar) expect(nacht.json.integrity.issues).toEqual([]);
  else expect(nacht.json.integrity.issues).toContain("deel 'ocpiRegistration' ontbreekt: kon niet gelezen worden");
  const bewaard = JSON.parse(String(mem.laatsteBackup!.body));
  expect(bewaard).toHaveProperty('ocpiRegistration');
  return bewaard.ocpiRegistration;
};
/** Volgt de vraag naar de registratie. Alle andere tabellen antwoorden gewoon. */
const volgTabel = async (doe: (vraag: any) => any) => {
  const { db } = await import('../../api/_lib/db.js');
  const echt = db!.from;
  vi.spyOn(db!, 'from').mockImplementation(((tabel: string) => (tabel === 'ocpi_registration' ? doe(echt(tabel)) : echt(tabel))) as typeof echt);
};

let logboek: string[];
/** Wat er naar buiten ging, met de sleutel die meeging. */
let buiten: Array<{ adres: string; sleutel: string | null }>;
beforeEach(() => {
  logboek = [];
  for (const soort of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, soort).mockImplementation((...regel) => {
      logboek.push(`${soort}: ${regel.map((deel) => (typeof deel === 'string' ? deel : inspect(deel, { depth: null }))).join(' ')}`);
    });
  }
  buiten = [];
  const echt = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (doel, init) => {
    if (String(doel).startsWith(baseUrl)) return echt(doel, init);
    buiten.push({ adres: String(doel), sleutel: new Headers(init?.headers).get('Authorization') });
    return Response.json({ status_code: 1000, data: [] });
  });
  vi.stubEnv('OCPI_ALLOWED_HOSTS', 'laadplein.example.com');
  mem.hartslagen = [];
  Object.assign(mem.loonRijen, { ocpi_registration: [], ocpi_sessions: [], ocpi_power_snapshots: [], ocpi_dagpieken: [] });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  // Ook in het logboek, bij de crons en in een mail staat er nooit een sleutel.
  const rest = inspect([logboek, mem.activity, mem.hartslagen, mem.emailsSent], { depth: null, maxArrayLength: null, maxStringLength: null });
  expect(rest).not.toMatch(SLEUTEL);
});

const NIET_GEREGISTREERD = 'OCPI nog niet geregistreerd (geen Token C).';
const NIETS_OPGEHAALD = { success: false, locations: 0, evses: 0, connectors: 0, sessions: 0, errors: [NIET_GEREGISTREERD] };

describe('registratie van het laadplein: er is geen rij', () => {
  it('de back-up van de nacht gaat door, met een leeg veld', async () => {
    expect(await inBackup()).toBeNull();
  });

  it('de stand voor beheerders zegt dat er niets geregistreerd is', async () => {
    expect((await vraag('GET', '/api/ocpi/status', ADMIN)).json).toEqual({
      registered: false, ocpiVersion: null, cpoPartyId: null, cpoCountryCode: null, endpoints: [], registeredAt: null, configured: false,
    });
  });

  it('alleen de eerste sleutel geldt', async () => {
    expect(await toegang(EERSTE, EIGEN, ANDERE)).toEqual(['200', '401', '401']);
  });

  it('het ophalen stopt met een uitleg, voor er iets naar buiten gaat', async () => {
    expect(await vraag('POST', '/api/ocpi/sync', ADMIN)).toMatchObject({ status: 200, json: NIETS_OPGEHAALD });
    expect(logboek).toEqual([]);
    expect(await vraag('GET', '/api/cron/ocpi-sync', CRON)).toMatchObject({ status: 200, json: NIETS_OPGEHAALD });
    // Het label staat apart van de haken: aan één stuk maakt Tailwind er een stijl van in de app, want dat leest ook de tests.
    expect(logboek).toEqual([`warn: [${'cron-ocpi:all'}] 1 fout(en): ${NIET_GEREGISTREERD}`]);
    // Het teken dat de cron gelukt is, blijft dan uit.
    expect(mem.hartslagen).toEqual([]);
    expect(buiten).toEqual([]);
  });

  // De drie andere standen van de lezing, elk naast de antwoorden van hierboven.
  it.each([
    ['een databasefout', () => volgTabel((q) => Object.assign(q, { _run: async () => ({ data: RIJ, error: { message: 'canceling statement due to statement timeout' } }) }))],
    ['een uitval', () => volgTabel((q) => Object.assign(q, { _run: async () => { throw new TypeError('fetch failed'); } }))],
    ['geen database', async () => { vi.spyOn(await import('../../api/_lib/db.js'), 'db', 'get').mockReturnValue(null); }],
  ])('ook bij %s liggen alle antwoorden vast', async (_naam, zet) => {
    const antwoorden = async (leesbaar: boolean) => {
      logboek = [];
      const backup = await inBackup(leesbaar);
      // De back-up noemt in het logboek wat ze niet kon lezen. Van al de rest blijft het logboek gelijk.
      expect(logboek.some((regel) => regel.includes("deel 'ocpiRegistration' ontbreekt"))).toBe(!leesbaar);
      logboek = [];
      return {
        backup,
        stand: (await vraag('GET', '/api/ocpi/status', ADMIN)).json,
        toegang: await toegang(EERSTE, EIGEN, ANDERE),
        ophalen: [(await vraag('POST', '/api/ocpi/sync', ADMIN)).json, (await vraag('GET', '/api/cron/ocpi-sync', CRON)).json],
        logboek,
      };
    };
    const zonderRij = await antwoorden(true);
    zetRijen(RIJ);
    await zet();
    expect(await antwoorden(false)).toEqual(zonderRij);
    expect(buiten).toEqual([]);
  });
});

describe('registratie van het laadplein: de rij staat er', () => {
  it('de hele rij gaat mee in de back-up van de nacht, en alleen die', async () => {
    // De echte tabel laat maar één rij toe. De eerste toont dat er naar de juiste gevraagd wordt.
    zetRijen({ ...RIJ, id: 'ander', cpo_party_id: 'ABC' }, RIJ);
    // De nagebootste database geeft altijd alle kolommen, de echte alleen wat er gevraagd wordt.
    const kolommen: unknown[] = [];
    await volgTabel((q) => ({ ...q, select: (gevraagd: unknown) => { kolommen.push(gevraagd); return q; } }));
    expect(await inBackup()).toEqual(RIJ);
    // Eén keer: alleen de nacht leest de rij, de download niet.
    expect(kolommen).toEqual(['*']);
    // Het nakijken van de back-up en een herstel zonder schrijven lezen de rij ook, maar geven ze niet terug.
    expect(await vraag('GET', '/api/cron/restore-proef', CRON)).toMatchObject({ status: 200, json: { success: true } });
    expect((await vraag('POST', '/api/restore?droog=1', { ...ADMIN, body: JSON.parse(String(mem.laatsteBackup!.body)) })).json).toMatchObject({ droog: true });
  });

  it('de stand voor beheerders toont wie en wat, zonder adres en zonder sleutel', async () => {
    zetRijen(RIJ);
    expect((await vraag('GET', '/api/ocpi/status', ADMIN)).json).toEqual({
      registered: true, ocpiVersion: '2.2', cpoPartyId: 'XYZ', cpoCountryCode: 'NL',
      endpoints: [
        { identifier: 'credentials', role: 'RECEIVER' }, { identifier: 'sessions', role: 'RECEIVER' },
        { identifier: 'sessions', role: 'SENDER' }, { identifier: 'locations', role: null },
      ],
      registeredAt: '2026-06-01T08:00:00+00:00', configured: false,
    });
  });

  it('halverwege, met alleen onze eigen sleutel, is er nog niets geregistreerd', async () => {
    const halverwege = { ...RIJ, cpo_token_c: null, cpo_party_id: null, cpo_country_code: null, cpo_endpoints: null, registered_at: null };
    zetRijen(halverwege);
    expect(await inBackup()).toEqual(halverwege);
    expect((await vraag('GET', '/api/ocpi/status', ADMIN)).json).toMatchObject({ registered: false, ocpiVersion: '2.2', endpoints: [], registeredAt: null });
    expect((await vraag('POST', '/api/ocpi/sync', ADMIN)).json).toEqual(NIETS_OPGEHAALD);
    expect(await toegang(EERSTE, EIGEN, ANDERE)).toEqual(['200', '200', '401']);
  });

  it('alleen onze eigen sleutel geldt nog, en elke vraag leest opnieuw welke dat is', async () => {
    zetRijen(RIJ);
    expect(await toegang(EERSTE, EIGEN, ANDERE, NIEUWE)).toEqual(['401', '200', '401', '401']);
    zetRijen({ ...RIJ, our_token_b: NIEUWE });
    expect(await toegang(EERSTE, EIGEN, ANDERE, NIEUWE)).toEqual(['401', '401', '401', '200']);
  });

  it('het ophalen gaat naar de adressen uit de rij, met de sleutel van de andere kant', async () => {
    zetRijen(RIJ);
    const gelukt = { success: true, locations: 0, evses: 0, connectors: 0, sessions: 0, errors: [] };
    const sleutel = `Token ${base64(ANDERE)}`;
    const vanaf = encodeURIComponent(new Date(Date.parse(KLOK_ISO) - 2 * 24 * 3600 * 1000).toISOString());
    const verwacht = [{ adres: `${PALEN}/locations?limit=100`, sleutel }, { adres: `${PALEN}/sessions?date_from=${vanaf}&limit=100`, sleutel }];
    expect((await vraag('POST', '/api/ocpi/sync', ADMIN)).json).toEqual(gelukt);
    expect(buiten).toEqual(verwacht);
    // Het adres met de juiste rol telt, waar het ook staat en hoe de rol ook geschreven is.
    zetRijen({ ...RIJ, cpo_endpoints: [...RIJ.cpo_endpoints, RIJ.cpo_endpoints[1]].map((e) => ({ ...e, role: e.role?.toLowerCase() })) });
    expect((await vraag('GET', '/api/cron/ocpi-sync', CRON)).json).toEqual(gelukt);
    expect(buiten).toEqual([...verwacht, ...verwacht]);
    expect(mem.hartslagen).toEqual([{ naam: 'ocpi-sync', details: 'Sync ok (all).' }]);
  });

  it('een adres in de rij dat niet toegestaan is, krijgt geen vraag, en het andere wel', async () => {
    for (const [deel, ander] of [['locations', 'sessions'], ['sessions', 'locations']]) {
      zetRijen({ ...RIJ, cpo_endpoints: RIJ.cpo_endpoints.map((e) => (e.identifier === deel ? { ...e, url: `https://elders.example.com/${deel}` } : e)) });
      buiten = [];
      expect((await vraag('POST', '/api/ocpi/sync', ADMIN)).json).toMatchObject({
        success: false, errors: [`${deel}: OCPI: sender-endpoint '${deel}' wijst naar een niet-toegestane host (elders.example.com).`],
      });
      expect(buiten.map((b) => new URL(b.adres).pathname)).toEqual([`/ocpi/2.2.1/${ander}`]);
    }
  });

  it('verdwijnt de sleutel of de hele rij tijdens het ophalen, dan zegt elk deel het zelf', async () => {
    zetRijen(RIJ);
    // De eerste lezing beslist of er iets op te halen valt, daarna leest elk deel zelf.
    const lezingen = [[RIJ], [{ ...RIJ, cpo_token_c: null }], []];
    await volgTabel((q) => { zetRijen(...(lezingen.shift() ?? [])); return q; });
    const uitleg = 'OCPI: nog niet geregistreerd (geen Token C). Voer eerst de handshake uit.';
    expect((await vraag('POST', '/api/ocpi/sync', ADMIN)).json).toEqual({ ...NIETS_OPGEHAALD, errors: [`locations: ${uitleg}`, `sessions: ${uitleg}`] });
    expect([lezingen, buiten]).toEqual([[], []]);
  });
});

describe('registratie van het laadplein: de andere kant meldt zich aan', () => {
  /** Zoals vraag(), maar op één plaats in het antwoord staat de eigen sleutel. */
  const aanmelding = async (sleutel: string, body: Record<string, unknown>) => {
    const res = await api('POST', '/api/ocpi/2.2.1/credentials', { ...metSleutel(base64(sleutel)), body });
    const { token: _eigen, ...rest } = res.json.data ?? {};
    expect(JSON.stringify([{ ...res.json, data: rest }, [...res.headers]])).not.toMatch(SLEUTEL);
    return res;
  };

  it('de eerste keer komt er een eigen sleutel bij, en daarna geldt alleen die nog', async () => {
    const res = await aanmelding(EERSTE, { token: ANDERE, roles: [{ role: 'CPO', party_id: 'XYZ', country_code: 'NL' }] });
    expect(res.status).toBe(200);
    const eigen = res.json.data.token;
    expect(eigen).toMatch(/^[\w-]{43}$/);
    expect(mem.loonRijen.ocpi_registration).toEqual([{
      id: 'default', our_token_b: eigen, cpo_token_c: ANDERE, cpo_party_id: 'XYZ', cpo_country_code: 'NL', cpo_endpoints: null,
      ocpi_version: '2.2.1', registered_at: KLOK_ISO, updated_at: KLOK_ISO,
    }]);
    expect(await toegang(EERSTE, eigen, ANDERE)).toEqual(['401', '200', '401']);
    expect((await vraag('GET', '/api/ocpi/status', ADMIN)).json).toMatchObject({ registered: true, cpoPartyId: 'XYZ', registeredAt: KLOK_ISO });
    expect(logboek).toEqual([]);
  });

  it('een volgende keer blijft staan wat de aanmelding niet noemt', async () => {
    zetRijen(RIJ);
    const bewaard = { ...RIJ, ocpi_version: '2.2.1', registered_at: KLOK_ISO, updated_at: KLOK_ISO };
    for (const [body, verwacht] of [[{}, bewaard], [{ token: NIEUWE }, { ...bewaard, cpo_token_c: NIEUWE }]] as const) {
      const res = await aanmelding(EIGEN, body);
      expect(res).toMatchObject({ status: 200, json: { status_code: 1000, data: { token: EIGEN, url: 'https://test.example/api/ocpi/versions' } } });
      expect(mem.loonRijen.ocpi_registration).toEqual([verwacht]);
    }
  });

  it('lukt het bewaren niet, dan krijgt de andere kant een fout zonder uitleg', async () => {
    zetRijen(RIJ);
    const mislukt = { data: null, error: { message: 'canceling statement due to statement timeout' } };
    await volgTabel((q) => { const echt = q._run; return Object.assign(q, { _run: async () => (q._op === 'upsert' ? mislukt : echt()) }); });
    const res = await aanmelding(EIGEN, { token: NIEUWE });
    expect(res.status).toBe(500);
    expect(res.json).toEqual({ status_code: 3000, status_message: 'Credentials verwerken mislukt.', timestamp: KLOK_ISO });
    expect(mem.loonRijen.ocpi_registration).toEqual([RIJ]);
    expect(logboek).toEqual(['error: [ocpi] credentials verwerken mislukt: OCPI-registratie opslaan mislukt: ' + mislukt.error.message]);
  });

  it('met een sleutel die niet geldt verandert er niets', async () => {
    zetRijen(RIJ);
    for (const sleutel of [EERSTE, ANDERE, NIEUWE]) expect((await aanmelding(sleutel, { token: NIEUWE })).status).toBe(401);
    expect(mem.loonRijen.ocpi_registration).toEqual([RIJ]);
  });
});
