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
const VERTROKKEN = { id: '7', name: 'Theo Vertrokken', email: 'theo@vhb.be', role: 'technieker', isActive: false } as User;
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
  render(<WerkprestatiesView currentUser={wie} users={[TECHNIEKER, VERTROKKEN, ANDERE, PLANNER]} />);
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
/** Een datum telt pas als je het veld verlaat. */
const kiesDag = (venster: Venster, dag: string) => { vul(venster, /^Datum/, dag); fireEvent.blur(veld(venster, /^Datum/)); };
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

describe('een begin zonder einde', () => {
  it('koos de technieker het zelf, dan wordt het bewaard', async () => {
    taken = [taak()];
    const venster = await nieuweTaak();
    vul(venster, /^Begin/, '10:00');
    vul(venster, /^Wat is er gedaan/, 'Opgeruimd');
    vul(venster, /^Uren/, '1');
    expect(await bewaar(venster)).toMatchObject([{ beginTijd: '10:00', eindeTijd: null, werkuren: 1 }]);
  });

  it('kiest de technieker een andere dag, dan valt het voorstel weg', async () => {
    taken = [taak()];
    const venster = await nieuweTaak();
    kiesDag(venster, '12/06/2026');
    expect(veld(venster, /^Begin/).value).toBe('');
    vul(venster, /^Wat is er gedaan/, 'Opgeruimd');
    expect(await bewaar(venster)).toMatchObject([{ datum: '2026-06-12', beginTijd: null }]);
  });
});

describe('een dag die nog moet komen', () => {
  it.each([
    ['een technieker kan ze niet kiezen', TECHNIEKER, 'Taak toevoegen', 'Taak toevoegen', 1], ['de planner wel', PLANNER, 'Prestatie registreren', 'Werkprestatie registreren', 0],
  ] as const)('%s', async (_wat, wie, knop, titel, geweigerd) => {
    const venster = await open(wie, knop, titel);
    kiesDag(venster, '16/06/2026');
    expect(venster.queryAllByText('Uiterlijk 15/06/2026.')).toHaveLength(geweigerd);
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

describe('wat er misgaat of teruggedraaid wordt', () => {
  it('zegt de server wat er niet klopt, dan staat dat bij het veld en blijft het venster open', async () => {
    const venster = await nieuweTaak();
    apiFetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Ongeldige invoer', details: 'omschrijving: Beschrijf het werk', veldfouten: { omschrijving: 'Beschrijf het werk' } }), { status: 400 }));
    fireEvent.click(venster.getByRole('button', { name: 'Opslaan' }));
    expect((await venster.findByRole('alert')).textContent).toBe('Beschrijf het werk');
    expect(bewaard()).toHaveLength(1);
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it('mislukt het bewaren, dan is er alleen bij een bestaand werk een knop Opnieuw: bij een nieuw werk stond het er dan misschien twee keer', async () => {
    const mislukt = () => new Response(JSON.stringify({ error: 'Kon de werkprestatie niet bewaren.' }), { status: 500 });
    taken = [taak()];
    for (const [knop, titel, opnieuw] of [['Taak toevoegen', 'Taak toevoegen', false], ['Aanpassen', 'Taak aanpassen', true]] as const) {
      const venster = await open(TECHNIEKER, knop, titel);
      apiFetchMock.mockResolvedValueOnce(mislukt());
      await bewaar(venster);
      expect(notifyMock.mock.calls.map(([, toon, opties]) => [toon, Boolean(opties?.action)]), titel).toEqual([['error', opnieuw]]);
      expect(screen.getByRole('dialog', { name: titel })).toBeTruthy();
      cleanup(); notifyMock.mockReset();
    }
  });

  it('een verwijderd werk komt met Ongedaan maken volledig terug, op naam van dezelfde technieker', async () => {
    const { id: _nummer, mecanicienNaam: _naam, busnr: _bus, kortNr: _kort, createdAt: _moment, ...body } = taak({ kmstand: 1000, defectId: 'd1' });
    taken = [taak({ defectId: 'd1' })];
    render(<WerkprestatiesView currentUser={PLANNER} users={[TECHNIEKER, VERTROKKEN, ANDERE, PLANNER]} />);
    fireEvent.click(await screen.findByRole('button', { name: /Verwijderen/ }));
    await waitFor(() => expect(notifyMock).toHaveBeenCalled());
    expect(apiFetchMock.mock.calls.at(-1)).toEqual(['/api/werkprestaties/w1', { method: 'DELETE' }]);
    const [zin, , { action }] = notifyMock.mock.calls[0];
    expect([zin, action.label]).toEqual(['Werkprestatie verwijderd.', 'Ongedaan maken']);
    action.run();
    await waitFor(() => expect(bewaard()).toEqual([{ adres: '/api/werkprestaties', methode: 'POST', ...body }]));
  });
});

describe('het dagboek van een technieker', () => {
  const gevraagd = () => apiFetchMock.mock.calls.map(([adres]) => adres).filter((adres) => adres.startsWith('/api/werkprestaties'));
  it('vraagt telkens de dag die er bovenaan staat, en gaat per dag terug', async () => {
    render(<WerkprestatiesView currentUser={TECHNIEKER} users={[TECHNIEKER, VERTROKKEN, ANDERE, PLANNER]} />);
    await screen.findByText(/Bijgewerkt om/);
    fireEvent.click(screen.getByRole('button', { name: 'Vorige dag' }));
    await waitFor(() => expect(gevraagd()).toEqual(['/api/werkprestaties?van=2026-06-15&tot=2026-06-15&limit=200', '/api/werkprestaties?van=2026-06-14&tot=2026-06-14&limit=200']));
  });

  it('telt de uren van de dag samen', async () => {
    taken = [taak(), taak({ id: 'w2', werkuren: 2.5 })];
    render(<WerkprestatiesView currentUser={TECHNIEKER} users={[TECHNIEKER, VERTROKKEN, ANDERE, PLANNER]} />);
    expect((await screen.findByRole('heading', { name: '2 taken' })).parentElement?.textContent).toBe('2 taken4\u202fu samen');
  });

  it('gaat een taak naar een andere dag, dan toont het dagboek die dag', async () => {
    taken = [taak()];
    const venster = await open(TECHNIEKER, 'Aanpassen', 'Taak aanpassen');
    apiFetchMock.mockResolvedValueOnce(new Response(JSON.stringify(taak({ datum: '2026-06-12' })), { status: 200 }));
    await bewaar(venster);
    await waitFor(() => expect(gevraagd().at(-1)).toBe('/api/werkprestaties?van=2026-06-12&tot=2026-06-12&limit=200'));
  });

  it('een nieuwe taak staat er meteen bij, en een verwijderde taak is er meteen af', async () => {
    const venster = await nieuweTaak();
    vul(venster, /^Wat is er gedaan/, 'Opgeruimd');
    await bewaar(venster);
    expect(await screen.findByText('Opgeruimd')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Verwijderen' }));
    await waitFor(() => expect(screen.queryByText('Opgeruimd')).toBeNull());
    // Zonder de lijst opnieuw te vragen.
    expect(gevraagd()).toEqual(['/api/werkprestaties?van=2026-06-15&tot=2026-06-15&limit=200', '/api/werkprestaties', '/api/werkprestaties/terug']);
  });
});

describe('het overzicht van de staf', () => {
  it('vraagt de werken van de gekozen periode en de gekozen technieker', async () => {
    render(<WerkprestatiesView currentUser={PLANNER} users={[TECHNIEKER, VERTROKKEN, ANDERE, PLANNER]} />);
    await screen.findByText(/Bijgewerkt om/);
    const gevraagd = () => apiFetchMock.mock.calls.map(([adres]) => adres).filter((adres) => adres.startsWith('/api/werkprestaties')).at(-1);
    expect(gevraagd()).toBe('/api/werkprestaties?van=2026-05-15&limit=5000');
    for (const [knop, van] of [['Week', '2026-06-08'], ['Kwartaal', '2026-03-15'], ['Maand', '2026-05-15']]) {
      fireEvent.click(screen.getByRole('button', { name: knop }));
      await waitFor(() => expect(gevraagd()).toBe(`/api/werkprestaties?van=${van}&limit=5000`));
    }
    fireEvent.change(screen.getByLabelText('Technieker'), { target: { value: '6' } });
    await waitFor(() => expect(gevraagd()).toBe('/api/werkprestaties?van=2026-05-15&mecanicienId=6&limit=5000'));
  });

  it('de cijfers bovenaan: de uren samen, en gemiddeld per dag waarop er gewerkt is', async () => {
    taken = [taak(), taak({ id: 'w2', werkuren: 2.5 }), taak({ id: 'w3', werkuren: 2, datum: '2026-06-12' })];
    render(<WerkprestatiesView currentUser={PLANNER} users={[TECHNIEKER, VERTROKKEN, ANDERE, PLANNER]} />);
    await screen.findByText(/Bijgewerkt om/);
    expect(screen.getByText('laatste 31 dagen').closest('.kpi-raster')?.textContent).toMatch(/^Uren6laatste 31 dagen.*op 2 dagenPer dag3uren gemiddeld$/);
    expect(screen.queryByText(/^Meer dan 5000/)).toBeNull();
  });

  it('haalt een periode de grens van 5000, dan zegt het scherm dat de cijfers niet volledig zijn', async () => {
    // Vijf per dag: het scherm toont tien dagen tegelijk.
    taken = Array.from({ length: 5000 }, (_, i) => taak({ id: `w${i}`, datum: new Date(Date.UTC(2026, 5, 15 - Math.floor(i / 5))).toISOString().slice(0, 10) }));
    render(<WerkprestatiesView currentUser={PLANNER} users={[TECHNIEKER, VERTROKKEN, ANDERE, PLANNER]} />);
    expect(await screen.findByText('Meer dan 5000 prestaties in deze periode')).toBeTruthy();
  });

  it('de statistiek zet onder *Cijfers als tabel* de uren per bus, per technieker en per soort werk elk in hun eigen tabel', async () => {
    const gewoon = apiFetchMock.getMockImplementation()!;
    const rij = (label: string) => ({ label, uren: 3.25, aantal: 2, perKwartaal: [1, 2.25, 0, 0] });
    apiFetchMock.mockImplementation(async (adres: string, init?: RequestInit) => (adres.startsWith('/api/werkprestaties/rapport')
      ? new Response(JSON.stringify({ jaar: 2026, totaalUren: 3.25, aantal: 2, perBus: [rij('Bus 61')], perMecanicien: [rij('Tom Technieker')], perWerkcode: [{ werkcode: 'Kb', uren: 3.25, aantal: 2 }], telling: { vandaag: '2026-06-15', totMet: '06-15', bussen: [], techniekers: [], dit: [], vorig: [] } }), { status: 200 })
      : gewoon(adres, init)));
    render(<WerkprestatiesView currentUser={PLANNER} users={[TECHNIEKER, VERTROKKEN, ANDERE, PLANNER]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Statistiek' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Cijfers als tabel/ }));
    const regel = async (tabel: string) => within(await screen.findByRole('table', { name: tabel })).getAllByRole('row').at(-1)?.textContent;
    expect([await regel('Per bus'), await regel('Per technieker'), await regel('Per werkcode')]).toEqual(['Bus 6112,25\u2014\u20143,252', 'Tom Technieker12,25\u2014\u20143,252', 'KbKeuring, bezoek SBAT23,25']);
    expect(apiFetchMock.mock.calls.at(-1)?.[0]).toBe('/api/werkprestaties/rapport?jaar=2026');
  });

  it('wie op Statistiek een prestatie registreert, krijgt daarna verse cijfers', async () => {
    const gewoon = apiFetchMock.getMockImplementation()!;
    const vragen = () => apiFetchMock.mock.calls.filter(([adres]) => String(adres).includes('/rapport')).length;
    apiFetchMock.mockImplementation(async (adres: string, init?: RequestInit) => (adres.startsWith('/api/werkprestaties/rapport')
      ? new Response(JSON.stringify({ jaar: 2026, totaalUren: 0, aantal: 0, perBus: [], perMecanicien: [], perWerkcode: [], telling: { vandaag: '2026-06-15', totMet: '06-15', bussen: [], techniekers: [], dit: [], vorig: [] } }), { status: 200 })
      : gewoon(adres, init)));
    render(<WerkprestatiesView currentUser={PLANNER} users={[TECHNIEKER, VERTROKKEN, ANDERE, PLANNER]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Statistiek' }));
    await waitFor(() => expect(vragen()).toBe(1));
    fireEvent.click(screen.getAllByRole('button', { name: 'Prestatie registreren' })[0]);
    const venster = within(await screen.findByRole('dialog', { name: 'Werkprestatie registreren' }));
    fireEvent.change(venster.getByLabelText(/^Technieker/), { target: { value: '6' } });
    vul(venster, /^Wat is er gedaan/, 'Remmen nagekeken');
    vul(venster, /^Uren/, '1');
    await bewaar(venster);
    await waitFor(() => expect(vragen()).toBe(2));
  });
});
