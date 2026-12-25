import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AppDataProvider } from '../../app/AppDataContext';
import type { AppData } from '../../app/useAppData';
import type { User } from '../../types';

const { notifyMock } = vi.hoisted(() => ({ notifyMock: vi.fn() }));
vi.mock('../../lib/ui', async (importOriginal) => ({ ...await importOriginal<typeof import('../../lib/ui')>(), notify: notifyMock }));

import { VoertuigenView } from '../../views/techniek/VoertuigenView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// Een lezing die mislukt vraagt het portaal na 600 ms nog eens, en een venster sluit in
// echte tijd: op een volle computer is de gewone ene seconde daarvoor te krap.
configure({ asyncUtilTimeout: 4_000 });

/**
 * Ronde 31E: de fiche van een voertuig (DetailModal) en het venster om ze te
 * bewerken (BewerkModal) kregen een eigen bestand. Deze proeven gaan door het
 * echte scherm: wat het scherm aan de vensters geeft, wat ze naar de server
 * sturen en wat ze teruggeven. Het bevestigen van een verwijdering ligt vast in
 * VoertuigenView.test.tsx. Alle nummers, platen en namen zijn verzonnen.
 */
const persoon = (id: string, name: string, role: User['role']): User => ({ id, name, role, employeeId: id, isActive: true });
const BEHEER = persoon('beheer', 'Test Beheerder', 'admin');
const GARAGE = persoon('garage', 'Test Garage', 'technieker');

const EEN = {
  id: 'b1', busnr: '900 001', kortNr: 1, nummerplaat: '9-TST-001', chassisnr: 'TESTCHASSIS001', merk: 'Testmerk', type: 'schoolbus', categorie: 'bedrijfswagen',
  aandrijving: 'hybride', status: 'actief', inDienst: '2022-03-14', uitDienst: '2030-01-31', zitplaatsen: 41, opmerking: 'Sleutel in kast 2',
};
const TWEE = {
  id: 'b2', busnr: '900 002', kortNr: 2, nummerplaat: null, chassisnr: null, merk: null, type: 'lijnbus', categorie: null,
  aandrijving: null, status: 'actief', inDienst: null, uitDienst: null, zitplaatsen: null, opmerking: null,
};
const defect = (id: string, vehicleId: string, omschrijving: string) => ({ id, vehicleId, busnr: '900 001', kortNr: 1, werktype: 'C', omschrijving, status: 'open', gemeldOp: '2026-12-20T09:00:00Z', gemeldDoor: 'c1', gemeldDoorNaam: 'Anna Voorbeeld' });
const werk = (id: string, omschrijving: string, extra = {}) => ({ id, vehicleId: 'b1', werkcode: 'H', omschrijving, datum: '2026-12-18', werkuren: 1.5, mecanicienId: 'm1', mecanicienNaam: 'Bert Voorbeeld', ...extra });

type Verzoek = { methode: string; pad: string; body?: unknown };
let verzoeken: Verzoek[];
let antwoorden: Record<string, unknown>;
const weiger = (status: number, body: unknown) => () => Response.json(body, { status });
/** Alles wat iets wijzigt, in de volgorde waarin het vertrok (HEAD is de vraag of de server er is). */
const geschreven = () => verzoeken.filter((v) => !['GET', 'HEAD'].includes(v.methode));

beforeEach(() => {
  verzoeken = [];
  notifyMock.mockReset();
  antwoorden = {
    'GET /api/vehicles': [EEN, TWEE],
    'GET /api/vehicle-expiries': [
      { vehicleId: 'b1', soort: 'keuring', validUntil: '2027-06-30', opmerking: 'Eerste proef' },
      { vehicleId: 'b1', soort: 'tachograaf', validUntil: '2028-02-01', opmerking: null },
      { vehicleId: 'b2', soort: 'brandblussers', validUntil: '2027-09-09', opmerking: 'Van bus twee' },
    ],
    'GET /api/defecten': [defect('d1', 'b1', 'Deur sluit traag'), defect('d2', 'b2', 'Hoort bij bus twee'), defect('d3', 'b1', 'Kras achteraan')],
    'GET /api/vehicles/b1/werken': [werk('w1', 'Remmen nagekeken'), werk('w2', 'Spiegel vervangen', { mecanicienNaam: null })],
  };
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T10:00:00Z') });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const methode = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    verzoeken.push({ methode, pad: url, ...(body === undefined ? {} : { body }) });
    const gevonden = antwoorden[`${methode} ${url.split('?')[0]}`];
    const antwoord = await (typeof gevonden === 'function' ? gevonden(body) : gevonden);
    return antwoord instanceof Response ? antwoord : Response.json(antwoord ?? []);
  }));
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
  window.history.replaceState(null, '', '/techniek/voertuigen');
});
afterEach(() => { cleanup(); window.history.replaceState(null, '', '/'); vi.unstubAllGlobals(); vi.useRealTimers(); });

const tekst = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const klik = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
const typ = (el: HTMLElement, value: string) => act(async () => { fireEvent.change(el, { target: { value } }); });
/** Een datum telt pas als het veld verlaten wordt. */
const datum = async (el: HTMLElement, value: string) => { await typ(el, value); await act(async () => { fireEvent.blur(el); }); };
const toon = async (user = BEHEER) => {
  render(<AppDataProvider value={{ users: [user] } as unknown as AppData}><VoertuigenView currentUser={user} /></AppDataProvider>);
  await act(async () => {});
};
const venster = (name: string) => screen.findByRole('dialog', { name });
const fiche = async (nr: number) => {
  await klik(await screen.findByRole('button', { name: `Bus ${nr} openen` }));
  return venster(`Voertuig Bus ${nr}`);
};
const knop = (el: HTMLElement, name: string) => within(el).getByRole('button', { name });
const opmerking = (el: HTMLElement, soort: string) => within(el).getByRole('textbox', { name: `Opmerking ${soort}` });
/** De gegevens bovenaan de fiche, per kopje. */
const gegevens = (el: HTMLElement) => Object.fromEntries([...el.querySelectorAll('dt')].map((dt) => [tekst(dt), tekst(dt.nextElementSibling)]));
const lijst = (el: HTMLElement, kop: string) => [...within(el).getByRole('heading', { name: kop }).closest('section')!.querySelectorAll('li')].map(tekst);
const rij = (nr: number) => tekst(within(screen.getByRole('table', { name: 'Voertuigen' })).getByRole('button', { name: `Bus ${nr} openen` }).closest('tr'));
const VRAAG = 'Wijzigingen niet bewaren?';

describe('Voertuigen: de fiche', () => {
  it('toont de gegevens van precies dat voertuig, zijn eigen defecten en zijn laatste acht werken', async () => {
    await toon();
    const el = await fiche(1);
    expect(tekst(el)).toContain('Bus 1900 001 · Testmerk · Bedrijfswagen, schoolbus, hybride');
    expect(gegevens(el)).toEqual({
      Nummerplaat: '9-TST-001', Chassisnummer: 'TESTCHASSIS001', Status: 'Actief', Zitplaatsen: '41',
      'In dienst sinds': 'ma 14 maart 2022', 'Uit dienst': 'do 31 januari 2030', Opmerking: 'Sleutel in kast 2',
    });
    expect(within(el).getByLabelText<HTMLInputElement>('Keuring SBAT').value).toBe('30/06/2027');
    expect(opmerking(el, 'Keuring SBAT')).toHaveProperty('value', 'Eerste proef');
    expect(within(el).getByLabelText<HTMLInputElement>('Brandblussers').value).toBe('');
    expect(lijst(el, 'Open defecten')).toEqual(['Carrosserie · Deur sluit traagAnna Voorbeeld · gisteren', 'Carrosserie · Kras achteraanAnna Voorbeeld · gisteren']);
    expect(tekst(within(el).getByRole('heading', { name: 'Open defecten' }).closest('section'))).toMatch(/^Open defecten2/);
    expect(lijst(el, 'Laatste werkprestaties')).toEqual(['H · Remmen nagekekenvr 18 december · Bert Voorbeeld1,5 u', 'H · Spiegel vervangenvr 18 december1,5 u']);
    expect(verzoeken.filter((v) => v.pad.includes('/werken'))).toEqual([{ methode: 'GET', pad: '/api/vehicles/b1/werken?limit=8' }]);
  });

  it('zonder gegevens staan er streepjes en lege staten, ook als de werken niet laden', async () => {
    antwoorden['GET /api/defecten'] = [];
    antwoorden['GET /api/vehicles/b2/werken'] = weiger(500, { error: 'Even niet' });
    await toon();
    const el = await fiche(2);
    expect(gegevens(el)).toEqual({ Nummerplaat: '—', Chassisnummer: '—', Status: 'Actief', Zitplaatsen: '—', 'In dienst sinds': '—', 'Uit dienst': '—' });
    expect(tekst(el)).toContain('Bus 2900 002 · Bus, lijnbus');
    expect(within(el).getByText('Niets open')).toBeTruthy();
    expect(await within(el).findByText('Nog geen werkprestaties')).toBeTruthy();
    expect(verzoeken).toContainEqual({ methode: 'GET', pad: '/api/vehicles/b2/werken?limit=8' });
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it('bewaart alleen de vervaldata die wijzigden; daarna is de fiche schoon en volgt de lijst', async () => {
    await toon();
    const el = await fiche(1);
    await datum(within(el).getByLabelText('Brandblussers'), '15/01/2027');
    await typ(opmerking(el, 'Brandblussers'), '2 stuks');
    await datum(within(el).getByLabelText('Tachograaf en snelheidsbegrenzer'), '');
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven()).toEqual([
      { methode: 'PUT', pad: '/api/vehicles/b1/vervaldata', body: { soort: 'brandblussers', validUntil: '2027-01-15', opmerking: '2 stuks' } },
      { methode: 'PUT', pad: '/api/vehicles/b1/vervaldata', body: { soort: 'tachograaf', validUntil: null, opmerking: null } },
    ]);
    expect(notifyMock.mock.calls).toEqual([['Vervaldata opgeslagen.', 'success']]);
    expect(rij(1)).toContain('15 jan 2027');
    expect(rij(1)).not.toContain('2028');
    // Niets meer te bewaren, dus ook geen vraag bij het sluiten.
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven()).toHaveLength(2);
    await klik(knop(el, 'Sluiten'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.pathname).toBe('/techniek/voertuigen');
  });

  it('wat de server weigert staat bij zijn soort; opnieuw opslaan stuurt alleen dat nog eens', async () => {
    antwoorden['PUT /api/vehicles/b1/vervaldata'] = (body: { soort: string }) => (body.soort === 'keuring'
      ? Response.json({ error: 'Ongeldige invoer', veldfouten: { opmerking: 'Kies een kortere opmerking' } }, { status: 400 }) : { success: true });
    await toon();
    const el = await fiche(1);
    await typ(opmerking(el, 'Keuring SBAT'), 'Te lang');
    await typ(opmerking(el, 'Tachograaf en snelheidsbegrenzer'), 'Nieuw toestel');
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(within(el).getByLabelText('Keuring SBAT').getAttribute('aria-invalid')).toBe('true');
    expect(within(el).getByText('Kies een kortere opmerking')).toBeTruthy();
    expect(notifyMock.mock.calls).toEqual([['1 vervaldatum opgeslagen.', 'success']]);
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven().map((v) => (v.body as { soort: string }).soort)).toEqual(['keuring', 'tachograaf', 'keuring']);
    await typ(opmerking(el, 'Keuring SBAT'), 'Kort');
    expect(within(el).queryByText('Kies een kortere opmerking')).toBeNull();
  });

  it('lukt er niets, dan één melding met Opnieuw proberen', async () => {
    antwoorden['PUT /api/vehicles/b1/vervaldata'] = weiger(500, { error: 'Even niet' });
    await toon();
    const el = await fiche(1);
    await typ(opmerking(el, 'Keuring SBAT'), 'Tweede proef');
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(notifyMock).toHaveBeenCalledTimes(1);
    const [melding, toon1, opties] = notifyMock.mock.calls[0];
    expect(melding).toMatch(/^Vervaldata opslaan is mislukt\./);
    expect([toon1, opties.action.label]).toEqual(['error', 'Opnieuw proberen']);
    antwoorden['PUT /api/vehicles/b1/vervaldata'] = { success: true };
    await act(async () => { opties.action.run(); });
    expect(geschreven().map((v) => v.body)).toEqual(Array(2).fill({ soort: 'keuring', validUntil: '2027-06-30', opmerking: 'Tweede proef' }));
  });

  it('onbewaarde vervaldata: Sluiten vraagt eerst, en Niet bewaren sluit zonder iets te sturen', async () => {
    await toon();
    const el = await fiche(1);
    await typ(opmerking(el, 'Keuring SBAT'), 'Toch niet');
    await klik(knop(el, 'Sluiten'));
    await klik(knop(await venster(VRAAG), 'Niet bewaren'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(geschreven()).toEqual([]);
  });

  it('Defect melden opent met dit voertuig gekozen; daarna staat de melding bovenaan en telt de lijst mee', async () => {
    antwoorden['POST /api/defecten'] = defect('d9', 'b1', 'Bel doet het niet');
    await toon(GARAGE);
    const el = await fiche(1);
    await klik(knop(el, 'Defect melden'));
    const melden = await screen.findByRole('dialog', { name: 'Defect melden' }, { timeout: 15_000 });
    const bus = within(melden).getByRole<HTMLSelectElement>('combobox');
    await waitFor(() => expect([bus.value, bus.disabled]).toEqual(['b1', true]));
    await typ(within(melden).getByLabelText(/Wat is er mis/), 'Bel doet het niet');
    await klik(knop(melden, 'Melden'));
    expect(geschreven()).toEqual([{ methode: 'POST', pad: '/api/defecten', body: { vehicleId: 'b1', werktype: 'T', omschrijving: 'Bel doet het niet' } }]);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Defect melden' })).toBeNull());
    expect(lijst(el, 'Open defecten').map((regel) => regel.split('Anna')[0])).toEqual(['Carrosserie · Bel doet het niet', 'Carrosserie · Deur sluit traag', 'Carrosserie · Kras achteraan']);
    expect(rij(1)).toMatch(/3$/);
  }, 25_000);

  it('alleen de planning kan een fiche bewerken of een voertuig toevoegen', async () => {
    await toon(GARAGE);
    expect(screen.queryByRole('button', { name: 'Voertuig toevoegen' })).toBeNull();
    const el = await fiche(1);
    expect(knop(el, 'Defect melden')).toBeTruthy();
    expect(within(el).queryByRole('button', { name: 'Fiche bewerken' })).toBeNull();
  });
});

describe('Voertuigen: toevoegen en bewerken', () => {
  /** Elk veld van het venster, met het kopje erboven en een andere waarde dan die van bus één. */
  const VELDEN: [veld: string, kop: string | RegExp, invoer: string, bewaard: unknown][] = [
    ['busnr', /^Busnummer/, '900 009', '900 009'], ['kortNr', 'Kort nummer', '9', 9], ['nummerplaat', 'Nummerplaat', '9-TST-009', '9-TST-009'],
    ['chassisnr', 'Chassisnummer', 'TESTCHASSIS009', 'TESTCHASSIS009'], ['merk', 'Merk en model', 'Ander merk', 'Ander merk'], ['zitplaatsen', 'Zitplaatsen', '55', 55],
    ['categorie', 'Categorie', 'privewagen', 'privewagen'], ['type', 'Type', 'sprinter', 'sprinter'], ['aandrijving', 'Aandrijving', 'diesel', 'diesel'], ['status', 'Status', 'reserve', 'reserve'],
    ['inDienst', 'In dienst sinds', '02/01/2025', '2025-01-02'], ['uitDienst', 'Uit dienst op', '03/01/2031', '2031-01-03'], ['opmerking', 'Opmerking', 'Nieuw', 'Nieuw'],
  ];
  const veld = (el: HTMLElement, kop: string | RegExp) => within(el).getByLabelText<HTMLInputElement>(kop);
  const vul = async (el: HTMLElement) => { for (const [, kop, invoer] of VELDEN) await datum(veld(el, kop), invoer); };
  const VOL = Object.fromEntries(VELDEN.map(([naam, , , bewaard]) => [naam, bewaard]));
  const toevoegen = async () => { await klik(screen.getByRole('button', { name: 'Voertuig toevoegen' })); return venster('Voertuig toevoegen'); };
  const bewerken = async () => { await klik(knop(await fiche(1), 'Fiche bewerken')); return venster('Fiche van Bus 1 bewerken'); };

  it('een nieuw voertuig begint leeg, met de vaste keuzes, en komt na het bewaren in de lijst', async () => {
    antwoorden['POST /api/vehicles'] = { ...EEN, ...VOL, id: 'b9', status: 'actief' };
    await toon();
    let el = await toevoegen();
    expect(tekst(el)).toMatch(/^Nieuw voertuig/);
    expect(VELDEN.map(([, kop]) => veld(el, kop).value)).toEqual(['', '', '', '', '', '', 'bus', 'lijnbus', 'elektrisch', 'actief', '', '', '']);
    expect(within(el).queryByRole('button', { name: 'Verwijderen' })).toBeNull();
    // Niets ingevuld: Annuleren sluit zonder vraag.
    await klik(knop(el, 'Annuleren'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    el = await toevoegen();
    await vul(el);
    await klik(knop(el, 'Opslaan'));
    expect(geschreven()).toEqual([{ methode: 'POST', pad: '/api/vehicles', body: VOL }]);
    expect(notifyMock.mock.calls).toEqual([['Voertuig toegevoegd.', 'success']]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(rij(9)).toContain('Ander merk');
  });

  it('bewerken begint met wat er staat, bewaart de hele fiche en toont ze daarna', async () => {
    antwoorden['PUT /api/vehicles/b1'] = (body: object) => ({ ...EEN, ...body });
    await toon();
    const el = await bewerken();
    expect(tekst(el)).toMatch(/^Bus 1: fiche/);
    expect(VELDEN.map(([, kop]) => veld(el, kop).value)).toEqual([
      '900 001', '1', '9-TST-001', 'TESTCHASSIS001', 'Testmerk', '41', 'bedrijfswagen', 'schoolbus', 'hybride', 'actief', '14/03/2022', '31/01/2030', 'Sleutel in kast 2',
    ]);
    await vul(el);
    await klik(knop(el, 'Opslaan'));
    expect(geschreven()).toEqual([{ methode: 'PUT', pad: '/api/vehicles/b1', body: VOL }]);
    expect(notifyMock.mock.calls).toEqual([['Voertuig bijgewerkt.', 'success']]);
    // Het venster gaat dicht, de fiche eronder blijft staan en toont het nieuwe.
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
    expect(gegevens(await venster('Voertuig Bus 9'))).toMatchObject({ Nummerplaat: '9-TST-009', Zitplaatsen: '55', Status: 'Reserve' });
  });

  it('een leeg veld blijft leeg: wat bus twee niet heeft, vertrekt ook zo', async () => {
    antwoorden['PUT /api/vehicles/b2'] = TWEE;
    await toon();
    await klik(knop(await fiche(2), 'Fiche bewerken'));
    await klik(knop(await venster('Fiche van Bus 2 bewerken'), 'Opslaan'));
    expect(geschreven().map((v) => v.body)).toEqual([{
      busnr: '900 002', kortNr: 2, nummerplaat: '', chassisnr: '', merk: '', type: 'lijnbus', categorie: 'bus', aandrijving: null, status: 'actief', inDienst: '', uitDienst: '', zitplaatsen: null, opmerking: '',
    }]);
  });

  it('elke weigering van de server staat bij haar eigen veld, en gaat weg zodra dat veld wijzigt', async () => {
    antwoorden['PUT /api/vehicles/b1'] = weiger(400, { error: 'Ongeldige invoer', veldfouten: Object.fromEntries(VELDEN.map(([naam]) => [naam, `Fout bij ${naam}`])) });
    await toon();
    const el = await bewerken();
    await klik(knop(el, 'Opslaan'));
    expect(notifyMock).not.toHaveBeenCalled();
    for (const [naam, kop, invoer] of VELDEN) {
      expect(document.getElementById(veld(el, kop).getAttribute('aria-describedby')!.split(' ')[0])?.textContent, naam).toBe(`Fout bij ${naam}`);
      await datum(veld(el, kop), invoer);
      expect(within(el).queryByText(`Fout bij ${naam}`), naam).toBeNull();
    }
  });

  it('een andere fout: Opnieuw proberen alleen bij bewerken, nooit bij toevoegen', async () => {
    antwoorden['PUT /api/vehicles/b1'] = weiger(500, { error: 'Even niet' });
    antwoorden['POST /api/vehicles'] = weiger(500, { error: 'Even niet' });
    await toon();
    const nieuw = await toevoegen();
    await typ(veld(nieuw, /^Busnummer/), '900 008');
    await klik(knop(nieuw, 'Opslaan'));
    expect(notifyMock.mock.calls[0]).toEqual([expect.stringMatching(/^Opslaan is mislukt\./), 'error', undefined]);
    // Het venster staat er nog, met wat er ingevuld was: Annuleren vraagt eerst.
    await klik(knop(nieuw, 'Annuleren'));
    await klik(knop(await venster(VRAAG), 'Niet bewaren'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const el = await bewerken();
    await klik(knop(el, 'Opslaan'));
    expect(notifyMock.mock.calls[1][2].action.label).toBe('Opnieuw proberen');
    await act(async () => { notifyMock.mock.calls[1][2].action.run(); });
    expect(geschreven().map((v) => `${v.methode} ${v.pad}`)).toEqual(['POST /api/vehicles', 'PUT /api/vehicles/b1', 'PUT /api/vehicles/b1']);
  });

  it('een verwijderd voertuig is weg uit de lijst, en zijn fiche sluit mee', async () => {
    antwoorden['DELETE /api/vehicles/b1'] = { success: true };
    await toon();
    const el = await bewerken();
    expect(window.location.pathname).toBe('/techniek/voertuigen/b1');
    await klik(knop(el, 'Verwijderen'));
    await klik(knop(await venster('Voertuig verwijderen?'), 'Verwijderen'));
    expect(geschreven()).toEqual([{ methode: 'DELETE', pad: '/api/vehicles/b1' }]);
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull(); expect(window.location.pathname).toBe('/techniek/voertuigen'); });
    expect(screen.queryByRole('button', { name: 'Bus 1 openen' })).toBeNull();
    expect(rij(2)).toContain('900 002');
  });
});
