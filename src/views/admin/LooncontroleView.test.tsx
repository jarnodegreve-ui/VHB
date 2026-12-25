import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { DagTelling, ExportControle, LoonCode, LoonMedewerkerRij } from '../../lib/loon';
import type { User } from '../../types';

/**
 * De Looncontrole, via het echte scherm en zijn drie tabs: haalt elke tab haar eigen gegevens op, en gaat bij elke wijziging precies het
 * juiste naar het juiste adres? De server en het bewaren van het bestand zijn nagebootst, en alle namen, codes en nummers zijn verzonnen.
 */
const { server } = vi.hoisted(() => ({
  server: { vraag: null as null | ((adres: string, init?: RequestInit) => Promise<Response>), bewaar: null as null | ((naam: string, inhoud: Blob) => Promise<void>) },
}));
vi.mock('../../lib/api', async (echt) => ({ ...(await echt<typeof import('../../lib/api')>()), apiFetch: (adres: string, init?: RequestInit) => server.vraag!(adres, init) }));
vi.mock('../../lib/ui', async (echt) => ({ ...(await echt<typeof import('../../lib/ui')>()), downloadBlob: (naam: string, inhoud: Blob) => server.bewaar!(naam, inhoud) }));

import { resetAutosaveVoorTest } from '../../lib/autosave';
import { LooncontroleView } from './LooncontroleView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const dag = (datum: string, status: DagTelling['status'], rijen: number, overmin: number) => ({ datum, status, rijen, overmin, premies: 0, zonderCode: 0 }) as DagTelling;
const DAGEN: Record<string, DagTelling[]> = {
  '2026-12': [dag('2026-12-01', 'afgesloten', 12, 45), dag('2026-12-02', 'open', 1, -5)],
  '2027-01': [dag('2027-01-04', 'open', 3, 0)],
};
const LEEG = { omschrijving: null, tik1: null, tik2: null, tik3: null, tik4: null, tik5: null, tik6: null, lbRijtijd: null, lbStat100At: null, lbStat100Nat: null, lbStat50Nat: null, lbOnd: null, lbAndWrk: null, lbNacht: null };
const code = (naam: string, dienstType: LoonCode['dienstType'], easypayTypePrest: number, anders: Partial<LoonCode> = {}) =>
  ({ ...LEEG, code: naam, codeWeergave: naam.toUpperCase(), dienstType, inExport: true, easypayActiviteit: 'LIJN', easypayTypePrest, bron: 'handmatig', ...anders }) as LoonCode;
const ADMIN = { id: 'u8', name: 'Evi Beheer', role: 'admin' } as unknown as User;
const PLANNER = { id: 'u9', name: 'Fons Planning', role: 'planner' } as unknown as User;

/** Wat de server bewaart, wat er opgevraagd werd, en elke schrijfactie die er aankwam: soort, adres en inhoud. */
let codes: LoonCode[], mensen: LoonMedewerkerRij[], lidnr: number, controle: Partial<ExportControle>;
let gevraagd: string[], verstuurd: unknown[][], bestanden: string[][];
/** Antwoordt in de plaats van de server; geeft dit niets terug, dan doet de server gewoon zijn werk. */
let tussenkomst: null | ((soort: string, adres: string) => undefined | Response | Promise<Response>);
const json = (inhoud: unknown, status = 200) => new Response(JSON.stringify(inhoud), { status });
const werk = async (adres: string, init: RequestInit = {}) => {
  const soort = init.method ?? 'GET', inhoud = init.body === undefined ? undefined : JSON.parse(String(init.body));
  if (soort === 'GET') gevraagd.push(adres);
  else verstuurd.push([soort, adres, ...(inhoud === undefined ? [] : [inhoud])]);
  const anders = tussenkomst?.(soort, adres);
  if (anders) return anders;
  const { pathname, searchParams } = new URL(adres, 'http://proef.test'), maand = searchParams.get('maand') ?? '', id = decodeURIComponent(pathname.split('/')[4] ?? '');
  switch (`${soort} ${pathname.split('/').slice(1, 4).join('/')}`) {
    case 'GET api/dagafsluiting': return json({ maand, dagen: DAGEN[maand] ?? [], planningDagen: ['2026-12-01', '2026-12-02', '2026-12-03', '2027-01-20'] });
    case 'GET api/loon/export':
      if (id !== 'controle') return new Response(`bestand van ${maand}`);
      return json({ maand, dagenGeopend: 2, dagenAfgesloten: 1, openDagen: [], nietGeopendeDagen: [], lidnr, issues: [], samenvatting: { rijen: 640, personen: 1, overminRijen: 7, premies: 0 }, blokkerend: false, ...controle });
    case 'GET api/loon/instellingen': return json({ easypayLidnr: lidnr });
    case 'PUT api/loon/instellingen': lidnr = inhoud.easypayLidnr; return json(inhoud);
    case 'GET api/loon/codes': return json(codes);
    case 'PUT api/loon/codes': return json({ ...LEEG, ...inhoud, code: id });
    case 'DELETE api/loon/codes': return json({ success: true });
    case 'GET api/loon/medewerkers': return json(mensen);
    case 'PUT api/loon/medewerkers': return json({ userId: id, ...inhoud });
    case 'POST api/loon/medewerkers': mensen = mensen.map((een) => (een.userId === 'u3' ? { ...een, easypayNr: 43 } : een)); return json({ gekoppeld: 1, onbekend: ['Niemand Bekend'] });
    default: throw new Error(`onbekend adres: ${soort} ${adres}`);
  }
};

let meldingen: string[];
const vangMelding = (e: Event) => { const { message, tone, action } = (e as CustomEvent).detail; meldingen.push(`${tone}: ${message}${action ? ` [${action.label}]` : ''}`); };
const klachten = vi.fn();
const naarDag = vi.fn();

beforeEach(() => {
  meldingen = []; gevraagd = []; verstuurd = []; bestanden = []; tussenkomst = null; lidnr = 555; controle = {};
  codes = [
    code('2607', 'lijn', 40140, { omschrijving: 'Late dienst', tik1: '14:05', tik3: '18:00', tik6: '22:10', lbRijtijd: 310 }),
    code('bv', 'varia', 40300, { easypayActiviteit: 'VERLOF' }),
    code('2101', 'lijn', 40141, { tik3: '05:15' }),
    code('opl', 'ander', 5000, { inExport: false }),
  ];
  mensen = [
    { userId: 'u1', naam: 'Ada Voorbeeld', employeeId: 'VHB-900001', easypayNr: 41, inExport: true },
    { userId: 'u2', naam: 'Bas Proefman', employeeId: null, easypayNr: null, inExport: false },
    { userId: 'u3', naam: 'Cis Testers', employeeId: null, easypayNr: null, inExport: true },
  ];
  server.vraag = werk;
  server.bewaar = async (naam, inhoud) => { bestanden.push([naam, await inhoud.text()]); };
  naarDag.mockReset();
  resetAutosaveVoorTest();
  vi.useFakeTimers({ now: new Date('2027-01-06T11:00:00Z'), toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  // Alleen de bereikcheck van het portaal gebruikt fetch rechtstreeks, en die krijgt antwoord.
  vi.stubGlobal('fetch', vi.fn((adres: string) => { if (adres === '/api/health') return Promise.resolve(new Response()); throw new Error('er gaat niets langs de nagebootste server om'); }));
  klachten.mockReset();
  vi.spyOn(console, 'error').mockImplementation(klachten);
  window.addEventListener('vhb-toast', vangMelding);
  window.history.replaceState(null, '', '/beheer/looncontrole');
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
/** Alle tekst van boven naar onder, per onderdeel waar ze in staat. */
const teksten = (vak: Element = document.body) => {
  const per = new Map<Element, string>(), loper = document.createTreeWalker(vak, NodeFilter.SHOW_TEXT);
  while (loper.nextNode()) per.set(loper.currentNode.parentElement!, (per.get(loper.currentNode.parentElement!) ?? '') + loper.currentNode.nodeValue);
  return [...per.values()];
};
const naamVan = (deel: Element) => deel.getAttribute('aria-label') ?? deel.textContent!.trim();
const knop = (naam: string, waar: Element = document.body) => [...waar.querySelectorAll('button')].find((een) => naamVan(een) === naam) as HTMLButtonElement;
const klik = (deel: Element) => act(async () => { fireEvent.click(deel); await vi.advanceTimersByTimeAsync(0); });
const kies = (deel: Element, value: string) => act(async () => { fireEvent.change(deel, { target: { value } }); await vi.advanceTimersByTimeAsync(0); });
const venster = () => document.querySelector<HTMLElement>('[role="dialog"]');
const veld = (naam: string, waar: Element = document.body) => { const label = [...waar.querySelectorAll('label')].find((een) => een.textContent!.startsWith(naam))!; return document.getElementById(label.htmlFor) as HTMLInputElement; };
const verstuur = (waar: Element = document.body) => act(async () => { fireEvent.submit(waar.querySelector('form')!); await vi.advanceTimersByTimeAsync(0); });
const open = async (tab?: string, wie = ADMIN) => {
  render(<LooncontroleView currentUser={wie} onNavigate={naarDag} />);
  await wacht(500);
  if (!tab) return;
  gevraagd = [];
  await klik([...document.querySelectorAll('button')].find((een) => een.textContent === tab)!);
  await wacht(500);
};
const rijen = () => [...document.querySelectorAll<HTMLTableRowElement>('tbody tr')];
const regels = () => [...document.querySelectorAll<HTMLLIElement>('ul li')];

describe('Looncontrole, de maand', () => {
  const tegels = () => [...document.querySelectorAll<HTMLButtonElement>('.grid-cols-7 button')];
  const cijfers = () => [...document.querySelectorAll('.kpi-raster > *')].map((een) => teksten(een).slice(0, 2).join(' '));

  it('toont de vorige maand, met per dag hoe ze staat', async () => {
    await open();
    expect(gevraagd).toEqual(['/api/dagafsluiting?maand=2026-12', '/api/loon/export/controle?maand=2026-12', '/api/loon/instellingen']);
    expect(teksten().find((een) => een.includes('2026'))!.toLowerCase()).toBe('december 2026');
    expect(tegels()).toHaveLength(31);
    expect(tegels().slice(0, 4).map((een) => [naamVan(een).replace(/^\S+ /, ''), een.className.match(/bg-(\w+)-50|bg-surface-muted/)![0], teksten(een)])).toEqual([
      ['1 dec, afgesloten, 12 rijen, 45 overminuten', 'bg-emerald-50', ['1', '+45']],
      ['2 dec, open, 1 rij, -5 overminuten', 'bg-amber-50', ['2', '-5']],
      ['3 dec, niet geopend, planning aanwezig', 'bg-red-50', ['3']],
      ['4 dec, niet geopend', 'bg-surface-muted', ['4']],
    ]);
    await wacht(1000);
    expect(cijfers()).toEqual(['Afgesloten 1', 'Open 1', 'Niet geopend 0', 'Overminuten 40']);
    // De eerste van december 2026 is een dinsdag: er staat één lege plaats voor.
    expect(tegels()[0].parentElement!.querySelectorAll('[aria-hidden]:not(svg)')).toHaveLength(1);
    for (const wat of ['van 31 dagen tot vandaag', '640 rijen voor 1 persoon, 7 overminuten-rijen, 0 premies.', 'Alle geopende dagen zijn afgesloten', 'Alle dagen met planning zijn geopend', '2 dagen geopend', 'Easypay-lidnummer 555']) expect(teksten()).toContain(wat);
    expect(teksten()).not.toContain('Nog niet geopend');
  });

  it('een tik op een dag gaat naar die dag in de Dagadministratie', async () => {
    await open();
    await klik(tegels()[2]);
    expect(naarDag.mock.calls).toEqual([['dagafsluiting', ['2026-12-03']]]);
  });

  it('bladeren verandert het adres en laadt die maand, met de dagen na vandaag apart', async () => {
    await open();
    gevraagd = [];
    await klik(knop('Volgende maand'));
    await wacht(500);
    expect(window.location.pathname).toBe('/beheer/looncontrole/2027-01');
    expect(gevraagd).toEqual(['/api/dagafsluiting?maand=2027-01', '/api/loon/export/controle?maand=2027-01', '/api/loon/instellingen']);
    expect([4, 6, 7, 20].map((nr) => naamVan(tegels()[nr - 1]).replace(/^\S+ /, ''))).toEqual(['4 jan, open, 3 rijen, 0 overminuten', '6 jan, niet geopend', '7 jan, nog niet geopend', '20 jan, nog niet geopend']);
    for (const wat of ['Nog niet geopend', 'van 6 dagen tot vandaag']) expect(teksten()).toContain(wat);
    await klik(knop('Vorige maand'));
    await wacht(500);
    expect(window.location.pathname).toBe('/beheer/looncontrole/2026-12');
  });

  it('noemt alles wat de export tegenhoudt, en een planner kan dan niet downloaden', async () => {
    lidnr = 0;
    controle = {
      blokkerend: true, openDagen: ['2026-12-02'], nietGeopendeDagen: ['2026-12-03', '2026-12-04'], dagenGeopend: 0,
      issues: [{ soort: 'geen_matricule', userId: 'u3', naam: 'Cis Testers' }, { soort: 'onbekende_code', userId: 'u1', naam: 'Ada Voorbeeld', datum: '2026-12-02', code: 'xq' }, { soort: 'geen_code', userId: 'u2', naam: 'Bas Proefman', datum: '2026-12-01' }],
    };
    await open(undefined, PLANNER);
    expect(regels().map((een) => een.textContent!.trim())).toEqual([
      '1 dag nog open: 02', '2 dagen met planning nooit geopend: 03, 04', '0 dagen geopend', 'Easypay-lidnummer ontbreekt',
      'Cis Testers: geen Easypay-matricule (tab Medewerkers)', 'Ada Voorbeeld, 02: onbekende code “xq” (tab Looncodes)', 'Bas Proefman, 01: geen code',
    ]);
    await wacht(1000);
    expect([knop('Nog niet klaar').disabled, cijfers()[2]]).toEqual([true, 'Niet geopend 2']);
    expect(document.querySelector('form')).toBeNull();
  });

  it('een volledige maand downloadt gewoon, een onvolledige alleen door een admin en uitdrukkelijk', async () => {
    await open(undefined, PLANNER);
    await klik(knop('CSV downloaden'));
    await wacht(500);
    expect([gevraagd.at(-1), bestanden]).toEqual(['/api/loon/export?maand=2026-12&format=csv', [['easypay-2026-12.csv', 'bestand van 2026-12']]]);
    cleanup();
    controle = { blokkerend: true };
    await open();
    await klik(knop('Toch downloaden'));
    await wacht(500);
    expect([gevraagd.at(-1), bestanden.length]).toEqual(['/api/loon/export?maand=2026-12&format=csv&forceer=1', 2]);
  });

  it('weigert de server de export, dan komt de reden in een melding en wordt er niets bewaard', async () => {
    await open();
    tussenkomst = () => json({ error: 'Er staan nog dagen open.' }, 409);
    await klik(knop('CSV downloaden'));
    await wacht(500);
    expect([gevraagd.at(-1), bestanden, meldingen.length, knop('CSV downloaden').disabled]).toEqual(['/api/loon/export?maand=2026-12&format=csv', [], 1, false]);
    expect(meldingen[0]).toMatch(/^error: Exporteren .*Er staan nog dagen open\. \[Opnieuw proberen\]$/);
  });

  it('het lidnummer bewaart alleen een geheel getal, en alleen als het anders is', async () => {
    await open();
    const lid = () => veld('Easypay-lidnummer');
    expect([lid().value, knop('Bewaren').disabled]).toEqual(['555', true]);
    await kies(lid(), '12a');
    await verstuur();
    expect([lid().getAttribute('aria-invalid'), teksten().includes('Vul een geheel getal in.'), verstuurd]).toEqual(['true', true, []]);
    await kies(lid(), '777');
    await wacht(500);
    expect(teksten()).not.toContain('Vul een geheel getal in.');
    gevraagd = [];
    await verstuur();
    await wacht(500);
    expect(verstuurd).toEqual([['PUT', '/api/loon/instellingen', { easypayLidnr: 777 }]]);
    expect([gevraagd.length, meldingen, teksten().includes('Easypay-lidnummer 777')]).toEqual([3, ['success: Lidnummer bewaard.'], true]);
    tussenkomst = (soort) => (soort === 'PUT' ? json({ error: 'Ongeldige invoer', veldfouten: { easypayLidnr: 'Dat lidnummer bestaat niet.' } }, 400) : undefined);
    await kies(lid(), '778');
    await verstuur();
    expect([teksten().includes('Dat lidnummer bestaat niet.'), meldingen.length]).toEqual([true, 1]);
  });
});

describe('Looncontrole, de looncodes', () => {
  const volgorde = () => rijen().map((een) => een.cells[0].querySelector('span')!.textContent);
  const kaal = (een: LoonCode) => { const { code: _code, ...rest } = een; return { ...rest, omschrijving: rest.omschrijving ?? '', ...Object.fromEntries(([1, 2, 3, 4, 5, 6] as const).map((n) => [`tik${n}`, een[`tik${n}`] ?? ''])) }; };

  it('toont elke code één keer in de tabel en één keer in de lijst voor de telefoon', async () => {
    await open('Looncodes');
    expect(gevraagd).toEqual(['/api/loon/codes']);
    expect(volgorde()).toEqual(['2101', '2607', 'BV', 'OPL']);
    expect([...rijen()[1].cells].map((een) => een.textContent)).toEqual(['2607Late dienst', 'Lijndienst', 'LIJN', '40140', '14:05 · 18:00 · 22:10', '310', 'ja', '']);
    expect([...rijen()[3].cells].map((een) => een.textContent)).toEqual(['OPL', 'Niet in de loonexport', 'LIJN', '5000', '—', '—', 'nee', '']);
    expect(regels().map((een) => een.textContent)).toEqual([
      '2101in exportLijndienst · LIJN · typeprest. 4014105:15', '2607in exportLate dienstLijndienst · LIJN · typeprest. 40140 · rijtijd 31014:05 · 18:00 · 22:10',
      'BVin exportAfwezigheid of andere code · VERLOF · typeprest. 40300—', 'OPLniet in exportNiet in de loonexport · LIJN · typeprest. 5000—',
    ]);
  });

  it('zoeken, filteren en sorteren werken op de codes die er zijn', async () => {
    await open('Looncodes');
    const zoek = document.querySelector<HTMLInputElement>('input[type="search"]')!;
    for (const [term, wat] of [['LATE', ['2607']], ['40300', ['BV']], ['', ['2101', '2607', 'BV', 'OPL']]] as const) { await kies(zoek, term); expect(volgorde()).toEqual(wat); }
    await klik(knop('Lijndienst'));
    expect([volgorde(), teksten().includes('2 van 4')]).toEqual([['2101', '2607'], true]);
    await klik(knop('Alles'));
    for (const [kolom, wat] of [['Typeprest.', ['OPL', '2607', '2101', 'BV']], ['Tiktijden', ['BV', 'OPL', '2101', '2607']], ['Type', ['OPL', '2607', '2101', 'BV']], ['Type', ['BV', '2607', '2101', 'OPL']]] as const) { await klik(knop(kolom)); expect(volgorde()).toEqual(wat); }
    await kies(zoek, 'bestaat niet');
    expect(teksten()).toContain('Geen looncodes');
  });

  it('een code toevoegen vraagt eerst een code, en zet ze daarna bij de rest', async () => {
    await open('Looncodes');
    await klik(knop('Code toevoegen'));
    await wacht(500);
    expect(venster()!.getAttribute('aria-label')).toBe('Looncode toevoegen');
    await verstuur(venster()!);
    expect([teksten(venster()!).includes('Vul een code in.'), verstuurd]).toEqual([true, []]);
    await kies(veld('Code', venster()!), ' Zz9 ');
    await kies(veld('Rijtijd', venster()!), '12');
    tussenkomst = () => json({ error: 'Even niet.' }, 409);
    await verstuur(venster()!);
    expect([veld('Code', venster()!).value, meldingen.length, meldingen[0].endsWith(']')]).toEqual([' Zz9 ', 1, false]);
    tussenkomst = null; meldingen = []; verstuurd = [];
    await verstuur(venster()!);
    await wacht(1000);
    expect(verstuurd).toEqual([['PUT', '/api/loon/codes/zz9', {
      codeWeergave: 'Zz9', omschrijving: '', dienstType: 'lijn', inExport: true, easypayActiviteit: 'LIJN', easypayTypePrest: 40140, tik1: '', tik2: '', tik3: '', tik4: '', tik5: '', tik6: '',
      lbRijtijd: 12, lbStat100At: null, lbStat100Nat: null, lbStat50Nat: null, lbOnd: null, lbAndWrk: null, lbNacht: null,
    }]]);
    expect([venster(), meldingen, volgorde()]).toEqual([null, ['success: Looncode bewaard.'], ['2101', '2607', 'BV', 'OPL', 'Zz9']]);
  });

  it('een code bewerken stuurt alles mee wat er stond, met alleen de wijziging anders', async () => {
    await open('Looncodes');
    await klik(rijen()[1].cells[1]);
    await wacht(500);
    const raam = venster()!;
    expect([raam.getAttribute('aria-label'), veld('Code', raam).disabled]).toEqual(['Looncode 2607 bewerken', true]);
    const namen = ['Weergave', 'Omschrijving', 'Easypay-activiteit', 'Easypay-typeprestatie', 'Tiktijd 1', 'Tiktijd 2', 'Tiktijd 3', 'Tiktijd 4', 'Tiktijd 5', 'Tiktijd 6', 'Rijtijd', 'Stat. 100% AT', 'Stat. 100% NAT', 'Stat. 50% NAT', 'Onderbrekingen', 'Ander werk', 'Nacht'];
    expect(namen.map((naam) => veld(naam, raam).value)).toEqual(['2607', 'Late dienst', 'LIJN', '40140', '14:05', '', '18:00', '', '', '22:10', '310', '', '', '', '', '', '']);
    const nieuw = ['Laat', 'Avond', 'BUS', '40999', '1', '2', '3', '4', '5', '6', '11', '12', '13', '14', '15', '16', '17'];
    for (const [i, naam] of namen.entries()) await kies(veld(naam, raam), nieuw[i]);
    await kies(veld('Type', raam), 'ander');
    await klik(raam.querySelector('[role="switch"]')!);
    await verstuur(raam);
    await wacht(1000);
    expect(verstuurd).toEqual([['PUT', '/api/loon/codes/2607', {
      ...kaal(codes[0]), codeWeergave: 'Laat', omschrijving: 'Avond', dienstType: 'ander', inExport: false, easypayActiviteit: 'BUS', easypayTypePrest: 40999, tik1: '1', tik2: '2', tik3: '3', tik4: '4', tik5: '5', tik6: '6',
      lbRijtijd: 11, lbStat100At: 12, lbStat100Nat: 13, lbStat50Nat: 14, lbOnd: 15, lbAndWrk: 16, lbNacht: 17,
    }]]);
    expect(volgorde()).toEqual(['2101', 'Laat', 'BV', 'OPL']);
  });

  it('een minutenveld leegmaken stuurt niets, geen nul', async () => {
    await open('Looncodes');
    await klik(knop('2607 bewerken'));
    await wacht(500);
    await kies(veld('Rijtijd', venster()!), '');
    await kies(veld('Nacht', venster()!), '0');
    await verstuur(venster()!);
    expect(verstuurd).toEqual([['PUT', '/api/loon/codes/2607', { ...kaal(codes[0]), lbRijtijd: null, lbNacht: 0 }]]);
  });

  it('weigert de server een veld, dan staat dat bij dat veld en blijft het venster open', async () => {
    await open('Looncodes');
    await klik(knop('BV bewerken'));
    await wacht(500);
    tussenkomst = () => json({ error: 'Ongeldige invoer', veldfouten: { easypayActiviteit: 'Hooguit 10 tekens' } }, 400);
    await kies(veld('Easypay-activiteit', venster()!), 'VEEL TE LANG');
    await verstuur(venster()!);
    expect([teksten(venster()!).includes('Hooguit 10 tekens'), veld('Easypay-activiteit', venster()!).getAttribute('aria-invalid'), meldingen]).toEqual([true, 'true', []]);
    await kies(veld('Easypay-activiteit', venster()!), 'KORT');
    await wacht(500);
    expect(teksten(venster()!)).not.toContain('Hooguit 10 tekens');
    tussenkomst = () => json({ error: 'Even niet.' }, 409);
    await verstuur(venster()!);
    expect([meldingen.length, meldingen[0].endsWith('[Opnieuw proberen]'), veld('Easypay-activiteit', venster()!).value]).toEqual([1, true, 'KORT']);
    await klik(knop('Annuleren', venster()!));
    expect(document.body.textContent).toContain('Wijzigingen niet bewaren?');
  });

  it('verwijderen gaat over de code van die rij, na een bevestiging', async () => {
    await open('Looncodes');
    await klik(knop('BV verwijderen'));
    await wacht(500);
    expect([venster()!.textContent!.includes('Looncode BV'), verstuurd]).toEqual([true, []]);
    await klik(knop('Verwijderen', venster()!));
    await wacht(1000);
    expect([verstuurd, volgorde()]).toEqual([[['DELETE', '/api/loon/codes/bv']], ['2101', '2607', 'OPL']]);
  });
});

describe('Looncontrole, de medewerkers', () => {
  const cel = (naam: string) => document.querySelector<HTMLInputElement>(`[aria-label="${naam}"]`)!;
  const typ = async (naam: string, waarde: string) => { await kies(cel(naam), waarde); await act(async () => { fireEvent.blur(cel(naam)); await vi.advanceTimersByTimeAsync(0); }); };

  it('een matricule gaat weg voor die persoon, samen met de stand in de export', async () => {
    await open('Medewerkers');
    expect(gevraagd).toEqual(['/api/loon/medewerkers']);
    expect(rijen().map((een) => [een.cells[0].textContent, een.querySelector('input')!.value, een.querySelector('[role="switch"]')!.getAttribute('aria-checked')])).toEqual([
      ['AVAda VoorbeeldVHB-900001', '41', 'true'], ['BPBas Proefman', '', 'false'], ['CTCis Testers', '', 'true'],
    ]);
    expect(teksten()).toContain('1 chauffeur in de export zonder Easypay-matricule.');
    await typ('Matricule van Bas Proefman', ' 57 ');
    await typ('Matricule van Cis Testers', '58');
    await typ('Matricule van Cis Testers', '58');
    await typ('Matricule van Ada Voorbeeld', '041');
    await typ('Matricule van Ada Voorbeeld', '');
    expect(verstuurd).toEqual([
      ['PUT', '/api/loon/medewerkers/u2', { easypayNr: 57, inExport: false }], ['PUT', '/api/loon/medewerkers/u3', { easypayNr: 58, inExport: true }], ['PUT', '/api/loon/medewerkers/u1', { easypayNr: null, inExport: true }],
    ]);
    expect(teksten()).toContain('1 chauffeur in de export zonder Easypay-matricule.');
  });

  it('een matricule met letters blijft staan met de reden erbij, en een geweigerde kan opnieuw', async () => {
    await open('Medewerkers');
    const reden = () => { const id = cel('Matricule van Bas Proefman').getAttribute('aria-describedby'); return id ? teksten(document.getElementById(id)!) : null; };
    await typ('Matricule van Bas Proefman', '5x');
    expect([cel('Matricule van Bas Proefman').value, reden(), verstuurd]).toEqual(['5x', ['Een matricule bestaat alleen uit cijfers.'], []]);
    tussenkomst = () => json({ error: 'Dat nummer is al van iemand anders.' }, 409);
    await typ('Matricule van Bas Proefman', '41');
    expect(reden()).toEqual(['Niet bewaard. Dat nummer is al van iemand anders.', 'Opnieuw']);
    tussenkomst = null;
    await klik(knop('Opnieuw'));
    expect([reden(), verstuurd.length, verstuurd[1]]).toEqual([null, 2, verstuurd[0]]);
  });

  it('de schakelaar houdt de matricule van die persoon', async () => {
    await open('Medewerkers');
    await klik(cel('Ada Voorbeeld in de export'));
    await klik(cel('Bas Proefman in de export'));
    expect(verstuurd).toEqual([['PUT', '/api/loon/medewerkers/u1', { easypayNr: 41, inExport: false }], ['PUT', '/api/loon/medewerkers/u2', { easypayNr: null, inExport: true }]]);
    expect(rijen().map((een) => een.querySelector('[role="switch"]')!.getAttribute('aria-checked'))).toEqual(['false', 'true', 'true']);
    expect(teksten()).toContain('2 chauffeurs in de export zonder Easypay-matricule.');
  });

  it('een geplakte lijst gaat ongewijzigd weg, en daarna staan de nieuwe nummers er', async () => {
    await open('Medewerkers');
    await klik(knop('Lijst plakken'));
    await wacht(500);
    expect(knop('Importeren', venster()!).disabled).toBe(true);
    await kies(veld('Lijst', venster()!), 'Testers Cis;43\n Niemand Bekend;44');
    await klik(knop('Annuleren', venster()!));
    expect(document.body.textContent).toContain('Wijzigingen niet bewaren?');
    await klik(knop('Verder bewerken'));
    await wacht(500);
    tussenkomst = () => json({ error: 'Even niet.' }, 409);
    await verstuur(venster()!);
    expect([veld('Lijst', venster()!).value, meldingen.length, meldingen[0].endsWith(']')]).toEqual(['Testers Cis;43\n Niemand Bekend;44', 1, false]);
    tussenkomst = null; meldingen = []; verstuurd = [];
    await verstuur(venster()!);
    await wacht(1000);
    expect(verstuurd).toEqual([['POST', '/api/loon/medewerkers/import', { tekst: 'Testers Cis;43\n Niemand Bekend;44' }]]);
    expect([venster(), meldingen, gevraagd]).toEqual([null, ['info: 1 matricules gekoppeld, niet gevonden: Niemand Bekend.'], ['/api/loon/medewerkers', '/api/loon/medewerkers']]);
    expect(document.body.textContent).not.toContain('zonder Easypay-matricule');
    await klik(knop('Lijst plakken'));
    await wacht(500);
    expect(veld('Lijst', venster()!).value).toBe('');
  });

  it('zoeken kan op naam, personeelsnummer en matricule', async () => {
    await open('Medewerkers');
    const zoek = document.querySelector<HTMLInputElement>('input[type="search"]')!;
    for (const [term, wat] of [['proef', ['Bas Proefman']], ['900001', ['Ada Voorbeeld']], ['41', ['Ada Voorbeeld']]] as const) { await kies(zoek, term); expect(rijen().map((een) => teksten(een)[1])).toEqual(wat); }
    // Elke matricule blijft bij haar persoon, ook als er rijen boven wegvallen.
    await kies(zoek, 'proef');
    expect(rijen()[0].querySelector('input')!.value).toBe('');
    await kies(zoek, 'niemand');
    expect([rijen().length, teksten().includes('Geen chauffeurs voor “niemand”')]).toEqual([0, true]);
    await klik(knop('Zoekterm wissen'));
    expect(rijen()).toHaveLength(3);
  });
});

describe('Looncontrole, de kop', () => {
  it('zegt per tab hoe vers haar gegevens zijn, en niets zolang ze nog laadt', async () => {
    await open();
    const vers = () => teksten(document.querySelector('[aria-live="polite"]') ?? document.createElement('p'));
    expect(vers()).toEqual(['Bijgewerkt om 12:00']);
    for (const [tab, inhoud, uur] of [['Looncodes', codes, '12:05'], ['Medewerkers', mensen, '12:10']] as const) {
      await wacht(5 * 60_000);
      let geef = (_: Response) => {};
      tussenkomst = () => new Promise<Response>((klaar) => { geef = klaar; });
      await klik([...document.querySelectorAll('button')].find((een) => een.textContent === tab)!);
      await wacht(500);
      expect(vers()).toEqual([]);
      await act(async () => { geef(json(inhoud)); });
      await wacht(500);
      expect(vers()).toEqual([`Bijgewerkt om ${uur}`]);
    }
  });

  it('kan een tab niet laden, dan staat dat er, en Opnieuw proberen haalt ze alsnog op', async () => {
    for (const [tab, wat] of [[undefined, 'Afgesloten'], ['Looncodes', '2101'], ['Medewerkers', 'Ada Voorbeeld']] as const) {
      tussenkomst = () => json({ error: 'De databank antwoordt niet.' }, 500);
      await open(tab);
      expect([teksten().includes(wat), document.body.textContent!.includes('De databank antwoordt niet.')]).toEqual([false, true]);
      tussenkomst = null;
      await klik(knop('Opnieuw proberen'));
      await wacht(500);
      expect([teksten().includes(wat), document.body.textContent!.includes('De databank antwoordt niet.')]).toEqual([true, false]);
      cleanup();
    }
  });
});
