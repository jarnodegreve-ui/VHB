import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/**
 * Het venster waarin de garage een werk noteert, langs het echte scherm:
 * begin en einde geven de uren, eigen uren gaan voor, en wat er naar de
 * server gaat. Alleen `apiFetch` en de melding onderaan zijn vervangen.
 */
const { apiFetchMock, notifyMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn(), notifyMock: vi.fn() }));
vi.mock('../../lib/api', async (importOriginal) => ({ ...await importOriginal<typeof import('../../lib/api')>(), apiFetch: apiFetchMock }));
vi.mock('../../lib/ui', async (importOriginal) => ({ ...await importOriginal<typeof import('../../lib/ui')>(), notify: notifyMock }));

import { WerkprestatiesView } from './WerkprestatiesView';
import type { Vehicle, Werkprestatie } from '../../lib/techniek';
import type { User } from '../../types';

const TECHNIEKER = { id: '5', name: 'Tom Technieker', email: 'tom@vhb.be', role: 'technieker', isActive: true } as User;
const ANDERE = { id: '6', name: 'Tina Technieker', email: 'tina@vhb.be', role: 'technieker', isActive: true } as User;
const PLANNER = { id: '2', name: 'Pieter Planner', email: 'pieter@vhb.be', role: 'planner', isActive: true } as User;
const bus = (id: string, velden: Partial<Vehicle>) => ({ id, busnr: `900 ${id}`, kortNr: null, type: 'lijnbus', categorie: 'bus', status: 'actief', ...velden }) as Vehicle;
const VOERTUIGEN = [bus('v3', { kortNr: 63, status: 'uit_dienst' }), bus('v2', { busnr: 'Schoolbus T' }), bus('v1', { kortNr: 61 })];
const taak = (velden: Partial<Werkprestatie> = {}): Werkprestatie => ({
  id: 'w1', datum: '2026-06-15', mecanicienId: '5', mecanicienNaam: 'Tom Technieker', vehicleId: 'v1', busnr: '900 v1', kortNr: 61, werkcode: 'O', omschrijving: 'Olie ververst',
  beginTijd: '08:00', eindeTijd: '09:30', werkuren: 1.5, kmstand: 1000, defectId: null, createdAt: '2026-06-15T07:30:00Z', ...velden,
});

let taken: Werkprestatie[] = [];
beforeEach(() => {
  taken = [];
  notifyMock.mockReset();
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation(async (adres: string, init?: RequestInit) => {
    if (init?.body) return new Response(JSON.stringify({ ...taak(), ...JSON.parse(String(init.body)), id: 'terug' }), { status: 200 });
    return new Response(JSON.stringify(adres.startsWith('/api/vehicles') ? VOERTUIGEN : taken), { status: 200 });
  });
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 5, 15, 12, 0) });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const open = async (wie: User, knop: string, titel: string, hoeveelste = 0) => {
  render(<WerkprestatiesView currentUser={wie} users={[TECHNIEKER, ANDERE, PLANNER]} />);
  // Pas als de lijst er staat: is ze leeg, dan verhuist de knop.
  await screen.findByText(/Bijgewerkt om/);
  fireEvent.click(screen.getAllByRole('button', { name: knop })[hoeveelste]);
  return within(await screen.findByRole('dialog', { name: titel }));
};
const nieuweTaak = () => open(TECHNIEKER, 'Taak toevoegen', 'Taak toevoegen');
type Venster = Awaited<ReturnType<typeof open>>;
const veld = (venster: Venster, naam: RegExp) => venster.getByLabelText(naam) as HTMLInputElement;
const vul = (venster: Venster, naam: RegExp, waarde: string) => fireEvent.change(veld(venster, naam), { target: { value: waarde } });
const uren = (venster: Venster) => veld(venster, /^Uren/).value;
const bussen = (venster: Venster) => within(venster.getByLabelText(/^Bus/)).getAllByRole('option').map((o) => o.textContent);
/** Wat er naar de server ging om te bewaren. */
const bewaard = () => apiFetchMock.mock.calls.filter(([, init]) => init?.body).map(([adres, init]) => ({ adres, methode: init.method, ...JSON.parse(init.body) }));
const bewaar = async (venster: Venster) => {
  fireEvent.click(venster.getByRole('button', { name: 'Opslaan' }));
  await waitFor(() => expect(notifyMock).toHaveBeenCalled());
  return bewaard();
};

describe('de uren in het venster van een werk', () => {
  it('wie begin en einde invult, krijgt de uren ingevuld', async () => {
    const venster = await nieuweTaak();
    vul(venster, /^Begin/, '08:00');
    expect(uren(venster)).toBe('');
    vul(venster, /^Einde/, '09:35');
    expect(uren(venster)).toBe('1,5');
    // Een ander einde telt opnieuw, ook voorbij middernacht.
    vul(venster, /^Einde/, '02:00');
    expect(uren(venster)).toBe('18');
    // Valt er een van de twee weg, dan blijven de laatste uren staan.
    vul(venster, /^Begin/, '');
    expect(uren(venster)).toBe('18');
  });

  it('eigen uren gaan voor, en gaan zo naar de server', async () => {
    const venster = await nieuweTaak();
    vul(venster, /^Begin/, '08:00');
    vul(venster, /^Einde/, '10:00');
    vul(venster, /^Uren/, '1,25');
    fireEvent.change(venster.getByLabelText(/^Bus/), { target: { value: 'v2' } });
    vul(venster, /^Wat is er gedaan/, '  Remmen nagekeken ');
    expect(uren(venster)).toBe('1,25');
    expect(await bewaar(venster)).toEqual([{
      adres: '/api/werkprestaties', methode: 'POST', datum: '2026-06-15', vehicleId: 'v2', werkcode: 'H', omschrijving: 'Remmen nagekeken',
      beginTijd: '08:00', eindeTijd: '10:00', werkuren: 1.25, kmstand: null, defectId: null,
    }]);
    expect(notifyMock).toHaveBeenCalledWith('Taak geregistreerd.', 'success');
  });

  it('uren die geen getal zijn, gaan niet naar de server', async () => {
    const venster = await nieuweTaak();
    vul(venster, /^Uren/, 'een half');
    fireEvent.click(venster.getByRole('button', { name: 'Opslaan' }));
    expect(await venster.findByText('Vul een getal in.')).toBeTruthy();
    expect(bewaard()).toEqual([]);
  });

  it('blijft Uren leeg, dan gaat er vandaag een nul naar de server', async () => {
    const venster = await nieuweTaak();
    vul(venster, /^Wat is er gedaan/, 'Opgeruimd');
    expect(await bewaar(venster)).toMatchObject([{ beginTijd: null, eindeTijd: null, werkuren: 0 }]);
  });

  it('de bussen staan op kort nummer, zonder wat uit dienst is', async () => {
    expect(bussen(await nieuweTaak())).toEqual(['Garage / algemeen', 'Bus 61 (900 v1)', 'Schoolbus T']);
  });

  it('een nieuwe taak begint waar de vorige eindigde, maar alleen met een einde erbij wordt dat bewaard', async () => {
    taken = [taak()];
    const venster = await nieuweTaak();
    expect(veld(venster, /^Begin/).value).toBe('09:30');
    vul(venster, /^Wat is er gedaan/, 'Opgeruimd');
    vul(venster, /^Uren/, '0.5');
    expect(await bewaar(venster)).toMatchObject([{ vehicleId: null, beginTijd: null, eindeTijd: null, werkuren: 0.5 }]);
  });

  it('komt er wel een einde bij, dan telt dat begin mee', async () => {
    taken = [taak()];
    const venster = await nieuweTaak();
    vul(venster, /^Einde/, '10:15');
    expect(uren(venster)).toBe('0,75');
    vul(venster, /^Wat is er gedaan/, 'Opgeruimd');
    expect(await bewaar(venster)).toMatchObject([{ beginTijd: '09:30', eindeTijd: '10:15', werkuren: 0.75 }]);
  });
});

describe('een werk aanpassen', () => {
  it('het venster toont wat er staat, en bewaart op hetzelfde nummer met de kilometerstand van vroeger', async () => {
    // Een werk zonder tijden staat onderaan. Het einde van de andere is alleen een voorstel voor een nieuwe taak.
    taken = [taak({ beginTijd: null, eindeTijd: null, werkuren: 2.5, defectId: 'd1' }), taak({ id: 'w2' })];
    const venster = await open(TECHNIEKER, 'Aanpassen', 'Taak aanpassen', 1);
    expect([veld(venster, /^Begin/).value, veld(venster, /^Einde/).value, uren(venster), veld(venster, /^Wat is er gedaan/).value]).toEqual(['', '', '2,5', 'Olie ververst']);
    vul(venster, /^Wat is er gedaan/, 'Olie en filter');
    expect(await bewaar(venster)).toEqual([{
      adres: '/api/werkprestaties/w1', methode: 'PUT', datum: '2026-06-15', vehicleId: 'v1', werkcode: 'O', omschrijving: 'Olie en filter',
      beginTijd: null, eindeTijd: null, werkuren: 2.5, kmstand: 1000, defectId: 'd1',
    }]);
    expect(notifyMock).toHaveBeenCalledWith('Taak bijgewerkt.', 'success');
  });

  it('stonden er eigen uren naast begin en einde, dan toont en bewaart het venster vandaag opnieuw de uren uit begin en einde', async () => {
    taken = [taak({ beginTijd: '08:00', eindeTijd: '10:00', werkuren: 1.25 })];
    const venster = await open(TECHNIEKER, 'Aanpassen', 'Taak aanpassen');
    expect(uren(venster)).toBe('2');
    vul(venster, /^Wat is er gedaan/, 'Olie en filter');
    expect(await bewaar(venster)).toMatchObject([{ omschrijving: 'Olie en filter', beginTijd: '08:00', eindeTijd: '10:00', werkuren: 2 }]);
  });

  it('is de bus van een werk intussen uit dienst, dan staat ze er bij dat werk nog wel bij', async () => {
    taken = [taak({ vehicleId: 'v3', kortNr: 63 })];
    expect(bussen(await open(TECHNIEKER, 'Aanpassen', 'Taak aanpassen'))).toEqual(['Garage / algemeen', 'Bus 61 (900 v1)', 'Bus 63 (900 v3)', 'Schoolbus T']);
  });
});

describe('de planner registreert een werk voor de garage', () => {
  it('op eigen naam, tenzij er een technieker gekozen wordt', async () => {
    const venster = await open(PLANNER, 'Prestatie registreren', 'Werkprestatie registreren');
    const wie = venster.getByLabelText(/^Technieker/) as HTMLSelectElement;
    expect([wie.value, ...within(wie).getAllByRole('option').map((o) => o.textContent)]).toEqual(['2', 'Pieter Planner', 'Tina Technieker', 'Tom Technieker']);
    fireEvent.change(wie, { target: { value: '6' } });
    vul(venster, /^Wat is er gedaan/, 'Band vervangen');
    vul(venster, /^Uren/, '1');
    expect(await bewaar(venster)).toMatchObject([{ adres: '/api/werkprestaties', methode: 'POST', mecanicienId: '6', werkuren: 1, vehicleId: null }]);
  });
});
