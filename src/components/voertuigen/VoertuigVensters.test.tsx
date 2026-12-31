import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AppDataProvider } from '../../app/AppDataContext';
import { navigeer } from '../../app/router';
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

  it('zonder gegevens staan er streepjes en lege staten', async () => {
    antwoorden['GET /api/defecten'] = [];
    antwoorden['GET /api/vehicles/b2/werken'] = [];
    await toon();
    const el = await fiche(2);
    expect(gegevens(el)).toEqual({ Nummerplaat: '—', Chassisnummer: '—', Status: 'Actief', Zitplaatsen: '—', 'In dienst sinds': '—', 'Uit dienst': '—' });
    expect(tekst(el)).toContain('Bus 2900 002 · Bus, lijnbus');
    expect(within(el).getByText('Niets open')).toBeTruthy();
    expect(await within(el).findByText('Nog geen werkprestaties')).toBeTruthy();
    expect(verzoeken).toContainEqual({ methode: 'GET', pad: '/api/vehicles/b2/werken?limit=8' });
    expect(within(el).queryByRole('alert')).toBeNull();
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it('laden de werken niet, dan staat er een fout met Opnieuw proberen en nooit dat er geen zijn', async () => {
    antwoorden['GET /api/vehicles/b1/werken'] = weiger(500, { error: 'Even niet' });
    await toon();
    const el = await fiche(1);
    const fout = await within(el).findByRole('alert');
    expect(tekst(fout)).toContain('De werkprestaties konden niet laden.');
    expect(within(el).queryByText('Nog geen werkprestaties')).toBeNull();
    // Nog eens mis: de kaart blijft, met dezelfde knop.
    await klik(knop(fout, 'Opnieuw proberen'));
    await waitFor(() => expect(knop(within(el).getByRole('alert'), 'Opnieuw proberen')).toHaveProperty('disabled', false));
    // De rest van de fiche blijft gewoon te gebruiken, ook wat er al getypt is.
    await typ(opmerking(el, 'Keuring SBAT'), 'Mijn opmerking');
    antwoorden['GET /api/vehicles/b1/werken'] = [werk('w1', 'Remmen nagekeken')];
    await klik(knop(within(el).getByRole('alert'), 'Opnieuw proberen'));
    await waitFor(() => expect(lijst(el, 'Laatste werkprestaties')).toEqual(['H · Remmen nagekekenvr 18 december · Bert Voorbeeld1,5 u']));
    expect(within(el).queryByRole('alert')).toBeNull();
    expect(opmerking(el, 'Keuring SBAT')).toHaveProperty('value', 'Mijn opmerking');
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

describe('Voertuigen: een open fiche als een collega intussen iets wijzigt', () => {
  const KEURING = 'Keuring SBAT';
  const datumveld = (el: HTMLElement, soort = KEURING) => within(el).getByLabelText<HTMLInputElement>(soort);
  const stand = (el: HTMLElement, soort = KEURING) => [datumveld(el, soort).value, opmerking(el, soort).getAttribute('value')];
  /** De collega bewaart een andere keuring voor bus één; de rest blijft zoals het was. */
  const collega = (validUntil: string, opm: string | null) => {
    antwoorden['GET /api/vehicle-expiries'] = [
      { vehicleId: 'b1', soort: 'keuring', validUntil, opmerking: opm },
      { vehicleId: 'b1', soort: 'tachograaf', validUntil: '2028-02-01', opmerking: null },
      { vehicleId: 'b2', soort: 'brandblussers', validUntil: '2027-09-09', opmerking: 'Van bus twee' },
    ];
  };
  /** Terug naar het venster na meer dan een minuut: het scherm haalt de lijst dan stil opnieuw op. */
  const terugOpScherm = async () => {
    const voor = verzoeken.filter((v) => v.pad === '/api/vehicle-expiries').length;
    vi.setSystemTime(Date.now() + 61_000);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(verzoeken.filter((v) => v.pad === '/api/vehicle-expiries')).toHaveLength(voor + 1));
    await act(async () => {});
  };
  const sluitZonderVraag = async (el: HTMLElement) => {
    await klik(knop(el, 'Sluiten'));
    expect(screen.queryByRole('dialog', { name: VRAAG })).toBeNull();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  };

  it('wie niets wijzigde ziet de nieuwe waarden, en Opslaan zet niets terug', async () => {
    await toon();
    const el = await fiche(1);
    collega('2028-01-15', 'Tweede proef');
    await terugOpScherm();
    expect(rij(1)).toContain('15 jan 2028');
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven()).toEqual([]);
    expect(stand(el)).toEqual(['15/01/2028', 'Tweede proef']);
    await sluitZonderVraag(el);
  });

  it('wie alleen de opmerking wijzigde, stuurt de datum van de collega mee en niet de oude', async () => {
    await toon();
    const el = await fiche(1);
    await typ(opmerking(el, KEURING), 'Mijn opmerking');
    collega('2028-01-15', 'Tweede proef');
    await terugOpScherm();
    expect(stand(el)).toEqual(['15/01/2028', 'Mijn opmerking']);
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven().map((v) => v.body)).toEqual([{ soort: 'keuring', validUntil: '2028-01-15', opmerking: 'Mijn opmerking' }]);
    await sluitZonderVraag(el);
  });

  it('wie de datum zelf wijzigde, houdt zijn datum, met de opmerking van de collega', async () => {
    await toon();
    const el = await fiche(1);
    await datum(datumveld(el), '01/03/2029');
    collega('2028-01-15', 'Tweede proef');
    await terugOpScherm();
    expect(stand(el)).toEqual(['01/03/2029', 'Tweede proef']);
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven().map((v) => v.body)).toEqual([{ soort: 'keuring', validUntil: '2029-03-01', opmerking: 'Tweede proef' }]);
  });

  it('wat bewaard is telt niet meer als eigen wijziging als een collega het daarna verandert', async () => {
    await toon();
    const el = await fiche(1);
    await datum(datumveld(el), '01/03/2029');
    await typ(opmerking(el, KEURING), 'Mijn opmerking');
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven()).toHaveLength(1);
    collega('2028-01-15', 'Tweede proef');
    await terugOpScherm();
    expect(stand(el)).toEqual(['15/01/2028', 'Tweede proef']);
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven()).toHaveLength(1);
  });

  it('wat je zelf terugzet telt ook niet als wijziging', async () => {
    await toon();
    const el = await fiche(1);
    await datum(datumveld(el), '01/03/2029');
    await datum(datumveld(el), '30/06/2027');
    await typ(opmerking(el, KEURING), 'Iets anders');
    await typ(opmerking(el, KEURING), 'Eerste proef');
    collega('2028-01-15', 'Tweede proef');
    await terugOpScherm();
    expect(stand(el)).toEqual(['15/01/2028', 'Tweede proef']);
    await sluitZonderVraag(el);
  });

  it('in het datumveld staan zonder te typen is geen wijziging', async () => {
    await toon();
    const el = await fiche(1);
    await act(async () => { datumveld(el).focus(); });
    collega('2028-01-15', 'Tweede proef');
    await terugOpScherm();
    await act(async () => { knop(el, 'Vervaldata opslaan').focus(); });
    expect(stand(el)).toEqual(['15/01/2028', 'Tweede proef']);
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven()).toEqual([]);
    // Wie er wel iets typt, houdt dat.
    await act(async () => { datumveld(el).focus(); });
    collega('2028-02-20', 'Derde proef');
    await terugOpScherm();
    await typ(datumveld(el), '05/05/2029');
    await act(async () => { knop(el, 'Vervaldata opslaan').focus(); });
    expect(stand(el)).toEqual(['05/05/2029', 'Derde proef']);
  });

  /** De kalender van een soort, open. In een echte browser gaat de focus eerst naar de knop. */
  const kalender = async (el: HTMLElement) => {
    const knopje = within(datumveld(el).parentElement!).getByRole('button', { name: 'Kalender openen' });
    await act(async () => { knopje.focus(); });
    await klik(knopje);
    return venster('Datum kiezen');
  };
  const dag = async (kiezer: HTMLElement, iso: string) => { const cel = kiezer.querySelector<HTMLElement>(`[data-iso="${iso}"]`)!; await act(async () => { cel.focus(); }); await klik(cel); };
  const naar = (el: HTMLElement) => act(async () => { el.focus(); });

  it('een dag uit de kalender gaat mee, en een teruggetypte datum ook', async () => {
    await toon();
    const el = await fiche(1);
    await dag(await kalender(el), '2027-06-15');
    expect(stand(el)).toEqual(['15/06/2027', 'Eerste proef']);
    await typ(datumveld(el), '30/06/2027');
    await naar(knop(el, 'Vervaldata opslaan'));
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven()).toEqual([]);
    await dag(await kalender(el), '2027-06-15');
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven().map((v) => v.body)).toEqual([{ soort: 'keuring', validUntil: '2027-06-15', opmerking: 'Eerste proef' }]);
  });

  it('gewist in de kalender en dan toch teruggetypt: de datum wordt niet gewist', async () => {
    await toon();
    const el = await fiche(1);
    await klik(knop(await kalender(el), 'Wissen'));
    expect(stand(el)).toEqual(['', 'Eerste proef']);
    await typ(datumveld(el), '30/06/2027');
    await naar(knop(el, 'Vervaldata opslaan'));
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven()).toEqual([]);
    expect(stand(el)).toEqual(['30/06/2027', 'Eerste proef']);
  });

  it('langs de kalenderknop lopen zonder te kiezen is geen wijziging', async () => {
    await toon();
    const el = await fiche(1);
    await naar(datumveld(el));
    collega('2028-01-15', 'Tweede proef');
    await terugOpScherm();
    await naar(within(datumveld(el).parentElement!).getByRole('button', { name: 'Kalender openen' }));
    await naar(opmerking(el, KEURING));
    expect(stand(el)).toEqual(['15/01/2028', 'Tweede proef']);
    await naar(datumveld(el));
    await naar(knop(el, 'Vervaldata opslaan'));
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven()).toEqual([]);
  });

  it.each([['voor', false], ['na', true]])('de kalender openen en met Escape sluiten is geen wijziging (verversing %s het openen)', async (_, naOpenen) => {
    await toon();
    const el = await fiche(1);
    await naar(datumveld(el));
    collega('2028-01-15', 'Tweede proef');
    if (!naOpenen) await terugOpScherm();
    const kiezer = await kalender(el);
    await naar(kiezer.querySelector<HTMLElement>('[data-iso="2027-06-30"]')!);
    if (naOpenen) await terugOpScherm();
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: 'Escape' }); });
    await naar(datumveld(el));
    await naar(knop(el, 'Vervaldata opslaan'));
    expect(stand(el)).toEqual(['15/01/2028', 'Tweede proef']);
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven()).toEqual([]);
  });

  it('wie na de verversing een dag uit de kalender kiest, bewaart die dag', async () => {
    await toon();
    const el = await fiche(1);
    await naar(datumveld(el));
    collega('2028-01-15', 'Tweede proef');
    await terugOpScherm();
    await dag(await kalender(el), '2027-06-15');
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven().map((v) => v.body)).toEqual([{ soort: 'keuring', validUntil: '2027-06-15', opmerking: 'Tweede proef' }]);
  });

  it('komt de lijst binnen terwijl je in een ander venster zit, dan is dat ook geen wijziging', async () => {
    await toon();
    const el = await fiche(1);
    await naar(datumveld(el));
    // Het venster verliest de focus: het veld krijgt een blur, maar blijft het actieve element.
    await act(async () => { fireEvent.blur(datumveld(el)); });
    expect(document.activeElement).toBe(datumveld(el));
    collega('2028-01-15', 'Tweede proef');
    await terugOpScherm();
    await act(async () => { fireEvent.focus(datumveld(el)); });
    await naar(knop(el, 'Vervaldata opslaan'));
    expect(stand(el)).toEqual(['15/01/2028', 'Tweede proef']);
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven()).toEqual([]);
  });

  it('sluit de kalender zonder dat de focus terugkomt (de terugknop), dan volgt het veld toch', async () => {
    await toon();
    const el = await fiche(1);
    const kiezer = await kalender(el);
    await naar(kiezer.querySelector<HTMLElement>('[data-iso="2027-06-30"]')!);
    await act(async () => { fireEvent.pointerDown(document.body); });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Datum kiezen' })).toBeNull());
    expect(document.activeElement).toBe(document.body);
    collega('2028-01-15', 'Tweede proef');
    await terugOpScherm();
    expect(stand(el)).toEqual(['15/01/2028', 'Tweede proef']);
  });

  it('een getypte datum blijft staan als je daarna even in de kalender kijkt', async () => {
    await toon();
    const el = await fiche(1);
    await naar(datumveld(el));
    await typ(datumveld(el), '05/05/2029');
    collega('2028-01-15', 'Tweede proef');
    await terugOpScherm();
    const kiezer = await kalender(el);
    await naar(kiezer.querySelector<HTMLElement>('[data-iso="2029-05-05"]')!);
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: 'Escape' }); });
    await naar(datumveld(el));
    await naar(knop(el, 'Vervaldata opslaan'));
    expect(stand(el)).toEqual(['05/05/2029', 'Tweede proef']);
  });

  it.each([
    ['Escape', async () => { fireEvent.keyDown(document.activeElement!, { key: 'Escape' }); }],
    ['een klik ernaast', async () => { fireEvent.pointerDown(document.body); }],
    ['de terugknop', async () => { window.history.back(); }],
  ])('getypt en de kalender gesloten met %s: de fiche bewaart de getypte datum, ook als een collega intussen iets wijzigde', async (_, sluit) => {
    await toon();
    const el = await fiche(1);
    await naar(datumveld(el));
    await typ(datumveld(el), '05/05/2029');
    const kiezer = await kalender(el);
    await naar(kiezer.querySelector<HTMLElement>('[data-iso="2029-05-05"]')!);
    collega('2028-01-15', 'Tweede proef');
    await terugOpScherm();
    await act(sluit);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Datum kiezen' })).toBeNull());
    expect(stand(el)).toEqual(['05/05/2029', 'Tweede proef']);
    await naar(knop(el, 'Vervaldata opslaan'));
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven().map((v) => v.body)).toEqual([{ soort: 'keuring', validUntil: '2029-05-05', opmerking: 'Tweede proef' }]);
  });

  it('Enter in het datumveld houdt de focus daar, ook na een verversing', async () => {
    await toon();
    const el = await fiche(1);
    await naar(datumveld(el));
    collega('2028-01-15', 'Tweede proef');
    await terugOpScherm();
    await act(async () => { fireEvent.keyDown(datumveld(el), { key: 'Enter' }); });
    expect(document.activeElement).toBe(datumveld(el));
    expect(geschreven()).toEqual([]);
  });

  it('een lijst die voor het bewaren vertrok en erna aankomt, zet de bewaarde datum niet terug', async () => {
    await toon();
    const el = await fiche(1);
    const oud = antwoorden['GET /api/vehicle-expiries'];
    let laatDoor = () => {};
    antwoorden['GET /api/vehicle-expiries'] = () => new Promise((klaar) => { laatDoor = () => klaar(oud); });
    await terugOpScherm();
    await datum(datumveld(el), '01/03/2029');
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven()).toHaveLength(1);
    // De oude lijst telt niet: het scherm vraagt ze meteen opnieuw. Wordt er intussen nog eens bewaard, dan weer.
    await act(async () => { laatDoor(); });
    await datum(datumveld(el), '01/03/2030');
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(geschreven()).toHaveLength(2);
    antwoorden['GET /api/vehicle-expiries'] = [
      { vehicleId: 'b1', soort: 'keuring', validUntil: '2030-03-01', opmerking: 'Eerste proef' },
      { vehicleId: 'b1', soort: 'brandblussers', validUntil: '2028-04-04', opmerking: 'Van de collega' },
    ];
    await act(async () => { laatDoor(); });
    await waitFor(() => expect(stand(el, 'Brandblussers')).toEqual(['04/04/2028', 'Van de collega']));
    expect(stand(el)).toEqual(['01/03/2030', 'Eerste proef']);
    expect(rij(1)).toContain('1 mrt 2030');
  });

  it('een datum die je met Enter bewaart kan je meteen weer terugzetten', async () => {
    await toon();
    const el = await fiche(1);
    await act(async () => { datumveld(el).focus(); });
    for (const [invoer, bewaard] of [['01/03/2029', '2029-03-01'], ['30/06/2027', '2027-06-30']]) {
      await typ(datumveld(el), invoer);
      await act(async () => { fireEvent.keyDown(datumveld(el), { key: 'Enter' }); });
      await klik(knop(el, 'Vervaldata opslaan'));
      expect(geschreven().at(-1)?.body).toEqual({ soort: 'keuring', validUntil: bewaard, opmerking: 'Eerste proef' });
    }
    expect(geschreven()).toHaveLength(2);
  });

  it('Opnieuw proberen stuurt wat er dan staat, niet de datum van voor de wijziging van de collega', async () => {
    antwoorden['PUT /api/vehicles/b1/vervaldata'] = weiger(500, { error: 'Even niet' });
    await toon();
    const el = await fiche(1);
    await typ(opmerking(el, KEURING), 'Mijn opmerking');
    await klik(knop(el, 'Vervaldata opslaan'));
    const opnieuw = notifyMock.mock.calls[0][2].action.run as () => void;
    collega('2028-01-15', 'Tweede proef');
    await terugOpScherm();
    antwoorden['PUT /api/vehicles/b1/vervaldata'] = { success: true };
    await act(async () => { opnieuw(); });
    expect(geschreven().at(-1)?.body).toEqual({ soort: 'keuring', validUntil: '2028-01-15', opmerking: 'Mijn opmerking' });
  });

  it('een opmerking zonder datum kan de server niet bewaren: ze blijft staan en Sluiten vraagt het', async () => {
    await toon();
    const el = await fiche(1);
    await typ(opmerking(el, 'Brandblussers'), 'Nog te plannen');
    await klik(knop(el, 'Vervaldata opslaan'));
    expect(stand(el, 'Brandblussers')).toEqual(['', 'Nog te plannen']);
    await klik(knop(el, 'Sluiten'));
    expect(await venster(VRAAG)).toBeTruthy();
  });

  it('gaat het adres naar een ander voertuig, dan gaat niets van het vorige mee', async () => {
    await toon();
    const el = await fiche(1);
    await typ(opmerking(el, KEURING), 'Voor bus een');
    await act(async () => { navigeer('voertuigen', { params: ['b2'] }); });
    const twee = await venster('Voertuig Bus 2');
    expect(stand(twee)).toEqual(['', '']);
    expect(stand(twee, 'Brandblussers')).toEqual(['09/09/2027', 'Van bus twee']);
    await klik(knop(twee, 'Vervaldata opslaan'));
    expect(geschreven()).toEqual([]);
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

  /** Wat er onder het veld staat, voor wie kijkt en voor wie luistert. */
  const foutBij = (el: HTMLElement, kop: string) => {
    const id = veld(el, kop).getAttribute('aria-describedby')?.split(' ')[0];
    return veld(el, kop).getAttribute('aria-invalid') === 'true' && id ? document.getElementById(id)?.textContent : undefined;
  };
  it.each<[string, string]>([
    ['Kort nummer', 'negen'], ['Zitplaatsen', 'veertig'], ['Zitplaatsen', '41a'], ['Kort nummer', '1e3'], ['Zitplaatsen', '0x10'], ['Zitplaatsen', '41,5'],
  ])('%s met "%s" is geen getal: de fout staat bij het veld, wat getypt is blijft staan en er wordt niets bewaard', async (kop, invoer) => {
    antwoorden['PUT /api/vehicles/b1'] = (body: object) => ({ ...EEN, ...body });
    await toon();
    const el = await bewerken();
    await typ(veld(el, kop), invoer);
    expect(veld(el, kop).value).toBe(invoer);
    await klik(knop(el, 'Opslaan'));
    expect(geschreven()).toEqual([]);
    expect(notifyMock).not.toHaveBeenCalled();
    expect(foutBij(el, kop)).toBe('Vul een geheel getal in');
    // De fout gaat weg zodra het veld wijzigt, en met een getal lukt het bewaren wel. Spaties eromheen tellen niet.
    await typ(veld(el, kop), ' 7 ');
    expect(foutBij(el, kop)).toBeUndefined();
    await klik(knop(el, 'Opslaan'));
    expect(geschreven().map((v) => v.body)).toEqual([expect.objectContaining({ kortNr: 1, zitplaatsen: 41, [kop === 'Kort nummer' ? 'kortNr' : 'zitplaatsen']: 7 })]);
  });

  it('zijn beide geen getal, dan staat de fout bij allebei; ook bij een nieuw voertuig wordt er niets bewaard', async () => {
    await toon();
    const el = await toevoegen();
    await typ(veld(el, /^Busnummer/), '900 008');
    await typ(veld(el, 'Kort nummer'), 'acht');
    await typ(veld(el, 'Zitplaatsen'), 'veel');
    await klik(knop(el, 'Opslaan'));
    expect(geschreven()).toEqual([]);
    expect(['Kort nummer', 'Zitplaatsen'].map((kop) => foutBij(el, kop))).toEqual(['Vul een geheel getal in', 'Vul een geheel getal in']);
  });

  it('een getal leegmaken bewaart leeg, en letters in een leeg veld tellen als een wijziging bij het sluiten', async () => {
    antwoorden['PUT /api/vehicles/b1'] = (body: object) => ({ ...EEN, ...body });
    await toon();
    const nieuw = await toevoegen();
    await typ(veld(nieuw, 'Kort nummer'), 'negen');
    await klik(knop(nieuw, 'Annuleren'));
    await klik(knop(await venster(VRAAG), 'Niet bewaren'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const el = await bewerken();
    await typ(veld(el, 'Zitplaatsen'), '');
    await klik(knop(el, 'Opslaan'));
    expect(geschreven().map((v) => v.body)).toEqual([expect.objectContaining({ kortNr: 1, zitplaatsen: null })]);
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
