import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Wat de schermen van Techniek zelf uitrekenen, wat ze aan de server vragen en
 * hoe ze een weigering lezen (src/lib/techniek.ts). Alleen `apiFetch` is
 * vervangen, de rest is echt.
 */
const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }));
vi.mock('./api', () => ({ apiFetch: apiFetchMock }));

import { maakWerkRapport } from '../../shared/werkTelling';
import {
  TechniekFout, bewaarVoertuig, bewaarWerkprestatie, dagenTot, laadDefecten, laadOpenDefectenAantal, laadVoertuigVervaldata, laadVoertuigWerken,
  laadVoertuigen, laadVoertuigenKort, laadWerkRapport, laadWerkprestaties, maakVoertuig, maakWerkprestatie, meldDefect, urenMetEenheid, urenTekst,
  urenTussen, vandaagIso, verwijderVoertuig, verwijderWerkprestatie, wijzigDefect, zetVoertuigVervaldatum,
  type DefectMeldingBody, type DefectPatch, type VehicleBody, type VehicleExpiryBody, type WerkprestatieBody,
} from './techniek';

const antwoord = (status: number, inhoud?: unknown) => new Response(inhoud === undefined ? null : typeof inhoud === 'string' ? inhoud : JSON.stringify(inhoud), { status });

beforeEach(() => {
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation(async () => antwoord(200, []));
});
afterEach(() => { vi.useRealTimers(); });

/** Wat er naar de server ging: het adres, de methode en wat er meegestuurd werd. */
const gevraagd = () => apiFetchMock.mock.calls.map(([adres, init]) => ({ adres, methode: init?.method ?? 'GET', body: init?.body === undefined ? undefined : JSON.parse(init.body) }));

describe('uren tussen twee tijden', () => {
  it.each([
    ['een gewone voormiddag', '08:00', '12:00', 4],
    ['een half uur', '08:15', '08:45', 0.5],
    ['vanaf middernacht', '00:00', '00:15', 0.25],
    ['voorbij middernacht', '22:00', '02:30', 4.5],
    ['van de laatste minuut naar de eerste', '23:59', '00:14', 0.25],
    ['bijna een hele dag', '08:00', '07:45', 23.75],
    ['begin gelijk aan einde is nul, geen hele dag', '08:00', '08:00', 0],
  ])('%s: %s tot %s', (_wat, begin, einde, uren) => {
    expect(urenTussen(begin, einde)).toBe(uren);
  });

  it('rondt af op het dichtste kwartier, naar beneden en naar boven', () => {
    const vanaf8 = (minuten: number) => urenTussen('08:00', `08:${String(minuten).padStart(2, '0')}`);
    expect([0, 7, 8, 15, 22, 23, 37, 38, 52, 53].map(vanaf8)).toEqual([0, 0, 0.25, 0.25, 0.25, 0.5, 0.5, 0.75, 0.75, 1]);
  });

  it('spaties rond een tijd tellen niet mee', () => {
    expect(urenTussen(' 08:00', '09:30 ')).toBe(1.5);
  });

  it.each(['', '24:00', '08:60', '8:00', '08.00', '08:0', '08:00:00', 'acht uur', '-1:00'])('een tijd die niet bestaat (%j) geeft niets, vooraan en achteraan', (vreemd) => {
    expect(urenTussen(vreemd, '09:00')).toBeNull();
    expect(urenTussen('07:00', vreemd)).toBeNull();
  });
});

describe('vandaag en de dagen tot een datum', () => {
  it.each([
    ['net na middernacht', new Date(2026, 0, 5, 0, 1), '2026-01-05', 429],
    ['net voor middernacht', new Date(2026, 11, 31, 23, 59), '2026-12-31', 69],
    ['een maand en een dag met één cijfer', new Date(2027, 2, 9, 12, 0), '2027-03-09', 1],
  ])('vandaag is de dag op de klok van het toestel: %s', (_wat, nu, dag, dagen) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(nu);
    expect(vandaagIso()).toBe(dag);
    // Zonder een tweede dag wordt er vanaf vandaag geteld.
    expect(dagenTot(dag)).toBe(0);
    expect(dagenTot('2027-03-10')).toBe(dagen);
  });

  it.each([
    ['vandaag', '2026-12-25', '2026-12-25', 0],
    ['morgen', '2026-12-26', '2026-12-25', 1],
    ['gisteren, dus verlopen', '2026-12-24', '2026-12-25', -1],
    ['over een maandeinde', '2026-12-01', '2026-11-28', 3],
    ['over een jaareinde', '2027-01-01', '2026-12-31', 1],
    ['over een schrikkeldag', '2028-03-01', '2028-02-28', 2],
    ['over het begin van de zomertijd', '2026-03-30', '2026-03-28', 2],
    ['over het einde van de zomertijd', '2026-10-26', '2026-10-24', 2],
    ['een jaar geleden', '2025-12-25', '2026-12-25', -365],
  ])('%s', (_wat, dag, vandaag, dagen) => {
    expect(dagenTot(dag, vandaag)).toBe(dagen);
  });
});

describe('uren als tekst', () => {
  it.each([[0, '0'], [1, '1'], [1.5, '1,5'], [0.25, '0,25'], [2.333, '2,33'], [0.125, '0,13'], [1234.5, '1.234,5']])('%s wordt %s', (uren, tekst) => {
    expect(urenTekst(uren)).toBe(tekst);
    // Met een smalle vaste spatie ertussen, zodat de eenheid niet alleen op een regel komt.
    expect(urenMetEenheid(uren)).toBe(`${tekst}\u202Fu`);
  });
});

describe('een weigering van de server', () => {
  const fout = async (res: Response) => {
    apiFetchMock.mockResolvedValueOnce(res);
    return laadOpenDefectenAantal().then(() => { throw new Error('er kwam geen fout'); }, (err: unknown) => {
      expect(err).toBeInstanceOf(TechniekFout);
      expect(err).toBeInstanceOf(Error);
      const { message, status, veldfouten } = err as TechniekFout;
      return { message, status, veldfouten };
    });
  };

  it('de uitleg gaat voor op de titel, en de fout per veld gaat mee', async () => {
    expect(await fout(antwoord(400, { error: 'Ongeldige invoer', details: 'bus: Kies een bus', veldfouten: { vehicleId: 'Kies een bus' } })))
      .toEqual({ message: 'bus: Kies een bus', status: 400, veldfouten: { vehicleId: 'Kies een bus' } });
  });

  it('zonder uitleg telt de titel, zonder veldfouten is dat null', async () => {
    expect(await fout(antwoord(404, { error: 'Voertuig niet gevonden.' }))).toEqual({ message: 'Voertuig niet gevonden.', status: 404, veldfouten: null });
    expect(await fout(antwoord(409, { error: 'Bestaat al.', details: '', veldfouten: {} }))).toEqual({ message: 'Bestaat al.', status: 409, veldfouten: null });
  });

  it.each([
    ['een leeg antwoord', undefined],
    ['een pagina in plaats van gegevens', '<!doctype html><p>stuk</p>'],
    ['niets', 'null'],
    ['een antwoord zonder uitleg', {}],
  ])('%s geeft de vaste zin met de code', async (_wat, inhoud) => {
    expect(await fout(antwoord(502, inhoud))).toEqual({ message: 'Er ging iets mis (code 502).', status: 502, veldfouten: null });
  });

  it('een geslaagd antwoord zonder inhoud geeft niets terug, en een ander geslaagd antwoord zijn inhoud', async () => {
    apiFetchMock.mockResolvedValueOnce(antwoord(204));
    expect(await verwijderVoertuig('v1')).toBeUndefined();
    apiFetchMock.mockResolvedValueOnce(antwoord(201, { id: 'v2' }));
    expect(await maakVoertuig({} as VehicleBody)).toEqual({ id: 'v2' });
  });

  it('valt de verbinding weg, dan komt die fout zelf door', async () => {
    const weg = new TypeError('Failed to fetch');
    apiFetchMock.mockRejectedValueOnce(weg);
    await expect(laadOpenDefectenAantal()).rejects.toBe(weg);
  });
});

describe('wat er gevraagd wordt', () => {
  it.each([
    ['zonder keuze', {}, '/api/defecten'],
    ['alles van één bus', { status: 'alles', vehicleId: 'v 1/2' }, '/api/defecten?status=alles&vehicleId=v+1%2F2'],
    ['alles samen', { status: 'uitgevoerd', vehicleId: 'v1', sinds: '2026-12-01', mijn: true, limit: 2000 }, '/api/defecten?status=uitgevoerd&vehicleId=v1&sinds=2026-12-01&mijn=1&limit=2000'],
    ['lege waarden blijven weg', { status: undefined, vehicleId: '', sinds: '', mijn: false, limit: 0 }, '/api/defecten'],
  ] as const)('het gele boek, %s', async (_wat, vraag, adres) => {
    await laadDefecten(vraag);
    expect(gevraagd()).toEqual([{ adres, methode: 'GET', body: undefined }]);
  });

  it('het gele boek zonder iets mee te geven', async () => {
    await laadDefecten();
    expect(gevraagd()).toEqual([{ adres: '/api/defecten', methode: 'GET', body: undefined }]);
  });

  it.each([
    ['zonder keuze', {}, ''],
    ['alles samen', { van: '2026-12-01', tot: '2026-12-31', vehicleId: 'v1', mecanicienId: '5', limit: 200 }, '?van=2026-12-01&tot=2026-12-31&vehicleId=v1&mecanicienId=5&limit=200'],
    ['lege waarden blijven weg', { van: '', tot: undefined, vehicleId: '', mecanicienId: undefined }, ''],
  ])('de werkprestaties, %s', async (_wat, vraag, deel) => {
    await laadWerkprestaties(vraag);
    expect(gevraagd()).toEqual([{ adres: `/api/werkprestaties${deel}`, methode: 'GET', body: undefined }]);
  });

  it.each([
    ['zonder keuze', undefined, ''],
    ['een periode', { van: '2026-01-01', tot: '2026-12-31', limit: 5000 }, '?van=2026-01-01&tot=2026-12-31&limit=5000'],
    ['lege waarden blijven weg', { van: '', tot: undefined }, ''],
  ])('de werken aan één bus, %s', async (_wat, vraag, deel) => {
    await laadVoertuigWerken('v 1/2', vraag);
    expect(gevraagd()).toEqual([{ adres: `/api/vehicles/v%201%2F2/werken${deel}`, methode: 'GET', body: undefined }]);
  });

  it('de voertuigen: allemaal, of zonder wat uit dienst is', async () => {
    await laadVoertuigen();
    await laadVoertuigen(false);
    await laadVoertuigen(true);
    await laadVoertuigenKort();
    expect(gevraagd().map((v) => v.adres)).toEqual(['/api/vehicles', '/api/vehicles', '/api/vehicles?actief=1', '/api/vehicles?actief=1']);
  });

  it('de andere lijsten', async () => {
    await laadVoertuigVervaldata();
    await laadOpenDefectenAantal();
    const rapport = maakWerkRapport({ jaar: 2026, vandaag: '2026-12-30', dit: [], vorig: [], naamVan: () => undefined });
    apiFetchMock.mockResolvedValueOnce(antwoord(200, rapport));
    expect(await laadWerkRapport(2026)).toEqual(rapport);
    expect(gevraagd()).toEqual(['/api/vehicle-expiries', '/api/defecten/aantal-open', '/api/werkprestaties/rapport?jaar=2026'].map((adres) => ({ adres, methode: 'GET', body: undefined })));
  });

  it('een rapport zonder telling (een server van vóór de statistiek) is een fout, geen lege statistiek', async () => {
    apiFetchMock.mockResolvedValueOnce(antwoord(200, { jaar: 2026, totaalUren: 3, aantal: 1, perBus: [], perMecanicien: [], perWerkcode: [] }));
    await expect(laadWerkRapport(2026)).rejects.toThrow('Kon de statistiek niet laden.');
    expect(gevraagd().map((v) => v.adres)).toEqual(['/api/werkprestaties/rapport?jaar=2026']);
  });
});

describe('wat er bewaard wordt', () => {
  const VOERTUIG = { busnr: '013 099', type: 'lijnbus', categorie: 'bus', status: 'actief' } as VehicleBody;
  const WERK = { datum: '2026-12-24', vehicleId: null, werkcode: 'H', omschrijving: 'Lamp vervangen', werkuren: 0.5 } as WerkprestatieBody;
  const MELDING: DefectMeldingBody = { vehicleId: 'v1', werktype: 'T', omschrijving: 'Lamp stuk' };
  const AFGEHANDELD = { status: 'uitgevoerd', manuren: 0 } as DefectPatch;
  const VERVAL = { soort: 'keuring', validUntil: '2027-06-30', opmerking: null } as VehicleExpiryBody;

  it.each<[string, () => Promise<unknown>, { adres: string; methode: string; body: unknown }]>([
    ['een nieuw voertuig', () => maakVoertuig(VOERTUIG), { adres: '/api/vehicles', methode: 'POST', body: VOERTUIG }],
    ['een gewijzigd voertuig', () => bewaarVoertuig('v 1/2', VOERTUIG), { adres: '/api/vehicles/v%201%2F2', methode: 'PUT', body: VOERTUIG }],
    ['een voertuig weg', () => verwijderVoertuig('v 1/2'), { adres: '/api/vehicles/v%201%2F2', methode: 'DELETE', body: undefined }],
    ['een vervaldatum', () => zetVoertuigVervaldatum('v 1/2', VERVAL), { adres: '/api/vehicles/v%201%2F2/vervaldata', methode: 'PUT', body: VERVAL }],
    ['een nieuwe melding', () => meldDefect(MELDING), { adres: '/api/defecten', methode: 'POST', body: MELDING }],
    ['een afgehandelde melding', () => wijzigDefect('d 1/2', AFGEHANDELD), { adres: '/api/defecten/d%201%2F2', methode: 'PATCH', body: AFGEHANDELD }],
    ['een nieuw werk', () => maakWerkprestatie(WERK), { adres: '/api/werkprestaties', methode: 'POST', body: WERK }],
    ['een gewijzigd werk', () => bewaarWerkprestatie('w 1/2', WERK), { adres: '/api/werkprestaties/w%201%2F2', methode: 'PUT', body: WERK }],
    ['een werk weg', () => verwijderWerkprestatie('w 1/2'), { adres: '/api/werkprestaties/w%201%2F2', methode: 'DELETE', body: undefined }],
  ])('%s', async (_wat, doe, verwacht) => {
    apiFetchMock.mockResolvedValueOnce(antwoord(200, { success: true }));
    expect(await doe()).toEqual({ success: true });
    expect(gevraagd()).toEqual([verwacht]);
  });
});
