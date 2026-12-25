import { useState, type Dispatch, type SetStateAction } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { LeaveRequest, Shift, User } from '../types';
import { BESLIST_MS } from '../lib/beslisteRijen';
import { StatusBadge } from '../components/primitives';

/**
 * De rij van een aanvraag in "Wachtend op goedkeuring", voor planner en beheerder. Ze heeft twee vormen.
 * Gewoon: een keuzevakje, met daarnaast een knop met de initialen, de naam, de periode en een pijltje.
 * Net beslist: een halve tel op haar plaats, met haar nieuwe status en zonder iets om op te tikken.
 * Alles loopt via het echte scherm, met een vaste klok en verzonnen gegevens. Hoelang de stand duurt en
 * wat het paneel na een beslissing doet, staat in LeaveManagementViewBeslissen.test.tsx.
 */
vi.mock('../lib/api', () => ({
  apiJson: vi.fn(async () => ({})),
  apiFetch: vi.fn(async () => new Response('{}', { status: 200 })),
}));

import { LeaveManagementView } from './LeaveManagementView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

const mens = (id: string, name: string, role: User['role'] = 'chauffeur') => ({ id, name, employeeId: id, role, isActive: true }) as User;
const ANNA = mens('c1', 'Anna Voorbeeld');
/** Een technieker, en dit account staat op pauze. De naam blijft gewoon staan. */
const BERT = { ...mens('c2', 'Bert Voorbeeld', 'technieker'), isActive: false };
const CELIA = mens('c3', 'Celia Voorbeeld');
/** Staat niet in de lijst met gebruikers. */
const WEG = mens('c9', 'Niet In De Lijst');

const aanvraag = (id: string, wie: User, startDate: string, endDate = startDate, extra: Partial<LeaveRequest> = {}): LeaveRequest =>
  ({ id, userId: wie.id, startDate, endDate, type: 'betaald_verlof', status: 'pending', createdAt: '2026-11-01T08:00:00.000Z', ...extra });
let teller = 0;
const dienst = (wie: User, date: string, startTime = '08:00', endTime = '12:30'): Shift =>
  ({ id: `dienst-${++teller}`, driverId: wie.id, date, line: '2101', startTime, endTime, busNumber: '', loopnr: '' });
/** Drie wachtende aanvragen: een werkweek met een opmerking erbij, één dag klein verlet, en iemand die niet in de lijst staat. */
const DRIE = () => [
  aanvraag('w1', ANNA, '2026-12-07', '2026-12-11', { comment: 'Alleen voor de planning' }),
  aanvraag('w2', BERT, '2026-12-08', '2026-12-08', { type: 'klein_verlet' }),
  aanvraag('w3', WEG, '2026-12-21', '2026-12-22'),
];

beforeEach(() => {
  // De klok staat stil tot een test ze laat lopen: een net besliste rij blijft dus staan zolang de test kijkt.
  vi.useFakeTimers({ now: new Date('2026-11-05T10:00:00+01:00'), toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
  window.history.replaceState(null, '', '/verlof');
});
afterEach(async () => {
  cleanup();
  // Een venster ruimt na het sluiten nog zijn stap in de historiek op. Laat dat uitlopen, anders wacht de volgende test erop.
  await vi.advanceTimersByTimeAsync(1000);
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
});

const wacht = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const tik = (doel: Element) => act(async () => { fireEvent.click(doel); });
/** Zolang doet de server over een beslissing. Het antwoord komt in een eigen taak, zoals in de browser. */
const SERVER_MS = 100;

/** Het echte scherm, met een lijst die elke beslissing overneemt zodra de server antwoordt. Met `ververs` komt er
 *  iets nieuws binnen terwijl het scherm openstaat. */
const teken = async (start: LeaveRequest[], { rol = 'planner', shifts = [] }: { rol?: User['role']; shifts?: Shift[] } = {}) => {
  const beslissingen: string[][] = [];
  const kijker = mens('kijker', 'Test Kijker', rol);
  const begin = { lijst: start, mensen: [ANNA, BERT, CELIA], diensten: shifts };
  let zet!: Dispatch<SetStateAction<typeof begin>>;
  function Scherm() {
    const [nu, setNu] = useState(begin);
    zet = setNu;
    return (
      <LeaveManagementView
        user={kijker} users={[kijker, ...nu.mensen]} leaveRequests={nu.lijst} shifts={nu.diensten} onSave={vi.fn()}
        onDecide={async (id, status, _gezien, beslisReden) => {
          beslissingen.push([id, status]);
          await new Promise((klaar) => setTimeout(klaar, SERVER_MS));
          setNu((vorig) => ({ ...vorig, lijst: vorig.lijst.map((r) => (r.id === id ? { ...r, status, beslisReden, decidedAt: '2026-11-05T09:00:00.000Z' } : r)) }));
          return true;
        }}
      />
    );
  }
  render(<Scherm />);
  await wacht();
  return { beslissingen, ververs: (nieuw: Partial<typeof begin>) => act(async () => { zet((vorig) => ({ ...vorig, ...nieuw })); }) };
};

/** De vakken die de lijst om haar rijen zet, op volgorde. Een vak met een net besliste rij is inert. */
const ids = () => [...document.querySelectorAll('[data-vasthoud-vak]')].map((vak) => vak.getAttribute('data-vasthoud-vak')!);
const vakVan = (id: string) => document.querySelector(`[data-vasthoud-vak="${id}"]`)!;
const delen = (vak: Element, aantal: number) => { expect(vak.children).toHaveLength(aantal); return [...vak.children]; };
const klassen = (vak: Element, patroon: RegExp) => [...vak.classList].filter((klasse) => patroon.test(klasse)).sort();
/** De rij zelf en haar delen, van links naar rechts. In de gewone vorm zit alles na het keuzevakje in de knop. */
const rijVan = (id: string) => {
  const beslist = vakVan(id).hasAttribute('inert');
  const [rij] = delen(vakVan(id), 1);
  const [voorop, ...rest] = delen(rij, beslist ? 4 : 2);
  const [initialen, midden, achteraan] = beslist ? rest : delen(rest[0], 3);
  const [boven, onder] = delen(midden, 2);
  const [naam, driehoek, ...over] = boven.children;
  expect(over).toEqual([]);
  return { beslist, rij, voorop, knop: beslist ? null : (rest[0] as HTMLButtonElement), initialen, midden, naam, driehoek, onder, achteraan };
};
/** De gewone soorten onderdelen waar iemand op kan tikken of met Tab op uitkomt. */
const TE_BEDIENEN = 'a, button, input, label, [role=button], [tabindex]';
/** Wat een vinger, een pen, een muis of de spatiebalk nog doorgeeft naast een gewone tik. De tik zelf maakt de browser, ook bij Enter en bij de spatiebalk. */
const ANDERE_GEBAREN = ['pointerEnter', 'pointerMove', 'pointerDown', 'pointerUp', 'mouseEnter', 'mouseMove', 'mouseDown', 'mouseUp', 'touchStart', 'touchMove', 'touchEnd', 'keyDown', 'keyUp', 'doubleClick', 'contextMenu'] as const;
/** Klassen die iets verbergen of doffer maken, ook als dat alleen op een telefoon of op een computer is. */
const VERBERGT = /(^|:)(hidden|invisible|sr-only|opacity-.+)$/;
const vakjeVan = (id: string) => within(rijVan(id).voorop as HTMLElement).getByRole<HTMLInputElement>('checkbox');
const gekozen = () => ids().filter((id) => vakjeVan(id).checked);
/** Wat er in een rij te lezen is, ook voor een schermlezer. */
const lees = (id: string) => {
  const { beslist, rij, knop, initialen, naam, driehoek, onder, achteraan } = rijVan(id);
  // Alles wat er te lezen valt, staat in die delen, en op elk formaat. Als tekst staat er dus geen opmerking of reden bij.
  expect(rij.textContent).toBe([initialen, naam, onder, achteraan].map((deel) => deel.textContent).join(''));
  // Ook het keuzevakje en de knop zelf. Binnen het keuzevakje is het echte vinkveld bewust alleen voor een schermlezer.
  expect([vakVan(id), rij, ...rij.children, ...initialen.parentElement!.querySelectorAll('*')].flatMap((deel) => klassen(deel, VERBERGT))).toEqual([]);
  expect(initialen.getAttribute('aria-hidden')).toBe('true');
  // Bij het aanwijzen toont alleen het driehoekje een tekst.
  expect([...vakVan(id).querySelectorAll('[title]')]).toEqual(driehoek ? [driehoek] : []);
  if (driehoek) {
    expect([driehoek.getAttribute('aria-label'), driehoek.getAttribute('aria-hidden')]).toEqual([driehoek.getAttribute('title'), null]);
    expect(delen(driehoek, 1)[0].matches('svg.lucide-triangle-alert.text-red-500')).toBe(true);
  }
  const inhoud = { initialen: initialen.textContent, naam: naam.textContent, diensten: driehoek?.getAttribute('title') ?? null, regel: onder.textContent };
  if (beslist) return { status: achteraan.textContent, ...inhoud };
  expect(achteraan.matches('svg.lucide-chevron-right')).toBe(true);
  // Een schermlezer hoort bij de knop wat erin staat, in dezelfde volgorde: de naam, de diensten, de periode met de soort.
  // Waar de spaties vallen, hangt van de browser af.
  const zonderSpaties = (tekst: string) => tekst.replace(/\s+/g, '');
  const alles = zonderSpaties([inhoud.naam, inhoud.diensten, inhoud.regel].join(''));
  expect(within(rij as HTMLElement).getByRole('button', { name: (hoort) => zonderSpaties(hoort) === alles })).toBe(knop);
  return { keuze: vakjeVan(id).getAttribute('aria-label'), ...inhoud };
};
/** De eigen kleur en lijn van een rij, los van wat er bij het aanwijzen verandert. */
const kleur = (id: string) => klassen(rijVan(id).rij, /^(bg-|ring-(?!1$))/);
const GEWOON = ['bg-surface-row', 'ring-hairline'];

describe('Verlof, "Wachtend op goedkeuring": de gewone rij', () => {
  it.each(['planner', 'admin'] as const)('voor een %s: keuzevakje, initialen, naam, en daaronder de periode met de soort', async (rol) => {
    await teken(DRIE(), { rol });
    expect(ids()).toEqual(['w1', 'w2', 'w3']);
    expect(ids().map(lees)).toEqual([
      { keuze: 'Selecteer Anna Voorbeeld', initialen: 'AV', naam: 'Anna Voorbeeld', diensten: null, regel: '07/12/2026 t/m 11/12/2026 · Betaald verlof' },
      { keuze: 'Selecteer Bert Voorbeeld', initialen: 'BV', naam: 'Bert Voorbeeld', diensten: null, regel: '08/12/2026 · Klein verlet' },
      // Zo leest een schermlezer het vandaag voor bij iemand die niet in de lijst met gebruikers staat.
      { keuze: 'Selecteer undefined', initialen: 'ON', naam: 'Onbekend', diensten: null, regel: '21/12/2026 t/m 22/12/2026 · Betaald verlof' },
    ]);
    // De opmerking van de aanvrager staat pas in het paneel, ook niet als tekst bij het aanwijzen.
    expect(document.body.innerHTML).not.toContain('Alleen voor de planning');
  });

  it('wijzigt er iets terwijl het scherm openstaat, dan volgt de rij', async () => {
    const { ververs } = await teken([aanvraag('w1', ANNA, '2026-12-07', '2026-12-11')]);
    const { rij } = rijVan('w1');
    await ververs({ mensen: [{ ...ANNA, name: 'Bea Voorbeeld' }] });
    expect(lees('w1')).toEqual({ keuze: 'Selecteer Bea Voorbeeld', initialen: 'BV', naam: 'Bea Voorbeeld', diensten: null, regel: '07/12/2026 t/m 11/12/2026 · Betaald verlof' });
    await ververs({ diensten: [dienst(ANNA, '2026-12-08'), dienst(ANNA, '2026-12-10')] });
    expect(lees('w1').diensten).toBe('2 ingeplande dienst(en) in deze periode');
    // De periode en de soort van de aanvraag, eerst samen en dan telkens één ding. Daarbij blijft het bij één dienst.
    for (const [van, tot, type, regel] of [
      ['2026-12-10', '2026-12-10', 'klein_verlet', '10/12/2026 · Klein verlet'],
      ['2026-12-10', '2026-12-10', 'betaald_verlof', '10/12/2026 · Betaald verlof'],
      ['2026-12-10', '2026-12-11', 'betaald_verlof', '10/12/2026 t/m 11/12/2026 · Betaald verlof'],
      ['2026-12-09', '2026-12-11', 'betaald_verlof', '09/12/2026 t/m 11/12/2026 · Betaald verlof'],
    ] as const) {
      await ververs({ lijst: [aanvraag('w1', ANNA, van, tot, { type })] });
      expect(lees('w1')).toMatchObject({ diensten: '1 ingeplande dienst(en) in deze periode', regel });
    }
    expect(rijVan('w1').rij).toBe(rij);
  });

  it.each(['chauffeur', 'technieker'] as const)('een %s ziet deze lijst niet, ook niet met een eigen aanvraag erin', async (rol) => {
    await teken([...DRIE(), aanvraag('eigen', mens('kijker', ''), '2026-12-14')], { rol });
    // De eigen aanvraag staat er wel, op haar eigen plaats.
    expect(document.querySelector('[data-record="eigen"]')).toBeTruthy();
    expect(ids()).toEqual([]);
    expect(screen.queryByText('Wachtend op goedkeuring')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Anna|Bert|Onbekend/);
  });

  it('het driehoekje telt elke rij in de planning van die chauffeur in die periode, met de eerste en de laatste dag erbij', async () => {
    await teken([
      aanvraag('w1', ANNA, '2026-12-07', '2026-12-11'), aanvraag('w2', BERT, '2026-12-08', '2026-12-08', { type: 'klein_verlet' }), aanvraag('w3', CELIA, '2026-12-08', '2026-12-09'),
      // Ook bij iemand die niet in de lijst staat, en ook een dag die al voorbij is.
      aanvraag('w4', WEG, '2026-12-21', '2026-12-22'), aanvraag('w5', ANNA, '2026-11-03', '2026-11-06'),
    ], {
      shifts: [
        ...['2026-12-06', '2026-12-07', '2026-12-09', '2026-12-11', '2026-12-12', '2026-11-03'].map((dag) => dienst(ANNA, dag)),
        // Een dienst in twee delen staat in twee rijen en telt hier dus als twee. Het paneel telt zo'n dienst als één.
        dienst(BERT, '2026-12-08'), dienst(BERT, '2026-12-08', '15:00', '18:45'), dienst(WEG, '2026-12-22'),
        // De dag ervoor en de dag erna tellen niet, en de diensten van een ander ook niet.
        dienst(CELIA, '2026-12-07'), dienst(CELIA, '2026-12-10'),
      ],
    });
    const aantallen = () => ids().map((id) => lees(id).diensten?.replace(' ingeplande dienst(en) in deze periode', ''));
    expect(aantallen()).toEqual(['3', '2', undefined, '1', '1']);
    await tik(vakjeVan('w1'));
    expect(aantallen()).toEqual(['3', '2', undefined, '1', '1']);
  });

  it('zijn de naam of de tweede regel te lang, dan is de opmaak zo dat ze afgekapt worden en de rest haar maat houdt', async () => {
    await teken([aanvraag('w1', ANNA, '2026-12-07', '2026-12-11')], { shifts: [dienst(ANNA, '2026-12-07')] });
    const { voorop, knop, initialen, midden, naam, driehoek, onder, achteraan } = rijVan('w1');
    expect([naam, onder].map((deel) => klassen(deel, /^(truncate|block|line-clamp|whitespace|break)/))).toEqual([['truncate'], ['block', 'truncate']]);
    // Afkappen lukt alleen als ook de vakken eromheen mogen krimpen.
    expect([knop!, midden].map((deel) => klassen(deel, /^(min-w-|flex-1$)/))).toEqual([['flex-1', 'min-w-0'], ['flex-1', 'min-w-0']]);
    expect([voorop, initialen, driehoek.children[0], achteraan].map((deel) => klassen(deel, /shrink/))).toEqual(Array(4).fill(['shrink-0']));
  });

  it('het keuzevakje kiest alleen die ene rij, ook bij twee aanvragen van dezelfde persoon, en een gekozen rij krijgt haar eigen kleur', async () => {
    await teken([...DRIE(), aanvraag('w4', ANNA, '2026-12-28')]);
    const vakje = vakjeVan('w1');
    expect([gekozen(), ids().map(kleur)]).toEqual([[], [GEWOON, GEWOON, GEWOON, GEWOON]]);
    await tik(vakje);
    expect(gekozen()).toEqual(['w1']);
    expect(ids().map(kleur)).toEqual([['bg-slate-100/60', 'ring-hairline-strong'], GEWOON, GEWOON, GEWOON]);
    expect(screen.getByText('1 aanvraag geselecteerd')).toBeTruthy();
    // Het vakje zelf blijft staan: wie met het toetsenbord kiest, verliest zijn plaats niet.
    expect(vakjeVan('w1')).toBe(vakje);
    await tik(vakjeVan('w4'));
    expect(gekozen()).toEqual(['w1', 'w4']);
    await tik(vakje);
    expect(gekozen()).toEqual(['w4']);
    expect(kleur('w1')).toEqual(GEWOON);
    // Ook de knop boven de lijst zet elk vakje aan, en daarna weer uit.
    await tik(screen.getByRole('button', { name: 'Selecteer alles' }));
    expect(gekozen()).toEqual(['w1', 'w2', 'w3', 'w4']);
    await tik(screen.getByRole('button', { name: 'Deselecteer alles' }));
    expect([gekozen(), ids().map(kleur)]).toEqual([[], [GEWOON, GEWOON, GEWOON, GEWOON]]);
    // Kiezen opent niets.
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('de knop begint naast het keuzevakje en opent die ene aanvraag, de rand van de rij doet niets', async () => {
    await teken([...DRIE(), aanvraag('w4', ANNA, '2026-12-28')]);
    const { rij, voorop, knop, initialen } = rijVan('w2');
    expect(knop!.matches('button[type=button]')).toBe(true);
    // De knop vult de rij naast het keuzevakje en niet meer dan dat. Ze heeft geen eigen marge of rand, ligt niet
    // onzichtbaar over de rij, en de lijn die de focus toont staat aan.
    expect(klassen(knop!, /./)).toEqual(['flex', 'flex-1', 'gap-3', 'items-center', 'min-w-0', 'text-left']);
    // Alleen het keuzevakje en de knop zijn te bedienen, ook met Tab. Vanzelf krijgt geen van beide de focus.
    expect([...vakVan('w2').querySelectorAll(TE_BEDIENEN)]).toEqual([voorop, vakjeVan('w2'), knop]);
    expect([vakjeVan('w2').tabIndex, knop!.tabIndex]).toEqual([0, 0]);
    expect(document.activeElement).toBe(document.body);
    await tik(rij);
    expect([screen.queryByRole('dialog'), gekozen()]).toEqual([null, []]);
    await tik(voorop.querySelector('span')!);
    expect([screen.queryByRole('dialog'), gekozen()]).toEqual([null, ['w2']]);
    // Wat er bij aanraken, erover gaan, een toets, een dubbele klik of een rechtse klik nog bijkomt, doet zelf niets: alleen een tik telt.
    for (const deel of [rij, voorop, knop!, initialen]) for (const gebaar of ANDERE_GEBAREN) await act(async () => { fireEvent[gebaar](deel, { key: ' ' }); });
    expect([screen.queryByRole('dialog'), gekozen()]).toEqual([null, ['w2']]);
    await tik(initialen);
    expect(screen.getByRole('dialog', { name: 'Bert Voorbeeld' })).toBeTruthy();
    expect(window.location.pathname).toBe('/verlof/w2');
    // Elke knop opent haar eigen aanvraag, ook de tweede van dezelfde persoon en die van iemand die niet in de lijst staat.
    for (const id of ['w4', 'w3', 'w1']) {
      await tik(rijVan(id).knop!);
      expect(window.location.pathname).toBe(`/verlof/${id}`);
    }
    // Openen kiest niets en wist geen keuze.
    expect(gekozen()).toEqual(['w2']);
  });

  it('de opmaak bij het aanwijzen staat op de hele rij en niet op de knop, en het pijltje kleurt mee', async () => {
    await teken(DRIE());
    const { rij, knop, achteraan } = rijVan('w1');
    expect(klassen(rij, /^(group$|hover:)/)).toEqual(['group', 'hover:bg-surface-row-hover', 'hover:elev-1', 'hover:ring-hairline-strong']);
    expect(klassen(knop!, /hover:/)).toEqual([]);
    expect(klassen(achteraan, /hover:/)).toEqual(['group-hover:text-slate-600']);
  });
});

describe('Verlof, "Wachtend op goedkeuring": de net besliste rij', () => {
  const SHIFTS = () => [dienst(ANNA, '2026-12-07'), dienst(ANNA, '2026-12-08'), dienst(BERT, '2026-12-08')];
  const inVenster = (naam: string, knop: string) => tik(within(screen.getByRole('dialog', { name: naam })).getByRole('button', { name: knop }));
  /** Alles kiezen en in één keer goedkeuren met de balk boven de lijst. De server antwoordt aanvraag per aanvraag. */
  const keurAllesGoed = async () => {
    const aantal = ids().length;
    for (const id of ids()) await tik(vakjeVan(id));
    await tik(screen.getByRole('button', { name: `Goedkeuren (${aantal})` }));
    await inVenster('Aanvragen goedkeuren', 'Goedkeuren');
    for (let keer = 0; keer < aantal; keer++) await wacht(SERVER_MS);
  };
  /** De status zoals ze overal in het portaal staat, met haar kleur. */
  const gewoneBadge = (status: LeaveRequest['status']) => render(<StatusBadge status={status} className="shrink-0" />).container.innerHTML;
  const keurGoedInPaneel = async (id: string, naam: string) => {
    await tik(rijVan(id).knop!);
    await inVenster(naam, 'Goedkeuren');
    await wacht(SERVER_MS);
  };

  it.each(['planner', 'admin'] as const)('voor een %s: dezelfde naam, periode en diensten, met de nieuwe status erachter', async (rol) => {
    const { beslissingen } = await teken(DRIE(), { rol, shifts: SHIFTS() });
    await keurAllesGoed();
    expect(beslissingen).toEqual([['w1', 'approved'], ['w2', 'approved'], ['w3', 'approved']]);
    expect(ids().map(lees)).toEqual([
      { status: 'Goedgekeurd', initialen: 'AV', naam: 'Anna Voorbeeld', diensten: '2 ingeplande dienst(en) in deze periode', regel: '07/12/2026 t/m 11/12/2026 · Betaald verlof' },
      { status: 'Goedgekeurd', initialen: 'BV', naam: 'Bert Voorbeeld', diensten: '1 ingeplande dienst(en) in deze periode', regel: '08/12/2026 · Klein verlet' },
      { status: 'Goedgekeurd', initialen: 'ON', naam: 'Onbekend', diensten: null, regel: '21/12/2026 t/m 22/12/2026 · Betaald verlof' },
    ]);
    expect(new Set(ids().map((id) => rijVan(id).achteraan.outerHTML))).toEqual(new Set([gewoneBadge('approved')]));
  });

  it('afgewezen in het paneel, met een reden: in de rij staat Afgewezen, en de reden niet', async () => {
    const { beslissingen, ververs } = await teken(DRIE(), { shifts: SHIFTS() });
    await tik(rijVan('w1').knop!);
    await inVenster('Anna Voorbeeld', 'Afwijzen');
    await act(async () => { fireEvent.change(screen.getByLabelText('Reden van afwijzing'), { target: { value: 'Te veel collega\'s vrij' } }); });
    await inVenster('Anna Voorbeeld', 'Afwijzen');
    await wacht(SERVER_MS);
    expect(beslissingen).toEqual([['w1', 'rejected']]);
    const gelezen = { status: 'Afgewezen', initialen: 'AV', naam: 'Anna Voorbeeld', diensten: '2 ingeplande dienst(en) in deze periode', regel: '07/12/2026 t/m 11/12/2026 · Betaald verlof' };
    expect(lees('w1')).toEqual(gelezen);
    expect(rijVan('w1').achteraan.outerHTML).toBe(gewoneBadge('rejected'));
    // De reden en de opmerking staan ook nergens rond de rijen, bijvoorbeeld als tekst bij het aanwijzen.
    expect(vakVan('w1').parentElement!.innerHTML).not.toMatch(/Te veel collega|Alleen voor de planning/);
    expect(ids().map((id) => rijVan(id).beslist)).toEqual([true, false, false]);
    // Komt er binnen die halve tel nog iets nieuws van de server, dan staat dat er.
    await ververs({ lijst: DRIE().map((r) => (r.id === 'w1' ? { ...r, status: 'cancelled' } : r)) });
    expect(lees('w1')).toEqual({ ...gelezen, status: 'Geannuleerd' });
    // Zelfs als de aanvraag dan opnieuw wacht, valt er tot het einde niets op te tikken. Pas daarna is het weer een gewone rij.
    await ververs({ lijst: DRIE() });
    expect(lees('w1')).toEqual({ ...gelezen, status: 'In behandeling' });
    await wacht(BESLIST_MS);
    expect(lees('w1')).toEqual({ keuze: 'Selecteer Anna Voorbeeld', ...gelezen, status: undefined });
  });

  it.each([
    ['in het paneel', () => keurGoedInPaneel('w1', 'Anna Voorbeeld')],
    ['met de balk', keurAllesGoed],
  ] as const)('beslist %s: het binnenste vak blijft hetzelfde element, en wat de plaats van de naam bepaalt blijft gelijk', async (_waar, beslis) => {
    await teken(DRIE(), { shifts: SHIFTS() });
    const vroeger = rijVan('w1');
    // De maat van het keuzevakje, op een telefoon en met een muis, en de ruimte in en rond een deel.
    const maat = (vak: Element) => klassen(vak, /(^|:|-)[hw]-|^(inline-)?flex$|shrink|(^|:)-?[mp][trblxy]?-/);
    /** Hoe het vak van een rij eruitziet, zonder wat er bij het aanwijzen verandert. */
    const uiterlijk = (vak: Element) => klassen(vak, /^(?!group$|transition|hover:)/);
    const [maatVakje, tekst] = [maat(vroeger.voorop), vroeger.midden.outerHTML];
    const [vak, tussenruimte] = [uiterlijk(vroeger.rij), klassen(vroeger.knop!, /^gap-/)];
    expect([maatVakje.length, vak.length, tussenruimte.length]).toEqual([6, 9, 1]);
    await beslis();
    const nu = rijVan('w1');
    expect([vroeger.beslist, nu.beslist]).toEqual([false, true]);
    expect(nu.rij).toBe(vroeger.rij);
    expect(nu.midden.outerHTML).toBe(tekst);
    // Waar het keuzevakje stond, blijft een lege plaats van dezelfde maat, die een schermlezer overslaat.
    expect([maat(nu.voorop), nu.voorop.innerHTML, nu.voorop.getAttribute('aria-hidden')]).toEqual([maatVakje, '', 'true']);
    // Ook het vak eromheen en de ruimte tussen de delen blijven gelijk. In de gewone rij deelt de knop die ruimte in.
    expect([uiterlijk(nu.rij), klassen(nu.rij, /^gap-/)]).toEqual([vak, tussenruimte]);
    expect(nu.initialen.outerHTML).toBe(vroeger.initialen.outerHTML);
  });

  it('er valt niets meer op te tikken, en ook een rij die gekozen was krijgt de gewone kleur', async () => {
    await teken(DRIE());
    await tik(vakjeVan('w1'));
    expect(kleur('w1')).not.toEqual(GEWOON);
    await keurGoedInPaneel('w1', 'Anna Voorbeeld');
    const { rij, achteraan } = rijVan('w1');
    expect(rijVan('w1').beslist).toBe(true);
    expect(kleur('w1')).toEqual(GEWOON);
    expect(vakVan('w1').querySelectorAll(TE_BEDIENEN)).toHaveLength(0);
    const alles = [rij, ...rij.querySelectorAll('*')];
    expect(alles.flatMap((deel) => klassen(deel, /^(group$|hover:|cursor-)/))).toEqual([]);
    // Een tik die er toch nog op landt, opent of kiest niets: het paneel blijft bij de volgende aanvraag en de balk bij haar aantal.
    const balk = () => screen.queryByText(/geselecteerd$/)?.textContent;
    const ervoor = balk();
    for (const deel of alles) for (const gebaar of ['click', ...ANDERE_GEBAREN] as const) {
      await act(async () => { fireEvent[gebaar](deel, { key: ' ' }); });
      expect([window.location.pathname, balk()]).toEqual(['/verlof/w2', ervoor]);
    }
    // De status staat achteraan, met de opmaak waarmee ze haar maat houdt naast een lange naam.
    expect(klassen(achteraan, /shrink/)).toEqual(['shrink-0']);
  });

  it('stond de focus nog in die rij, dan gaat ze naar de lijst zelf en niet naar een andere knop', async () => {
    await teken(DRIE());
    await tik(vakjeVan('w1'));
    await tik(screen.getByRole('button', { name: 'Goedkeuren (1)' }));
    await inVenster('Aanvragen goedkeuren', 'Goedkeuren');
    const knop = rijVan('w1').knop as HTMLButtonElement;
    await act(async () => { knop.focus(); });
    expect(document.activeElement).toBe(knop);
    await wacht(SERVER_MS);
    expect(rijVan('w1').beslist).toBe(true);
    expect(document.activeElement).toBe(vakVan('w1').parentElement);
  });

  it.each([
    ['iemand anders', BERT],
    ['dezelfde persoon', ANNA],
  ] as const)('daarna klapt alleen die rij dicht: de rijen eronder, eerst een van %s, blijven dezelfde elementen', async (_wie, volgende) => {
    const [eerste, , derde] = DRIE();
    await teken([eerste, aanvraag('w2', volgende, '2026-12-14'), derde]);
    const eronder = ['w2', 'w3'].map(vakVan);
    await keurGoedInPaneel('w1', 'Anna Voorbeeld');
    expect(ids().map((id) => rijVan(id).beslist)).toEqual([true, false, false]);
    await wacht(BESLIST_MS);
    // Hing een rij aan haar plaats in de lijst of aan de persoon, dan klapte een andere dicht en sprong de focus mee.
    ['w2', 'w3'].forEach((id, plaats) => expect(vakVan(id)).toBe(eronder[plaats]));
    expect(['w2', 'w3'].map((id) => lees(id).naam)).toEqual([volgende.name, 'Onbekend']);
  });
});
