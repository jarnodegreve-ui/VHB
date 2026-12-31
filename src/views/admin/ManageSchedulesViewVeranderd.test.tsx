import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import type { Shift, User } from '../../types';

/**
 * "Chauffeurs veranderd t.o.v. de vorige planning", in het venster dat na het kiezen van een Excel opengaat. Staat er
 * iemand niet meer in, bijvoorbeeld omdat er een kolom wegviel, of komt er een collega bij, dan zegt dit vak dat, vóór de
 * planner de periode vervangt. Wie er verdween en wie er nieuw is, rekent de server uit
 * (src/apiIntegratie/planning.test.ts). Hier staat wat het scherm ermee doet, via het echte scherm, met nagebootste
 * antwoorden, een vaste klok en verzonnen namen.
 *
 * Het bestand vertrekt hier zonder compressie, zoals in een browser die dat niet kan: het inpakken zelf loopt buiten de
 * vaste klok om. Dat staat in src/lib/bestandInpakken.test.ts en e2e/planning-upload.spec.ts.
 */
const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }));
vi.mock('../../lib/api', async (echt) => ({ ...(await echt<typeof import('../../lib/api')>()), apiFetch: apiFetchMock }));

import { Badge } from '../../components/primitives';
import { ManageSchedulesView } from './ManageSchedulesView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Antwoord = Record<string, unknown>;
/** Een voorbeeld waar niets aan na te kijken valt, voor de maanden januari tot en met maart. Januari is al bezig. */
const RUSTIG: Antwoord = {
  importedDays: 90, detectedDrivers: 24, generatedShifts: 900, matchedServices: 900, skippedAbsences: 0,
  startDate: '2027-01-01', endDate: '2027-03-31', fileStartDate: '2027-01-01', fileEndDate: '2027-03-31',
  importedDates: [], existingStart: null, existingEnd: null, replacedExistingDays: 0, retainedDays: 0,
  unknownCodes: [], unmatchedDrivers: [], verlofConflicts: [], ziekteDiensten: [], servicesWithoutSegments: [],
  perDriver: [], parserWaarschuwingen: [], chauffeursNieuw: [], chauffeursVerdwenen: [], ziekTeRegistreren: [], verwachtingsCheck: [],
};
/** Vier die verdwenen en drie nieuwe. De server zet elke lijst op naam. Hier staan ze met opzet door elkaar, niet op voornaam,
 *  niet op familienaam en niet op dag: zo valt het op als het scherm zelf een volgorde kiest. */
const VERDWENEN = [
  { naam: 'Noor Voorbeeld', laatste: '2026-12-31' },
  { naam: 'Kato-Marie Voorbeeld-Van den Proefhuis', laatste: '2026-08-05' },
  { naam: "Zoë 't Voorbeeld", laatste: '2026-12-18' },
  { naam: 'Bas Voorbeeld', laatste: '2026-12-20' },
];
const NIEUW = ['Mila Nieuweling', 'Wout Zonet', 'Ada Nieuweling'];
/** Wat er elders over dezelfde mensen staat: een account, aan of uit of met de naam andersom, een latere dienst, verlof. Het vak
 *  kijkt daar niet naar: de server rekende alles uit. */
const account = (id: string, name: string, isActive: boolean): User => ({ id, name, isActive, role: 'chauffeur', employeeId: id });
const ACCOUNTS = [
  account('c1', 'Noor Voorbeeld', false), account('c2', 'Bas Voorbeeld', true), account('c3', "'t Voorbeeld Zoë", true),
  account('c4', 'Ada Nieuweling', true), account('c5', 'Wout Zonet', false),
];
const dienst = (driverId: string, date: string): Shift => ({ id: `s-${driverId}`, date, startTime: '05:00', endTime: '13:00', line: '2101', busNumber: '', loopnr: '', driverId });
const ROOSTER = [dienst('c2', '2026-12-29'), dienst('c4', '2027-02-01')];
const SINDS_IMPORT = { lastImport: null, approvedLeave: [{ id: 'v1', userName: 'Bas Voorbeeld', startDate: '2027-01-04', endDate: '2027-01-08', type: 'verlof' }], approvedSwaps: [] };
/** En in het voorbeeld zelf, zoals in het echt: er staat al planning, een kolom valt op, en er verandert iets voor iemand. */
const ELDERS: Antwoord = {
  replacedExistingDays: 31, parserWaarschuwingen: ['Kolom Z van Noor Voorbeeld'], codeWijzigingen: [],
  perDriver: NIEUW.map((driverName, i) => ({ driverName, driverId: `p${i}`, daysWithCode: 3, shiftsGenerated: 3, servicesMatched: 3, absences: 0, servicesWithoutSegments: 0 })),
  plan: { totaal: { chauffeurs: 1, dagen: 1, erbij: 0, weg: 0, gewijzigd: 1 }, chauffeurs: [{ id: 'c2', naam: 'Bas Voorbeeld', dagen: [{ dag: '2027-01-12', soort: 'gewijzigd', was: ['2101'], wordt: ['2102'] }] }] },
};
const VERDWENEN_REGEL = ['Niet meer in dit bestand:', 'Noor Voorbeeld · t/m 31/12/2026', 'Kato-Marie Voorbeeld-Van den Proefhuis · t/m 05/08/2026', "Zoë 't Voorbeeld · t/m 18/12/2026", 'Bas Voorbeeld · t/m 20/12/2026'];
const NIEUW_REGEL = ['Nieuw in dit bestand:', ...NIEUW];
const TITEL = 'Chauffeurs veranderd t.o.v. de vorige planning';
const UITLEG = 'Klopt dit met de realiteit (vertrokken of nieuwe collega), dan is er niets aan de hand, staat hier iemand die nog gewoon rijdt, controleer dan zijn kolom in de Excel.';
const ALLES = [TITEL, '7', UITLEG, ...VERDWENEN_REGEL, ...NIEUW_REGEL];

/** De voorbeelden die het scherm vroeg, in volgorde. Elk antwoord geeft de test zelf, ook te laat of in een andere volgorde. */
let vragen: { bestand: string; periode: { van: string; tot: string } | null; geef: (antwoord: Antwoord, status?: number) => Promise<void> }[] = [];
let imports: unknown[] = [];
let importAntwoord: () => Response | Promise<Response> = () => new Response('{}');
const fetchVal = vi.fn(() => { throw new Error('geen enkel onderdeel mag zelf iets versturen'); });
const klachten = vi.fn();

beforeEach(() => {
  vragen = [];
  imports = [];
  importAntwoord = () => new Response('{"importedDays":31,"generatedShifts":300}');
  vi.useFakeTimers({ now: new Date('2027-01-12T11:00:00Z'), toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.stubGlobal('fetch', fetchVal);
  vi.stubGlobal('CompressionStream', undefined);
  fetchVal.mockClear();
  klachten.mockClear();
  vi.spyOn(console, 'error').mockImplementation(klachten);
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation(async (pad: string, init: RequestInit = {}) => {
    const inhoud = init.body ? JSON.parse(String(init.body)) : null;
    if (pad === '/api/planning-matrix/import') { imports.push(inhoud); return importAntwoord(); }
    if (pad !== '/api/planning-matrix/preview') return new Response(JSON.stringify(SINDS_IMPORT));
    return new Promise<Response>((klaar) => {
      vragen.push({
        bestand: atob(inhoud.xlsxBase64),
        periode: inhoud.periode ?? null,
        geef: (antwoord, status = 200) => act(async () => {
          klaar(new Response(JSON.stringify(status === 200 ? { ...RUSTIG, ...antwoord } : antwoord), { status }));
          await vi.advanceTimersByTimeAsync(0);
        }),
      });
    });
  });
});
afterEach(async () => {
  cleanup();
  await vi.advanceTimersByTimeAsync(1000);
  expect(fetchVal).not.toHaveBeenCalled();
  // Ook een klacht van React valt hier op, bijvoorbeeld over een lijst zonder sleutels.
  expect(klachten.mock.calls).toEqual([]);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Een telefoon: alles wat naar een smal scherm vraagt, krijgt ja. */
const opTelefoon = () => vi.stubGlobal('matchMedia', (vraag: string) => ({ matches: /max-width/.test(vraag), media: vraag, addEventListener: () => undefined, removeEventListener: () => undefined }));
const teken = async ({ beheerder = true } = {}) => {
  render(<ManageSchedulesView shifts={ROOSTER} onSave={vi.fn()} users={ACCOUNTS} history={[]} canAdminOverride={beheerder} onNavigate={vi.fn()} onMatrixImported={async () => undefined} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
};
/** Kiest een Excel. De inhoud is de naam: zo is te zien welk bestand het scherm verstuurt. */
const kies = async (naam: string) => {
  const veld = document.querySelector('input[type="file"]')!;
  await act(async () => {
    fireEvent.change(veld, { target: { files: [{ name: naam, size: naam.length, arrayBuffer: async () => new TextEncoder().encode(naam).buffer }] } });
    await vi.advanceTimersByTimeAsync(0);
  });
  const vraag = vragen.at(-1)!;
  expect(vraag).toMatchObject({ bestand: naam, periode: null });
  return vraag;
};
/** Kiest een Excel en krijgt meteen het voorbeeld. */
const open = async (antwoord: Antwoord, naam = 'planning.xlsx') => (await kies(naam)).geef(antwoord);
const typ = async (veld: 'van' | 'tot', dag: string) => {
  const vak = document.getElementById(`import-periode-${veld}`)!;
  await act(async () => { fireEvent.focus(vak); fireEvent.change(vak, { target: { value: dag } }); fireEvent.blur(vak); });
};
/** Kiest een periode, met het einde eerst: zo kan ze ook opschuiven. Geeft de laatste vraag terug, die over precies deze dagen gaat. */
const kiesPeriode = async (van: string, tot: string) => {
  await typ('tot', tot);
  await typ('van', van);
  const iso = (dag: string) => dag.split('/').reverse().join('-');
  const vraag = vragen.at(-1)!;
  expect(vraag.periode).toEqual({ van: iso(van), tot: iso(tot) });
  return vraag;
};

const venster = () => document.querySelector('[role="dialog"]');
/** Een venster dat sluit, dooft eerst uit. */
const isGesloten = async () => {
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(venster()).toBeNull();
};
/** De gewone klassen om iets te verbergen, ook als dat alleen op een telefoon of op een computer is. */
const VERBERGT = /(^|:)(hidden|invisible|sr-only|opacity-0|h-0|max-h-0)$/;
/** Niet te zien, of overgeslagen door een schermlezer. */
const verborgen = (deel: Element | null): boolean => !!deel && deel !== venster()
  && ([...deel.classList].some((klasse) => VERBERGT.test(klasse)) || deel.matches('[aria-hidden="true"], [inert], [hidden]')
    || (deel as HTMLElement).style.opacity === '0' || (deel as HTMLElement).style.display === 'none' || verborgen(deel.parentElement));
/** Alle tekst in een vak, per onderdeel waar ze in staat. Wat niet te zien is, zegt dat erbij. */
const teksten = (vak: Element) => {
  const per = new Map<Element, string>(), loper = document.createTreeWalker(vak, NodeFilter.SHOW_TEXT);
  while (loper.nextNode()) per.set(loper.currentNode.parentElement!, (per.get(loper.currentNode.parentElement!) ?? '') + loper.currentNode.nodeValue);
  return [...per].map(([deel, tekst]) => (verborgen(deel) ? `(verborgen) ${tekst}` : tekst));
};
/** De inklapbare blokken in het venster, van boven naar onder. Een kalender klapt ook open, maar heeft geen titel. */
const blokken = () => [...venster()!.querySelectorAll('button[aria-expanded]')].filter((knop) => knop.querySelector('p')).map((knop) => ({
  knop, vak: knop.parentElement!, titel: knop.querySelector('p')!.textContent!, open: knop.getAttribute('aria-expanded') === 'true',
}));
const blok = (titel: string) => blokken().find((een) => een.titel === titel);
/** Alles wat er in het vak staat, te beginnen met de titel en de teller. Null als het er niet is. */
const lees = () => {
  const vak = blok(TITEL)?.vak;
  return vak ? teksten(vak) : null;
};
const importKnop = () => [...venster()!.querySelectorAll('button')].at(-1)!;
/** Een volledige tik: neerzetten, loslaten en klikken. */
const klik = async (deel: Element) => {
  await act(async () => {
    for (const wat of ['pointerDown', 'mouseDown', 'pointerUp', 'mouseUp', 'click'] as const) fireEvent[wat](deel);
    await vi.advanceTimersByTimeAsync(0);
  });
};
const klikOp = (naam: string) => {
  const knoppen = [...venster()!.querySelectorAll('button')].filter((knop) => knop.textContent === naam);
  expect(knoppen, naam).toHaveLength(1);
  return klik(knoppen[0]);
};
/** Zoals de bouwsteen zelf een etiket tekent: zo ligt de kleur vast zonder klassen over te schrijven. */
const etiket = (element: ReactElement) => {
  const plek = document.body.appendChild(document.createElement('div'));
  const { container, unmount } = render(element, { container: plek });
  const html = container.innerHTML;
  unmount();
  plek.remove();
  return html;
};

describe('Import, chauffeurs veranderd: wat er in het vak staat', () => {
  it.each([
    ['een beheerder', true, () => undefined],
    ['een planner op een telefoon', false, opTelefoon],
  ])('%s ziet wie er verdween met de laatste dag, en wie er nieuw is, in de volgorde van de server', async (_wie, beheerder, toestel) => {
    toestel();
    await teken({ beheerder });
    await open({ ...ELDERS, chauffeursVerdwenen: VERDWENEN, chauffeursNieuw: NIEUW });
    expect(lees()).toEqual(ALLES);
    expect(blok(TITEL)!.open).toBe(true);
  });

  it.each([
    ['alleen wie verdween', { chauffeursVerdwenen: VERDWENEN }, ['4', UITLEG, ...VERDWENEN_REGEL]],
    ['alleen wie nieuw is', { chauffeursNieuw: NIEUW }, ['3', UITLEG, ...NIEUW_REGEL]],
    ['één die verdween', { chauffeursVerdwenen: [VERDWENEN[3]] }, ['1', UITLEG, 'Niet meer in dit bestand:', 'Bas Voorbeeld · t/m 20/12/2026']],
    ['één nieuwe', { chauffeursNieuw: ['Ada Nieuweling'] }, ['1', UITLEG, 'Nieuw in dit bestand:', 'Ada Nieuweling']],
    ['nieuwe, naast iets dat geen lijst is', { chauffeursVerdwenen: 'Noor Voorbeeld', chauffeursNieuw: NIEUW }, ['3', UITLEG, ...NIEUW_REGEL]],
  ])('%s: dan staat alleen die regel er, en telt de teller alleen die', async (_naam, antwoord, inhoud) => {
    await teken();
    await open(antwoord);
    expect(lees()).toEqual([TITEL, ...inhoud]);
    expect(blok(TITEL)!.open).toBe(true);
  });

  it.each<[string, Antwoord]>([
    ['twee lege lijsten', {}],
    ['een server die ze nog niet geeft', { chauffeursVerdwenen: undefined, chauffeursNieuw: undefined }],
    ['iets dat geen lijst is', { chauffeursVerdwenen: { naam: 'Noor Voorbeeld' }, chauffeursNieuw: 'Ada Nieuweling' }],
  ])('%s: dan is er geen vak, ook niet tussen andere waarschuwingen', async (_naam, antwoord) => {
    await teken();
    await open({ parserWaarschuwingen: ['Kolom Z'], verwachtingsCheck: [{ dayType: 'schooldag', dagen: 3, nooitGereden: ['2101'], nietVerwacht: [] }], ...antwoord });
    expect(blokken().filter((een) => een.open).map((een) => een.titel)).toEqual(['Kolommen buiten de import', 'Dekking-verwachtingen wijken af']);
    expect(venster()!.textContent).not.toMatch(/Chauffeurs veranderd|in dit bestand|Klopt dit met de realiteit/);
  });

  it('alle namen staan er, ook als het er heel veel zijn', async () => {
    const verdwenen = Array.from({ length: 120 }, (_, i) => ({ naam: `Vertrokken ${(i * 7) % 120}`, laatste: '2026-12-31' }));
    const nieuw = Array.from({ length: 110 }, (_, i) => `Bijgekomen ${(i * 7) % 110}`);
    await teken();
    await open({ chauffeursVerdwenen: verdwenen, chauffeursNieuw: nieuw });
    expect(lees()).toEqual([TITEL, '230', UITLEG, 'Niet meer in dit bestand:', ...verdwenen.map((c) => `${c.naam} · t/m 31/12/2026`), 'Nieuw in dit bestand:', ...nieuw]);
  });

  it('de etiketten zijn amber voor wie verdween en stil groen voor wie nieuw is, in een vak zoals de andere waarschuwingen', async () => {
    await teken();
    await open({
      chauffeursVerdwenen: VERDWENEN, chauffeursNieuw: NIEUW, parserWaarschuwingen: ['Kolom Z'],
      perDriver: [{ driverName: 'Lies Voorbeeld', driverId: 'c9', daysWithCode: 3, shiftsGenerated: 3, servicesMatched: 3, absences: 0, servicesWithoutSegments: 0 }],
    });
    const { vak, knop } = blok(TITEL)!;
    const na = (kopje: string) => {
      const [begin, ...namen] = [...vak.querySelectorAll('span')].find((span) => span.textContent === kopje)!.parentElement!.children;
      expect(begin.textContent).toBe(kopje);
      return namen.map((naam) => naam.outerHTML);
    };
    expect(na('Niet meer in dit bestand:')).toEqual(VERDWENEN_REGEL.slice(1).map((tekst) => etiket(<Badge tone="amber" className="tabular-nums">{tekst}</Badge>)));
    expect(na('Nieuw in dit bestand:')).toEqual(NIEUW.map((naam) => etiket(<Badge tone="emerald" stil>{naam}</Badge>)));
    expect(knop.firstElementChild!.lastElementChild!.outerHTML).toBe(etiket(<Badge tone="amber" className="tabular-nums">7</Badge>));
    // De omlijning en de titel, naast een andere waarschuwing en naast een blok dat er geen is.
    const kleuren = (titel: string) => { const een = blok(titel)!; return [een.vak.className, een.knop.firstElementChild!.firstElementChild!.className]; };
    expect(kleuren(TITEL)).toEqual(kleuren('Kolommen buiten de import'));
    kleuren('Per chauffeur').forEach((klassen, i) => expect(klassen).not.toBe(kleuren(TITEL)[i]));
  });

  it('elke naam staat er één keer, en alleen op de titel tikken doet iets', async () => {
    await teken();
    await open({ chauffeursVerdwenen: VERDWENEN, chauffeursNieuw: NIEUW });
    // De rest van dit voorbeeld noemt niemand, dus telt het hele venster. Zo valt ook een naam op die ergens onzichtbaar staat.
    for (const naam of [...VERDWENEN.map((c) => c.naam), ...NIEUW]) expect(venster()!.innerHTML.split(naam)).toHaveLength(2);
    const { vak, knop } = blok(TITEL)!;
    expect([...vak.querySelectorAll('a, button, input, [role], [tabindex], [title], [aria-label]')]).toEqual([knop]);
    for (const deel of [...vak.querySelectorAll('p, div, span')].filter((een) => !knop.contains(een))) {
      await klik(deel);
      expect(lees()).toEqual(ALLES);
    }
  });
});

describe('Import, chauffeurs veranderd: samen met de rest van het venster', () => {
  const persoon = { driverId: 'c9', driverName: 'Lies Voorbeeld', date: '2027-01-12', serviceNumber: '2101', leaveStart: '2027-01-11', leaveEnd: '2027-01-15' };
  /** Zeven andere waarschuwingen tegelijk, zonder een die de import tegenhoudt. */
  const DE_REST: Antwoord = {
    gedeeldeCodediensten: [{ date: '2027-01-12', dienst: 'EEK', kolommen: ['Lies Voorbeeld', 'Tom Voorbeeld'], ruilen: [] }],
    verlofBijCodediensten: [{ ...persoon, serviceNumber: 'BUR' }],
    ruilenNietToepasbaar: [{ id: 'r1', van: 'Lies Voorbeeld', naar: 'Tom Voorbeeld', dienst: '2101', dag: '2027-01-12', been: 'aangeboden', dienstBij: ['Jan Voorbeeld'], handmatig: false }],
    parserWaarschuwingen: ['Kolom Z'],
    ziekTeRegistreren: [{ userId: 'c9', naam: 'Lies Voorbeeld', van: '2027-01-18', tot: '2027-01-19', dagen: 2 }],
    verwachtingsCheck: [{ dayType: 'schooldag', dagen: 3, nooitGereden: ['2101'], nietVerwacht: [] }],
    ziekteDiensten: [persoon],
  };

  it('staat na de kolommen buiten de import en voor de ziekte die nog te registreren is', async () => {
    await teken();
    await open({ ...DE_REST, chauffeursVerdwenen: VERDWENEN, chauffeursNieuw: NIEUW });
    expect(blokken().map((een) => een.titel)).toEqual([
      'Dezelfde code bij een ruil', 'Gepland verlof bij een codedienst', 'Doorgevoerde ruilen die niet in deze Excel passen', 'Kolommen buiten de import',
      TITEL,
      'Ziekte nog niet geregistreerd', 'Dekking-verwachtingen wijken af', 'Ziek gemelde chauffeurs in deze Excel', 'Codes en chauffeurs',
    ]);
    const { vak } = blok(TITEL)!;
    expect(vak.previousElementSibling).toBe(blok('Kolommen buiten de import')!.vak);
    expect(vak.nextElementSibling).toBe(blok('Ziekte nog niet geregistreerd')!.vak);
    expect(lees()).toEqual(ALLES);
  });

  it.each<[string, Antwoord]>([
    ['een onbekende code', { unknownCodes: ['XQ9'] }],
    ['een naam die niet herkend is', { unmatchedDrivers: ['Mila Nieuweling'] }],
    ['een dienst op goedgekeurd verlof', { verlofConflicts: [persoon] }],
    ['twee diensten op één dag', { dienstConflicten: [{ date: '2027-01-12', driverId: 'c9', driverName: 'Lies Voorbeeld', diensten: ['2101', '2102'], ruilen: [] }] }],
  ])('%s houdt de import tegen: de waarschuwing blijft staan, en de knop blijft dicht', async (_naam, blokkade) => {
    const antwoord = { ...blokkade, chauffeursVerdwenen: VERDWENEN, chauffeursNieuw: NIEUW };
    await teken();
    await open(antwoord);
    const nakijken = async () => {
      expect(lees()).toEqual(ALLES);
      expect(importKnop().textContent).toBe('Eerst fouten oplossen');
      expect(importKnop().disabled).toBe(true);
      await klik(importKnop());
      expect(imports).toEqual([]);
    };
    await nakijken();
    await (await kiesPeriode('01/01/2027', '31/01/2027')).geef(antwoord);
    await nakijken();
  });

  it('houdt zelf niets tegen: met een periode erbij vertrekt de import, en het vak blijft er tot het venster sluit', async () => {
    const antwoord = { ...ELDERS, chauffeursVerdwenen: VERDWENEN, chauffeursNieuw: NIEUW };
    await teken();
    await open(antwoord);
    expect(importKnop().textContent).toBe('Kies eerst de periode');
    await (await kiesPeriode('01/01/2027', '31/01/2027')).geef(antwoord);
    expect(venster()!.textContent).toContain('1 chauffeur, 1 dag verandert');
    expect(lees()).toEqual(ALLES);
    expect(importKnop().textContent).toBe('Vervang deze periode');
    expect(importKnop().disabled).toBe(false);
    let klaar!: (antwoord: Response) => void;
    importAntwoord = () => new Promise((geef) => { klaar = geef; });
    await klik(importKnop());
    expect(imports).toEqual([{ xlsxBase64: btoa('planning.xlsx'), filename: 'planning.xlsx', periode: { van: '2027-01-01', tot: '2027-01-31' } }]);
    expect(importKnop().textContent).toBe('Importeren…');
    expect(lees()).toEqual(ALLES);
    await act(async () => { klaar(new Response('{"importedDays":31,"generatedShifts":300}')); });
    await isGesloten();
  });

  it('lukt de import niet, dan blijft de waarschuwing staan, en de knop gaat pas dicht als de server weigert', async () => {
    const antwoord = { chauffeursVerdwenen: VERDWENEN, chauffeursNieuw: NIEUW };
    await teken();
    await open(antwoord);
    await (await kiesPeriode('01/01/2027', '31/01/2027')).geef(antwoord);
    importAntwoord = () => new Response('{"error":"Even niet bereikbaar."}', { status: 500 });
    await klik(importKnop());
    expect(lees()).toEqual(ALLES);
    expect(importKnop().textContent).toBe('Vervang deze periode');
    expect(importKnop().disabled).toBe(false);
    importAntwoord = () => new Response(JSON.stringify({ error: 'Er is intussen een ruil goedgekeurd.', blocked: true, dienstConflicten: [{ date: '2027-01-12', driverId: 'c9', driverName: 'Lies Voorbeeld', diensten: ['2101', '2102'], ruilen: [] }] }), { status: 400 });
    await klik(importKnop());
    expect(imports).toHaveLength(2);
    expect(importKnop().textContent).toBe('Eerst fouten oplossen');
    expect(importKnop().disabled).toBe(true);
    expect(lees()).toEqual(ALLES);
  });
});

describe('Import, chauffeurs veranderd: een andere periode of een ander bestand', () => {
  const JANUARI = [TITEL, '1', UITLEG, 'Nieuw in dit bestand:', 'Ada Nieuweling'];
  const FEBRUARI = [TITEL, '2', UITLEG, 'Niet meer in dit bestand:', 'Noor Voorbeeld · t/m 31/01/2027', 'Nieuw in dit bestand:', 'Wout Zonet'];
  const inJanuari = { chauffeursNieuw: ['Ada Nieuweling'] };
  const inFebruari = { chauffeursVerdwenen: [{ naam: 'Noor Voorbeeld', laatste: '2027-01-31' }], chauffeursNieuw: ['Wout Zonet'] };

  it('volgt het antwoord op elke periode: andere namen, een andere laatste dag, een andere teller, geen vak, en weer een vak', async () => {
    await teken();
    await open({ chauffeursVerdwenen: VERDWENEN, chauffeursNieuw: NIEUW });
    const januari = await kiesPeriode('01/01/2027', '31/01/2027');
    // Tot het antwoord er is, staat het vorige er nog.
    expect(lees()).toEqual(ALLES);
    await januari.geef(inJanuari);
    expect(lees()).toEqual(JANUARI);
    await (await kiesPeriode('01/02/2027', '28/02/2027')).geef(inFebruari);
    expect(lees()).toEqual(FEBRUARI);
    // Telkens evenveel namen: eerst andere mensen, dan dezelfde met een andere laatste dag, dan alleen een andere nieuwe collega.
    // De laatste periode is één dag, en in de laatste twee reed Bas zelf nog.
    for (const [van, tot, importedDays, laatste, dag, nieuw] of [
      ['08/02/2027', '28/02/2027', 21, '2027-02-05', '05/02/2027', 'Mila Nieuweling'],
      ['15/02/2027', '28/02/2027', 14, '2027-02-19', '19/02/2027', 'Mila Nieuweling'],
      ['19/02/2027', '19/02/2027', 1, '2027-02-19', '19/02/2027', 'Ada Nieuweling'],
    ] as const) {
      await (await kiesPeriode(van, tot)).geef({ importedDays, chauffeursVerdwenen: [{ naam: 'Bas Voorbeeld', laatste }], chauffeursNieuw: [nieuw] });
      expect(lees()).toEqual([TITEL, '2', UITLEG, 'Niet meer in dit bestand:', `Bas Voorbeeld · t/m ${dag}`, 'Nieuw in dit bestand:', nieuw]);
    }
    await (await kiesPeriode('01/03/2027', '31/03/2027')).geef({});
    expect(lees()).toBeNull();
    await (await kiesPeriode('15/03/2027', '31/03/2027')).geef(inJanuari);
    expect(lees()).toEqual(JANUARI);
    expect(blok(TITEL)!.open).toBe(true);
  });

  it('een laat antwoord op een vorige periode verandert niets meer, ook niet als het eerst binnenkomt', async () => {
    await teken();
    await open({ chauffeursVerdwenen: VERDWENEN });
    const januari = await kiesPeriode('01/01/2027', '31/01/2027');
    const februari = await kiesPeriode('01/02/2027', '28/02/2027');
    await februari.geef(inFebruari);
    expect(lees()).toEqual(FEBRUARI);
    await januari.geef(inJanuari);
    expect(lees()).toEqual(FEBRUARI);

    const maart = await kiesPeriode('01/03/2027', '31/03/2027');
    const eindeMaart = await kiesPeriode('15/03/2027', '31/03/2027');
    await maart.geef(inJanuari);
    expect(lees()).toEqual(FEBRUARI);
    await eindeMaart.geef({});
    expect(lees()).toBeNull();
  });

  it('lukt het voorbeeld van een periode niet, dan blijft het vorige staan tot het opnieuw berekend is', async () => {
    await teken();
    await open(inJanuari);
    await (await kiesPeriode('01/02/2027', '28/02/2027')).geef({ error: 'Even niet bereikbaar.' }, 500);
    expect(lees()).toEqual(JANUARI);
    expect(importKnop().disabled).toBe(true);
    await klikOp('Opnieuw berekenen');
    expect(vragen.at(-1)!.periode).toEqual({ van: '2027-02-01', tot: '2027-02-28' });
    await vragen.at(-1)!.geef(inFebruari);
    expect(lees()).toEqual(FEBRUARI);
  });

  it('wie het vak dichtklapt, houdt het dicht bij een andere periode die er ook een heeft, met de nieuwe inhoud erin', async () => {
    await teken();
    await open({ chauffeursVerdwenen: VERDWENEN, chauffeursNieuw: NIEUW });
    await klik(blok(TITEL)!.knop);
    const dicht = (regels: string[]) => [regels[0], regels[1], ...regels.slice(2).map((tekst) => `(verborgen) ${tekst}`)];
    expect(lees()).toEqual(dicht(ALLES));
    await (await kiesPeriode('01/02/2027', '28/02/2027')).geef(inFebruari);
    expect(blok(TITEL)!.open).toBe(false);
    expect(lees()).toEqual(dicht(FEBRUARI));
    await klik(blok(TITEL)!.knop);
    expect(lees()).toEqual(FEBRUARI);
  });

  it.each<[string, () => Promise<void>]>([
    ['Annuleren', () => klikOp('Annuleren')],
    ['Escape', () => act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); })],
  ])('een ander bestand na %s toont zijn eigen namen, en een laat antwoord over het vorige verandert niets', async (_naam, sluit) => {
    await teken();
    await open({ chauffeursVerdwenen: VERDWENEN, chauffeursNieuw: NIEUW }, 'eerste.xlsx');
    await klik(blok(TITEL)!.knop);
    const nogOnderweg = await kiesPeriode('01/01/2027', '31/01/2027');
    await sluit();
    await isGesloten();
    await open(inFebruari, 'tweede.xlsx');
    // Een nieuw voorbeeld begint weer open, ook als het vorige dichtgeklapt was.
    expect(lees()).toEqual(FEBRUARI);
    await nogOnderweg.geef(inJanuari);
    expect(lees()).toEqual(FEBRUARI);
    await sluit();
    await isGesloten();
    await open({}, 'derde.xlsx');
    expect(lees()).toBeNull();
  });
});
