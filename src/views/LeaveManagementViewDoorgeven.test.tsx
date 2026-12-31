import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { VerlofOpdracht } from '../lib/verlofOpdracht';
import type { LeaveRequest, User } from '../types';

/**
 * Het scherm Verlof is opgebouwd uit onderdelen (src/components/verlof) die hun toestand en hun functies van het scherm
 * krijgen. Deze proef loopt de knoppen af op de plaatsen waar die onderdelen samenkomen: het aanvraagvenster, de
 * kalender met de dagkaart, en de lijst die op een beslissing wacht. Doet de juiste knop het juiste, met de juiste
 * gegevens? Alles loopt via het echte scherm, met een vaste klok en verzonnen gegevens.
 */
const server = vi.hoisted(() => ({ gevraagd: [] as string[], limieten: {} as object, bezetting: {} as Record<string, number> }));
vi.mock('../lib/api', () => ({
  apiJson: vi.fn(async (adres: string) => {
    if (adres === '/api/verlof/limieten') return server.limieten;
    if (adres.startsWith('/api/activity/')) { server.gevraagd.push(`GET ${adres}`); return []; }
    return { dagen: Object.entries(server.bezetting).map(([datum, aantal]) => ({ datum, aantal })) };
  }),
  apiFetch: vi.fn(async (adres: string, opties?: { method?: string; body?: string }) => {
    server.gevraagd.push(`${opties?.method ?? 'GET'} ${adres}`);
    return new Response(opties?.body, { status: 200 });
  }),
}));

import { LeaveManagementView } from './LeaveManagementView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

const mens = (id: string, name: string, role: User['role']): User => ({ id, name, employeeId: id, role, isActive: true });
const ANNA = mens('c1', 'Anna Voorbeeld', 'chauffeur');
const BERT = mens('c2', 'Bert Voorbeeld', 'chauffeur');
const TIM = mens('t1', 'Tim Voorbeeld', 'technieker');
const PLANNER = mens('p1', 'Pia Voorbeeld', 'planner');
const BEHEER = mens('a1', 'Ada Voorbeeld', 'admin');
const MENSEN = [ANNA, BERT, TIM, PLANNER, BEHEER];
const NU = '2026-11-05T09:00:00.000Z';

const verlof = (id: string, wie: User, startDate: string, endDate = startDate, extra: Partial<LeaveRequest> = {}): LeaveRequest =>
  ({ id, userId: wie.id, startDate, endDate, type: 'betaald_verlof', status: 'approved', createdAt: '2026-01-05T08:00:00.000Z', ...extra });

/** Wat het scherm bewaarde (de aanvraag die erbij kwam), waarover het besliste, en wat het meldde. */
let bewaard: LeaveRequest[][] = [];
let beslist: unknown[][] = [];
let meldingen: string[] = [];
let bewarenLukt = true;
const opMelding = (e: Event) => { meldingen.push((e as CustomEvent<{ message: string }>).detail.message); };

beforeEach(() => {
  // Donderdag 5 november 2026.
  vi.useFakeTimers({ now: new Date(NU) });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
  window.history.replaceState(null, '', '/verlof');
  Object.assign(server, { gevraagd: [], limieten: { standaard: 2, periodes: [] }, bezetting: { '2026-11-12': 1 } });
  bewaard = []; beslist = []; meldingen = []; bewarenLukt = true;
  window.addEventListener('vhb-toast', opMelding);
});
afterEach(async () => {
  window.removeEventListener('vhb-toast', opMelding);
  cleanup();
  // Een venster ruimt na het sluiten nog zijn stap in de historiek op. Laat dat uitlopen, anders wacht de volgende test erop.
  await vi.advanceTimersByTimeAsync(1000);
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
});

const wacht = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
/** Het echte scherm, met een lijst die alles overneemt wat bewaard wordt, zoals de datalaag. */
const teken = async (kijker: User, start: LeaveRequest[] = []) => {
  function Scherm() {
    const [lijst, setLijst] = useState(start);
    const onSave = async (wat: LeaveRequest[] | VerlofOpdracht) => {
      const nieuw = (typeof wat === 'function' ? wat(lijst) : wat)!;
      bewaard.push(nieuw.filter((r) => !lijst.includes(r)));
      expect(nieuw.filter((r) => lijst.includes(r))).toEqual(lijst);
      if (bewarenLukt) setLijst(nieuw);
      return bewarenLukt;
    };
    const onDecide = async (...wat: unknown[]) => { beslist.push(wat); return true; };
    return <LeaveManagementView user={kijker} users={MENSEN} leaveRequests={lijst} onSave={onSave} onDecide={onDecide} />;
  }
  render(<Scherm />);
  await wacht();
};

/** De vensters die open staan, het onderste eerst. Een venster dat aan het sluiten is, is meteen inert. */
const vensters = () => [...document.querySelectorAll('[role="dialog"]')].filter((el) => !el.closest('[inert]'));
const titels = () => vensters().map((el) => el.querySelector('h2')!.textContent);
/** Klikt op de knop met die naam in het bovenste venster, of op het scherm als er geen venster open staat. Staat de
 *  naam er twee keer (Annuleren in de vraag om te annuleren), dan is de laatste de knop die het doet. */
const klik = async (naam: string, aantal = 1) => {
  const knoppen = [...(vensters().at(-1) ?? document).querySelectorAll('button')]
    .filter((knop) => !knop.closest('[inert]') && (knop.getAttribute('aria-label') ?? knop.textContent!.trim()) === naam);
  expect(knoppen, naam).toHaveLength(aantal);
  await act(async () => { fireEvent.click(knoppen.at(-1)!); });
  await wacht();
};
const veld = (naam: string) => {
  const label = [...vensters().at(-1)!.querySelectorAll('label')].find((l) => l.textContent!.startsWith(naam));
  return label ? (document.getElementById(label.htmlFor) as HTMLInputElement) : null;
};
const vul = async (naam: string, waarde: string) => {
  const vak = veld(naam)!;
  await act(async () => { fireEvent.focus(vak); fireEvent.change(vak, { target: { value: waarde } }); fireEvent.blur(vak); });
  await wacht();
};
const kiesPeriode = async (van: string, tot: string) => { await vul('Van', van); await vul('Tot en met', tot); };
/** Wat er in het aanvraagvenster ingevuld staat. */
const ingevuld = () => ({ wie: (veld('Chauffeur') ?? veld('Voor wie'))?.value, van: veld('Van')!.value, tot: veld('Tot en met')!.value, soort: veld('Type verlof')!.value, opmerking: veld('Opmerking')!.value });
const LEEG = { wie: '', van: '', tot: '', soort: 'betaald_verlof', opmerking: '' };

/** Een dag in de kalender van het scherm, ook als er een venster voor staat. */
const dag = (nummer: number) => document.querySelector(`[data-verlofmaand] button[aria-label^="${nummer}:"]`)!;
const klikDag = async (nummer: number) => { await act(async () => { fireEvent.click(dag(nummer)); }); await wacht(); };
/** Het raster met de dagen in het aanvraagvenster. */
const raster = () => vensters()[0].querySelector('[role="grid"]')!;
const inRaster = (datum: string) => raster().querySelector<HTMLButtonElement>(`[data-iso="${datum}"]`)!;
/** Welke maand toont de kalender, en welke het raster in het venster? De vorige maand schuift eerst uit beeld. */
const maanden = async () => {
  await wacht(500);
  return [...[...document.querySelectorAll('[data-verlofmaand]')].map((el) => el.getAttribute('data-verlofmaand')), raster().querySelector('[data-iso$="-15"]')!.getAttribute('data-iso')];
};
/** De kaart van de gekozen dag onder de kalender. */
const dagkaart = () => [...document.querySelectorAll('h3')].find((kop) => kop.textContent!.startsWith('Verlof op '))?.closest('.surface-card') ?? null;

const alsStaf = async (naam: string) => {
  await klik('Meer acties');
  await act(async () => { fireEvent.click([...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent === naam)!); });
  await wacht();
};

describe('Verlof: het aanvraagvenster', () => {
  it('registreren bewaart wat ingevuld is voor de gekozen chauffeur, en het venster blijft open voor de volgende periode', async () => {
    await teken(PLANNER, [verlof('v1', ANNA, '2026-02-02', '2026-02-03'), verlof('v2', BERT, '2026-04-07'), verlof('ziek', ANNA, '2026-03-04', '2026-03-04', { type: 'ziekte' })]);
    await klik('Verlof registreren');
    expect([titels(), ingevuld()]).toEqual([['Verlof registreren'], LEEG]);
    // Ook voor de chauffeur gekozen is, zijn de voorbije dagen te kiezen.
    expect(inRaster('2026-11-02').disabled).toBe(false);
    await vul('Chauffeur', 'c1');
    // Wat er al vastligt: alleen van deze chauffeur, en een ziekmelding staat er niet bij.
    expect([...vensters()[0].querySelectorAll('li')].map((rij) => rij.textContent)).toEqual(['ma 2 feb tot di 3 feb(2 dagen)Betaald verlof']);
    await vul('Type verlof', 'klein_verlet');
    await vul('Opmerking', 'Stond op papier');
    // In het verleden mag hier, het is al goedgekeurd.
    await kiesPeriode('02/11/2026', '03/11/2026');
    await klik('Vastleggen');
    expect(bewaard).toEqual([[{ id: expect.any(String), userId: 'c1', startDate: '2026-11-02', endDate: '2026-11-03', type: 'klein_verlet', comment: 'Stond op papier', status: 'approved', createdAt: NU, decidedAt: NU }]]);
    expect(meldingen).toEqual(['Anna Voorbeeld: klein verlet ma 2 nov tot di 3 nov vastgelegd.']);
    expect([titels(), ingevuld()]).toEqual([['Verlof registreren'], { ...LEEG, wie: 'c1', soort: 'klein_verlet' }]);

    // Het kruisje vraagt niets meer, alles is bewaard, en het houdt de chauffeur vast. "Klaar" doet dat niet.
    await klik('Sluiten');
    expect(titels()).toEqual([]);
    await klik('Verlof registreren');
    expect(ingevuld()).toEqual({ ...LEEG, wie: 'c1' });
    await klik('Klaar');
    await klik('Verlof registreren');
    expect(ingevuld()).toEqual(LEEG);
    // Zonder chauffeur wordt er niets bewaard, en de fout staat bij dat veld.
    await kiesPeriode('02/11/2026', '03/11/2026');
    await klik('Vastleggen');
    expect(bewaard).toHaveLength(1);
    expect(veld('Chauffeur')!.closest('[data-fout]')?.textContent).toContain('Kies eerst de chauffeur voor wie je het verlof vastlegt.');
  });

  it('een chauffeur vraagt voor zichzelf: het wacht op de planning, en het venster sluit leeg', async () => {
    // Ook zijn ziekmelding vertrekt mee: een chauffeur bewaart de hele lijst van het scherm (zie onSave in teken).
    await teken(ANNA, [verlof('v1', ANNA, '2026-02-02'), verlof('ziek', ANNA, '2026-03-04', '2026-03-04', { type: 'ziekte' })]);
    await klik('Verlof aanvragen');
    expect([titels(), ingevuld()]).toEqual([['Verlof aanvragen'], { ...LEEG, wie: undefined }]);
    // Gisteren kan niet, en na volgend jaar ook niet: het veld weigert de dag, het raster zet hem uit.
    await vul('Van', '04/11/2026');
    expect(vensters()[0].textContent).toContain('Je kan geen verlof aanvragen in het verleden.');
    expect([inRaster('2026-11-04').disabled, inRaster('2026-11-05').disabled]).toEqual([true, false]);
    await vul('Van', '03/01/2028');
    expect(vensters()[0].textContent).toContain('Verlof aanvragen kan tot en met 31/12/2027.');
    await kiesPeriode('10/11/2026', '12/11/2026');
    await vul('Opmerking', 'Familiefeest');
    await klik('Aanvraag indienen');
    expect(bewaard).toEqual([[{ id: expect.any(String), userId: 'c1', startDate: '2026-11-10', endDate: '2026-11-12', type: 'betaald_verlof', comment: 'Familiefeest', status: 'pending', createdAt: NU }]]);
    expect([titels(), meldingen]).toEqual([[], []]);
    await klik('Verlof aanvragen');
    expect(ingevuld()).toEqual({ ...LEEG, wie: undefined });
  });

  it('een planner vraagt voor zichzelf, of legt het voor een ander meteen vast', async () => {
    await teken(PLANNER);
    await alsStaf('Verlof aanvragen');
    expect(titels()).toEqual(['Verlof aanvragen']);
    await kiesPeriode('10/11/2026', '10/11/2026');
    await klik('Aanvraag indienen');
    await alsStaf('Verlof aanvragen');
    await vul('Voor wie', 'c2');
    await kiesPeriode('16/11/2026', '17/11/2026');
    await klik('Aanvraag indienen');
    expect(bewaard.flat().map((r) => [r.userId, r.startDate, r.status, r.decidedAt])).toEqual([['p1', '2026-11-10', 'pending', undefined], ['c2', '2026-11-16', 'approved', NU]]);
    expect(meldingen).toEqual(['Verlof voor Bert Voorbeeld vastgelegd en meteen goedgekeurd.']);
    await alsStaf('Verlof aanvragen');
    expect(ingevuld()).toEqual(LEEG);
  });

  it('lukt het bewaren niet, dan blijft alles staan', async () => {
    bewarenLukt = false;
    await teken(ANNA);
    await klik('Verlof aanvragen');
    await kiesPeriode('10/11/2026', '12/11/2026');
    await klik('Aanvraag indienen');
    expect(bewaard).toHaveLength(1);
    expect([titels(), ingevuld()]).toEqual([['Verlof aanvragen'], { ...LEEG, wie: undefined, van: '10/11/2026', tot: '12/11/2026' }]);
  });

  it('half ingevuld sluiten vraagt het eerst: verder bewerken laat alles staan, niet bewaren maakt alles leeg', async () => {
    await teken(PLANNER);
    await alsStaf('Verlof aanvragen');
    await vul('Voor wie', 'c1');
    await vul('Type verlof', 'klein_verlet');
    await vul('Opmerking', 'Nog na te vragen');
    await kiesPeriode('16/11/2026', '17/11/2026');
    const half = { wie: 'c1', van: '16/11/2026', tot: '17/11/2026', soort: 'klein_verlet', opmerking: 'Nog na te vragen' };
    await klik('Sluiten');
    expect(titels()).toEqual(['Verlof aanvragen', 'Wijzigingen niet bewaren?']);
    await klik('Verder bewerken');
    expect([titels(), ingevuld()]).toEqual([['Verlof aanvragen'], half]);
    await klik('Periode wissen');
    expect(ingevuld()).toEqual({ ...half, van: '', tot: '' });
    await klik('Sluiten');
    await klik('Niet bewaren');
    // De vraag blijft staan tot het venster eronder weg is.
    await wacht(500);
    expect(titels()).toEqual([]);
    await alsStaf('Verlof aanvragen');
    expect(ingevuld()).toEqual(LEEG);
  });
});

describe('Verlof: de kalender en het venster delen de maand en de periode', () => {
  it('bladeren en typen in het venster nemen de kalender mee, en een dag in de kalender vult het venster in', async () => {
    server.bezetting = { '2027-01-13': 2 };
    await teken(ANNA);
    await klik('Verlof aanvragen');
    await klik('Volgende maand');
    expect(await maanden()).toEqual(['2026-12', '2026-12-15']);
    await klik('Vorige maand');
    expect(await maanden()).toEqual(['2026-11', '2026-11-15']);
    await vul('Van', '20/01/2027');
    expect(await maanden()).toEqual(['2027-01', '2027-01-15']);
    await klik('Periode wissen');
    await klikDag(12);
    await klikDag(14);
    expect(ingevuld()).toMatchObject({ van: '12/01/2027', tot: '14/01/2027' });
    // De periode staat getekend: de randen met een lijn, de dag ertussen met hetzelfde vlak, de dag erna niet.
    expect([12, 13, 14, 15].map((d) => [dag(d).classList.contains('bg-surface-muted'), dag(d).classList.contains('ring-1')])).toEqual([[true, true], [true, false], [true, true], [false, false]]);
    // Met een venster open gaat er geen dagkaart open.
    expect(dagkaart()).toBeNull();
    // De bezetting van de server staat in allebei.
    expect(dag(13).getAttribute('aria-label')).toBe('13: volzet, 2 van 2 afwezig');
    expect(inRaster('2027-01-13').getAttribute('aria-label')).toContain('volzet, 2 van 2 afwezig');
  });

  it('een chauffeur vraagt aan vanaf een dag in de kalender, en die start blijft niet hangen', async () => {
    await teken(ANNA);
    await klikDag(12);
    expect(dagkaart()!.querySelector('[data-dagstand]')!.textContent).toBe('Nog 1 plaats, 1 van 2 afwezig');
    // Intussen verder gebladerd: het venster toont de maand van de gekozen dag.
    await klik('Volgende maand');
    await klik('Verlof aanvragen vanaf deze dag');
    expect([titels(), ingevuld()]).toEqual([['Verlof aanvragen'], { ...LEEG, wie: undefined, van: '12/11/2026' }]);
    expect(await maanden()).toEqual(['2026-11', '2026-11-15']);
    await klik('Sluiten');
    expect(titels()).toEqual([]);
    await klik('Verlof aanvragen');
    expect(ingevuld()).toEqual({ ...LEEG, wie: undefined });
    await klik('Sluiten');
    // Nog eens op dezelfde dag, of het kruisje, sluit de dagkaart.
    await klikDag(12);
    expect(dagkaart()).toBeNull();
    await klikDag(13);
    await klik('Sluiten');
    expect(dagkaart()).toBeNull();
  });

  it('de planning ziet op de dagkaart wie er vrij is, en opent of annuleert daar', async () => {
    await teken(PLANNER, [verlof('v1', ANNA, '2026-11-10', '2026-11-12'), verlof('v2', TIM, '2026-11-11'), verlof('v3', BERT, '2026-11-11', '2026-11-11', { status: 'pending' }), verlof('ziek', BERT, '2026-11-11', '2026-11-11', { type: 'ziekte' })]);
    // Alleen Anna telt: Tim is technieker, de aanvraag van Bert wacht nog en ziekte is geen verlof.
    expect(dag(11).getAttribute('aria-label')).toBe('11: deels vrij, 1 van 2 afwezig');
    await klikDag(11);
    expect([...dagkaart()!.querySelectorAll('p.truncate')].map((p) => p.textContent)).toEqual(['Anna Voorbeeld']);
    await klik('Annuleren');
    expect(titels()).toEqual(['Verlof annuleren']);
    await klik('Annuleren', 2);
    expect(beslist).toEqual([['v1', 'cancelled', 'approved', undefined]]);
    expect(titels()).toEqual([]);
    await wacht(500); // De vraag klapt eerst dicht, anders staat ze straks nog onder het paneel in de pagina.
    await act(async () => { fireEvent.click(dagkaart()!.querySelector('button.group')!); });
    await wacht();
    expect([window.location.pathname, titels()]).toEqual(['/verlof/v1', ['Anna Voorbeeld']]);
    await klik('Wijzigingsgeschiedenis');
    expect([window.location.pathname, titels()]).toEqual(['/verlof/v1', ['Anna Voorbeeld', 'Wijzigingsgeschiedenis']]);
    expect(server.gevraagd).toEqual(['GET /api/activity/leave/v1']);
    // In het paneel zelf: annuleren vraagt dezelfde bevestiging, sluiten gaat terug naar de lijst.
    await klik('Sluiten');
    await klik('Verlof annuleren');
    expect(titels()).toEqual(['Anna Voorbeeld', 'Verlof annuleren']);
    await klik('Annuleren', 2);
    expect(beslist).toEqual([['v1', 'cancelled', 'approved', undefined], ['v1', 'cancelled', 'approved', undefined]]);
    await klik('Sluiten');
    expect([window.location.pathname, titels()]).toEqual(['/verlof', []]);
  });
});

describe('Verlof: beslissen en instellen', () => {
  // Een ziekmelding staat er nooit bij, ook niet als ze nog zou wachten.
  const wachtend = [verlof('v1', ANNA, '2026-11-16', '2026-11-17', { status: 'pending' }), verlof('v2', BERT, '2026-11-18', '2026-11-18', { status: 'pending' }), verlof('ziek', TIM, '2026-11-19', '2026-11-19', { type: 'ziekte', status: 'pending' })];
  it.each([
    { knop: 'Goedkeuren', titel: 'Aanvragen goedkeuren', status: 'approved', reden: undefined },
    { knop: 'Afwijzen', titel: 'Aanvragen afwijzen', status: 'rejected', reden: 'Er zijn er al te veel vrij' },
  ])('$knop voor de hele keuze vraagt een bevestiging en beslist over elke aanvraag', async ({ knop, titel, status, reden }) => {
    await teken(PLANNER, wachtend);
    await klik('Selecteer alles');
    await klik(`${knop} (2)`);
    expect([titels(), beslist]).toEqual([[titel], []]);
    if (reden) await vul('Reden van afwijzing', reden);
    else expect(veld('Reden van afwijzing')).toBeNull();
    await klik(knop);
    expect(beslist).toEqual([['v1', status, 'pending', reden], ['v2', status, 'pending', reden]]);
    expect(titels()).toEqual([]);
  });

  it('nieuwe limieten kleuren de kalender meteen', async () => {
    await teken(BEHEER, [verlof('v1', ANNA, '2026-11-11')]);
    expect(dag(11).getAttribute('aria-label')).toBe('11: deels vrij, 1 van 2 afwezig');
    await alsStaf('Limieten');
    expect(titels()).toEqual(['Verloflimieten']);
    await vul('Standaard', '1');
    await klik('Opslaan');
    expect(server.gevraagd).toEqual(['PUT /api/verlof/limieten']);
    expect(titels()).toEqual([]);
    expect(dag(11).getAttribute('aria-label')).toBe('11: volzet, 1 van 1 afwezig');
  });
});
