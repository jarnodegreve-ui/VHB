// @vitest-environment node
import { api, baseUrl, invalidateUsersCache, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Wie rijdt er op een dag, wie heeft verlof, wie is vrij, wie mag een dienst
// overnemen en waarom kan iemand niet? Stap 2 en 3 van een ruilaanvraag steunen
// op dit antwoord. Elke rol mag het opvragen, er staat dus niet meer in dan nodig.
//
// De klok van het harnas staat op maandag 15/06/2026, 12:00 in Brussel. Dat de
// eerste zichtbare dag de maandag van die week is en niet vandaag, en dat de week
// om middernacht wisselt, ligt daarom alleen vast in planning.test.ts. Wie mag
// overnemen staat ook in dienstruil.test.ts. Hier staat de rest: wie het adres
// mag opvragen, de periode, wat er per dag uitkomt en wat er bij een fout gebeurt.
const PAD = '/api/availability';
const LEZERS = ['getUsersData', 'getLeaveData', 'getPlanningMatrixRows', 'getServicesPerVersie', 'getPlanningCodesData', 'getSwapsData', 'laadDagtypeKalender'];
const PER_MAAND = 'getPlanningData';
const FOUT = 'Kon beschikbaarheid niet berekenen.';
const DAG = '2026-07-08';

// Lange nummers, zoals in het echt. Korte zet JavaScript zelf op volgorde, en dan
// valt een andere volgorde niet op.
const [AN, BO, CAS, DIRK, EVA, FIEN] = ['1772800000005', '1772800000004', '1772800000003', '1772800000002', '1772800000001', '1772800000009'];

const chauffeur = (id: unknown, name: string, velden: Record<string, unknown> = {}) => ({
  id, name, email: `${String(id)}@voorbeeld.test`, phone: '0470 00 00 00', employeeId: `VHB-${String(id)}`, section: 'Reguliere', role: 'chauffeur', isActive: true, ...velden,
});
const dienst = (driverId: unknown, line: unknown, velden: Record<string, unknown> = {}) => ({
  id: `rij-${String(driverId)}-${String(line)}-${String(velden.startTime ?? '08:00')}`, driverId, date: DAG, line, startTime: '08:00', endTime: '16:00', busNumber: '4711', loopnr: '23', ...velden,
});
const verlof = (userId: unknown, velden: Record<string, unknown> = {}) => ({
  id: `l-${String(userId)}-${String(velden.type ?? 'betaald_verlof')}`, userId, startDate: DAG, endDate: DAG, type: 'betaald_verlof', status: 'approved', comment: 'eigen reden', createdAt: '2026-06-01T08:00:00Z', decidedAt: '2026-06-02T08:00:00Z', ...velden,
});
const wissel = (requesterId: string, targetDriverId: string, shiftLine: string, velden: Record<string, unknown> = {}) => ({
  id: `s-${requesterId}-${shiftLine}`, shiftId: 'sh-x', requesterId, targetDriverId, status: 'approved', reason: 'eigen reden', createdAt: '2026-06-01T08:00:00Z', decidedAt: '2026-06-02T08:00:00Z', swapType: 'overname', shiftDate: DAG, shiftLine, ...velden,
});
/** Het bord van één dag: per naam de code uit de Excel. */
const bord = (assignments: Record<string, string>, source_date = DAG) => ({ id: `m-${source_date}`, source_date, day_type: 'week', assignments, raw_row: 'ruwe rij' });

const plus = (datum: string, dagen: number) => new Date(Date.parse(`${datum}T00:00:00Z`) + dagen * 86_400_000).toISOString().slice(0, 10);
const reeks = (van: string, aantal: number) => Array.from({ length: aantal }, (_, i) => plus(van, i));

const vraag = (from: string, to: string, token = 'tok-planner', extra = '') => api('GET', `${PAD}?from=${from}&to=${to}${extra}`, { token });
type Dag = { date: string; working: string[]; leave: string[]; free: string[]; lines: Record<string, string>; takeover: Record<string, string>; reden: Record<string, string> };
/** Dezelfde dagen zoals ze zonder de vlag horen te zijn: gelijk, op de twee laatste velden na. */
const zonderVlag = (dagen: Dag[]) => dagen.map(({ date, working, leave, free, lines }) => ({ date, working, leave, free, lines }));
/** Een periode met alles erbij. Zo vraagt stap 2 van een ruilaanvraag één dag. Stap 3
 *  vraagt acht weken zonder de vlag, en een chauffeur hoort hetzelfde te krijgen als de
 *  planning: dat wordt hier telkens mee nagekeken, met vier vragen tegelijk. Een
 *  voorbije dag is er alleen voor de planning. */
const periode = async (van: string, tot: string): Promise<Dag[]> => {
  const [planning, planningZonder, rijder, rijderZonder] = await Promise.all(
    [['tok-planner', '&takeover=1'], ['tok-planner', ''], ['tok-a', '&takeover=1'], ['tok-a', '']].map(([token, vlag]) => vraag(van, tot, token, vlag)),
  );
  expect([planning, planningZonder, rijder, rijderZonder].map((res) => res.status)).toEqual([200, 200, 200, 200]);
  const voorRijder = planning.json.days.filter((d: Dag) => d.date >= '2026-06-15');
  expect(planningZonder.json.days).toEqual(zonderVlag(planning.json.days));
  expect(rijder.json.days).toEqual(voorRijder);
  expect(rijderZonder.json.days).toEqual(zonderVlag(voorRijder));
  return planning.json.days;
};
const dag = async (datum = DAG): Promise<Dag> => {
  const dagen = await periode(datum, datum);
  expect(dagen).toHaveLength(1);
  return dagen[0];
};
/** Hoe die dag eruit hoort te zien: alles leeg, behalve wat er staat. Vergelijk
 *  altijd met toEqual, anders valt een naam te veel niet op. */
const dagMet = (wat: Partial<Dag>): Dag => ({ date: DAG, working: [], leave: [], free: [], lines: {}, takeover: {}, reden: {}, ...wat });
/** Het antwoord zoals het over de lijn gaat: `toEqual` kijkt niet naar de volgorde van de velden. */
const ruw = async (zoek: string, token?: string) => {
  const res = await fetch(`${baseUrl}${PAD}${zoek}`, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'X-Device-Token': 'dev-ok' } });
  return { status: res.status, tekst: await res.text(), kop: Object.fromEntries(res.headers) as Record<string, string> };
};

let spionnen: Array<{ mockRestore: () => void }> = [];
const opslag = async () => (await import('../../api/_lib/storage.js')) as any;
/** Noteert elke aanroep van de opslag: wanneer ze begint en wanneer ze eindigt.
 *  `faalt` laat één lezing mislukken. De aanmelding leest de accounts langs een
 *  eigen geheugen, die lezing staat er dus niet bij. */
const volgOpslag = async (faalt?: { functie: string; met: unknown }) => {
  const laag = await opslag();
  const verloop: string[] = [];
  for (const functie of Object.keys(laag)) {
    if (typeof laag[functie] !== 'function' || /^[A-Z]/.test(functie)) continue;
    const gewoon = laag[functie];
    spionnen.push(vi.spyOn(laag, functie).mockImplementation((...args: any[]) => {
      verloop.push(`begin ${functie}`);
      const uitkomst: any = functie === faalt?.functie ? Promise.reject(faalt.met) : gewoon(...args);
      return typeof uitkomst?.then !== 'function' ? uitkomst : uitkomst.finally(() => { verloop.push(`einde ${functie}`); });
    }));
  }
  return verloop;
};
/** De lezingen van dit adres die begonnen zijn. */
const begonnen = (verloop: string[]) => verloop.filter((regel) => [...LEZERS, PER_MAAND].some((lezer) => regel === `begin ${lezer}`));

beforeEach(() => {
  mem.users = [...mem.users.filter((u: any) => u.role !== 'chauffeur'), chauffeur(BO, 'Bo Evens', { email: 'b@vhb.be', ookTechnieker: true }), chauffeur(AN, 'An Evens', { email: 'a@vhb.be' }), chauffeur(CAS, 'Cas Evens')];
  mem.devices = [AN, BO, '5'].map((userId) => ({ userId, deviceToken: 'dev-ok', name: 'iPhone · app', status: 'approved', createdAt: '', lastSeenAt: '', approvedAt: '', approvedBy: 'auto' }));
  invalidateUsersCache();
  mem.planning = [];
  mem.planningMatrix = [];
  mem.planningCodes = [
    { code: 'vrij', category: 'absence', description: 'Geen dienst' },
    { code: 'bv', category: 'leave', description: 'Betaald verlof' },
    { code: 'ziek', category: 'absence', description: 'Ziek' },
    { code: 'opl', category: 'training', description: 'Opleiding' },
    { code: 'EEK6', category: 'service', description: 'Schoolrit 6' },
  ];
  mem.leave = [];
  mem.swaps = [];
});
afterEach(() => { for (const s of spionnen) s.mockRestore(); spionnen = []; });

describe('beschikbaarheid: wie ze mag opvragen', () => {
  beforeEach(() => {
    mem.users = [...mem.users, { id: '5', name: 'Toon Technieker', email: 'tech@vhb.be', role: 'technieker', isActive: true }, chauffeur(DIRK, 'Dirk Evens'), chauffeur(EVA, 'Eva Evens'), chauffeur(FIEN, 'Fien Evens', { section: 'Flexi' })];
    invalidateUsersCache();
    mem.planning = [dienst(AN, '12')];
    mem.planningMatrix = [bord({ 'An Evens': '12', 'Bo Evens': 'bv', 'Cas Evens': 'vrij', 'Dirk Evens': 'vrij', 'Eva Evens': 'ziek', 'Fien Evens': 'EEK6' })];
    mem.leave = [verlof(CAS), verlof(EVA, { type: 'ziekte' })];
    // Een ruil tussen twee collega’s: ook wie er niets mee te maken heeft, ziet wat hij verandert.
    mem.swaps = [wissel(FIEN, DIRK, 'EEK6', { status: 'completed' })];
  });

  it('elke rol krijgt voor een dag die nog komt hetzelfde antwoord. Wie geen staf is, krijgt er de eerste zichtbare dag bij', async () => {
    const staf = await ruw(`?from=${DAG}&to=${DAG}&takeover=1`, 'tok-admin');
    expect(staf.status).toBe(200);
    expect(JSON.parse(staf.tekst).days).toEqual([dagMet({
      working: [AN], leave: [CAS, EVA], free: [BO, FIEN], lines: { [AN]: '12' }, takeover: { [BO]: 'bv', [CAS]: 'vrij', [FIEN]: 'vrij' },
      reden: { [CAS]: 'Verlof', [DIRK]: 'Dienst EEK6', [EVA]: 'Ziek' },
    })]);
    expect((await ruw(`?from=${DAG}&to=${DAG}&takeover=1`, 'tok-planner')).tekst).toBe(staf.tekst);
    // Een chauffeur, een chauffeur die ook technieker is, en een technieker.
    for (const token of ['tok-a', 'tok-b', 'tok-tech']) {
      const ander = await ruw(`?from=${DAG}&to=${DAG}&takeover=1`, token);
      expect(ander.status).toBe(200);
      expect(ander.tekst).toBe(staf.tekst.replace(/}$/, ',"zichtbaarVanaf":"2026-06-15"}'));
    }
  });

  // Zo vraagt stap 3 van een ruilaanvraag het.
  it('zonder de vlag zegt het voor elke rol hetzelfde over wie rijdt, wie verlof heeft en wie vrij is', async () => {
    for (const token of ['tok-admin', 'tok-planner', 'tok-a', 'tok-b', 'tok-tech']) {
      expect((await vraag(DAG, DAG, token)).json.days).toEqual([{ date: DAG, working: [AN], leave: [CAS, EVA], free: [BO, FIEN], lines: { [AN]: '12' } }]);
    }
  });

  it.each([
    ['zonder aanmelding', undefined, 'Niet aangemeld.'],
    ['met een verlopen aanmelding', 'tok-verlopen', 'Ongeldige sessie.'],
  ])('%s is er geen antwoord, en geen enkele lezing begint', async (_wie, token, error) => {
    const verloop = await volgOpslag();
    const res = await ruw(`?from=${DAG}&to=${DAG}`, token);
    expect(res.status).toBe(401);
    expect(res.tekst).toBe(JSON.stringify({ error }));
    expect(begonnen(verloop)).toEqual([]);
  });

  it.each([['POST', PAD], ['GET', `${PAD}/iets`]])('%s %s bestaat niet', async (methode, pad) => {
    expect((await api(methode, pad, { token: 'tok-planner' })).status).toBe(404);
  });
});

describe('beschikbaarheid: het antwoord', () => {
  it('staat letter voor letter vast, ook de volgorde van de velden: nummers, namen, dienstnummers en de reden, en verder niets over een collega', async () => {
    // Fien staat achteraan op naam, maar heeft het hoogste nummer: zo valt het op als iets op nummer gesorteerd wordt.
    mem.users = [...mem.users, chauffeur(FIEN, 'Fien Evens'), chauffeur(EVA, 'Eva Evens'), chauffeur(DIRK, 'Dirk Evens')];
    mem.planning = [
      dienst(CAS, '12', { startTime: '06:00', endTime: '10:00' }), dienst(CAS, '12', { startTime: '15:00', endTime: '19:00' }),
      dienst(BO, '15', { date: '2026-07-09' }), dienst(AN, '14', { date: '2026-07-09' }), dienst(CAS, '16', { date: '2026-07-09' }), dienst(AN, '15', { date: '2026-07-09', startTime: '17:00' }),
    ];
    mem.planningMatrix = [
      bord({ 'Eva Evens': 'opl', 'Fien Evens': 'EEK6', 'Dirk Evens': 'bv', 'Cas Evens': '12', 'An Evens': 'vrij', 'Bo Evens': 'bv' }),
      bord({ 'Eva Evens': 'vrij', 'An Evens': '14' }, '2026-07-09'),
    ];
    mem.leave = [verlof(DIRK, { type: 'ziekte', comment: 'griep' }), verlof(EVA, { startDate: '2026-07-09', endDate: '2026-07-20', type: 'klein_verlet' })];
    const res = await ruw('?from=2026-07-08&to=2026-07-09&takeover=1', 'tok-planner');
    expect(res.status).toBe(200);
    expect(res.tekst).toBe(
      `{"from":"2026-07-08","to":"2026-07-09","drivers":[`
      + `{"id":"${AN}","name":"An Evens"},{"id":"${BO}","name":"Bo Evens"},{"id":"${CAS}","name":"Cas Evens"},{"id":"${DIRK}","name":"Dirk Evens"},{"id":"${EVA}","name":"Eva Evens"},{"id":"${FIEN}","name":"Fien Evens"}],"days":[`
      + `{"date":"2026-07-08","working":["${CAS}"],"leave":["${DIRK}"],"free":["${AN}","${BO}"],"lines":{"${CAS}":"12"},`
      + `"takeover":{"${DIRK}":"bv","${AN}":"vrij","${BO}":"bv"},"reden":{"${DIRK}":"Ziek","${EVA}":"Opleiding","${FIEN}":"Dienst EEK6"}},`
      + `{"date":"2026-07-09","working":["${BO}","${AN}","${CAS}"],"leave":["${EVA}"],"free":["${DIRK}","${FIEN}"],"lines":{"${BO}":"15","${AN}":"14/15","${CAS}":"16"},`
      + `"takeover":{"${EVA}":"vrij"},"reden":{"${EVA}":"Klein verlet"}}]}`,
    );
  });

  it('zonder een dag om te tonen blijft de vorm dezelfde, met twee lege lijsten', async () => {
    expect((await ruw('?from=2026-06-01&to=2026-06-14&takeover=1', 'tok-a')).tekst).toBe('{"from":"2026-06-01","to":"2026-06-14","drivers":[],"days":[],"zichtbaarVanaf":"2026-06-15"}');
  });

  it('zonder de vlag staat er niet in wie mag overnemen en waarom iemand niet kan', async () => {
    mem.planningMatrix = [bord({ 'An Evens': 'bv', 'Bo Evens': 'opl' })];
    const velden = async (extra: string) => Object.keys((await vraag(DAG, DAG, 'tok-a', extra)).json.days[0]);
    for (const aan of ['&takeover=1', '&takeover=true']) expect(await velden(aan)).toEqual(['date', 'working', 'leave', 'free', 'lines', 'takeover', 'reden']);
    for (const uit of ['', '&takeover=', '&takeover=0', '&takeover=ja', '&takeover=TRUE', '&takeover=1&takeover=1']) expect(await velden(uit)).toEqual(['date', 'working', 'leave', 'free', 'lines']);
  });

  it.each([
    ['een planner', 'tok-planner', `?from=${DAG}&to=${DAG}`],
    ['een planner, met de vlag', 'tok-planner', `?from=${DAG}&to=${DAG}&takeover=1`],
    ['een chauffeur, met de vlag', 'tok-a', `?from=${DAG}&to=${DAG}&takeover=1`],
    ['een chauffeur, zonder een dag om te tonen', 'tok-a', '?from=2026-06-01&to=2026-06-14'],
  ])('heeft de kopregels van elk antwoord, zonder versienummer: %s', async (_wie, token, zoek) => {
    const { kop } = await ruw(zoek, token);
    expect(kop).toMatchObject({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    expect(kop).not.toHaveProperty('x-collection-revision');
    expect(kop).not.toHaveProperty('access-control-allow-origin');
  });

  it.each([['een planner', 'tok-planner'], ['een chauffeur', 'tok-a']])('leest voor %s zeven bronnen tegelijk, elk één keer en in hun geheel, dan de planning van elke maand, en schrijft niets, ook niet in het logboek', async (_wie, token) => {
    await vraag(DAG, DAG, token); // De eerste aanvraag van een aanmelding zoekt ook het toestel op en noteert de aanwezigheid.
    mem.leaveFilters = []; mem.swapFilters = []; mem.matrixMaandFilters = []; mem.planningMaandFilters = [];
    const logs = (['log', 'info', 'warn', 'error'] as const).map((soort) => vi.spyOn(console, soort).mockImplementation(() => {}));
    spionnen.push(...logs);
    const verloop = await volgOpslag();
    expect((await vraag('2026-07-30', '2026-09-02', token)).status).toBe(200);
    expect(verloop.slice(0, 7)).toEqual(LEZERS.map((lezer) => `begin ${lezer}`));
    expect(verloop.slice(7, 14).sort()).toEqual(LEZERS.map((lezer) => `einde ${lezer}`).sort());
    expect(verloop.slice(14)).toEqual([...Array(3).fill(`begin ${PER_MAAND}`), ...Array(3).fill(`einde ${PER_MAAND}`)]);
    expect([mem.leaveFilters, mem.swapFilters, mem.matrixMaandFilters, mem.planningMaandFilters]).toEqual([[null], [null], [null], ['2026-07', '2026-08', '2026-09']]);
    // Een trage computer geeft voor elk adres een regel [traag], dat is niet van hier.
    expect(logs.flatMap((log) => log.mock.calls).filter(([regel]) => !String(regel).startsWith('[traag]'))).toEqual([]);
  });
});

describe('beschikbaarheid: de periode', () => {
  const ONGELDIG = 'Geef geldige from/to-datums (YYYY-MM-DD), met from <= to.';
  const FOUTE_DAG = [['leeg', ''], ['in een andere schrijfwijze', '8/7/2026'], ['zonder nul', '2026-7-8'], ['met een cijfer te veel', '42026-07-08'], ['met een spatie ervoor', '%202026-07-08'], ['met een spatie erna', '2026-07-08%20'], ['met een tijd erbij', '2026-07-08T00:00:00Z']];

  it.each([
    ['geen periode', ''],
    ['geen einde', '?from=2026-07-08'],
    ['geen begin', '?to=2026-07-08'],
    ['twee keer een begin', '?from=2026-07-08&from=2026-07-08&to=2026-07-08'],
    ['twee keer een einde', '?from=2026-07-08&to=2026-07-08&to=2026-07-08'],
    ['een einde voor het begin', '?from=2026-07-09&to=2026-07-08'],
    // Een einde dat ver weg ligt: anders lijkt het voor zo'n begin te liggen, en dan is dat de reden van de weigering.
    ...FOUTE_DAG.map(([hoe, waarde]) => [`een begin ${hoe}`, `?from=${waarde}&to=9999-12-31`]),
    ...FOUTE_DAG.map(([hoe, waarde]) => [`een einde ${hoe}`, `?from=2026-07-01&to=${waarde}`]),
    ['een einde met een vaste spatie ervoor', '?from=2026-07-01&to=%C2%A02026-07-08'],
  ])('%s wordt geweigerd voor er iets gelezen wordt', async (_wat, zoek) => {
    const verloop = await volgOpslag();
    const res = await ruw(zoek, 'tok-planner');
    expect([res.status, res.tekst]).toEqual([400, JSON.stringify({ error: ONGELDIG })]);
    expect(begonnen(verloop)).toEqual([]);
  });

  it.each([['een planner', 'tok-planner'], ['een chauffeur', 'tok-a']])('voor %s mag 120 dagen, en elke dag is volledig. 121 mag niet, en dan wordt er niets gelezen', async (_wie, token) => {
    const dagen = reeks('2026-07-31', 120);
    mem.planning = dagen.map((date, i) => dienst(AN, String(100 + i), { date }));
    mem.planningMatrix = dagen.map((date) => bord({ 'Bo Evens': 'opl' }, date));
    mem.leave = [verlof(CAS, { startDate: dagen[0], endDate: dagen[119] })];
    const goed = await vraag(dagen[0], dagen[119], token, '&takeover=1');
    expect(goed.status).toBe(200);
    expect(goed.json.days).toEqual(dagen.map((date, i) => dagMet({ date, working: [AN], leave: [CAS], lines: { [AN]: String(100 + i) }, reden: { [BO]: 'Opleiding', [CAS]: 'Verlof' } })));
    expect((await vraag(dagen[0], dagen[119], token)).json.days).toEqual(zonderVlag(goed.json.days));
    const verloop = await volgOpslag();
    const teLang = await vraag(dagen[0], plus(dagen[0], 120), token);
    expect([teLang.status, teLang.json]).toEqual([400, { error: 'Bereik te groot: maximaal 120 dagen per aanvraag.' }]);
    expect(begonnen(verloop)).toEqual([]);
  });

  it.each([
    ['een maandgrens', '2026-07-30', 4, ['2026-07', '2026-08']],
    ['de jaarwisseling', '2026-12-30', 4, ['2026-12', '2027-01']],
    ['de nacht dat het winteruur begint', '2026-10-24', 3, ['2026-10']],
    ['de nacht dat het zomeruur begint', '2027-03-27', 3, ['2027-03']],
    ['29 februari', '2028-02-28', 3, ['2028-02', '2028-03']],
    ['een volledige maand met een dag ervoor en erna', '2026-06-30', 33, ['2026-06', '2026-07', '2026-08']],
  ])('%s: elke dag staat er één keer in, en de planning van elke maand wordt gelezen', async (_wat, van, aantal, maanden) => {
    const dagen = reeks(van, aantal);
    mem.planning = dagen.map((date, i) => dienst(AN, `${21 + i}`, { date }));
    mem.planningMatrix = dagen.map((date) => bord({ 'Bo Evens': 'bv' }, date));
    mem.leave = [verlof(CAS, { startDate: dagen[1], endDate: dagen[1] })];
    const res = await vraag(van, dagen[aantal - 1], 'tok-planner', '&takeover=1');
    expect(res.json.days.map((d: any) => [d.date, d.lines, d.leave, d.takeover])).toEqual(dagen.map((date, i) => [date, { [AN]: `${21 + i}` }, i === 1 ? [CAS] : [], { [BO]: 'bv' }]));
    expect(mem.planningMaandFilters).toEqual(maanden);
    expect((await vraag(van, dagen[aantal - 1])).json.days).toEqual(zonderVlag(res.json.days));
  });

  // De route kijkt alleen na of een dag eruitziet als een dag. Zo'n vraag komt niet
  // van een scherm: vastgelegd is wat er dan vandaag uitkomt.
  it('een dag die niet bestaat schuift door naar de volgende maand, of geeft een antwoord zonder dagen', async () => {
    mem.planning = [dienst(AN, '12', { date: '2027-03-02' }), dienst(AN, '12', { date: '2027-05-01' })];
    const wieRijdt = (dagen: any[]) => dagen.map((d) => [d.date, d.working]);
    const begin = await vraag('2027-02-30', '2027-03-03');
    expect([begin.status, begin.json.from, wieRijdt(begin.json.days)]).toEqual([200, '2027-02-30', [['2027-03-02', [AN]], ['2027-03-03', []]]]);
    // Bij 31 april komt 1 mei erbij, maar de diensten van die dag niet.
    const einde = await vraag('2027-04-30', '2027-04-31');
    expect([einde.status, einde.json.to, wieRijdt(einde.json.days)]).toEqual([200, '2027-04-31', [['2027-04-30', []], ['2027-05-01', []]]]);
    const verloop = await volgOpslag();
    for (const [van, tot] of [['2026-13-01', '2026-13-02'], ['2026-07-08', '2026-13-01'], ['2026-00-10', '2026-07-08']]) {
      const res = await vraag(van, tot);
      expect([res.status, res.json]).toEqual([200, { from: van, to: tot, drivers: [], days: [] }]);
    }
    expect(begonnen(verloop)).toEqual([]);
  });
});

describe('beschikbaarheid: wat er per dag uitkomt', () => {
  it.each([
    ['een gewone dienst', [dienst(AN, '12')], '12'],
    ['een gesplitste dienst telt één keer', [dienst(AN, '12'), dienst(AN, '12', { startTime: '17:00' })], '12'],
    ['twee diensten', [dienst(AN, '14'), dienst(AN, '12')], '14/12'],
    ['twee diensten, één ervan gesplitst', [dienst(AN, '14'), dienst(AN, '12'), dienst(AN, '14', { startTime: '17:00' })], '14/12'],
    ['drie diensten, met een nummer dat ook in een ander zit', [dienst(AN, '4121'), dienst(AN, '412'), dienst(AN, '12')], '4121/412/12'],
    ['een dienst zonder nummer', [dienst(AN, '')], '•'],
    ['twee diensten zonder nummer en één met', [dienst(AN, null), dienst(AN, '  '), dienst(AN, ' 12 ')], '•/12'],
    ['een nummer als getal', [dienst(AN, 12)], '12'],
    ['een dienst zonder uren', [dienst(AN, '12', { startTime: '', endTime: '' })], '12'],
  ])('%s', async (_wat, planning, nummer) => {
    mem.planning = planning;
    expect(await dag()).toEqual(dagMet({ working: [AN], free: [BO, CAS], lines: { [AN]: nummer } }));
  });

  it('een dienst van een andere dag of van iemand die geen chauffeur is telt niet mee', async () => {
    mem.planning = [dienst(AN, '12', { date: '2026-07-07' }), dienst(AN, '12', { date: '2026-07-09' }), dienst('1', '14'), dienst('99', '15')];
    expect(await dag()).toEqual(dagMet({ free: [AN, BO, CAS] }));
  });

  it('verlof telt van de eerste tot en met de laatste dag, alleen als het goedgekeurd is, en één keer per collega', async () => {
    mem.leave = [
      verlof(CAS, { startDate: '2026-07-07', endDate: '2026-07-08' }), verlof(BO, { startDate: '2026-07-08', endDate: '2026-07-09', decidedAt: undefined }), verlof(CAS, { type: 'klein_verlet' }),
      ...['pending', 'rejected', 'cancelled'].map((status) => verlof(AN, { status })),
      verlof('1'),
    ];
    expect(await dag()).toEqual(dagMet({ leave: [CAS, BO], free: [AN], reden: { [BO]: 'Verlof', [CAS]: 'Verlof' } }));
    expect(await dag('2026-07-07')).toEqual(dagMet({ date: '2026-07-07', leave: [CAS], free: [AN, BO], reden: { [CAS]: 'Verlof' } }));
    expect(await dag('2026-07-09')).toEqual(dagMet({ date: '2026-07-09', leave: [BO], free: [AN, CAS], reden: { [BO]: 'Verlof' } }));
    expect(await dag('2026-07-10')).toEqual(dagMet({ date: '2026-07-10', free: [AN, BO, CAS] }));
  });

  it('ziekte die lang voor de periode begint en pas lang erna eindigt, telt op elke dag ervan', async () => {
    mem.leave = [verlof(AN, { type: 'ziekte', startDate: '2024-02-02', endDate: '2027-01-31', decidedAt: '2024-02-02T08:00:00Z' })];
    expect(await periode('2026-07-06', '2026-07-08')).toEqual(reeks('2026-07-06', 3).map((date) => dagMet({ date, leave: [AN], free: [BO, CAS], reden: { [AN]: 'Ziek' } })));
  });

  it('ziekte naast verlof: de collega staat er één keer in, en de reden is ziekte', async () => {
    mem.leave = [verlof(AN), verlof(AN, { type: 'ziekte' }), verlof(BO, { type: 'klein_verlet' }), verlof(BO, { type: 'onbekend' }), verlof(CAS, { type: 'onbekend' })];
    expect(await dag()).toEqual(dagMet({ leave: [AN, BO, CAS], reden: { [AN]: 'Ziek', [BO]: 'Klein verlet', [CAS]: 'Verlof' } }));
  });

  it('de reden is die van de dag zelf, niet van verlof dat voorbij is of nog moet beginnen', async () => {
    mem.planningMatrix = [bord({ 'An Evens': 'opl', 'Bo Evens': 'opl' })];
    mem.leave = [verlof(AN, { type: 'ziekte', startDate: '2026-07-01', endDate: '2026-07-07' }), verlof(BO, { startDate: '2026-07-09', endDate: '2026-07-20' })];
    expect(await dag()).toEqual(dagMet({ free: [CAS], reden: { [AN]: 'Opleiding', [BO]: 'Opleiding' } }));
  });

  it('wie rijdt en verlof heeft staat in beide lijsten, zonder reden', async () => {
    mem.planning = [dienst(AN, '12')];
    mem.leave = [verlof(AN)];
    expect(await dag()).toEqual(dagMet({ working: [AN], leave: [AN], free: [BO, CAS], lines: { [AN]: '12' } }));
  });

  it.each([
    ['ziek', 'Ziek'],
    ['opl', 'Opleiding'],
    ['EEK6', 'Dienst EEK6'],
    ['12', 'Dienst 12'],
    ['iets', 'Onbekende code'],
  ])('de code %s op het bord, zonder dienst in de planning en zonder goedgekeurd verlof: niet vrij, met de reden %s', async (code, reden) => {
    mem.planningMatrix = [bord({ 'An Evens': code })];
    mem.leave = [verlof(AN, { status: 'pending' }), verlof(AN, { status: 'rejected' })];
    expect(await dag()).toEqual(dagMet({ free: [BO, CAS], reden: { [AN]: reden } }));
  });

  it('een lege cel of iemand die niet op het bord staat is vrij, maar mag niet overnemen', async () => {
    mem.planningMatrix = [bord({ 'An Evens': '', 'Bo Evens': 'vrij' })];
    expect(await dag()).toEqual(dagMet({ free: [AN, BO, CAS], takeover: { [BO]: 'vrij' } }));
  });

  it.each(['vrij', 'bv', 'tk', 'ta', 'VRIJ', ' Bv '])('wie op „%s” staat mag overnemen, tenzij die zelf rijdt', async (code) => {
    mem.planningMatrix = [bord({ 'An Evens': code, 'Bo Evens': code })];
    mem.planning = [dienst(BO, '12')];
    expect(await dag()).toEqual(dagMet({ working: [BO], free: [AN, CAS], lines: { [BO]: '12' }, takeover: { [AN]: code.trim().toLowerCase() } }));
  });

  it.each([
    ['bij de planningscodes', () => { mem.planningCodes = [...mem.planningCodes, { code: 'tk', category: 'service', description: 'Tijdskrediet' }]; }],
    ['in het dienstoverzicht', () => { mem.services = [{ id: 'd-tk', serviceNumber: 'TK', startTime: '08:00', endTime: '16:00' }]; }],
  ])('staat „tk” %s als dienst, dan is wie erop staat niet vrij, maar mag die wel overnemen', async (_waar, zet) => {
    zet();
    mem.planningMatrix = [bord({ 'An Evens': 'tk' })];
    expect(await dag()).toEqual(dagMet({ free: [BO, CAS], takeover: { [AN]: 'tk' }, reden: { [AN]: 'Dienst tk' } }));
    expect((await vraag(DAG, DAG)).json.days).toEqual([{ date: DAG, working: [], leave: [], free: [BO, CAS], lines: {} }]);
  });

  // Zo is het vandaag: in stap 2 van een ruilaanvraag is zo iemand te kiezen, en de
  // server weigert de aanvraag pas bij het versturen.
  it.each([['betaald_verlof', 'Verlof'], ['ziekte', 'Ziek']])('wie %s heeft en in de planning op vrij, bv, tk of ta staat, staat toch bij wie mag overnemen, met de reden %s', async (type, reden) => {
    mem.leave = [verlof(AN, { type }), verlof(BO, { type })];
    for (const [codeAn, codeBo] of [['vrij', 'bv'], ['tk', 'ta']]) {
      mem.planningMatrix = [bord({ 'An Evens': codeAn, 'Bo Evens': codeBo, 'Cas Evens': 'vrij' })];
      expect(await dag()).toEqual(dagMet({ leave: [AN, BO], free: [CAS], takeover: { [AN]: codeAn, [BO]: codeBo, [CAS]: 'vrij' }, reden: { [AN]: reden, [BO]: reden } }));
    }
  });
});

describe('beschikbaarheid: na een doorgevoerde ruil', () => {
  // In de planning is de dienst al verhuisd, de Excel toont nog de oude codes.
  it('wie de dienst afgaf is vrij en mag overnemen, wie ze kreeg rijdt', async () => {
    mem.planningMatrix = [bord({ 'An Evens': '12', 'Bo Evens': 'vrij', 'Cas Evens': 'vrij' })];
    mem.planning = [dienst(BO, '12')];
    mem.swaps = [wissel(AN, BO, '12')];
    expect(await dag()).toEqual(dagMet({ working: [BO], free: [AN, CAS], lines: { [BO]: '12' }, takeover: { [AN]: 'vrij', [CAS]: 'vrij' } }));
  });

  it('dienst tegen dienst op twee dagen: elke dag rijdt de ander, en wie vrij kwam mag overnemen', async () => {
    mem.planningMatrix = [bord({ 'An Evens': '12', 'Bo Evens': 'vrij' }), bord({ 'An Evens': 'vrij', 'Bo Evens': '14' }, '2026-07-09')];
    mem.planning = [dienst(BO, '12'), dienst(AN, '14', { date: '2026-07-09' })];
    mem.swaps = [wissel(AN, BO, '12', { swapType: 'ruil', returnDate: '2026-07-09', returnCode: '14' })];
    expect(await dag()).toEqual(dagMet({ working: [BO], free: [AN, CAS], lines: { [BO]: '12' }, takeover: { [AN]: 'vrij' } }));
    const terug = dagMet({ date: '2026-07-09', working: [AN], free: [BO, CAS], lines: { [AN]: '14' }, takeover: { [BO]: 'vrij' } });
    expect(await dag('2026-07-09')).toEqual(terug);
    // De dag in ruil telt ook nog als de afgegeven dienst al van voor deze week is.
    mem.swaps = [wissel(AN, BO, '12', { swapType: 'ruil', shiftDate: '2026-06-10', returnDate: '2026-07-09', returnCode: '14' })];
    expect(await dag('2026-07-09')).toEqual(terug);
  });

  it.each([
    ['van de een naar de ander', 'EEK6', 'vrij', AN, BO],
    ['en omgekeerd', 'vrij', 'EEK6', BO, AN],
  ])('een schoolrit staat alleen op het bord: %s', async (_richting, codeAn, codeBo, gever, ontvanger) => {
    mem.planningMatrix = [bord({ 'An Evens': codeAn, 'Bo Evens': codeBo })];
    expect(await dag()).toEqual(dagMet({ free: [ontvanger, CAS], takeover: { [ontvanger]: 'vrij' }, reden: { [gever]: 'Dienst EEK6' } }));
    for (const soort of [{ status: 'approved' }, { status: 'completed' }, { reason: 'Handmatige wissel door Pieter Planner, ziek' }, { decidedAt: undefined }]) {
      mem.swaps = [wissel(gever, ontvanger, 'EEK6', soort)];
      expect(await dag()).toEqual(dagMet({ free: [gever, CAS], takeover: { [gever]: 'vrij' }, reden: { [ontvanger]: 'Dienst EEK6' } }));
    }
  });

  it('een schoolrit die twee keer doorgegeven werd: de volgorde van beslissen telt, niet die van aanvragen', async () => {
    mem.planningMatrix = [bord({ 'An Evens': 'EEK6', 'Bo Evens': 'vrij', 'Cas Evens': 'vrij' })];
    mem.swaps = [
      wissel(BO, CAS, 'EEK6', { createdAt: '2026-06-01T08:00:00Z', decidedAt: '2026-06-05T08:00:00Z' }),
      wissel(AN, BO, 'EEK6', { createdAt: '2026-06-02T08:00:00Z', decidedAt: '2026-06-04T08:00:00Z' }),
    ];
    expect(await dag()).toEqual(dagMet({ free: [AN, BO], takeover: { [AN]: 'vrij', [BO]: 'vrij' }, reden: { [CAS]: 'Dienst EEK6' } }));
  });

  it('wie een schoolrit doorgaf aan iemand die intussen weg is, is vrij', async () => {
    mem.users = [...mem.users, chauffeur(DIRK, 'Dirk Evens', { isActive: false })];
    invalidateUsersCache();
    mem.planningMatrix = [bord({ 'An Evens': 'EEK6' })];
    mem.swaps = [wissel(AN, DIRK, 'EEK6')];
    expect(await dag()).toEqual(dagMet({ free: [AN, BO, CAS], takeover: { [AN]: 'vrij' } }));
  });

  it.each(['pending', 'accepted', 'rejected', 'cancelled'])('een ruil die niet goedgekeurd is (%s) verandert niets', async (status) => {
    mem.planningMatrix = [bord({ 'An Evens': 'EEK6', 'Bo Evens': 'vrij' })];
    mem.swaps = [wissel(AN, BO, 'EEK6', { status })];
    expect(await dag()).toEqual(dagMet({ free: [BO, CAS], takeover: { [BO]: 'vrij' }, reden: { [AN]: 'Dienst EEK6' } }));
  });
});

describe('beschikbaarheid: niets valt weg', () => {
  it('ook niet acht weken vooruit, zoals stap 3 ze vraagt: verlof dat later begint en een schoolrit die op de laatste dag geruild is', async () => {
    const dagen = reeks(DAG, 57);
    mem.planningMatrix = dagen.map((date) => bord({ 'An Evens': 'EEK6', 'Bo Evens': 'vrij' }, date));
    mem.leave = [verlof(CAS, { startDate: dagen[30], endDate: dagen[56] })];
    mem.swaps = [wissel(AN, BO, 'EEK6', { shiftDate: dagen[56] })];
    expect((await periode(dagen[0], dagen[56])).map((d) => [d.date, d.free, d.leave])).toEqual(dagen.map((date, i) => [date, [i === 56 ? AN : BO, ...(i < 30 ? [CAS] : [])], i < 30 ? [] : [CAS]]));
  });

  it('ook niet bij 480 collega’s, met duizenden diensten, honderden verloven, een Excel van meer dan een jaar en ruilen tot meer dan twee jaar oud', async () => {
    const AANTAL = 120;
    const dagen = reeks('2026-07-01', 20);
    const vroeger = (aantal: number) => reeks(plus(dagen[0], -aantal), aantal);
    // Op nummer staan ze omgekeerd aan op naam.
    const groep = (g: number, naam: string) => Array.from({ length: AANTAL }, (_, i) => chauffeur(`17728001${9 - g}0${999 - i}`, `${naam} ${String(i).padStart(3, '0')}`));
    const [gevers, krijgers, rijders, zieken] = ['Gever', 'Krijger', 'Rijder', 'Zieke'].map((naam, g) => groep(g, naam));
    const nummers = (lijst: typeof gevers) => lijst.map((c) => String(c.id));
    const per = (lijst: typeof gevers, wat: (i: number) => string) => Object.fromEntries(lijst.map((c, i) => [String(c.id), wat(i)]));
    mem.users = [...mem.users.filter((u: any) => u.role !== 'chauffeur'), ...zieken, ...rijders, ...krijgers, ...gevers];
    mem.planning = dagen.flatMap((date) => rijders.map((c, i) => dienst(c.id, String(2000 + i), { date })));
    // Wat voorbij is staat vooraan: valt er van een lange lijst een stuk weg, dan is het wat nu telt.
    // De soort dag is een nummer uit de Excel, of leeg.
    const opHetBord = Object.fromEntries([...gevers.map((c) => [c.name, 'EEK6']), ...krijgers.map((c) => [c.name, 'vrij'])]);
    mem.planningMatrix = [...vroeger(400), ...dagen].map((date, i) => ({ ...bord(opHetBord, date), day_type: ['21', '22', '23', ''][i % 4] }));
    mem.leave = [
      ...vroeger(600).map((date, i) => verlof(gevers[i % AANTAL].id, { startDate: date, endDate: date })),
      ...zieken.map((c, i) => verlof(c.id, { type: 'ziekte', startDate: plus(DAG, -3 * i), endDate: plus(DAG, 2 * i) })),
    ];
    mem.swaps = gevers.map((c, i) => wissel(String(c.id), String(krijgers[i].id), 'EEK6', { createdAt: `${plus('2026-06-01', -7 * i)}T08:00:00Z`, decidedAt: `${plus('2026-06-02', -7 * i)}T08:00:00Z` }));

    const res = await vraag(dagen[0], dagen[19], 'tok-planner', '&takeover=1');
    expect(res.json.drivers.map((c: any) => c.id)).toEqual([...nummers(gevers), ...nummers(krijgers), ...nummers(rijders), ...nummers(zieken)]);
    expect(res.json.days.map((d: any) => d.working)).toEqual(dagen.map(() => nummers(rijders)));
    // De ruilen zijn van één dag: op elke andere staat het bord zoals in de Excel, welke soort dag het ook is.
    expect(res.json.days.map((d: any) => d.takeover)).toEqual(dagen.map((date) => per(date === DAG ? gevers : krijgers, () => 'vrij')));
    expect(res.json.days.find((d: any) => d.date === DAG)).toEqual(dagMet({
      working: nummers(rijders), leave: nummers(zieken), free: nummers(gevers),
      lines: per(rijders, (i) => String(2000 + i)), takeover: per(gevers, () => 'vrij'), reden: { ...per(zieken, () => 'Ziek'), ...per(krijgers, () => 'Dienst EEK6') },
    }));
    expect((await vraag(dagen[0], dagen[19])).json.days).toEqual(zonderVlag(res.json.days));
  });

  it('ook niet van een voorbije dag: de planning ziet nog wie reed, wie ziek was en waar een ruil iets veranderde', async () => {
    const VOORBIJ = '2026-05-20';
    mem.users = [...mem.users, chauffeur(DIRK, 'Dirk Evens')];
    mem.planning = [dienst(AN, '12', { date: VOORBIJ })];
    mem.planningMatrix = [bord({ 'An Evens': '12', 'Bo Evens': 'EEK6', 'Cas Evens': 'vrij', 'Dirk Evens': '14' }, VOORBIJ)];
    mem.leave = [verlof(DIRK, { type: 'ziekte', startDate: VOORBIJ, endDate: VOORBIJ })];
    mem.swaps = [wissel(BO, CAS, 'EEK6', { shiftDate: VOORBIJ, createdAt: '2026-05-01T08:00:00Z', decidedAt: '2026-05-02T08:00:00Z' })];
    expect(await dag(VOORBIJ)).toEqual(dagMet({ date: VOORBIJ, working: [AN], leave: [DIRK], free: [BO], lines: { [AN]: '12' }, takeover: { [BO]: 'vrij' }, reden: { [CAS]: 'Dienst EEK6', [DIRK]: 'Ziek' } }));
  });
});

describe('beschikbaarheid: de versies van de dienstregeling', () => {
  it('twee versies in één periode, en per dag telt die van die dag: dienst 77 verdwijnt, en „tk” wordt een dienst', async () => {
    mem.dienstregelingen = [
      { id: 'dr-oud', naam: null, geldigVanaf: '2026-01-01', opmerking: null, createdAt: '2026-01-01T00:00:00Z', createdBy: null },
      { id: 'dr-nieuw', naam: null, geldigVanaf: '2026-07-09', opmerking: null, createdAt: '2026-06-01T00:00:00Z', createdBy: null },
    ];
    mem.services = [
      { id: 'd1', serviceNumber: '77', startTime: '08:00', endTime: '16:00', dienstregelingId: 'dr-oud' },
      { id: 'd2', serviceNumber: '88', startTime: '08:00', endTime: '16:00', dienstregelingId: 'dr-nieuw' },
      { id: 'd3', serviceNumber: 'TK', startTime: '08:00', endTime: '16:00', dienstregelingId: 'dr-nieuw' },
    ];
    const codes = { 'An Evens': '77', 'Bo Evens': '88', 'Cas Evens': 'tk' };
    mem.planningMatrix = [bord(codes), bord(codes, '2026-07-09')];
    const res = await vraag(DAG, '2026-07-09', 'tok-a', '&takeover=1');
    expect(res.json.days.map((d: any) => [d.date, d.free, d.reden])).toEqual([
      [DAG, [CAS], { [AN]: 'Dienst 77', [BO]: 'Onbekende code' }],
      ['2026-07-09', [], { [AN]: 'Onbekende code', [BO]: 'Dienst 88', [CAS]: 'Dienst tk' }],
    ]);
    expect((await vraag(DAG, '2026-07-09', 'tok-a')).json.days).toEqual(zonderVlag(res.json.days));
  });

  it('zonder versies telt het dienstoverzicht zelf', async () => {
    mem.dienstregelingen = [];
    mem.planningMatrix = [bord({ 'An Evens': '12', 'Bo Evens': '77' })];
    expect(await dag()).toEqual(dagMet({ free: [CAS], reden: { [AN]: 'Dienst 12', [BO]: 'Onbekende code' } }));
  });
});

describe('beschikbaarheid: wie er in de lijst staat', () => {
  it('alleen actieve chauffeurs, zonder de beheerder, op naam, met hun nummer als tekst', async () => {
    mem.users = [
      { id: '1', name: 'Annelies Admin', email: 'admin@vhb.be', role: 'admin', isActive: true },
      { id: '2', name: 'Pieter Planner', email: 'planner@vhb.be', role: 'planner', isActive: true },
      chauffeur('6', 'zoë Evens'), chauffeur(8, 'Émile Evens'), chauffeur('9', 'Dirk Evens', { isActive: undefined }), chauffeur('10', 'bo Evens', { section: 'Flexi' }), chauffeur('11', 'Fien Evens', { email: '', startDate: '2026-12-01' }),
      chauffeur('12', 'Weg Evens', { isActive: false }), chauffeur('13', 'BEHEERDER'), { ...chauffeur('14', 'Toon Evens'), role: 'technieker' },
    ];
    invalidateUsersCache();
    const NIET = ['1', '2', '12', '13', '14'];
    mem.planning = NIET.map((id) => dienst(id, '12'));
    mem.leave = NIET.map((id) => verlof(id));
    // Wie in Flexi zit of pas later begint, telt gewoon mee, ook op het bord.
    mem.planningMatrix = [bord({ 'Weg Evens': 'vrij', BEHEERDER: 'vrij', 'Toon Evens': 'vrij', 'Annelies Admin': 'vrij', 'bo Evens': 'bv', 'Fien Evens': 'EEK6' })];
    const res = await vraag(DAG, DAG, 'tok-planner', '&takeover=1');
    expect(res.json.drivers).toEqual([
      { id: '10', name: 'bo Evens' }, { id: '9', name: 'Dirk Evens' }, { id: '8', name: 'Émile Evens' }, { id: '11', name: 'Fien Evens' }, { id: '6', name: 'zoë Evens' },
    ]);
    expect(res.json.days).toEqual([dagMet({ free: ['10', '9', '8', '6'], takeover: { 10: 'bv' }, reden: { 11: 'Dienst EEK6' } })]);
  });

  it('een nummer als getal in de planning of het verlof hoort bij dezelfde chauffeur', async () => {
    mem.planning = [dienst(Number(AN), '12')];
    mem.leave = [verlof(Number(BO))];
    expect(await dag()).toEqual(dagMet({ working: [AN], leave: [BO], free: [CAS], lines: { [AN]: '12' }, reden: { [BO]: 'Verlof' } }));
  });
});

describe('beschikbaarheid: de terugblik van wie geen staf is', () => {
  // De klok staat op maandag 15/06: dat is de eerste dag die ze zien.
  it.each([
    ['tot de dag ervoor', '2026-06-01', '2026-06-14', []],
    ['tot en met die maandag, van in de maand ervoor', '2026-05-30', '2026-06-15', ['2026-06-15']],
    ['vanaf die maandag', '2026-06-15', '2026-06-16', ['2026-06-15', '2026-06-16']],
    ['vanaf de dag erna', '2026-06-16', '2026-06-17', ['2026-06-16', '2026-06-17']],
  ])('%s', async (_wat, van, tot, dagen) => {
    mem.planning = reeks('2026-06-10', 10).map((date) => dienst(AN, '12', { date }));
    const verloop = await volgOpslag();
    for (const token of ['tok-a', 'tok-b']) {
      const res = await vraag(van, tot, token);
      expect([res.status, res.json.from, res.json.to, res.json.zichtbaarVanaf]).toEqual([200, van, tot, '2026-06-15']);
      expect(res.json.days.map((d: any) => [d.date, d.working])).toEqual(dagen.map((date) => [date, [AN]]));
      expect(res.json.drivers).toHaveLength(dagen.length ? 3 : 0);
    }
    // Is er niets te tonen, dan wordt er ook niets gelezen.
    expect(begonnen(verloop)).toHaveLength(dagen.length ? 16 : 0);
    expect(mem.planningMaandFilters).toEqual(dagen.length ? ['2026-06', '2026-06'] : []);
    const staf = await vraag(van, tot);
    expect(staf.json.days.map((d: any) => d.date)).toEqual(reeks(van, Math.round((Date.parse(tot) - Date.parse(van)) / 86_400_000) + 1));
    expect(staf.json).not.toHaveProperty('zichtbaarVanaf');
  });
});

describe('beschikbaarheid: als een lezing mislukt', () => {
  it.each([...LEZERS, PER_MAAND].flatMap((functie) => [[functie, 'een planner', 'tok-planner'], [functie, 'een chauffeur', 'tok-a']]))('%s mislukt voor %s: een 500 met een gewone zin, en één regel in het logboek', async (functie, _wie, token) => {
    await vraag(DAG, DAG, token);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    spionnen.push(log);
    const met = new Error(`proef ${functie}`);
    const verloop = await volgOpslag({ functie, met });
    for (const vlag of ['&takeover=1', '']) {
      log.mockClear();
      verloop.length = 0;
      const res = await ruw(`?from=${DAG}&to=${DAG}${vlag}`, token);
      expect(res.status).toBe(500);
      expect(res.tekst).toBe(JSON.stringify({ error: FOUT }));
      expect(log.mock.calls).toEqual([['Error computing availability:', met]]);
      // De planning zelf wordt pas gelezen als de zeven andere er zijn.
      expect(begonnen(verloop)).toEqual([...LEZERS, ...(functie === PER_MAAND ? [PER_MAAND] : [])].map((lezer) => `begin ${lezer}`));
    }
  });

  // Zonder de kalender met de dagtypes klopt het antwoord nog: die gaat over uren, en die staan er niet in.
  it.each([...LEZERS.slice(0, -1), PER_MAAND])('%s geeft niets terug: ook een 500, nooit een antwoord waarin iedereen vrij is', async (functie) => {
    await vraag(DAG, DAG);
    spionnen.push(vi.spyOn(console, 'error').mockImplementation(() => {}), vi.spyOn(await opslag(), functie).mockResolvedValue(undefined));
    for (const vlag of ['&takeover=1', '']) {
      const res = await ruw(`?from=${DAG}&to=${DAG}${vlag}`, 'tok-planner');
      expect([res.status, res.tekst]).toEqual([500, JSON.stringify({ error: FOUT })]);
    }
  });
});
