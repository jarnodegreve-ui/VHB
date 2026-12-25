import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { QUAL_VLAGGEN, QUAL_VLAG_LABEL, type QualVlag } from '../../../shared/loon';
import type { DagAfsluiting, DagDetail, DagPrestatie, LoonCode } from '../../lib/loon';
import type { User } from '../../types';

/**
 * De Dagadministratie, via het echte scherm: bewaart elke cel precies haar eigen veld van haar eigen rij, op de dag in beeld,
 * en doen de vensters wat ze zeggen? De server is nagebootst, en alle namen, codes en minuten zijn verzonnen.
 */
const { server } = vi.hoisted(() => ({ server: { vraag: null as null | ((adres: string, init?: RequestInit) => Promise<Response>) } }));
vi.mock('../../lib/api', async (echt) => ({ ...(await echt<typeof import('../../lib/api')>()), apiFetch: (adres: string, init?: RequestInit) => server.vraag!(adres, init) }));

import { autosaveOnrustig, resetAutosaveVoorTest } from '../../lib/autosave';
import { DagafsluitingView } from './DagafsluitingView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Op maandag staat een afgesloten dag, op dinsdag een open dag, en vandaag (woensdag) is nog niet geopend. */
const DICHT = '2027-01-04', DAG = '2027-01-05', VANDAAG = '2027-01-06';
const pad = (datum: string, rest: string) => `/api/dagafsluiting/${datum}/${rest}`;
const vlaggen = (...aan: QualVlag[]) => Object.fromEntries(QUAL_VLAGGEN.map((k) => [k, aan.includes(k)])) as Record<QualVlag, boolean>;
const rij = (id: string, datum: string, naam: string, anders: Partial<DagPrestatie> = {}) => ({
  id, datum, userId: `van-${id}`, naam, volgnr: 1, planningCode: '2101', geredenCode: '2101', overmin: 0, overminNacht: 0, overminExtra: 0, onvPremie: false, ...vlaggen(), opmerking: null, ...anders,
}) as DagPrestatie;
const stand = (datum: string, anders: Partial<DagAfsluiting> = {}): DagAfsluiting => ({
  datum, status: 'open', geopendOp: `${datum}T18:00:00Z`, geopendDoor: null, afgeslotenOp: null, afgeslotenDoor: null, heropendOp: null, heropendDoor: null, heropendReden: null, ...anders,
});
const dagMet = (dag: DagAfsluiting, rijen: DagPrestatie[]): DagDetail => ({ dag, rijen, planningAfwijkingen: [], ontbrekendeCodes: [], inPlanning: true });
const code = (naam: string, dienstType: LoonCode['dienstType'], codeWeergave = naam, omschrijving: string | null = null) => ({ code: naam, codeWeergave, omschrijving, dienstType }) as LoonCode;
const CODES = [code('2607', 'lijn'), code('opl', 'ander', 'OPL'), code('2101', 'lijn'), code('bv', 'varia', 'BV', 'Betaald verlof')];
const MENSEN = ([['Cis Testers', 'chauffeur', true], ['Ada Voorbeeld', 'chauffeur', true], ['Dora Probeersel', 'chauffeur', false], ['Evi Planning', 'planner', true]] as const)
  .map(([name, role, isActive], i) => ({ id: `u${i + 1}`, name, role, isActive }) as unknown as User);

/** Wat de server bewaart, en elke schrijfactie die er aankwam: soort, adres en inhoud. */
let dagen: Record<string, DagDetail>;
let verstuurd: unknown[][];
/** Antwoordt op een schrijfactie in de plaats van de server; geeft dit niets terug, dan doet de server gewoon zijn werk. */
let tussenkomst: null | (() => Response | Promise<Response>);
const json = (inhoud: unknown, status = 200) => new Response(JSON.stringify(inhoud), { status });
const werk = async (adres: string, init: RequestInit = {}) => {
  const soort = init.method ?? 'GET';
  if (soort === 'GET' && adres === '/api/loon/codes') return json(CODES);
  const [, datum, wat, id] = adres.match(/^\/api\/dagafsluiting\/([\d-]+)(?:\/([a-z]+))?(?:\/([a-z\d]+))?$/) ?? [];
  if (!datum) throw new Error(`onbekend adres: ${soort} ${adres}`);
  if (soort === 'GET') {
    if (dagen[datum]) return json(dagen[datum]);
    return json({ error: 'Deze dag is nog niet geopend.', inPlanning: true, voorstel: [{ userId: 'u1', naam: 'Cis Testers', planningCode: '2607' }, { userId: 'u2', naam: 'Ada Voorbeeld', planningCode: null }] }, 404);
  }
  const inhoud = init.body === undefined ? undefined : JSON.parse(String(init.body));
  verstuurd.push([soort, adres, ...(inhoud === undefined ? [] : [inhoud])]);
  if (tussenkomst) return tussenkomst();
  const dag = dagen[datum];
  switch (`${soort} ${wat}`) {
    case 'POST openen': dagen[datum] = dagMet(stand(datum), [rij('r5', datum, 'Cis Testers', { planningCode: '2607', geredenCode: '2607' })]); return json(dagen[datum], 201);
    case 'PUT rijen': return json(Object.assign(dag.rijen.find((een) => een.id === id)!, inhoud));
    case 'POST rijen': dag.rijen.push(rij('r9', datum, MENSEN.find((een) => een.id === inhoud.userId)!.name, { planningCode: null, geredenCode: null })); return json(dag.rijen.at(-1), 201);
    case 'DELETE rijen': dag.rijen = dag.rijen.filter((een) => een.id !== id); return json({ success: true });
    case 'POST afsluiten': dag.dag = stand(datum, { status: 'afgesloten', afgeslotenOp: `${datum}T19:00:00Z` }); return json(dag.dag);
    case 'POST heropenen': dag.dag = stand(datum, { heropendReden: inhoud.reden }); return json(dag.dag);
    default: throw new Error(`onbekende schrijfactie: ${soort} ${adres}`);
  }
};

let meldingen: string[];
const vangMelding = (e: Event) => { const { message, tone, action } = (e as CustomEvent).detail; meldingen.push(`${tone}: ${message}${action ? ` [${action.label}]` : ''}`); };
const klachten = vi.fn();

beforeEach(() => {
  meldingen = []; verstuurd = []; tussenkomst = null;
  dagen = {
    [DICHT]: dagMet(stand(DICHT, { status: 'afgesloten', afgeslotenOp: `${DICHT}T19:00:00Z` }), [rij('r7', DICHT, 'Ada Voorbeeld'), rij('r8', DICHT, 'Bas Proefman', vlaggen('qualPanne'))]),
    [DAG]: dagMet(stand(DAG), [
      rij('r1', DAG, 'Ada Voorbeeld'),
      rij('r2', DAG, 'Bas Proefman', { geredenCode: '2607', overmin: 12, overminNacht: 5, overminExtra: 30, onvPremie: true, ...vlaggen('qualPanne'), opmerking: 'Band lek' }),
      rij('r3', DAG, 'Bas Proefman', { volgnr: 2, planningCode: 'bv', geredenCode: 'XQ' }),
    ]),
  };
  server.vraag = werk;
  resetAutosaveVoorTest();
  vi.useFakeTimers({ now: new Date(`${VANDAAG}T11:00:00Z`), toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('er gaat niets langs de nagebootste server om'); }));
  klachten.mockReset();
  vi.spyOn(console, 'error').mockImplementation(klachten);
  window.addEventListener('vhb-toast', vangMelding);
});
afterEach(async () => {
  cleanup();
  await vi.advanceTimersByTimeAsync(1000);
  expect(klachten.mock.calls).toEqual([]);
  window.removeEventListener('vhb-toast', vangMelding);
  window.history.replaceState(null, '', '/');
  resetAutosaveVoorTest();
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});

const wacht = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const open = async (datum = DAG) => {
  window.history.replaceState(null, '', `/beheer/dagadministratie/${datum}`);
  render(<DagafsluitingView currentUser={MENSEN[3]} users={MENSEN} />);
  await wacht(1000);
};
/** Alle tekst van boven naar onder, per onderdeel waar ze in staat. */
const teksten = (vak: Element) => {
  const per = new Map<Element, string>(), loper = document.createTreeWalker(vak, NodeFilter.SHOW_TEXT);
  while (loper.nextNode()) per.set(loper.currentNode.parentElement!, (per.get(loper.currentNode.parentElement!) ?? '') + loper.currentNode.nodeValue);
  return [...per.values()];
};
const pagina = () => document.body.textContent!;
const rijen = () => [...document.querySelectorAll<HTMLTableRowElement>('tbody tr')];
type Deel = HTMLInputElement | HTMLSelectElement | HTMLButtonElement;
const delen = (nr: number) => [...rijen()[nr].querySelectorAll<Deel>('input, select, button')];
const cel = (naam: string, nr = 0) => delen(nr).find((een) => een.getAttribute('aria-label') === naam)!;
const knop = (naam: string, waar: Element = document.body) => [...waar.querySelectorAll('button')].find((een) => (een.textContent || een.getAttribute('aria-label')) === naam) as HTMLButtonElement;
const klik = (deel: Element) => act(async () => { fireEvent.click(deel); await vi.advanceTimersByTimeAsync(0); });
const kies = (deel: Element, value: string) => act(async () => { fireEvent.change(deel, { target: { value } }); await vi.advanceTimersByTimeAsync(0); });
/** Typen en het veld verlaten: dan pas bewaart een cel. */
const typ = async (naam: string, waarde: string, nr = 0) => {
  await kies(cel(naam, nr), waarde);
  await act(async () => { fireEvent.blur(cel(naam, nr)); await vi.advanceTimersByTimeAsync(0); });
};
const venster = () => document.querySelector<HTMLElement>('[role="dialog"]');
const veld = (naam: string) => { const label = [...venster()!.querySelectorAll('label')].find((een) => een.textContent!.startsWith(naam))!; return document.getElementById(label.htmlFor) as HTMLInputElement | HTMLSelectElement; };
const verstuur = () => act(async () => { fireEvent.submit(venster()!.querySelector('form')!); await vi.advanceTimersByTimeAsync(0); });

describe('Dagadministratie, een rij', () => {
  it('toont per chauffeur wat gepland was, wat gereden is, en al de rest', async () => {
    await open();
    expect(rijen().map((een) => [...een.children].slice(0, 2).map((vak) => teksten(vak).join(' ')))).toEqual([
      ['AV Ada Voorbeeld', 'Planning 2101'], ['BP Bas Proefman', 'Planning 2101'], ['BP Bas Proefman rij 2', 'Planning BV'],
    ]);
    const inhoud = (nr: number) => delen(nr).map((een) => `${een.getAttribute('aria-label')} = ${een.getAttribute('aria-checked') ?? een.value}`);
    expect(inhoud(0)).toEqual([
      'Gereden code van Ada Voorbeeld = 2101', 'Overminuten = ', 'Overminuten nacht = ', 'Overminuten extra opdracht = ',
      'Premie voor Ada Voorbeeld = false', 'Kwaliteitsvlaggen van Ada Voorbeeld: geen = ', 'Opmerking voor Ada Voorbeeld = ',
    ]);
    expect(inhoud(1)).toEqual([
      'Gereden code van Bas Proefman = 2607', 'Overminuten = 12', 'Overminuten nacht = 5', 'Overminuten extra opdracht = 30',
      'Premie voor Bas Proefman = true', 'Kwaliteitsvlaggen van Bas Proefman: 1 vlag = ', 'Opmerking voor Bas Proefman = Band lek',
    ]);
    expect(rijen().map((een) => teksten(een).includes('afwijkt'))).toEqual([false, true, true]);
    expect(delen(0).every((een) => !een.disabled)).toBe(true);
    for (const wat of ['3 rijen', '· 2 afwijkend van de planning', '· 47 overminuten', '· 1 premie']) expect(teksten(document.body)).toContain(wat);
  });

  it('de keuzelijst houdt diensten en andere codes uit elkaar, en toont een onbekende code als fout', async () => {
    await open();
    const lijst = cel('Gereden code van Bas Proefman', 2);
    expect([...lijst.children].map((een) => (een.tagName === 'OPTGROUP' ? [een.getAttribute('label'), ...[...een.children].map((keuze) => keuze.textContent)] : een.textContent))).toEqual([
      '— geen —', 'XQ (onbekend)', ['Diensten', '2101', '2607'], ['Afwezig / ander', 'BV · Betaald verlof', 'OPL'],
    ]);
    expect([0, 1, 2].map((nr) => delen(nr)[0].getAttribute('aria-invalid') === 'true')).toEqual([false, false, true]);
  });

  it('een andere gereden code kiezen bewaart die code, en geen code kiezen maakt het veld leeg', async () => {
    await open();
    await kies(cel('Gereden code van Ada Voorbeeld'), 'bv');
    await kies(cel('Gereden code van Bas Proefman', 1), '');
    expect(verstuurd).toEqual([['PUT', pad(DAG, 'rijen/r1'), { geredenCode: 'bv' }], ['PUT', pad(DAG, 'rijen/r2'), { geredenCode: null }]]);
    expect([delen(0)[0].value, delen(1)[0].value]).toEqual(['bv', '']);
    for (const wat of ['· 3 afwijkend van de planning', '· 1 zonder code']) expect(teksten(document.body)).toContain(wat);
  });

  it.each([['Overminuten', 'overmin', 12], ['Overminuten nacht', 'overminNacht', 5], ['Overminuten extra opdracht', 'overminExtra', 30]])('%s bewaart alleen dat veld, van alleen die rij', async (naam, wat, was) => {
    await open();
    await typ(naam, ' 15 ');
    expect(verstuurd).toEqual([['PUT', pad(DAG, 'rijen/r1'), { [wat]: 15 }]]);
    expect(teksten(document.body)).toContain('· 62 overminuten');
    expect(rijen()[0].textContent).toContain('Bewaard');
    await typ(naam, '15');
    expect(verstuurd).toHaveLength(1);
    await typ(naam, '', 1);
    expect(verstuurd.slice(1)).toEqual([['PUT', pad(DAG, 'rijen/r2'), { [wat]: 0 }]]);
    expect(teksten(document.body)).toContain(`· ${62 - was} overminuten`);
  });

  it('een half getal blijft staan met de reden erbij, en vertrekt niet', async () => {
    await open();
    for (const half of ['7,5', '7.5']) {
      await typ('Overminuten nacht', half, 1);
      const nacht = cel('Overminuten nacht', 1);
      expect([nacht.value, nacht.getAttribute('aria-invalid')]).toEqual([half, 'true']);
      expect(document.getElementById(nacht.getAttribute('aria-describedby')!)!.textContent).toBe('Vul een heel aantal minuten in.');
    }
    await typ('Overminuten nacht', '5', 1);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(verstuurd).toEqual([]);
  });

  it('een cel verlaten zonder iets te wijzigen bewaart niets', async () => {
    await open();
    for (const nr of [0, 1, 2]) for (const een of delen(nr).filter((deel) => deel.tagName === 'INPUT')) await act(async () => { fireEvent.blur(een); });
    expect(verstuurd).toEqual([]);
  });

  it('premie en opmerking gaan elk apart weg, en een lege opmerking wist ze', async () => {
    await open();
    await klik(cel('Premie voor Ada Voorbeeld'));
    await klik(cel('Premie voor Bas Proefman', 1));
    await wacht(500);
    expect([cel('Premie voor Ada Voorbeeld'), cel('Premie voor Bas Proefman', 1)].map((een) => een.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    await typ('Opmerking voor Ada Voorbeeld', '  te laat vertrokken ');
    await typ('Opmerking voor Bas Proefman', '   ', 1);
    expect(verstuurd).toEqual([
      ['PUT', pad(DAG, 'rijen/r1'), { onvPremie: true }], ['PUT', pad(DAG, 'rijen/r2'), { onvPremie: false }],
      ['PUT', pad(DAG, 'rijen/r1'), { opmerking: 'te laat vertrokken' }], ['PUT', pad(DAG, 'rijen/r2'), { opmerking: null }],
    ]);
    expect([cel('Opmerking voor Ada Voorbeeld').value, cel('Opmerking voor Bas Proefman', 1).value]).toEqual(['te laat vertrokken', '']);
    expect(cel('Opmerking voor Ada Voorbeeld').getAttribute('maxlength')).toBe('200');
  });

  it('de vlaggen gaan altijd samen weg, zoals ze in beeld staan', async () => {
    await open();
    await klik(cel('Kwaliteitsvlaggen van Bas Proefman: 1 vlag', 1));
    await wacht(500);
    const vakken = () => [...venster()!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(venster()!.getAttribute('aria-label')).toBe('Kwaliteitsvlaggen van Bas Proefman');
    expect(vakken().map((een) => [een.getAttribute('aria-label'), een.checked])).toEqual(QUAL_VLAGGEN.map((k) => [QUAL_VLAG_LABEL[k], k === 'qualPanne']));
    await klik(vakken()[0]);
    await klik(vakken()[1]);
    expect(verstuurd).toEqual([['PUT', pad(DAG, 'rijen/r2'), vlaggen('qualOngeval', 'qualPanne')], ['PUT', pad(DAG, 'rijen/r2'), vlaggen('qualOngeval')]]);
    await klik(knop('Sluiten', venster()!));
    await wacht(500);
    expect(venster()).toBeNull();
    expect(teksten(rijen()[1])).toContain('1 vlag');
  });

  it('een tweede vinkje terwijl het eerste nog bewaart, neemt het eerste mee', async () => {
    await open();
    await klik(cel('Kwaliteitsvlaggen van Ada Voorbeeld: geen'));
    await wacht(500);
    tussenkomst = () => new Promise<Response>(() => {});
    for (const nr of [2, 5]) await klik(venster()!.querySelectorAll('input')[nr]);
    expect(verstuurd.map((een) => een[2])).toEqual([vlaggen(QUAL_VLAGGEN[2]), vlaggen(QUAL_VLAGGEN[2], QUAL_VLAGGEN[5])]);
    expect(teksten(rijen()[0])).toContain('2 vlaggen');
  });

  it.each([
    ['de gereden code', 2, 'code', { geredenCode: 'bv' }, () => kies(cel('Gereden code van Ada Voorbeeld'), 'bv')],
    ['de overminuten', 3, 'overmin', { overmin: 15 }, () => typ('Overminuten', '15')],
    ['de premie', 6, 'premie', { onvPremie: true }, () => klik(cel('Premie voor Ada Voorbeeld'))],
    ['de vlaggen', 7, 'vlaggen', vlaggen('qualOngeval'), async () => { await klik(cel('Kwaliteitsvlaggen van Ada Voorbeeld: geen')); await wacht(500); await klik(venster()!.querySelector('input')!); }],
    ['de opmerking', 8, 'opmerking', { opmerking: 'Proef' }, () => typ('Opmerking voor Ada Voorbeeld', 'Proef')],
  ] as const)('mislukt %s, dan staat de reden in die kolom en stuurt Opnieuw precies hetzelfde', async (_wat, kolom, naam, inhoud, doe) => {
    await open();
    tussenkomst = () => json({ error: 'De dag is net afgesloten.' }, 409);
    await doe();
    const fout = document.getElementById(`r1-${naam}-fout`)!;
    expect(fout.closest('td')).toBe(rijen()[0].children[kolom]);
    expect(teksten(fout)).toEqual(['Niet bewaard. De dag is net afgesloten.', 'Opnieuw']);
    expect(autosaveOnrustig()).toBe(true);
    tussenkomst = null;
    await klik(knop('Opnieuw', fout));
    expect(verstuurd).toEqual([['PUT', pad(DAG, 'rijen/r1'), inhoud], ['PUT', pad(DAG, 'rijen/r1'), inhoud]]);
    expect([document.getElementById(`r1-${naam}-fout`), autosaveOnrustig()]).toEqual([null, false]);
  });

  it('alleen een extra rij kan weg, en alleen die rij gaat weg', async () => {
    await open();
    expect([0, 1, 2].map((nr) => Boolean(cel('Rij verwijderen', nr)))).toEqual([false, false, true]);
    await klik(cel('Rij verwijderen', 2));
    expect(verstuurd).toEqual([['DELETE', pad(DAG, 'rijen/r3')]]);
    expect(rijen().map((een) => delen(rijen().indexOf(een))[0].getAttribute('aria-label'))).toEqual(['Gereden code van Ada Voorbeeld', 'Gereden code van Bas Proefman']);
    expect(meldingen).toEqual(['success: Rij verwijderd.']);
  });

  it('een afgesloten dag is alleen te lezen, ook de vlaggen', async () => {
    await open(DICHT);
    expect([0, 1].map((nr) => delen(nr).filter((een) => !een.disabled).map((een) => een.getAttribute('aria-label')))).toEqual([[], ['Kwaliteitsvlaggen van Bas Proefman: 1 vlag']]);
    expect([...document.querySelectorAll('thead th')].map((een) => een.textContent)).toEqual(['Chauffeur', 'Planning', 'Gereden', 'Over', 'Nacht', 'Extra', 'Premie', 'Kwaliteit', 'Opmerking']);
    expect(rijen().map((een) => een.children.length)).toEqual([9, 9]);
    expect(knop('Rij toevoegen')).toBeUndefined();
    await klik(cel('Kwaliteitsvlaggen van Bas Proefman: 1 vlag', 1));
    await wacht(500);
    expect([...venster()!.querySelectorAll('input')].every((een) => een.disabled)).toBe(true);
  });
});

describe('Dagadministratie, de dag', () => {
  it('opent een nieuwe dag met de planning, en bewaart daarna op die dag', async () => {
    await open(VANDAAG);
    for (const wat of ['Cis Testers: 2607', 'Ada Voorbeeld: geen']) expect(teksten(document.body)).toContain(wat);
    await klik(knop('Dag openen'));
    await typ('Overminuten', '10');
    expect(verstuurd).toEqual([['POST', pad(VANDAAG, 'openen')], ['PUT', pad(VANDAAG, 'rijen/r5'), { overmin: 10 }]]);
  });

  it('wat nog onderweg is bij een wissel van dag, gaat naar zijn eigen dag', async () => {
    await open();
    let geef = (_: Response) => {};
    tussenkomst = () => new Promise<Response>((klaar) => { geef = klaar; });
    await typ('Overminuten', '15');
    await klik(knop('Vorige dag'));
    await wacht(1000);
    expect(window.location.pathname).toBe(`/beheer/dagadministratie/${DICHT}`);
    await act(async () => { geef(json(rij('r1', DAG, 'Ada Voorbeeld', { overmin: 15 }))); });
    await wacht(1000);
    expect(verstuurd).toEqual([['PUT', pad(DAG, 'rijen/r1'), { overmin: 15 }]]);
    expect(teksten(document.body)).toContain('· 0 overminuten');
  });

  it('Alleen afwijkingen laat de rest weg tot een tweede tik, en wat iemand intypte blijft bij die rij', async () => {
    await open();
    const minuten = () => rijen().map((_, nr) => cel('Overminuten', nr).value);
    await typ('Overminuten', '1,5', 1);
    expect(minuten()).toEqual(['', '1,5', '']);
    await klik(knop('Alleen afwijkingen'));
    expect(minuten()).toEqual(['1,5', '']);
    await klik(knop('Alleen afwijkingen'));
    expect(minuten()).toEqual(['', '1,5', '']);
  });

  it('afsluiten noemt eerst de tellingen, en gaat op vraag door naar de volgende dag', async () => {
    await open();
    await klik(knop('Dag afsluiten'));
    await wacht(500);
    for (const wat of ['3 chauffeurs, 2 afwijkend van de planning', '47 overminuten in totaal, 1 premie', '1 met een onbekende looncode']) expect(teksten(venster()!)).toContain(wat);
    await klik(knop('Afsluiten en volgende dag', venster()!));
    await wacht(1000);
    expect(verstuurd).toEqual([['POST', pad(DAG, 'afsluiten')]]);
    expect([venster(), window.location.pathname]).toEqual([null, `/beheer/dagadministratie/${VANDAAG}`]);
  });
});

describe('Dagadministratie, een dag heropenen', () => {
  const vraagHeropenen = async () => {
    await open(DICHT);
    await klik(knop('Meer acties'));
    await wacht(500);
    await klik([...document.querySelectorAll('[role="menuitem"]')].find((een) => een.textContent === 'Dag heropenen')!);
    await wacht(500);
  };

  it('stuurt de reden mee en zet de dag weer open', async () => {
    await vraagHeropenen();
    expect(venster()!.getAttribute('aria-label')).toBe('Dag heropenen');
    expect(teksten(venster()!)[0]).toMatch(/^maandag 4 januari.* heropenen$/);
    await kies(veld('Reden'), '  Foute code ');
    let geef = (_: Response) => {};
    tussenkomst = () => new Promise<Response>((klaar) => { geef = klaar; });
    await verstuur();
    expect([knop('Heropenen', venster()!).getAttribute('aria-busy'), knop('Annuleren', venster()!).disabled]).toEqual(['true', true]);
    await verstuur();
    expect(verstuurd).toEqual([['POST', pad(DICHT, 'heropenen'), { reden: 'Foute code' }]]);
    await act(async () => { geef(json(stand(DICHT, { heropendReden: 'Foute code' }))); });
    await wacht(1000);
    expect([venster(), meldingen, cel('Overminuten').disabled]).toEqual([null, ['success: Dag heropend.'], false]);
  });

  it('weigert de server de reden, dan staat dat bij het veld tot er iets anders staat', async () => {
    await vraagHeropenen();
    tussenkomst = () => json({ error: 'Ongeldige invoer', veldfouten: { reden: 'Geef een reden (minstens 3 tekens)' } }, 400);
    await kies(veld('Reden'), 'x');
    await verstuur();
    expect(teksten(venster()!)).toContain('Geef een reden (minstens 3 tekens)');
    expect([veld('Reden').getAttribute('aria-invalid'), meldingen]).toEqual(['true', []]);
    await kies(veld('Reden'), 'xy');
    await wacht(500);
    expect(teksten(venster()!)).not.toContain('Geef een reden (minstens 3 tekens)');
  });

  it('bij een andere fout blijft het venster open met de reden, en komt er een melding', async () => {
    await vraagHeropenen();
    tussenkomst = () => json({ error: 'Deze dag is al geëxporteerd.' }, 409);
    await kies(veld('Reden'), 'Foute code');
    await verstuur();
    await wacht(500);
    expect([veld('Reden').value, knop('Heropenen', venster()!).disabled]).toEqual(['Foute code', false]);
    expect(meldingen).toHaveLength(1);
    expect(meldingen[0]).toMatch(/^error: Heropenen .*Deze dag is al geëxporteerd\.$/);
    await klik(knop('Annuleren', venster()!));
    expect(pagina()).toContain('Wijzigingen niet bewaren?');
  });
});

describe('Dagadministratie, een rij toevoegen', () => {
  const vraagRij = async () => { await open(); await klik(knop('Rij toevoegen')); await wacht(500); };

  it('kan voor elke actieve chauffeur, op naam, en zet de rij onderaan', async () => {
    await vraagRij();
    expect(venster()!.getAttribute('aria-label')).toBe('Rij toevoegen');
    expect([...(veld('Chauffeur') as HTMLSelectElement).options].map((een) => [een.value, een.textContent])).toEqual([['', 'Kies een chauffeur'], ['u2', 'Ada Voorbeeld'], ['u1', 'Cis Testers']]);
    expect(knop('Toevoegen', venster()!).disabled).toBe(true);
    await verstuur();
    expect(verstuurd).toEqual([]);
    await kies(veld('Chauffeur'), 'u1');
    await verstuur();
    expect(verstuurd).toEqual([['POST', pad(DAG, 'rijen'), { userId: 'u1', geredenCode: null }]]);
    await wacht(1000);
    expect([venster(), meldingen]).toEqual([null, ['success: Rij toegevoegd.']]);
    expect(rijen().map((een) => teksten(een)[1])).toEqual(['Ada Voorbeeld', 'Bas Proefman', 'Bas Proefman', 'Cis Testers']);
  });

  it('lukt het niet, dan blijft het venster open met de keuze, en stuurt een tweede tik niets dubbel', async () => {
    await vraagRij();
    await kies(veld('Chauffeur'), 'u2');
    let geef = (_: Response) => {};
    tussenkomst = () => new Promise<Response>((klaar) => { geef = klaar; });
    await verstuur();
    await verstuur();
    expect(verstuurd).toHaveLength(1);
    await act(async () => { geef(json({ error: 'De dag is net afgesloten.' }, 409)); });
    await wacht(500);
    expect([veld('Chauffeur').value, knop('Toevoegen', venster()!).disabled, rijen().length]).toEqual(['u2', false, 3]);
    expect(meldingen).toHaveLength(1);
    expect(meldingen[0]).toMatch(/^error: Toevoegen .*De dag is net afgesloten\.$/);
  });

  it('Annuleren sluit zonder iets te versturen, na een keuze pas na de vraag', async () => {
    await vraagRij();
    await klik(knop('Annuleren', venster()!));
    await wacht(1000);
    expect(venster()).toBeNull();
    await klik(knop('Rij toevoegen'));
    await wacht(500);
    await kies(veld('Chauffeur'), 'u2');
    await klik(knop('Annuleren', venster()!));
    expect(pagina()).toContain('Wijzigingen niet bewaren?');
    expect(verstuurd).toEqual([]);
  });
});
