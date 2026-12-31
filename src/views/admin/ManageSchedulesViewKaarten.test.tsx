import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import type { PlanningMatrixImportHistory, Shift, User } from '../../types';

/**
 * De kaarten van Beheer planning, via het echte scherm: krijgt elke kaart de juiste gegevens, doet elke knop het hare, en houdt
 * een kaart haar eigen stand als de gegevens verversen? De vorige imports staan in ManageSchedulesView.test.tsx, het venster
 * met het voorbeeld in ManageSchedulesViewVoorbeeld.test.tsx. Alles is verzonnen.
 */
const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }));
vi.mock('../../lib/api', async (echt) => ({ ...(await echt<typeof import('../../lib/api')>()), apiFetch: apiFetchMock }));

import { ManageSchedulesView } from './ManageSchedulesView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Antwoord = Record<string, unknown>;
const mens = (id: string, name: string, extra: Partial<User> = {}): User => ({ id, name, role: 'chauffeur', isActive: true, employeeId: id, ...extra });
const MENSEN = [mens('u3', 'Cas Voorbeeld'), mens('u1', 'Ada Voorbeeld'), mens('u2', 'Bob Weg', { isActive: false }), mens('u9', 'Beheerder', { role: 'admin' }), mens('u4', 'Bea Voorbeeld')];
const dienst = (id: string, date: string, startTime: string, driverId: string, line: string): Shift => ({ id, date, startTime, endTime: '23:59', line, busNumber: '', loopnr: '', driverId });
/** Twee dagen vanaf vandaag (12/01/2027), door elkaar, en één dag van vroeger. */
const PLANNING = [
  dienst('d4', '2027-01-13', '06:10', 'u1', '2104'), dienst('d1', '2027-01-11', '05:00', 'u1', '2101'), dienst('d3', '2027-01-12', '14:30', 'u4', '2103'),
  dienst('d2', '2027-01-12', '05:15', 'u3', ''), dienst('d5', '2027-01-13', '04:40', 'u8', '2105'),
];
const IMPORT: PlanningMatrixImportHistory = {
  id: 'i1', createdAt: '2027-01-09T09:15:00Z', importedDays: 31, generatedShifts: 208, detectedDrivers: 24, matchedServices: 199, skippedAbsences: 9,
  unknownCodes: [], unmatchedDrivers: [], snapshotPath: 'pad', filename: 'januari.xlsx',
} as unknown as PlanningMatrixImportHistory;
const SINDS: Antwoord = {
  lastImport: { createdAt: '2027-01-09T09:15:00Z', importedDays: 31 },
  approvedLeave: [
    { id: 'v1', userName: 'Ada Voorbeeld', startDate: '2027-01-18', endDate: '2027-01-20', type: 'vakantie' },
    { id: 'v2', userName: 'Cas Voorbeeld', startDate: '2027-01-21', endDate: '2027-01-21', type: 'ziekte' },
  ],
  approvedSwaps: [{ id: 's1', requesterName: 'Ada Voorbeeld', targetName: 'Bea Voorbeeld' }, { id: 's2', requesterName: 'Cas Voorbeeld', targetName: null, swapType: 'overname' }, { id: 's3', requesterName: 'Bea Voorbeeld', targetName: 'Cas Voorbeeld', swapType: 'ruil' }],
};
const PLAN: Antwoord = {
  periode: { van: '2027-01-01', tot: '2027-01-31' }, diensten: 208, dagenInMatrix: 31, ruilen: { toegepast: 2, nietToepasbaar: 0 },
  totaal: { chauffeurs: 1, dagen: 1, erbij: 1, weg: 0, gewijzigd: 0 }, chauffeurs: [{ id: 'u1', naam: 'Ada Voorbeeld', dagen: [{ dag: '2027-01-14', soort: 'erbij', was: [], wordt: ['2107 (05:00-13:00)'] }] }],
};

type Vraag = { pad: string; init: RequestInit; geef: (antwoord: Antwoord, status?: number) => Promise<void> };
let vragen: Vraag[] = [];
let meldingen: string[] = [];
let sinds: Antwoord = SINDS;
const vangMelding = (e: Event) => { meldingen.push((e as CustomEvent).detail.message); };
const klachten = vi.fn();
const onSave = vi.fn();
const onMatrixImported = vi.fn(async () => undefined);

beforeEach(() => {
  vragen = [];
  meldingen = [];
  sinds = SINDS;
  vi.useFakeTimers({ now: new Date('2027-01-12T11:00:00Z'), toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('geen enkel onderdeel mag zelf iets versturen'); }));
  klachten.mockClear();
  onSave.mockReset();
  onMatrixImported.mockClear();
  vi.spyOn(console, 'error').mockImplementation(klachten);
  window.addEventListener('vhb-toast', vangMelding);
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation(async (pad: string, init: RequestInit = {}) => {
    if (pad === '/api/planning-matrix/changes-since-import') return new Response(JSON.stringify(sinds));
    return new Promise<Response>((klaar) => {
      vragen.push({ pad, init, geef: (antwoord, status = 200) => act(async () => { klaar(new Response(JSON.stringify(antwoord), { status })); await vi.advanceTimersByTimeAsync(0); }) });
    });
  });
});
afterEach(async () => {
  cleanup();
  await vi.advanceTimersByTimeAsync(1000);
  expect(klachten.mock.calls).toEqual([]);
  window.removeEventListener('vhb-toast', vangMelding);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const Scherm = (anders: Partial<ComponentProps<typeof ManageSchedulesView>>) => (
  <ManageSchedulesView shifts={PLANNING} onSave={onSave} users={MENSEN} history={[IMPORT]} canAdminOverride onNavigate={vi.fn()} onMatrixImported={onMatrixImported} {...anders} />
);
const open = async (anders: Partial<ComponentProps<typeof ManageSchedulesView>> = {}) => {
  const scherm = render(<Scherm {...anders} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  return { ververs: (nieuw: Partial<ComponentProps<typeof ManageSchedulesView>>) => act(async () => { scherm.rerender(<Scherm {...anders} {...nieuw} />); }) };
};
/** Alle tekst van boven naar onder, per onderdeel waar ze in staat. */
const teksten = (vak: Element) => {
  const per = new Map<Element, string>(), loper = document.createTreeWalker(vak, NodeFilter.SHOW_TEXT);
  while (loper.nextNode()) per.set(loper.currentNode.parentElement!, (per.get(loper.currentNode.parentElement!) ?? '') + loper.currentNode.nodeValue);
  return [...per.values()];
};
const kop = (titel: string) => [...document.querySelectorAll('h2, h3')].find((een) => een.textContent === titel);
/** De hele kaart met deze titel. */
const kaart = (titel: string) => kop(titel)!.closest('[class*="surface-card"]')!;
const venster = () => document.querySelector<HTMLElement>('[role="dialog"]');
const knop = (naam: string, waar: Element = document.body) => [...waar.querySelectorAll('button')].find((een) => een.textContent === naam) as HTMLButtonElement;
const klik = (deel: Element) => act(async () => { fireEvent.click(deel); await vi.advanceTimersByTimeAsync(0); });
const wacht = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('Beheer planning, de kaarten', () => {
  it('hebben onder de bovenste twee een kaart met drie schermen die niet in het menu staan', async () => {
    const onNavigate = vi.fn();
    for (const canAdminOverride of [true, false]) {
      await open({ onNavigate, canAdminOverride });
      const schermen = knop('Openen').closest('[class*="surface-card"]')!;
      expect(teksten(schermen)).toEqual([
        'Planningsoverzicht', 'Controleer de geïmporteerde matrix per dag en chauffeur.', 'Openen',
        'Planningscodes', 'Betekenis van matrixcodes.', 'Openen',
        'Dagtypekalender', 'Welk dagtype elke dag heeft (schooldag, vakantie, examen, feestdag) en hoeveel verlof er dan kan.', 'Openen',
      ]);
      const na = (eerst: Element, dan: Element) => !!(eerst.compareDocumentPosition(dan) & Node.DOCUMENT_POSITION_FOLLOWING);
      // Actieve planning is er alleen voor de admin; de drie schermen zijn er voor allebei.
      expect(Boolean(kop('Actieve planning'))).toBe(canAdminOverride);
      const erboven = ['Excel-matrix importeren', ...(canAdminOverride ? ['Actieve planning'] : [])];
      expect([...erboven.map((titel) => na(kaart(titel), schermen)), na(schermen, kaart('Recente matriximports'))]).not.toContain(false);
      onNavigate.mockClear();
      for (const een of schermen.querySelectorAll('button')) await klik(een);
      expect(onNavigate.mock.calls).toEqual([['planning-matrix'], ['planning-codes'], ['dagtypekalender']]);
      cleanup();
    }
  });

  it('staan in een vaste volgorde', async () => {
    await open();
    expect([...document.querySelectorAll('h1, h2, h3')].map((een) => een.textContent)).toEqual([
      'Beheer planning', 'Excel-matrix importeren', 'Wijzigingen sinds vorige import', 'Actieve planning', 'Recente matriximports', 'Print maandrooster', 'Huidige planning',
    ]);
  });
});

describe('Beheer planning, wat er sinds de vorige import wijzigde', () => {
  it('telt verlof, ziekte en ruilen apart, en klapt open met elk op zijn plaats', async () => {
    await open();
    const regel = kop('Wijzigingen sinds vorige import')!.closest('button')!;
    expect(teksten(regel)).toEqual(['Wijzigingen sinds vorige import', '5 te controleren', '1 verlof en 3 dienstruilen goedgekeurd, 1 ziekteperiode geregistreerd. Laatste import: za 9 jan, 10:15.']);
    expect(regel.getAttribute('aria-expanded')).toBe('false');
    const lijst = () => teksten(regel.parentElement!.nextElementSibling!);
    expect(lijst()).toEqual([]);
    await klik(regel);
    expect(regel.getAttribute('aria-expanded')).toBe('true');
    expect(lijst()).toEqual([
      'Verlof', 'Ada Voorbeeld', ', 18/01/2027 t/m 20/01/2027 (vakantie)', 'Ziekte', 'Cas Voorbeeld', ', ziek 21/01/2027',
      'Dienstruil', 'Ada Voorbeeld', ' → ', 'Bea Voorbeeld', 'Cas Voorbeeld', ' → ', '?', ' · overname (geen tegenprestatie)', 'Bea Voorbeeld', ' → ', 'Cas Voorbeeld',
    ]);
    await klik(regel);
    expect(regel.getAttribute('aria-expanded')).toBe('false');
  });

  it('is er niets gewijzigd, dan staat er één regel en valt er niets open te klappen', async () => {
    sinds = { lastImport: null, approvedLeave: [], approvedSwaps: [] };
    await open();
    const regel = kop('Geen wijzigingen sinds vorige import')!.closest('button')!;
    expect(teksten(regel)).toEqual(['Geen wijzigingen sinds vorige import', 'In sync', 'Geen verloven, dienstruilen of ziekmeldingen in de app sinds je laatste import. Laatste import: nog nooit.']);
    expect([regel.disabled, regel.getAttribute('aria-expanded')]).toEqual([true, null]);
  });

  it('een antwoord zonder lijsten laat het blok weg, en de rest van het scherm staat er', async () => {
    sinds = { lastImport: null };
    await open();
    expect(teksten(kaart('Excel-matrix importeren')).some((een) => een.includes('sinds vorige import'))).toBe(false);
    expect(document.querySelector('input[type="file"]')).not.toBeNull();
  });
});

describe('Beheer planning, een Excel kiezen', () => {
  it('tijdens het lezen staat het veld uit, daarna staat de naam van het bestand erbij', async () => {
    vi.stubGlobal('CompressionStream', undefined);
    await open();
    const veld = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const label = () => veld.closest('label')!.textContent;
    expect([label(), veld.disabled]).toEqual(['Excel-matrix uploaden', false]);
    await act(async () => { fireEvent.change(veld, { target: { files: [{ name: 'februari.xlsx', size: 3, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }] } }); await vi.advanceTimersByTimeAsync(0); });
    expect([label(), veld.disabled]).toEqual(['Importeren…', true]);
    expect(vragen.map((v) => v.pad)).toEqual(['/api/planning-matrix/preview']);
    await vragen[0].geef({ startDate: '2027-02-01', endDate: '2027-02-28' });
    expect([label(), veld.disabled]).toEqual(['Excel-matrix uploaden', false]);
    expect(teksten(kaart('Excel-matrix importeren')).at(-1)).toBe('Geladen: februari.xlsx');
  });
});

describe('Beheer planning, de kaart Actieve planning', () => {
  it('staat er alleen voor een beheerder', async () => {
    await open({ canAdminOverride: false });
    expect(kop('Actieve planning')).toBeUndefined();
    expect(['Planning opnieuw opbouwen', 'Planning wissen'].map((naam) => knop(naam))).toEqual([undefined, undefined]);
  });

  it('opnieuw opbouwen rekent eerst droog, en schrijft pas na de bevestiging, één keer', async () => {
    await open();
    await klik(knop('Planning opnieuw opbouwen'));
    expect(vragen.map((v) => [v.pad, v.init.method])).toEqual([['/api/planning/sync-from-matrix?droog=1', 'POST']]);
    expect(knop('Planning opnieuw opbouwen', kaart('Actieve planning')).disabled).toBe(true);
    expect(venster()!.textContent).toContain('Berekenen wat er zou veranderen…');
    await vragen[0].geef({ plan: PLAN });
    expect(teksten(venster()!)).toEqual(expect.arrayContaining(['1 chauffeur, 1 dag veranderen', 'Ada Voorbeeld', '14/01/2027', '2107 (05:00-13:00)']));
    await klik(knop('Opnieuw opbouwen', venster()!));
    expect(vragen.map((v) => [v.pad, v.init.method]).slice(1)).toEqual([['/api/planning/sync-from-matrix', 'POST']]);
    expect(knop('Opnieuw opbouwen…', kaart('Actieve planning')).disabled).toBe(true);
    expect(onMatrixImported).not.toHaveBeenCalled();
    await vragen[1].geef({ success: true, generatedShifts: 208 });
    await wacht(1000);
    expect([venster(), onMatrixImported.mock.calls.length, onSave.mock.calls.length]).toEqual([null, 1, 0]);
    expect(meldingen).toEqual(['Planning opnieuw opgebouwd: 208 roosterregels.']);
    expect(knop('Planning opnieuw opbouwen').disabled).toBe(false);
  });

  it('houdt iets de droge run tegen, dan staat de reden er en valt er niets te bevestigen', async () => {
    await open();
    await klik(knop('Planning opnieuw opbouwen'));
    await vragen[0].geef({ error: 'Onbekende codes in de matrix.', blocked: true, unknownCodes: ['XX7'], unmatchedDrivers: ['Leo Onbekend'] }, 400);
    expect(teksten(venster()!.querySelector('[role="alert"]')!)).toEqual(['Opnieuw opbouwen kan nu niet', 'Onbekende codes in de matrix.', 'Onbekende codes: XX7.', 'Niet-gematchte chauffeurs: Leo Onbekend.']);
    expect(knop('Opnieuw opbouwen', venster()!).disabled).toBe(true);
  });

  it('houdt de server het pas bij de bevestiging tegen, dan blijft het venster open met de reden', async () => {
    await open();
    await klik(knop('Planning opnieuw opbouwen'));
    await vragen[0].geef({ plan: PLAN });
    await klik(knop('Opnieuw opbouwen', venster()!));
    await vragen[1].geef({ error: 'Er kwam net een ruil bij.', blocked: true }, 400);
    await wacht(1000);
    expect(teksten(venster()!.querySelector('[role="alert"]')!)).toEqual(['Opnieuw opbouwen kan nu niet', 'Er kwam net een ruil bij.']);
    expect([onMatrixImported.mock.calls.length, meldingen]).toEqual([0, []]);
  });

  it('mislukt de droge run, dan rekent Opnieuw proberen nog eens droog', async () => {
    await open();
    await klik(knop('Planning opnieuw opbouwen'));
    await vragen[0].geef({ error: 'Even niet.' }, 500);
    expect(teksten(venster()!.querySelector('[role="alert"]')!)).toEqual(['De droge run is mislukt', 'Even niet.', 'Opnieuw proberen']);
    await klik(knop('Opnieuw proberen'));
    expect(vragen.map((v) => v.pad)).toEqual(['/api/planning/sync-from-matrix?droog=1', '/api/planning/sync-from-matrix?droog=1']);
  });

  it('wissen vraagt eerst een bevestiging, en bewaart dan een lege planning, één keer', async () => {
    let klaar: (ok: boolean) => void = () => undefined;
    onSave.mockImplementation(() => new Promise<boolean>((ok) => { klaar = ok; }));
    await open();
    await klik(knop('Planning wissen'));
    expect([kop('Planning wissen')?.tagName, onSave.mock.calls.length]).toEqual(['H2', 0]);
    await klik(knop('Annuleren', venster()!));
    await wacht(1000);
    expect([venster(), onSave.mock.calls.length]).toEqual([null, 0]);
    await klik(knop('Planning wissen'));
    await klik(knop('Planning wissen', venster()!));
    expect(onSave.mock.calls).toEqual([[[]]]);
    expect(knop('Wissen…', kaart('Actieve planning')).disabled).toBe(true);
    await act(async () => { klaar(true); });
    await wacht(1000);
    expect([venster(), vragen.length, onSave.mock.calls.length]).toEqual([null, 0, 1]);
    expect(knop('Planning wissen').disabled).toBe(false);
  });
});

describe('Beheer planning, het maandrooster afdrukken', () => {
  it('toont wie actief is op naam, en opent het blad van precies die chauffeur en die maand', async () => {
    const venstersOpen = vi.fn((_adres: string) => ({}) as Window);
    vi.stubGlobal('open', venstersOpen);
    await open();
    const lijst = document.getElementById('print-chauffeur') as HTMLSelectElement;
    expect([...lijst.options].map((een) => [een.value, een.textContent])).toEqual([
      ['', 'Kies een chauffeur…'], ['alle', 'Alle chauffeurs (blad per chauffeur)'], ['u1', 'Ada Voorbeeld'], ['u4', 'Bea Voorbeeld'], ['u3', 'Cas Voorbeeld'],
    ]);
    expect(knop('Open print-weergave').disabled).toBe(true);
    await act(async () => { fireEvent.change(lijst, { target: { value: 'u4' } }); });
    await klik(knop('Open print-weergave'));
    expect(venstersOpen.mock.calls.map(([adres]) => new URL(adres).search)).toEqual(['?print-driver=u4&print-month=2027-01']);
  });
});

describe('Beheer planning, de huidige planning', () => {
  it('toont elke dienst vanaf vandaag, per dag en op beginuur, met de naam van de chauffeur', async () => {
    await open();
    expect(teksten(kaart('Huidige planning')).slice(2)).toEqual([
      '4 diensten vanaf vandaag', '2 dagen', '4 chauffeurs',
      'dinsdag 12 januari', '· 2', 'Cas Voorbeeld', '--', '05:15–23:59', 'Bea Voorbeeld', '2103', '14:30–23:59',
      'woensdag 13 januari', '· 2', 'Chauffeur u8', '2105', '04:40–23:59', 'Ada Voorbeeld', '2104', '06:10–23:59',
    ]);
  });

  it.each([
    ['zonder één dienst', [], 'Er is nog geen planning geïmporteerd.'],
    ['met alleen diensten van vroeger', [PLANNING[1]], 'Geen diensten vanaf vandaag, importeer of synchroniseer een planning.'],
  ])('%s zegt de kaart waarom ze leeg is', async (_wat, shifts, reden) => {
    await open({ shifts });
    expect(teksten(kaart('Huidige planning')).slice(2)).toEqual(['Geen actieve planning', reden]);
  });
});

describe('Beheer planning, verversen terwijl het scherm openstaat', () => {
  it('elke kaart houdt haar eigen stand, en toont de nieuwe gegevens', async () => {
    const { ververs } = await open();
    const regel = kop('Wijzigingen sinds vorige import')!.closest('button')!;
    await klik(regel);
    await act(async () => { fireEvent.change(document.getElementById('print-chauffeur')!, { target: { value: 'u3' } }); });
    await klik(knop('Planning opnieuw opbouwen'));
    await vragen[0].geef({ plan: PLAN });
    await ververs({ shifts: [PLANNING[0]], users: [...MENSEN, mens('u5', 'Dré Voorbeeld')], history: [] });
    expect(regel.getAttribute('aria-expanded')).toBe('true');
    expect((document.getElementById('print-chauffeur') as HTMLSelectElement).value).toBe('u3');
    expect((document.getElementById('print-chauffeur') as HTMLSelectElement).options).toHaveLength(6);
    expect(teksten(venster()!)).toEqual(expect.arrayContaining(['1 chauffeur, 1 dag veranderen']));
    expect(teksten(kaart('Huidige planning')).slice(2, 5)).toEqual(['1 dienst vanaf vandaag', '1 dag', '1 chauffeur']);
    expect(kaart('Recente matriximports').textContent).toContain('Na je eerste bevestigde matrix-import');
  });

  it('valt het recht van beheerder even weg, dan staat de open vraag er daarna nog', async () => {
    const { ververs } = await open();
    await klik(knop('Planning wissen'));
    await ververs({ canAdminOverride: false });
    expect([kop('Actieve planning'), venster()]).toEqual([undefined, null]);
    await ververs({ canAdminOverride: true });
    expect(venster()!.textContent).toContain('Deze actie verwijdert alle actieve roosterregels uit het portaal.');
    expect(onSave).not.toHaveBeenCalled();
  });
});
