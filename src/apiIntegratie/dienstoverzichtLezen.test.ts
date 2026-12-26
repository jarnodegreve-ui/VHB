// @vitest-environment node
import { baseUrl, invalidateUsersCache, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { revisionOf } from '../../api/_lib/collectie';
import { DienstregelingOnbekend } from '../../api/_lib/storage';

// De lijst met alle diensten, zoals het scherm Dienstoverzicht ze ophaalt. Zonder
// `?versie=` is dat de lijst die vandaag geldt, met `?versie=` die van een andere
// dienstregeling. In de kop staat een versienummer dat bij precies deze lijst hoort:
// wie ze bewaart stuurt het terug, en zo ziet de server of iemand anders ze intussen
// wijzigde.
//
// Welke diensten bij een versie horen beslist de opslag, en wat er bij een bewaring
// gebeurt staat in planning.test.ts, systeem.test.ts en dienstregelingen.test.ts.
// Hier ligt vast wie de lijst krijgt en wat er over de lijn gaat.
const PAD = '/api/services';
const LEZING = 'getServicesData';
const PER_VERSIE = 'getServicesPerVersie';
const REVISIE = 'x-collection-revision';
const FOUT = '{"error":"Gegevens laden is mislukt."}';
const ONBEKEND = '{"error":"Deze versie van de dienstregeling bestaat niet (meer)."}';

const ANDEREN = [['chauffeur', 'tok-a'], ['chauffeur die ook technieker is', 'tok-b'], ['technieker', 'tok-tech']] as const;

// De nummers staan met opzet niet op volgorde: de lijst komt zoals de opslag ze geeft.
const VOLUIT = {
  id: 'n-30', serviceNumber: '2109', startTime: '06:53', endTime: '08:23', startTime2: '13:10', endTime2: '19:15', startTime3: '21:00', endTime3: '25:40',
  loopnr: '11', loopnr2: '12', loopnr3: '13', dienstregelingId: 'dr-sep',
  varianten: [{ dagtypes: ['31', '32'], startTime: '07:10', endTime: '08:40', startTime2: '13:30', endTime2: '19:30', loopnr: '14', loopnr2: '15' }, { dagtypes: ['26'], startTime: '09:00', endTime: '15:00' }],
};
const KORT = { id: 'n-10', serviceNumber: '4101', startTime: '04:25', endTime: '11:57' };
const TWEE_DELEN = { id: 'n-20', serviceNumber: '13 bis', startTime: '05:30', endTime: '09:00', startTime2: '14:00', endTime2: '18:15', loopnr2: '7', dienstregelingId: 'dr-sep' };
const LATER = { id: 'n-05', serviceNumber: '4101', startTime: '04:40', endTime: '12:05', dienstregelingId: 'dr-jul' };
const NU = [VOLUIT, KORT, TWEE_DELEN];

/** Het antwoord zoals het over de lijn gaat, als tekst: `toEqual` kijkt niet naar de volgorde van de velden. */
const ruw = async (zoek = '', token: string | null = 'tok-planner', verzoek: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
  const res = await fetch(`${baseUrl}${PAD}${zoek}`, { ...verzoek, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'X-Device-Token': 'dev-ok', ...verzoek.headers } });
  return { status: res.status, tekst: await res.text(), kop: Object.fromEntries(res.headers) as Record<string, string> };
};
const lees = async (zoek = '', token = 'tok-planner') => {
  const res = await ruw(zoek, token);
  expect(res.status, res.tekst).toBe(200);
  return res;
};
const bewaar = (zoek: string, revisie: string, lijst: unknown[]) =>
  ruw(zoek, 'tok-planner', { method: 'POST', headers: { 'Content-Type': 'application/json', [REVISIE]: revisie, ...(zoek ? {} : { 'x-dienstregeling': 'dr-sep' }) }, body: JSON.stringify(lijst) });

let herstel: Array<() => void> = [];
/** Noteert elke aanroep van de opslag, met wat ze meekrijgt. `faalt` laat het lezen van
 *  de diensten mislukken. De aanmelding leest de accounts langs een eigen geheugen, die
 *  lezing staat er dus niet bij. */
const volgOpslag = async (faalt?: { met: unknown }) => {
  const laag = (await import('../../api/_lib/storage.js')) as any;
  const verloop: unknown[][] = [];
  for (const functie of Object.keys(laag)) {
    if (typeof laag[functie] !== 'function' || /^[A-Z]/.test(functie)) continue;
    const gewoon = laag[functie];
    const vervang = (value: unknown) => { Object.defineProperty(laag, functie, { value, configurable: true, enumerable: true, writable: true }); };
    vervang((...args: any[]) => {
      verloop.push([functie, ...args]);
      return (functie === LEZING || functie === PER_VERSIE) && faalt ? Promise.reject(faalt.met) : gewoon(...args);
    });
    herstel.push(() => vervang(gewoon));
  }
  return verloop;
};
/** Wat er in het logboek van de server komt, met de soort vooraan. Duurt een vraag lang, dan geeft elk adres een regel [traag], dat is niet van hier. */
const volgLogboek = () => {
  const regels: unknown[][] = [];
  for (const soort of ['debug', 'log', 'info', 'warn', 'error'] as const) {
    const spion = vi.spyOn(console, soort).mockImplementation((...args: unknown[]) => { if (!String(args[0]).startsWith('[traag]')) regels.push([soort, ...args]); });
    herstel.push(() => spion.mockRestore());
  }
  return regels;
};

beforeEach(() => {
  mem.users = [
    ...mem.users.map((u: any) => (u.id === '4' ? { ...u, ookTechnieker: true } : u)),
    { id: '5', name: 'Toon Technieker', email: 'tech@vhb.be', role: 'technieker', isActive: true },
  ];
  mem.devices.push({ userId: '5', deviceToken: 'dev-ok', name: 'Windows-pc · browser', status: 'approved', createdAt: '', lastSeenAt: '', approvedAt: '', approvedBy: 'auto' });
  invalidateUsersCache();
  mem.dienstregelingen = [...mem.dienstregelingen, { id: 'dr-jul', naam: 'Zomer', geldigVanaf: '2026-07-05', opmerking: null, createdAt: '2026-06-01T00:00:00Z', createdBy: null }];
  mem.services = structuredClone([VOLUIT, LATER, KORT, TWEE_DELEN]); // Een kopie: past de server een dienst zelf aan, dan schuift de verwachting niet mee.
});
afterEach(() => { for (const terug of herstel) terug(); herstel = []; });

describe('dienstoverzicht lezen: wie de lijst krijgt', () => {
  it('planner en beheerder krijgen hetzelfde, van elke versie', async () => {
    for (const zoek of ['', '?versie=dr-sep', '?versie=dr-jul']) {
      const [beheerder, planner] = [await lees(zoek, 'tok-admin'), await lees(zoek, 'tok-planner')];
      expect(beheerder.tekst, zoek).toBe(planner.tekst);
      expect(beheerder.kop[REVISIE], zoek).toBe(planner.kop[REVISIE]);
    }
  });

  it.each(ANDEREN)('een %s krijgt niets te zien, ook niet of een versie bestaat, en de diensten worden niet gelezen', async (_rol, token) => {
    const verloop = await volgOpslag();
    for (const zoek of ['', '?versie=dr-jul', '?versie=bestaat-niet', '?van=2026-07-01&tot=2026-07-09']) {
      const res = await ruw(zoek, token);
      expect([res.status, res.tekst], zoek).toEqual([403, '{"error":"Onvoldoende rechten."}']);
      expect(res.kop, zoek).not.toHaveProperty(REVISIE);
    }
    expect(verloop.filter(([functie]) => functie === LEZING || functie === PER_VERSIE)).toEqual([]);
  });

  it.each([['zonder aanmelding', null, 'Niet aangemeld.'], ['met een sessie die niet meer telt', 'tok-nep', 'Ongeldige sessie.']])('%s: een 401, en de diensten worden niet gelezen', async (_wat, token, zin) => {
    const verloop = await volgOpslag();
    const res = await ruw('', token);
    expect([res.status, res.tekst]).toEqual([401, JSON.stringify({ error: zin })]);
    expect(res.kop).not.toHaveProperty(REVISIE);
    expect(verloop.filter(([functie]) => functie === LEZING)).toEqual([]);
  });
});

describe('dienstoverzicht lezen: de lijst', () => {
  it('geeft elke dienst met al haar velden, in de volgorde van de opslag, ook twee of drie delen en andere uren per dagtype', async () => {
    expect((await lees()).tekst).toBe(JSON.stringify(NU));
  });

  it('laat bij tweeduizend diensten niets vallen', async () => {
    mem.services = Array.from({ length: 2000 }, (_, i) => ({ ...KORT, id: `n-${2000 - i}`, serviceNumber: String(5000 + i), dienstregelingId: 'dr-sep' }));
    expect((await lees()).tekst).toBe(JSON.stringify(mem.services));
  });

  it('laat ook een tweede dienst met hetzelfde nummer staan, en een dienst zonder uren', async () => {
    const lijst = [KORT, { ...KORT, id: 'n-11', startTime: '05:00' }, { ...KORT, id: 'n-12', serviceNumber: '4102', startTime: '', endTime: '' }];
    mem.services = structuredClone(lijst);
    expect((await lees()).tekst).toBe(JSON.stringify(lijst));
  });

  it('is er geen enkele dienst, dan is het een lege lijst, met een versienummer', async () => {
    mem.services = [];
    const res = await lees();
    expect([res.tekst, res.kop[REVISIE]]).toEqual(['[]', revisionOf([])]);
  });
});

describe('dienstoverzicht lezen: welke versie', () => {
  it.each(['', '?versie=', '?versie=%20%20', '?versie=dr-sep', '?versie=%20dr-sep%20', '?iets=anders'])('met "%s" is het de lijst die vandaag geldt', async (zoek) => {
    expect((await lees(zoek)).tekst).toBe(JSON.stringify(NU));
  });

  it.each(['?versie=dr-jul', '?versie=%20dr-jul%20%20', '?versie[]=dr-jul'])('met "%s" is het de lijst van die versie, ook al gaat ze nog in', async (zoek) => {
    expect((await lees(zoek)).tekst).toBe(JSON.stringify([LATER]));
  });

  it('zonder versie schuift de lijst mee met de dag, met een versie erbij niet', async () => {
    vi.setSystemTime(new Date('2026-07-05T10:00:00Z'));
    expect((await lees()).tekst).toBe(JSON.stringify([LATER]));
    expect((await lees('?versie=dr-sep')).tekst).toBe(JSON.stringify(NU));
  });

  it.each(['?versie=bestaat-niet', '?versie=DR-SEP', '?versie=dr-%20sep', '?versie=dr-sep&versie=dr-jul', '?versie[a]=dr-jul'])('met "%s": een 404 met een eigen zin, zonder versienummer en zonder regel in het logboek', async (zoek) => {
    const logboek = volgLogboek();
    const res = await ruw(zoek);
    expect([res.status, res.tekst]).toEqual([404, ONBEKEND]);
    expect(res.kop).not.toHaveProperty(REVISIE);
    expect(logboek).toEqual([]);
  });
});

// Wie dagen van meer dan één dienstregeling naast elkaar toont (Planningsoverzicht), vraagt ze in één keer, met de eerste en de laatste dag.
describe('dienstoverzicht lezen: welke diensten op welke dag', () => {
  const periodes = async (van: string, tot: string) => (JSON.parse((await lees(`?van=${van}&tot=${tot}`)).tekst).periodes as any[]).map((een) => [een.van, een.tot, een.services.map((d: any) => d.id)]);
  const NU_IDS = NU.map((d) => d.id);

  it('verdeelt de dagen: tot en met de dag ervoor geldt de oude dienstregeling, vanaf de eerste dag de nieuwe', async () => {
    expect(await periodes('2026-07-01', '2026-07-31')).toEqual([['2026-07-01', '2026-07-04', NU_IDS], ['2026-07-05', '2026-07-31', ['n-05']]]);
    expect(await periodes('2026-07-04', '2026-07-05')).toEqual([['2026-07-04', '2026-07-04', NU_IDS], ['2026-07-05', '2026-07-05', ['n-05']]]);
  });

  it.each([
    ['één dag', '2026-07-04', '2026-07-04', NU_IDS], ['één dag, de eerste van de nieuwe', '2026-07-05', '2026-07-05', ['n-05']],
    ['alles voor de nieuwe', '2026-06-01', '2026-07-04', NU_IDS], ['alles in de nieuwe', '2026-07-05', '2027-01-31', ['n-05']],
    ['alles van voor de eerste dienstregeling', '2020-01-01', '2020-01-02', NU_IDS],
  ])('%s: één periode, welke dag het vandaag ook is', async (_wat, van, tot, ids) => {
    for (const vandaag of ['2026-06-15', '2026-07-05']) {
      vi.setSystemTime(new Date(`${vandaag}T10:00:00Z`));
      expect(await periodes(van, tot), vandaag).toEqual([[van, tot, ids]]);
    }
  });

  it('geeft elke dienst met al haar velden, en geen versienummer: dit is geen lijst om te bewaren', async () => {
    const res = await lees('?van=2026-06-15&tot=2026-06-15');
    expect(JSON.parse(res.tekst)).toEqual({ periodes: [{ van: '2026-06-15', tot: '2026-06-15', services: NU }] });
    expect(res.kop).not.toHaveProperty(REVISIE);
    expect(res.kop).toMatchObject({ 'cache-control': 'no-store' });
  });

  it('zonder dienstregelingen gelden alle diensten elke dag', async () => {
    mem.dienstregelingen = [];
    expect(await periodes('2026-07-01', '2026-07-31')).toEqual([['2026-07-01', '2026-07-31', mem.services.map((d: any) => d.id)]]);
  });

  it('leest de diensten één keer en verder niets', async () => {
    await lees();
    const verloop = await volgOpslag();
    await lees('?van=2026-07-01&tot=2026-07-31');
    expect(verloop).toEqual([[PER_VERSIE]]);
  });

  it.each(['?van=2026-07-01', '?tot=2026-07-01', '?van=&tot=2026-07-01', '?van=2026-07-02&tot=2026-07-01', '?van=1/7/2026&tot=2026-07-02', '?van=2026-07-01&tot=morgen', '?van[]=2026-07-01&van[]=2026-07-02&tot=2026-07-03'])(
    'met "%s": een 400 met een gewone zin, en de diensten worden niet gelezen', async (zoek) => {
      await lees(); // De eerste vraag van een aanmelding noteert ook de aanwezigheid.
      const verloop = await volgOpslag();
      const res = await ruw(zoek);
      expect([res.status, res.tekst]).toEqual([400, '{"error":"Geef een geldige eerste en laatste dag."}']);
      expect(verloop).toEqual([]);
    });
});

describe('dienstoverzicht lezen: het versienummer in de kop', () => {
  it.each(['', '?versie=dr-jul'])('hoort bij precies de lijst in hetzelfde antwoord ("%s")', async (zoek) => {
    const res = await lees(zoek);
    expect(res.kop[REVISIE]).toBe(revisionOf(JSON.parse(res.tekst)));
  });

  it('is anders zodra er één veld wijzigt, en weer hetzelfde als het teruggezet is', async () => {
    const eerst = (await lees()).kop[REVISIE];
    const gezien = new Set([eerst]);
    const velden = Object.keys(VOLUIT).filter((veld) => veld !== 'dienstregelingId');
    for (const veld of velden) {
      mem.services = [{ ...VOLUIT, [veld]: veld === 'varianten' ? VOLUIT.varianten.slice(0, 1) : 'anders' }, KORT, TWEE_DELEN];
      gezien.add((await lees()).kop[REVISIE]);
    }
    expect(gezien.size).toBe(velden.length + 1);
    mem.services = [VOLUIT, LATER, KORT, TWEE_DELEN];
    expect((await lees()).kop[REVISIE]).toBe(eerst);
  });

  it.each([['', '', NU], ['?versie=dr-jul', '?versie=%20dr-jul', [LATER]]])('daarmee is de gelezen lijst te bewaren, en met dat van daarvoor niet meer ("%s")', async (lezen, bewaren, lijst) => {
    const eerst = await lees(lezen);
    const nieuw = lijst.map((dienst, i) => (i === 0 ? { ...dienst, startTime: '04:00' } : dienst));
    const bewaard = await bewaar(bewaren, eerst.kop[REVISIE], nieuw);
    expect(bewaard.status, bewaard.tekst).toBe(200);
    const daarna = await lees(lezen);
    expect(daarna.kop[REVISIE]).toBe(bewaard.kop[REVISIE]);
    expect(daarna.kop[REVISIE]).not.toBe(eerst.kop[REVISIE]);
    expect(JSON.parse(daarna.tekst)[0].startTime).toBe('04:00');
    const teLaat = await bewaar(bewaren, eerst.kop[REVISIE], nieuw);
    expect([teLaat.status, JSON.parse(teLaat.tekst).conflict]).toEqual([409, 'revision']);
  });
});

// Het bewaren haalt de versie op dezelfde manier uit het adres als het lezen.
describe('dienstoverzicht bewaren: welke versie', () => {
  it.each(['?versie=bestaat-niet', '?versie=dr-sep&versie=dr-jul'])('met "%s": dezelfde 404, en er wordt niets bewaard', async (zoek) => {
    const { kop } = await lees();
    const voor = JSON.stringify(mem.services);
    const res = await bewaar(zoek, kop[REVISIE], [{ ...VOLUIT, startTime: '04:00' }, KORT, TWEE_DELEN]);
    expect([res.status, res.tekst]).toEqual([404, ONBEKEND]);
    expect(JSON.stringify(mem.services)).toBe(voor);
  });

  it('een dienst zonder eigen versie, zoals uit een Excel, komt in de gevraagde versie, en de lijst van vandaag blijft staan', async () => {
    const { kop } = await lees('?versie=dr-jul');
    const { dienstregelingId: _weg, ...zonder } = LATER;
    const res = await bewaar('?versie=dr-jul', kop[REVISIE], [{ ...zonder, startTime: '04:00' }]);
    expect(res.status, res.tekst).toBe(200);
    expect(JSON.parse((await lees('?versie=dr-jul')).tekst)).toEqual([{ ...LATER, startTime: '04:00' }]);
    expect((await lees()).tekst).toBe(JSON.stringify(NU));
  });
});

describe('dienstoverzicht lezen: het antwoord', () => {
  it('heeft dezelfde kopregels als de omleidingen ernaast, en de browser mag het niet bewaren', async () => {
    const res = await lees();
    const ernaast = await fetch(`${baseUrl}/api/diversions`, { headers: { Authorization: 'Bearer tok-planner', 'X-Device-Token': 'dev-ok' } });
    await ernaast.arrayBuffer();
    expect(Object.keys(res.kop)).toEqual(Object.keys(Object.fromEntries(ernaast.headers)));
    expect(res.kop).toMatchObject({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  });

  it.each([['', undefined], ['?versie=%20dr-jul', 'dr-jul']])('leest de diensten één keer en verder niets, en schrijft niets ("%s")', async (zoek, versieId) => {
    await lees(); // De eerste vraag van een aanmelding noteert ook de aanwezigheid.
    const logboek = volgLogboek();
    const verloop = await volgOpslag();
    const voor = JSON.stringify([mem.services, mem.dienstregelingen]);
    await lees(zoek);
    expect(verloop).toEqual([[LEZING, { versieId }]]);
    expect(JSON.stringify([mem.services, mem.dienstregelingen])).toBe(voor);
    expect(logboek).toEqual([]);
    expect([mem.emailsSent, mem.pushesSent, mem.activity]).toEqual([[], [], []]);
  });
});

describe('dienstoverzicht lezen: als het lezen mislukt', () => {
  it.each([
    ['een gewone fout', new Error('geheime oorzaak')],
    ['een fout van de database', { code: '57014', message: 'geheime oorzaak' }],
    ['een tabel die niet bestaat', { code: 'PGRST205', message: 'geheime oorzaak' }],
    ['een fout zonder inhoud', null],
  ])('%s: een 500 met een gewone zin, en de oorzaak staat alleen in het logboek van de server', async (_wat, met) => {
    const logboek = volgLogboek();
    const verloop = await volgOpslag({ met });
    for (const [i, zoek] of ['', '?versie=dr-jul', '?van=2026-07-01&tot=2026-07-31'].entries()) {
      const res = await ruw(zoek);
      expect([res.status, res.tekst], zoek).toEqual([500, FOUT]);
      expect(res.kop, zoek).not.toHaveProperty(REVISIE);
      expect(logboek.slice(i), zoek).toEqual([['error', 'Error reading services data:', met]]);
    }
    expect(verloop.filter(([functie]) => functie === LEZING || functie === PER_VERSIE), 'één poging per vraag').toHaveLength(3);
  });

  it('is de versie weg, dan is dat geen fout van de server: een 404, en geen regel in het logboek', async () => {
    const logboek = volgLogboek();
    await volgOpslag({ met: new DienstregelingOnbekend('dr-jul') });
    const res = await ruw('?versie=dr-jul');
    expect([res.status, res.tekst]).toEqual([404, ONBEKEND]);
    expect(logboek).toEqual([]);
  });
});
