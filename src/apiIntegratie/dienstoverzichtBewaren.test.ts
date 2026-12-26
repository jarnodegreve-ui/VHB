// @vitest-environment node
import { api, baseUrl, invalidateUsersCache, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { revisionOf } from '../../api/_lib/collectie';
import { toPublicService } from '../../api/_lib/helpers';
import { DienstregelingOnbekend, MigratieOntbreektError } from '../../api/_lib/storage';

// Het bewaren van het dienstoverzicht. Het scherm stuurt de hele lijst van één
// dienstregeling. De server weigert ze of bewaart ze, leest wat er dan staat, schrijft
// het logboek, en bouwt de planning opnieuw op als er iets wijzigde wat ook in de planning
// staat: een uur, een deel, een loopnummer of een dienstnummer.
//
// Hier ligt vast: elke weigering met haar tekst, welke weigering eerst komt, wat er
// daarna in welke volgorde gebeurt, en wat er staat als een stap mislukt. Wat de opbouw
// zelf beslist, staat in planning.test.ts. Het lezen staat in dienstoverzichtLezen.test.ts.
const REVISIE = 'x-collection-revision';
const TEKEN = 'x-bulk-replace';
const VOOR = 'x-dienstregeling';
const ONBEKEND = 'Deze versie van de dienstregeling bestaat niet (meer).';
const GEEN_LIJST = { error: 'Ongeldig formaat: lijst verwacht.' };
const GEEN_IMPORT = { error: 'Bulk-import van het dienstoverzicht is alleen voor admins.' };
const GEEN_WIS = { error: 'Diensten verwijderen is alleen beschikbaar voor admins.' };
const MISLUKT = { error: 'Opslaan is mislukt.' };
const ZONDER_NUMMER = {
  error: 'Revisie ontbreekt',
  details: 'Het dienstoverzicht kan niet opgeslagen worden zonder de revisie van de geladen lijst (X-Collection-Revision). Ververs de lijst en probeer opnieuw.',
  conflict: 'revision-missing',
};
const OUD_NUMMER = {
  error: 'Gewijzigd door iemand anders',
  details: 'Het dienstoverzicht is intussen door iemand anders aangepast. De lijst wordt ververst, bekijk de wijziging en probeer je aanpassing opnieuw.',
  conflict: 'revision',
};
const ANDERE_REGELING = {
  error: 'De dienstregeling is intussen gewijzigd',
  details: 'Intussen geldt een andere dienstregeling dan die op je scherm. Er is niets bewaard. Vernieuw de pagina en probeer het opnieuw.',
  conflict: 'dienstregeling',
};
const ONBEKEND_WELKE = {
  error: 'Onbekend voor welke dienstregeling',
  details: 'Je scherm zegt niet voor welke dienstregeling deze lijst is. Er is niets bewaard. Vernieuw de pagina en probeer het opnieuw.',
  conflict: 'dienstregeling',
};
const REM = (weg: number, van: number) => ({
  error: 'Bulk-verwijdering geblokkeerd',
  details: `Deze opslag zou ${weg} van de ${van} diensten verwijderen. Vermoedelijk was je scherm niet volledig geladen, vernieuw de pagina en probeer opnieuw, of verwijder in kleinere stappen.`,
});

/* ---------- De diensten, het rooster en een ruil ---------- */

const dienst = (id: string, serviceNumber: string, velden: Record<string, unknown>, dienstregelingId = 'dr-sep') => ({ id, serviceNumber, startTime: '08:00', endTime: '16:00', ...velden, dienstregelingId });
const D12 = dienst('d-12', '12', { loopnr: '4612' });
const D14 = dienst('d-14', '14', { startTime: '05:30', endTime: '09:00', startTime2: '14:00', endTime2: '18:15', loopnr: '4614', loopnr2: '4615' });
const D15 = dienst('d-15', '15', { startTime: '04:10', endTime: '07:00', startTime2: '11:00', endTime2: '13:00', startTime3: '20:00', endTime3: '25:40' });
const D16 = dienst('d-16', '16', { startTime: '09:00', endTime: '17:00', varianten: [{ dagtypes: ['23'], startTime: '09:00', endTime: '12:30' }] });
const D17 = dienst('d-17', '17', { startTime: '10:00', endTime: '18:00' }); // Deze rijdt niemand.
const D18 = dienst('d-18', '18', { startTime: '11:00', endTime: '19:00' });
const J12 = dienst('j-12', '12', { startTime: '08:10', endTime: '16:10' }, 'dr-jul');
const J14 = dienst('j-14', '14', { startTime: '05:40', endTime: '09:10' }, 'dr-jul');
const NU = [D12, D14, D15, D16, D17, D18];
const STRAKS = [J12, J14];

/** Eén deel van een dienst in de planning. In het nummer staat wie er in de Excel staat, `rijdt` is wie ze nu rijdt. */
const rij = (dag: string, nummer: string, deel: number, inExcel: string, startTime: string, endTime: string, loopnr = '', rijdt = inExcel) =>
  ({ id: `${dag}-${inExcel}-${nummer}-${deel}`, date: dag, startTime, endTime, line: nummer, busNumber: '', loopnr, driverId: rijdt });
/** Wat er uit het rooster hieronder volgt: een gewone dag, een dagtype met andere uren, gesplitste diensten, een doorgevoerde ruil en een afwezigheid. */
const PLANNING = [
  rij('2026-06-16', '14', 1, '4', '05:30', '09:00', '4614'), rij('2026-06-16', '12', 1, '3', '08:00', '16:00', '4612'), rij('2026-06-16', '14', 2, '4', '14:00', '18:15', '4615'),
  rij('2026-06-17', '15', 1, '4', '04:10', '07:00'), rij('2026-06-17', '16', 1, '3', '09:00', '12:30'), rij('2026-06-17', '15', 2, '4', '11:00', '13:00'), rij('2026-06-17', '15', 3, '4', '20:00', '25:40'),
  rij('2026-06-18', '16', 1, '3', '09:00', '17:00', '', '4'),
  rij('2026-06-19', '12', 1, '4', '08:00', '16:00', '4612'),
  rij('2026-07-07', '12', 1, '3', '08:10', '16:10'),
];

const metTijden = (lijst: any[], id: string, velden: Record<string, unknown>) => lijst.map((d) => (d.id === id ? { ...d, ...velden } : d));
/** De lijst van vandaag met een ander uur voor dienst 12: bewaart de server ze, dan wijzigt ook de planning. */
const ANDERS = metTijden(NU, 'd-12', { startTime: '08:30' });
const zonder = (lijst: any[], ...ids: string[]) => lijst.filter((d) => !ids.includes(d.id));

const vanVersie = (versie: string) => mem.services.filter((d: any) => d.dienstregelingId === versie);
const nummerVan = (versie = 'dr-sep') => revisionOf(vanVersie(versie));
/** Alles wat een bewaring kan wijzigen, als tekst. */
const stand = () => JSON.stringify([mem.services, mem.dienstregelingen, mem.planning, mem.planningMatrix, mem.swaps, mem.leave, mem.appSettings, mem.activity, mem.pushesSent, mem.emailsSent, mem.meldingen]);

type Verzoek = { lijst?: unknown; zoek?: string; token?: string | null; nummer?: string | null; teken?: string; voor?: string | null };
/**
 * Een bewaring, met het antwoord zoals het over de lijn gaat, en verstuurd zoals het scherm dat doet: met het versienummer van de
 * lijst van nu (`nummer`), en zonder gevraagde dienstregeling ook met de dienstregeling waar de lijst voor is (`voor`). `null` laat er een weg.
 */
const bewaar = async ({ lijst, zoek = '', token = 'tok-planner', nummer, teken, voor }: Verzoek) => {
  const versie = /versie=[%20]*(dr-\w+)/.exec(zoek)?.[1];
  const regeling = voor === undefined && !versie ? 'dr-sep' : voor;
  const res = await fetch(`${baseUrl}/api/services${zoek}`, {
    method: 'POST',
    headers: {
      ...(lijst === undefined ? {} : { 'Content-Type': 'application/json' }), 'X-Device-Token': 'dev-ok',
      ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(nummer === null ? {} : { [REVISIE]: nummer ?? nummerVan(versie) }), ...(teken === undefined ? {} : { [TEKEN]: teken }),
      ...(regeling ? { [VOOR]: regeling } : {}),
    },
    body: lijst === undefined ? undefined : JSON.stringify(lijst),
  });
  expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
  return { status: res.status, tekst: await res.text(), nummer: res.headers.get(REVISIE) };
};
const gelukt = async (verzoek: Verzoek) => {
  const res = await bewaar(verzoek);
  expect(res.status, res.tekst).toBe(200);
  return { ...res, json: JSON.parse(res.tekst) };
};

let herstel: Array<() => void> = [];
const LEZEN = 'getServicesData';
const BEWAREN = 'saveServicesData';
const LOG = 'logActivity';
/** Deze twee rekenen alleen, ze lezen of schrijven niets. */
const REKENEN = ['diffServiceChanges', 'summarizeServiceChanges'];
/** Noteert elke aanroep van de opslag, in volgorde. `ingreep` laat de zoveelste aanroep van één functie mislukken, of doet er iets rond. */
const volgOpslag = async (ingreep?: { bij: string; keer?: number; faalt?: { met: unknown }; na?: () => void; rond?: (gewoon: (...args: any[]) => any) => (...args: any[]) => any }) => {
  const laag = (await import('../../api/_lib/storage.js')) as any;
  const verloop: any[][] = [];
  let geteld = 0;
  for (const functie of Object.keys(laag)) {
    if (typeof laag[functie] !== 'function' || /^[A-Z]/.test(functie) || REKENEN.includes(functie)) continue;
    const gewoon = laag[functie];
    const doe = ingreep?.bij === functie && ingreep.rond ? ingreep.rond(gewoon) : gewoon;
    const vervang = (value: unknown) => { Object.defineProperty(laag, functie, { value, configurable: true, enumerable: true, writable: true }); };
    vervang((...args: any[]) => {
      verloop.push([functie, ...(functie === LOG ? args.slice(1) : args)]); // Zonder het verzoek zelf.
      if (ingreep?.bij !== functie || ++geteld !== (ingreep.keer ?? 1)) return doe(...args);
      if (ingreep.faalt) return Promise.reject(ingreep.faalt.met);
      const uit = doe(...args);
      return ingreep.na ? Promise.resolve(uit).then((waarde) => { ingreep.na!(); return waarde; }) : uit;
    });
    herstel.push(() => vervang(gewoon));
  }
  return verloop;
};
/** Wat er in het logboek van de server komt. Duurt een vraag lang, dan geeft elk adres een regel [traag], dat is niet van hier. */
const volgLogboek = () => {
  const regels: unknown[][] = [];
  for (const soort of ['debug', 'log', 'info', 'warn', 'error'] as const) {
    const spion = vi.spyOn(console, soort).mockImplementation((...args: unknown[]) => { if (!String(args[0]).startsWith('[traag]')) regels.push([soort, ...args]); });
    herstel.push(() => spion.mockRestore());
  }
  return regels;
};
/** Laat de opslag een lijst opkuisen zoals de echte dat doet, met dezelfde functie. */
const KUIST_OP = { bij: BEWAREN, rond: (gewoon: any) => (lijst: any[], keuze: unknown) => gewoon(lijst.map(toPublicService), keuze) };
/** De regels in het logboek van *Activiteit*, als [wat, tekst, over welke dienst]. */
const regels = () => mem.activity.map((r: any) => [r.action, r.message, r.entityId]);
/** Alleen die over de diensten, zonder die over de planning. */
const dienstRegels = () => regels().filter(([wat]: any) => /^Dienst/.test(wat));

beforeEach(async () => {
  mem.users = [
    ...mem.users.map((u: any) => (u.id === '4' ? { ...u, ookTechnieker: true } : u)),
    { id: '5', name: 'Toon Technieker', email: 'tech@vhb.be', role: 'technieker', isActive: true },
  ];
  mem.devices.push({ userId: '5', deviceToken: 'dev-ok', name: 'Windows-pc · browser', status: 'approved', createdAt: '', lastSeenAt: '', approvedAt: '', approvedBy: 'auto' });
  invalidateUsersCache();
  mem.dienstregelingen = [
    ...mem.dienstregelingen, // dr-sep, vanaf 01/01/2026, zonder naam: die geldt op de testklok, 15/06/2026.
    { id: 'dr-jul', naam: null, geldigVanaf: '2026-07-05', opmerking: null, createdAt: '2026-06-01T00:00:00Z', createdBy: null },
    { id: 'dr-okt', naam: 'Herfst', geldigVanaf: '2026-10-01', opmerking: null, createdAt: '2026-06-02T00:00:00Z', createdBy: null },
  ];
  mem.services = structuredClone([D12, D14, J12, D15, D16, J14, D17, D18]); // Een kopie: past de server een dienst zelf aan, dan schuift de verwachting niet mee.
  mem.planningCodes = [
    { code: 'bv', category: 'absence', description: 'Betaald verlof', countsAsShift: false, isPaidAbsence: true, isDayOff: false },
    { code: 'vrij', category: 'absence', description: 'Geen dienst', countsAsShift: false, isPaidAbsence: false, isDayOff: true },
  ];
  const dag = (source_date: string, day_type: string, a: string, b: string) => ({ id: `m-${source_date}`, source_date, day_type, assignments: { 'Chauffeur A': a, 'Chauffeur B': b }, raw_row: '' });
  mem.planningMatrix = [dag('2026-06-16', '22', '12', '14'), dag('2026-06-17', '23', '16', '15'), dag('2026-06-18', '24', '16', 'vrij'), dag('2026-06-19', '25', 'bv', '12'), dag('2026-07-07', '42', '12', 'vrij')];
  mem.leave = [{ id: 'l-1', userId: '3', startDate: '2026-06-19', endDate: '2026-06-19', type: 'betaald_verlof', status: 'approved', comment: '', createdAt: '2026-06-01T08:00:00Z', decidedAt: '2026-06-02T08:00:00Z' }];
  mem.swaps = [{ id: 'r-1', shiftId: '2026-06-18-3-16-1', requesterId: '3', targetDriverId: '4', status: 'approved', reason: '', createdAt: '2026-06-10T08:00:00Z', decidedAt: '2026-06-11T08:00:00Z', swapType: 'overname', shiftDate: '2026-06-18', shiftLine: '16' }];
  mem.planning = structuredClone(PLANNING);
});
afterEach(() => { for (const terug of herstel.reverse()) terug(); herstel = []; }); // De laatste omweg gaat er eerst af.

/* ---------- Wat geweigerd wordt ---------- */

describe('dienstoverzicht bewaren: wie het mag', () => {
  it.each([
    ['een chauffeur', 'tok-a', 403, 'Onvoldoende rechten.'], ['een chauffeur die ook technieker is', 'tok-b', 403, 'Onvoldoende rechten.'], ['een technieker', 'tok-tech', 403, 'Onvoldoende rechten.'],
    ['wie niet aangemeld is', null, 401, 'Niet aangemeld.'], ['een sessie die niet meer telt', 'tok-nep', 401, 'Ongeldige sessie.'],
  ])('%s niet, ook niet met het teken van een import, en de diensten worden niet gelezen', async (_wie, token, status, error) => {
    const verloop = await volgOpslag();
    const voor = stand();
    for (const verzoek of [{ lijst: ANDERS }, { lijst: ANDERS, teken: '1' }, { lijst: {} }]) {
      const res = await bewaar({ token, ...verzoek });
      expect([res.status, res.tekst, res.nummer]).toEqual([status, JSON.stringify({ error }), null]);
    }
    expect(verloop.filter(([functie]) => functie === LEZEN || functie === BEWAREN || functie === LOG)).toEqual([]);
    expect(stand()).toBe(voor);
  });
});

/** Elke reden om te weigeren, in de volgorde waarin de server ze nakijkt. */
const REDENEN: Array<[string, Verzoek, number, unknown]> = [
  ['geen lijst', { lijst: { 0: D12 } }, 400, GEEN_LIJST],
  ['een dienstregeling die niet bestaat', { zoek: '?versie=dr-weg' }, 404, { error: ONBEKEND }],
  ['een planner met het teken van een import', { teken: '1' }, 403, GEEN_IMPORT],
  ['een lijst voor een andere dienstregeling dan die van vandaag', { voor: 'dr-jul' }, 409, ANDERE_REGELING],
  ['een oud versienummer', { nummer: 'van-daarnet' }, 409, OUD_NUMMER],
  ['een planner die bijna alles weglaat', { lijst: [D12, D14] }, 403, GEEN_WIS],
];

describe('dienstoverzicht bewaren: elke weigering', () => {
  it.each<[string, Verzoek, number, unknown]>([
    ...REDENEN,
    ['een losse dienst', { lijst: D12 }, 400, GEEN_LIJST],
    ['de lijst in een veld', { lijst: { diensten: ANDERS } }, 400, GEEN_LIJST],
    ['niets', { lijst: undefined }, 400, GEEN_LIJST],
    ['geen versienummer', { nummer: null }, 428, ZONDER_NUMMER],
    ['een leeg versienummer', { nummer: '' }, 428, ZONDER_NUMMER],
    ['het versienummer van een andere dienstregeling', { zoek: '?versie=dr-jul', lijst: metTijden(STRAKS, 'j-12', { startTime: '08:30' }), nummer: revisionOf(NU) }, 409, OUD_NUMMER],
    ['een beheerder zonder versienummer', { token: 'tok-admin', nummer: null }, 428, ZONDER_NUMMER],
    ['een beheerder met een oud versienummer', { token: 'tok-admin', nummer: 'van-daarnet' }, 409, OUD_NUMMER],
    ['een planner die één dienst weglaat', { lijst: zonder(ANDERS, 'd-17') }, 403, GEEN_WIS],
    ['een planner die een dienst een ander id geeft', { lijst: metTijden(ANDERS, 'd-17', { id: 'd-99' }) }, 403, GEEN_WIS],
    ['een planner die een dienst weglaat uit een andere dienstregeling', { zoek: '?versie=dr-jul', lijst: [J12] }, 403, GEEN_WIS],
    ['een planner met het teken van een import voor een andere dienstregeling', { zoek: '?versie=dr-jul', lijst: STRAKS, teken: '1' }, 403, GEEN_IMPORT],
    ['een beheerder die meer dan de helft weglaat', { token: 'tok-admin', lijst: [D12, D14] }, 409, REM(4, 6)],
    ['een beheerder die alles weglaat', { token: 'tok-admin', lijst: [] }, 409, REM(6, 6)],
    ['een beheerder die elke dienst een ander id geeft', { token: 'tok-admin', lijst: NU.map((d) => ({ ...d, id: `x-${d.id}` })) }, 409, REM(6, 6)],
  ])('%s: de tekst staat vast, en er wijzigt niets', async (_wat, verzoek, status, antwoord) => {
    const verloop = await volgOpslag();
    const logboek = volgLogboek();
    const voor = stand();
    const res = await bewaar({ lijst: ANDERS, ...verzoek });
    expect([res.status, res.tekst, res.nummer]).toEqual([status, JSON.stringify(antwoord), null]);
    expect(stand()).toBe(voor);
    expect(verloop.filter(([functie]) => functie === LEZEN)).toHaveLength(status === 400 ? 0 : 1);
    expect(verloop.filter(([functie]) => functie === BEWAREN || functie === LOG)).toEqual([]);
    expect(logboek).toEqual([]);
  });

  it('zonder die redenen is dezelfde lijst goed', async () => {
    const voor = stand();
    await gelukt({ lijst: ANDERS });
    expect(stand()).not.toBe(voor);
  });

  // Geen lijst en een lijst die te kort is, dat kan niet samen: dat paar valt weg.
  const PAREN = REDENEN.flatMap((eerste, i) => REDENEN.slice(i + 1).filter((tweede) => !(eerste[1].lijst && tweede[1].lijst)).map((tweede) => [eerste, tweede] as const));
  it.each(PAREN.map(([eerste, tweede]) => [eerste[0], tweede[0], eerste, tweede] as const))('zijn er twee redenen, dan telt de eerste: %s, en ook %s', async (_a, _b, eerste, tweede) => {
    const voor = stand();
    const res = await bewaar({ lijst: ANDERS, ...tweede[1], ...eerste[1] });
    expect([res.status, res.tekst]).toEqual([eerste[2], JSON.stringify(eerste[3])]);
    expect(stand()).toBe(voor);
  });

  it('ook bij een beheerder telt een ontbrekend of oud versienummer vóór het verwijderen', async () => {
    for (const [nummer, status, antwoord] of [[null, 428, ZONDER_NUMMER], ['van-daarnet', 409, OUD_NUMMER]] as const) {
      const res = await bewaar({ token: 'tok-admin', lijst: [D12], nummer });
      expect([res.status, res.tekst]).toEqual([status, JSON.stringify(antwoord)]);
    }
  });

  it('de rem telt de diensten van de gevraagde dienstregeling, en geldt pas vanaf vijf', async () => {
    const res = await gelukt({ zoek: '?versie=dr-jul', token: 'tok-admin', lijst: [] });
    expect([res.json.count, vanVersie('dr-jul')]).toEqual([0, []]);
    expect(vanVersie('dr-sep')).toEqual(NU);
    const vijf = ['1', '2', '3', '4', '5'].map((n) => dienst(`o-${n}`, n, {}, 'dr-okt'));
    mem.services = [...mem.services, ...vijf];
    const tegen = await bewaar({ zoek: '?versie=dr-okt', token: 'tok-admin', lijst: vijf.slice(3) });
    expect([tegen.status, tegen.tekst]).toEqual([409, JSON.stringify(REM(3, 5))]);
    await gelukt({ zoek: '?versie=dr-okt', token: 'tok-admin', lijst: vijf.slice(2) });
    expect(vanVersie('dr-okt').map((d: any) => d.id)).toEqual(['o-3', 'o-4', 'o-5']);
  });
});

/* ---------- Een volledige import ---------- */

describe('dienstoverzicht bewaren: het teken van een volledige import', () => {
  const EXCEL = [{ ...D12, id: 'e-1', startTime: '08:30' }, { ...D14, id: 'e-2' }];

  it('een beheerder vervangt er alles mee: geen rem', async () => {
    const res = await gelukt({ token: 'tok-admin', teken: '1', lijst: EXCEL });
    expect([res.json.count, res.nummer]).toEqual([2, nummerVan()]);
    expect(vanVersie('dr-sep')).toEqual(EXCEL);
    expect(vanVersie('dr-jul')).toEqual(STRAKS);
    expect(mem.activity[0].message).toBe('2 diensten opgeslagen. toegevoegd: 12, 14 · verwijderd: 12, 14, 15, 16 +2 · gewijzigd: geen details.');
    await gelukt({ token: 'tok-admin', teken: '1', lijst: [] }); // Het scherm houdt een bestand zonder diensten zelf tegen, de server niet.
    expect(vanVersie('dr-sep')).toEqual([]);
  });

  it('in een andere dienstregeling vervangt een beheerder die en alleen die, ook zonder rem, en de planning volgt', async () => {
    mem.services = [...mem.services, ...['41', '42', '43', '44'].map((n) => dienst(`j-${n}`, n, {}, 'dr-jul'))]; // Met zes diensten zou een gewone bewaring op de rem botsen.
    const lijst = [{ ...J12, id: 'e-12', startTime: '08:30' }, dienst('e-30', '30', {}, 'dr-jul')];
    const { json, nummer } = await gelukt({ zoek: '?versie=dr-jul', token: 'tok-admin', teken: '1', lijst });
    expect([vanVersie('dr-jul'), vanVersie('dr-sep'), nummer]).toEqual([lijst, NU, nummerVan('dr-jul')]);
    expect(dienstRegels().map(([wat, , id]: any) => [wat, id])).toEqual([
      ['Diensten opgeslagen', undefined], ...['e-12', 'e-30'].map((id) => ['Dienst toegevoegd', id]), ...['j-12', 'j-14', 'j-41', 'j-42', 'j-43', 'j-44'].map((id) => ['Dienst verwijderd', id]),
    ]);
    expect([json.planning.status, mem.planning]).toEqual(['bijgewerkt', [...PLANNING.slice(0, -1), { ...PLANNING.at(-1), startTime: '08:30' }]]);
  });

  // Een import neemt de afwijkende uren per dagtype over van de lijst op het scherm: die moet dus nog de lijst van nu zijn.
  it.each<[string, Verzoek, unknown]>([
    ['wijzigde een collega intussen een afwijkend uur', { nummer: 'van-daarnet' }, OUD_NUMMER],
    ['wijzigde een collega intussen een andere dienstregeling, en is de import daarvoor', { nummer: 'van-daarnet', zoek: '?versie=dr-jul' }, OUD_NUMMER],
    ['zegt het scherm niet welke lijst het toont', { nummer: null }, ONBEKEND_WELKE],
    ['zegt het scherm dat niet bij een andere dienstregeling', { nummer: null, zoek: '?versie=dr-jul' }, ONBEKEND_WELKE],
    ['zegt het scherm niet voor welke dienstregeling het bestand is', { voor: null }, ONBEKEND_WELKE],
    ['zegt het scherm niets', { voor: null, nummer: null }, ONBEKEND_WELKE],
  ])('%s, dan vervangt een import niets', async (_wat, verzoek, antwoord) => {
    const verloop = await volgOpslag();
    const voor = stand();
    const res = await bewaar({ token: 'tok-admin', teken: '1', lijst: EXCEL, ...verzoek });
    expect([res.status, res.tekst, res.nummer]).toEqual([409, JSON.stringify(antwoord), null]);
    expect(stand()).toBe(voor);
    expect(verloop.filter(([functie]) => functie === BEWAREN || functie === LOG)).toEqual([]);
  });

  it.each(['0', 'true', 'ja', '11', '01', '1, 1', ''])('alleen de waarde 1 telt: met "%s" is het een gewone bewaring', async (teken) => {
    const voor = stand();
    for (const [verzoek, status, antwoord] of [[{ nummer: null }, 428, ZONDER_NUMMER], [{ lijst: EXCEL }, 409, REM(6, 6)]] as const) {
      const res = await bewaar({ token: 'tok-admin', teken, lijst: ANDERS, ...verzoek });
      expect([res.status, res.tekst]).toEqual([status, JSON.stringify(antwoord)]);
    }
    expect(stand()).toBe(voor);
    await gelukt({ token: 'tok-planner', teken, lijst: ANDERS });
  });
});

/* ---------- De eerste dag van een nieuwe dienstregeling ---------- */

describe('dienstoverzicht bewaren: het scherm stond al open van voor de nieuwe dienstregeling', () => {
  const EXCEL = [{ ...D12, id: 'e-1', startTime: '08:30' }, { ...D16, id: 'e-2' }];
  const NACHT = new Date('2026-07-05T08:00:00Z'); // Vanaf vandaag geldt dr-jul.
  const gisteren = revisionOf(NU);
  beforeEach(() => { vi.setSystemTime(NACHT); });

  it.each<[string, Verzoek, unknown]>([
    ['een import van het scherm van gisteren', { teken: '1', lijst: EXCEL }, ANDERE_REGELING],
    ['een import van een scherm van voor deze uitrol, dat niets meestuurt', { teken: '1', lijst: EXCEL, voor: null, nummer: null }, ONBEKEND_WELKE],
    ['een import van een scherm dat wel de nieuwe dienstregeling noemt, maar nog de lijst van gisteren toont', { teken: '1', lijst: EXCEL, voor: 'dr-jul' }, OUD_NUMMER],
    ['een import van een scherm met de lijst van vandaag, dat nog de dienstregeling van gisteren noemt', { teken: '1', lijst: EXCEL, nummer: revisionOf(STRAKS) }, ANDERE_REGELING],
    ['een gewone bewaring van het scherm van gisteren', { lijst: ANDERS }, ANDERE_REGELING],
    // Geen gewoon revisieconflict: daarop ververst zo'n scherm zijn lijst, en dan komt de tweede klik in de nieuwe dienstregeling terwijl het de oude noemt.
    ['een gewone bewaring van een scherm van voor deze uitrol', { lijst: ANDERS, voor: null }, ONBEKEND_WELKE],
    ['een gewone bewaring van een scherm dat niets meestuurt', { lijst: ANDERS, voor: null, nummer: null }, ONBEKEND_WELKE],
  ])('%s: er wijzigt niets, niet in de nieuwe lijst en niet in de oude', async (_wat, verzoek, antwoord) => {
    const verloop = await volgOpslag();
    const voor = stand();
    const res = await bewaar({ token: 'tok-admin', nummer: gisteren, ...verzoek });
    expect([res.status, res.tekst, res.nummer]).toEqual([409, JSON.stringify(antwoord), null]);
    expect(stand()).toBe(voor);
    expect([vanVersie('dr-sep'), vanVersie('dr-jul')]).toEqual([NU, STRAKS]);
    expect(verloop.filter(([functie]) => functie === BEWAREN || functie === LOG)).toEqual([]);
  });

  it('een scherm van voor deze uitrol dat vandaag geopend is, bewaart gewoon: zijn lijst is die van nu', async () => {
    const lijst = metTijden(STRAKS, 'j-12', { startTime: '08:30' });
    await gelukt({ lijst, voor: null, nummer: nummerVan('dr-jul') });
    expect([vanVersie('dr-jul'), vanVersie('dr-sep')]).toEqual([lijst, NU]);
  });

  it('na het herladen komt dezelfde import wel in de nieuwe lijst, en de oude blijft staan', async () => {
    await gelukt({ token: 'tok-admin', teken: '1', lijst: EXCEL, voor: 'dr-jul', nummer: nummerVan('dr-jul') });
    expect(vanVersie('dr-jul')).toEqual(EXCEL.map((d) => ({ ...d, dienstregelingId: 'dr-jul' })));
    expect(vanVersie('dr-sep')).toEqual(NU);
  });

  it('een scherm dat gisteren al de lijst van de nieuwe dienstregeling open had, bewaart ze vandaag gewoon', async () => {
    const lijst = metTijden(STRAKS, 'j-12', { startTime: '08:30' });
    await gelukt({ zoek: '?versie=dr-jul', lijst });
    expect(vanVersie('dr-jul')).toEqual(lijst);
    await gelukt({ zoek: '?versie=dr-jul', token: 'tok-admin', teken: '1', lijst: EXCEL });
    expect([vanVersie('dr-jul').map((d: any) => d.id), vanVersie('dr-sep')]).toEqual([['e-1', 'e-2'], NU]);
  });

  it.each([['een import', { token: 'tok-admin', teken: '1' }], ['een gewone bewaring', {}]])('valt middernacht net tussen het nakijken en het bewaren, dan blijft %s in de lijst waar het scherm voor was', async (_wat, verzoek) => {
    vi.setSystemTime(new Date('2026-07-04T21:59:59Z'));
    await volgOpslag({ bij: LEZEN, na: () => { vi.setSystemTime(NACHT); } });
    const { nummer } = await gelukt({ lijst: ANDERS, ...verzoek });
    expect([vanVersie('dr-sep'), vanVersie('dr-jul')]).toEqual([ANDERS, STRAKS]);
    expect(nummer).toBe(nummerVan('dr-sep'));
  });
});

describe('dienstoverzicht bewaren: zonder dienstregelingen', () => {
  beforeEach(() => { mem.dienstregelingen = []; });

  it('bewaren en importeren werken zoals altijd, met het versienummer van de lijst', async () => {
    await gelukt({ lijst: metTijden(mem.services, 'j-12', { startTime: '08:30' }), voor: null, nummer: revisionOf(mem.services) });
    const excel = [{ ...D12, id: 'e-1' }];
    await gelukt({ token: 'tok-admin', teken: '1', lijst: excel, voor: null, nummer: revisionOf(mem.services) });
    expect(mem.services.map((d: any) => d.id)).toEqual(['e-1']);
  });
});

/* ---------- Het bewaren ---------- */

describe('dienstoverzicht bewaren: wat er bewaard wordt', () => {
  it.each([['', 'dr-sep', 'dr-sep'], ['?versie=', 'dr-sep', 'dr-sep'], ['?versie=%20%20', 'dr-sep', 'dr-sep'], ['?versie=dr-sep', 'dr-sep', 'dr-sep'], ['?versie=dr-jul', 'dr-jul', 'dr-jul'], ['?versie=%20dr-jul%20', 'dr-jul', 'dr-jul']])(
    'met "%s" komt de lijst in die dienstregeling, precies zoals ze gestuurd is, en de andere blijft staan', async (zoek, versieId, versie) => {
      const [lijst, andere] = versie === 'dr-sep' ? [ANDERS, 'dr-jul'] : [metTijden(STRAKS, 'j-12', { startTime: '08:30' }), 'dr-sep'];
      const verloop = await volgOpslag();
      await gelukt({ zoek, lijst });
      expect(verloop.filter(([functie]) => functie === LEZEN || functie === BEWAREN)).toEqual([[LEZEN, { versieId }], [BEWAREN, lijst, { versieId }], [LEZEN, { versieId }]]);
      expect(vanVersie(versie)).toEqual(lijst);
      expect(vanVersie(andere)).toEqual(andere === 'dr-sep' ? NU : STRAKS);
    });

  it('een beheerder kan een dienst toevoegen, wijzigen en verwijderen in één keer, een planner alleen toevoegen en wijzigen', async () => {
    const N19 = dienst('n-19', '19', { startTime: '06:15', endTime: '14:15' });
    await gelukt({ lijst: [...ANDERS, N19] });
    expect(vanVersie('dr-sep')).toEqual([...ANDERS, N19]);
    const drie = [...zonder([...NU, N19], 'd-17'), dienst('n-20', '20', {})]; // 12 weer gewijzigd, 17 weg en 20 erbij.
    await gelukt({ token: 'tok-admin', lijst: drie });
    expect(vanVersie('dr-sep')).toEqual(drie);
  });
});

describe('dienstoverzicht bewaren: het antwoord', () => {
  it('noemt hoeveel diensten er gestuurd zijn, en wat er met de planning gebeurde', async () => {
    expect((await gelukt({ lijst: NU })).tekst).toBe('{"success":true,"count":6,"planning":{"status":"niet-nodig"}}');
    expect((await gelukt({ lijst: ANDERS })).tekst).toBe('{"success":true,"count":6,"planning":{"status":"bijgewerkt","generatedShifts":10,"gewijzigdeChauffeurs":2,"meldingUitgesteld":true,"meldingNaMinuten":10}}');
  });

  it.each(['', '?versie=dr-jul'])('draagt het versienummer van de nieuwe lijst: daarmee kan je nog eens bewaren, met dat van daarvoor niet meer ("%s")', async (zoek) => {
    const [versie, lijst, id] = zoek ? ['dr-jul', STRAKS, 'j-12'] as const : ['dr-sep', NU, 'd-12'] as const;
    const eerst = nummerVan(versie);
    const { nummer } = await gelukt({ zoek, lijst: metTijden(lijst, id, { startTime: '08:30' }), nummer: eerst });
    expect(nummer).toBe(nummerVan(versie));
    expect(nummer).not.toBe(eerst);
    const nog = metTijden(lijst, id, { startTime: '08:45' });
    expect((await bewaar({ zoek, lijst: nog, nummer: eerst })).status).toBe(409);
    await gelukt({ zoek, lijst: nog, nummer: nummer! });
    expect(vanVersie(versie)).toEqual(nog);
  });

  it('gaat over wat er na het bewaren staat, niet over wat er gestuurd werd: kuist de opslag de lijst op, dan klopt het versienummer', async () => {
    await volgOpslag(KUIST_OP);
    const slordig = metTijden(NU, 'd-16', { varianten: [{ dagtypes: ['23', '99'], startTime: '9:00', endTime: '12:30' }, { dagtypes: ['24'] }] });
    const { nummer, json } = await gelukt({ lijst: slordig });
    expect(nummer).toBe(nummerVan());
    expect(nummer).not.toBe(revisionOf(slordig));
    expect(json).toEqual({ success: true, count: 6, planning: { status: 'niet-nodig' } });
  });

  it('bewaart een collega net erna, dan gaan het versienummer en de planning over de lijst met die wijziging erin, en het aantal en het logboek over de gestuurde', async () => {
    const later = dienst('n-20', '20', {});
    await volgOpslag({ bij: BEWAREN, na: () => { mem.services = [...metTijden(mem.services, 'd-12', { startTime: '08:20' }), later]; } });
    const { nummer, json } = await gelukt({ lijst: NU });
    expect(nummer).toBe(revisionOf([...metTijden(NU, 'd-12', { startTime: '08:20' }), later]));
    expect([json.count, json.planning.status]).toEqual([6, 'bijgewerkt']);
    expect(mem.activity[0].message).toBe('6 diensten opgeslagen. toegevoegd: geen details · verwijderd: geen details · gewijzigd: geen details.');
    expect(mem.activity.map((r: any) => r.action)).toEqual(['Diensten opgeslagen', 'Planning automatisch bijgewerkt']);
    expect(mem.planning.filter((r: any) => r.line === '12' && r.date < '2026-07').map((r: any) => r.startTime)).toEqual(['08:20', '08:20']);
  });
});

/* ---------- De volgorde en het logboek ---------- */

describe('dienstoverzicht bewaren: de volgorde', () => {
  const N19 = dienst('n-19', '19', {});
  const LIJST = [N19, ...zonder(ANDERS, 'd-17')];

  it('eerst bewaren, dan opnieuw lezen, dan het logboek, en pas dan de planning', async () => {
    const verloop = await volgOpslag();
    await gelukt({ token: 'tok-admin', lijst: LIJST });
    const stappen = verloop.map(([functie, , actie]) => (functie === LOG ? actie : functie));
    const start = stappen.indexOf(LEZEN);
    expect(stappen.slice(start, start + 8)).toEqual([LEZEN, BEWAREN, LEZEN, 'Diensten opgeslagen', 'Dienst toegevoegd', 'Dienst gewijzigd', 'Dienst verwijderd', 'getPlanningVersion']);
    expect(stappen.filter((stap) => stap === LEZEN || stap === 'getDienstregelingen'), 'eerst welke dienstregeling vandaag geldt, dan één lezing ervoor en één erna').toEqual(['getDienstregelingen', LEZEN, LEZEN]);
    expect(stappen.indexOf('replacePlanningData')).toBeGreaterThan(stappen.indexOf('Dienst verwijderd'));
    expect(stappen.filter((stap) => /^Planning/.test(String(stap)))).toEqual(['Planning automatisch bijgewerkt']);
  });

  it('bij een andere dienstregeling komt er één lezing bij, voor de tekst in het logboek', async () => {
    const verloop = await volgOpslag();
    await gelukt({ zoek: '?versie=dr-jul', lijst: STRAKS });
    const start = verloop.findIndex(([functie]) => functie === LEZEN);
    expect(verloop.slice(start).map(([functie]) => functie)).toEqual([LEZEN, BEWAREN, LEZEN, 'getDienstregelingen', LOG]);
  });
});

describe('dienstoverzicht bewaren: het logboek', () => {
  const algemeen = async (verzoek: Verzoek) => { mem.activity = []; await gelukt(verzoek); return mem.activity[0].message; };

  it('eerst een algemene regel, dan een per dienst: toegevoegd, gewijzigd en verwijderd, telkens in de volgorde van de lijst', async () => {
    const [n21, n20] = [dienst('n-21', '21', { startTime: '06:00', endTime: '10:00' }), dienst('n-20', '20', { startTime: '12:00', endTime: '20:00' })];
    const lijst = [n21, ...zonder(NU, 'd-17', 'd-15').map((d) => (d.id === 'd-18' || d.id === 'd-12' ? { ...d, endTime: '19:30' } : d)).reverse(), n20];
    await gelukt({ token: 'tok-admin', lijst });
    expect(dienstRegels()).toEqual([
      ['Diensten opgeslagen', '6 diensten opgeslagen. toegevoegd: 21, 20 · verwijderd: 15, 17 · gewijzigd: 18, 12.', undefined],
      ['Dienst toegevoegd', 'Dienst 21 (06:00–10:00).', 'n-21'],
      ['Dienst toegevoegd', 'Dienst 20 (12:00–20:00).', 'n-20'],
      ['Dienst gewijzigd', 'Dienst 18 (11:00–19:30).', 'd-18'],
      ['Dienst gewijzigd', 'Dienst 12 (08:00–19:30).', 'd-12'],
      ['Dienst verwijderd', 'Dienst 15 (04:10–07:00, 11:00–13:00, 20:00–25:40).', 'd-15'],
      ['Dienst verwijderd', 'Dienst 17 (10:00–18:00).', 'd-17'],
    ]);
    expect(mem.activity.slice(0, 7).map((r: any) => [r.domain, r.entityType, r.actorName, r.actorRole])).toEqual(
      [undefined, ...Array(6).fill('service')].map((soort) => ['services', soort, 'Annelies Admin', 'admin']));
  });

  it.each([
    ['één deel', {}, '(08:00–16:00).'],
    ['twee delen', { startTime2: '17:00', endTime2: '19:00' }, '(08:00–16:00, 17:00–19:00).'],
    ['drie delen', { startTime2: '17:00', endTime2: '19:00', startTime3: '21:00', endTime3: '24:30' }, '(08:00–16:00, 17:00–19:00, 21:00–24:30).'],
    ['een derde deel zonder tweede', { startTime3: '21:00', endTime3: '24:30' }, '(08:00–16:00, 21:00–24:30).'],
    ['een leeg tweede deel', { startTime2: '', endTime2: '' }, '(08:00–16:00).'],
    ['een loopnummer', { loopnr: '4700' }, '(08:00–16:00).'],
    ['andere uren op één dagtype', { varianten: [{ dagtypes: ['23'], startTime: '08:00', endTime: '12:00' }] }, '(08:00–16:00). Anders op Woensdag schooldag: 08:00–12:00.'],
    ['andere uren op meer dagtypes', { startTime2: '17:00', endTime2: '19:00', varianten: [{ dagtypes: ['26', '27'], startTime: '9:00', endTime: '12:00', loopnr: '7' }, { dagtypes: ['31'], startTime: '10:00', endTime: '11:00', startTime2: '12:00', endTime2: '13:00' }] },
      '(08:00–16:00, 17:00–19:00). Anders op Zaterdag, Zondag: 09:00–12:00 (loop 7); Maandag schoolvakantie: 10:00–11:00, 12:00–13:00.'],
    ['andere uren die geen uren zijn', { varianten: [{ dagtypes: ['23'], startTime: '', endTime: '' }, { dagtypes: ['99'], startTime: '08:00', endTime: '09:00' }] }, '(08:00–16:00).'],
  ])('de regel van een dienst met %s', async (_wat, velden, tekst) => {
    await gelukt({ lijst: [...NU, dienst('n-19', '19', velden)] });
    expect(regels()[1]).toEqual(['Dienst toegevoegd', `Dienst 19 ${tekst}`, 'n-19']);
  });

  const VELDEN = { serviceNumber: '12 bis', startTime: '07:59', endTime: '15:59', startTime2: '17:00', endTime2: '18:00', startTime3: '19:00', endTime3: '20:00', loopnr: '1', loopnr2: '2', loopnr3: '3', varianten: [{ dagtypes: ['21'], startTime: '08:00', endTime: '09:00' }] };
  it.each(Object.entries(VELDEN))('wijzigt alleen %s, dan krijgt die dienst één regel', async (veld, waarde) => {
    await gelukt({ lijst: metTijden(NU, 'd-12', { [veld]: waarde }) });
    expect(dienstRegels().map(([wat, , id]: any) => [wat, id])).toEqual([['Diensten opgeslagen', undefined], ['Dienst gewijzigd', 'd-12']]);
  });

  it('wijzigt er niets, dan blijft het bij de algemene regel', async () => {
    expect(await algemeen({ lijst: [...NU].reverse() })).toBe('6 diensten opgeslagen. toegevoegd: geen details · verwijderd: geen details · gewijzigd: geen details.');
    expect(mem.activity).toHaveLength(1);
  });

  it.each([['een gewone bewaring', {}], ['een volledige import', { teken: '1' }]])('hoeveel diensten er ook wijzigen, elk krijgt een regel: %s', async (_wat, verzoek) => {
    const veel = (van: number, velden = {}) => Array.from({ length: 150 }, (_, i) => dienst(`o-${van + i}`, String(van + i), velden, 'dr-okt'));
    mem.services = [...mem.services, ...veel(1000), ...veel(2000)];
    await gelukt({ zoek: '?versie=dr-okt', token: 'tok-admin', lijst: [...veel(3000), ...veel(1000, { endTime: '16:30' })], ...verzoek });
    expect(dienstRegels().map(([wat, , id]: any) => [wat, id])).toEqual([
      ['Diensten opgeslagen', undefined], ...veel(3000).map((d) => ['Dienst toegevoegd', d.id]), ...veel(1000).map((d) => ['Dienst gewijzigd', d.id]), ...veel(2000).map((d) => ['Dienst verwijderd', d.id]),
    ]);
  });

  it('de regels vertrekken een voor een: een volgende pas als de vorige er staat', async () => {
    let [bezig, meest] = [0, 0];
    const traag = (gewoon: any) => async (...args: any[]) => {
      meest = Math.max(meest, ++bezig);
      await new Promise((klaar) => { setTimeout(klaar, 2); });
      await gewoon(...args);
      bezig -= 1;
    };
    await volgOpslag({ bij: LOG, rond: traag });
    await gelukt({ token: 'tok-admin', lijst: [dienst('n-19', '19', {}), dienst('n-20', '20', {}), ...zonder(NU, 'd-15', 'd-17').map((d) => ({ ...d, loopnr: '7' }))] });
    expect(dienstRegels().map(([wat]: any) => wat)).toEqual(['Diensten opgeslagen', ...Array(2).fill('Dienst toegevoegd'), ...Array(4).fill('Dienst gewijzigd'), ...Array(2).fill('Dienst verwijderd')]);
    expect([meest, bezig]).toEqual([1, 0]);
  });

  it('noemt de dienstregeling als er een gevraagd is, met haar naam of haar eerste dag, en zonder vraag niet', async () => {
    const [niets, een] = [' toegevoegd: geen details · verwijderd: geen details · gewijzigd: geen details.', ' toegevoegd: 40 · verwijderd: geen details · gewijzigd: geen details.'];
    expect(await algemeen({ lijst: NU })).toBe(`6 diensten opgeslagen.${niets}`);
    expect(await algemeen({ lijst: NU, zoek: '?versie=%20' })).toBe(`6 diensten opgeslagen.${niets}`);
    expect(await algemeen({ lijst: NU, zoek: '?versie=dr-sep' })).toBe(`6 diensten opgeslagen (versie vanaf 01/01/2026).${niets}`);
    expect(await algemeen({ lijst: STRAKS, zoek: '?versie=dr-jul' })).toBe(`2 diensten opgeslagen (versie vanaf 05/07/2026).${niets}`);
    expect(await algemeen({ lijst: [dienst('o-1', '40', {}, 'dr-okt')], zoek: '?versie=dr-okt' })).toBe(`1 diensten opgeslagen (Herfst).${een}`);
  });

  it.each([['is de lijst met dienstregelingen niet te lezen', { faalt: { met: new Error('geheime oorzaak') } }], ['is de dienstregeling intussen weg', { rond: () => async () => [] }]])('%s, dan gaat het bewaren door, en blijft haar naam uit de tekst', async (_wat, ingreep) => {
    await volgOpslag({ bij: 'getDienstregelingen', ...ingreep });
    const logboek = volgLogboek();
    const lijst = metTijden(STRAKS, 'j-12', { startTime: '08:30' });
    const { json } = await gelukt({ zoek: '?versie=dr-jul', lijst });
    expect(vanVersie('dr-jul')).toEqual(lijst);
    expect(dienstRegels()).toEqual([['Diensten opgeslagen', '2 diensten opgeslagen. toegevoegd: geen details · verwijderd: geen details · gewijzigd: 12.', undefined], ['Dienst gewijzigd', 'Dienst 12 (08:30–16:10).', 'j-12']]);
    expect(json.planning.status).toBe('bijgewerkt');
    expect(logboek).toEqual([]);
  });
});

/* ---------- De planning ---------- */

describe('dienstoverzicht bewaren: de planning', () => {
  const vervang = (planning: any[], id: string, velden: Record<string, unknown>) => planning.map((r) => (r.id === id ? { ...r, ...velden } : r));

  it('de planning van deze tests is wat de knop *Planning opnieuw opbouwen* ervan maakt', async () => {
    mem.planning = [];
    expect((await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' })).status).toBe(200);
    expect(mem.planning).toEqual(PLANNING);
  });

  // Dezelfde wijziging, een keer langs het dienstoverzicht en een keer met de knop: elke rij is dezelfde.
  const planningMet12 = (velden: Record<string, unknown>) => ['2026-06-16-3-12-1', '2026-06-19-4-12-1'].reduce((planning, id) => vervang(planning, id, velden), PLANNING);
  const GEVALLEN: Array<[string, any[], string, any[], Verzoek?]> = [
    ['een gewone dag', metTijden(NU, 'd-12', { startTime: '08:30', loopnr: '4700' }), '', planningMet12({ startTime: '08:30', loopnr: '4700' })],
    ['alleen een ander loopnummer', metTijden(NU, 'd-12', { loopnr: '4700' }), '', planningMet12({ loopnr: '4700' })],
    ['een dagtype met andere uren', metTijden(NU, 'd-16', { varianten: [{ dagtypes: ['23'], startTime: '09:10', endTime: '12:40', loopnr: '9' }] }), '', vervang(PLANNING, '2026-06-17-3-16-1', { startTime: '09:10', endTime: '12:40', loopnr: '9' })],
    ['een doorgevoerde ruil: de dienst blijft bij de collega', metTijden(NU, 'd-16', { endTime: '17:30' }), '', vervang(PLANNING, '2026-06-18-3-16-1', { endTime: '17:30' })],
    ['een gesplitste dienst', metTijden(NU, 'd-14', { endTime2: '18:45' }), '', vervang(PLANNING, '2026-06-16-4-14-2', { endTime: '18:45' })],
    ['een dienst die een deel verliest', metTijden(NU, 'd-15', { startTime3: undefined, endTime3: undefined }), '', PLANNING.filter((r) => r.id !== '2026-06-17-4-15-3')],
    ['een andere dienstregeling: alleen de dagen vanaf haar datum', metTijden(STRAKS, 'j-12', { endTime: '16:40' }), '?versie=dr-jul', vervang(PLANNING, '2026-07-07-3-12-1', { endTime: '16:40' })],
    ['een volledige import, met andere ids', ANDERS.map((d) => ({ ...d, id: `e-${d.id}` })), '', planningMet12({ startTime: '08:30' }), { token: 'tok-admin', teken: '1' }],
  ];
  it.each(GEVALLEN)('dezelfde planning als met de knop, rij voor rij: %s', async (_wat, lijst, zoek, verwacht, wie) => {
    const begin = structuredClone({ services: mem.services, planning: mem.planning, swaps: mem.swaps, leave: mem.leave });
    const { json } = await gelukt({ zoek, lijst, ...wie });
    expect(json.planning.status).toBe('bijgewerkt');
    expect([mem.swaps, mem.leave, mem.pushesSent, mem.emailsSent]).toEqual([begin.swaps, begin.leave, [], []]);
    const [bewaard, langsHetOverzicht] = [mem.services, mem.planning];
    Object.assign(mem, structuredClone(begin), { services: bewaard });
    expect((await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' })).status).toBe(200);
    expect(langsHetOverzicht).toEqual(mem.planning);
    expect(langsHetOverzicht).toEqual(verwacht);
  });

  const OPBOUW = ['getPlanningVersion', 'buildPlanningFromMatrix', 'getPlanningData', 'replacePlanningData'];
  it.each<[string, Verzoek, any?]>([
    ['dezelfde lijst', { lijst: NU }],
    ['dezelfde lijst in een andere volgorde', { lijst: [...NU].reverse() }],
    ['een import met andere ids', { token: 'tok-admin', teken: '1', lijst: NU.map((d) => ({ ...d, id: `e-${d.id}` })) }],
    ['een lijst die de opslag eerst opkuist', { lijst: NU.map(({ startTime, serviceNumber, ...d }) => ({ ...d, starttime: startTime, servicenumber: serviceNumber })) }, KUIST_OP],
  ])('wijzigt er niets wat in de planning staat, dan wordt er niets opgebouwd: %s', async (_wat, verzoek, ingreep) => {
    const verloop = await volgOpslag(ingreep);
    const voor = mem.planning;
    const { json } = await gelukt(verzoek);
    expect(json.planning).toEqual({ status: 'niet-nodig' });
    expect(verloop.map(([functie]) => functie).filter((functie) => OPBOUW.includes(functie))).toEqual([]);
    expect(mem.planning).toBe(voor);
    expect(regels().filter(([wat]: any) => /^Planning/.test(wat))).toEqual([]);
  });

  it('wordt er niets opgebouwd omdat het niet kan, dan is het dienstoverzicht wel bewaard, en zegt het antwoord waarom', async () => {
    mem.planning = [];
    const { json } = await gelukt({ lijst: ANDERS });
    expect(json).toEqual({ success: true, count: 6, planning: { status: 'overgeslagen', reden: 'lege-planning', melding: 'de actieve planning is leeg (gewist of nog niet opgebouwd), automatisch vullen doet het portaal niet. Controleer dit en bouw de planning zelf opnieuw op in Beheer planning.' } });
    expect([vanVersie('dr-sep'), mem.planning]).toEqual([ANDERS, []]);
    expect(regels().map(([wat]: any) => wat)).toEqual(['Diensten opgeslagen', 'Dienst gewijzigd', 'Planning niet automatisch bijgewerkt']);
  });
});

/* ---------- Als een stap mislukt ---------- */

describe('dienstoverzicht bewaren: als een stap mislukt', () => {
  /** Een dienst erbij, één gewijzigd en één weg. */
  const LIJST = [dienst('n-19', '19', {}), ...zonder(ANDERS, 'd-17')];
  const REGELS = ['Diensten opgeslagen', 'Dienst toegevoegd', 'Dienst gewijzigd', 'Dienst verwijderd'];
  const geheim = new Error('geheime oorzaak');
  const TWEE_REGELS = [['error', 'Error saving services data:', 'geheime oorzaak'], ['error', 'Opslaan is mislukt.', 'geheime oorzaak']];

  it.each([
    ['het lezen vooraf', LEZEN, 1, NU, 0],
    ['het bewaren', BEWAREN, 1, NU, 0],
    // Vanaf hier staat de lijst er al, al zegt het antwoord dat het mislukte.
    ['het lezen achteraf', LEZEN, 2, LIJST, 0],
    ['de algemene regel in het logboek', LOG, 1, LIJST, 0],
    ['de regel van een nieuwe dienst', LOG, 2, LIJST, 1],
    ['de regel van een gewijzigde dienst', LOG, 3, LIJST, 2],
    ['de regel van een verwijderde dienst', LOG, 4, LIJST, 3],
  ])('%s: een 500 met een gewone zin, de oorzaak staat alleen in het logboek van de server, en de planning blijft zoals ze was', async (_wat, bij, keer, diensten, aantalRegels) => {
    const logboek = volgLogboek();
    await volgOpslag({ bij, keer, faalt: { met: geheim } });
    const res = await bewaar({ token: 'tok-admin', lijst: LIJST });
    expect([res.status, res.tekst, res.nummer]).toEqual([500, JSON.stringify(MISLUKT), null]);
    expect(logboek).toEqual(TWEE_REGELS);
    expect(vanVersie('dr-sep')).toEqual(diensten);
    expect(vanVersie('dr-jul')).toEqual(STRAKS);
    expect(regels().map(([wat]: any) => wat)).toEqual(REGELS.slice(0, aantalRegels));
    expect([mem.planning, mem.appSettings, mem.pushesSent]).toEqual([PLANNING, {}, []]);
  });

  it('de opbouw van de planning: het bewaren is dan geslaagd, en het antwoord zegt dat de planning niet mee is', async () => {
    const logboek = volgLogboek();
    mem.planningVervangenFaalt = true;
    const res = await gelukt({ lijst: ANDERS });
    expect(res.json).toEqual({ success: true, count: 6, planning: { status: 'mislukt', melding: 'er ging iets mis bij het opbouwen, de planning is niet gewijzigd. Bouw ze zelf opnieuw op in Beheer planning.' } });
    expect(res.nummer).toBe(nummerVan());
    expect([vanVersie('dr-sep'), mem.planning]).toEqual([ANDERS, PLANNING]);
    expect(logboek.map((regel) => regel.slice(0, 2))).toEqual([['error', 'Automatisch bijwerken van de planning na het dienstoverzicht is mislukt.']]);
  });

  it.each([
    ['een fout van de database', { code: '57014', message: 'geheime oorzaak' }, 'geheime oorzaak'],
    ['een fout zonder tekst', { code: '57014' }, '{"code":"57014"}'],
    ['een losse tekst', 'geheime oorzaak', 'geheime oorzaak'],
  ])('%s: ook dan een gewone zin', async (_wat, met, oorzaak) => {
    const logboek = volgLogboek();
    await volgOpslag({ bij: BEWAREN, faalt: { met } });
    const res = await bewaar({ lijst: ANDERS });
    expect([res.status, res.tekst]).toEqual([500, JSON.stringify(MISLUKT)]);
    expect(logboek).toEqual(TWEE_REGELS.map(([soort, zin]) => [soort, zin, oorzaak]));
  });

  it.each([
    ['ontbreekt er een kolom, dan zegt het antwoord wat er eerst moet gebeuren', new MigratieOntbreektError('services.varianten', 'supabase/proef.sql'), 503, 'De kolom services.varianten bestaat nog niet: draai supabase/proef.sql in de SQL Editor.'],
    ['is de dienstregeling intussen verwijderd, dan is het een 404', new DienstregelingOnbekend('dr-jul'), 404, ONBEKEND],
  ])('%s, en geen storing in het logboek van de server', async (_wat, met, status, error) => {
    const logboek = volgLogboek();
    await volgOpslag({ bij: BEWAREN, faalt: { met } });
    const voor = stand();
    const res = await bewaar({ zoek: '?versie=dr-jul', lijst: metTijden(STRAKS, 'j-12', { startTime: '08:30' }) });
    expect([res.status, res.tekst, res.nummer]).toEqual([status, JSON.stringify({ error }), null]);
    expect(logboek).toEqual([]);
    expect(stand()).toBe(voor);
  });
});
