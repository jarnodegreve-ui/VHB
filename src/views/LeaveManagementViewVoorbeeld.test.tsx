import { useState, type Dispatch, type SetStateAction } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { VerlofOpdracht } from '../lib/verlofOpdracht';
import type { LeaveRequest, Shift, User } from '../types';

/**
 * Het voorbeeld in de vensters "Verlof aanvragen" en "Verlof registreren". Zodra de periode compleet is, staan er
 * hoogstens drie vakken: het saldo na deze aanvraag, de dagen waarop er te veel chauffeurs tegelijk vrij zijn, en de
 * diensten die al ingepland staan. Alles loopt via het echte scherm, met een vaste klok en verzonnen gegevens.
 *
 * Voor de verloflimiet zijn er twee wegen. Een chauffeur heeft het verlof van anderen niet, dus rekent het scherm daar
 * op de aantallen per dag van de server. Planner en beheerder rekenen op de verlofrijen zelf. Voor wie niet meetelt in
 * de bezetting, zoals een technieker of een flexi-jobber, is er geen limiet.
 */
const server = vi.hoisted(() => ({
  limieten: {} as object,
  /** Hoeveel chauffeurs er op een dag al vrij zijn. Een dag die hier niet staat, telt er nul. */
  bezetting: {} as Record<string, number>,
  bereikbaar: true,
  gevraagd: [] as string[],
  /** Antwoorden die onderweg blijven tot de test ze loslaat. */
  onderweg: {} as { limieten?: Promise<void>; bezetting?: Promise<void> },
}));
vi.mock('../lib/api', () => ({
  apiJson: vi.fn(async (adres: string) => {
    server.gevraagd.push(adres);
    if (!server.bereikbaar) throw new Error('Geen bereik');
    if (adres === '/api/verlof/limieten') { await server.onderweg.limieten; return server.limieten; }
    const [, van, tot] = /^\/api\/leave\/bezetting\?van=(.+)&tot=(.+)$/.exec(adres) ?? [];
    if (!van) return {};
    await server.onderweg.bezetting;
    const dagen = [];
    for (let ms = Date.parse(van); ms <= Date.parse(tot); ms += 86_400_000) {
      const datum = new Date(ms).toISOString().slice(0, 10);
      dagen.push({ datum, aantal: server.bezetting[datum] ?? 0 });
    }
    return { dagen };
  }),
  apiFetch: vi.fn(async () => new Response('{}', { status: 200 })),
}));

import { LeaveManagementView } from './LeaveManagementView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

const mens = (id: string, name: string, role: User['role'], extra: Partial<User> = {}): User => ({ id, name, employeeId: id, role, isActive: true, ...extra });
/** Anna, Tim, Pia en Ada hebben elk een ander budget, en Anna in 2027 nog een ander. Zo valt op van wie en van welk jaar
 *  het saldo is. Bert, Celia en Floor hebben het gewone van 24. Kijkt er een chauffeur of technieker, dan heeft iedereen
 *  dat (zie afgeschermd): daar toont het verbruik van wie het saldo is. */
const ANNA = mens('c1', 'Anna Voorbeeld', 'chauffeur', { verlofBudget: 20, verlofBudgetten: { 2027: 22 } });
const BERT = mens('c2', 'Bert Voorbeeld', 'chauffeur');
const CELIA = mens('c3', 'Celia Voorbeeld', 'chauffeur');
const FLOOR = mens('c4', 'Floor Voorbeeld', 'chauffeur', { section: 'Flexi' });
const TIM = mens('t1', 'Tim Voorbeeld', 'technieker', { verlofBudget: 30 });
const PLANNER = mens('p1', 'Pia Voorbeeld', 'planner', { verlofBudget: 26 });
const BEHEER = mens('a1', 'Ada Voorbeeld', 'admin', { verlofBudget: 28 });
const MENSEN = [ANNA, BERT, CELIA, FLOOR, TIM, PLANNER, BEHEER];
const isStaf = (wie: User) => wie.role === 'planner' || wie.role === 'admin';
/** Zo geeft de server iemand aan een chauffeur of technieker: zonder verlofbudget, ook over henzelf. */
const afgeschermd = ({ id, name, role, section }: User): User => ({ id, name, role, section, employeeId: '' });

/** Wat het scherm wil bewaren: een lijst, of bij planner en beheerder een opdracht voor de laatste lijst. */
const bewaar = vi.fn(async (_wat: LeaveRequest[] | VerlofOpdracht) => true);

let teller = 0;
const verlof = (wie: User, startDate: string, endDate = startDate, extra: Partial<LeaveRequest> = {}): LeaveRequest =>
  ({ id: `verlof-${++teller}`, userId: wie.id, startDate, endDate, type: 'betaald_verlof', status: 'approved', createdAt: '2026-01-05T08:00:00.000Z', ...extra });
const dienst = (wie: User, date: string, startTime = '08:00', endTime = '12:30'): Shift =>
  ({ id: `dienst-${++teller}`, driverId: wie.id, date, line: '2101', startTime, endTime, busNumber: '', loopnr: '' });

beforeEach(() => {
  // Donderdag 5 november 2026. Woensdag 11 november is een feestdag, 8, 15 en 22 november zijn zondagen.
  vi.useFakeTimers({ now: new Date('2026-11-05T10:00:00+01:00'), toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
  window.history.replaceState(null, '', '/verlof');
  // Hoogstens één chauffeur tegelijk vrij, rond Kerstmis twee.
  Object.assign(server, {
    limieten: { standaard: 1, periodes: [{ id: 'kerst', naam: 'Kerstvakantie', van: '2026-12-21', tot: '2027-01-03', max: 2 }] },
    bezetting: {}, bereikbaar: true, gevraagd: [], onderweg: {},
  });
  bewaar.mockClear();
});
afterEach(async () => {
  cleanup();
  // Een venster ruimt na het sluiten nog zijn stap in de historiek op. Laat dat uitlopen, anders wacht de volgende test erop.
  await vi.advanceTimersByTimeAsync(1000);
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
});

const wacht = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
/** Een antwoord dat onderweg blijft tot de test het loslaat. */
const onderweg = () => {
  let los!: () => void;
  const belofte = new Promise<void>((klaar) => { los = klaar; });
  return { belofte, los: () => act(async () => { los(); await vi.advanceTimersByTimeAsync(0); }) };
};
type Stand = { kijker: User; mensen: User[]; verlof: LeaveRequest[]; diensten: Shift[] };
/** Het echte scherm. Met de functie die het teruggeeft, komt er iets nieuws binnen terwijl het venster openstaat. */
const teken = async (kijker: User, start: Partial<Stand> = {}) => {
  const begin: Stand = { kijker, mensen: isStaf(kijker) ? MENSEN : MENSEN.map(afgeschermd), verlof: [], diensten: [], ...start };
  let zet!: Dispatch<SetStateAction<Stand>>;
  function Scherm() {
    const [nu, setNu] = useState(begin);
    zet = setNu;
    return <LeaveManagementView user={nu.kijker} users={nu.mensen} leaveRequests={nu.verlof} shifts={nu.diensten} onSave={bewaar} onDecide={vi.fn()} />;
  }
  render(<Scherm />);
  await wacht();
  return (nieuw: Partial<Stand>) => act(async () => { zet((vorig) => ({ ...vorig, ...nieuw })); });
};

const venster = () => document.querySelector('[role="dialog"]')!;
/** Een knop op haar tekst. Niet met getByRole: dat rekent op dit scherm bij elke zoekopdracht elke stijl na. */
const klik = async (naam: string) => {
  const knoppen = [...document.querySelectorAll('button')].filter((knop) => (knop.getAttribute('aria-label') ?? knop.textContent!.trim()) === naam);
  expect(knoppen, naam).toHaveLength(1);
  await act(async () => { fireEvent.click(knoppen[0]); });
  await wacht();
};
const kiesIn = async (veld: string, waarde: string) => {
  const label = [...venster().querySelectorAll('label')].find((l) => l.textContent!.startsWith(veld))!;
  await act(async () => { fireEvent.change(document.getElementById(label.htmlFor)!, { target: { value: waarde } }); });
  await wacht();
};
const kiesSoort = (soort: LeaveRequest['type']) => kiesIn('Type verlof', soort);
const typ = async (veld: 'Startdatum' | 'Einddatum', dag: string) => {
  const vak = venster().querySelector(`input[aria-label="${veld}"]`)!;
  await act(async () => { fireEvent.focus(vak); fireEvent.change(vak, { target: { value: dag } }); fireEvent.blur(vak); });
  await wacht();
};
const kiesPeriode = async (van: string, tot: string) => {
  if (venster().textContent!.includes('Periode wissen')) await klik('Periode wissen');
  await typ('Startdatum', van);
  await typ('Einddatum', tot);
};
/** Klassen die iets verbergen, ook als dat alleen op een telefoon of op een computer is. */
const VERBERGT = /(^|:)(hidden|invisible|sr-only|opacity-0|h-0|max-h-0)$/;
/** Niet te zien, of overgeslagen door een schermlezer. */
const verborgen = (deel: Element | null): boolean => !!deel
  && ([...deel.classList].some((klasse) => VERBERGT.test(klasse)) || deel.getAttribute('aria-hidden') === 'true' || verborgen(deel.parentElement));
/** Alle tekst in een vak, per onderdeel waar ze in staat. */
const teksten = (vak: Element) => {
  const per = new Map<Element, string>(), loper = document.createTreeWalker(vak, NodeFilter.SHOW_TEXT);
  while (loper.nextNode()) per.set(loper.currentNode.parentElement!, (per.get(loper.currentNode.parentElement!) ?? '') + loper.currentNode.nodeValue);
  return [...per].map(([deel, tekst]) => (verborgen(deel) ? `(verborgen) ${tekst}` : tekst));
};
/** Waar de gekleurde vakken in staan. Ergens anders in het venster staat er geen enkel. */
const houder = () => {
  const vakken = [...venster().querySelectorAll('.bg-emerald-50, .bg-red-50, .bg-amber-50')];
  expect(vakken.filter((vak) => vak.parentElement !== vakken[0].parentElement)).toEqual([]);
  return vakken[0]?.parentElement ?? null;
};
/** Alles in het voorbeeld, van boven naar onder: de kleur en de tekst. Ook een vak of een regel die er niet hoort, of niet te zien is. */
const voorbeeld = () => [...(houder()?.children ?? [])].map((vak) => {
  const kleur = vak.matches('.bg-emerald-50.text-emerald-700') ? 'groen' : vak.matches('.bg-red-50.text-red-700') ? 'rood' : vak.matches('.bg-amber-50.text-amber-800') ? 'amber' : 'andere kleur';
  return `${kleur}: ${teksten(vak).join(' | ')}`;
});
const saldo = () => voorbeeld().filter((vak) => / verlofdag/.test(vak));
const limiet = () => voorbeeld().filter((vak) => /limiet/.test(vak));
const diensten = () => voorbeeld().filter((vak) => /dienst/.test(vak)).map((vak) => vak.split(' | ')[0]);

const vraagZelf = () => klik('Verlof aanvragen');
const vraagZelfAlsStaf = async () => { await klik('Meer acties'); await klik('Verlof aanvragen'); };
const vraagVoor = (wie: User) => async () => { await vraagZelfAlsStaf(); await kiesIn('Voor wie', wie.id); };
const registreerVoor = (wie: User) => async () => { await klik('Verlof registreren'); await kiesIn('Chauffeur', wie.id); };

/** De vijf wegen naar een voorbeeld, elk met `voor` = over wie het gaat. Van maandag 2 maart tot en met `tot` nam die
 *  zoveel verlof op dat er nog precies drie dagen over zijn. */
const WEGEN = [
  {
    weg: 'een chauffeur', kijker: ANNA, voor: ANNA, tot: '2026-03-25', open: vraagZelf, zegt: 'aangevraagd',
    precies: 'groen: 3 verlofdagen aangevraagd | 24 / 24 | 0 dagen resterend na deze aanvraag.',
    erover: 'rood: 4 verlofdagen aangevraagd | 25 / 24 | ⚠ 1 dag boven je jaarbudget. Planner moet beoordelen.',
  }, {
    weg: 'een technieker', kijker: TIM, voor: TIM, tot: '2026-03-25', open: vraagZelf, zegt: 'aangevraagd',
    precies: 'groen: 3 verlofdagen aangevraagd | 24 / 24 | 0 dagen resterend na deze aanvraag.',
    erover: 'rood: 4 verlofdagen aangevraagd | 25 / 24 | ⚠ 1 dag boven je jaarbudget. Planner moet beoordelen.',
  }, {
    weg: 'een planner voor zichzelf', kijker: PLANNER, voor: PLANNER, tot: '2026-03-27', open: vraagZelfAlsStaf, zegt: 'aangevraagd',
    precies: 'groen: 3 verlofdagen aangevraagd | 26 / 26 | 0 dagen resterend na deze aanvraag.',
    erover: 'rood: 4 verlofdagen aangevraagd | 27 / 26 | ⚠ 1 dag boven je jaarbudget. Planner moet beoordelen.',
  }, {
    weg: 'een beheerder voor een chauffeur', kijker: BEHEER, voor: ANNA, tot: '2026-03-20', open: vraagVoor(ANNA), zegt: 'aangevraagd',
    precies: 'groen: 3 verlofdagen aangevraagd | 20 / 20 | 0 dagen resterend na deze aanvraag.',
    erover: 'rood: 4 verlofdagen aangevraagd | 21 / 20 | ⚠ 1 dag boven het jaarbudget.',
  }, {
    weg: 'een planner die registreert', kijker: PLANNER, voor: ANNA, tot: '2026-03-20', open: registreerVoor(ANNA), zegt: 'vast te leggen',
    precies: 'groen: 3 verlofdagen vast te leggen | 20 / 20 | 0 dagen resterend na deze periode.',
    erover: 'rood: 4 verlofdagen vast te leggen | 21 / 20 | ⚠ 1 dag boven het jaarbudget. Controleer het papier.',
  },
];

describe('Voorbeeld bij een verlofaanvraag: de dagen en het saldo', () => {
  it.each(WEGEN)('$weg: zondagen en feestdagen tellen niet, en met alleen zulke dagen is er geen voorbeeld', async ({ kijker, open, zegt }) => {
    await teken(kijker);
    await open();
    expect(voorbeeld()).toEqual([]);
    for (const [van, tot, dagen, uitleg] of [
      ['09/11/2026', '09/11/2026', '1 verlofdag', false],
      ['13/11/2026', '14/11/2026', '2 verlofdagen', false],
      // Van maandag tot maandag, met de feestdag en een zondag ertussen.
      ['09/11/2026', '16/11/2026', '6 verlofdagen', true],
      ['10/11/2026', '11/11/2026', '1 verlofdag', true],
      ['15/11/2026', '17/11/2026', '2 verlofdagen', true],
    ] as const) {
      await kiesPeriode(van, tot);
      expect(voorbeeld()).toHaveLength(1);
      expect(voorbeeld()[0].split(' | ')[0]).toBe(`groen: ${dagen} ${zegt}`);
      expect(voorbeeld()[0].endsWith(' Zondagen en feestdagen tellen niet mee.')).toBe(uitleg);
    }
    for (const dag of ['11/11/2026', '15/11/2026']) {
      await kiesPeriode(dag, dag);
      expect(voorbeeld()).toEqual([]);
      expect(venster().textContent).not.toMatch(/verlofdag|limiet|budget|resterend/i);
    }
    // Dat houdt het versturen niet tegen.
    expect(bewaar).not.toHaveBeenCalled();
    await klik(zegt === 'aangevraagd' ? 'Aanvraag indienen' : 'Vastleggen');
    expect(bewaar).toHaveBeenCalledTimes(1);
  });

  it.each(WEGEN)('$weg: precies op het jaarbudget en één dag erover', async ({ kijker, voor, tot, open, precies, erover }) => {
    await teken(kijker, { verlof: [verlof(voor, '2026-03-02', tot)] });
    await open();
    await kiesPeriode('16/11/2026', '18/11/2026');
    expect(voorbeeld()).toEqual([precies]);
    await kiesPeriode('16/11/2026', '19/11/2026');
    expect(voorbeeld()).toEqual([erover]);
  });

  it('één dag over is enkelvoud, twee dagen boven het budget is meervoud', async () => {
    await teken(PLANNER, { verlof: [verlof(ANNA, '2026-03-02', '2026-03-20')] });
    await registreerVoor(ANNA)();
    await kiesPeriode('16/11/2026', '17/11/2026');
    expect(saldo()).toEqual(['groen: 2 verlofdagen vast te leggen | 19 / 20 | 1 dag resterend na deze periode.']);
    await kiesPeriode('16/11/2026', '20/11/2026');
    expect(saldo()).toEqual(['rood: 5 verlofdagen vast te leggen | 22 / 20 | ⚠ 2 dagen boven het jaarbudget. Controleer het papier.']);
  });

  it('wie al boven het budget zat, ziet alles wat er te veel is, en een budget van nul is ook een budget', async () => {
    await teken(PLANNER, { mensen: [ANNA, { ...BERT, verlofBudget: 0 }, PLANNER], verlof: [verlof(ANNA, '2026-03-02', '2026-03-25')] });
    await registreerVoor(ANNA)();
    await kiesPeriode('16/11/2026', '16/11/2026');
    expect(saldo()).toEqual(['rood: 1 verlofdag vast te leggen | 22 / 20 | ⚠ 2 dagen boven het jaarbudget. Controleer het papier.']);
    await kiesIn('Chauffeur', BERT.id);
    expect(saldo()).toEqual(['rood: 1 verlofdag vast te leggen | 1 / 0 | ⚠ 1 dag boven het jaarbudget. Controleer het papier.']);
  });

  it('in het saldo zit alleen goedgekeurd betaald verlof van die persoon in dat jaar', async () => {
    await teken(PLANNER, {
      verlof: [
        verlof(ANNA, '2026-03-02', '2026-03-03'),
        verlof(ANNA, '2026-04-01', '2026-04-01', { status: 'pending' }), verlof(ANNA, '2026-04-02', '2026-04-02', { status: 'rejected' }), verlof(ANNA, '2026-04-03', '2026-04-03', { status: 'cancelled' }),
        verlof(ANNA, '2026-05-04', '2026-05-05', { type: 'klein_verlet' }), verlof(ANNA, '2026-06-01', '2026-06-05', { type: 'ziekte' }),
        verlof(ANNA, '2025-07-01', '2025-07-04'), verlof(ANNA, '2027-02-01', '2027-02-04'),
        verlof(BERT, '2026-03-02', '2026-03-06'), verlof(PLANNER, '2026-03-02', '2026-03-13'),
      ],
    });
    await registreerVoor(ANNA)();
    await kiesPeriode('16/11/2026', '16/11/2026');
    expect(saldo()).toEqual(['groen: 1 verlofdag vast te leggen | 3 / 20 | 17 dagen resterend na deze periode.']);
  });

  it('een periode over Nieuwjaar telt in haar geheel mee in het jaar waarin ze begint', async () => {
    await teken(PLANNER, { verlof: [verlof(ANNA, '2026-03-02', '2026-03-20'), verlof(ANNA, '2027-02-01', '2027-02-01')] });
    await registreerVoor(ANNA)();
    // 30 en 31 december, en 2, 4 en 5 januari. 1 januari is een feestdag en 3 januari een zondag.
    await kiesPeriode('30/12/2026', '05/01/2027');
    expect(saldo()).toEqual(['rood: 5 verlofdagen vast te leggen | 22 / 20 | ⚠ 2 dagen boven het jaarbudget. Controleer het papier. Zondagen en feestdagen tellen niet mee.']);
    await kiesPeriode('04/01/2027', '05/01/2027');
    expect(saldo()).toEqual(['groen: 2 verlofdagen vast te leggen | 3 / 22 | 19 dagen resterend na deze periode.']);
  });

  it('klein verlet heeft geen saldo, de andere vakken blijven staan', async () => {
    await teken(PLANNER, { verlof: [verlof(ANNA, '2026-03-02', '2026-03-20'), verlof(BERT, '2026-11-16')], diensten: [dienst(ANNA, '2026-11-17')] });
    await registreerVoor(ANNA)();
    await kiesSoort('klein_verlet');
    await kiesPeriode('16/11/2026', '19/11/2026');
    const andere = [
      'amber: Boven de verloflimiet op 1 dag | ma 16 nov: 2 van 1. Het staat al op papier, dus je kan het gewoon vastleggen.',
      'amber: 1 dienst staat al ingepland in deze periode | De planner herverdeelt deze bij goedkeuring.',
    ];
    expect(voorbeeld()).toEqual(andere);
    // Wie de soort daarna nog wijzigt, ziet het saldo meteen, en het rekent dan ook.
    await kiesSoort('betaald_verlof');
    expect(voorbeeld()).toEqual(['rood: 4 verlofdagen vast te leggen | 21 / 20 | ⚠ 1 dag boven het jaarbudget. Controleer het papier.', ...andere]);
    await kiesSoort('klein_verlet');
    expect(voorbeeld()).toEqual(andere);
  });

  it('het budget komt eerst uit de lijst met gebruikers: staat het daar niet in, dan geldt vandaag 24', async () => {
    const ververs = await teken(ANNA, { mensen: [] });
    await vraagZelf();
    await kiesPeriode('16/11/2026', '16/11/2026');
    // Zolang Anna nog niet in de lijst staat, telt het budget uit het eigen account.
    expect(saldo()).toEqual(['groen: 1 verlofdag aangevraagd | 1 / 20 | 19 dagen resterend na deze aanvraag.']);
    await ververs({ mensen: MENSEN.map(afgeschermd) });
    expect(saldo()).toEqual(['groen: 1 verlofdag aangevraagd | 1 / 24 | 23 dagen resterend na deze aanvraag.']);
  });
});

describe('Voorbeeld bij een verlofaanvraag: de verloflimiet voor wie zelf aanvraagt', () => {
  it('een chauffeur: het aantal van de server en die ene erbij, alleen op de dagen dat het er te veel zijn', async () => {
    server.bezetting = { '2026-11-16': 0, '2026-11-17': 1, '2026-11-19': 3, '2026-11-20': 1 };
    await teken(ANNA);
    await vraagZelf();
    await kiesPeriode('16/11/2026', '16/11/2026');
    expect(limiet()).toEqual([]);
    await kiesPeriode('16/11/2026', '17/11/2026');
    expect(limiet()).toEqual(['amber: Boven de verloflimiet op 1 dag | di 17 nov: 2 van 1.']);
    await kiesPeriode('16/11/2026', '19/11/2026');
    expect(limiet()).toEqual(['amber: Boven de verloflimiet op 2 dagen | di 17 nov: 2 van 1, do 19 nov: 4 van 1.']);
  });

  it('op meer dan drie dagen: de eerste drie, en het volledige aantal. Een zondag hoort daar gewoon bij', async () => {
    server.bezetting = { '2026-11-13': 1, '2026-11-14': 1, '2026-11-15': 1, '2026-11-16': 1 };
    await teken(ANNA);
    await vraagZelf();
    await kiesPeriode('13/11/2026', '15/11/2026');
    expect(limiet()).toEqual(['amber: Boven de verloflimiet op 3 dagen | vr 13 nov: 2 van 1, za 14 nov: 2 van 1, zo 15 nov: 2 van 1.']);
    await kiesPeriode('13/11/2026', '16/11/2026');
    expect(limiet()).toEqual(['amber: Boven de verloflimiet op 4 dagen | vr 13 nov: 2 van 1, za 14 nov: 2 van 1, zo 15 nov: 2 van 1, ….']);
  });

  it('eigen goedgekeurd verlof zit al in het aantal en telt niet dubbel, een eigen open aanvraag telt gewoon als nieuw', async () => {
    const dagen = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21'];
    server.bezetting = Object.fromEntries(dagen.map((dag) => [dag, 1]));
    await teken(ANNA, {
      verlof: [
        verlof(ANNA, '2026-11-17', '2026-11-19'),
        verlof(ANNA, '2026-11-20', '2026-11-20', { status: 'pending' }),
        // Ziekte zit niet in het aantal van de server, dus gaat ze er ook niet af.
        verlof(ANNA, '2026-11-16', '2026-11-16', { type: 'ziekte' }),
        // De server geeft een chauffeur nooit de rij van een ander. Stond ze er toch, dan telt ze niet als eigen verlof.
        verlof(BERT, '2026-11-21'),
      ],
    });
    await vraagZelf();
    await kiesPeriode('16/11/2026', '21/11/2026');
    expect(limiet()).toEqual(['amber: Boven de verloflimiet op 3 dagen | ma 16 nov: 2 van 1, vr 20 nov: 2 van 1, za 21 nov: 2 van 1.']);
    // Ook klein verlet staat in het aantal van de server.
    cleanup();
    await teken(ANNA, { verlof: [verlof(ANNA, '2026-11-16', '2026-11-16', { type: 'klein_verlet' })] });
    await vraagZelf();
    await kiesPeriode('16/11/2026', '16/11/2026');
    expect(limiet()).toEqual([]);
  });

  it('elke dag heeft zijn eigen limiet: in een uitzonderingsperiode mogen er meer weg, op een gesloten dag niemand', async () => {
    server.bezetting = Object.fromEntries(['18', '19', '21', '22', '23'].map((dag) => [`2026-12-${dag}`, 1]));
    server.limieten = { ...server.limieten, perDag: { '2026-12-23': 0 } };
    await teken(ANNA);
    await vraagZelf();
    await kiesPeriode('18/12/2026', '23/12/2026');
    expect(limiet()).toEqual(['amber: Boven de verloflimiet op 3 dagen | vr 18 dec: 2 van 1, za 19 dec: 2 van 1, wo 23 dec: 2 van 0.']);
  });

  it('antwoordt de server niet, dan telt elke dag als leeg en geldt de gewone limiet van twee', async () => {
    server.bereikbaar = false;
    // Ook nu nooit de rijen van anderen in de plaats, mochten die er toch staan.
    await teken(ANNA, { verlof: [verlof(BERT, '2026-11-16'), verlof(CELIA, '2026-11-16')] });
    await vraagZelf();
    await kiesPeriode('16/11/2026', '17/11/2026');
    expect(voorbeeld()).toEqual(['groen: 2 verlofdagen aangevraagd | 2 / 24 | 22 dagen resterend na deze aanvraag.']);
    // Kwamen alleen de limieten niet, dan gelden er twee.
    cleanup();
    Object.assign(server, { bereikbaar: true, bezetting: { '2026-11-16': 1, '2026-11-17': 2 }, onderweg: { limieten: new Promise(() => {}) } });
    await teken(ANNA);
    await vraagZelf();
    await kiesPeriode('16/11/2026', '17/11/2026');
    expect(limiet()).toEqual(['amber: Boven de verloflimiet op 1 dag | di 17 nov: 3 van 2.']);
  });

  it('wie er vrij is, komt nergens in het venster te staan, ook niet als er rijen van anderen zouden zijn', async () => {
    server.bezetting = { '2026-11-16': 2 };
    await teken(ANNA, { verlof: [verlof(BERT, '2026-11-16'), verlof(CELIA, '2026-11-16', '2026-11-17')] });
    await vraagZelf();
    await kiesPeriode('16/11/2026', '17/11/2026');
    expect(limiet()).toEqual(['amber: Boven de verloflimiet op 1 dag | ma 16 nov: 3 van 1.']);
    expect(venster().outerHTML).not.toMatch(/Bert|Celia/);
  });

  it('valt de server later weg, dan blijven de aantallen staan die er al waren', async () => {
    server.bezetting = { '2026-11-16': 1 };
    await teken(ANNA);
    await vraagZelf();
    // Januari komt erbij, november blijft.
    await kiesPeriode('11/01/2027', '11/01/2027');
    server.bereikbaar = false;
    await kiesPeriode('16/11/2026', '16/11/2026');
    expect(limiet()).toEqual(['amber: Boven de verloflimiet op 1 dag | ma 16 nov: 2 van 1.']);
  });

  it('kwam alleen het aantal niet, dan maakt eigen goedgekeurd verlof er nooit minder dan nul van', async () => {
    server.limieten = { standaard: 0, periodes: [] };
    server.onderweg.bezetting = new Promise(() => {});
    await teken(ANNA, { verlof: [verlof(ANNA, '2026-11-16')] });
    await vraagZelf();
    await kiesPeriode('16/11/2026', '17/11/2026');
    expect(limiet()).toEqual(['amber: Boven de verloflimiet op 2 dagen | ma 16 nov: 1 van 0, di 17 nov: 1 van 0.']);
  });

  it.each([['een technieker', TIM], ['een flexi-jobber', FLOOR]] as const)('%s bezet geen dienst, dus staat er nooit een limiet', async (_wie, kijker) => {
    server.bezetting = { '2026-11-16': 9, '2026-11-17': 9 };
    // De rijen van anderen krijgt die nooit van de server. Ook als ze er toch waren, hoort er geen naam te staan.
    await teken(kijker, { verlof: [verlof(BERT, '2026-11-16'), verlof(CELIA, '2026-11-16', '2026-11-17')] });
    await vraagZelf();
    await kiesPeriode('16/11/2026', '17/11/2026');
    expect(voorbeeld()).toEqual(['groen: 2 verlofdagen aangevraagd | 2 / 24 | 22 dagen resterend na deze aanvraag.']);
    expect(venster().outerHTML).not.toMatch(/Bert|Celia/);
  });
});

describe('Voorbeeld bij een verlofaanvraag: de verloflimiet voor planner en beheerder', () => {
  /** Op elke dag iets anders, telkens naast de gekozen chauffeur. Alleen maandag, donderdag en vrijdag telt er iemand mee. */
  const RIJEN = () => [
    verlof(BERT, '2026-11-15', '2026-11-16'), verlof(CELIA, '2026-11-16', '2026-11-16', { type: 'klein_verlet' }),
    verlof(ANNA, '2026-11-17'), verlof(BERT, '2026-11-17', '2026-11-17', { status: 'pending' }),
    verlof(BERT, '2026-11-18', '2026-11-18', { type: 'ziekte' }), verlof(TIM, '2026-11-18'), verlof(FLOOR, '2026-11-18'),
    verlof(CELIA, '2026-11-19'),
    // Iemand die niet meer in de lijst met gebruikers staat, telt mee.
    { ...verlof(BERT, '2026-11-20'), userId: 'weg' },
  ];

  it.each([['een beheerder', BEHEER, vraagVoor(ANNA), ''], ['een planner die registreert', PLANNER, registreerVoor(ANNA), ' Het staat al op papier, dus je kan het gewoon vastleggen.']] as const)(
    '%s: telt de verlofrijen van de anderen, en vraagt of gebruikt de aantallen van de server niet', async (_wie, kijker, open, papier) => {
      server.bezetting = Object.fromEntries(RIJEN().map(({ startDate }) => [startDate, 9]));
      await teken(kijker, { verlof: RIJEN() });
      await open();
      await kiesPeriode('16/11/2026', '21/11/2026');
      expect(limiet()).toEqual([`amber: Boven de verloflimiet op 3 dagen | ma 16 nov: 3 van 1, do 19 nov: 2 van 1, vr 20 nov: 2 van 1.${papier}`]);
      expect(server.gevraagd.filter((adres) => adres.includes('bezetting'))).toEqual([]);
      // Wie er vrij is, staat in de kalender en niet hier.
      expect(houder()!.outerHTML).not.toMatch(/Voorbeeld|Bert|Celia/);
    });

  it('antwoordt de server niet, dan geldt ook hier de gewone limiet van twee', async () => {
    server.bereikbaar = false;
    await teken(PLANNER, { verlof: [verlof(BERT, '2026-11-16', '2026-11-17'), verlof(CELIA, '2026-11-17')] });
    await registreerVoor(ANNA)();
    await kiesPeriode('16/11/2026', '17/11/2026');
    expect(limiet()).toEqual(['amber: Boven de verloflimiet op 1 dag | di 17 nov: 3 van 2. Het staat al op papier, dus je kan het gewoon vastleggen.']);
  });

  it('ook hier de limiet van elke dag apart', async () => {
    await teken(PLANNER, { verlof: [verlof(BERT, '2026-12-18', '2026-12-22'), verlof(CELIA, '2026-12-22')] });
    await registreerVoor(ANNA)();
    await kiesPeriode('19/12/2026', '22/12/2026');
    expect(limiet()).toEqual(['amber: Boven de verloflimiet op 3 dagen | za 19 dec: 2 van 1, zo 20 dec: 2 van 1, di 22 dec: 3 van 2. Het staat al op papier, dus je kan het gewoon vastleggen.']);
  });

  it.each([
    ['voor zichzelf', vraagZelfAlsStaf], ['voor een technieker', registreerVoor(TIM)], ['voor een flexi-jobber', registreerVoor(FLOOR)],
  ] as const)('%s: nooit een limiet, want die persoon bezet geen dienst', async (_wie, open) => {
    await teken(PLANNER, { verlof: RIJEN() });
    await open();
    await kiesPeriode('16/11/2026', '21/11/2026');
    expect(saldo()).toHaveLength(1);
    expect(limiet()).toEqual([]);
  });
});

describe('Voorbeeld bij een verlofaanvraag: de diensten die al ingepland staan', () => {
  const DIENSTEN = [
    ...['2026-11-15', '2026-11-16', '2026-11-18', '2026-11-19'].map((dag) => dienst(ANNA, dag)),
    // Een dienst in twee delen staat in twee rijen, en telt hier vandaag dus als twee.
    dienst(BERT, '2026-11-17'), dienst(BERT, '2026-11-17', '15:00', '18:45'), dienst(BERT, '2026-11-18'), dienst(PLANNER, '2026-11-17'),
  ];
  it.each([
    ['een chauffeur over zichzelf', ANNA, vraagZelf, 'amber: 2 diensten staan al ingepland in deze periode'],
    ['een beheerder over een chauffeur', BEHEER, vraagVoor(BERT), 'amber: 3 diensten staan al ingepland in deze periode'],
    ['een planner over een chauffeur', PLANNER, registreerVoor(ANNA), 'amber: 2 diensten staan al ingepland in deze periode'],
    ['een planner over zichzelf', PLANNER, vraagZelfAlsStaf, 'amber: 1 dienst staat al ingepland in deze periode'],
  ] as const)('%s: alles van die persoon van de eerste tot en met de laatste dag', async (_wie, kijker, open, verwacht) => {
    await teken(kijker, { diensten: DIENSTEN });
    await open();
    await kiesPeriode('16/11/2026', '18/11/2026');
    expect(diensten()).toEqual([verwacht]);
    expect(voorbeeld()).toHaveLength(2);
    expect(voorbeeld()[1]).toBe(`${verwacht} | De planner herverdeelt deze bij goedkeuring.`);
    await kiesPeriode('20/11/2026', '20/11/2026');
    expect(diensten()).toEqual([]);
  });
});

describe('Voorbeeld bij een verlofaanvraag: de drie vakken samen', () => {
  it('een planner die het papier van vorige maand registreert, ziet ze ook voor dagen die voorbij zijn', async () => {
    await teken(PLANNER, { verlof: [verlof(ANNA, '2026-03-02', '2026-03-20'), verlof(BERT, '2026-10-12')], diensten: [dienst(ANNA, '2026-10-13')] });
    await registreerVoor(ANNA)();
    await kiesPeriode('12/10/2026', '15/10/2026');
    expect(voorbeeld()).toEqual([
      'rood: 4 verlofdagen vast te leggen | 21 / 20 | ⚠ 1 dag boven het jaarbudget. Controleer het papier.',
      'amber: Boven de verloflimiet op 1 dag | ma 12 okt: 2 van 1. Het staat al op papier, dus je kan het gewoon vastleggen.',
      'amber: 1 dienst staat al ingepland in deze periode | De planner herverdeelt deze bij goedkeuring.',
    ]);
  });

  it.each([
    ['een chauffeur', ANNA, vraagZelf, '2026-03-28', 'boven', 'Aanvraag indienen', 'pending'],
    ['een planner die registreert', PLANNER, registreerVoor(ANNA), '2026-03-24', 'onder', 'Vastleggen', 'approved'],
  ] as const)('%s: ze houden niets tegen, en blijven staan zolang het bewaren loopt', async (_wie, kijker, open, tot, plaats, knop, status) => {
    server.bezetting = { '2026-11-16': 1 };
    const lijst = [verlof(ANNA, '2026-03-02', tot), ...(isStaf(kijker) ? [verlof(BERT, '2026-11-16')] : [])];
    await teken(kijker, { verlof: lijst, diensten: [dienst(ANNA, '2026-11-16')] });
    await open();
    await kiesPeriode('16/11/2026', '16/11/2026');
    const drie = voorbeeld();
    expect(drie.map((vak) => vak.split(':')[0])).toEqual(['rood', 'amber', 'amber']);
    // Een chauffeur ziet ze boven de soort en de opmerking, planner en beheerder eronder.
    const naast = plaats === 'boven' ? houder()!.nextElementSibling : houder()!.previousElementSibling;
    expect(naast!.querySelector('label')?.textContent).toMatch(plaats === 'boven' ? /^Type verlof/ : /^Opmerking/);

    const { belofte, los } = onderweg();
    bewaar.mockImplementationOnce(async () => { await belofte; return true; });
    await klik(knop);
    expect(bewaar).toHaveBeenCalledTimes(1);
    const wat = bewaar.mock.calls[0][0];
    expect((typeof wat === 'function' ? wat(lijst) : wat)!.slice(lijst.length)).toEqual([expect.objectContaining({ userId: ANNA.id, startDate: '2026-11-16', endDate: '2026-11-16', type: 'betaald_verlof', status })]);
    expect(voorbeeld()).toEqual(drie);
    await los();
  });
});

describe('Voorbeeld bij een verlofaanvraag: wat er wijzigt terwijl het venster openstaat', () => {
  it('het blijft staan bij een foutmelding over de periode', async () => {
    await teken(PLANNER);
    await vraagVoor(ANNA)();
    await kiesPeriode('02/11/2026', '03/11/2026');
    // Voor een ander mag een periode die voorbij is, voor jezelf niet.
    await kiesIn('Voor wie', '');
    const eerst = voorbeeld();
    expect(eerst).toEqual(['groen: 2 verlofdagen aangevraagd | 2 / 26 | 24 dagen resterend na deze aanvraag.']);
    await klik('Aanvraag indienen');
    expect(venster().textContent).toContain('Je kan geen verlof aanvragen in het verleden.');
    expect(bewaar).not.toHaveBeenCalled();
    expect(voorbeeld()).toEqual(eerst);
  });

  // Bij een chauffeur ververst ook het antwoord van de server het voorbeeld. Een planner vraagt die aantallen niet op.
  it.each([
    ['een chauffeur', ANNA, vraagZelf, (dagen: number) => `groen: ${dagen} verlofdagen aangevraagd | ${dagen} / 24 | ${24 - dagen} dagen resterend na deze aanvraag.`],
    ['een planner die registreert', PLANNER, registreerVoor(ANNA), (dagen: number) => `groen: ${dagen} verlofdagen vast te leggen | ${dagen} / 20 | ${20 - dagen} dagen resterend na deze periode.`],
  ] as const)('de periode, bij %s: elke datum apart, en met één datum of na het wissen is er niets te zien', async (_wie, kijker, open, zegt) => {
    await teken(kijker);
    await open();
    await typ('Startdatum', '16/11/2026');
    expect(voorbeeld()).toEqual([]);
    await typ('Einddatum', '17/11/2026');
    expect(voorbeeld()).toEqual([zegt(2)]);
    await typ('Einddatum', '19/11/2026');
    expect(voorbeeld()).toEqual([zegt(4)]);
    await typ('Startdatum', '18/11/2026');
    expect(voorbeeld()).toEqual([zegt(2)]);
    await klik('Periode wissen');
    expect(voorbeeld()).toEqual([]);
    await typ('Einddatum', '19/11/2026');
    expect(voorbeeld()).toEqual([]);
  });

  it.each([['betaald verlof', 'betaald_verlof'], ['klein verlet', 'klein_verlet']] as const)('de aantallen van de server die pas na de keuze binnenkomen, bij %s', async (_wat, soort) => {
    server.bezetting = { '2027-01-12': 1 };
    await teken(ANNA);
    await vraagZelf();
    await kiesSoort(soort);
    const { belofte, los } = onderweg();
    server.onderweg.bezetting = belofte;
    await kiesPeriode('11/01/2027', '12/01/2027');
    expect(limiet()).toEqual([]);
    expect(server.gevraagd).toContain('/api/leave/bezetting?van=2027-01-11&tot=2027-01-12');
    await los();
    expect(limiet()).toEqual(['amber: Boven de verloflimiet op 1 dag | di 12 jan: 2 van 1.']);
  });

  it('na een wijziging in het eigen verlof vraagt een chauffeur de aantallen opnieuw op', async () => {
    server.bezetting = { '2026-11-16': 1 };
    const ververs = await teken(ANNA);
    await vraagZelf();
    await kiesPeriode('16/11/2026', '16/11/2026');
    expect(limiet()).toHaveLength(1);
    server.bezetting = {};
    await ververs({ verlof: [verlof(ANNA, '2026-11-23')] });
    await wacht();
    expect(limiet()).toEqual([]);
  });

  it.each([
    ['een andere gewone limiet', { standaard: 1, periodes: [] }, 1],
    ['alleen een uitzonderingsperiode', { standaard: 2, periodes: [{ id: 'nov', naam: 'November', van: '2026-11-16', tot: '2026-11-16', max: 1 }] }, 2],
    ['alleen een aparte dag', { standaard: 2, periodes: [], perDag: { '2026-11-16': 1 } }, 2],
  ])('de limieten die pas na de keuze binnenkomen, %s: tot dan gelden er twee', async (_wat, limieten, opDe17e) => {
    const { belofte, los } = onderweg();
    Object.assign(server, { limieten, onderweg: { limieten: belofte } });
    await teken(PLANNER, { verlof: [verlof(BERT, '2026-11-16', '2026-11-17'), verlof(CELIA, '2026-11-17')] });
    await registreerVoor(ANNA)();
    await kiesPeriode('16/11/2026', '17/11/2026');
    expect(limiet()).toEqual(['amber: Boven de verloflimiet op 1 dag | di 17 nov: 3 van 2. Het staat al op papier, dus je kan het gewoon vastleggen.']);
    await los();
    expect(limiet()).toEqual([`amber: Boven de verloflimiet op 2 dagen | ma 16 nov: 2 van 1, di 17 nov: 3 van ${opDe17e}. Het staat al op papier, dus je kan het gewoon vastleggen.`]);
  });

  it('de diensten, het verlof en de gebruikers, elk apart', async () => {
    const ververs = await teken(PLANNER);
    await registreerVoor(ANNA)();
    await kiesPeriode('16/11/2026', '17/11/2026');
    expect(voorbeeld()).toEqual(['groen: 2 verlofdagen vast te leggen | 2 / 20 | 18 dagen resterend na deze periode.']);
    await ververs({ diensten: [dienst(ANNA, '2026-11-17')] });
    expect(diensten()).toEqual(['amber: 1 dienst staat al ingepland in deze periode']);
    await ververs({ verlof: [verlof(ANNA, '2026-03-02'), verlof(BERT, '2026-11-16')] });
    expect(saldo()).toEqual(['groen: 2 verlofdagen vast te leggen | 3 / 20 | 17 dagen resterend na deze periode.']);
    expect(limiet()).toHaveLength(1);
    await ververs({ mensen: MENSEN.map((wie) => (wie === ANNA ? { ...ANNA, verlofBudget: 25 } : wie)) });
    expect(saldo()).toEqual(['groen: 2 verlofdagen vast te leggen | 3 / 25 | 22 dagen resterend na deze periode.']);
    // Evenveel rijen, maar er staat iets anders in.
    await ververs({ diensten: [dienst(BERT, '2026-11-17')] });
    expect(diensten()).toEqual([]);
    await ververs({ verlof: [verlof(ANNA, '2026-03-02', '2026-03-03'), verlof(BERT, '2026-11-16', '2026-11-16', { status: 'pending' })] });
    expect(voorbeeld()).toEqual(['groen: 2 verlofdagen vast te leggen | 4 / 25 | 21 dagen resterend na deze periode.']);
  });

  it('het eigen account', async () => {
    server.bezetting = { '2026-11-16': 1 };
    const ververs = await teken(ANNA, { mensen: [] });
    await vraagZelf();
    await kiesPeriode('16/11/2026', '16/11/2026');
    expect(voorbeeld()).toEqual(['groen: 1 verlofdag aangevraagd | 1 / 20 | 19 dagen resterend na deze aanvraag.', 'amber: Boven de verloflimiet op 1 dag | ma 16 nov: 2 van 1.']);
    await ververs({ kijker: { ...ANNA, verlofBudget: 21, section: 'Flexi' } });
    expect(voorbeeld()).toEqual(['groen: 1 verlofdag aangevraagd | 1 / 21 | 20 dagen resterend na deze aanvraag.']);
  });

  it('een andere chauffeur: zolang er niemand gekozen is, gaat het voorbeeld over wie registreert', async () => {
    await teken(PLANNER, {
      verlof: [verlof(PLANNER, '2026-03-02', '2026-03-04'), verlof(BERT, '2026-03-02', '2026-03-05'), verlof(BERT, '2026-11-16')],
      diensten: [dienst(PLANNER, '2026-11-16'), dienst(PLANNER, '2026-11-17'), dienst(BERT, '2026-11-17')],
    });
    await klik('Verlof registreren');
    await kiesPeriode('16/11/2026', '17/11/2026');
    expect(voorbeeld()).toEqual([
      'groen: 2 verlofdagen vast te leggen | 5 / 26 | 21 dagen resterend na deze periode.',
      'amber: 2 diensten staan al ingepland in deze periode | De planner herverdeelt deze bij goedkeuring.',
    ]);
    await kiesIn('Chauffeur', ANNA.id);
    expect(voorbeeld()).toEqual([
      'groen: 2 verlofdagen vast te leggen | 2 / 20 | 18 dagen resterend na deze periode.',
      'amber: Boven de verloflimiet op 1 dag | ma 16 nov: 2 van 1. Het staat al op papier, dus je kan het gewoon vastleggen.',
    ]);
    await kiesIn('Chauffeur', BERT.id);
    expect(voorbeeld()).toEqual([
      'groen: 2 verlofdagen vast te leggen | 7 / 24 | 17 dagen resterend na deze periode.',
      'amber: 1 dienst staat al ingepland in deze periode | De planner herverdeelt deze bij goedkeuring.',
    ]);
  });
});
