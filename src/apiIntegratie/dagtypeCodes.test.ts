// @vitest-environment node
import { api, baseUrl, KLOK_ISO, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// De dagtypecodes van De Lijn met hun portaaltype (Dienstopbouw, tabblad
// Dagtypes): wie ze leest, wie ze bewaart en wat de dekking ermee doet. De
// echte opslag draait hier tegen de mini-PostgREST van het harnas. Elders in
// deze map komt de koppeling van de dekking uit mem.dagtypeCodeKoppeling;
// onderaan dit bestand leest ze de tabel echt.
const PAD = '/api/dienstopbouw/dagtypes';
const LEESFOUT = 'Kon de dagtypes niet lezen.';
const BEWAARFOUT = 'Kon het dagtype niet bewaren.';
const GEEN_TABEL = '{"error":"De dienstopbouw-tabellen bestaan nog niet: draai supabase/2026-09-13_service_segments.sql in de SQL Editor."}';
const GEEN_DATABASE = 'Supabase is niet geconfigureerd. Stel SUPABASE_URL en SUPABASE_SERVICE_ROLE_KEY in als env vars.';

const rij = (code: string, extra: Record<string, unknown> = {}) => ({
  code, omschrijving: `Dag ${code}`, periode: '2', aantal_per_jaar: 10, portaal_dagtype: 'schooldag', updated_at: '2026-06-01T08:00:00+00:00', ...extra,
});

/** Zonder JSON.parse: ook de volgorde van de velden telt mee. */
const vraag = async (methode: 'GET' | 'PUT', pad: string, token?: string, body?: unknown) => {
  const res = await fetch(`${baseUrl}${pad}`, {
    method: methode,
    headers: {
      'X-Device-Token': 'dev-ok',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // Geen enkel antwoord mag ergens bewaard blijven.
  expect(res.headers.get('cache-control')).toBe('no-store');
  return { status: res.status, tekst: await res.text() };
};

/** Telt hoe vaak dagtype_codes gevraagd wordt. Met `fout` antwoordt die tabel
 *  zoals Supabase bij een storing: geen gegevens, wel een foutmelding. */
const volgTabel = async (fout?: { code: string; message: string }) => {
  const { db } = await import('../../api/_lib/db.js');
  const echt = db!.from;
  const mislukt: any = new Proxy({}, {
    get: (_doel, naam) => (naam === 'then' ? (klaar: (antwoord: unknown) => void) => klaar({ data: null, error: fout }) : () => mislukt),
  });
  const spion = vi.spyOn(db!, 'from').mockImplementation(((tabel: string) => (fout && tabel === 'dagtype_codes' ? mislukt : echt(tabel))) as typeof echt);
  return () => spion.mock.calls.filter(([tabel]) => tabel === 'dagtype_codes').length;
};
const zonderDatabase = async () => { vi.spyOn(await import('../../api/_lib/db.js'), 'db', 'get').mockReturnValue(null); };

/** De regels in het log die met deze tekst beginnen, elk met haar vervolg. */
const volgLog = (soort: 'error' | 'warn', tekst: string) => {
  const spion = vi.spyOn(console, soort).mockImplementation(() => {});
  return () => spion.mock.calls.filter((regel) => regel[0] === tekst).map((regel) => regel.slice(1));
};

beforeEach(() => { mem.loonRijen.dagtype_codes = []; });
afterEach(() => { vi.restoreAllMocks(); });

describe('dagtypecodes: lezen en bewaren', () => {
  it('geeft de codes op volgorde, een getal als getal en een leeg veld als null, alleen de omschrijving als lege tekst', async () => {
    mem.loonRijen.dagtype_codes = [
      rij('51', { omschrijving: 'Maandag examen', periode: '5', aantal_per_jaar: '12', portaal_dagtype: null }),
      rij('21', { omschrijving: 'Maandag schooldag', aantal_per_jaar: 141 }),
      // Een code is altijd tekst, en wat ontbreekt is leeg.
      { code: 28 },
      rij('0', { omschrijving: null, periode: '', aantal_per_jaar: 0, portaal_dagtype: '' }),
    ];
    const verwacht = {
      status: 200,
      tekst: '[{"code":"0","omschrijving":"","periode":null,"aantalPerJaar":0,"portaalDagtype":null},'
        + '{"code":"21","omschrijving":"Maandag schooldag","periode":"2","aantalPerJaar":141,"portaalDagtype":"schooldag"},'
        + '{"code":"28","omschrijving":"","periode":null,"aantalPerJaar":null,"portaalDagtype":null},'
        + '{"code":"51","omschrijving":"Maandag examen","periode":"5","aantalPerJaar":12,"portaalDagtype":null}]',
    };
    for (const token of ['tok-planner', 'tok-planner-2fa', 'tok-admin', 'tok-admin-2fa']) expect(await vraag('GET', PAD, token), token).toEqual(verwacht);
  });

  it('geeft een lege lijst zolang er geen codes zijn', async () => {
    expect(await vraag('GET', PAD, 'tok-planner')).toEqual({ status: 200, tekst: '[]' });
  });

  it('bewaart alleen het portaaltype van die ene code, met het tijdstip', async () => {
    mem.loonRijen.dagtype_codes = [rij('21'), rij('51', { periode: '5', portaal_dagtype: null }), rij('52', { portaal_dagtype: null })];
    // Een veld dat er niet bij hoort telt niet mee.
    expect(await vraag('PUT', `${PAD}/51`, 'tok-planner', { portaalDagtype: 'vakantie', omschrijving: 'anders', code: '21' }))
      .toEqual({ status: 200, tekst: '{"code":"51","omschrijving":"Dag 51","periode":"5","aantalPerJaar":10,"portaalDagtype":"vakantie"}' });
    expect(mem.loonRijen.dagtype_codes).toEqual([
      rij('21'), rij('51', { periode: '5', portaal_dagtype: 'vakantie', updated_at: KLOK_ISO }), rij('52', { portaal_dagtype: null }),
    ]);
  });

  it.each([
    ['schooldag', 'schooldag'], ['vakantie', 'vakantie'], ['zaterdag', 'zaterdag'], ['zondag', 'zondag'],
    // Niet gekoppeld: het lege vakje van de keuzelijst.
    ['', null], [null, null],
  ])('bewaart %j als %j, ook door de beheerder', async (gekozen, bewaard) => {
    mem.loonRijen.dagtype_codes = [rij('26', { portaal_dagtype: 'onbekend' })];
    const res = await vraag('PUT', `${PAD}/26`, 'tok-admin', { portaalDagtype: gekozen });
    expect(res).toEqual({ status: 200, tekst: `{"code":"26","omschrijving":"Dag 26","periode":"2","aantalPerJaar":10,"portaalDagtype":${JSON.stringify(bewaard)}}` });
    expect(mem.loonRijen.dagtype_codes).toEqual([rij('26', { portaal_dagtype: bewaard, updated_at: KLOK_ISO })]);
  });

  it('neemt de code uit het adres zoals ze is, ook met een schuine streep, spaties, een hoofdletter en een procentteken', async () => {
    const code = ' 7/A b%20 ';
    // Wat er overblijft als iemand de code afkapt, bijknipt, omzet of nog eens ontcijfert.
    const buren = ['7', '7/A b%20', ' 7/a b%20 ', ' 7/A B%20 ', ' 7/A b  '];
    mem.loonRijen.dagtype_codes = [...buren, code].map((c) => rij(c));
    expect(await vraag('PUT', `${PAD}/${encodeURIComponent(code)}`, 'tok-planner', { portaalDagtype: 'zondag' }))
      .toEqual({ status: 200, tekst: `{"code":"${code}","omschrijving":"Dag ${code}","periode":"2","aantalPerJaar":10,"portaalDagtype":"zondag"}` });
    expect(mem.loonRijen.dagtype_codes).toEqual([...buren.map((c) => rij(c)), rij(code, { portaal_dagtype: 'zondag', updated_at: KLOK_ISO })]);
  });

  it('een code die niet bestaat geeft 404 en komt er niet bij', async () => {
    mem.loonRijen.dagtype_codes = [rij('21')];
    expect(await vraag('PUT', `${PAD}/99`, 'tok-planner', { portaalDagtype: 'zondag' })).toEqual({ status: 404, tekst: '{"error":"Dagtype niet gevonden."}' });
    expect(mem.loonRijen.dagtype_codes).toEqual([rij('21')]);
  });

  it('een portaaltype dat niet bestaat komt niet tot bij de tabel', async () => {
    const vragen = await volgTabel();
    for (const body of [{ portaalDagtype: 'feestdag' }, { portaalDagtype: 7 }, {}, undefined]) {
      expect(await vraag('PUT', `${PAD}/21`, 'tok-planner', body), JSON.stringify(body)).toEqual({
        status: 400,
        tekst: '{"error":"Ongeldige invoer","details":"portaalDagtype: Kies een dagtype","veldfouten":{"portaalDagtype":"Kies een dagtype"}}',
      });
    }
    expect(vragen()).toBe(0);
  });

  it('is er alleen voor planner en beheerder', async () => {
    mem.users.push({ id: '5', name: 'Toon Technieker', email: 'tech@vhb.be', role: 'technieker', isActive: true });
    mem.devices.push({ ...mem.devices[0], userId: '5' });
    const vragen = await volgTabel();
    for (const [token, verwacht] of [
      ['tok-a', { status: 403, tekst: '{"error":"Onvoldoende rechten."}' }],
      ['tok-tech', { status: 403, tekst: '{"error":"Onvoldoende rechten."}' }],
      [undefined, { status: 401, tekst: '{"error":"Niet aangemeld."}' }],
    ] as const) {
      expect(await vraag('GET', PAD, token), String(token)).toEqual(verwacht);
      expect(await vraag('PUT', `${PAD}/21`, token, { portaalDagtype: 'zondag' }), String(token)).toEqual(verwacht);
    }
    expect(vragen()).toBe(0);
  });

  const lees = () => vraag('GET', PAD, 'tok-planner');
  const bewaar = () => vraag('PUT', `${PAD}/21`, 'tok-planner', { portaalDagtype: 'zondag' });

  it.each([
    ['lezen', lees, LEESFOUT, { code: '08006', message: 'connection failure' }],
    ['bewaren', bewaar, BEWAARFOUT, { code: '08006', message: 'connection failure' }],
    // De tabel kent zelf ook alleen de vier portaaltypes (dagtype_codes_portaal_dagtype_check).
    ['bewaren van wat de tabel weigert', bewaar, BEWAARFOUT, { code: '23514', message: 'violates check constraint' }],
  ])('%s mislukt: de fout staat in het log en niet in het antwoord', async (_naam, doe, tekst, fout) => {
    const log = volgLog('error', tekst);
    await volgTabel(fout);
    expect(await doe()).toEqual({ status: 500, tekst: JSON.stringify({ error: tekst }) });
    expect(log()).toEqual([[fout]]);
  });

  it.each([['lezen', lees, LEESFOUT], ['bewaren', bewaar, BEWAARFOUT]])('%s zonder de tabel noemt het bestand dat nog moet draaien', async (_naam, doe, tekst) => {
    const log = volgLog('error', tekst);
    for (const fout of [{ code: '42P01', message: 'relation "public.dagtype_codes" does not exist' }, { code: 'PGRST205', message: "Could not find the table 'public.dagtype_codes'" }]) {
      await volgTabel(fout);
      expect(await doe(), fout.code).toEqual({ status: 503, tekst: GEEN_TABEL });
      vi.mocked((await import('../../api/_lib/db.js')).db!.from).mockRestore();
    }
    expect(log()).toEqual([]);
  });

  it.each([['lezen', lees, LEESFOUT], ['bewaren', bewaar, BEWAARFOUT]])('%s zonder database: het log zegt welke instellingen ontbreken', async (_naam, doe, tekst) => {
    const log = volgLog('error', tekst);
    await zonderDatabase();
    expect(await doe()).toEqual({ status: 500, tekst: JSON.stringify({ error: tekst }) });
    expect(log()).toEqual([[new Error(GEEN_DATABASE)]]);
  });
});

describe('dagtypecodes: wat de dekking ermee doet', () => {
  // De testklok staat op maandag 15/06/2026. Die dag en de volgende dragen code
  // 51, een examendag, en er is geen examenlijst: het portaaltype van de code
  // beslist welke lijst geldt. Zonder portaaltype is dat de lijst van de weekdag.
  // Dienst 9999 staat in geen enkele lijst, de planning zelf wijst dus niets aan.
  // Twee dagen, want over één dag zegt de verwachtingscheck nog niets.
  const DAGEN = ['2026-06-15', '2026-06-16'];
  const LIJSTEN: Record<string, string[]> = { schooldag: ['2101', '2102'], vakantie: ['4101', '4102'], zondag: ['2701'] };
  const lijstenMet = (diensten: string[]) => Object.keys(LIJSTEN).filter((naam) => LIJSTEN[naam].some((d) => diensten.includes(d)));
  const lees = async (pad: string) => {
    const res = await api('GET', pad, { token: 'tok-planner' });
    expect(res.status).toBe(200);
    return res.json;
  };
  const PERIODE = `from=${DAGEN[0]}&to=${DAGEN[1]}`;

  /** Welke lijst gebruikt elk scherm en elke taak die de dekking berekent? */
  const AFNEMERS: Array<[string, () => Promise<string[]>]> = [
    ['Openstaande diensten, de badge en Vandaag', async () => lijstenMet((await lees(`/api/coverage-gaps?${PERIODE}`)).days.flatMap((d: any) => d.missing))],
    ['de verwachtingscheck', async () => lijstenMet((await lees(`/api/coverage-expectation-check?${PERIODE}`)).afwijkingen.flatMap((a: any) => a.nooitGereden))],
    ['het lijstenvoorstel', async () => (await lees(`/api/coverage-expectations/voorstel?${PERIODE}`)).voorstellen.map((v: any) => v.dayType)],
    ['het voorbeeld van een import', async () => {
      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();
      const serial = (dag: string) => Math.round((Date.parse(`${dag}T00:00:00Z`) - Date.parse('1899-12-30T00:00:00Z')) / 86400000);
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['datum', 'dagtype', 'Chauffeur A', 'aantal'], ...DAGEN.map((d) => [serial(d), '51', '9999', 1])]), 'praktijk');
      const xlsxBase64 = (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
      const res = await api('POST', '/api/planning-matrix/preview', { token: 'tok-planner', body: { xlsxBase64 } });
      expect(res.status).toBe(200);
      return lijstenMet(res.json.verwachtingsCheck.flatMap((a: any) => a.nooitGereden));
    }],
    ['de dagmail met haar push', async () => {
      vi.stubEnv('ERROR_DIGEST_WEEKDAG', 'elke');
      expect((await api('GET', '/api/cron/error-digest', { headers: { Authorization: 'Bearer test-cron-secret' } })).status).toBe(200);
      expect(mem.pushesSent.map((p) => p.payload.title)).toEqual(['4 openstaande diensten komende 7 dagen']);
      return lijstenMet(mem.emailsSent[0].text!.match(/(?<=dienst )\d+/g) ?? []);
    }],
    ['het rapport Openstaande diensten', async () => lijstenMet((await lees(`/api/rapporten/openstaande-diensten?van=${DAGEN[0]}&tot=${DAGEN[1]}`)).rijen.map((r: any) => r.dienst))],
  ];

  let koppeling: () => Promise<Record<string, string | null>>;
  let log: () => unknown[][];
  beforeEach(async () => {
    const opslag = await import('../../api/_lib/storage.js');
    koppeling = (await vi.importActual<typeof opslag>('../../api/_lib/storage.js')).laadDekkingCodeKoppeling;
    vi.spyOn(opslag, 'laadDekkingCodeKoppeling').mockImplementation(koppeling);
    log = volgLog('warn', 'Dagtypecodes niet gelezen, de dekking leest de code zelf:');
    // De koppeling van het harnas zegt iets anders: zondag betekent dat de tabel niet gelezen is.
    mem.dagtypeCodeKoppeling = { '51': 'zondag' };
    mem.loonRijen.dagtype_codes = [rij('51', { portaal_dagtype: 'vakantie' }), rij('21'), rij('0', { portaal_dagtype: null })];
    mem.coverageExpectations = { ...LIJSTEN, __weekdagen__: ['zondag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'zaterdag'] } as any;
    mem.planningMatrix = DAGEN.map((d) => ({ id: `m-${d}`, source_date: d, day_type: '51', assignments: { 'Chauffeur A': '9999' }, raw_row: '' }));
    mem.planning = [];
    mem.leave = [];
    mem.swaps = [];
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('de koppeling noemt elke code met haar portaaltype, ook een code zonder', async () => {
    mem.loonRijen.dagtype_codes.push(rij(' 7/A b ', { portaal_dagtype: 'zaterdag' }));
    expect(await koppeling()).toEqual({ '0': null, '21': 'schooldag', '51': 'vakantie', ' 7/A b ': 'zaterdag' });
  });

  it.each(AFNEMERS)('%s: de lijst van het bewaarde portaaltype, met één lezing', async (_naam, lijsten) => {
    const vragen = await volgTabel();
    expect(await lijsten()).toEqual(['vakantie']);
    expect(vragen()).toBe(1);
    expect(log()).toEqual([]);
  });

  it.each(AFNEMERS)('%s: gaat door als de codes niet te lezen zijn, met één regel in het log', async (_naam, lijsten) => {
    const vragen = await volgTabel({ code: '08006', message: 'connection failure' });
    expect(await lijsten()).toEqual(['schooldag']);
    expect(vragen()).toBe(1);
    expect(log()).toEqual([['connection failure']]);
  });

  it('zonder de tabel is de koppeling leeg, met één regel in het log', async () => {
    const message = 'relation "public.dagtype_codes" does not exist';
    await volgTabel({ code: '42P01', message });
    expect(await koppeling()).toEqual({});
    expect(log()).toEqual([[message]]);
  });

  it('zonder database is de koppeling leeg en zegt het log welke instellingen ontbreken', async () => {
    await zonderDatabase();
    expect(await koppeling()).toEqual({});
    expect(log()).toEqual([[GEEN_DATABASE]]);
  });

  it('wat de planner bewaart telt meteen in Openstaande diensten', async () => {
    const [, lijsten] = AFNEMERS[0];
    for (const [portaalDagtype, lijst] of [['zondag', 'zondag'], ['', 'schooldag'], ['vakantie', 'vakantie']]) {
      expect((await vraag('PUT', `${PAD}/51`, 'tok-planner', { portaalDagtype })).status).toBe(200);
      expect(await lijsten(), portaalDagtype).toEqual([lijst]);
    }
    expect(log()).toEqual([]);
  });
});
