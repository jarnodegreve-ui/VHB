import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { Shift, User } from '../../types';

/**
 * Een planning inlezen in Beheer planning, van het bestand tot de melding erna, via het echte scherm: welk verzoek vertrekt er,
 * met welke inhoud, in welke volgorde, en wat zegt het scherm als het lukt of als de server weigert? Wat er in het venster staat,
 * zegt ManageSchedulesViewVoorbeeld.test.tsx. De inpakking in een echte browser staat in e2e/planning-upload.spec.ts. Alles is
 * verzonnen.
 */
const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }));
vi.mock('../../lib/api', async (echt) => ({ ...(await echt<typeof import('../../lib/api')>()), apiFetch: apiFetchMock }));

import { ManageSchedulesView } from './ManageSchedulesView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Antwoord = Record<string, unknown>;
const VOORBEELD: Antwoord = {
  importedDays: 90, detectedDrivers: 24, generatedShifts: 611, startDate: '2027-01-01', endDate: '2027-03-31', fileStartDate: '2027-01-01', fileEndDate: '2027-03-31',
  plan: { totaal: { chauffeurs: 0, dagen: 0, erbij: 0, weg: 0, gewijzigd: 0 }, chauffeurs: [] }, codeWijzigingen: [],
};
const JANUARI: Antwoord = { ...VOORBEELD, importedDays: 31, generatedShifts: 208, endDate: '2027-01-31' };
const GELUKT: Antwoord = { success: true, importedDays: 31, generatedShifts: 208, startDate: '2027-01-01', endDate: '2027-01-31' };
const ZIEK = (userId: string | null, naam: string, van: string, tot: string) => ({ userId, naam, van, tot, dagen: 1, actief: true });
/** Een vaste, smalle spatie tussen getal en eenheid. */
const MB = String.fromCharCode(0x202f) + 'MB';

/** Alles wat er gebeurt, in volgorde: elk verzoek met zijn letterlijke inhoud, en elke keer dat de app moet verversen. */
let verloop: string[] = [];
type Vraag = { geef: (antwoord: Antwoord | string, status?: number) => Promise<void>; faal: (fout: Error) => Promise<void> };
let vragen: Vraag[] = [];
let meldingen: Array<{ message: string; tone: string; opties?: unknown; action?: { label: string; run: () => void } }> = [];
const vangMelding = (e: Event) => { meldingen.push((e as CustomEvent).detail); };
const klachten = vi.fn();
const beurt = (doe: () => void) => act(async () => { doe(); await vi.advanceTimersByTimeAsync(0); });

beforeEach(() => {
  verloop = [];
  vragen = [];
  meldingen = [];
  vi.useFakeTimers({ now: new Date('2027-01-12T11:00:00Z'), toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('geen enkel onderdeel mag zelf iets versturen'); }));
  vi.stubGlobal('CompressionStream', undefined);
  klachten.mockClear();
  vi.spyOn(console, 'error').mockImplementation(klachten);
  window.addEventListener('vhb-toast', vangMelding);
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation((pad: string, init?: RequestInit) => {
    verloop.push(init ? `${init.method} ${pad} ${init.body}` : `GET ${pad}`);
    if (pad === '/api/planning-matrix/changes-since-import') return Promise.resolve(new Response('{"lastImport":null,"approvedLeave":[],"approvedSwaps":[]}'));
    return new Promise<Response>((klaar, mislukt) => {
      vragen.push({ geef: (antwoord, status = 200) => beurt(() => klaar(new Response(typeof antwoord === 'string' ? antwoord : JSON.stringify(antwoord), { status }))), faal: (fout) => beurt(() => mislukt(fout)) });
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

const SINDS = 'GET /api/planning-matrix/changes-since-import';
const voorbeeld = (extra = '', bestand = 'AQID') => `POST /api/planning-matrix/preview {"xlsxBase64":"${bestand}"${extra}}`;
const PERIODE = ',"periode":{"van":"2027-01-01","tot":"2027-01-31"}';
const IMPORT = `POST /api/planning-matrix/import {"xlsxBase64":"AQID","filename":"planning.xlsx"${PERIODE}}`;

const venster = () => document.querySelector<HTMLElement>('[role="dialog"]');
const knop = (naam: string) => [...venster()!.querySelectorAll('button')].find((een) => een.textContent === naam) as HTMLButtonElement;
const veld = (welk: 'van' | 'tot') => document.getElementById(`import-periode-${welk}`) as HTMLInputElement;
const typ = (welk: 'van' | 'tot', dag: string) => beurt(() => { fireEvent.focus(veld(welk)); fireEvent.change(veld(welk), { target: { value: dag } }); fireEvent.blur(veld(welk)); });
const uploadknop = () => document.querySelector('input[type="file"]')!.closest('label')!.textContent;
const cijfers = () => venster()!.querySelector('.overflow-y-auto')!.textContent!;
const wacht = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const laatste = () => vragen.at(-1)!;

const ROOSTER: Shift[] = [{ id: 'a', date: '2027-01-02', startTime: '05:00', endTime: '13:00', line: '2105', busNumber: '', loopnr: '', driverId: 'c1' }];
const ACCOUNTS: User[] = [{ id: 'c1', name: 'Test Chauffeur', role: 'chauffeur', isActive: true, employeeId: 'c1' }];
const toon = (onMatrixImported: () => Promise<void> = async () => { verloop.push('app ververst'); }) =>
  beurt(() => { render(<ManageSchedulesView shifts={ROOSTER} onSave={vi.fn()} users={ACCOUNTS} history={[]} canAdminOverride onNavigate={vi.fn()} onMatrixImported={onMatrixImported} />); });
const kies = (name = 'planning.xlsx', bytes = [1, 2, 3]) => beurt(() => {
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [{ name, size: bytes.length, arrayBuffer: async () => new Uint8Array(bytes).buffer }] } });
});
/** Tot en met het voorbeeld van januari: de knop die vervangt staat aan. */
const klaarVoorImport = async (onMatrixImported?: () => Promise<void>) => {
  await toon(onMatrixImported);
  await kies();
  await laatste().geef(VOORBEELD);
  await typ('tot', '31/01/2027');
  await typ('van', '01/01/2027');
  await laatste().geef(JANUARI);
};
const bevestig = () => beurt(() => { fireEvent.click(knop('Vervang deze periode')); });

describe('Een planning inlezen: wat er naar de server gaat', () => {
  it('eerst twee keer een voorbeeld, dan één import met hetzelfde bestand, en pas na het antwoord ververst de app', async () => {
    let ververst: () => void = () => undefined;
    await klaarVoorImport(() => { verloop.push(`app ververst na ${meldingen.length} melding`); return new Promise<void>((klaar) => { ververst = klaar; }); });
    expect(verloop).toEqual([SINDS, voorbeeld(), voorbeeld(PERIODE)]);
    const vervang = knop('Vervang deze periode');
    await beurt(() => { fireEvent.click(vervang); });
    // Een tweede tik tijdens het vervangen verstuurt niets.
    await beurt(() => { fireEvent.click(vervang); });
    expect(verloop.slice(3)).toEqual([IMPORT]);
    expect([uploadknop(), venster() !== null]).toEqual(['Importeren…', true]);
    await laatste().geef(GELUKT);
    await wacht(1000);
    // Het venster is dicht, maar het scherm blijft bezig tot de app haar gegevens heeft.
    expect([venster(), uploadknop(), document.body.textContent!.includes('Geladen:')]).toEqual([null, 'Importeren…', false]);
    expect(verloop.slice(4)).toEqual(['app ververst na 1 melding']);
    await beurt(() => ververst());
    expect(verloop.slice(4)).toEqual(['app ververst na 1 melding', SINDS]);
    expect(uploadknop()).toBe('Excel-matrix uploaden');
  });

  it('zonder bestand, en zonder een volledige periode, vertrekt er niets', async () => {
    await toon();
    await beurt(() => { fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [] } }); });
    expect([verloop, uploadknop()]).toEqual([[SINDS], 'Excel-matrix uploaden']);
    await kies();
    await laatste().geef(VOORBEELD);
    await typ('tot', '31/01/2027');
    expect(verloop).toEqual([SINDS, voorbeeld()]);
    expect(knop('Kies eerst de periode').disabled).toBe(true);
  });

  it('een ander bestand: het late antwoord van het vorige telt niet meer, en de import draagt het nieuwe', async () => {
    await toon();
    await kies();
    await laatste().geef(VOORBEELD);
    await typ('tot', '31/01/2027');
    await typ('van', '01/01/2027');
    const vorige = laatste();
    await beurt(() => { fireEvent.keyDown(document.body, { key: 'Escape' }); });
    await wacht(1000);
    await kies('nieuw.xlsx', [4, 5, 6]);
    await laatste().geef({ ...VOORBEELD, detectedDrivers: 77 });
    // Een nieuw bestand begint zonder periode.
    expect([veld('van').value, veld('tot').value]).toEqual(['', '']);
    await vorige.geef({ ...JANUARI, detectedDrivers: 11 });
    expect(cijfers()).toContain('Chauffeurs77');
    expect(cijfers()).not.toContain('Bijwerken…');
    await typ('tot', '31/01/2027');
    await typ('van', '01/01/2027');
    await laatste().geef(JANUARI);
    await bevestig();
    expect(verloop.slice(3)).toEqual([voorbeeld('', 'BAUG'), voorbeeld(PERIODE, 'BAUG'), `POST /api/planning-matrix/import {"xlsxBase64":"BAUG","filename":"nieuw.xlsx"${PERIODE}}`]);
  });

  it('kan de browser het bestand inpakken, dan vertrekt het zo, bij elk voorbeeld en bij de import', async () => {
    vi.stubGlobal('CompressionStream', class {});
    await toon();
    await beurt(() => {
      fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [{ name: 'planning.xlsx', size: 3, stream: () => ({ pipeThrough: () => new Uint8Array([1, 2, 3]) }) }] } });
    });
    await laatste().geef(VOORBEELD);
    await typ('tot', '31/01/2027');
    await typ('van', '01/01/2027');
    await laatste().geef(JANUARI);
    await bevestig();
    expect(verloop.slice(1)).toEqual([voorbeeld(), voorbeeld(PERIODE), IMPORT].map((een) => een.replace('xlsxBase64', 'xlsxGzipBase64')));
  });

  it('Opnieuw proberen in de melding rekent dezelfde periode opnieuw, tot er een andere gekozen is', async () => {
    await toon();
    await kies();
    await laatste().geef(VOORBEELD);
    await typ('tot', '31/01/2027');
    await typ('van', '01/01/2027');
    await laatste().geef({ error: 'Even niet.' }, 500);
    expect(meldingen).toEqual([{ message: expect.stringMatching(/^Voorbeeld bijwerken is mislukt\./), tone: 'error', action: { label: 'Opnieuw proberen', run: expect.any(Function) } }]);
    const opnieuw = meldingen[0].action!.run;
    await beurt(opnieuw);
    expect(verloop.slice(2)).toEqual([voorbeeld(PERIODE), voorbeeld(PERIODE)]);
    await laatste().geef(JANUARI);
    expect(knop('Vervang deze periode').disabled).toBe(false);
    // De knop hoort nu bij een berekening die voorbij is.
    await beurt(opnieuw);
    expect(verloop).toHaveLength(4);
  });

  it('ziekte registreren verstuurt precies die reeks, één tegelijk, en zegt voor wie', async () => {
    await toon();
    await kies();
    await laatste().geef({ ...VOORBEELD, ziekTeRegistreren: [ZIEK('z1', 'Hanne Ziek', '2027-01-08', '2027-01-09'), ZIEK('z2', 'Ivo Ziek', '2027-01-10', '2027-01-10')] });
    const registreer = () => [...venster()!.querySelectorAll('button')].filter((een) => /Registreer ziekte|Bezig…/.test(een.textContent!));
    const melding = (userId: string, van: string, tot: string) => `POST /api/leave/sick-report {"userId":"${userId}","startDate":"${van}","endDate":"${tot}","comment":"Geregistreerd vanuit de import-preview (stond als \\"ziek\\" in de Excel)."}`;
    const [eerste, tweede] = registreer();
    await beurt(() => { fireEvent.click(eerste); });
    await beurt(() => { fireEvent.click(tweede); });
    expect(verloop.slice(2)).toEqual([melding('z1', '2027-01-08', '2027-01-09')]);
    await laatste().geef({ error: 'Er staat al verlof op die dagen.' }, 409);
    expect(meldingen).toEqual([{ message: 'Ziekte registreren is mislukt. Er staat al verlof op die dagen.', tone: 'error' }]);
    expect(registreer()).toHaveLength(2);
    await beurt(() => { fireEvent.click(registreer()[0]); });
    await laatste().geef({ success: true });
    await beurt(() => { fireEvent.click(registreer()[0]); });
    await laatste().geef({ success: true });
    expect(verloop.slice(3)).toEqual([melding('z1', '2027-01-08', '2027-01-09'), melding('z2', '2027-01-10', '2027-01-10')]);
    expect(meldingen.slice(1)).toEqual([
      { message: 'Ziekte geregistreerd voor Hanne Ziek (2027-01-08 t/m 2027-01-09).', tone: 'success' }, { message: 'Ziekte geregistreerd voor Ivo Ziek (2027-01-10).', tone: 'success' },
    ]);
    expect(registreer()).toEqual([]);
  });
});

describe('Een planning inlezen: wat er in de velden staat, is wat er vertrekt', () => {
  type Welk = 'van' | 'tot';
  /** Typt zoals een planner: het veld heeft echt de focus, elke wijziging komt aan als invoer, en pas daarna gaat de planner eruit. */
  const tik = (welk: Welk, dag: string) => beurt(() => { veld(welk).focus(); fireEvent.input(veld(welk), { target: { value: dag } }); });
  const verlaat = (welk: Welk) => beurt(() => { veld(welk).blur(); });
  const vul = async (welk: Welk, dag: string) => { await tik(welk, dag); await verlaat(welk); };
  const vervangknop = () => [...venster()!.querySelectorAll('button')].find((een) => /periode$/.test(een.textContent!))!;
  const knopregel = () => vervangknop().closest('.shrink-0')!.querySelector('p')?.textContent ?? null;
  const status = () => venster()!.querySelector('[role="status"]')!.textContent;
  const periode = (van: string, tot: string) => `,"periode":{"van":"${van}","tot":"${tot}"}`;
  const FEBRUARI = periode('2027-02-01', '2027-02-28');
  const importMet = (deel: string) => IMPORT.replace(PERIODE, deel);
  /** Het voorbeeld voor de ene maand staat er, en de knop die vervangt staat aan. */
  const begin = async (van: string, tot: string) => {
    await toon();
    await kies();
    await laatste().geef(VOORBEELD);
    await vul('van', van);
    await vul('tot', tot);
    await laatste().geef(VOORBEELD);
    expect(knop('Vervang deze periode').disabled).toBe(false);
    verloop = [];
  };

  it.each<[string, [string, string], Array<[Welk, string]>, string, string]>([
    ['een maand later, eerst Van', ['01/01/2027', '31/01/2027'], [['van', '01/02/2027'], ['tot', '28/02/2027']], FEBRUARI, '01/02/2027 t/m 28/02/2027'],
    ['een maand later, eerst Tot en met', ['01/01/2027', '31/01/2027'], [['tot', '28/02/2027'], ['van', '01/02/2027']], FEBRUARI, '01/02/2027 t/m 28/02/2027'],
    ['een maand vroeger, eerst Van', ['01/02/2027', '28/02/2027'], [['van', '01/01/2027'], ['tot', '31/01/2027']], PERIODE, '01/01/2027 t/m 31/01/2027'],
    ['een maand vroeger, eerst Tot en met', ['01/02/2027', '28/02/2027'], [['tot', '31/01/2027'], ['van', '01/01/2027']], PERIODE, '01/01/2027 t/m 31/01/2027'],
  ])('%s: de import vertrekt met de datums die in de velden en bij de knop staan', async (_hoe, eerst, dan, deel, zin) => {
    await begin(...eerst);
    for (const [welk, dag] of dan) await vul(welk, dag);
    await laatste().geef(VOORBEELD);
    expect(`${veld('van').value} t/m ${veld('tot').value}`).toBe(zin);
    const regel = knopregel();
    await bevestig();
    expect(verloop.slice(-2)).toEqual([voorbeeld(deel), importMet(deel)]);
    expect(regel).toBe(`Vervangt alleen ${zin}.`);
  });

  it('een volledige datum telt zodra ze er staat, en niet meer zodra ze niet meer volledig is', async () => {
    await begin('01/01/2027', '31/01/2027');
    await tik('tot', '28/02/2027');
    expect(verloop).toEqual([voorbeeld(periode('2027-01-01', '2027-02-28'))]);
    await laatste().geef(VOORBEELD);
    expect([vervangknop().disabled, knopregel()]).toEqual([false, 'Vervangt alleen 01/01/2027 t/m 28/02/2027.']);
    await tik('tot', '28/02/202');
    expect([vervangknop().disabled, knopregel()]).toEqual([true, null]);
    // Het veld verlaten vraagt een volledige datum niet nog eens op.
    await vul('tot', '15/02/2027');
    expect(verloop.slice(1)).toEqual([voorbeeld(periode('2027-01-01', '2027-02-15'))]);
  });

  it('vult een hulpmiddel een datum in zonder te typen, dan telt die ook', async () => {
    await begin('01/01/2027', '31/01/2027');
    await beurt(() => { fireEvent.change(veld('tot'), { target: { value: '15/01/2027' } }); });
    expect(verloop).toEqual([voorbeeld(periode('2027-01-01', '2027-01-15'))]);
    await laatste().geef(VOORBEELD);
    expect([veld('tot').value, knopregel()]).toEqual(['15/01/2027', 'Vervangt alleen 01/01/2027 t/m 15/01/2027.']);
    await beurt(() => { fireEvent.change(veld('tot'), { target: { value: '15/01/20' } }); });
    expect([vervangknop().disabled, knopregel()]).toEqual([true, null]);
  });

  it('is Tot en met nog leeg, dan begint haar kalender bij Van, en staat ze er al, dan mag ze ook vroeger', async () => {
    const kalender = async () => {
      await beurt(() => { fireEvent.click(veld('tot').parentElement!.querySelector('button')!); });
      await wacht(100);
      return ['2027-01-31', '2027-03-01', '2027-03-15'].filter((dag) => document.querySelector<HTMLButtonElement>(`[data-iso="${dag}"]:not([disabled]):not([aria-disabled="true"])`));
    };
    await toon();
    await kies();
    await laatste().geef(VOORBEELD);
    await vul('van', '02/03/2027');
    expect(await kalender()).toEqual(['2027-03-15']);
    await beurt(() => { fireEvent.click(document.querySelector('[data-iso="2027-03-15"]')!); });
    await laatste().geef(VOORBEELD);
    expect(knopregel()).toBe('Vervangt alleen 02/03/2027 t/m 15/03/2027.');
    expect(await kalender()).toEqual(['2027-03-01', '2027-03-15']);
  });

  it('ligt Van na Tot en met, dan vertrekt er niets en zegt het scherm waarom', async () => {
    await begin('01/01/2027', '31/01/2027');
    await vul('van', '01/02/2027');
    expect([veld('van').value, veld('tot').value]).toEqual(['01/02/2027', '31/01/2027']);
    expect(status()).toMatch(/^Van ligt na Tot en met: zo wordt er niets geïmporteerd\. Pas een van de twee aan\./);
    expect([vervangknop().disabled, knopregel()]).toEqual([true, null]);
    await beurt(() => { fireEvent.click(vervangknop()); });
    expect(verloop).toEqual([]);
  });

  describe.each<[string, Welk, string]>([['Van', 'van', '01/01/2027'], ['Tot en met', 'tot', '31/01/2027']])('%s', (_naam, welk, goed) => {
    it.each([['een dag die niet bestaat', '31/02/2027'], ['een dag voor het bestand', '31/12/2026'], ['een dag na het bestand', '01/04/2027'], ['een halve datum', '01/0'], ['niets meer', '']])(
      '%s: wat er staat blijft staan, en de vorige periode kan niet meer vertrekken', async (_wat, tekst) => {
        await begin('01/01/2027', '31/01/2027');
        await tik(welk, tekst);
        // Al tijdens het typen, nog voor de planner het veld verlaat.
        expect([vervangknop().disabled, knopregel()]).toEqual([true, null]);
        await verlaat(welk);
        expect(veld(welk).value).toBe(tekst);
        expect([vervangknop().textContent, vervangknop().disabled, knopregel()]).toEqual(['Kies eerst de periode', true, null]);
        expect(status()).toMatch(/^Nog geen periode gekozen\. .* zonder periode wordt er niets geïmporteerd\./);
        await beurt(() => { fireEvent.click(vervangknop()); });
        expect(verloop).toEqual([]);
        // Dezelfde datum als ervoor intikken brengt de periode terug, met een nieuw voorbeeld.
        await vul(welk, goed);
        await laatste().geef(JANUARI);
        await bevestig();
        expect(verloop).toEqual([voorbeeld(PERIODE), IMPORT]);
      });

    it('een keuze in de kalender na een foute datum telt, ook als het dezelfde dag is als ervoor', async () => {
      await begin('01/01/2027', '31/01/2027');
      await vul(welk, '31/02/2027');
      await beurt(() => { fireEvent.click(veld(welk).parentElement!.querySelector('button')!); });
      await wacht(100);
      const [dag, maand, jaar] = goed.split('/');
      await beurt(() => { fireEvent.click(document.querySelector(`[data-iso="${jaar}-${maand}-${dag}"]`)!); });
      await laatste().geef(JANUARI);
      expect(veld(welk).value).toBe(goed);
      await bevestig();
      expect(verloop).toEqual([voorbeeld(PERIODE), IMPORT]);
    });
  });

  it('Opnieuw proberen en een laat antwoord brengen een periode die uit het veld weg is niet terug', async () => {
    await begin('01/01/2027', '31/01/2027');
    await vul('tot', '28/02/2027');
    await laatste().geef({ error: 'Even niet.' }, 500);
    const opnieuw = meldingen[0].action!.run;
    await tik('tot', '15/0');
    await beurt(opnieuw);
    expect(verloop).toHaveLength(1);
    await vul('tot', '15/02/2027');
    const onderweg = laatste();
    await tik('tot', '');
    await onderweg.geef(VOORBEELD);
    expect(cijfers()).not.toContain('Bijwerken…');
    expect([veld('van').value, veld('tot').value, vervangknop().disabled]).toEqual(['01/01/2027', '', true]);
    expect(verloop).toHaveLength(2);
  });
});

describe('Een planning inlezen: wat het scherm zegt als het gelukt is', () => {
  const BASIS = 'Matrixplanning geïmporteerd: 31 dagen (01/01/2027 t/m 31/01/2027 vervangen), 208 roosterregels opgebouwd';
  const CODE = { dienst: 'GAR', kolommen: ['Ada Garage', 'Bas Garage'], date: '2027-01-05', ruilen: [] };
  const VERLOF = { driverId: 'a', driverName: 'Cis Bureau', date: '2027-01-06', serviceNumber: 'BUR' };
  const RUIL = (nr: number) => ({ id: `r${nr}`, van: 'Emiel Gever', naar: 'Fien Ontvanger', dienst: `210${nr}`, dag: '2027-01-20', been: 'aangeboden', dienstBij: ['Gust Derde'], handmatig: false });
  const NAGAAN = (nr: number) => `Emiel Gever naar Fien Ontvanger, dienst 210${nr} op 20/01/2027: komt bij Gust Derde te staan, niet bij Fien Ontvanger`;
  const info = (message: string) => ({ message, tone: 'info' });
  const lang = (message: string) => ({ message, tone: 'info', opties: { duurMs: 20_000 } });
  const CONTROLE = 'Kijk de uren van 7108 na.';
  const CODES = 'Controleer na de ruil wie GAR uitvoert op 05/01/2027. In Excel bij Ada Garage, Bas Garage.';

  it.each<[string, Antwoord, unknown[]]>([
    ['niets na te kijken', GELUKT, [{ message: `${BASIS}.`, tone: 'success' }]],
    ['een antwoord zonder cijfers', { success: true }, [{ message: 'Matrixplanning geïmporteerd: 0 dagen, 0 roosterregels opgebouwd.', tone: 'success' }]],
    ['een antwoord zonder eerste dag', { ...GELUKT, startDate: null }, [{ message: 'Matrixplanning geïmporteerd: 31 dagen, 208 roosterregels opgebouwd.', tone: 'success' }]],
    ['een antwoord zonder laatste dag', { ...GELUKT, endDate: null }, [{ message: 'Matrixplanning geïmporteerd: 31 dagen, 208 roosterregels opgebouwd.', tone: 'success' }]],
    ['één code en twee namen', { ...GELUKT, unknownCodes: ['XX1'], unmatchedDrivers: ['Leo Onbekend', 'Mia Onbekend'] }, [{ message: `${BASIS}, 1 onbekende code, 2 niet-gematchte chauffeurs.`, tone: 'success' }]],
    ['twee codes en één naam', { ...GELUKT, unknownCodes: ['XX1', 'XX2'], unmatchedDrivers: ['Leo Onbekend'] }, [{ message: `${BASIS}, 2 onbekende codes, 1 niet-gematchte chauffeur.`, tone: 'success' }]],
    ['iets na te kijken', { ...GELUKT, controleMelding: CONTROLE }, [info(`${BASIS}.`), info(CONTROLE)]],
    ['dezelfde code na een ruil', { ...GELUKT, gedeeldeCodediensten: [CODE] }, [info(`${BASIS}.`), info(CODES)]],
    ['drie keer dezelfde code na een ruil', { ...GELUKT, gedeeldeCodediensten: [CODE, CODE, CODE] }, [info(`${BASIS}.`), info(`${CODES} Nog 2 te controleren.`)]],
    ['verlof bij een codedienst', { ...GELUKT, verlofBijCodediensten: [VERLOF] }, [info(`${BASIS}.`), info('Gepland verlof bij Cis Bureau op 06/01/2027 voor BUR. Controleer de verdeling.')]],
    ['twee keer verlof bij een codedienst', { ...GELUKT, verlofBijCodediensten: [VERLOF, VERLOF] }, [info(`${BASIS}.`), info('Gepland verlof bij Cis Bureau op 06/01/2027 voor BUR. Nog 1 te controleren. Controleer de verdeling.')]],
    ['een ruil die niet past', { ...GELUKT, ruilenNietToepasbaar: [RUIL(1)] }, [info(`${BASIS}.`), lang(`Let op: een doorgevoerde ruil past niet in deze Excel. ${NAGAAN(1)}.`)]],
    ['drie ruilen die niet passen', { ...GELUKT, ruilenNietToepasbaar: [RUIL(1), RUIL(2), RUIL(3)] }, [info(`${BASIS}.`), lang(`Let op: 3 doorgevoerde ruilen passen niet in deze Excel. ${[1, 2, 3].map(NAGAAN).join('; ')}.`)]],
    ['vier ruilen die niet passen', { ...GELUKT, ruilenNietToepasbaar: [RUIL(1), RUIL(2), RUIL(3), RUIL(4)] }, [info(`${BASIS}.`), lang(`Let op: 4 doorgevoerde ruilen passen niet in deze Excel. ${[1, 2, 3].map(NAGAAN).join('; ')}; en nog 1.`)]],
    ['alles tegelijk', { ...GELUKT, ruilenNietToepasbaar: [RUIL(1)], verlofBijCodediensten: [VERLOF], gedeeldeCodediensten: [CODE], controleMelding: CONTROLE },
      [info(`${BASIS}.`), info(CONTROLE), info(CODES), info('Gepland verlof bij Cis Bureau op 06/01/2027 voor BUR. Controleer de verdeling.'), lang(`Let op: een doorgevoerde ruil past niet in deze Excel. ${NAGAAN(1)}.`)]],
  ])('%s', async (_wat, antwoord, verwacht) => {
    await klaarVoorImport();
    await bevestig();
    expect(meldingen).toEqual([]);
    await laatste().geef(antwoord);
    expect(meldingen).toEqual(verwacht);
  });
});

describe('Een planning inlezen: als het niet lukt', () => {
  const TE_GROOT = `De server weigerde het bestand: zonder compressie is het verzoek groter dan de 4,5${MB} die hij aanneemt. Gebruik een recente browser of bewaar het bestand als .xlsx en probeer het opnieuw.`;
  const GEVALLEN: Array<[string, (vraag: Vraag) => Promise<void>, string]> = [
    ['een reden van de server', (v) => v.geef({ error: 'Kort.', details: 'De periode staat niet in dit bestand.' }, 400), 'De periode staat niet in dit bestand. Pas de invoer aan en probeer het opnieuw.'],
    ['een reden zonder uitleg', (v) => v.geef({ error: 'Dit tabblad ontbreekt.' }, 400), 'Dit tabblad ontbreekt. Pas de invoer aan en probeer het opnieuw.'],
    ['een weigering van het platform', (v) => v.geef('Request Entity Too Large', 413), TE_GROOT],
    ['te groot volgens de server zelf', (v) => v.geef({ error: 'Dit bestand is te groot.' }, 413), 'Dit bestand is te groot. Maak het bestand kleiner en probeer het opnieuw.'],
    ['een fout op de server', (v) => v.geef({ error: 'Intern.' }, 500), 'Probeer het zo opnieuw. Blijft het misgaan, meld het via het accountmenu, Meld een probleem.'],
    ['geen verbinding', (v) => v.faal(new TypeError('Failed to fetch')), 'Controleer je verbinding en probeer het opnieuw.'],
  ];

  it.each(GEVALLEN)('bij het kiezen van het bestand, %s: geen venster, en het bestand kan opnieuw', async (_wat, antwoord, reden) => {
    await toon();
    await kies();
    await antwoord(laatste());
    expect(meldingen).toEqual([{ message: `Excel-voorbeeld maken is mislukt. ${reden}`, tone: 'error' }]);
    expect([venster(), uploadknop(), document.body.textContent!.includes('Geladen:')]).toEqual([null, 'Excel-matrix uploaden', false]);
    await kies();
    expect(verloop).toEqual([SINDS, voorbeeld(), voorbeeld()]);
  });

  it.each(GEVALLEN)('bij het vervangen, %s: het venster blijft open, en nog eens bevestigen verstuurt hetzelfde', async (_wat, antwoord, reden) => {
    await klaarVoorImport();
    await bevestig();
    await antwoord(laatste());
    expect(meldingen).toEqual([{ message: `Excel-import is mislukt. ${reden}`, tone: 'error' }]);
    expect([veld('van').value, veld('tot').value, knop('Vervang deze periode').disabled]).toEqual(['01/01/2027', '31/01/2027', false]);
    await bevestig();
    expect(verloop.slice(3)).toEqual([IMPORT, IMPORT]);
  });

  it('een dubbele dienst zonder blokkade verandert het voorbeeld niet, met blokkade wel', async () => {
    const dubbel = { dienstConflicten: [{ date: '2027-01-15', driverId: 'd1', driverName: 'Noor Dubbel', diensten: ['2103', '2104'], ruilen: [] }], gedeeldeCodediensten: [{ dienst: 'GAR', kolommen: ['Ada Garage', 'Bas Garage'], date: '2027-01-05', ruilen: [] }] };
    await klaarVoorImport();
    await bevestig();
    await laatste().geef({ error: 'Nu even niet.', ...dubbel }, 409);
    expect(cijfers()).toContain('Klaar voor import');
    expect(cijfers()).not.toContain('Dezelfde code bij een ruil');
    await bevestig();
    await laatste().geef({ error: 'Nu even niet.', blocked: true, ...dubbel }, 409);
    expect(cijfers()).toMatch(/^Import geblokkeerd.*Noor Dubbel · 15\/01\/2027.*Dezelfde code bij een ruil.*GAR.*Ada Garage.*Bas Garage/);
  });
});

describe('Een planning inlezen: een antwoord dat niet klopt', () => {
  const DAG = { dag: '2027-01-05', soort: 'weg', was: ['2101'], wordt: [] };
  const TOTAAL = { chauffeurs: 1, dagen: 1, erbij: 0, weg: 1, gewijzigd: 0 };
  const plan = (totaal: Antwoord, dagen: unknown, wie: Antwoord = { id: 'c1', naam: 'Test Chauffeur' }) => ({ totaal: { ...TOTAAL, ...totaal }, chauffeurs: [{ ...wie, dagen }] });
  const NIET = 'Het verschil per chauffeur kon niet berekend worden.';

  it.each<[string, unknown, string]>([
    ['een plan dat klopt', plan({}, [DAG]), '1 chauffeur, 1 dag verandert (1 weg).'],
    ['geen plan', undefined, NIET],
    ['een ander aantal chauffeurs', plan({ chauffeurs: 2 }, [DAG]), NIET],
    ['een ander aantal dagen', plan({ dagen: 2 }, [DAG]), NIET],
    ['een ander aantal van een soort', plan({ weg: 0, erbij: 1 }, [DAG]), NIET],
    ['een chauffeur zonder dagen', plan({ dagen: 0, weg: 0 }, []), NIET],
    ['een plan zonder totalen', { chauffeurs: [] }, NIET],
    ['een plan zonder chauffeurs', { totaal: TOTAAL }, NIET],
    ['een chauffeur zonder lijst van dagen', plan({}, undefined), NIET],
    ['een chauffeur zonder id', plan({}, [DAG], { naam: 'Test Chauffeur' }), NIET],
    ['een chauffeur zonder naam', plan({}, [DAG], { id: 'c1' }), NIET],
    ['een dag in een andere vorm', plan({}, [{ ...DAG, dag: '5 januari' }]), NIET],
    ['een onbekende soort', plan({}, [{ ...DAG, soort: 'anders' }]), NIET],
    ['een dienst van nu die geen tekst is', plan({}, [{ ...DAG, was: [2101] }]), NIET],
    ['een dienst na de import die geen tekst is', plan({}, [{ ...DAG, wordt: [2102] }]), NIET],
  ])('%s', async (_wat, ruw, zin) => {
    await toon();
    await kies();
    await laatste().geef(VOORBEELD);
    await typ('tot', '31/01/2027');
    await typ('van', '01/01/2027');
    await laatste().geef({ ...JANUARI, plan: ruw });
    expect([...venster()!.querySelectorAll('section[aria-label="Wat verandert voor de chauffeurs"] [role="status"]')].map((een) => een.textContent)).toEqual([zin]);
    // Zonder plan kan de import gewoon door.
    expect(knop('Vervang deze periode').disabled).toBe(false);
  });

  it('een leeg antwoord toont nullen en niets na te kijken, en laat het scherm heel', async () => {
    await toon();
    await kies();
    await laatste().geef({ unknownCodes: 'geen', perDriver: null, controleMelding: 7, ziekTeRegistreren: {} });
    expect(cijfers()).toContain('Klaar voor import');
    expect(cijfers()).toMatch(/Dagen0.*Chauffeurs0.*Roosterregels0.*Afwezigheden0/);
    expect(knop('Kies eerst de periode').disabled).toBe(true);
  });
});
