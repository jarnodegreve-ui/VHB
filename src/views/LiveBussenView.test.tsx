import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveBus, LiveBussenAntwoord } from '../../shared/liveBussen';

const { apiJson, online, breed, kaart, maakKaart } = vi.hoisted(() => {
  const kaart = { zet: vi.fn(), toonAlles: vi.fn(), naar: vi.fn(), zoom: vi.fn(), lijst: vi.fn(), stand: vi.fn(), weg: vi.fn() };
  return { apiJson: vi.fn(), online: vi.fn(() => true), breed: vi.fn(() => false), kaart, maakKaart: vi.fn() };
});
vi.mock('../lib/api', () => ({ apiJson }));
const techniek = vi.hoisted(() => ({ laadVoertuigen: vi.fn(), laadVoertuigVervaldata: vi.fn(), laadDefecten: vi.fn() }));
vi.mock('../lib/techniek', () => techniek);
vi.mock('../lib/useOnline', () => ({ useOnline: () => online(), pingBereik: async () => true }));
vi.mock('../lib/useMinWidth', () => ({ useMinWidth: () => breed() }));
// De kaart zelf toetst e2e/live-bussen.spec.ts in echte browsers.
vi.mock('../components/livebussen/kaart', () => ({ maakKaart }));

import { LiveBussenView } from './LiveBussenView';

/** Alle nummers, diensten en plaatsen in dit bestand zijn verzonnen. */
const START = Date.parse('2026-06-15T10:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const bus = (nummer: string, o: Partial<LiveBus> = {}): LiveBus => ({
  bus: nummer, dag: '2026-06-15', lat: 51, lon: 3.5, richting: 90, gemeten: iso(Date.now() - 20_000), loop: '9901', dienst: '901',
  van: 'Oosterdam', naar: 'Westkapel', vertrek: '11:30', aankomst: '12:20', vertraging: 0, vertrektOm: null, volgende: { vertrek: '12:40', naar: 'Oosterdam' }, laatsteRit: false, ...o,
});
const stand = (o: Partial<LiveBussenAntwoord> = {}): LiveBussenAntwoord => ({ staat: 'vers', nu: iso(Date.now()), opgehaald: iso(Date.now()), bussen: [bus('990001')], zonderPlaats: [], ...o });
const PERSOON = { id: '7', name: 'Test Chauffeur', role: 'chauffeur' } as never;
const toon = (shifts: unknown[] = [], wie: object = PERSOON) => render(<LiveBussenView currentUser={wie as never} shifts={shifts as never} />);
const wacht = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const zichtbaar = (aan: boolean) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (aan ? 'visible' : 'hidden') });
  document.dispatchEvent(new Event('visibilitychange'));
};
const schuif = vi.fn();
/** De rijen zelf, niet de defecten in een open rij. */
const rijen = () => [...screen.getByRole('list', { name: 'Bussen' }).children] as HTMLElement[];
/** De rij zelf als knop; in een open rij staat er op een telefoon nog een, naar de kaart. */
const kop = (i = 0) => within(rijen()[i]).getAllByRole('button')[0]!;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  apiJson.mockReset().mockImplementation(async () => stand());
  online.mockReturnValue(true);
  breed.mockReturnValue(false);
  Object.values(kaart).forEach((f) => f.mockReset());
  maakKaart.mockReset().mockReturnValue(kaart);
  Element.prototype.scrollIntoView = schuif;
  schuif.mockReset();
  localStorage.clear();
});
afterEach(() => { cleanup(); zichtbaar(true); vi.useRealTimers(); });

describe('Live voertuigen, de lijst', () => {
  it('toont per bus het volledige nummer, met dienst en loop als titel en de vertraging, zonder de rit', async () => {
    apiJson.mockResolvedValue(stand({ bussen: [bus('990001', { vertraging: 6 })] }));
    toon();
    await wacht();
    expect(rijen()[0].textContent).toBe('990001Dienst 901loop 9901+6\u202Fmin te laat');
    expect(screen.getByText('1 onderweg · bijgewerkt om 12:00')).toBeTruthy();
    expect(screen.getByText(/^Bron: De Lijn/)).toBeTruthy();
  });
  it('toont alleen de tijd: "te laat" en "te vroeg" staan er enkel voor wie het scherm laat voorlezen', async () => {
    apiJson.mockResolvedValue(stand({ bussen: [bus('990001', { vertraging: 6 }), bus('990002', { vertraging: -3 })] }));
    const { container } = toon();
    await wacht();
    const scherm = container.cloneNode(true) as HTMLElement;
    expect(scherm.textContent).toMatch(/te laat.*te vroeg/);
    for (const el of scherm.querySelectorAll('.sr-only')) el.remove();
    expect(scherm.textContent).toContain('+6\u202Fmin');
    expect(scherm.textContent).toContain('−3\u202Fmin');
    expect(scherm.textContent).not.toMatch(/te laat|te vroeg/);
  });
  it('zegt het als iets niet zeker is', async () => {
    apiJson.mockResolvedValue(stand({ bussen: [
      bus('990001', { dienst: null, van: null, naar: null, volgende: null, vertraging: null }),
      bus('990002', { dag: null, loop: null, dienst: null, van: null, naar: null, volgende: null, vertraging: null }),
      bus('990003', { loop: '9903', volgende: null, laatsteRit: true }),
      bus('990004', { loop: '9904', volgende: null }),
      bus('990005', { loop: '9905', van: null, naar: null, volgende: null, vertraging: null }),
      bus('990006', { loop: null, vertraging: null }),
      // Een rit zonder dienst en zonder loop: wat we niet weten is de dienst.
      bus('990007', { loop: null, dienst: null }),
    ] }));
    toon();
    await wacht();
    expect(rijen().map((r) => r.textContent)).toEqual([
      '990001Loop 9901dienst onbekend',
      '990003Dienst 901loop 9903op tijd',
      '990004Dienst 901loop 9904op tijd',
      '990005Dienst 901loop 9905',
      '990002Geen rit',
      '990006Dienst 901',
      '990007Dienst onbekendop tijd',
    ]);
  });
  it('de eigen dienst staat eerst, en alleen het eigen rooster telt', async () => {
    apiJson.mockResolvedValue(stand({ bussen: [bus('990001', { vertraging: 9 }), bus('990002', { dienst: '902', loop: '9902' })] }));
    toon([{ driverId: '7', date: '2026-06-15', line: '902', loopnr: '9902' }, { driverId: '8', date: '2026-06-15', line: '901', loopnr: '9901' }]);
    await wacht();
    expect(rijen().map((r) => [r.textContent?.slice(0, 6), r.textContent?.includes('jouw')])).toEqual([['990002', true], ['990001', false]]);
    expect(rijen()[0].textContent).toContain('jouw dienst');
  });
  it('een plaats van meer dan drie minuten zegt hoe oud ze is, na een kwartier is de bus nergens meer', async () => {
    apiJson.mockResolvedValue(stand({ bussen: [bus('990001'), bus('990002', { loop: '9902', gemeten: iso(START - 250_000) }), bus('990003', { gemeten: iso(START - 1_000_000) })] }));
    toon();
    await wacht();
    expect(rijen().map((r) => r.textContent?.match(/plaats van.*/)?.[0])).toEqual([undefined, 'plaats van 4 minuten geleden']);
    expect(document.body.textContent).not.toMatch(/990003|zonder positie/i);
    expect(kaart.zet.mock.lastCall![0].map((b: { bus: string }) => b.bus)).toEqual(['990001', '990002']);
  });
  it('onder de lijst staan geen voertuigen zonder plaats, ook niet als een server ze nog meestuurt', async () => {
    const oudeServer = { zonderPlaats: ['990008', '990009'] as never };
    apiJson.mockResolvedValue(stand(oudeServer));
    toon();
    await wacht();
    expect(rijen()).toHaveLength(1);
    expect(document.body.textContent).toContain('Bron: De Lijn.');
    expect(document.body.textContent).not.toMatch(/990008|990009|zonder positie/i);
    // Ook niet als er geen enkele bus rijdt.
    apiJson.mockResolvedValue(stand({ ...oudeServer, bussen: [] }));
    await wacht(20_000);
    expect(screen.getByText('Er rijdt nu geen bus')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/990008|990009|zonder positie/i);
  });
});

describe('Live voertuigen, een aangeklikte bus', () => {
  const ALLES = { rit: '412', lijn: '77', dienstUren: [{ van: '05:10', tot: '09:40' }, { van: '15:05', tot: '19:25' }], voertuig: 'Proefmerk 12, elektrisch' };
  const tik = async (i = 0) => { fireEvent.click(kop(i)); await wacht(); };
  /** De regels die openstaan, als [naam, waarde]. */
  const regels = (i = 0) => {
    const paneel = document.getElementById(kop(i).getAttribute('aria-controls')!)!;
    if (paneel.getAttribute('aria-hidden') === 'true') return null;
    return [...paneel.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);
  };
  const open = () => rijen().map((_, i) => kop(i).getAttribute('aria-expanded'));

  it('zet bovenaan de rit en wat erna komt, en zwijgt over wat we niet weten', async () => {
    const zonder = { van: null, naar: null, volgende: null };
    apiJson.mockResolvedValue(stand({ bussen: [
      bus('990001'),
      bus('990002', { loop: '9902', volgende: null, laatsteRit: true }),
      bus('990003', { loop: '9903', volgende: { vertrek: '12:40', naar: null } }),
      bus('990004', { loop: '9904', volgende: null }),
      bus('990005', { loop: '9905', ...zonder }),
    ] }));
    toon();
    await wacht();
    const boven: (string | null | undefined)[] = [];
    for (const i of rijen().keys()) {
      expect(rijen()[i].textContent).not.toMatch(/Oosterdam|daarna|laatste rit/);
      await tik(i);
      const paneel = document.getElementById(kop(i).getAttribute('aria-controls')!)!;
      boven.push(paneel.textContent?.split('Deze rit')[0]);
    }
    expect(boven).toEqual([
      'Oosterdam  naar  Westkapeldaarna 12:40 naar Oosterdam',
      'Oosterdam  naar  Westkapellaatste rit van deze loop',
      'Oosterdam  naar  Westkapeldaarna 12:40',
      'Oosterdam  naar  Westkapel',
      '',
    ]);
  });
  it('klapt open met elke regel die we kennen', async () => {
    apiJson.mockResolvedValue(stand({ bussen: [bus('990001', { ...ALLES, gemeten: '2026-06-15T09:59:07.000Z' })] }));
    toon();
    await wacht();
    expect([open(), regels(), document.body.textContent?.includes('Ritnummer')]).toEqual([['false'], null, false]);
    await tik();
    expect(open()).toEqual(['true']);
    expect(regels()).toEqual([
      ['Ritnummer', '412'], ['Lijn', '77'], ['Deze rit', '11:30–12:20'], ['Dienst rijdt', '05:10–09:40 en 15:05–19:25'],
      ['Voertuig', 'Proefmerk 12, elektrisch'], ['Plaats van', '11:59:07'],
    ]);
  });
  it('wat we niet weten staat er niet: zonder dienstopbouw, zonder dienst, zonder rit', async () => {
    const zonderRit = { van: null, naar: null, vertrek: null, aankomst: null, volgende: null };
    apiJson.mockResolvedValue(stand({ bussen: [
      bus('990001', { ...zonderRit, ...ALLES, lijn: null, dienstUren: [{ van: '14:05', tot: '18:20' }] }),
      bus('990002', { ...zonderRit, loop: '9902', dienst: null, rit: '412', lijn: null, dienstUren: [], voertuig: null }),
      bus('990003', { ...zonderRit, loop: null, dag: null, dienst: null, rit: null, lijn: null, dienstUren: [], voertuig: 'Proefmerk 12' }),
    ] }));
    toon();
    await wacht();
    const namen: unknown[] = [];
    for (const i of [0, 1, 2]) { await tik(i); namen.push(regels(i)!.map(([naam]) => naam)); }
    expect(namen).toEqual([['Ritnummer', 'Dienst rijdt', 'Voertuig', 'Plaats van'], ['Ritnummer', 'Plaats van'], ['Voertuig', 'Plaats van']]);
  });
  it('een server die de nieuwe velden nog niet kent: het scherm werkt, met wat er is', async () => {
    toon();
    await wacht();
    await tik();
    expect(regels()).toEqual([['Deze rit', '11:30–12:20'], ['Plaats van', '11:59:40']]);
  });
  it('hoogstens één bus staat open, en verversen sluit niets', async () => {
    apiJson.mockImplementation(async () => stand({ bussen: [bus('990001', ALLES), bus('990002', { ...ALLES, loop: '9902' })] }));
    toon();
    await wacht();
    await tik(0);
    await tik(1);
    expect(open()).toEqual(['false', 'true']);
    await wacht(20_000);
    expect([open(), regels(0), regels(1)!.at(-1)]).toEqual([['false', 'true'], null, ['Plaats van', '12:00:00']]);
    // Een tweede tik op dezelfde rij laat ze open.
    await tik(1);
    expect(open()).toEqual(['false', 'true']);
  });
});

describe('Live voertuigen, van de open rij naar de kaart', () => {
  const knop = () => screen.queryByRole('button', { name: 'Toon op de kaart' });
  /** Alles wat naar de kaart schoof, niet naar een rij. */
  const naarKaart = () => schuif.mock.contexts.filter((el) => !(el as HTMLElement).id.startsWith('live-bus-')).length;
  const klik = async (el: HTMLElement) => { fireEvent.click(el); await wacht(); };

  it('op een telefoon: de eerste tik laat de pagina staan, de knop en een tweede tik schuiven naar de kaart', async () => {
    toon();
    await wacht();
    expect(knop()).toBeNull();
    await klik(kop());
    expect([naarKaart(), kaart.naar.mock.calls]).toEqual([0, [['990001']]]);
    await klik(knop()!);
    expect([naarKaart(), kaart.naar.mock.calls.length, kop().getAttribute('aria-expanded')]).toEqual([1, 2, 'true']);
    await klik(kop());
    expect([naarKaart(), kaart.naar.mock.calls.length, kop().getAttribute('aria-expanded')]).toEqual([2, 3, 'true']);
  });
  it('op een computer staat de kaart ernaast: geen knop', async () => {
    breed.mockReturnValue(true);
    toon();
    await wacht();
    await klik(kop());
    expect(kop().getAttribute('aria-expanded')).toBe('true');
    expect(knop()).toBeNull();
  });
  it('kon de kaart niet laden, dan brengt de knop naar het vak dat dat zegt', async () => {
    maakKaart.mockImplementation(() => { throw new Error('geen kaart'); });
    toon();
    await wacht();
    await klik(kop());
    expect(naarKaart()).toBe(0);
    await klik(knop()!);
    expect(naarKaart()).toBe(1);
    expect(screen.getByText(/De kaart kon niet laden/)).toBeTruthy();
  });
});

describe('Live voertuigen, de lijst en de kaart', () => {
  const drie = () => stand({ bussen: [bus('990001'), bus('990002', { loop: '9902', vertraging: 6 }), bus('990003', { loop: '9903' })] });
  /** Wat de kaart van haar scherm kreeg om een tik te melden. */
  const tikOpKaart = async (nummer: string | null) => { act(() => maakKaart.mock.calls[0][1].opKies(nummer)); await wacht(); };
  const nummers = () => rijen().map((r) => r.textContent?.slice(0, 6));
  const gekozen = () => rijen().filter((r) => r.getAttribute('aria-current') === 'true').map((r) => r.textContent?.slice(0, 6));

  it('de kaart krijgt elke bus met haar volledige naam, en de vertraging alleen als ze telt', async () => {
    apiJson.mockResolvedValue(drie());
    toon();
    await wacht();
    const [bussen, keuze] = kaart.zet.mock.lastCall!;
    expect(keuze).toBeNull();
    expect(bussen.map((b: { bus: string; laat: string | null; naam: string }) => [b.bus, b.laat, b.naam])).toEqual([
      ['990001', null, 'Bus 990001, Oosterdam naar Westkapel, op tijd'],
      ['990002', '+6', 'Bus 990002, Oosterdam naar Westkapel, 6 minuten te laat'],
      ['990003', null, 'Bus 990003, Oosterdam naar Westkapel, op tijd'],
    ]);
  });
  it('een tik op een rij brengt de kaart naar die bus, ook een tweede keer, en dan komt de kaart in beeld', async () => {
    apiJson.mockResolvedValue(drie());
    toon();
    await wacht();
    expect(kaart.naar).not.toHaveBeenCalled();
    fireEvent.click(kop(2));
    expect(schuif.mock.contexts.map((el) => (el as HTMLElement).id)).toEqual(['live-bus-990003']);
    fireEvent.click(kop(2));
    expect(kaart.naar.mock.calls).toEqual([['990003'], ['990003']]);
    expect(schuif).toHaveBeenCalledTimes(2);
    expect(gekozen()).toEqual(['990003']);
    // De lijst zelf verspringt niet onder de vinger.
    expect(nummers()).toEqual(['990002', '990001', '990003']);
  });
  it('de pagina schuift bij de tik zelf, nooit pas als de kaart er is', async () => {
    maakKaart.mockImplementation(() => { throw new Error('kapot'); });
    apiJson.mockImplementation(async () => drie());
    toon();
    fireEvent.click(await vi.waitFor(() => kop(2)));
    fireEvent.click(kop(2));
    const bijDeTik = schuif.mock.calls.length;
    await wacht();
    maakKaart.mockReset().mockReturnValue(kaart);
    fireEvent.click(screen.getByRole('button', { name: 'Opnieuw' }));
    await wacht(10_000);
    expect(kaart.naar.mock.calls).toEqual([['990003']]);
    expect(schuif).toHaveBeenCalledTimes(bijDeTik);
  });
  it('verversen verschuift de kaart niet: alleen een tik doet dat', async () => {
    apiJson.mockImplementation(async () => drie());
    toon();
    await wacht();
    fireEvent.click(within(rijen()[2]).getByRole('button'));
    await wacht(60_000);
    expect(apiJson).toHaveBeenCalledTimes(4);
    expect(kaart.naar).toHaveBeenCalledTimes(1);
    expect(maakKaart).toHaveBeenCalledTimes(1);
  });
  it('valt de kaart weg en komt ze terug, dan staat ze waar ze stond en verspringt er niets', async () => {
    const WAAR = { lat: 50.9, lon: 4.2, zoom: 13 };
    kaart.stand.mockReturnValue(WAAR);
    apiJson.mockImplementation(async () => drie());
    toon();
    await wacht();
    expect(maakKaart.mock.calls[0][1].begin).toBeNull();
    fireEvent.click(kop(2));
    fireEvent.click(kop(2));
    // Eerst ruim vijf minuten geen gegevens, dan geen enkele bus onderweg.
    for (const zonder of [{ staat: 'geen_antwoord' as const, opgehaald: null, bussen: [] }, { bussen: [] }]) {
      apiJson.mockImplementation(async () => stand(zonder));
      await wacht(320_000);
      expect(screen.queryByRole('region', { name: 'Kaart met de bussen' })).toBeNull();
      apiJson.mockImplementation(async () => drie());
      await wacht(20_000);
      expect(maakKaart.mock.lastCall![1].begin).toEqual(WAAR);
    }
    expect(maakKaart).toHaveBeenCalledTimes(3);
    expect(kaart.naar).toHaveBeenCalledTimes(2);
    expect(schuif).toHaveBeenCalledTimes(2);
    // Een nieuwe tik, ook op dezelfde rij, telt gewoon weer.
    fireEvent.click(kop(2));
    expect(kaart.naar).toHaveBeenCalledTimes(3);
    expect(schuif).toHaveBeenCalledTimes(3);
  });
  it('telefoon: een bus die op de kaart gekozen is staat bovenaan, een tweede tik of een tik ernaast laat ze los', async () => {
    apiJson.mockResolvedValue(drie());
    toon();
    await wacht();
    await tikOpKaart('990003');
    expect(nummers()[0]).toBe('990003');
    expect(gekozen()).toEqual(['990003']);
    expect(kaart.naar).not.toHaveBeenCalled();
    await tikOpKaart('990003');
    expect(gekozen()).toEqual([]);
    await tikOpKaart('990001');
    await tikOpKaart(null);
    expect(gekozen()).toEqual([]);
    expect(nummers()).toEqual(['990002', '990001', '990003']);
  });
  it('computer: de volgorde blijft, en de lijst schuift naar de rij', async () => {
    breed.mockReturnValue(true);
    apiJson.mockResolvedValue(drie());
    toon();
    await wacht();
    await tikOpKaart('990003');
    expect(nummers()).toEqual(['990002', '990001', '990003']);
    expect(schuif.mock.contexts.map((el) => (el as HTMLElement).id)).toEqual(['live-bus-990003']);
    // Een tweede tik laat los, en dan schuift er niets.
    await tikOpKaart('990003');
    expect(schuif).toHaveBeenCalledTimes(1);
  });
  it('wordt het venster breed terwijl er op de kaart een bus gekozen is, dan schuift er niets', async () => {
    apiJson.mockImplementation(async () => drie());
    toon();
    await wacht();
    await tikOpKaart('990003');
    breed.mockReturnValue(true);
    await wacht(20_000);
    expect(gekozen()).toEqual(['990003']);
    expect(schuif).not.toHaveBeenCalled();
  });
  it('de knoppen van de kaart, en de naam van de bron met haar link', async () => {
    toon();
    await wacht();
    fireEvent.click(screen.getByRole('button', { name: 'Dichterbij' }));
    fireEvent.click(screen.getByRole('button', { name: 'Verder weg' }));
    fireEvent.click(screen.getByRole('button', { name: 'Toon alle bussen' }));
    expect(kaart.zoom.mock.calls).toEqual([[1], [-1]]);
    expect(kaart.toonAlles).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: '© OpenStreetMap-bijdragers' }).getAttribute('href')).toBe('https://www.openstreetmap.org/copyright');
  });
  it('lukt de kaart niet, dan blijft de lijst volledig, en "Opnieuw" probeert het nog eens', async () => {
    maakKaart.mockImplementationOnce(() => { throw new Error('kapot'); });
    apiJson.mockResolvedValue(drie());
    toon();
    await wacht();
    expect(screen.getByRole('status').textContent).toContain('De kaart kon niet laden. De lijst werkt gewoon verder.');
    fireEvent.click(within(rijen()[2]).getByRole('button'));
    expect(gekozen()).toEqual(['990003']);
    fireEvent.click(screen.getByRole('button', { name: 'Opnieuw' }));
    await wacht();
    expect(screen.queryByText(/De kaart kon niet laden/)).toBeNull();
    // De bus die intussen gekozen was, staat meteen in beeld.
    expect(kaart.naar).toHaveBeenCalledWith('990003');
  });
  it('ruimt de kaart op als het scherm weg is', async () => {
    const { unmount } = toon();
    await wacht();
    unmount();
    expect(kaart.weg).toHaveBeenCalledTimes(1);
  });
});

describe('Live voertuigen, defecten en keuring bij een bus', () => {
  const PLANNER = { id: '8', name: 'Test Planner', role: 'planner' };
  const voertuig = (id: string, busnr: string, o: object = {}) => ({ id, busnr, categorie: 'bus', status: 'actief', type: 'lijnbus', nummerplaat: '1-PRO-001', ...o });
  const defect = (id: string, o: object = {}) => ({ id, vehicleId: 'v1', busnr: '990 001', gemeldOp: '2026-06-10T22:30:00Z', gemeldDoor: '55', gemeldDoorNaam: 'Technieker A', werktype: 'T', omschrijving: 'Deur sluit traag', status: 'open', opmerking: 'Technieker A kijkt ernaar', ...o });
  const tik = async (i = 0) => { fireEvent.click(kop(i)); await wacht(); };
  const vragen = () => Object.values(techniek).map((f) => f.mock.calls.length);
  const tegel = () => screen.queryByRole('button', { name: /^Defecten/ });
  beforeEach(() => {
    techniek.laadVoertuigen.mockReset().mockResolvedValue([voertuig('v1', '990 001'), voertuig('v2', '990002')]);
    techniek.laadVoertuigVervaldata.mockReset().mockResolvedValue([{ vehicleId: 'v1', soort: 'keuring', validUntil: '2026-06-20' }]);
    techniek.laadDefecten.mockReset().mockImplementation(async ({ vehicleId }) => (vehicleId === 'v1' ? [defect('d1'), defect('d2', { werktype: 'I', omschrijving: 'Lader rij 4 werkt niet' })] : []));
    apiJson.mockImplementation(async () => stand({ bussen: [bus('990001'), bus('990002', { loop: '9902' })] }));
  });

  it.each([['planner', PLANNER], ['admin', { ...PLANNER, role: 'admin' }]])('%s: twee tegels, en na een tik de lijst zonder wie het meldde', async (_wie, wie) => {
    toon([], wie);
    await wacht();
    // Zolang er geen bus open is vertrekt er niets.
    expect(vragen()).toEqual([0, 0, 0]);
    await tik();
    expect(tegel()!.textContent).toBe('Defecten2 open');
    expect(rijen()[0].textContent).toContain('Keuringvervalt za 20 jun');
    expect(tegel()!.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Deur sluit traag')).toBeNull();
    schuif.mockClear();
    fireEvent.click(tegel()!);
    expect(tegel()!.getAttribute('aria-expanded')).toBe('true');
    expect(within(screen.getByRole('list', { name: 'Open defecten' })).getAllByRole('listitem').map((r) => r.textContent)).toEqual(['Deur sluit traagTechniekgemeld do 11 jun', 'Lader rij 4 werkt nietInterieurgemeld do 11 jun']);
    expect(schuif).toHaveBeenCalledTimes(1);
    expect(document.body.innerHTML).not.toMatch(/Technieker|1-PRO-001|kijkt ernaar/);
    fireEvent.click(tegel()!);
    expect(screen.queryByRole('list', { name: 'Open defecten' })).toBeNull();
    // Dichtklappen schuift niets.
    expect(schuif).toHaveBeenCalledTimes(1);
  });
  it.each([['chauffeur', PERSOON], ['technieker', { ...PLANNER, role: 'technieker' }], ['chauffeur met Ook technieker', { ...PLANNER, role: 'chauffeur', ookTechnieker: true }]])('%s: geen tegels, en er vertrekt geen enkele vraag, ook als het scherm later voor iedereen opengaat', async (_wie, wie) => {
    toon([], wie);
    await wacht();
    await tik();
    await wacht(40_000);
    expect(kop().getAttribute('aria-expanded')).toBe('true');
    expect(vragen()).toEqual([0, 0, 0]);
    expect(document.body.textContent).not.toMatch(/Defecten|Keuring/);
  });
  it('vraagt niets opnieuw bij het verversen, en de lijst blijft open', async () => {
    toon([], PLANNER);
    await wacht();
    await tik();
    fireEvent.click(tegel()!);
    await wacht(60_000);
    expect(apiJson.mock.calls.length).toBeGreaterThan(2);
    expect([vragen(), tegel()!.getAttribute('aria-expanded')]).toEqual([[1, 1, 1], 'true']);
    // Een andere bus vraagt alleen haar eigen defecten, en terug vraagt niets.
    await tik(1);
    expect(rijen()[1].textContent).toContain('DefectenGeenKeuringgeen datum');
    await tik(0);
    expect([vragen(), tegel()!.textContent]).toEqual([[1, 1, 2], 'Defecten2 open']);
  });
  it.each([['voertuigen', 'laadVoertuigen'], ['vervaldata', 'laadVoertuigVervaldata'], ['defecten', 'laadDefecten']] as const)('mislukt de lezing van de %s, dan staat dat er, nooit "Geen" of "In orde", en Opnieuw haalt het op', async (_wat, lader) => {
    techniek[lader].mockRejectedValueOnce(new Error('kapot'));
    toon([], PLANNER);
    await wacht();
    await tik();
    expect(screen.getByText('Defecten en keuring konden niet laden.')).toBeTruthy();
    expect(rijen()[0].textContent).not.toMatch(/Geen|In orde|geen datum|open|kapot/);
    fireEvent.click(screen.getByRole('button', { name: 'Opnieuw' }));
    await wacht();
    expect(tegel()!.textContent).toBe('Defecten2 open');
    expect(screen.queryByText('Defecten en keuring konden niet laden.')).toBeNull();
  });
  it.each([['tijdens de eerste lezing', 0], ['na meer dan vijf minuten', 6 * 60_000]])('bereik weg en terug %s, en de lezing mislukt: dat staat er, met Opnieuw', async (_wanneer, open) => {
    const { rerender } = toon([], PLANNER);
    const opnieuwGetekend = async (bereik: boolean) => { online.mockReturnValue(bereik); rerender(<LiveBussenView currentUser={PLANNER as never} shifts={[]} />); await wacht(); };
    await wacht();
    let mislukt!: (e: Error) => void;
    const hangt = () => new Promise<never>((_, nee) => { mislukt = nee; });
    if (!open) techniek.laadDefecten.mockImplementationOnce(hangt);
    await tik();
    await wacht(open);
    if (open) { expect(tegel()!.textContent).toBe('Defecten2 open'); techniek.laadDefecten.mockImplementationOnce(hangt); }
    await opnieuwGetekend(false);
    await opnieuwGetekend(true);
    await act(async () => { mislukt(new Error('kapot')); });
    expect(screen.getByText('Defecten en keuring konden niet laden.')).toBeTruthy();
    expect(rijen()[0].textContent).not.toMatch(/Geen|In orde|geen datum|\d open|kapot/);
    fireEvent.click(screen.getByRole('button', { name: 'Opnieuw' }));
    await wacht();
    expect(tegel()!.textContent).toBe('Defecten2 open');
  });
  it('zolang het laadt staat er geen woord, ook niet "Geen"', async () => {
    let klaar!: (v: unknown[]) => void;
    techniek.laadDefecten.mockImplementation(() => new Promise((r) => { klaar = r; }));
    toon([], PLANNER);
    await wacht();
    await tik();
    expect(rijen()[0].textContent).toMatch(/DefectenKeuring/);
    expect(rijen()[0].textContent).not.toMatch(/Geen|In orde|geen datum|\d open/);
    await act(async () => { klaar([]); });
    expect(rijen()[0].textContent).toContain('DefectenGeen');
    expect(tegel()).toBeNull();
  });
  it('weten we niet zeker welk voertuig het is, dan staan er geen tegels', async () => {
    techniek.laadVoertuigen.mockResolvedValue([voertuig('v1', '990001'), voertuig('v9', '0990001', { status: 'uit_dienst' })]);
    toon([], PLANNER);
    await wacht();
    await tik();
    expect(document.body.textContent).not.toMatch(/Defecten|Keuring/);
    expect(techniek.laadDefecten).not.toHaveBeenCalled();
  });
  it('onderaan de lijst staat de weg naar de fiche van dat voertuig', async () => {
    window.history.replaceState(null, '', '/live-voertuigen');
    toon([], PLANNER);
    await wacht();
    await tik();
    fireEvent.click(tegel()!);
    fireEvent.click(screen.getByRole('button', { name: 'Open de fiche van deze bus' }));
    await wacht(1_000);
    expect(window.location.pathname).toBe('/techniek/voertuigen/v1');
    window.history.replaceState(null, '', '/');
  });
});

describe('Live voertuigen, de lijst op de kaart van een computer', () => {
  const drie = () => stand({ bussen: [bus('990001'), bus('990002', { loop: '9902' }), bus('990003', { loop: '9903' })] });
  const tikOpKaart = async (nummer: string | null) => { act(() => maakKaart.mock.calls[0][1].opKies(nummer)); await wacht(); };
  const lijst = () => screen.queryByRole('list', { name: 'Bussen' });
  const knop = (naam: string) => screen.queryByRole('button', { name: naam });
  const klik = async (naam: string) => { fireEvent.click(knop(naam)!); await wacht(); };
  const openRij = () => rijen().find((r) => r.getAttribute('aria-current') === 'true')?.textContent?.slice(0, 6);
  beforeEach(() => {
    breed.mockReturnValue(true);
    apiJson.mockImplementation(async () => drie());
  });

  it('de lijst gaat dicht en weer open, de kaart hoort het, en de focus blijft op de knop', async () => {
    toon();
    await wacht();
    expect([lijst() !== null, knop('Toon lijst')]).toEqual([true, null]);
    kaart.lijst.mockClear();
    knop('Verberg lijst')!.focus();
    await klik('Verberg lijst');
    expect([lijst(), knop('Verberg lijst'), document.activeElement]).toEqual([null, null, knop('Toon lijst')]);
    expect(kaart.lijst).toHaveBeenCalledTimes(1);
    await klik('Toon lijst');
    expect([lijst() !== null, document.activeElement]).toEqual([true, knop('Verberg lijst')]);
    expect(kaart.lijst).toHaveBeenCalledTimes(2);
    // Verversen is geen open of dicht.
    await wacht(40_000);
    expect(kaart.lijst).toHaveBeenCalledTimes(2);
  });
  it('de kaart kan meten waar de lijst ligt, open en dicht', async () => {
    toon();
    await wacht();
    const paneel = () => maakKaart.mock.calls[0][1].paneel() as HTMLElement;
    expect(paneel().contains(lijst())).toBe(true);
    await klik('Verberg lijst');
    expect(paneel().contains(knop('Toon lijst'))).toBe(true);
  });
  it('de keuze blijft op het toestel, en alleen de knoppen wijzigen ze', async () => {
    const eerste = toon();
    await wacht();
    await klik('Verberg lijst');
    eerste.unmount();
    maakKaart.mockClear();
    const tweede = toon();
    await wacht();
    expect(lijst()).toBeNull();
    // Een bus op de kaart opent de lijst, maar zegt niet dat ze open moet blijven.
    await tikOpKaart('990002');
    expect(openRij()).toBe('990002');
    tweede.unmount();
    toon();
    await wacht();
    expect(lijst()).toBeNull();
    await klik('Toon lijst');
    cleanup();
    toon();
    await wacht();
    expect(lijst()).not.toBeNull();
  });
  it('kan het toestel niets bewaren, dan werkt de knop gewoon', async () => {
    for (const wat of ['getItem', 'setItem'] as const) vi.spyOn(Storage.prototype, wat).mockImplementation(() => { throw new Error('dicht'); });
    toon();
    await wacht();
    await klik('Verberg lijst');
    expect(lijst()).toBeNull();
    vi.restoreAllMocks();
  });
  it('een bus kiezen op de kaart terwijl de lijst dicht is: ze gaat open op die bus', async () => {
    toon();
    await wacht();
    await klik('Verberg lijst');
    schuif.mockClear();
    await tikOpKaart('990003');
    expect([openRij(), schuif.mock.contexts.map((el) => (el as HTMLElement).id)]).toEqual(['990003', ['live-bus-990003']]);
    expect(kaart.lijst.mock.lastCall).toEqual(['990003']);
    // Ging de lijst dicht met een bus open, dan leest een tik op die bus ze weer, en laat ze niet los.
    await klik('Verberg lijst');
    await tikOpKaart('990003');
    expect(openRij()).toBe('990003');
    // Naast een bus tikken laat los en opent niets.
    await klik('Verberg lijst');
    await tikOpKaart(null);
    expect(lijst()).toBeNull();
    await klik('Toon lijst');
    expect(openRij()).toBeUndefined();
  });
  it('op een telefoon is er geen knop, en telt een keuze van een breed venster niet', async () => {
    toon();
    await wacht();
    await klik('Verberg lijst');
    breed.mockReturnValue(false);
    await wacht(20_000);
    expect([knop('Toon lijst'), knop('Verberg lijst'), lijst() !== null]).toEqual([null, null, true]);
  });
  it('rijdt er niets, dan staat er geen knop die niets doet', async () => {
    apiJson.mockImplementation(async () => stand({ bussen: [] }));
    toon();
    await wacht();
    expect([screen.getByText('Er rijdt nu geen bus') !== null, knop('Verberg lijst'), knop('Toon lijst')]).toEqual([true, null, null]);
  });
});

describe('Live voertuigen, verversen', () => {
  it('elke 20 seconden, en nooit als het scherm niet in beeld is', async () => {
    toon();
    await wacht();
    expect(apiJson).toHaveBeenCalledTimes(1);
    await wacht(20_000);
    expect(apiJson).toHaveBeenCalledTimes(2);
    zichtbaar(false);
    await wacht(10 * 60_000);
    expect(apiJson).toHaveBeenCalledTimes(2);
    await act(async () => { zichtbaar(true); await vi.advanceTimersByTimeAsync(0); });
    expect(apiJson).toHaveBeenCalledTimes(3);
  });
  it('stopt als het scherm weg is', async () => {
    const { unmount } = toon();
    await wacht();
    unmount();
    await wacht(60_000);
    expect(apiJson).toHaveBeenCalledTimes(1);
  });
  it('vraagt niets bij zolang het vorige antwoord nog onderweg is', async () => {
    toon();
    await wacht();
    apiJson.mockImplementation(() => new Promise(() => {}));
    await wacht(80_000);
    expect(apiJson).toHaveBeenCalledTimes(2);
  });
  it('de klok van het toestel telt niet: een uur verkeerd maakt niets oud', async () => {
    apiJson.mockImplementation(async () => {
      const server = Date.now() - 3_600_000;
      return stand({ nu: iso(server), opgehaald: iso(server), bussen: [bus('990001', { gemeten: iso(server - 10_000) })] });
    });
    toon();
    await wacht();
    expect(rijen()).toHaveLength(1);
    expect(screen.queryByText(/geleden/)).toBeNull();
  });
});

describe('Live voertuigen, als het niet lukt', () => {
  it('nog niet gekoppeld', async () => {
    apiJson.mockResolvedValue(stand({ staat: 'niet_gekoppeld', opgehaald: null, bussen: [], zonderPlaats: [] }));
    toon();
    await wacht();
    expect(screen.getByText('Nog niet gekoppeld')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Bussen' })).toBeNull();
  });
  it('De Lijn antwoordt niet meer: de laatste stand met haar uur, en na vijf minuten niets meer', async () => {
    toon();
    await wacht();
    apiJson.mockImplementation(async () => stand({ staat: 'geen_antwoord', opgehaald: null, bussen: [], zonderPlaats: [] }));
    await wacht(80_000);
    expect(screen.getByRole('status').textContent).toBe('Er komt nu niets nieuws binnen van De Lijn. Dit is de stand van 12:00.');
    expect(rijen()).toHaveLength(1);
    await wacht(4 * 60_000);
    expect(screen.getByText('Geen gegevens van De Lijn')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Bussen' })).toBeNull();
    // En vanzelf weer terug.
    apiJson.mockImplementation(async () => stand());
    await wacht(20_000);
    expect(rijen()).toHaveLength(1);
  });
  it('geen bereik: het scherm zegt het en vraagt niets', async () => {
    const { rerender } = toon();
    await wacht();
    online.mockReturnValue(false);
    rerender(<LiveBussenView currentUser={PERSOON} shifts={[]} />);
    await wacht(80_000);
    expect(apiJson).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toBe('Je hebt geen bereik. Dit is de stand van 12:00.');
  });
  it('mislukt de eerste keer: een foutkaart, en de volgende poging vult het scherm', async () => {
    apiJson.mockRejectedValueOnce(new Error('kapot'));
    toon();
    await wacht();
    expect(screen.getByRole('alert').textContent).toContain('De plaats van de bussen kon niet laden.');
    await wacht(20_000);
    expect(rijen()).toHaveLength(1);
  });
  it('er rijdt niets: dat is een gewone toestand', async () => {
    apiJson.mockResolvedValue(stand({ bussen: [] }));
    toon();
    await wacht();
    expect(screen.getByText('Er rijdt nu geen bus')).toBeTruthy();
    expect(screen.getByText('0 onderweg · bijgewerkt om 12:00')).toBeTruthy();
  });
});
