import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { Shift, User } from '../../types';

/**
 * Het venster na het kiezen van een Excel in Beheer planning, via het echte scherm: komt elk getal, elke lijst, elke datum en
 * elke knop op zijn eigen plaats terecht? De cijfers en de namen verschillen van elkaar, zodat een verwisseling opvalt.
 * Wat er in het vak met de veranderde chauffeurs staat, zegt ManageSchedulesViewVeranderd.test.tsx. De inpakking en het venster
 * in een echte browser staan in e2e/planning-upload.spec.ts. Alles is verzonnen.
 */
const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }));
vi.mock('../../lib/api', async (echt) => ({ ...(await echt<typeof import('../../lib/api')>()), apiFetch: apiFetchMock }));

import { ManageSchedulesView } from './ManageSchedulesView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Antwoord = Record<string, unknown>;
/** Niets na te kijken. Het bestand loopt van januari tot en met maart. */
const RUSTIG: Antwoord = {
  importedDays: 90, detectedDrivers: 24, generatedShifts: 611, matchedServices: 599, skippedAbsences: 17,
  startDate: '2027-01-01', endDate: '2027-03-31', fileStartDate: '2027-01-01', fileEndDate: '2027-03-31',
  importedDates: [], existingStart: '2026-10-01', existingEnd: '2026-12-31', replacedExistingDays: 0, retainedDays: 92,
  dienstConflicten: [], gedeeldeCodediensten: [], verlofBijCodediensten: [], ruilenNietToepasbaar: [], codeWijzigingen: [],
  unknownCodes: [], unmatchedDrivers: [], verlofConflicts: [], ziekteDiensten: [], servicesWithoutSegments: [],
  perDriver: [], parserWaarschuwingen: [], chauffeursNieuw: [], chauffeursVerdwenen: [], ziekTeRegistreren: [], verwachtingsCheck: [],
  plan: { totaal: { chauffeurs: 0, dagen: 0, erbij: 0, weg: 0, gewijzigd: 0 }, chauffeurs: [] },
};
const verlof = (driverName: string, date: string, serviceNumber: string, leaveStart: string, leaveEnd: string) => ({ driverId: driverName, driverName, date, serviceNumber, leaveStart, leaveEnd });
const ziek = (userId: string | null, naam: string, van: string, tot: string, dagen: number) => ({ userId, naam, van, tot, dagen, actief: true });
/** Alles wat na te kijken valt, zonder iets dat de import tegenhoudt. */
const VOL: Antwoord = {
  ...RUSTIG,
  controleMelding: 'Kijk de uren van 7108 na.',
  gedeeldeCodediensten: [{ dienst: 'GAR', kolommen: ['Ada Garage', 'Bas Garage'], date: '2027-01-05', ruilen: [] }],
  verlofBijCodediensten: [{ driverId: 'a', driverName: 'Cis Bureau', date: '2027-01-06', serviceNumber: 'BUR' }, { driverId: 'b', driverName: 'Dora Bureau', date: '2027-01-07', serviceNumber: 'BUR' }],
  ruilenNietToepasbaar: [
    { id: 'r1', van: 'Emiel Gever', naar: 'Fien Ontvanger', dienst: '2101', dag: '2027-01-20', been: 'aangeboden', dienstBij: ['Gust Derde'], handmatig: true },
    { id: 'r1', van: 'Emiel Gever', naar: 'Fien Ontvanger', dienst: '2102', dag: '2027-01-21', been: 'terug', dienstBij: [], handmatig: false },
  ],
  parserWaarschuwingen: ['Kolom AB staat na "aantal"', 'Kolom AC staat na "aantal"', 'Kolom AD staat na "aantal"'],
  ziekTeRegistreren: [ziek('z1', 'Hanne Ziek', '2027-01-08', '2027-01-09', 2), ziek('z2', 'Ivo Ziek', '2027-01-10', '2027-01-10', 1)],
  verwachtingsCheck: [{ dayType: 'Schooldag', dagen: 14, nooitGereden: ['3301'], nietVerwacht: [{ code: '3302', dagen: 6 }] }],
  ziekteDiensten: Array.from({ length: 7 }, (_, i) => verlof(`Zieke ${i + 1}`, `2027-01-${11 + i}`, `41${i}0`, '2027-01-11', '2027-01-29')),
  servicesWithoutSegments: ['7108', '7109'],
  perDriver: [
    { driverId: 'p1', driverName: 'Jet Teller', daysWithCode: 31, servicesMatched: 21, shiftsGenerated: 0, absences: 4, servicesWithoutSegments: 3 },
    { driverId: 'p2', driverName: 'Kaat Teller', daysWithCode: 28, servicesMatched: 19, shiftsGenerated: 18, absences: 5, servicesWithoutSegments: 0 },
  ],
};
/** Wat de import tegenhoudt. */
const FOUTEN: Antwoord = {
  unknownCodes: ['XX1', 'XX2', 'XX3'], unmatchedDrivers: ['Leo Onbekend', 'Mia Onbekend'],
  verlofConflicts: Array.from({ length: 9 }, (_, i) => verlof(`Met verlof ${i + 1}`, `2027-01-${11 + i}`, `51${i}0`, '2027-01-11', '2027-01-22')),
};
const DUBBEL = { date: '2027-01-15', driverId: 'd1', driverName: 'Noor Dubbel', diensten: ['2103', '2104'], ruilen: [] };

const dienst = (id: string, date: string): Shift => ({ id, date, startTime: '05:00', endTime: '13:00', line: '2105', busNumber: '', loopnr: '', driverId: 'c1' });
/** Drie regels in januari, één in maart en twee in december. */
const ROOSTER = [dienst('a', '2027-01-02'), dienst('b', '2027-01-03'), dienst('c', '2027-01-31'), dienst('d', '2027-03-01'), dienst('e', '2026-12-30'), dienst('f', '2026-12-31')];
const ACCOUNTS: User[] = [{ id: 'c1', name: 'Test Chauffeur', role: 'chauffeur', isActive: true, employeeId: 'c1' }];

type Vraag = { pad: string; inhoud: Record<string, unknown>; geef: (antwoord: Antwoord, status?: number) => Promise<void> };
let vragen: Vraag[] = [];
let meldingen: string[] = [];
const vangMelding = (e: Event) => { meldingen.push((e as CustomEvent).detail.message); };
const fetchVal = vi.fn(() => { throw new Error('geen enkel onderdeel mag zelf iets versturen'); });
const klachten = vi.fn();

beforeEach(() => {
  vragen = [];
  meldingen = [];
  vi.useFakeTimers({ now: new Date('2027-01-12T11:00:00Z'), toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.stubGlobal('fetch', fetchVal);
  vi.stubGlobal('CompressionStream', undefined);
  fetchVal.mockClear();
  klachten.mockClear();
  vi.spyOn(console, 'error').mockImplementation(klachten);
  window.addEventListener('vhb-toast', vangMelding);
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation(async (pad: string, init: RequestInit = {}) => {
    if (pad === '/api/planning-matrix/changes-since-import') return new Response('{"lastImport":null,"approvedLeave":[],"approvedSwaps":[]}');
    return new Promise<Response>((klaar) => {
      vragen.push({ pad, inhoud: JSON.parse(String(init.body)), geef: (antwoord, status = 200) => act(async () => { klaar(new Response(JSON.stringify(antwoord), { status })); await vi.advanceTimersByTimeAsync(0); }) });
    });
  });
});
afterEach(async () => {
  cleanup();
  await vi.advanceTimersByTimeAsync(1000);
  expect(fetchVal).not.toHaveBeenCalled();
  expect(klachten.mock.calls).toEqual([]);
  window.removeEventListener('vhb-toast', vangMelding);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const venster = () => document.querySelector<HTMLElement>('[role="dialog"]');
const inhoud = () => venster()!.querySelector<HTMLElement>('.overflow-y-auto')!;
/** Alle tekst van boven naar onder, per onderdeel waar ze in staat. */
const teksten = (vak: Element) => {
  const per = new Map<Element, string>(), loper = document.createTreeWalker(vak, NodeFilter.SHOW_TEXT);
  while (loper.nextNode()) per.set(loper.currentNode.parentElement!, (per.get(loper.currentNode.parentElement!) ?? '') + loper.currentNode.nodeValue);
  return [...per.values()];
};
/** Een inklapbaar vak, op zijn titel: teller, open of dicht, en wat erin staat. */
const vakknop = (titel: string) => [...venster()!.querySelectorAll('button[aria-expanded]')].find((een) => teksten(een)[0] === titel)!;
const vak = (titel: string) => ({ open: vakknop(titel).getAttribute('aria-expanded') === 'true', tekst: teksten(vakknop(titel).parentElement!).slice(1) });
/** Een dicht vak heeft nog geen inhoud: die komt er bij de eerste keer openen. */
const klapOpen = async (titel: string) => { expect(vak(titel)).toMatchObject({ open: false, tekst: [expect.any(String)] }); await klik(vakknop(titel)); return vak(titel).tekst; };
const knop = (naam: string) => [...venster()!.querySelectorAll('button')].find((een) => een.textContent === naam) as HTMLButtonElement;
/** De knop die vervangt staat altijd rechts onderaan. */
const vervang = () => { const k = [...venster()!.querySelectorAll('button')].at(-1)!; return `${k.textContent}${k.disabled ? ' (uit)' : ''}`; };
const klik = (deel: Element) => act(async () => { fireEvent.click(deel); await vi.advanceTimersByTimeAsync(0); });
const wacht = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const veld = (welk: 'van' | 'tot') => document.getElementById(`import-periode-${welk}`) as HTMLInputElement;
const typ = (welk: 'van' | 'tot', dag: string) => act(async () => { fireEvent.focus(veld(welk)); fireEvent.change(veld(welk), { target: { value: dag } }); fireEvent.blur(veld(welk)); });
const staat = () => [...venster()!.querySelectorAll('[role="status"]')].map((een) => een.textContent);

/** Opent het scherm, kiest een Excel en geeft het voorbeeld. */
const open = async (antwoord: Antwoord, onMatrixImported = async () => undefined as void) => {
  const scherm = render(<ManageSchedulesView shifts={ROOSTER} onSave={vi.fn()} users={ACCOUNTS} history={[]} canAdminOverride onNavigate={vi.fn()} onMatrixImported={onMatrixImported} />);
  await act(async () => {
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [{ name: 'planning.xlsx', size: 3, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }] } });
    await vi.advanceTimersByTimeAsync(0);
  });
  await vragen.at(-1)!.geef(antwoord);
  return scherm;
};
/** Kiest de periode, met het einde eerst, en geeft het voorbeeld ervan. */
const kiesPeriode = async (van: string, tot: string, antwoord: Antwoord) => {
  await typ('tot', tot);
  await typ('van', van);
  await vragen.at(-1)!.geef(antwoord);
};

describe('Voorbeeld van een import: wat er staat', () => {
  it('elke waarschuwing staat in haar eigen vak, met haar eigen teller', async () => {
    await open(VOL);
    expect(vak('Dezelfde code bij een ruil')).toMatchObject({ open: true, tekst: expect.arrayContaining(['1']) });
    expect(vak('Dezelfde code bij een ruil').tekst.join(' ')).toMatch(/GAR.*Ada Garage.*Bas Garage/);
    expect(vak('Gepland verlof bij een codedienst')).toMatchObject({ open: true, tekst: expect.arrayContaining(['2']) });
    expect(vak('Gepland verlof bij een codedienst').tekst.join(' ')).toMatch(/Cis Bureau.*Dora Bureau/);
    expect(vak('Doorgevoerde ruilen die niet in deze Excel passen').tekst).toEqual([
      '2', expect.stringMatching(/^Goedgekeurd en doorgevoerd in het portaal/),
      'Emiel Gever naar Fien Ontvanger, dienst 2101 op 20/01/2027: komt bij Gust Derde te staan, niet bij Fien Ontvanger', ' · ingevoerd door de planner',
      'Fien Ontvanger naar Emiel Gever, terugdienst 2102 op 21/01/2027: komt bij niemand te staan, niet bij Emiel Gever',
    ]);
    expect(vak('Kolommen buiten de import')).toEqual({ open: true, tekst: ['3', 'Kolom AB staat na "aantal"', 'Kolom AC staat na "aantal"', 'Kolom AD staat na "aantal"'] });
    expect(vak('Dekking-verwachtingen wijken af').tekst.join(' ')).toMatch(/^1 .*Schooldag.*3301.*3302/);
    // Ziek gemeld en toch in de Excel: dicht, de eerste zes voluit.
    const zieken = await klapOpen('Ziek gemelde chauffeurs in deze Excel');
    expect(zieken.slice(0, 5)).toEqual(['7', expect.stringMatching(/^7 diensten staan op een chauffeur die ziek gemeld is\./), 'Zieke 1', ', 11/01/2027, dienst 4100', ' · ziek 11/01/2027 t/m 29/01/2027']);
    expect(zieken.slice(-4)).toEqual(['Zieke 6', ', 16/01/2027, dienst 4150', ' · ziek 11/01/2027 t/m 29/01/2027', '… en nog 1 meer.']);
    expect(vak('Services zonder geldige uren')).toMatchObject({ open: true, tekst: ['2', expect.stringMatching(/^Voor deze nummers/), '7108', '7109'] });
    expect(await klapOpen('Codes en chauffeurs')).toEqual(['0', 'Onbekende codes', '0', 'Geen onbekende codes.', 'Niet-gematchte chauffeurs', '0', 'Alle chauffeurs werden herkend.']);
    expect(await klapOpen('Per chauffeur')).toEqual([
      '2', expect.stringMatching(/^De kolom Codes telt/), 'Chauffeur', 'Dagen', 'Diensten', 'Shifts', 'Codes', 'Geen uren',
      'Jet Teller', '31', '21', '0', '4', '3', 'Kaat Teller', '28', '19', '18', '5', '—',
    ]);
  });

  it('de vakken staan altijd in dezelfde volgorde', async () => {
    await open({ ...VOL, ...FOUTEN, chauffeursNieuw: ['Olga Nieuw'], dienstConflicten: [DUBBEL] });
    const tekst = inhoud().textContent!;
    const volgorde = ['Import geblokkeerd', 'Noor Dubbel', 'Kijk de uren van 7108 na.', 'Dezelfde code bij een ruil', 'Gepland verlof bij een codedienst', 'Conflict met goedgekeurd verlof',
      'Doorgevoerde ruilen die niet', 'Kolommen buiten de import', 'Chauffeurs veranderd', 'Ziekte nog niet geregistreerd', 'Dekking-verwachtingen', 'Ziek gemelde chauffeurs',
      'Roosterregels', 'Importperiode', 'Impact op actieve planning', 'Wat wordt overschreven', 'Codes en chauffeurs', 'Services zonder geldige uren', 'Per chauffeur'].map((wat) => tekst.indexOf(wat));
    expect(volgorde.every((plaats) => plaats >= 0)).toBe(true);
    expect(volgorde).toEqual([...volgorde].sort((a, b) => a - b));
    // Een import die tegengehouden wordt, toont geen plan.
    expect(tekst).not.toContain('Wat verandert voor de chauffeurs');
  });

  it.each<[string, Antwoord, string, RegExp, string]>([
    ['niets na te kijken', RUSTIG, 'Klaar voor import', /^Geen onbekende codes/, 'Kies eerst de periode (uit)'],
    ['iets na te kijken', VOL, 'Controle nodig vóór import', /^Bekijk de waarschuwingen/, 'Kies eerst de periode (uit)'],
    ['een onbekende code', { ...VOL, unknownCodes: ['XX1'] }, 'Import geblokkeerd', /^Los eerst de onbekende codes/, 'Eerst fouten oplossen (uit)'],
    ['een onbekende naam', { ...VOL, unmatchedDrivers: ['Leo Onbekend'] }, 'Import geblokkeerd', /^Los eerst de onbekende codes/, 'Eerst fouten oplossen (uit)'],
    ['een dienst op goedgekeurd verlof', { ...VOL, verlofConflicts: [verlof('Met verlof', '2027-01-11', '5100', '2027-01-11', '2027-01-22')] }, 'Import geblokkeerd', /^Los eerst de onbekende codes/, 'Eerst fouten oplossen (uit)'],
    ['een dubbele dienst', { ...VOL, dienstConflicten: [DUBBEL] }, 'Import geblokkeerd', /^Een chauffeur mag per dag maar één dienstnummer hebben/, 'Eerst fouten oplossen (uit)'],
  ])('het oordeel bovenaan bij %s', async (_naam, antwoord, oordeel, uitleg, rechts) => {
    await open(antwoord);
    expect(teksten(inhoud()).slice(0, 2)).toEqual([oordeel, expect.stringMatching(uitleg)]);
    // Alleen een dubbele dienst zet de chauffeur erbij die ze twee keer heeft.
    expect(inhoud().textContent!.includes('Noor Dubbel')).toBe(antwoord.dienstConflicten !== RUSTIG.dienstConflicten);
    expect(vervang()).toBe(rechts);
  });

  it.each(['controleMelding', 'servicesWithoutSegments', 'gedeeldeCodediensten', 'ruilenNietToepasbaar', 'verlofBijCodediensten', 'ziekteDiensten'])('alleen %s is al genoeg om eerst na te kijken', async (wat) => {
    await open({ ...RUSTIG, [wat]: VOL[wat] });
    expect(teksten(inhoud())[0]).toBe('Controle nodig vóór import');
  });

  it('wat de import tegenhoudt, staat er met naam, dag en reden', async () => {
    await open({ ...RUSTIG, ...FOUTEN });
    expect(vak('Codes en chauffeurs')).toEqual({ open: true, tekst: ['5', 'Onbekende codes', '3', 'XX1', 'XX2', 'XX3', 'Niet-gematchte chauffeurs', '2', 'Leo Onbekend', 'Mia Onbekend'] });
    const tekst = inhoud().textContent!;
    expect(tekst).toContain('De Excel zet 9 diensten op een chauffeur die voor die dag al goedgekeurd verlof heeft.');
    expect(tekst).toContain('Met verlof 8, 18/01/2027, dienst 5170 · verlof 11/01/2027 t/m 22/01/2027… en nog 1 meer.');
    expect(tekst).not.toContain('Met verlof 9');
  });
});

describe('Voorbeeld van een import: de periode en wat ze vervangt', () => {
  const JANUARI: Antwoord = { ...RUSTIG, importedDays: 31, generatedShifts: 208, startDate: '2027-01-01', endDate: '2027-01-31', retainedDays: 61 };

  it('eerst gaan de cijfers over het hele bestand, na het kiezen over de gekozen dagen', async () => {
    await open(RUSTIG);
    const cijfers = () => teksten(inhoud()).join('|');
    expect(cijfers()).toContain('Dagen|90|Chauffeurs|24|Roosterregels|611|Afwezigheden|17|Importperiode');
    expect(cijfers()).toContain('Het bestand loopt van 01/01/2027 t/m 31/03/2027.');
    expect(cijfers()).toContain('|4| bestaande roosterregels geraakt|6 actieve regels in totaal; 611 nieuwe komen binnen, 2 buiten het bereik blijven ongewijzigd.|');
    expect(cijfers()).toContain('4 bestaande roosterregels binnen het importbereik worden vervangen door 611 nieuw opgebouwde roosterregels. Alles buiten het bereik blijft staan.|Actief: 01/10/2026 t/m 31/12/2026');
    expect(staat()[0]).toMatch(/^Nog geen periode gekozen\..*De cijfers op dit scherm gelden tot dan voor het hele bestand\.$/);
    expect([veld('van').value, veld('tot').value]).toEqual(['', '']);

    await typ('tot', '31/01/2027');
    await typ('van', '01/01/2027');
    // Zolang het nieuwe voorbeeld onderweg is, kan er niets vertrekken.
    expect(cijfers()).toContain('Importperiode|Bijwerken…');
    expect(staat()).toContain('Het voorbeeld voor deze periode wordt berekend…');
    expect(staat()).toContain('Het verschil per chauffeur wordt opnieuw berekend…');
    expect(vervang()).toBe('Vervang deze periode (uit)');
    await vragen.at(-1)!.geef(JANUARI);
    expect(cijfers()).not.toContain('Bijwerken…');
    expect(cijfers()).toContain('31 dagen geselecteerd. Alleen dit bereik wordt vervangen, 61 bestaande dagen erbuiten blijven staan.');
    expect(cijfers()).toContain('|3| bestaande roosterregels geraakt|6 actieve regels in totaal; 208 nieuwe komen binnen, 3 buiten het bereik blijven ongewijzigd.|');
    expect(staat()).toEqual(['Geen wijzigingen in de diensten met uren.', 'Geen wijzigingen in de codediensten.']);
    expect(vervang()).toBe('Vervang deze periode');
    expect([veld('van').value, veld('tot').value]).toEqual(['01/01/2027', '31/01/2027']);

    // Een leeggemaakt veld: de cijfers zijn nog die van januari, en dat staat er.
    await typ('van', '');
    expect(staat()[0]).toMatch(/gelden tot dan voor 01\/01\/2027 t\/m 31\/01\/2027\.$/);
    expect(vervang()).toBe('Kies eerst de periode (uit)');
  });

  it('een dienst op de eerste of op de laatste dag telt mee', async () => {
    await open({ ...RUSTIG, startDate: '2027-01-02', endDate: '2027-03-01' });
    expect(teksten(inhoud()).join('|')).toContain('|4| bestaande roosterregels geraakt|6 actieve regels in totaal; 611 nieuwe komen binnen, 2 buiten het bereik blijven ongewijzigd.|');
  });

  it('komt er intussen een regel bij in de planning, dan telt die meteen mee', async () => {
    const scherm = await open(RUSTIG);
    expect(teksten(inhoud()).join('|')).toContain('|4| bestaande roosterregels geraakt|6 actieve regels in totaal;');
    await act(async () => { scherm.rerender(<ManageSchedulesView shifts={[...ROOSTER, dienst('g', '2027-02-01')]} onSave={vi.fn()} users={ACCOUNTS} history={[]} canAdminOverride onNavigate={vi.fn()} onMatrixImported={async () => undefined} />); });
    expect(teksten(inhoud()).join('|')).toContain('|5| bestaande roosterregels geraakt|7 actieve regels in totaal;');
  });

  it('wie het hele bestand kiest, kan ook verder als het herberekenen niet lukt: het voorbeeld ging daar al over', async () => {
    await open(RUSTIG);
    await typ('tot', '31/03/2027');
    await typ('van', '01/01/2027');
    expect(vervang()).toBe('Vervang deze periode (uit)');
    await vragen.at(-1)!.geef({ error: 'Even niet.' }, 500);
    expect(vervang()).toBe('Vervang deze periode');
  });

  it('een codedienst die verandert, staat er met wie ze nu heeft en wie na de import, alleen binnen de gekozen dagen', async () => {
    const wijziging = (dag: string) => ({ dag, code: 'GAR', nu: ['Ada Garage'], straks: ['Bas Garage'] });
    const codediensten = () => teksten(venster()!.querySelector('section[aria-label="Codediensten"]')!);
    await open(RUSTIG);
    await kiesPeriode('01/01/2027', '31/01/2027', { ...JANUARI, codeWijzigingen: [wijziging('2027-01-14')] });
    expect(codediensten()).toEqual(['Codediensten', expect.stringMatching(/^Alle chauffeurs per gewijzigde code/), '14/01/2027 · GAR · Verdeling gewijzigd', 'Nu', 'Ada Garage', 'Na import', 'Bas Garage']);
    // Een dag na of voor de periode: dan is het antwoord niet te vertrouwen, en dat staat er.
    for (const [tot, dag] of [['15/01/2027', '2027-01-16'], ['20/01/2027', '2026-12-31']]) {
      await typ('tot', tot);
      await vragen.at(-1)!.geef({ ...JANUARI, codeWijzigingen: [wijziging(dag)] });
      expect(codediensten()).toEqual(['Codediensten', expect.stringMatching(/^De codediensten konden niet vergeleken worden\./)]);
    }
  });

  it('het bestand begrenst elk datumveld, en staan de datums omgekeerd, dan vertrekt er niets en zegt het scherm waarom', async () => {
    await open(RUSTIG);
    /** De reden onder het veld, en welke periode er vertrekt. */
    const vraagt = async (welk: 'van' | 'tot', dag: string) => {
      const voor = vragen.length;
      await typ(welk, dag);
      return [venster()!.querySelector('[role="alert"]')?.textContent ?? 'goed', ...vragen.slice(voor).map((v) => v.inhoud.periode)];
    };
    expect(await vraagt('van', '31/12/2026')).toEqual(['Vroegst 01/01/2027.']);
    expect(await vraagt('van', '')).toEqual(['goed']);
    expect(await vraagt('tot', '01/04/2027')).toEqual(['Uiterlijk 31/03/2027.']);
    expect(await vraagt('tot', '20/02/2027')).toEqual(['goed']);
    const omgekeerd = () => { expect([staat()[0], vervang()]).toEqual([expect.stringMatching(/^Van ligt na Tot en met: zo wordt er niets geïmporteerd\. Pas een van de twee aan\./), 'Kies eerst de periode (uit)']); };
    // Van mag niet na Tot en met.
    expect(await vraagt('van', '21/02/2027')).toEqual(['goed']);
    omgekeerd();
    expect(await vraagt('van', '10/02/2027')).toEqual(['goed', { van: '2027-02-10', tot: '2027-02-20' }]);
    // En Tot en met niet voor Van.
    expect(await vraagt('tot', '09/02/2027')).toEqual(['goed']);
    omgekeerd();
    expect(await vraagt('tot', '28/02/2027')).toEqual(['goed', { van: '2027-02-10', tot: '2027-02-28' }]);
  });

  it('lukt de berekening niet, dan vraagt Opnieuw berekenen precies dezelfde periode', async () => {
    await open(RUSTIG);
    await kiesPeriode('01/01/2027', '31/01/2027', { error: 'Even niet.' });
    await typ('tot', '15/01/2027');
    await vragen.at(-1)!.geef({ error: 'Even niet.' }, 500);
    // Er staat dan geen verschil per chauffeur of per code: dat zou nog dat van een andere periode zijn.
    expect(staat()).toEqual(['Het voorbeeld voor deze periode is niet berekend. Tot dan wordt er niets geïmporteerd.', 'Het verschil per chauffeur kon niet berekend worden.']);
    expect(vervang()).toBe('Vervang deze periode (uit)');
    await klik(knop('Opnieuw berekenen'));
    expect(vragen.at(-1)!.inhoud.periode).toEqual({ van: '2027-01-01', tot: '2027-01-15' });
    await vragen.at(-1)!.geef(JANUARI);
    expect(vervang()).toBe('Vervang deze periode');
  });

  it.each<[string, Antwoord, string]>([
    ['na', { existingStart: '2026-10-01', existingEnd: '2026-12-20' }, 'Tussen 20/12/2026 en 01/01/2027 vallen 11 dagen zonder planning.'],
    ['voor', { existingStart: '2027-04-02', existingEnd: '2027-06-30' }, 'Tussen 31/03/2027 en 02/04/2027 valt 1 dag zonder planning.'],
  ])('sluit het bestand niet aan (%s de bestaande planning), dan staan de dagen ertussen er', async (_waar, extra, zin) => {
    await open({ ...RUSTIG, ...extra });
    expect(inhoud().textContent).toContain(`De periodes sluiten niet aan${zin}`);
  });

  it('sluit het bestand wel aan, dan staat dat vak er niet', async () => {
    await open(RUSTIG);
    expect(inhoud().textContent).not.toContain('De periodes sluiten niet aan');
  });
});

describe('Voorbeeld van een import: de knoppen', () => {
  it('ziekte registreren: alleen de gekozen rij is bezig, de andere wacht, en alleen de geregistreerde krijgt haar vinkje', async () => {
    await open(VOL);
    const rijen = () => [...venster()!.querySelectorAll('li')].filter((rij) => /Hanne Ziek|Ivo Ziek/.test(rij.textContent!)).map((rij) => { const k = rij.querySelector('button'); return k ? `${k.textContent}${k.disabled ? ' (uit)' : ''}` : rij.lastElementChild!.textContent; });
    expect(vak('Ziekte nog niet geregistreerd')).toMatchObject({ open: true, tekst: expect.arrayContaining(['2']) });
    expect(rijen()).toEqual(['Registreer ziekte', 'Registreer ziekte']);
    await klik([...venster()!.querySelectorAll('button')].filter((een) => een.textContent === 'Registreer ziekte')[1]);
    expect(rijen()).toEqual(['Registreer ziekte (uit)', 'Bezig… (uit)']);
    expect(vragen.at(-1)).toMatchObject({ pad: '/api/leave/sick-report', inhoud: { userId: 'z2', startDate: '2027-01-10', endDate: '2027-01-10' } });
    await vragen.at(-1)!.geef({ success: true });
    expect(rijen()).toEqual(['Registreer ziekte', 'Geregistreerd']);
  });

  it('Escape sluit alleen het venster, Annuleren laat het bestand los', async () => {
    const geladen = () => [...document.querySelectorAll('span')].some((een) => een.textContent === 'Geladen: planning.xlsx');
    await open(RUSTIG);
    await act(async () => { fireEvent.keyDown(document.body, { key: 'Escape' }); });
    await wacht(1000);
    expect([venster(), geladen()]).toEqual([null, true]);
    cleanup();
    await open(RUSTIG);
    await typ('tot', '31/01/2027');
    await typ('van', '01/01/2027');
    const onderweg = vragen.at(-1)!;
    await klik(knop('Annuleren'));
    await wacht(1000);
    expect([venster(), geladen()]).toEqual([null, false]);
    // Het voorbeeld dat nog onderweg was, hoort bij het losgelaten bestand: mislukt het alsnog, dan zegt niemand daar nog iets over.
    await onderweg.geef({ error: 'Te laat.' }, 500);
    expect([venster(), meldingen]).toEqual([null, []]);
  });

  it('tijdens de import staan de velden en de knop uit, en daarna sluit het venster', async () => {
    const klaar = vi.fn(async () => undefined);
    await open(RUSTIG, klaar);
    await kiesPeriode('01/01/2027', '31/01/2027', RUSTIG);
    await klik(knop('Vervang deze periode'));
    expect(vervang()).toBe('Importeren… (uit)');
    expect([veld('van').disabled, veld('tot').disabled]).toEqual([true, true]);
    expect(vragen.at(-1)).toMatchObject({ pad: '/api/planning-matrix/import', inhoud: { filename: 'planning.xlsx', periode: { van: '2027-01-01', tot: '2027-01-31' } } });
    await vragen.at(-1)!.geef({ startDate: '2027-01-01', endDate: '2027-01-31', importedDays: 31, generatedShifts: 208 });
    await wacht(1000);
    expect(venster()).toBeNull();
    expect(klaar).toHaveBeenCalledTimes(1);
    expect(meldingen).toEqual(['Matrixplanning geïmporteerd: 31 dagen (01/01/2027 t/m 31/01/2027 vervangen), 208 roosterregels opgebouwd.']);
  });

  it('weigert de server bij het bevestigen, dan schuift het venster naar boven, met de reden erbij', async () => {
    await open(RUSTIG);
    await kiesPeriode('01/01/2027', '31/01/2027', RUSTIG);
    inhoud().scrollTop = 240;
    await klik(knop('Vervang deze periode'));
    await vragen.at(-1)!.geef({ error: 'Import geblokkeerd.', blocked: true, dienstConflicten: [DUBBEL], gedeeldeCodediensten: [] }, 400);
    expect(inhoud().scrollTop).toBe(0);
    expect(teksten(inhoud()).slice(0, 3)).toEqual(['Import geblokkeerd', 'Een chauffeur mag per dag maar één dienstnummer hebben. Bij een gesplitste dienst moet elk tijdvak verschillend zijn.', 'Noor Dubbel · 15/01/2027']);
    expect(vervang()).toBe('Eerst fouten oplossen (uit)');
  });
});
