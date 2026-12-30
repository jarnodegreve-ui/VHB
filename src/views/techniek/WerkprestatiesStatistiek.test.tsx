import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { maakWerkRapport } from '../../../shared/werkTelling';
import type { User } from '../../types';
import { WerkprestatiesView } from './WerkprestatiesView';

/**
 * Werkprestaties › Statistiek zoals de planner ze ziet: de tekst bij de cijfers,
 * filteren zonder nieuwe vraag, en wat er staat als laden niet lukt. Het
 * antwoord komt uit dezelfde kern als op de server; de sommen zelf staan in
 * src/werkTelling.test.ts. Alles is verzonnen.
 */
const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('../../lib/api', async (origineel) => ({ ...await origineel<typeof import('../../lib/api')>(), apiFetch }));

type Rij = [datum: string, bus: number | null, wie: string, soort: string, uren: number];
const WERKEN: Record<number, Rij[]> = {
  2026: [
    ['2026-01-05', 21, 'a', 'H', 4], ['2026-01-20', 21, 'b', 'O', 1.5], ['2026-03-02', 14, 'a', 'H', 2], ['2026-05-04', 21, 'a', 'H', 3],
    ['2026-05-04', 21, 'a', 'Kb', 0.5], ['2026-05-10', null, 'b', 'A', 2.25], ['2026-06-15', 14, 'b', 'H', 1],
  ],
  2025: [['2025-01-05', 21, 'a', 'H', 2], ['2025-05-04', 14, 'b', 'H', 6], ['2025-06-15', 21, 'a', 'H', 1], ['2025-06-16', 21, 'a', 'H', 10], ['2025-11-03', 33, 'a', 'O', 20]],
};
let extra: Rij[] = [];
const rapport = (jaar: number) => {
  const werken = (j: number) => [...(WERKEN[j] ?? []), ...extra.filter(([d]) => d.startsWith(String(j)))].map(([datum, bus, mecanicienId, werkcode, werkuren]) => ({
    datum, mecanicienId, werkcode, werkuren, vehicleId: bus === null ? null : `v${bus}`, busnr: bus === null ? null : `9900${bus}`, kortNr: bus,
  }));
  return maakWerkRapport({ jaar, vandaag: '2026-06-15', dit: werken(jaar), vorig: werken(jaar - 1), naamVan: (id) => `Technieker ${id.toUpperCase()}` });
};
let antwoord: (jaar: number) => Promise<Response>;

const PLANNER = { id: '2', name: 'Planning', role: 'planner', isActive: true } as User;
const vragen = () => apiFetch.mock.calls.map(([adres]) => String(adres)).filter((a) => a.includes('/rapport'));
const knop = (naam: RegExp | string) => screen.getByRole('button', { name: naam });
/** Een tegel is het kader rond haar kop: "Uren", waarde en uitleg samen. */
const tegel = (kop: string) => screen.getAllByText(kop).map((el) => el.closest('.surface-card, .surface-stat, [class*="rounded-3xl"]')?.textContent ?? '').find((t) => t.startsWith(kop))?.replace(/\u00a0|\u202f/g, ' ');

async function open() {
  render(<WerkprestatiesView currentUser={PLANNER} users={[PLANNER]} />);
  await screen.findByText(/Bijgewerkt om/);
  fireEvent.click(knop('Statistiek'));
}

beforeEach(() => {
  extra = [];
  antwoord = async (jaar) => Response.json(rapport(jaar));
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 5, 15, 12) });
  vi.stubGlobal('matchMedia', (media: string) => ({ media, matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
  // De ping van useOnline: er is bereik.
  vi.stubGlobal('fetch', async () => new Response('ok'));
  apiFetch.mockReset();
  apiFetch.mockImplementation(async (adres: string) => {
    const jaar = new URL(adres, 'https://voorbeeld.invalid').searchParams.get('jaar');
    return jaar ? antwoord(Number(jaar)) : Response.json([]);
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('de cijfers', () => {
  it('een lopend jaar vergelijkt met dezelfde periode, en zegt dat', async () => {
    await open();
    await screen.findByText('Uren per maand');
    expect(tegel('Uren')).toBe('Uren14 u+58 % tegenover 2025 t/m 15 jun');
    expect(tegel('Werken')).toBe('Werken72 u per werk');
    expect(tegel('Meeste uren')).toBe('Meeste urenBus 219 u, gemiddeld 6 u per bus');
    expect(tegel('Zonder bus')).toBe('Zonder bus2,3 u16 % van de uren');
  });

  it('een maand die nog moet komen heeft geen 0, en de lopende maand zegt tot wanneer ze telt', async () => {
    await open();
    await screen.findByText('Uren per maand');
    const maanden = within(screen.getByRole('group', { name: 'Uren per maand in 2026' })).getAllByRole('button').map((k) => k.getAttribute('aria-label')?.replace(/\u00a0|\u202f/g, ' '));
    expect(maanden).toHaveLength(12);
    expect([maanden[4], maanden[5], maanden[10]]).toEqual(['mei: 5,8 u, vorig jaar 6 u', 'juni tot en met vandaag: 1 u, vorig jaar in de hele maand 11 u', 'november moet nog komen, vorig jaar 20 u']);
    fireEvent.click(knop(/^november/));
    expect(tegel('Uren')).toBe('Uren0 unovember moet nog komen');
  });

  it('zonder uren in het jaar ervoor staat er geen percentage en geen vorig jaar', async () => {
    await open();
    await screen.findByText('Uren per maand');
    fireEvent.click(knop('2025'));
    await screen.findByRole('group', { name: 'Uren per maand in 2025' });
    expect(tegel('Uren')).toBe('Uren39 ugeen uren in 2024');
    expect(screen.queryByText(/orig jaar/)).toBeNull();
  });

  it('werk met een datum na vandaag telt niet mee, en dat staat erbij', async () => {
    extra = [['2026-06-20', 21, 'a', 'H', 5]];
    await open();
    expect((await screen.findByText(/^Nog niet meegeteld/)).textContent?.replace(/\u00a0|\u202f/g, ' ')).toBe('Nog niet meegeteld: 1 werk (5 u) met een datum na vandaag.');
    expect(tegel('Uren')).toMatch(/^Uren14 u/);
    expect(knop(/^Cijfers als tabel/).textContent).toMatch(/19,25/);
  });

  it('wijzen met de muis leest het vakje, en zegt bij de lopende maand wat er naast staat', async () => {
    await open();
    await screen.findByText('Uren per maand');
    const vakjes = knop(/^Bus 21/).querySelectorAll('span.min-w-0');
    expect(vakjes).toHaveLength(12);
    const lees = (m: number) => { fireEvent.pointerEnter(vakjes[m], { pointerType: 'mouse' }); return screen.getByText(/^Bus 21, /).parentElement?.textContent?.replace(/\u00a0|\u202f/g, ' '); };
    expect(lees(0)).toBe('Bus 21, januari: 5,5 u, vorig jaar 2 u');
    expect(lees(5)).toBe('Bus 21, juni tot en met vandaag: 0 u, vorig jaar in de hele maand 11 u');
    expect(lees(10)).toBe('Bus 21, november moet nog komen, vorig jaar 0 u');
  });

  it('eerst twaalf bussen, de rest met één tik', async () => {
    extra = Array.from({ length: 13 }, (_, i): Rij => ['2026-02-01', 40 + i, 'a', 'H', 0.5]);
    await open();
    await screen.findByText('Uren per maand');
    const rijen = () => screen.getAllByRole('button', { name: /^Bus \d+/ }).length;
    expect(rijen()).toBe(12);
    fireEvent.click(knop(/^Toon 3 meer/));
    expect(rijen()).toBe(15);
  });
});

describe('filteren', () => {
  it('een tik op een bus en een maand filtert de rest, een chip wist ze, zonder nieuwe vraag', async () => {
    await open();
    await screen.findByText('Uren per maand');
    fireEvent.click(knop(/^Bus 21/));
    expect(knop(/^Bus 21/).getAttribute('aria-pressed')).toBe('true');
    expect(tegel('Uren')).toBe('Uren9 u+200 % tegenover 2025 t/m 15 jun');
    expect(tegel('Laatste werk')).toBe('Laatste werk4 meiHerstelling en Keuring, bezoek SBAT');
    expect(tegel('Vaakste soort')).toBe('Vaakste soort50 %Herstelling, 2 van 4 werken');
    // De andere bussen blijven staan, het werk zonder bus telt niet mee.
    expect(knop(/^Bus 14/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Administratie/ })).toBeNull();

    fireEvent.click(knop(/^mei/));
    expect(tegel('Uren')).toBe('Uren3,5 ugeen uren in mei 2025');
    fireEvent.click(knop(/^Technieker A/));
    fireEvent.click(knop(/^Keuring/));
    expect(tegel('Werken')).toBe('Werken10,5 u per werk');
    for (const naam of ['Bus 21', 'mei', 'Technieker A', 'Keuring, bezoek SBAT']) fireEvent.click(knop(`Filter ${naam} wissen`));
    expect(screen.queryByRole('button', { name: /^Filter/ })).toBeNull();
    expect(tegel('Uren')).toMatch(/^Uren14 u/);
    // Nog een tik op wat gekozen is, wist het ook.
    fireEvent.click(knop(/^mei/));
    fireEvent.click(knop(/^mei/));
    expect(screen.queryByRole('button', { name: /^Filter/ })).toBeNull();
    expect(vragen()).toEqual(['/api/werkprestaties/rapport?jaar=2026']);
  });

  it('een bus met alleen uren vorig jaar: geen uren dit jaar, en geen zin die het hele jaar leeg noemt', async () => {
    WERKEN[2025].push(['2025-02-03', 77, 'a', 'H', 40]);
    try {
      await open();
      await screen.findByText('Uren per maand');
      fireEvent.click(knop(/^Bus 77/));
      expect(tegel('Uren')).toBe('Uren0 u−100 % tegenover 2025 t/m 15 jun');
      expect(tegel('Laatste werk')).toBe('Laatste werk—geen werk in 2026');
      expect(screen.getAllByText('Geen uren.')).toHaveLength(3);
    } finally { WERKEN[2025].pop(); }
  });

  it('een maand die nog moet komen: bij de bussen staat vorig jaar met die hele maand', async () => {
    await open();
    await screen.findByText('Uren per maand');
    fireEvent.click(knop(/^november/));
    expect(screen.getByText('Vorig jaar: november 2025')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Bus \d+/ }).map((b) => b.getAttribute('aria-label') ?? b.textContent?.replace(/\u00a0|\u202f/g, ' '))).toEqual([expect.stringMatching(/^Bus 33.*2025: 20 u/)]);
  });

  it('jaar en keuze blijven staan na een blik op de lijst; een ander jaar wist de keuze', async () => {
    await open();
    await screen.findByText('Uren per maand');
    fireEvent.click(knop('2025'));
    fireEvent.click(await screen.findByRole('button', { name: /^Bus 33/ }));
    fireEvent.click(knop('Lijst'));
    fireEvent.click(knop('Statistiek'));
    expect(knop('Filter Bus 33 wissen')).toBeTruthy();
    await waitFor(() => expect(vragen()).toHaveLength(3));
    fireEvent.click(knop('2026'));
    await screen.findByRole('group', { name: 'Uren per maand in 2026' });
    expect(screen.queryByRole('button', { name: /^Filter/ })).toBeNull();
  });
});

describe('laden', () => {
  it('bij een ander jaar staan de oude cijfers er niet meer terwijl het nieuwe jaar laadt', async () => {
    await open();
    await screen.findByText('Uren per maand');
    let los!: () => void;
    antwoord = (jaar) => new Promise((klaar) => { los = () => klaar(Response.json(rapport(jaar))); });
    fireEvent.click(knop('2025'));
    expect(await screen.findByRole('status', { name: 'Statistiek wordt geladen' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Uren per maand in 2026' })).toBeNull();
    await act(async () => los());
    expect(await screen.findByRole('group', { name: 'Uren per maand in 2025' })).toBeTruthy();
  });

  it('een antwoord dat na een nieuwer binnenkomt, zet de cijfers niet terug', async () => {
    const klaar: Array<() => void> = [];
    antwoord = (jaar) => { const inhoud = rapport(jaar); return new Promise((geef) => { klaar.push(() => geef(Response.json(inhoud))); }); };
    await open();
    await waitFor(() => expect(klaar).toHaveLength(1));
    // Even naar de lijst en terug: een tweede vraag, met intussen een werk erbij.
    extra = [['2026-06-01', 21, 'a', 'H', 30]];
    fireEvent.click(knop('Lijst'));
    fireEvent.click(knop('Statistiek'));
    await waitFor(() => expect(klaar).toHaveLength(2));
    await act(async () => klaar[1]());
    await screen.findByText('Uren per maand');
    expect(tegel('Uren')).toMatch(/^Uren44 u/);
    await act(async () => klaar[0]());
    expect(tegel('Uren')).toMatch(/^Uren44 u/);
  });

  it('*Bijgewerkt om* in de kop hoort bij wat er staat: de statistiek of de lijst', async () => {
    await open();
    await screen.findByText('Uren per maand');
    expect(screen.getByText('Bijgewerkt om 12:00')).toBeTruthy();
    vi.setSystemTime(new Date(2026, 5, 15, 14, 30));
    antwoord = async () => Response.json({ error: 'Stuk.' }, { status: 500 });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    // De lijst is nu van 14.30 uur, de cijfers nog van 12.00 uur.
    await waitFor(() => expect(screen.getByText('Bijgewerkt om 12:00')).toBeTruthy());
    expect(tegel('Uren')).toMatch(/^Uren14 u/);
    fireEvent.click(knop('Lijst'));
    expect(await screen.findByText('Bijgewerkt om 14:30')).toBeTruthy();
  });

  it.each([
    ['de zin van de server', async () => Response.json({ error: 'Er staan 5000 of meer werken in 2026.' }, { status: 422 }), 'Er staan 5000 of meer werken in 2026.'],
    ['een antwoord zonder telling (oudere server)', async () => Response.json({ jaar: 2026, totaalUren: 3, aantal: 1, perBus: [], perMecanicien: [], perWerkcode: [] }), 'Kon de statistiek niet laden.'],
  ])('lukt het niet, dan staat er een fout en geen enkel cijfer: %s', async (_wat, stuk, zin) => {
    antwoord = stuk;
    await open();
    expect(await screen.findByText(zin)).toBeTruthy();
    expect(screen.queryByText('Uren per maand')).toBeNull();
    expect(screen.queryByText('Zonder bus')).toBeNull();
    antwoord = async (jaar) => Response.json(rapport(jaar));
    fireEvent.click(knop(/Opnieuw/));
    expect(await screen.findByText('Uren per maand')).toBeTruthy();
    expect(screen.queryByText(zin)).toBeNull();
  });
});
