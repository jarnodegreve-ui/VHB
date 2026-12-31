import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

/**
 * De stappen van een import in Beheer planning, via het echte scherm: wat gebeurt er na elkaar, en hoe loopt het verder als
 * iemand het venster sluit of het scherm verlaat terwijl er nog een antwoord moet komen? Elk verzoek, elke melding, het
 * leegmaken van het bestandsveld en het verversen van de app komen in één lijst, in volgorde. Wat er letterlijk verstuurd en
 * gemeld wordt, zegt ManageSchedulesViewInlezen.test.tsx. Alles is verzonnen.
 */
const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }));
vi.mock('../../lib/api', async (echt) => ({ ...(await echt<typeof import('../../lib/api')>()), apiFetch: apiFetchMock }));

import { ManageSchedulesView } from './ManageSchedulesView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Antwoord = Record<string, unknown>;
const VOORBEELD: Antwoord = {
  importedDays: 90, detectedDrivers: 24, generatedShifts: 611, startDate: '2027-01-01', endDate: '2027-03-31', fileStartDate: '2027-01-01', fileEndDate: '2027-03-31',
  ziekTeRegistreren: [{ userId: 'z1', naam: 'Hanne Ziek', van: '2027-01-08', tot: '2027-01-09', dagen: 2, actief: true }],
};
const JANUARI: Antwoord = { ...VOORBEELD, importedDays: 31, generatedShifts: 208, endDate: '2027-01-31' };
const GELUKT: Antwoord = { importedDays: 31, generatedShifts: 208, startDate: '2027-01-01', endDate: '2027-01-31' };
/** Een plan waarin zoveel chauffeurs elk één dienst verliezen. */
const plan = (hoeveel: number) => ({
  totaal: { chauffeurs: hoeveel, dagen: hoeveel, erbij: 0, weg: hoeveel, gewijzigd: 0 },
  chauffeurs: Array.from({ length: hoeveel }, (_, i) => ({ id: `c${i}`, naam: `Chauffeur ${i + 1}`, dagen: [{ dag: '2027-01-08', soort: 'weg', was: ['2101'], wordt: [] }] })),
});
const GEWEIGERD: Antwoord = { error: 'Import geblokkeerd.', blocked: true, dienstConflicten: [{ date: '2027-01-15', driverId: 'd1', driverName: 'Noor Dubbel', diensten: ['2103', '2104'], ruilen: [] }] };

let verloop: string[] = [];
let vragen: Array<{ geef: (antwoord: Antwoord, status?: number) => Promise<void>; faal: () => Promise<void> }> = [];
let opnieuwProberen: () => void;
/** Het antwoord op de vraag wat er sinds de vorige import wijzigde. */
let sinds: () => Promise<Response>;
const NIETS_GEWIJZIGD = async () => new Response('{"lastImport":null,"approvedLeave":[],"approvedSwaps":[]}');
/** Het scherm opnieuw tonen, met een andere functie om de app te verversen. */
let hertoon: (ververst: string) => Promise<void>;
const vangMelding = (e: Event) => {
  const { message, tone, action } = (e as CustomEvent).detail;
  verloop.push(`melding ${tone}: ${message.split(/[.:]/)[0]}`);
  opnieuwProberen = action ? action.run : () => { verloop.push('er staat geen knop in de melding'); };
};
const klachten = vi.fn();
const beurt = (doe: () => void) => act(async () => { doe(); await vi.advanceTimersByTimeAsync(0); });
const wacht = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  verloop = [];
  vragen = [];
  sinds = NIETS_GEWIJZIGD;
  vi.useFakeTimers({ now: new Date('2027-01-12T11:00:00Z'), toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('geen enkel onderdeel mag zelf iets versturen'); }));
  vi.stubGlobal('CompressionStream', undefined);
  klachten.mockClear();
  vi.spyOn(console, 'error').mockImplementation(klachten);
  window.addEventListener('vhb-toast', vangMelding);
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation((pad: string, init?: RequestInit) => {
    const { filename, periode } = JSON.parse(String(init?.body ?? '{}')) as { filename?: string; periode?: { van: string; tot: string } };
    verloop.push([pad.split('/').at(-1), filename, periode && `${periode.van} t/m ${periode.tot}`].filter(Boolean).join(' '));
    if (pad.endsWith('/changes-since-import')) return sinds();
    return new Promise<Response>((klaar, mislukt) => {
      vragen.push({ geef: (antwoord, status = 200) => beurt(() => klaar(new Response(JSON.stringify(antwoord), { status }))), faal: () => beurt(() => mislukt(new TypeError('Failed to fetch'))) });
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

const PERIODE = '2027-01-01 t/m 2027-01-31';
const [SINDS, LEEG, VERVERST] = ['changes-since-import', 'het bestandsveld is leeg', 'de app ververst'];
const KLAAR = 'melding success: Matrixplanning geïmporteerd';
const venster = () => document.querySelector<HTMLElement>('[role="dialog"]');
const knop = (naam: string) => [...venster()!.querySelectorAll('button')].find((een) => een.textContent === naam) as HTMLButtonElement;
const veld = (welk: 'van' | 'tot') => document.getElementById(`import-periode-${welk}`) as HTMLInputElement;
const typ = (welk: 'van' | 'tot', dag: string) => beurt(() => { fireEvent.focus(veld(welk)); fireEvent.change(veld(welk), { target: { value: dag } }); fireEvent.blur(veld(welk)); });
const bestandsveld = () => document.querySelector<HTMLInputElement>('input[type="file"]')!;
/** De knop om een Excel te kiezen, en de naam ernaast zolang er een bestand geladen is. */
const kaart = () => bestandsveld().closest('div')!.textContent;
const laatste = () => vragen.at(-1)!;

const scherm = (ververst: string) => <ManageSchedulesView shifts={[]} onSave={vi.fn()} users={[]} history={[]} canAdminOverride onNavigate={vi.fn()} onMatrixImported={async () => { verloop.push(ververst); }} />;
const toon = async () => {
  await beurt(() => {
    const { rerender } = render(scherm(VERVERST));
    hertoon = (ververst) => beurt(() => { rerender(scherm(ververst)); });
  });
  Object.defineProperty(bestandsveld(), 'value', { configurable: true, get: () => 'C:\\fakepath\\planning.xlsx', set: (waarde: string) => { verloop.push(waarde === '' ? LEEG : `het bestandsveld wordt ${waarde}`); } });
};
const kies = (arrayBuffer: () => Promise<ArrayBuffer> = async () => new Uint8Array([1, 2, 3]).buffer) =>
  beurt(() => { fireEvent.change(bestandsveld(), { target: { files: [{ name: 'planning.xlsx', size: 3, arrayBuffer }] } }); });
/** Het bestand is gelezen, het venster staat open, en het voorbeeld van januari is aangevraagd. */
const totDePeriode = async () => {
  await toon();
  await kies();
  await laatste().geef(VOORBEELD);
  await typ('tot', '31/01/2027');
  await typ('van', '01/01/2027');
};
/** De bevestiging is vertrokken en het venster staat nog open. */
const totDeBevestiging = async () => {
  await totDePeriode();
  await laatste().geef(JANUARI);
  await beurt(() => { fireEvent.click(knop('Vervang deze periode')); });
  verloop = [];
};
const sluit = {
  Annuleren: async () => { await beurt(() => { fireEvent.click(knop('Annuleren')); }); await wacht(1000); },
  Escape: async () => { await beurt(() => { fireEvent.keyDown(document.body, { key: 'Escape' }); }); await wacht(1000); },
};

describe('De stappen van een import: wat er na elkaar gebeurt', () => {
  it('van het bestand tot de verse gegevens staat alles in vaste volgorde', async () => {
    await totDePeriode();
    await laatste().geef(JANUARI);
    await beurt(() => { fireEvent.click(knop('Vervang deze periode')); });
    await laatste().geef(GELUKT);
    expect(verloop).toEqual([SINDS, 'preview', LEEG, `preview ${PERIODE}`, `import planning.xlsx ${PERIODE}`, KLAAR, VERVERST, SINDS]);
  });

  it('wie het scherm tijdens het kiezen opnieuw getekend krijgt, ververst na de import met de functie van nu', async () => {
    await totDePeriode();
    await laatste().geef(JANUARI);
    await hertoon('de app ververst op de nieuwe manier');
    await beurt(() => { fireEvent.click(knop('Vervang deze periode')); });
    await laatste().geef(GELUKT);
    expect(verloop.slice(-3)).toEqual([KLAAR, 'de app ververst op de nieuwe manier', SINDS]);
  });

  it('na de import staat er wat er dan nog gewijzigd is', async () => {
    sinds = async () => new Response('{"lastImport":null,"approvedLeave":[{"id":"v1","userName":"Test Chauffeur","startDate":"2027-01-08","endDate":"2027-01-08","type":"verlof"}],"approvedSwaps":[]}');
    await totDeBevestiging();
    expect(document.body.textContent).toContain('1 te controleren');
    sinds = NIETS_GEWIJZIGD;
    await laatste().geef(GELUKT);
    expect(document.body.textContent).toContain('Geen wijzigingen sinds vorige import');
  });

  it.each<[string, () => Promise<Response>, number]>([
    ['de server weigert', async () => new Response('{"error":"Even niet."}', { status: 500 }), 0],
    ['er geen verbinding is', async () => { throw new TypeError('Failed to fetch'); }, 1],
  ])('blijft onbekend wat er wijzigde omdat %s, dan komt er geen melding, en een Excel kiezen kan gewoon', async (_waarom, antwoord, klachtenVerwacht) => {
    sinds = antwoord;
    await toon();
    await kies();
    await laatste().geef(VOORBEELD);
    expect([verloop, venster() !== null, klachten.mock.calls.length]).toEqual([[SINDS, 'preview', LEEG], true, klachtenVerwacht]);
    klachten.mockClear();
  });

  it.each<[string, () => Promise<void>, string[]]>([
    ['het voorbeeld er is', () => laatste().geef(VOORBEELD), [LEEG]],
    ['de server weigert', () => laatste().geef({ error: 'Dit tabblad ontbreekt.' }, 400), ['melding error: Excel-voorbeeld maken is mislukt', LEEG]],
    ['er geen verbinding is', () => laatste().faal(), ['melding error: Excel-voorbeeld maken is mislukt', LEEG]],
  ])('het bestandsveld wordt leeg zodra %s, zodat hetzelfde bestand opnieuw kan', async (_wat, antwoord, verwacht) => {
    await toon();
    await kies();
    expect([verloop, kaart()]).toEqual([[SINDS, 'preview'], 'Importeren…']);
    await antwoord();
    expect(verloop.slice(2)).toEqual(verwacht);
  });

  it('een bestand dat niet te lezen is, vertrekt niet, en ook dan wordt het veld leeg; zonder bestand gebeurt er niets', async () => {
    await toon();
    await beurt(() => { fireEvent.change(bestandsveld(), { target: { files: [] } }); });
    expect(verloop).toEqual([SINDS]);
    await kies(async () => { throw new Error('Niet te lezen.'); });
    expect([verloop.slice(1), kaart()]).toEqual([['melding error: Excel-voorbeeld maken is mislukt', LEEG], 'Excel-matrix uploaden']);
  });

  it('een andere periode terwijl de vorige nog rekent: het venster blijft bijwerken tot het antwoord op de laatste er is', async () => {
    const stand = () => [venster()!.textContent!.includes('Bijwerken…'), knop('Vervang deze periode').disabled];
    await totDePeriode();
    const vorige = laatste();
    await typ('tot', '15/01/2027');
    await vorige.geef(JANUARI);
    expect(stand()).toEqual([true, true]);
    await laatste().geef({ ...JANUARI, importedDays: 15, endDate: '2027-01-15' });
    expect(stand()).toEqual([false, false]);
  });

  it.each<['van' | 'tot', string]>([['van', '05/01/2027'], ['tot', '15/01/2027']])('een andere %s-datum waarvan het voorbeeld niet lukt: het plan van de vorige periode is weg, en vervangen kan niet', async (welk, dag) => {
    const stand = () => [venster()!.textContent!.includes('1 chauffeur, 1 dag verandert'), knop('Vervang deze periode').disabled];
    await totDePeriode();
    await laatste().geef({ ...JANUARI, plan: plan(1) });
    expect(stand()).toEqual([true, false]);
    await typ(welk, dag);
    await laatste().geef({ error: 'Even niet.' }, 500);
    expect(stand()).toEqual([false, true]);
  });
});

describe('De stappen van een import: sluiten terwijl er nog een antwoord moet komen', () => {
  it('vraagt iemand tijdens het vervangen een nieuw voorbeeld, dan komt de weigering van de import daar niet meer in', async () => {
    await toon();
    await kies();
    await laatste().geef(VOORBEELD);
    await typ('tot', '31/03/2027');
    await typ('van', '01/01/2027');
    await laatste().geef({ error: 'Even niet.' }, 500);
    await beurt(() => { fireEvent.click(knop('Vervang deze periode')); });
    const vervangen = laatste();
    await beurt(opnieuwProberen);
    expect(verloop.slice(-2)).toEqual(['import planning.xlsx 2027-01-01 t/m 2027-03-31', 'preview 2027-01-01 t/m 2027-03-31']);
    await vervangen.geef(GEWEIGERD, 409);
    expect([verloop.at(-1), venster()!.textContent!.includes('Noor Dubbel')]).toEqual(['melding error: Excel-import is mislukt', false]);
  });

  it.each<['Annuleren' | 'Escape', string]>([['Annuleren', 'Importeren…'], ['Escape', 'Importeren…Geladen: planning.xlsx']])(
    '%s tijdens het vervangen sluit het venster, en het antwoord wordt daarna gewoon afgehandeld', async (weg, tijdens) => {
      await totDeBevestiging();
      await sluit[weg]();
      expect([venster(), kaart(), verloop]).toEqual([null, tijdens, []]);
      await laatste().geef(GELUKT);
      expect(verloop).toEqual([KLAAR, VERVERST, SINDS]);
      expect([venster(), kaart()]).toEqual([null, 'Excel-matrix uploaden']);
    });

  it.each<'Annuleren' | 'Escape'>(['Annuleren', 'Escape'])('weigert de server na %s, dan komt alleen de melding, en een volgend bestand begint zonder die reden', async (weg) => {
    await totDeBevestiging();
    await sluit[weg]();
    await laatste().geef(GEWEIGERD, 409);
    expect([venster(), verloop]).toEqual([null, ['melding error: Excel-import is mislukt']]);
    await kies();
    await laatste().geef(VOORBEELD);
    expect(venster()!.textContent).toContain('Klaar voor import');
    expect([veld('van').value, veld('tot').value]).toEqual(['', '']);
  });

  it.each<'Annuleren' | 'Escape'>(['Annuleren', 'Escape'])('een voorbeeld dat pas na %s binnenkomt, opent het venster niet meer', async (weg) => {
    await totDePeriode();
    await sluit[weg]();
    verloop = [];
    await laatste().geef(JANUARI);
    expect([venster(), verloop]).toEqual([null, []]);
  });

  it('Opnieuw proberen rekent na Escape nog altijd dezelfde periode, en na Annuleren niet meer', async () => {
    await totDePeriode();
    await sluit.Escape();
    verloop = [];
    await laatste().geef({ error: 'Even niet.' }, 500);
    await beurt(opnieuwProberen);
    expect([venster(), verloop]).toEqual([null, ['melding error: Voorbeeld bijwerken is mislukt', `preview ${PERIODE}`]]);
    await laatste().geef(JANUARI);
    cleanup();
    await totDePeriode();
    await laatste().geef({ error: 'Even niet.' }, 500);
    await sluit.Annuleren();
    verloop = [];
    await beurt(opnieuwProberen);
    expect([venster(), verloop]).toEqual([null, []]);
  });

  it('wie tijdens het vervangen naar een ander scherm gaat, krijgt de melding en verse gegevens nog', async () => {
    await totDeBevestiging();
    cleanup();
    await laatste().geef(GELUKT);
    expect(verloop).toEqual([KLAAR, VERVERST, SINDS]);
  });

  it.each<[string, Antwoord, number, string[]]>([
    ['lukt', VOORBEELD, 200, [LEEG]],
    ['niet lukt', { error: 'Dit tabblad ontbreekt.' }, 400, ['melding error: Excel-voorbeeld maken is mislukt', LEEG]],
  ])('wie weggaat voor het voorbeeld er is, krijgt alleen nog een melding als het %s', async (_wat, antwoord, status, verwacht) => {
    await toon();
    await kies();
    cleanup();
    verloop = [];
    await laatste().geef(antwoord, status);
    expect([venster(), verloop]).toEqual([null, verwacht]);
  });
});

describe('De stappen van een import: wat er blijft staan', () => {
  it('het venster dooft uit bij het sluiten: het staat er nog even, en is dan weg', async () => {
    await totDePeriode();
    await beurt(() => { fireEvent.keyDown(document.body, { key: 'Escape' }); });
    expect(venster()).not.toBeNull();
    await wacht(1000);
    expect(venster()).toBeNull();
  });

  it.each<[string, () => Promise<void>]>([
    ['Annuleren', sluit.Annuleren],
    ['Escape', sluit.Escape],
    ['een gelukte import', async () => {
      await typ('tot', '31/01/2027');
      await typ('van', '01/01/2027');
      await laatste().geef(JANUARI);
      await beurt(() => { fireEvent.click(knop('Vervang deze periode')); });
      await laatste().geef(GELUKT);
    }],
  ])('na %s staat de focus weer waar ze stond voor het venster openging', async (_wat, dicht) => {
    await toon();
    const uitleg = document.querySelector<HTMLElement>('[aria-label="Uitleg bij de import"]')!;
    uitleg.focus();
    await kies();
    await laatste().geef(VOORBEELD);
    expect(venster()!.contains(document.activeElement)).toBe(true);
    await dicht();
    expect(document.activeElement).toBe(uitleg);
  });

  it('wie alle chauffeurs van het plan toont, ziet er bij een andere periode weer tien', async () => {
    const meer = () => [...venster()!.querySelectorAll('button')].find((een) => een.textContent!.startsWith('Toon '));
    await totDePeriode();
    await laatste().geef({ ...JANUARI, plan: plan(12) });
    expect(meer()!.textContent).toBe('Toon 2 meer10 van 12');
    await beurt(() => { fireEvent.click(meer()!); });
    expect(meer()).toBeUndefined();
    await typ('tot', '15/01/2027');
    await laatste().geef({ ...JANUARI, plan: plan(12) });
    expect(meer()!.textContent).toBe('Toon 2 meer10 van 12');
  });

  it('een geregistreerde ziekte houdt haar vinkje bij een andere periode, en een nieuw bestand begint zonder', async () => {
    const rij = () => [...venster()!.querySelectorAll('li')].find((een) => een.textContent!.includes('Hanne Ziek'))!.lastElementChild!.textContent;
    await toon();
    await kies();
    await laatste().geef(VOORBEELD);
    await beurt(() => { fireEvent.click(knop('Registreer ziekte')); });
    await laatste().geef({ success: true });
    await typ('tot', '31/01/2027');
    await typ('van', '01/01/2027');
    await laatste().geef(JANUARI);
    expect(rij()).toBe('Geregistreerd');
    await sluit.Escape();
    await kies();
    await laatste().geef(VOORBEELD);
    expect(rij()).toBe('Registreer ziekte');
  });
});
