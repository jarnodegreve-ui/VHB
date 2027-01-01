// @vitest-environment node
import { api, invalidateUsersCache, mem, tik } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';

// Over ziekte gaat nooit een bericht naar een chauffeur, ook niet naar wie ziek
// is (regel van 6 oktober 2026). De import zwijgt daar al over; hier staan de
// andere wegen waarlangs "je hebt die dag geen dienst meer" nog kon vertrekken:
// de cron, de knop en een nieuwe opslag in het dienstoverzicht. Telkens met de
// tegenproef, want niemand anders mag een melding verliezen.

const WACHTRIJ = 'rooster_melding_wachtrij';
const [DI, WO, DO] = ['2026-07-14', '2026-07-15', '2026-07-16'];
const [ANNA, BERT, CELIA] = ['101', '102', '103'];
const NAMEN = ['Anna Voorbeeld', 'Bert Voorbeeld', 'Celia Voorbeeld'];
const LEEG = { laatsteWijziging: null, basis: {} };
const CRON = { headers: { Authorization: 'Bearer test-cron-secret' } };

const op = (dag: string, wat: string) => `Rooster bijgewerkt: Je rooster is gewijzigd op ${dag}: ${wat}`;
const WEG = 'je hebt die dag geen dienst meer in de planning. Bekijk je rooster.';
const ALLEEN_DE_DAG = 'Rooster bijgewerkt: Je rooster is gewijzigd op wo 15/07. Bekijk je diensten.';

/** Een echte Excel door de echte import: per dag de code van Anna, Bert en Celia. */
const importeer = async (dagen: Record<string, [anna: string, bert: string, celia: string]>) => {
  const rijen = Object.entries(dagen).sort(([a], [b]) => a.localeCompare(b));
  const boek = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(boek, XLSX.utils.aoa_to_sheet([
    ['datum', 'dagtype', ...NAMEN, 'aantal'],
    ...rijen.map(([dag, codes]) => [Date.parse(dag) / 86_400_000 + 25_569, 'week', ...codes, 1]),
  ]), 'praktijk');
  const res = await api('POST', '/api/planning-matrix/import', {
    token: 'tok-admin',
    body: { xlsxBase64: XLSX.write(boek, { type: 'base64', bookType: 'xlsx' }), periode: { van: rijen[0][0], tot: rijen[rijen.length - 1][0] } },
  });
  expect([res.status, res.json.error]).toEqual([200, undefined]);
};

/** De planner wijzigt beginuren in het dienstoverzicht. Wie die dienst rijdt komt in de wachtrij. */
const wijzigUren = async (begin: Record<string, string>) => {
  const res = await api('POST', '/api/services', {
    token: 'tok-planner',
    body: mem.services.map((dienst: any) => ({ ...dienst, startTime: begin[dienst.serviceNumber] ?? dienst.startTime })),
  });
  expect([res.status, res.json.planning?.status, res.json.planning?.meldingUitgesteld]).toEqual([200, 'bijgewerkt', true]);
};

const maakRijp = () => {
  mem.appSettings[WACHTRIJ] = { ...(mem.appSettings[WACHTRIJ] as any), laatsteWijziging: new Date(Date.now() - 11 * 60_000).toISOString() };
};
const beurt = () => api('GET', '/api/cron/rooster-meldingen', CRON);
const cron = () => { maakRijp(); return beurt(); };
const knop = () => api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' });
const zetMatrix = (codes: [anna: string, bert: string, celia: string]) => {
  mem.planningMatrix[0].assignments = Object.fromEntries(NAMEN.map((naam, i) => [naam, codes[i]]));
};

const afwezig = (userId: string, patch: Record<string, unknown> = {}) => ({
  id: `l-${userId}`, userId, startDate: WO, endDate: WO, type: 'ziekte', status: 'approved', comment: '',
  createdAt: '2026-06-10T08:00:00Z', decidedAt: '2026-06-10T08:00:00Z', ...patch,
});
const naar = (id: string) => mem.pushesSent.filter((p: any) => p.userIds.includes(id)).map((p: any) => `${p.payload.title}: ${p.payload.body}`);
/** Wat er tijdens een actie gelezen werd: verlof, matrix en codes. */
const gelezenBij = async (actie: () => Promise<unknown>) => {
  mem.leaveFilters = []; mem.matrixMaandFilters = []; mem.codesLezingen = 0;
  await actie();
  return [mem.leaveFilters, mem.matrixMaandFilters, mem.codesLezingen];
};
const wachtenden = () => Object.keys((mem.appSettings[WACHTRIJ] as any)?.basis ?? {}).sort();

const LEZERS = ['getLeaveData', 'getPlanningMatrixRows', 'getPlanningCodesData', 'getUsersData'];
let spionnen: Array<{ mockRestore: () => void }> = [];
let fouten: ReturnType<typeof vi.spyOn>;
const opslag = async () => (await import('../../api/_lib/storage.js')) as any;
const faalt = async (lezer: string) => {
  spionnen.push(vi.spyOn(await opslag(), lezer).mockImplementation(async () => { throw new Error('verbinding weg'); }));
};
/** De opbouw leest zelf ook. Daarom valt de database pas weg als de planning geschreven is: dan mislukt alleen wat de melding nog leest. */
const faaltNaHetSchrijven = async (lezer: string) => {
  const laag = await opslag();
  const schrijf = laag.replacePlanningData;
  spionnen.push(vi.spyOn(laag, 'replacePlanningData').mockImplementation(async (rijen: unknown) => { await schrijf(rijen); await faalt(lezer); }));
};
const herstel = () => { for (const spion of spionnen.splice(0)) spion.mockRestore(); };
/** Wat er in het logboek van de server kwam, zonder de regel over de andere taak van dezelfde cron. */
const foutregels = () => fouten.mock.calls.filter(([tekst]: unknown[]) => !/stap/i.test(String(tekst)));

beforeEach(async () => {
  fouten = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mem.users = [
    ...mem.users.filter((u: any) => u.role !== 'chauffeur'),
    ...[ANNA, BERT, CELIA].map((id, i) => ({ id, name: NAMEN[i], email: `${id}@voorbeeld.test`, role: 'chauffeur', isActive: true })),
  ];
  invalidateUsersCache();
  mem.services = [
    { id: 'd-1', serviceNumber: '2102', startTime: '07:00', endTime: '13:00' },
    { id: 'd-2', serviceNumber: '2103', startTime: '08:00', endTime: '14:00' },
  ];
  mem.planningCodes = [
    { code: 'vrij', category: 'absence', description: 'Vrij', countsAsShift: false, isDayOff: true },
    { code: 'ziek', category: 'absence', description: 'Ziek', countsAsShift: false },
    { code: 'hz', category: 'absence', description: 'Herval ziekte', countsAsShift: false },
    { code: 'bv', category: 'absence', description: 'Betaald verlof', countsAsShift: false, isPaidAbsence: true },
    { code: 'zkh', category: 'service', description: 'Schoolrit ziekenhuis', countsAsShift: true },
  ];
  mem.periodeImportGetrouw = true;
  mem.leave = []; mem.swaps = []; mem.planning = []; mem.planningMatrix = [];
  await importeer({ [WO]: ['2102', 'vrij', '2103'] });
  mem.pushesSent = []; mem.meldingen = [];
});
afterEach(() => { herstel(); fouten.mockRestore(); vi.unstubAllEnvs(); });

describe('de cron: wie uit de wachtrij wegvalt door ziekte hoort niets', () => {
  it('ziek in de Excel, een collega met alleen andere uren krijgt nog een melding', async () => {
    await wijzigUren({ 2102: '07:20', 2103: '08:20' });
    await importeer({ [WO]: ['ziek', '2102', '2103'] });
    // De import maakt de wachtrij niet leeg, anders hoort Celia nooit iets.
    expect([naar(ANNA), naar(CELIA), wachtenden()]).toEqual([[], [], [ANNA, CELIA]]);
    expect((await cron()).json).toMatchObject({ status: 'verstuurd', ontvangers: 1 });
    expect(naar(ANNA)).toEqual([]);
    expect(mem.meldingen.filter((m: any) => m.userId === ANNA)).toEqual([]);
    expect(naar(CELIA)).toEqual([op('wo 15/07', 'dienst 2103, 08:20–14:00.')]);
    expect(mem.appSettings[WACHTRIJ]).toEqual(LEEG);
  });

  it('ziek gemeld in het portaal, de Excel geeft de dienst aan iemand anders', async () => {
    await wijzigUren({ 2102: '07:20' });
    mem.leave = [afwezig(ANNA)];
    await importeer({ [WO]: ['vrij', '2102', '2103'] });
    expect((await cron()).json).toMatchObject({ status: 'verstuurd', ontvangers: 0 });
    expect(naar(ANNA)).toEqual([]);
    expect(mem.appSettings[WACHTRIJ]).toEqual(LEEG);
  });

  it('ziek gemeld in het portaal, een admin zet de dienst over', async () => {
    await wijzigUren({ 2102: '07:20' });
    mem.leave = [afwezig(ANNA)];
    const wissel = await api('POST', '/api/admin/shift-swap', { token: 'tok-admin', body: { date: WO, line: '2102', fromDriverId: ANNA, toDriverId: BERT, reason: 'Ziekte' } });
    expect(wissel.status).toBe(200);
    mem.pushesSent = []; // de melding van de wissel zelf, met haar eigen tekst
    expect((await cron()).json).toMatchObject({ status: 'verstuurd', ontvangers: 0 });
    expect(mem.pushesSent).toEqual([]);
  });

  it('twee dagen waarvan één ziek: alleen de andere dag wordt gemeld', async () => {
    await importeer({ [WO]: ['2102', 'vrij', '2103'], [DO]: ['2102', 'vrij', '2103'] });
    await wijzigUren({ 2102: '07:20' });
    await importeer({ [WO]: ['ziek', '2102', '2103'] });
    mem.pushesSent = [];
    expect((await cron()).json).toMatchObject({ ontvangers: 1 });
    expect(naar(ANNA)).toEqual([op('do 16/07', 'dienst 2102, 07:20–13:00.')]);
  });

  it('twee dagen zonder dienst waarvan één door ziekte: alleen de andere dag wordt gemeld', async () => {
    await importeer({ [WO]: ['2102', 'vrij', '2103'], [DO]: ['2102', 'vrij', '2103'] });
    await wijzigUren({ 2102: '07:20' });
    await importeer({ [WO]: ['ziek', '2102', '2103'], [DO]: ['vrij', '2102', '2103'] });
    mem.pushesSent = [];
    expect((await cron()).json).toMatchObject({ ontvangers: 1 });
    expect(naar(ANNA)).toEqual([op('do 16/07', WEG)]);
  });

  it('twee dagen ziek, met op één ervan een andere dienst met uren: alleen die dag wordt gemeld', async () => {
    await importeer({ [WO]: ['2102', 'vrij', '2103'], [DO]: ['2102', 'vrij', '2103'] });
    await wijzigUren({ 2102: '07:20' });
    mem.leave = [afwezig(ANNA, { endDate: DO })];
    await importeer({ [WO]: ['2103', '2102', 'vrij'], [DO]: ['vrij', '2102', '2103'] });
    mem.pushesSent = [];
    expect((await cron()).json).toMatchObject({ ontvangers: 1 });
    expect(naar(ANNA)).toEqual([op('wo 15/07', 'dienst 2103, 08:00–14:00.')]);
  });

  it('een wachtrij met ook nog een oude vorm zonder dagen: die krijgt de algemene tekst, de zieke niets', async () => {
    zetMatrix(['ziek', '2102', '2103']);
    mem.planning = mem.planning.filter((rij: any) => rij.driverId !== ANNA);
    mem.appSettings[WACHTRIJ] = { basis: { [ANNA]: { [WO]: 'afdruk-van-de-dag' }, [CELIA]: 'afdruk-van-vroeger' } };
    expect((await cron()).json).toMatchObject({ status: 'verstuurd', ontvangers: 1 });
    expect([naar(ANNA), naar(CELIA)]).toEqual([[], ['Rooster bijgewerkt: Je rooster is gewijzigd, bekijk je diensten.']]);
  });

  it.each([['ziek'], ['Ziek '], ['hz']])('de code "%s" telt als ziek, zoals bij de import', async (code) => {
    await wijzigUren({ 2102: '07:20' });
    await importeer({ [WO]: [code, '2102', '2103'] });
    expect((await cron()).json).toMatchObject({ ontvangers: 0 });
    expect(naar(ANNA)).toEqual([]);
  });

  it.each(LEZERS)('%s mislukt: niets vertrekt, de wachtrij blijft staan en het foutenlogboek krijgt één regel', async (lezer) => {
    await wijzigUren({ 2102: '07:20', 2103: '08:20' });
    await importeer({ [WO]: ['ziek', '2102', '2103'] });
    mem.pushesSent = []; mem.hartslagen = [];
    maakRijp();
    const wachtrij = structuredClone(mem.appSettings[WACHTRIJ]);
    await faalt(lezer);
    const res = await beurt();
    expect([res.status, mem.pushesSent]).toEqual([500, []]);
    expect(mem.appSettings[WACHTRIJ]).toEqual(wachtrij);
    expect(mem.hartslagen.filter((h: any) => h.naam === 'rooster-meldingen')).toEqual([]);
    expect(mem.clientErrors).toHaveLength(1);
    expect(mem.clientErrors[0]).toMatchObject({
      source: 'rooster-meldingen',
      message: 'De roostermeldingen zijn niet verstuurd: nakijken wie ziek is, is mislukt. De wachtrij blijft staan, de volgende beurt probeert het opnieuw.',
    });
    expect(foutregels()).toHaveLength(1);
    const alles = JSON.stringify([mem.clientErrors, foutregels().map((regel: unknown[]) => regel.map(String))]);
    for (const wie of [...NAMEN, ANNA, CELIA]) expect(alles).not.toContain(wie);

    herstel();
    expect((await beurt()).json).toMatchObject({ status: 'verstuurd', ontvangers: 1 });
    expect([naar(ANNA), naar(CELIA)]).toEqual([[], [op('wo 15/07', 'dienst 2103, 08:20–14:00.')]]);
    expect(mem.clientErrors).toHaveLength(1);
  });

  it('een nieuwe storing in een latere versie gaat weer open, ook als de vorige op Opgelost staat', async () => {
    await wijzigUren({ 2102: '07:20' });
    await importeer({ [WO]: ['ziek', '2102', '2103'] });
    await faalt('getLeaveData');
    /** Een mislukte beurt in deze versie, en wat Systeemstatus er daarna van maakt. */
    const storing = async (versie: string) => {
      vi.stubEnv('VERCEL_GIT_COMMIT_SHA', versie.padEnd(40, '0'));
      tik();
      await cron();
      const { groepen } = (await api('GET', '/api/client-errors?groepeer=1', { token: 'tok-admin' })).json;
      expect(groepen).toHaveLength(1);
      return groepen[0];
    };
    const eerste = await storing('aaa1111');
    expect((await api('POST', '/api/client-errors/status', { token: 'tok-admin', body: { fingerprint: eerste.fingerprint, status: 'opgelost', release: 'aaa1111' } })).status).toBe(200);
    const zelfdeVersie = await storing('aaa1111');
    const latereVersie = await storing('bbb2222');
    expect([eerste, zelfdeVersie, latereVersie].map((groep) => [groep.status, groep.regressie])).toEqual([['open', false], ['opgelost', false], ['open', true]]);
  });

  it('leest alleen als er iets vertrekt, en dan alleen de dagen waarop een dienst wegviel', async () => {
    await importeer({ [DI]: ['2102', 'vrij', '2103'], [WO]: ['2102', 'vrij', '2103'], [DO]: ['2102', 'vrij', '2103'] });
    await wijzigUren({ 2102: '07:20' });
    await importeer({ [WO]: ['ziek', '2102', '2103'], [DO]: ['vrij', '2102', '2103'] });
    expect(await gelezenBij(beurt), 'nog geen tien minuten stil').toEqual([[], [], 0]);
    expect(await gelezenBij(cron), 'op dinsdag staat er nog een dienst').toEqual([[{ endOnOrAfter: WO }], [`${WO}..${DO}`], 1]);
    expect(await gelezenBij(beurt), 'een lege wachtrij').toEqual([[], [], 0]);
  });

  it('een dag die niet bestaat houdt de wachtrij niet voor altijd vast: dan leest hij zonder grens', async () => {
    mem.appSettings[WACHTRIJ] = { basis: { [BERT]: { '2026-02-30': 'afdruk-van-de-dag' } } };
    expect(await gelezenBij(cron)).toEqual([[{ endOnOrAfter: undefined }], [null], 1]);
    expect([naar(BERT).length, mem.appSettings[WACHTRIJ]]).toEqual([1, LEEG]);
  });
});

describe('de cron, tegenproeven: wie niet ziek is hoort het wel', () => {
  it('alleen andere uren: de melding vertrekt, zonder dat er iets extra gelezen wordt', async () => {
    await wijzigUren({ 2102: '07:20' });
    mem.leave = [afwezig(ANNA)]; // ziek, maar de dienst staat nog op naam van Anna
    expect(await gelezenBij(cron)).toEqual([[], [], 0]);
    expect(naar(ANNA)).toEqual([op('wo 15/07', 'dienst 2102, 07:20–13:00.')]);
  });

  it.each([
    ['vrij in de Excel', 'vrij', []],
    ['verlof in de Excel', 'bv', []],
    ['een code met "ziekenhuis" die een dienst is', 'zkh', []],
    ['verlof in het portaal', 'vrij', [afwezig(ANNA, { type: 'betaald_verlof' })]],
    ['een ziekmelding die ingetrokken is', 'vrij', [afwezig(ANNA, { status: 'cancelled' })]],
    ['een ziekmelding voor een andere dag', 'vrij', [afwezig(ANNA, { startDate: DO, endDate: DO })]],
    ['een collega die ziek is', 'vrij', [afwezig(BERT)]],
  ] as Array<[string, string, unknown[]]>)('%s: "geen dienst meer" vertrekt zoals altijd', async (_wat, code, leave) => {
    await wijzigUren({ 2102: '07:20' });
    await importeer({ [WO]: [code, 'vrij', '2103'] });
    mem.leave = leave as any[];
    mem.pushesSent = [];
    expect((await cron()).json).toMatchObject({ status: 'verstuurd', ontvangers: 1 });
    expect(naar(ANNA)).toEqual([op('wo 15/07', WEG)]);
  });

  it('ziek gemeld maar die dag een andere dienst met uren: dat is gewoon een andere dienst', async () => {
    await wijzigUren({ 2102: '07:20' });
    mem.leave = [afwezig(ANNA)];
    await importeer({ [WO]: ['2103', '2102', 'vrij'] });
    mem.pushesSent = [];
    expect((await cron()).json).toMatchObject({ ontvangers: 1 });
    expect(naar(ANNA)).toEqual([op('wo 15/07', 'dienst 2103, 08:00–14:00.')]);
  });
});

describe('de knop Planning opnieuw opbouwen', () => {
  it('ziek in de Excel en nog in de wachtrij: de zieke hoort niets, de collega wel', async () => {
    await wijzigUren({ 2102: '07:20', 2103: '08:20' });
    await importeer({ [WO]: ['ziek', '2102', '2103'] });
    mem.pushesSent = [];
    const res = await knop();
    expect([res.status, res.json.notifiedDrivers]).toEqual([200, 1]);
    expect([naar(ANNA), naar(BERT), naar(CELIA)]).toEqual([[], [], [op('wo 15/07', 'dienst 2103, 08:20–14:00.')]]);
    expect(mem.meldingen.filter((m: any) => m.userId === ANNA)).toEqual([]);
    expect(mem.appSettings[WACHTRIJ]).toEqual(LEEG);
  });

  it.each([
    ['in de matrix op ziek gezet', 'ziek', []],
    ['ziek gemeld in het portaal', 'vrij', [afwezig(ANNA)]],
  ] as Array<[string, string, unknown[]]>)('de eigen wijzigingen van de knop, %s: de zieke hoort niets, wie de dienst krijgt wel', async (_wat, code, leave) => {
    zetMatrix([code as string, '2102', '2103']);
    mem.leave = leave as any[];
    const res = await knop();
    expect([res.status, res.json.notifiedDrivers]).toEqual([200, 1]);
    expect([naar(ANNA), naar(BERT)]).toEqual([[], [op('wo 15/07', 'dienst 2102, 07:00–13:00.')]]);
  });

  it('tegenproef, verlof in plaats van ziekte: ook wie de dienst kwijt is hoort het', async () => {
    zetMatrix(['bv', '2102', '2103']);
    const res = await knop();
    expect([res.status, res.json.notifiedDrivers]).toEqual([200, 2]);
    expect([naar(ANNA), naar(BERT)]).toEqual([[op('wo 15/07', WEG)], [op('wo 15/07', 'dienst 2102, 07:00–13:00.')]]);
  });

  it('tegenproef, alleen andere uren: er wordt geen verlof of matrix extra gelezen', async () => {
    mem.services = mem.services.map((dienst: any) => ({ ...dienst, startTime: '07:20' }));
    const [verlof, matrix] = await gelezenBij(async () => expect((await knop()).json.notifiedDrivers).toBe(2));
    expect([verlof, matrix]).toEqual([[], []]);
  });

  it.each(LEZERS)('%s mislukt: de knop lukt, over de weggevallen dag gaat niets uit, de rest wel', async (lezer) => {
    zetMatrix(['vrij', '2102', '2103']);
    await faaltNaHetSchrijven(lezer);
    const res = await knop();
    expect([res.status, res.json.success, res.json.notifiedDrivers]).toEqual([200, true, 1]);
    expect([naar(ANNA), naar(BERT)]).toEqual([[], [op('wo 15/07', 'dienst 2102, 07:00–13:00.')]]);
    expect(mem.planning.map((rij: any) => [rij.driverId, rij.line]).sort()).toEqual([[BERT, '2102'], [CELIA, '2103']]);
    expect(foutregels().map(([tekst]: unknown[]) => tekst)).toEqual(['Nakijken wie ziek is, is mislukt. Over de dagen waarop een dienst wegviel gaat geen roostermelding uit.']);
    expect(mem.clientErrors).toEqual([]);
  });
});

describe('opnieuw bewaren in het dienstoverzicht met een rijpe wachtrij', () => {
  const rijpMetZieke = async (codes: [string, string, string] = ['ziek', '2102', '2103']) => {
    await wijzigUren({ 2102: '07:20', 2103: '08:20' });
    await importeer({ [WO]: codes });
    mem.pushesSent = [];
    maakRijp();
  };

  it('de vorige reeks vertrekt zonder de zieke, de nieuwe reeks wacht', async () => {
    await rijpMetZieke();
    await wijzigUren({ 2102: '07:40' });
    expect([naar(ANNA), naar(BERT), naar(CELIA)]).toEqual([[], [], [ALLEEN_DE_DAG]]);
    expect(wachtenden()).toEqual([BERT]);
  });

  it('tegenproef, geen ziekte: wie de dienst kwijt is hoort de dag', async () => {
    await rijpMetZieke(['vrij', '2102', '2103']);
    await wijzigUren({ 2102: '07:40' });
    expect([naar(ANNA), naar(CELIA)]).toEqual([[ALLEEN_DE_DAG], [ALLEEN_DE_DAG]]);
  });

  it.each(LEZERS)('%s mislukt: bewaren lukt, over de weggevallen dag gaat niets uit, de rest wel', async (lezer) => {
    await rijpMetZieke();
    await faaltNaHetSchrijven(lezer);
    await wijzigUren({ 2102: '07:40' });
    expect([naar(ANNA), naar(BERT), naar(CELIA)]).toEqual([[], [], [ALLEEN_DE_DAG]]);
    expect(wachtenden()).toEqual([BERT]);
    expect(foutregels().map(([tekst]: unknown[]) => tekst)).toEqual(['Nakijken wie ziek is, is mislukt. Over de dagen waarop een dienst wegviel gaat geen roostermelding uit.']);
  });
});

describe('de uitwijk als de wachtrij niet te schrijven is', () => {
  // Deze weg wijzigt alleen uren. Zou er een dienst wegvallen, dan stopt de
  // automatische heropbouw al eerder, dus er is hier niets te laten vallen.
  const bewaar = async (begin = '07:20') => {
    mem.appSettingFout = (soort, sleutel) => soort === 'schrijf' && sleutel === WACHTRIJ;
    return api('POST', '/api/services', { token: 'tok-planner', body: mem.services.map((dienst: any) => ({ ...dienst, startTime: dienst.serviceNumber === '2102' ? begin : dienst.startTime })) });
  };

  it('de melding vertrekt meteen, met de uren van de dienst die er nog staat', async () => {
    mem.leave = [afwezig(ANNA)];
    const res = await bewaar();
    expect(res.json.planning).toMatchObject({ status: 'bijgewerkt', gewijzigdeChauffeurs: 1, meldingUitgesteld: false });
    expect(naar(ANNA)).toEqual([op('wo 15/07', 'dienst 2102, 07:20–13:00.')]);
  });

  it.each([
    ['de matrix staat op ziek', ['ziek', '2102', '2103'], '07:20'],
    ['de uren van de dienst zijn leeg', ['2102', 'vrij', '2103'], ''],
  ] as Array<[string, [string, string, string], string]>)('zou er een dienst wegvallen, %s: er gebeurt niets en niemand hoort iets', async (_wat, codes, begin) => {
    zetMatrix(codes);
    mem.leave = [afwezig(ANNA)];
    const res = await bewaar(begin);
    expect([res.status, res.json.planning]).toMatchObject([200, { status: 'geblokkeerd', reden: 'toewijzing' }]);
    expect(mem.pushesSent).toEqual([]);
  });
});
