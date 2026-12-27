// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AuthenticatedRequest, ShiftRecord, SwapRecord } from '../api/_lib/types';
import * as opslag from '../api/_lib/storage';
import {
  dienstenVerschillenVoorPlanning, heropbouwPlanning, reapplyApprovedSwaps, replayTekst, verstuurRoosterMeldingen,
  ROOSTER_MELDING_WACHTRIJ_KEY,
} from '../api/_lib/planningHeropbouw';
import { roosterAfdrukken, roosterDagAfdrukken, verstuurRoosterPushes } from '../api/_lib/roosterMelding';

vi.mock('../api/_lib/db.js', () => ({ db: null, supabaseAdmin: null }));
vi.mock('../api/_lib/push.js', () => ({ sendPushToUsers: vi.fn() }));
vi.mock('../api/_lib/roosterMelding.js', async (origineel) => ({
  ...await origineel<typeof import('../api/_lib/roosterMelding')>(), verstuurRoosterPushes: vi.fn(),
}));
vi.mock('../api/_lib/storage.js', async (origineel) => ({
  ...await origineel<typeof import('../api/_lib/storage')>(),
  getPlanningData: vi.fn(), buildPlanningFromMatrix: vi.fn(), getPlanningVersion: vi.fn(),
  getUsersData: vi.fn(), getSwapsData: vi.fn(), replacePlanningData: vi.fn(), logActivity: vi.fn(),
  getAppSetting: vi.fn(), setAppSetting: vi.fn(),
}));

const verzoek = {} as AuthenticatedRequest;
const automatisch = () => heropbouwPlanning(verzoek, 'dienstoverzicht');
const nu = '2027-01-03T23:30:00.000Z'; // In België al 4 januari.
const begin = Date.parse(nu);
const dag = '2027-01-04';
const morgen = '2027-01-05';
const tienMinuten = 600_000;
const dienst: ShiftRecord = {
  id: 's1', driverId: 'a', line: '71', date: dag, startTime: '07:00', endTime: '11:00', loopnr: 'L1', busNumber: '',
};
const later = { ...dienst, startTime: '07:10' };
const tweede = { ...dienst, id: 's2', driverId: 'b', line: '72', date: morgen };
const bouw = (shifts: ShiftRecord[]) => {
  const uit = opslag.bouwPlanningUitMatrix({ rows: [], users: [], services: [], planningCodes: [] });
  uit.shifts = structuredClone(shifts);
  uit.codeStand.dagen = new Set(shifts.map(s => s.date));
  uit.summary.importedDays = uit.codeStand.dagen.size;
  uit.summary.generatedShifts = shifts.length;
  return uit;
};
const opbouw = vi.mocked(opslag.buildPlanningFromMatrix);
const versie = vi.mocked(opslag.getPlanningVersion);
const meld = vi.mocked(verstuurRoosterPushes);
let rooster: ShiftRecord[];
let wachtrij: unknown;

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: begin });
  rooster = [{ ...dienst }];
  wachtrij = null;
  versie.mockResolvedValue(10);
  vi.mocked(opslag.getPlanningData).mockImplementation(async () => structuredClone(rooster));
  opbouw.mockImplementation(async () => bouw([later]));
  vi.mocked(opslag.getSwapsData).mockResolvedValue([]);
  vi.mocked(opslag.getUsersData).mockResolvedValue(['a', 'b', 'c'].map(id => ({
    id, name: 'Proef ' + id, role: 'chauffeur', employeeId: id,
  })));
  vi.mocked(opslag.getAppSetting).mockImplementation(async sleutel =>
    sleutel === ROOSTER_MELDING_WACHTRIJ_KEY ? structuredClone(wachtrij) : null);
  vi.mocked(opslag.setAppSetting).mockImplementation(async (sleutel, waarde) => {
    expect(sleutel).toBe(ROOSTER_MELDING_WACHTRIJ_KEY);
    wachtrij = structuredClone(waarde);
  });
  vi.mocked(opslag.replacePlanningData).mockImplementation(async rijen => { rooster = structuredClone(rijen); });
  meld.mockImplementation(async ontvangers => ontvangers.size);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function nietsGeschreven() {
  expect(opslag.replacePlanningData).not.toHaveBeenCalled();
  expect(opslag.setAppSetting).not.toHaveBeenCalled();
  expect(meld).not.toHaveBeenCalled();
}

function redenInLog(melding: string) {
  expect(opslag.logActivity).toHaveBeenCalledExactlyOnceWith(
    verzoek, 'planning', 'Planning niet automatisch bijgewerkt', 'Na een wijziging in het dienstoverzicht: ' + melding,
  );
}

const overzicht = {
  id: 'oud', serviceNumber: '71',
  startTime: '07:00', endTime: '09:00', loopnr: 'L1',
  startTime2: '11:00', endTime2: '13:00', loopnr2: 'L2',
  startTime3: '16:00', endTime3: '18:00', loopnr3: 'L3',
};
it.each([
  ['startTime', '07:05'], ['endTime', '09:05'], ['loopnr', 'L4'],
  ['startTime2', '11:05'], ['endTime2', '13:05'], ['loopnr2', 'L4'],
  ['startTime3', '16:05'], ['endTime3', '18:05'], ['loopnr3', 'L4'],
])('een wijziging aan alleen %s telt mee voor de heropbouw', (veld, waarde) => {
  expect(dienstenVerschillenVoorPlanning([overzicht], [{ ...overzicht, [veld]: waarde }])).toBe(true);
});

it('een nieuw intern nummer bij dezelfde dienst verandert het dienstoverzicht niet', () => {
  expect(dienstenVerschillenVoorPlanning([overzicht], [{ ...overzicht, id: 'nieuw' }])).toBe(false);
});

const erbij = '1 dienst(en) erbij of bij iemand anders (05/01/2027 dienst 72)';
const weg = '1 dienst(en) weg bij de huidige chauffeur (05/01/2027 dienst 72)';
const vier = [1, 2, 3, 4].map(n => ({ ...tweede, id: 'd' + n, date: '2027-01-0' + (4 + n) }));
const drieZichtbaar = '(05/01/2027 dienst 72, 06/01/2027 dienst 72, 07/01/2027 dienst 72 +1)';

it.each([
  { naam: 'extra dienst', oud: [dienst], nieuw: [dienst, tweede], tekst: erbij },
  { naam: 'weggevallen dienst', oud: [dienst, tweede], nieuw: [dienst], tekst: weg },
  { naam: 'andere chauffeur', oud: [tweede], nieuw: [{ ...tweede, driverId: 'a' }], tekst: erbij + ', ' + weg },
  {
    naam: 'vier gewijzigde toewijzingen', oud: vier, nieuw: vier.map(s => ({ ...s, driverId: 'a' })),
    tekst: '4 dienst(en) erbij of bij iemand anders ' + drieZichtbaar + ', 4 dienst(en) weg bij de huidige chauffeur ' + drieZichtbaar,
  },
])('stopt automatisch bij $naam en noemt de betrokken dagen in het logboek', async ({ oud, nieuw, tekst }) => {
  rooster = oud;
  opbouw.mockResolvedValue(bouw(nieuw));
  const melding = 'de heropbouw zou niet alleen tijden bijwerken maar ook wijzigen wie welke dienst rijdt: '
    + tekst + '. Controleer dit en bouw de planning zelf opnieuw op in Beheer planning.';
  expect(await automatisch()).toMatchObject({ status: 'geblokkeerd', reden: 'toewijzing', melding });
  redenInLog(melding);
  nietsGeschreven();
});

it.each([
  { naam: 'code', unknownCodes: ['X1'], unmatchedDrivers: [] },
  { naam: 'chauffeur', unknownCodes: [], unmatchedDrivers: ['Voorbeeld'] },
])('weigert één onbekende $naam', async ({ unknownCodes, unmatchedDrivers }) => {
  const uit = bouw([later]);
  uit.summary.unknownCodes = unknownCodes;
  uit.summary.unmatchedDrivers = unmatchedDrivers;
  opbouw.mockResolvedValue(uit);
  expect(await automatisch()).toMatchObject({ status: 'geblokkeerd', reden: 'onbekende-codes', unknownCodes, unmatchedDrivers });
  nietsGeschreven();
});

it.each([1, 2])('licht bij %i conflict(en) alleen het eerste toe en telt het geheel', async aantal => {
  const basis = [dienst, tweede].slice(0, aantal);
  opbouw.mockResolvedValue(bouw([...basis, ...basis.map(s => ({ ...s, id: s.id + 'x', line: '79' }))]));
  const meer = aantal === 1 ? '' : ' In totaal zijn er 2 conflicten.';
  expect(await automatisch()).toMatchObject({
    status: 'geblokkeerd', reden: 'dubbele-diensten',
    melding: 'De roosters blijven ongewijzigd. Proef a zou op 04/01/2027 meerdere diensten (71, 79) krijgen.'
      + meer + ' Controleer de matrix en de ruilen.',
  });
  redenInLog('dubbele diensten na de ruilen (' + aantal + '). De roosters blijven ongewijzigd.');
  nietsGeschreven();
});

it('toont in het voorbeeld de uiterste dagen van de nieuwe diensten, ongeacht hun volgorde', async () => {
  opbouw.mockResolvedValue(bouw([tweede, dienst]));
  expect(await heropbouwPlanning(verzoek, 'handmatig', { droog: true })).toMatchObject({
    status: 'droog', plan: { periode: { van: dag, tot: morgen } },
  });
  nietsGeschreven();
});

it('rekent na een gelijktijdige wijziging opnieuw en bewaart alleen de tweede uitkomst', async () => {
  versie.mockResolvedValueOnce(9);
  opbouw.mockResolvedValueOnce(bouw([{ ...dienst, startTime: '06:15' }]));
  expect(await automatisch()).toMatchObject({ status: 'bijgewerkt', gemeld: 0, meldingUitgesteld: true });
  expect(opbouw).toHaveBeenCalledTimes(2);
  expect(opslag.replacePlanningData).toHaveBeenCalledExactlyOnceWith([later]);
  expect(meld).not.toHaveBeenCalled();
});

it('stopt als er ook bij de tweede berekening iemand anders heeft geschreven', async () => {
  versie.mockResolvedValueOnce(8).mockResolvedValueOnce(9).mockResolvedValueOnce(9).mockResolvedValueOnce(10);
  const melding = 'de planning werd op hetzelfde moment door iemand anders gewijzigd (import of dienstruil). Bouw de planning zo meteen zelf opnieuw op in Beheer planning.';
  expect(await automatisch()).toEqual({ status: 'bezet', melding });
  expect(opbouw).toHaveBeenCalledTimes(2);
  redenInLog(melding);
  nietsGeschreven();
});

it('een ander intern nummer verandert het rooster van de chauffeur niet', async () => {
  opbouw.mockResolvedValue(bouw([{ ...dienst, id: 'vernieuwd' }]));
  expect(await automatisch()).toMatchObject({ status: 'bijgewerkt', gewijzigdeChauffeurs: 0, gemeld: 0, meldingUitgesteld: false });
  expect(opslag.setAppSetting).not.toHaveBeenCalled();
  expect(meld).not.toHaveBeenCalled();
});

it('meldt de gewijzigde dag meteen als de wachtrij niet bewaard kan worden', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(opslag.setAppSetting).mockRejectedValue(new Error('Opslag mislukt'));
  expect(await automatisch()).toMatchObject({ status: 'bijgewerkt', gemeld: 1, meldingUitgesteld: false });
  expect(meld).toHaveBeenCalledExactlyOnceWith(new Map([['a', [dag]]]), { rijen: [later] });
});

it('meldt bij de handmatige heropbouw meteen', async () => {
  expect(await heropbouwPlanning(verzoek, 'handmatig')).toMatchObject({
    status: 'bijgewerkt', gemeld: 1, meldingUitgesteld: false,
  });
  expect(meld).toHaveBeenCalledExactlyOnceWith(new Map([['a', [dag]]]), { rijen: [later] });
});

it('de knop meldt alleen wie na de heropbouw nog van het eerste rooster afwijkt', async () => {
  wachtrij = { laatsteWijziging: nu, basis: Object.fromEntries(roosterDagAfdrukken([dienst])) };
  rooster = [later, tweede];
  const nieuw = [dienst, { ...tweede, endTime: '12:00' }];
  opbouw.mockResolvedValue(bouw(nieuw));
  expect(await heropbouwPlanning(verzoek, 'handmatig')).toMatchObject({
    status: 'bijgewerkt', gewijzigdeChauffeurs: 2, gemeld: 1, meldingUitgesteld: false,
  });
  expect(meld).toHaveBeenCalledExactlyOnceWith(new Map([['b', [morgen]]]), { rijen: nieuw });
  expect(await verstuurRoosterMeldingen(begin + tienMinuten)).toEqual({ status: 'leeg', ontvangers: 0 });
});

it.each([
  { laatsteWijziging: nu, basis: {} },
  { laatsteWijziging: nu, basis: 'ongeldig' },
  { laatsteWijziging: nu, basis: ['ongeldig'] },
  { basis: { a: {} } },
])('een onvolledige wachtrij geeft geen melding (%#)', async waarde => {
  wachtrij = waarde;
  expect(await verstuurRoosterMeldingen(begin + tienMinuten)).toEqual({ status: 'leeg', ontvangers: 0 });
  nietsGeschreven();
});

it('wacht tien minuten na de laatste wijziging en meldt alleen wie afwijkt van de eerste stand', async () => {
  rooster = [dienst, tweede];
  const anderUur = { ...tweede, startTime: '07:25' };
  opbouw.mockResolvedValueOnce(bouw([later, tweede])).mockResolvedValueOnce(bouw([dienst, anderUur]));
  await automatisch();
  vi.setSystemTime(begin + 30_000);
  await automatisch();
  const klaar = begin + 30_000 + tienMinuten;
  expect(await verstuurRoosterMeldingen(klaar - 1)).toEqual({ status: 'wacht', ontvangers: 0 });
  expect(meld).not.toHaveBeenCalled();
  expect(await verstuurRoosterMeldingen(klaar)).toEqual({ status: 'verstuurd', ontvangers: 1 });
  expect(meld).toHaveBeenCalledExactlyOnceWith(new Map([['b', [morgen]]]), { rijen: [dienst, anderUur] });
  expect(await verstuurRoosterMeldingen(klaar + 1)).toEqual({ status: 'leeg', ontvangers: 0 });
});

it('vergelijkt een oudere wachtrij nog met het volledige rooster per chauffeur', async () => {
  wachtrij = { laatsteWijziging: nu, basis: Object.fromEntries(roosterAfdrukken([dienst, tweede])) };
  rooster = [dienst, { ...tweede, endTime: '13:00' }];
  await verstuurRoosterMeldingen(begin + tienMinuten);
  expect(meld).toHaveBeenCalledExactlyOnceWith(new Map([['b', []]]), { rijen: rooster });
});

it('behoudt bij een wijziging tijdens het melden zowel de oude als de nieuwe ontvanger', async () => {
  // De dienst van a op de andere dag blijft gelijk en hoort in geen van beide meldingen.
  const vast = { ...dienst, id: 's3', date: morgen };
  const basis = Object.fromEntries(roosterDagAfdrukken([dienst, vast, tweede]));
  wachtrij = { laatsteWijziging: nu, basis: { a: basis.a } };
  rooster = [later, vast, tweede];
  const tijd = begin + tienMinuten + 1;
  meld.mockImplementationOnce(async ontvangers => {
    // Tijdens de verzending keert a terug naar de allereerste stand. Die verschilt
    // nu wel van het net gemelde rooster. Ook b is intussen gewijzigd.
    rooster = [dienst, vast, { ...tweede, endTime: '11:45' }];
    wachtrij = { laatsteWijziging: new Date(tijd).toISOString(), basis };
    return ontvangers.size;
  });
  expect(await verstuurRoosterMeldingen(tijd - 1)).toEqual({ status: 'verstuurd', ontvangers: 1 });
  expect(meld.mock.calls[0][0]).toEqual(new Map([['a', [dag]]]));
  expect(await verstuurRoosterMeldingen(tijd + tienMinuten - 1)).toEqual({ status: 'wacht', ontvangers: 0 });
  expect(await verstuurRoosterMeldingen(tijd + tienMinuten)).toEqual({ status: 'verstuurd', ontvangers: 2 });
  expect(meld.mock.calls[1][0]).toEqual(new Map([['a', [dag]], ['b', [morgen]]]));
});

const ruil = (shiftLine: string, shiftDate: string, decidedAt: string): SwapRecord => ({
  id: shiftLine, shiftId: 's' + shiftLine, shiftDate, shiftLine, status: 'approved', swapType: 'overname',
  requesterId: 'a', targetDriverId: 'b', createdAt: '2026-12-01T10:00:00Z', decidedAt,
});

it('telt alleen ruilen die januari raken, ook als alleen de terugdienst in januari valt', async () => {
  const uit = bouw([dienst, tweede]);
  const bereik = { van: '2027-01-01', tot: '2027-01-31' };
  const resultaat = await reapplyApprovedSwaps(uit, bereik, undefined, [
    ruil('71', dag, nu),
    ruil('83', '2027-02-02', nu),
    { ...ruil('84', '2026-12-31', '2026-12-29T10:00:00Z'), swapType: 'ruil', returnDate: morgen, returnCode: '72' },
  ]);
  expect(resultaat).toMatchObject({ applied: 2, skipped: 0, nietToepasbaar: [] });
  expect(uit.shifts.map(s => [s.line, s.driverId])).toEqual([['71', 'b'], ['72', 'a']]);
});

it('toont vanaf vandaag in België per dag de laatst besliste afwijking eerst', async () => {
  const ruilen = [
    ruil('70', '2027-01-03', nu), ruil('71', dag, '2026-12-02T10:00:00Z'),
    ruil('72', dag, nu), ruil('73', morgen, nu),
  ];
  const uit = bouw([
    ...ruilen.map(r => ({ ...dienst, id: r.shiftId, date: r.shiftDate!, line: r.shiftLine!, driverId: 'c' })),
    { ...dienst, id: 's74', date: '2027-01-06', line: '74' },
    { ...dienst, id: 's75', date: '2027-01-07', line: '75', driverId: 'c' },
  ]);
  // De aangeboden dienst 74 kan naar b. De terugdienst 75 staat bij c in plaats van bij b.
  ruilen.push({ ...ruil('74', '2027-01-06', nu), swapType: 'ruil', returnDate: '2027-01-07', returnCode: '75' });
  const resultaat = await reapplyApprovedSwaps(uit, undefined, undefined, ruilen);
  expect(resultaat.nietToepasbaar.map(r => [r.been, r.dag, r.dienst, r.dienstBij])).toEqual([
    ['aangeboden', dag, '72', ['Proef c']], ['aangeboden', dag, '71', ['Proef c']],
    ['aangeboden', morgen, '73', ['Proef c']], ['terug', '2027-01-07', '75', ['Proef c']],
  ]);
});

it('noemt een voorbije dag alleen als de aanroeper dat vraagt, en dan achteraan', async () => {
  const ruilen = [ruil('70', '2027-01-03', nu), ruil('71', dag, nu)];
  const tel = async (ookVoorbij?: boolean) => {
    const uit = bouw(ruilen.map(r => ({ ...dienst, id: r.shiftId, date: r.shiftDate!, line: r.shiftLine!, driverId: 'c' })));
    const { nietToepasbaar, ...rest } = await reapplyApprovedSwaps(uit, undefined, undefined, ruilen, ookVoorbij);
    return { ...rest, diensten: nietToepasbaar.map(r => r.dienst) };
  };
  const telling = { applied: 0, skipped: 2, alVerwerkt: 0, opBord: 0 };
  expect(await tel()).toEqual({ ...telling, diensten: ['71'] });
  expect(await tel(true)).toEqual({ ...telling, diensten: ['71', '70'] });
});

it('laat de optionele telling voor codediensten weg wanneer ze niet is meegegeven', () => {
  expect(replayTekst({ applied: 1, skipped: 0, alVerwerkt: 0 })).toBe('1 goedgekeurde ruil(en) opnieuw doorgevoerd');
});

it('telt één al verwerkte ruil en één codedienst en schrijft precies twintig afwijkingen voluit', () => {
  const nietToepasbaar = Array.from({ length: 20 }, (_, i) => ({
    id: String(i), van: 'Proef a', naar: 'Proef b', dag, been: 'aangeboden' as const,
    dienst: String(100 + i), dienstBij: ['Proef c'], handmatig: false,
  }));
  const tekst = replayTekst({ applied: 2, skipped: 20, alVerwerkt: 1, opBord: 1, nietToepasbaar });
  expect(tekst).toBe('2 goedgekeurde ruil(en) opnieuw doorgevoerd, 1 al in de Excel verwerkt, 1 van een code-dienst op het bord (20 niet toepasbaar). Let op, ruilen die de planning nu tegenspreekt: '
    + nietToepasbaar.map(r => 'Proef a naar Proef b, dienst ' + r.dienst + ' op 04/01/2027: komt bij Proef c te staan, niet bij Proef b').join('; '));
});
