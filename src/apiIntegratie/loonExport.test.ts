// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, baseUrl, KLOK_ISO, mem } from './harnas';

const planner = 'tok-planner';
const beheerder = 'tok-admin';
const maand = '2025-02';
const datum = '2025-02-13';
const pad = '/api/loon/export';
const geweigerd = 'De export is nog niet klaar: open en sluit alle dagen met planning af en los de meldingen op.';
const chauffeur = { id: '71', name: 'Voorbeeld Blauw', role: 'chauffeur', isActive: true };
const nummer = { user_id: '71', easypay_nr: 831, in_export: true };
const dag = { datum, status: 'afgesloten', geopend_op: KLOK_ISO, geopend_door: '2' };
const prestatie = {
  id: 'eerste', user_id: '71', datum, volgnr: 1, planning_code: 'Z52', gereden_code: 'X41',
  overmin: 0, overmin_nacht: 0, overmin_extra: 0, onv_premie: false,
};
function bord(dag: string) {
  return { id: 'm-' + dag, source_date: dag, day_type: 'week', assignments: { 'Voorbeeld Blauw': 'Z52' }, raw_row: '' };
}

beforeEach(() => {
  mem.users = [
    { ...mem.users.find(u => u.id === '1'), name: 'Test Beheer', authId: 'auth-tok-admin' },
    { ...mem.users.find(u => u.id === '2'), name: 'Test Planning', authId: 'auth-tok-planner' },
    { ...chauffeur },
  ];
  mem.leave = [];
  mem.swaps = [];
  mem.planningMatrix = [];
  mem.appSettings.loon = { easypayLidnr: 5987 };
  mem.loonRijen.loon_medewerkers = [{ ...nummer }];
  mem.loonRijen.loon_codes = [
    { code: 'X41', code_weergave: 'X41', dienst_type: 'lijn', in_export: true,
      easypay_activiteit: 'PROEF', easypay_type_prest: 41357, tik1: '06:17', tik2: '11:23', tik3: '13:47', tik4: '18:56' },
    { code: 'Z52', code_weergave: 'Z52', dienst_type: 'lijn', in_export: true,
      easypay_activiteit: 'ANDER', easypay_type_prest: 42468, tik1: '08:29', tik2: '15:38' },
  ];
  mem.loonRijen.dag_afsluitingen = [{ ...dag }];
  mem.loonRijen.dag_prestaties = [{ ...prestatie }];
});

afterEach(() => { vi.restoreAllMocks(); });

// Verwachte uitvoer met de hand uitgeschreven, onafhankelijk van de rekenfuncties.
const basis = {
  soc: 1, matric: 831, date: datum, composant: 1, activit: 'PROEF', hd: '06:17', ha: '18:56',
  duree: 0, typpre: 41357, nbpl: 0, alpha1: 0, dec1: 0, alphal2: 5987, deci2: 0,
  typeInfo: 'TH', prime: '', vrijveld: '', service: 'X41', version: '', periode: '202502', jd: 0, ja: 0,
};
const tweede = { ...basis, service: 'Z52', activit: 'ANDER', hd: '08:29', ha: '15:38', typpre: 42468 };
const over = { ...basis, typeInfo: 'PRT', typpre: 40945 };
const leeg = { rijen: 0, personen: 0, overminRijen: 0, premies: 0 };
const een = { ...leeg, rijen: 1, personen: 1 };
const goed = {
  maand, dagenGeopend: 1, dagenAfgesloten: 1, openDagen: [] as string[],
  nietGeopendeDagen: [] as string[], lidnr: 5987, issues: [] as object[], samenvatting: een,
};
const zonderNr = { soort: 'geen_matricule', userId: '71', naam: 'Voorbeeld Blauw' };

// Algemene aanwezigheidsregistratie en tellers van lezingen staan los van de loonopslag.
const bewaard = () => structuredClone({
  loon: mem.loonRijen, instellingen: mem.appSettings, teller: mem.loonVolgnummer, users: mem.users,
  planning: mem.planning, matrix: mem.planningMatrix, swaps: mem.swaps, verlof: mem.leave,
  mail: mem.emailsSent, push: mem.pushesSent, documenten: mem.documents, log: mem.activity,
});

function logregel(message: string, token: string) {
  return {
    domain: 'system', action: 'Easypay-export gemaakt', message, gelogdOp: KLOK_ISO,
    entityId: undefined, entityType: undefined,
    actorName: token === beheerder ? 'Test Beheer' : 'Test Planning',
    actorRole: token === beheerder ? 'admin' : 'planner',
  };
}

async function controle(uit: typeof goed, blokkerend: boolean) {
  const voor = bewaard();
  const res = await api('GET', pad + '/controle?maand=' + uit.maand, { token: planner });
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.json).toStrictEqual({ ...uit, blokkerend });
  expect(bewaard()).toStrictEqual(voor);
}

async function weigering(uit: typeof goed, token = planner, extra = '') {
  await controle(uit, true);
  const voor = bewaard();
  const res = await api('GET', pad + '?maand=' + uit.maand + extra, { token });
  expect(res.status).toBe(409);
  expect(res.headers.has('content-disposition')).toBe(false);
  expect(res.json).toStrictEqual({ error: geweigerd, ...uit });
  expect(bewaard()).toStrictEqual(voor);
}

async function uitvoer(uit: typeof goed, rijen: object[], bericht: string, geforceerd = false) {
  await controle(uit, geforceerd);
  const token = geforceerd ? beheerder : planner;
  const voor = bewaard();
  const res = await api('GET', pad + '?maand=' + uit.maand + '&format=json' + (geforceerd ? '&forceer=1' : ''), { token });
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.headers.has('content-disposition')).toBe(false);
  expect(res.json).toStrictEqual({ maand: uit.maand, rijen, controle: uit });
  voor.log.push(logregel(bericht, token));
  expect(bewaard()).toStrictEqual(voor);
}

const eenmaal = '2025-02: 1 rijen, 1 personen.';
const tweemaal = '2025-02: 2 rijen, 1 personen.';

describe('Van de dagadministratie naar de loonexport', () => {
  it('gebruikt de bewaarde rit, drie soorten minuten en premie na het afsluiten', async () => {
    mem.loonRijen.dag_afsluitingen = [];
    mem.loonRijen.dag_prestaties = [];
    mem.planningMatrix = [bord(datum)];
    const dagpad = '/api/dagafsluiting/' + datum;
    const start = await api('POST', dagpad + '/openen', { token: planner });
    expect(start.status).toBe(201);
    expect(start.json.rijen).toMatchObject([{ userId: '71', planningCode: 'Z52', geredenCode: 'Z52' }]);
    const body = { geredenCode: 'X41', overmin: 9, overminNacht: 27, overminExtra: 54, onvPremie: true };
    const wijzig = await api('PUT', dagpad + '/rijen/' + start.json.rijen[0].id, { token: planner, body });
    expect(wijzig.status).toBe(200);
    expect(wijzig.json).toMatchObject({ planningCode: 'Z52', ...body });
    expect((await api('POST', dagpad + '/afsluiten', { token: planner })).status).toBe(200);
    await uitvoer({ ...goed, samenvatting: { rijen: 2, personen: 1, overminRijen: 1, premies: 1 } },
      [{ ...basis, prime: '12' }, { ...over, prime: '12', duree: 0.0625 }], tweemaal);
  });

  it.each([
    ['gewoon', 9, 0, 0, 0.00625, 40945],
    ['gewoon negatief', -9, 0, 0, -0.00625, 40946],
    ['nacht', 0, 27, 0, 0.01875, 40945],
    ['extra', 0, 0, 54, 0.0375, 40945],
    ['samen', 9, 27, 54, 0.0625, 40945],
    ['negatief', 9, -72, 27, -0.025, 40946],
  ] as const)('geeft de twee volledige rijen bij overminuten, %s', async (_, overmin, overmin_nacht, overmin_extra, duree, typpre) => {
    Object.assign(mem.loonRijen.dag_prestaties[0], { overmin, overmin_nacht, overmin_extra });
    await uitvoer({ ...goed, samenvatting: { ...een, rijen: 2, overminRijen: 1 } }, [basis, { ...over, duree, typpre }], tweemaal);
  });

  it('geeft op een gewone dag alleen de prestatie', async () => {
    await uitvoer(goed, [basis], eenmaal);
  });

  it('neemt bij alleen een premie geen extra prestatie op', async () => {
    mem.loonRijen.dag_prestaties[0].onv_premie = true;
    await uitvoer({ ...goed, samenvatting: { ...een, premies: 1 } }, [{ ...basis, prime: '12' }], eenmaal);
  });

  it('telt de premie één keer als de minuten elkaar precies opheffen', async () => {
    Object.assign(mem.loonRijen.dag_prestaties[0], { overmin: 9, overmin_nacht: 27, overmin_extra: -36, onv_premie: true });
    await uitvoer({ ...goed, samenvatting: { ...een, premies: 1 } }, [{ ...basis, prime: '12' }], eenmaal);
  });

  it('ordent per persoon, dag en volgnummer en houdt beide prestaties van dezelfde dag', async () => {
    mem.users.unshift({ ...chauffeur, id: '82', name: 'Test Amber' });
    mem.loonRijen.loon_medewerkers.unshift({ ...nummer, user_id: '82', easypay_nr: 214 });
    mem.loonRijen.dag_afsluitingen.push({ ...dag, datum: '2025-02-14' });
    mem.loonRijen.dag_prestaties = [
      { ...prestatie, id: 'a', user_id: '82' },
      { ...prestatie, id: 'b', datum: '2025-02-14' },
      { ...prestatie, id: 'c', volgnr: 2, gereden_code: 'Z52' },
      { ...prestatie, id: 'z', overmin_extra: 54 },
    ];
    await uitvoer({ ...goed, dagenGeopend: 2, dagenAfgesloten: 2, samenvatting: { ...leeg, rijen: 5, personen: 2, overminRijen: 1 } },
      [basis, { ...over, duree: 0.0375 }, tweede, { ...basis, date: '2025-02-14' }, { ...basis, matric: 214 }],
      '2025-02: 5 rijen, 2 personen.');
  });
});

describe('Wie telt mee?', () => {
  it.each(['zonder nummer', 'zonder eigen instelling'])('meldt een chauffeur %s één keer voor twee prestaties', async soort => {
    mem.loonRijen.loon_medewerkers = soort === 'zonder nummer' ? [{ ...nummer, easypay_nr: null }] : [];
    mem.loonRijen.dag_prestaties.push({ ...prestatie, id: 'tweede', volgnr: 2 });
    await weigering({ ...goed, samenvatting: leeg, issues: [zonderNr] });
  });

  it.each(['uitgesloten', 'technieker', 'planner', 'verwijderd', 'uitgesloten code'])('laat de prestatie zonder melding weg bij %s', async soort => {
    if (soort === 'uitgesloten') mem.loonRijen.loon_medewerkers[0].in_export = false;
    if (soort === 'technieker' || soort === 'planner') mem.users[2].role = soort;
    if (soort === 'verwijderd') mem.users.pop();
    if (soort === 'uitgesloten code') mem.loonRijen.loon_codes[0].in_export = false;
    await uitvoer({ ...goed, samenvatting: leeg }, [], '2025-02: 0 rijen, 0 personen.');
  });

  it('neemt een inactieve chauffeur met nummer mee', async () => {
    mem.users[2].isActive = false;
    await uitvoer(goed, [basis], eenmaal);
  });
});

describe('De maand en de meldingen', () => {
  it.each([
    ['2025-02', '2025-01-31', '2025-02-01', '2025-02-28', '2025-03-01', '202502'],
    ['2024-02', '2024-01-31', '2024-02-01', '2024-02-29', '2024-03-01', '202402'],
    ['2025-12', '2025-11-30', '2025-12-01', '2025-12-31', '2026-01-01', '202512'],
  ])('neemt van %s de eerste en laatste dag, zonder de twee buurdagen', async (maand, vorige, eerste, laatste, volgende, periode) => {
    mem.loonRijen.dag_afsluitingen = [
      { ...dag, datum: volgende, status: 'open' }, { ...dag, datum: laatste },
      { ...dag, datum: eerste }, { ...dag, datum: vorige, status: 'open' },
    ];
    mem.loonRijen.dag_prestaties = [volgende, laatste, vorige, eerste].map(datum => ({ ...prestatie, datum, id: datum }));
    mem.planningMatrix = [bord(vorige), bord(eerste), bord(laatste), bord(volgende)];
    await uitvoer({ ...goed, maand, dagenGeopend: 2, dagenAfgesloten: 2, samenvatting: { ...een, rijen: 2 } },
      [{ ...basis, date: eerste, periode }, { ...basis, date: laatste, periode }], maand + ': 2 rijen, 1 personen.');
  });

  it('geeft de volledige controle, ook bij meerdere oorzaken, zonder dubbeltelling van planningsdagen', async () => {
    mem.users.unshift({ ...chauffeur, id: '82', name: 'Test Amber' });
    mem.loonRijen.dag_afsluitingen = [
      { ...dag, datum: '2025-02-28', status: 'open' }, dag, { ...dag, datum: '2025-02-03', status: 'open' },
    ];
    mem.planningMatrix = ['2025-02-24', '2025-02-09', '2025-02-24', datum, '2025-02-03', '2025-01-31'].map(bord);
    mem.loonRijen.dag_prestaties = [
      { ...prestatie, id: 'm', user_id: '82' },
      { ...prestatie, id: 'f', gereden_code: 'N42', datum: '2025-02-28' },
      { ...prestatie, id: 'g', gereden_code: null, datum: '2025-02-03' },
      { ...prestatie, overmin_nacht: 27, onv_premie: true },
    ];
    await weigering({
      maand, dagenGeopend: 3, dagenAfgesloten: 1, openDagen: ['2025-02-03', '2025-02-28'],
      nietGeopendeDagen: ['2025-02-09', '2025-02-24'], lidnr: 5987,
      issues: [
        { soort: 'geen_code', userId: '71', datum: '2025-02-03', naam: 'Voorbeeld Blauw' },
        { soort: 'onbekende_code', userId: '71', datum: '2025-02-28', code: 'N42', naam: 'Voorbeeld Blauw' },
        { soort: 'geen_matricule', userId: '82', naam: 'Test Amber' },
      ],
      samenvatting: { rijen: 2, personen: 1, overminRijen: 1, premies: 1 },
    });
  });

  it('laat toekomstige planningsdagen en een ontbrekende dag van de vorige maand buiten de controle', async () => {
    mem.planningMatrix = [bord('2026-05-31'), bord('2026-06-11'), bord('2026-06-16')];
    mem.loonRijen.dag_afsluitingen[0].datum = '2026-06-11';
    mem.loonRijen.dag_prestaties[0].datum = '2026-06-11';
    await uitvoer({ ...goed, maand: '2026-06' }, [{ ...basis, date: '2026-06-11', periode: '202606' }],
      '2026-06: 1 rijen, 1 personen.');
  });

  it('weigert één ontbrekende planningsdag, ook met alle andere controles in orde', async () => {
    mem.planningMatrix = [bord(datum), bord('2025-02-17')];
    await weigering({ ...goed, nietGeopendeDagen: ['2025-02-17'] });
  });

  it('weigert een maand zonder dagen, ook zonder inhoud in de planning', async () => {
    mem.loonRijen.dag_afsluitingen = [];
    mem.loonRijen.dag_prestaties = [];
    await weigering({ ...goed, dagenGeopend: 0, dagenAfgesloten: 0, samenvatting: leeg });
  });

  it('weigert een onbekende gereden code en geeft de ingevoerde tekst terug', async () => {
    mem.loonRijen.dag_prestaties[0].gereden_code = ' Onbekend ';
    await weigering({ ...goed, samenvatting: leeg, issues: [
      { soort: 'onbekende_code', userId: '71', datum, code: ' Onbekend ', naam: 'Voorbeeld Blauw' },
    ] });
  });

  it('weigert zonder gereden code, ook met geldige planning', async () => {
    mem.loonRijen.dag_prestaties[0].gereden_code = null;
    await weigering({ ...goed, samenvatting: leeg, issues: [{ soort: 'geen_code', userId: '71', datum, naam: 'Voorbeeld Blauw' }] });
  });

  it.each(['ontbreekt', 'nul', 'ongeldig'])('weigert de instelling voor het lidnummer bij %s', async soort => {
    if (soort === 'ontbreekt') delete mem.appSettings.loon;
    else mem.appSettings.loon = { easypayLidnr: soort === 'nul' ? 0 : 'proef' };
    await weigering({ ...goed, lidnr: 0 });
  });

  it('geeft bij een leesfout van de instelling twee afzonderlijke foutteksten zonder export', async () => {
    mem.appSettingFout = (actie, sleutel) => actie === 'lees' && sleutel === 'loon';
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const voor = bewaard();
    for (const [deel, error] of [['/controle', 'Kon de controle niet uitvoeren.'], ['', 'Kon de export niet maken.']]) {
      const res = await api('GET', pad + deel + '?maand=' + maand, { token: planner });
      expect(res.status).toBe(500);
      expect(res.json).toStrictEqual({ error });
      expect(log).toHaveBeenCalledWith(error, expect.any(Error));
      expect(bewaard()).toStrictEqual(voor);
    }
  });

  it.each(['', '2025-00', '2025-13', '2025-2'])('weigert een ongeldige maand "%s" vóór het opbouwen', async waarde => {
    const voor = bewaard();
    for (const deel of ['/controle', '']) {
      const res = await api('GET', pad + deel + '?maand=' + waarde, { token: beheerder });
      expect(res.status).toBe(400);
      expect(res.json).toStrictEqual({ error: 'Geef een geldige maand (YYYY-MM).' });
      expect(bewaard()).toStrictEqual(voor);
    }
  });
});

describe('Bewust exporteren met een open dag', () => {
  const open = { ...goed, openDagen: [datum], dagenAfgesloten: 0 };
  beforeEach(() => { mem.loonRijen.dag_afsluitingen[0].status = 'open'; });

  it('weigert zonder keuze en ook als de planner forceert of de beheerder een andere waarde stuurt', async () => {
    await weigering(open);
    await weigering(open, planner, '&forceer=1');
    await weigering(open, beheerder);
    await weigering(open, beheerder, '&forceer=0');
    await weigering(open, beheerder, '&forceer=true');
  });

  it('geeft de prestatie van de open dag met de melding en één logregel aan de beheerder', async () => {
    await uitvoer(open, [basis], '2025-02: 1 rijen, 1 personen (geforceerd).', true);
  });
});

describe('Het bestand in het geheugen', () => {
  const kop = 'soc;matric;Datum;composant;Activit;HD;HA;duree;Typpre;NBPL;alpha1;dec1;alphal2;deci2;Type Info;Prime;VrijVeld;service;Version;periode;JD;ja';
  const gewoon = '1;831;13/02/2025;1;PROEF;06:17;18:56;0,000000;41357;0;0;0;5987;0;TH;12;;X41;;202502;0;0';
  const extra = '1;831;13/02/2025;1;PROEF;06:17;18:56;0,018750;40945;0;0;0;5987;0;PRT;12;;X41;;202502;0;0';
  const inhoud = '\uFEFF' + kop + '\r\n' + gewoon + '\r\n' + extra + '\r\n';

  it.each([
    ['standaard', '', inhoud],
    ['expliciet CSV', '&format=csv', inhoud],
    ['ander scheidingsteken', '&sep=%7C', inhoud.replaceAll(';', '|')],
    ['twee tekens', '&sep=%7C%7C', inhoud],
    ['onbekend formaat', '&format=proef', inhoud],
  ])('geeft de exacte bytes, naam en kopteksten bij %s', async (_, optie, tekst) => {
    Object.assign(mem.loonRijen.dag_prestaties[0], { overmin_nacht: 27, onv_premie: true });
    const voor = bewaard();
    const res = await fetch(baseUrl + pad + '?maand=2025-02' + optie, {
      headers: { Authorization: 'Bearer ' + planner, 'X-Device-Token': 'dev-ok' }, redirect: 'error',
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="easypay-2025-02.csv"');
    // text() zou het eerste teken wegnemen.
    expect(Buffer.from(await res.arrayBuffer())).toEqual(Buffer.from(tekst, 'utf8'));
    voor.log.push(logregel(tweemaal, planner));
    expect(bewaard()).toStrictEqual(voor);
  });
});
