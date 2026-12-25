import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import type { PlanningCode, PlanningMatrixRow, Service, User } from '../../types';

/**
 * Het Planningsoverzicht, via het echte scherm: kloppen de tellingen, wijst elke kaart de juiste dag, code en naam aan, en doet
 * elke knop het hare? Alles is verzonnen.
 */
const { stand, bestanden, kanOmvallen } = vi.hoisted(() => {
  const stand = { valtOm: '' };
  /** Elk stuk van het scherm gebruikt een hulpje dat we op vraag laten struikelen. */
  const kanOmvallen = <F extends (...wat: never[]) => unknown>(stuk: string, echt: F) => ((...wat: never[]) => { if (stand.valtOm === stuk) throw new Error(`${stuk} valt om.`); return echt(...wat); }) as F;
  return { stand, kanOmvallen, bestanden: [] as Array<{ naam: string; blob: Blob }> };
});
vi.mock('../../lib/ui', async (echt) => ({ ...(await echt<typeof import('../../lib/ui')>()), downloadBlob: async (naam: string, blob: Blob) => { bestanden.push({ naam, blob }); return 'gedownload'; } }));
vi.mock('../../lib/planning', async (echt) => { const m = await echt<typeof import('../../lib/planning')>(); return { ...m, suggestClosestName: kanOmvallen('Controlepunten', m.suggestClosestName) }; });
vi.mock('../../lib/planningKind', async (echt) => { const m = await echt<typeof import('../../lib/planningKind')>(); return { ...m, celBadgeTone: kanOmvallen('Toewijzingen', m.celBadgeTone) }; });
vi.mock('../../lib/format', async (echt) => { const m = await echt<typeof import('../../lib/format')>(); return { ...m, aantal: kanOmvallen('Geüploade dagen', m.aantal), formatDayLong: kanOmvallen('De gekozen dag', m.formatDayLong) }; });

import { AppDataProvider } from '../../app/AppDataContext';
import type { AppData } from '../../app/useAppData';
import { PlanningMatrixView } from './PlanningMatrixView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rij = (dag: string, assignments: Record<string, string>, day_type = 'schooldag'): PlanningMatrixRow => ({ id: `r-${dag}`, source_date: dag, day_type, assignments, raw_row: '' });
const DIENSTEN = [
  { id: 's1', serviceNumber: '2101', startTime: '05:00', endTime: '13:10' },
  { id: 's2', serviceNumber: '2607', startTime: '06:15', endTime: '09:00', startTime2: '14:30', endTime2: '18:45' },
] as Service[];
const code = (naam: string, category: PlanningCode['category'], description: string): PlanningCode => ({ code: naam, category, description, countsAsShift: false, isPaidAbsence: false, isDayOff: false });
const CODES = [code('bv', 'leave', 'Betaald verlof'), code('opl', 'training', '')];
const MENSEN = ['Ada Voorbeeld', 'Bas Proefman', 'Cis Testers'].map((name, i) => ({ id: `u${i + 1}`, name, role: 'chauffeur', isActive: true, employeeId: `${i + 1}` }) as User);
/** Maandag met een onbekende code, dinsdag met twee onbekende namen en een code, woensdag in orde, donderdag leeg. */
const RIJEN = [
  rij('2027-01-04', { 'Cis Testers': 'XQ', 'Bas Proefman': '2101', 'Voorbeeld Ada': 'bv' }),
  rij('2027-01-05', { 'Onbekende Naam': 'ZZ 9', 'Cis Tester': '2101', 'Ada Voorbeeld': '2607', 'Bas Proefman': 'opl' }, ''),
  rij('2027-01-06', { 'Ada Voorbeeld': '2101' }, 'zaterdag'),
  rij('2027-01-07', {}),
];

let meldingen: string[] = [];
const vangMelding = (e: Event) => { const { message, tone } = (e as CustomEvent).detail; meldingen.push(`${tone}: ${message}`); };
const klachten = vi.fn();
const naarCodes = vi.fn(), naarDiensten = vi.fn(), naarGebruikers = vi.fn();
let bewaar: { codes: PlanningCode[]; geef: (gelukt: boolean) => Promise<void> }[] = [];
const savePlanningCodes = (codes: PlanningCode[]) => new Promise<boolean>((klaar) => {
  bewaar.push({ codes, geef: (gelukt) => act(async () => { klaar(gelukt); await vi.advanceTimersByTimeAsync(0); }) });
});

beforeEach(() => {
  meldingen = []; bewaar = []; bestanden.length = 0; stand.valtOm = '';
  vi.useFakeTimers({ now: new Date('2027-01-05T11:00:00Z'), toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('dit scherm verstuurt zelf niets'); }));
  for (const spion of [klachten, naarCodes, naarDiensten, naarGebruikers]) spion.mockReset();
  vi.spyOn(console, 'error').mockImplementation(klachten);
  window.addEventListener('vhb-toast', vangMelding);
  window.history.replaceState(null, '', '/beheer/planningsoverzicht');
});
afterEach(async () => {
  cleanup();
  await vi.advanceTimersByTimeAsync(1000);
  expect(klachten.mock.calls).toEqual([]);
  window.removeEventListener('vhb-toast', vangMelding);
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});

type Anders = Partial<ComponentProps<typeof PlanningMatrixView>> & { zonderSchil?: boolean };
const Scherm = ({ zonderSchil, ...anders }: Anders) => {
  const scherm = (
    <PlanningMatrixView rows={RIJEN} services={DIENSTEN} planningCodes={CODES} users={MENSEN} canOpenUserManagement
      onOpenPlanningCodes={naarCodes} onOpenServiceOverview={naarDiensten} onOpenUserManagement={naarGebruikers} {...anders} />
  );
  return zonderSchil ? scherm : <AppDataProvider value={{ savePlanningCodes } as unknown as AppData}>{scherm}</AppDataProvider>;
};
const wacht = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const open = async (anders: Anders = {}) => {
  const scherm = render(<Scherm {...anders} />);
  await wacht(2000);
  return { ververs: async (nieuw: Anders) => { await act(async () => { scherm.rerender(<Scherm {...anders} {...nieuw} />); }); await wacht(0); } };
};
/** Alle tekst van boven naar onder, per onderdeel waar ze in staat. */
const teksten = (vak: Element) => {
  const per = new Map<Element, string>(), loper = document.createTreeWalker(vak, NodeFilter.SHOW_TEXT);
  while (loper.nextNode()) per.set(loper.currentNode.parentElement!, (per.get(loper.currentNode.parentElement!) ?? '') + loper.currentNode.nodeValue);
  return [...per.values()];
};
const kaarten = () => [...document.querySelectorAll<HTMLElement>('section')];
const kaart = (titel: string) => kaarten().find((een) => een.querySelector('h2, h3')?.textContent === titel)!;
/** De kaart van de gekozen dag draagt de dag als titel en staat altijd als laatste. */
const dag = () => kaarten().at(-1)!;
const dagen = () => [...document.querySelectorAll<HTMLButtonElement>('ul[aria-label="Geüploade dagen"] button')];
const knop = (naam: string, waar: Element = document.body) => [...waar.querySelectorAll('button')].find((een) => (een.textContent || een.getAttribute('aria-label')) === naam) as HTMLButtonElement;
const klik = (deel: Element) => act(async () => { fireEvent.click(deel); await vi.advanceTimersByTimeAsync(0); });
const venster = () => document.querySelector<HTMLElement>('[role="dialog"]');
const veld = (naam: string) => { const label = [...venster()!.querySelectorAll('label')].find((een) => een.textContent === naam)!; return document.getElementById(label.htmlFor) as HTMLInputElement | HTMLSelectElement; };
const vul = (naam: string, waarde: string) => act(async () => { fireEvent.change(veld(naam), { target: { value: waarde } }); });
const tabel = () => [...dag().querySelectorAll('tbody tr')].map((een) => [...een.children].map((cel) => cel.textContent));
const telefoonlijst = () => [...dag().querySelectorAll('ul > li')].map((een) => teksten(een));

describe('Planningsoverzicht, de tellingen', () => {
  it('telt over alle dagen: herkende diensten, onbekende codes en namen zonder gebruiker', async () => {
    await open();
    expect([...document.querySelectorAll('h1, h2, h3')].map((een) => een.textContent)).toEqual(['Planningsoverzicht', 'Controlepunten', 'Geüploade dagen', 'maandag 4 januari 2027']);
    const strook = teksten(document.querySelector('.kpi-raster')!);
    for (const wat of ['Gegenereerde diensten', 'gematcht vanuit Dienstoverzicht', 'Onbekende codes', 'xq · zz 9', 'Niet-gematchte chauffeurs', 'Cis Tester · Onbekende Naam']) expect(strook).toContain(wat);
    expect(document.querySelector('.kpi-raster')!.textContent!.match(/\d+/g)!.slice(0, 1)).toEqual(['4']);
  });

  it('zonder import staat er één lege staat, met de weg naar Beheer planning', async () => {
    await open({ rows: [] });
    expect(kaarten()).toEqual([]);
    expect(teksten(document.querySelector('.kpi-raster')!).filter((een) => een === 'nog geen import')).toHaveLength(3);
    expect(document.body.textContent).toContain('Nog geen matrixplanning');
    await klik(knop('Naar Beheer planning'));
    expect(window.location.pathname).toBe('/beheer/planning');
  });

  it('rekent opnieuw zodra de gebruikers, de planningscodes of het dienstoverzicht wijzigen', async () => {
    const { ververs } = await open();
    const stand = () => dagen().slice(0, 2).map((een) => teksten(een).slice(3).join(', '));
    const gewoon = ['1 dienst, controle nodig, 1 onbekend', '2 diensten, controle nodig, 1 onbekend, 2 chauffeur'];
    expect(stand()).toEqual(gewoon);
    await ververs({ users: [...MENSEN, { ...MENSEN[0], id: 'u4', name: 'Onbekende Naam' }] });
    expect(stand()).toEqual([gewoon[0], '2 diensten, controle nodig, 1 onbekend, 1 chauffeur']);
    await ververs({});
    expect(stand()).toEqual(gewoon);
    await ververs({ planningCodes: [...CODES, code('xq', 'service', '')] });
    expect(stand()).toEqual(['1 dienst', gewoon[1]]);
    await ververs({});
    await ververs({ services: [...DIENSTEN, { ...DIENSTEN[0], id: 's3', serviceNumber: 'XQ' }] });
    expect(stand()).toEqual(['2 diensten', gewoon[1]]);
  });

  it('leest ook een rij waarin iets ontbreekt of anders staat dan verwacht', async () => {
    await open({ rows: [{ ...RIJEN[0], source_date: null, assignments: ['2101'] } as unknown as PlanningMatrixRow, RIJEN[2]] });
    expect(dagen().map((een) => teksten(een).filter((tekst) => /code|dienst/.test(tekst)))).toEqual([['0 codes', '0 diensten'], ['1 code', '1 dienst']]);
  });

  it.each(['Controlepunten', 'Geüploade dagen', 'De gekozen dag', 'Toewijzingen'])('valt het stuk %s om, dan staat er wat er misliep', async (stuk) => {
    stand.valtOm = stuk;
    await open();
    expect(teksten(document.body)).toEqual(['Schermfout', 'Planningsoverzicht kon niet geladen worden', `${stuk} valt om.`]);
    expect(klachten.mock.calls.every(([wat]) => wat === 'Planningsoverzicht renderfout:')).toBe(true);
    expect(klachten).toHaveBeenCalled();
    klachten.mockClear();
  });
});

describe('Planningsoverzicht, de kaart Controlepunten', () => {
  it('noemt elke code en elke naam één keer, met de gebruiker die er het meest op lijkt', async () => {
    await open();
    expect(teksten(kaart('Controlepunten')).filter((een) => een.trim())).toEqual([
      'Controlepunten', 'Kies een onbekende code om enkel die toewijzingen te bekijken.', 'Alle dagen', 'Exporteer problemen',
      'Onbekende codes', '2', 'xq', 'zz 9', 'Open planningscodes', 'Open dienstoverzicht',
      'Niet-gematchte chauffeurs', '2', 'Cis Tester', '≈ Cis Testers?', 'Open gebruiker', 'Onbekende Naam', 'Open gebruiker', 'Open gebruikers',
    ]);
  });

  it('is alles in orde, dan zegt elke helft dat en valt er niets te exporteren', async () => {
    await open({ rows: [RIJEN[2]] });
    expect(teksten(kaart('Controlepunten')).filter((een) => een.trim())).toEqual([
      'Controlepunten', 'Kies een onbekende code om enkel die toewijzingen te bekijken.', 'Alle dagen', 'Exporteer problemen',
      'Onbekende codes', '0', 'Geen onbekende codes gevonden.', 'Niet-gematchte chauffeurs', '0', 'Alle chauffeurs zijn gekoppeld.',
    ]);
    expect(knop('Exporteer problemen').disabled).toBe(true);
  });

  it('elke knop gaat naar zijn eigen scherm, in de kaart en bij de gekozen dag', async () => {
    await open();
    await klik(dagen()[1]);
    for (const waar of [kaart('Controlepunten'), dag()]) {
      await klik(knop('Open planningscodes', waar));
      expect([naarCodes, naarDiensten, naarGebruikers].map((een) => een.mock.calls.length)).toEqual([1, 0, 0]);
      await klik(knop('Open dienstoverzicht', waar));
      expect([naarCodes, naarDiensten, naarGebruikers].map((een) => een.mock.calls.length)).toEqual([1, 1, 0]);
      await klik(knop('Open gebruikers', waar));
      expect([naarCodes, naarDiensten, naarGebruikers].map((een) => een.mock.calls.length)).toEqual([1, 1, 1]);
      for (const spion of [naarCodes, naarDiensten, naarGebruikers]) spion.mockClear();
    }
  });

  it('Open gebruiker zoekt meteen op de suggestie, of op de naam uit de Excel', async () => {
    const adressen: string[] = [];
    const noteer = () => adressen.push(window.location.search);
    window.addEventListener('vhb-route', noteer);
    await open();
    const [metSuggestie, zonder] = [...kaart('Controlepunten').querySelectorAll('button')].filter((een) => een.textContent === 'Open gebruiker');
    await klik(metSuggestie);
    expect([window.location.pathname, new URLSearchParams(window.location.search).get('zoek')]).toEqual(['/beheer/gebruikers', 'Cis Testers']);
    // Het scherm Gebruikers leest de zoekterm op dit seintje: het laatste moet na het invullen komen.
    expect(adressen.at(-1)).toBe('?zoek=Cis+Testers');
    await klik(zonder);
    expect(new URLSearchParams(window.location.search).get('zoek')).toBe('Onbekende Naam');
    window.removeEventListener('vhb-route', noteer);
  });

  it('wie geen gebruikers mag beheren, krijgt daar geen knop voor', async () => {
    await open({ canOpenUserManagement: false });
    await klik(dagen()[1]);
    expect(knop('Open gebruiker')).toBeUndefined();
    expect(knop('Open gebruikers')).toBeUndefined();
    for (const waar of [kaart('Controlepunten'), dag()]) expect(teksten(waar)).toContain('Gebruikers: alleen admin');
  });

  it('exporteert elke onbekende code en elke naam zonder gebruiker, per dag', async () => {
    await open();
    await klik(knop('Exporteer problemen'));
    expect(bestanden.map((een) => [een.naam, een.blob.type])).toEqual([['planning-matrix-problemen.csv', 'text/csv;charset=utf-8;']]);
    expect((await bestanden[0].blob.text()).split('\r\n').map((regel) => regel.replace(/"/g, ''))).toEqual([
      'datum;dagtype;type;chauffeur;code;details',
      '04/01/2027;schooldag;onbekende_code;Cis Testers;XQ;Geen match in Dienstoverzicht of Planningscodes',
      '05/01/2027;;onbekende_code;Onbekende Naam;ZZ 9;Geen match in Dienstoverzicht of Planningscodes',
      '05/01/2027;;niet_gematchte_chauffeur;Onbekende Naam;ZZ 9;Geen match met gebruikerslijst',
      '05/01/2027;;niet_gematchte_chauffeur;Cis Tester;2101;Geen match met gebruikerslijst',
    ]);
    expect(meldingen).toEqual([]);
  });
});

describe('Planningsoverzicht, de dagen', () => {
  it('toont per dag het dagtype, de tellingen en wat er na te kijken is', async () => {
    await open();
    expect(kaart('Geüploade dagen').textContent).toContain('4 getoond, 2 met controlepunten.');
    expect(dagen().map(teksten)).toEqual([
      ['ma 04/01/2027', 'Dagtype schooldag', '3 codes', '1 dienst', 'controle nodig', '1 onbekend'],
      ['di 05/01/2027', 'Dagtype —', '4 codes', '2 diensten', 'controle nodig', '1 onbekend', '2 chauffeur'],
      ['wo 06/01/2027', 'Dagtype zaterdag', '1 code', '1 dienst'],
      ['do 07/01/2027', 'Dagtype schooldag', '0 codes', '0 diensten'],
    ]);
  });

  it('vraagt ook een controle bij alleen een onbekende naam, of als er geen enkele dienst in staat', async () => {
    await open({ rows: [RIJEN[2], rij('2027-01-08', { 'Onbekende Naam': '2101' }), rij('2027-01-09', { 'Ada Voorbeeld': 'bv' })] });
    expect(dagen().map((een) => teksten(een).slice(2))).toEqual([['1 code', '1 dienst'], ['1 code', '1 dienst', 'controle nodig', '1 chauffeur'], ['1 code', '0 diensten', 'controle nodig']]);
    await klik(knop('Alle dagen'));
    expect(dagen().map((een) => teksten(een)[0])).toEqual(['vr 08/01/2027']);
  });

  it('de uitleg telt de dagen waar minstens één code in staat', async () => {
    await open();
    await klik(kaart('Geüploade dagen').querySelector('[aria-label="Uitleg bij de dagen"]')!);
    expect(document.body.textContent).toContain('3 van de 4 dagen hebben effectieve toewijzingen.');
  });

  it('een andere dag kiezen verplaatst de markering en opent die dag', async () => {
    await open();
    expect(dagen().map((een) => een.getAttribute('aria-current'))).toEqual(['true', null, null, null]);
    await klik(dagen()[2]);
    expect(dagen().map((een) => een.getAttribute('aria-current'))).toEqual([null, null, 'true', null]);
    expect(teksten(dag()).slice(0, 2)).toEqual(['woensdag 6 januari 2027', 'Dagtype zaterdag · 1 ingevulde chauffeurcodes.']);
  });

  it('Alleen probleemdagen laat de rest weg, en een tweede tik haalt ze terug', async () => {
    await open();
    await klik(knop('Alle dagen'));
    expect(dagen().map((een) => teksten(een)[0])).toEqual(['ma 04/01/2027', 'di 05/01/2027']);
    expect(kaart('Geüploade dagen').textContent).toContain('2 getoond, 2 met controlepunten.');
    await klik(knop('Alleen probleemdagen'));
    expect(dagen()).toHaveLength(4);
  });

  it('zonder probleemdagen zegt de lijst dat, en de gekozen dag blijft staan', async () => {
    await open({ rows: [RIJEN[2]] });
    await klik(knop('Alle dagen'));
    expect(dagen()).toEqual([]);
    expect(kaart('Geüploade dagen').textContent).toContain('0 getoond, 0 met controlepunten.Geen probleemdagen gevonden. Alle geüploade dagen zijn volledig herkend.');
    expect(teksten(dag())[0]).toBe('woensdag 6 januari 2027');
  });

  it('toont zestig dagen per keer, en begint opnieuw bij een andere keuze', async () => {
    const veel = Array.from({ length: 130 }, (_, i) => rij(new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10), { 'Ada Voorbeeld': 'XQ' }));
    await open({ rows: veel });
    expect(dagen()).toHaveLength(60);
    await klik(knop('Toon meer dagen (70 resterend)'));
    expect(dagen()).toHaveLength(120);
    await klik(knop('Toon meer dagen (10 resterend)'));
    expect(dagen()).toHaveLength(130);
    expect(document.body.textContent).not.toContain('Toon meer dagen');
    await klik(knop('Alle dagen'));
    expect(dagen()).toHaveLength(60);
  });

  it('verdwijnt de gekozen dag bij een nieuwe import, dan opent de eerste dag', async () => {
    const { ververs } = await open();
    await klik(dagen()[1]);
    await ververs({ rows: [RIJEN[2], RIJEN[3]] });
    expect(teksten(dag())[0]).toBe('woensdag 6 januari 2027');
    expect(dagen().map((een) => een.getAttribute('aria-current'))).toEqual(['true', null]);
  });
});

describe('Planningsoverzicht, de gekozen dag', () => {
  it('toont dezelfde toewijzingen in de tabel en in de lijst voor de telefoon, op naam', async () => {
    await open();
    await klik(dagen()[1]);
    await wacht(2000);
    expect(tabel()).toEqual([
      ['Ada Voorbeeld', '2607', 'Dienst 2607', '06:15–09:00 | 14:30–18:45'],
      ['Bas Proefman', 'opl', 'OPL', 'Gekoppeld als opleidingscode.'],
      ['Cis Tester', '2101', 'Dienst 2101', '05:00–13:10'],
      ['Onbekende Naam', 'ZZ 9', 'Onbekende code', 'Geen match gevonden in Dienstoverzicht of Planningscodes.'],
    ]);
    expect(telefoonlijst()).toEqual(tabel());
    expect(dag().querySelector('table')!.getAttribute('aria-label')).toBe('Toewijzingen op di 05/01/2027');
    expect(teksten(dag()).filter((een) => een.trim()).slice(2, 20)).toEqual(expect.arrayContaining([
      'Chauffeurs', 'met een ingevulde code', 'Herkende diensten', 'gematcht met Dienstoverzicht', 'Onbekende codes', 'nog te mappen',
      '1 toewijzing op deze dag vraagt nog interpretatie via Planningscodes of Dienstoverzicht.',
    ]));
    const alles = teksten(dag());
    expect(alles.slice(alles.indexOf('Niet-gematchte chauffeurs'), alles.indexOf('Open gebruikers'))).toEqual(['Niet-gematchte chauffeurs', '2', 'Cis Tester', 'Onbekende Naam']);
  });

  it('een dag in orde heeft geen vlakken met controlepunten', async () => {
    await open();
    await klik(dagen()[2]);
    expect(teksten(dag())).not.toContain('Niet-gematchte chauffeurs');
    expect(teksten(dag())).toContain('alles herkend');
  });

  it('een gekozen code filtert de toewijzingen, en Codefilter wissen haalt alles terug', async () => {
    await open();
    await klik(knop('xq'));
    expect(['xq', 'zz 9'].map((een) => knop(een).getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    expect(tabel().map(([naam]) => naam)).toEqual(['Cis Testers']);
    expect(telefoonlijst()).toHaveLength(1);
    await klik(dagen()[2]);
    expect(tabel()).toEqual([]);
    expect(teksten(dag())).toEqual(expect.arrayContaining(['Codefilter', 'Je bekijkt nu enkel toewijzingen met code xq.', 'Geen niet-gematchte chauffeurs voor deze dag.']));
    await klik(knop('Codefilter wissen'));
    expect(tabel()).toHaveLength(1);
    expect(knop('Codefilter wissen')).toBeUndefined();
  });
});

describe('Planningsoverzicht, een onbekende code toevoegen', () => {
  it('kan vanuit de kaart, de tabel en de lijst, en stuurt de hele lijst met de nieuwe code op', async () => {
    await open();
    expect([...document.querySelectorAll('button')].map((een) => een.getAttribute('aria-label')).filter((een) => een?.startsWith('Voeg '))).toEqual([
      'Voeg xq toe als planningscode', 'Voeg zz 9 toe als planningscode', 'Voeg XQ toe als planningscode', 'Voeg XQ toe als planningscode',
    ]);
    await klik(knop('xq'));
    await klik(knop('Voeg XQ toe als planningscode', dag()));
    expect(venster()!.getAttribute('aria-label')).toBe('Planningscode toevoegen');
    expect([teksten(venster()!)[0], veld('Code').value, veld('Categorie').value]).toEqual(['Code XQ toevoegen', 'xq', 'unknown']);
    expect([...(veld('Categorie') as HTMLSelectElement).options].map((een) => [een.value, een.textContent])).toEqual([['service', 'Dienst'], ['absence', 'Afwezigheid'], ['leave', 'Verlof'], ['training', 'Opleiding'], ['unknown', 'Onbekend']]);
    await vul('Betekenis', '  Extra rit ');
    await vul('Categorie', 'absence');
    await klik(knop('Toevoegen', venster()!));
    expect(bewaar.map((een) => een.codes)).toEqual([[...CODES, code('xq', 'absence', 'Extra rit')]]);
    expect([knop('Toevoegen', venster()!).getAttribute('aria-busy'), knop('Annuleren', venster()!).disabled]).toEqual(['true', true]);
    await act(async () => { fireEvent.submit(venster()!.querySelector('form')!); });
    expect(bewaar).toHaveLength(1);
    await bewaar[0].geef(true);
    await wacht(1000);
    expect(venster()).toBeNull();
    expect(meldingen).toEqual(['success: Code XQ toegevoegd als planningscode.']);
    expect(knop('Codefilter wissen')).toBeUndefined();
  });

  it('elke plus neemt de code van haar eigen rij mee', async () => {
    await open();
    for (const [nummer, gevraagd] of ['xq', 'zz 9', 'xq', 'xq'].entries()) {
      await klik([...document.querySelectorAll('button')].filter((een) => een.getAttribute('aria-label')?.startsWith('Voeg '))[nummer]);
      expect([teksten(venster()!)[0], veld('Code').value]).toEqual([`Code ${gevraagd.toUpperCase()} toevoegen`, gevraagd]);
      await klik(knop('Annuleren', venster()!));
      await wacht(1000);
    }
  });

  it('weigert de server, dan blijft het venster open en blijft het filter staan', async () => {
    await open();
    await klik(knop('zz 9'));
    await klik(knop('Voeg zz 9 toe als planningscode'));
    await vul('Categorie', 'training');
    await vul('Betekenis', 'Proef');
    await klik(knop('Toevoegen', venster()!));
    expect(bewaar[0].codes.at(-1)).toEqual(code('zz 9', 'training', 'Proef'));
    await bewaar[0].geef(false);
    await wacht(1000);
    expect([veld('Betekenis').value, knop('Toevoegen', venster()!).disabled, meldingen.length]).toEqual(['Proef', false, 0]);
    expect(knop('Codefilter wissen')).toBeDefined();
  });

  it('staat de code er intussen al bij, dan zegt het veld dat en vertrekt er niets', async () => {
    const { ververs } = await open();
    await klik(knop('Voeg xq toe als planningscode'));
    await ververs({ planningCodes: [...CODES, code('XQ', 'service', '')] });
    await klik(knop('Toevoegen', venster()!));
    expect(teksten(venster()!)).toContain('Deze code staat al bij de planningscodes.');
    expect(veld('Code').getAttribute('aria-invalid')).toBe('true');
    expect(bewaar).toEqual([]);
  });

  it('wie al iets invulde, krijgt bij het sluiten eerst de vraag', async () => {
    await open();
    await klik(knop('Voeg xq toe als planningscode'));
    await klik(knop('Annuleren', venster()!));
    await wacht(1000);
    expect(venster()).toBeNull();
    await klik(knop('Voeg xq toe als planningscode'));
    await vul('Betekenis', 'Proef');
    await klik(knop('Annuleren', venster()!));
    expect(document.body.textContent).toContain('Wijzigingen niet bewaren?');
    expect(bewaar).toEqual([]);
  });

  it('buiten de app staat er nergens een knop om toe te voegen', async () => {
    await open({ zonderSchil: true });
    expect([...document.querySelectorAll('button')].filter((een) => een.getAttribute('aria-label')?.startsWith('Voeg '))).toEqual([]);
    expect(tabel()).toHaveLength(3);
  });
});
