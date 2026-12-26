import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import type { PlanningMatrixImportHistory } from '../../types';

// Niets verlaat de test: elk verzoek langs apiFetch komt hier binnen, en op een rechtstreekse fetch zakt de test.
const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }));
vi.mock('../../lib/api', async (echt) => ({ ...(await echt<typeof import('../../lib/api')>()), apiFetch: apiFetchMock }));

import { Badge } from '../../components/primitives';
import { ManageSchedulesView } from './ManageSchedulesView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Een import zoals de server ze geeft (PostgREST: microseconden en +00:00). Alles is verzonnen. */
const invoer = (id: string, extra: Partial<PlanningMatrixImportHistory> = {}): PlanningMatrixImportHistory => ({
  id,
  createdAt: '2026-12-21T09:30:00.123456+00:00',
  importedDays: 31, detectedDrivers: 24, generatedShifts: 612, matchedServices: 598, skippedAbsences: 8,
  unknownCodes: [], unmatchedDrivers: [],
  filename: `${id}.xlsx`, importedBy: 'Test Planner', periodStart: '2027-01-01', periodEnd: '2027-01-31',
  fileStart: '2026-12-01', fileEnd: '2027-03-31', snapshotPath: `herstel/${id}.json`,
  ...extra,
});

type Verzoek = { pad: string; methode: string; inhoud: unknown };
let verzoeken: Verzoek[] = [];
let meldingen: { message: string; tone: string }[] = [];
const vangMelding = (e: Event) => { meldingen.push((e as CustomEvent).detail); };
/** Alles hoort langs apiFetch te gaan. */
const fetchVal = vi.fn(() => { throw new Error('geen enkel onderdeel mag zelf iets versturen'); });
/** Het antwoord op het terugzetten: standaard gelukt. */
let herstel: () => Promise<Response> = async () => new Response('{"success":true}');

beforeEach(() => {
  verzoeken = [];
  meldingen = [];
  herstel = async () => new Response('{"success":true}');
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date('2026-12-21T11:00:00Z'));
  window.addEventListener('vhb-toast', vangMelding);
  vi.stubGlobal('fetch', fetchVal);
  fetchVal.mockClear();
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation(async (pad: string, init: RequestInit = {}) => {
    verzoeken.push({ pad, methode: init.method ?? 'GET', inhoud: init.body ? JSON.parse(String(init.body)) : null });
    if (pad === '/api/planning-matrix/restore') return herstel();
    return new Response(JSON.stringify({ lastImport: null, approvedLeave: [], approvedSwaps: [] }));
  });
});
afterEach(() => {
  cleanup();
  // Ook een verzoek waarvan iemand de fout opvangt, valt hier op.
  expect(fetchVal).not.toHaveBeenCalled();
  window.removeEventListener('vhb-toast', vangMelding);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const teken = async (history: PlanningMatrixImportHistory[], { beheerder = true, onMatrixImported = vi.fn().mockResolvedValue(undefined) } = {}) => {
  const scherm = (lijst: PlanningMatrixImportHistory[], alsBeheerder = beheerder) => (
    <ManageSchedulesView shifts={[]} onSave={vi.fn()} users={[]} history={lijst} canAdminOverride={alsBeheerder} onMatrixImported={onMatrixImported} />
  );
  const { rerender } = render(scherm(history));
  await act(async () => {});
  return { onMatrixImported, ververs: async (lijst: PlanningMatrixImportHistory[], alsBeheerder?: boolean) => { await act(async () => { rerender(scherm(lijst, alsBeheerder)); }); } };
};

const vak = () => screen.getByRole('heading', { name: 'Recente matriximports' }).closest('.surface-card') as HTMLElement;
const rijen = () => [...vak().querySelectorAll<HTMLElement>('.surface-muted')];
const knopVan = (rij: HTMLElement) => within(rij).queryByRole('button');
const knoppen = () => within(vak()).queryAllByRole('button', { name: 'Zet terug' }) as HTMLButtonElement[];
/** Wat er in een rij staat, stuk voor stuk en in volgorde. */
const lees = (rij: HTMLElement) => {
  const [links, rechts] = rij.firstElementChild!.children;
  const [kop, regel, ...rest] = links.children;
  expect(rest).toEqual([]);
  return {
    moment: kop.children[0].textContent,
    status: kop.children[1].textContent,
    regel: regel?.textContent ?? null,
    tellers: [...rechts.querySelectorAll(':scope > span')].map((e) => e.textContent),
    knop: rechts.querySelector('button')?.textContent ?? null,
  };
};
/** Zoals de bouwsteen zelf een etiket tekent: zo ligt de kleur vast zonder klassen over te schrijven. */
const etiket = (element: ReactElement) => {
  const plek = document.createElement('div');
  const { container, unmount } = render(element, { container: document.body.appendChild(plek) });
  const html = container.innerHTML;
  unmount();
  plek.remove();
  return html;
};
const etiketten = (rij: HTMLElement) => {
  const [links, rechts] = rij.firstElementChild!.children;
  return [links.firstElementChild!.children[1].outerHTML, ...[...rechts.querySelectorAll(':scope > span')].map((e) => e.outerHTML)];
};

describe('Beheer planning, recente matriximports: wat er in een rij staat', () => {
  it('tijdstip, uitslag, bestand met naam en periode, en vier tellers, in die volgorde', async () => {
    await teken([invoer('januari')]);
    expect(rijen().map(lees)).toEqual([{
      moment: 'ma 21 dec, 10:30',
      status: 'Volledig herkend',
      regel: 'januari.xlsx · Test Planner · 2027-01-01 t/m 2027-01-31',
      tellers: ['31 dagen', '612 diensten', '0 onbekend', '0 chauffeur'],
      knop: 'Zet terug',
    }]);
    expect(rijen()[0].textContent).toBe('ma 21 dec, 10:30Volledig herkendjanuari.xlsx · Test Planner · 2027-01-01 t/m 2027-01-3131 dagen612 diensten0 onbekend0 chauffeurZet terug');
  });

  it.each([
    ['geen van beide', [], [], 'Volledig herkend', false, 'emerald', 'emerald'],
    ['een onbekende code', ['XQ9'], [], 'Controle nodig', true, 'red', 'emerald'],
    ['een naam die niet gevonden is', [], ['T. Voorbeeld'], 'Controle nodig', true, 'emerald', 'amber'],
    ['allebei, en meer dan één', ['XQ9', 'XQ8'], ['T. Voorbeeld', 'U. Voorbeeld', 'V. Voorbeeld'], 'Controle nodig', true, 'red', 'amber'],
  ] as const)('de tekst en de kleur van elk etiket: %s', async (_naam, unknownCodes, unmatchedDrivers, status, nakijken, kleurCodes, kleurNamen) => {
    await teken([invoer('januari', { unknownCodes: [...unknownCodes], unmatchedDrivers: [...unmatchedDrivers] })]);
    expect(rijen()[0].textContent).toBe(`ma 21 dec, 10:30${status}januari.xlsx · Test Planner · 2027-01-01 t/m 2027-01-3131 dagen612 diensten${unknownCodes.length} onbekend${unmatchedDrivers.length} chauffeurZet terug`);
    expect(etiketten(rijen()[0])).toEqual([
      etiket(<Badge tone={nakijken ? 'amber' : 'emerald'} dot stil={!nakijken}>{status}</Badge>),
      etiket(<Badge tone="slate" className="tabular-nums">31 dagen</Badge>),
      etiket(<Badge tone="slate" className="tabular-nums">612 diensten</Badge>),
      etiket(<Badge tone={kleurCodes} stil={unknownCodes.length === 0} className="tabular-nums">{unknownCodes.length} onbekend</Badge>),
      etiket(<Badge tone={kleurNamen} stil={unmatchedDrivers.length === 0} className="tabular-nums">{unmatchedDrivers.length} chauffeur</Badge>),
    ]);
  });

  it('één dag en één dienst staan in het enkelvoud, nul en meer in het meervoud', async () => {
    await teken([
      invoer('een', { importedDays: 1, generatedShifts: 1 }),
      invoer('twee', { importedDays: 2, generatedShifts: 2 }),
      invoer('nul', { importedDays: 0, generatedShifts: 0 }),
    ]);
    expect(rijen().map((rij) => lees(rij).tellers.slice(0, 2))).toEqual([['1 dag', '1 dienst'], ['2 dagen', '2 diensten'], ['0 dagen', '0 diensten']]);
  });

  it.each([
    ['alles', {}, 'januari.xlsx · Test Planner · 2027-01-01 t/m 2027-01-31'],
    ['geen bestand', { filename: null }, 'Test Planner · 2027-01-01 t/m 2027-01-31'],
    ['geen naam', { importedBy: null }, 'januari.xlsx · 2027-01-01 t/m 2027-01-31'],
    ['geen periode', { periodStart: null, periodEnd: null }, 'januari.xlsx · Test Planner'],
    ['alleen een begin', { periodEnd: null }, 'januari.xlsx · Test Planner'],
    ['alleen een einde', { periodStart: null }, 'januari.xlsx · Test Planner'],
    ['alleen het bestand', { importedBy: null, periodStart: null, periodEnd: null }, 'januari.xlsx'],
    ['alleen de naam', { filename: null, periodStart: null, periodEnd: null }, 'Test Planner'],
    ['alleen de periode', { filename: null, importedBy: null }, '2027-01-01 t/m 2027-01-31'],
    ['niets', { filename: null, importedBy: null, periodStart: null, periodEnd: null }, null],
    ['alleen een begin, de rest leeg', { filename: null, importedBy: null, periodEnd: null }, null],
    ['alleen een einde, de rest leeg', { filename: null, importedBy: null, periodStart: null }, null],
    ['lege teksten', { filename: '', importedBy: '', periodStart: '', periodEnd: '' }, null],
    ['velden die er niet zijn', { filename: undefined, importedBy: undefined, periodStart: undefined, periodEnd: undefined }, null],
  ] as const)('de regel onder het tijdstip: %s', async (_naam, velden, verwacht) => {
    await teken([invoer('januari', velden)]);
    expect(lees(rijen()[0]).regel).toBe(verwacht);
  });

  it('het tijdstip staat in Brusselse tijd, met het jaar alleen buiten dit jaar', async () => {
    await teken([
      invoer('nacht-winter', { createdAt: '2026-11-04T23:30:00.000000+00:00' }),
      invoer('nacht-zomer', { createdAt: '2026-07-06T22:15:00.5+00:00' }),
      invoer('oudjaar', { createdAt: '2025-12-31T22:59:00Z' }),
      invoer('nieuwjaar', { createdAt: '2025-12-31T23:01:00Z' }),
    ]);
    expect(rijen().map((rij) => lees(rij).moment)).toEqual(['do 5 nov, 00:30', 'di 7 jul, 00:15', 'wo 31 dec 2025, 23:59', 'do 1 jan, 00:01']);
  });
});

describe('Beheer planning, recente matriximports: de lijst', () => {
  it('toont de eerste acht in de volgorde van de server, elk met haar knop, en telt ze in de kop allemaal', async () => {
    const twaalf = Array.from({ length: 12 }, (_, i) => invoer(`import-${i + 1}`, { createdAt: `2026-12-${21 - i}T09:30:00Z` }));
    await teken(twaalf);
    expect(rijen().map((rij) => lees(rij).regel?.split(' · ')[0])).toEqual(twaalf.slice(0, 8).map((e) => e.filename));
    expect(knoppen()).toHaveLength(8);
    expect(within(vak()).getByText('12 imports')).toBeTruthy();
  });

  it('zonder imports staat er één stille regel, zonder teller en zonder knop', async () => {
    await teken([]);
    expect(rijen()).toEqual([]);
    expect(vak().textContent).toBe('Recente matriximportsLaatste importmomenten met hun controlecijfers.Nog geen importhistoriek. Na je eerste bevestigde matrix-import verschijnt hier automatisch een historiek.');
  });

  it('komt er een import bij, dan blijft elke rij van dezelfde import, ook voor het toetsenbord', async () => {
    // Drie keer hetzelfde bestand: een nieuwe versie van de planning heeft vaak dezelfde naam.
    const [c, b, a] = [21, 20, 19].map((dag) => invoer(`import-${dag}`, { createdAt: `2026-12-${dag}T09:00:00Z`, filename: 'planning.xlsx' }));
    const { ververs } = await teken([b, a]);
    const [rijB, rijA] = rijen();
    const knopA = knopVan(rijA)!;
    knopA.focus();
    expect(document.activeElement).toBe(knopA);
    await ververs([c, b, a]);
    // Dezelfde rijen, opgeschoven: wie op de knop van "a" stond, staat daar nog. (toEqual zou ook twee nieuwe rijen
    // met dezelfde inhoud goedkeuren, daarom per rij toBe.)
    expect(rijen()).toHaveLength(3);
    expect(rijen()[1]).toBe(rijB);
    expect(rijen()[2]).toBe(rijA);
    expect(document.activeElement).toBe(knopA);
    fireEvent.click(knopA);
    expect(screen.getByRole('dialog').textContent).toContain('Het gaat om de import van za 19 dec, 10:00 (planning.xlsx)');
  });

  it('wijzigt een rij bij het verversen, dan staat de nieuwe inhoud er', async () => {
    const { ververs } = await teken([invoer('a', { snapshotPath: null, unknownCodes: ['XQ9'] })]);
    expect(lees(rijen()[0])).toMatchObject({ status: 'Controle nodig', knop: null });
    await ververs([invoer('a')]);
    expect(lees(rijen()[0])).toMatchObject({ status: 'Volledig herkend', knop: 'Zet terug' });
    // Ook als er aan de knop en aan het tijdstip niets verandert.
    await ververs([invoer('a', { filename: 'verbeterd.xlsx', importedDays: 30 })]);
    expect(rijen()[0].textContent).toContain('verbeterd.xlsx');
    expect(rijen()[0].textContent).toContain('30 dagen');
  });
});

describe('Beheer planning, recente matriximports: wie de planning mag terugzetten', () => {
  const lijst = () => [invoer('met'), invoer('leeg', { snapshotPath: '' }), invoer('null', { snapshotPath: null }), invoer('zonder', { snapshotPath: undefined }), invoer('oud', { createdAt: '2025-03-04T08:00:00Z', filename: null, importedBy: null, periodStart: null, periodEnd: null })];

  it('een beheerder ziet de knop bij elke import met een herstelpunt, hoe oud of hoe leeg ook, en bij geen andere', async () => {
    await teken(lijst());
    expect(rijen().map((rij) => lees(rij).knop)).toEqual(['Zet terug', null, null, null, 'Zet terug']);
    expect(knoppen()).toHaveLength(2);
  });

  it('een planner ziet dezelfde rijen, zonder één knop', async () => {
    await teken(lijst());
    knoppen().forEach((knop) => knop.remove());
    // Wat er zonder de knoppen overblijft, met elke kleur en elke maat.
    const beheerder = rijen().map((rij) => rij.outerHTML);
    cleanup();
    await teken(lijst(), { beheerder: false });
    expect(rijen()).toHaveLength(5);
    expect(rijen().map((rij) => rij.outerHTML)).toEqual(beheerder);
    expect(within(vak()).queryAllByRole('button')).toEqual([]);
  });

  it('verandert de rol terwijl het scherm openstaat, dan gaan de knoppen mee', async () => {
    const imports = lijst();
    const { ververs } = await teken(imports);
    await ververs(imports, false);
    expect(rijen()).toHaveLength(5);
    expect(within(vak()).queryAllByRole('button')).toEqual([]);
    await ververs(imports, true);
    expect(knoppen()).toHaveLength(2);
  });
});

describe('Beheer planning, recente matriximports: van de tik tot het terugzetten', () => {
  const HERSTEL = '/api/planning-matrix/restore';
  const herstelVerzoeken = () => verzoeken.filter((v) => v.methode !== 'GET' || v.pad === HERSTEL);
  /** De vraag. Staat ze er niet, dan zakt de test hier al. */
  const venster = () => screen.getByRole('dialog');
  /** De vragen die echt openstaan. Een vraag die dichtgaat, staat er nog even met haar oude tekst en knoppen, maar dan op slot. */
  const openVragen = () => screen.queryAllByRole('dialog').filter((v) => !v.closest('[inert]'));
  const drie = () => [invoer('maart', { createdAt: '2026-12-20T09:00:00Z' }), invoer('februari', { createdAt: '2026-12-12T23:20:00Z', terugzetUitleg: 'Alleen februari gaat terug.' }), invoer('januari', { filename: null, createdAt: '2026-12-01T08:05:00Z' })];
  const tik = async (knop: HTMLElement, toetsen = {}) => { await act(async () => { fireEvent.click(knop, toetsen); }); };
  const annuleer = () => tik(within(venster()).getByRole('button', { name: 'Annuleren' }));
  const bevestig = () => tik(within(venster()).getByRole('button', { name: 'Zet terug' }));
  const wachtEenMinuut = async () => { await act(async () => { vi.advanceTimersByTime(60_000); }); };
  /** Een antwoord dat pas komt als de test het zegt. */
  const houd = () => {
    let laat: (r: Response) => void = () => {};
    herstel = () => new Promise<Response>((r) => { laat = r; });
    return async (r: Response) => { await act(async () => { laat(r); }); };
  };

  it('een tik op Zet terug verstuurt niets en vraagt eerst een bevestiging voor precies die import', async () => {
    await teken(drie());
    const bijHetOpenen = verzoeken.length;
    await tik(knoppen()[1]);
    expect(within(venster()).getByRole('heading').textContent).toBe('Planning terugzetten?');
    // Welke dagen teruggaan en wat er verdwijnt, zegt de server per import.
    expect(venster().textContent).toContain('Het gaat om de import van zo 13 dec, 00:20 (februari.xlsx). Alleen februari gaat terug.');
    // Ze blijft staan tot er een antwoord komt.
    await wachtEenMinuut();
    expect(openVragen()).toHaveLength(1);
    // Wie dan het scherm verlaat, zet niets terug.
    cleanup();
    await wachtEenMinuut();
    expect(verzoeken).toHaveLength(bijHetOpenen);
    expect(meldingen).toEqual([]);
  });

  it.each([1, 8])('bij %i import(s) vraagt elke knop eerst een bevestiging voor haar eigen import', async (hoeveel) => {
    // Om de andere een import van zonet, zonder naam, met nul dagen, een periode die voorbij is en veel om na te kijken, en een tik met shift, alt, ctrl en cmd ingedrukt: ook dan komt eerst de vraag.
    const bijzonder = { createdAt: '2026-12-21T10:59:30Z', importedBy: null, importedDays: 0, generatedShifts: 0, periodStart: '2020-01-01', periodEnd: '2020-01-31', unknownCodes: ['XQ1', 'XQ2', 'XQ3', 'XQ4', 'XQ5', 'XQ6'], unmatchedDrivers: ['T. Voorbeeld'] };
    const lijst = Array.from({ length: hoeveel }, (_, i) => invoer(`import-${i + 1}`, i % 2 ? bijzonder : {}));
    await teken(lijst);
    expect(knoppen()).toHaveLength(hoeveel);
    for (const [i, knop] of knoppen().entries()) {
      await tik(knop, i % 2 ? { shiftKey: true, altKey: true, ctrlKey: true, metaKey: true } : {});
      expect(venster().textContent).toContain(`(${lijst[i].filename})`);
      await annuleer();
      expect(openVragen()).toEqual([]);
    }
    expect(herstelVerzoeken()).toEqual([]);
  });

  it('zonder bestandsnaam noemt de bevestiging alleen het tijdstip', async () => {
    await teken(drie());
    await tik(knoppen()[2]);
    expect(venster().textContent).toContain('Het gaat om de import van di 1 dec, 09:05. ');
  });

  it.each([
    ['Annuleren', () => fireEvent.click(within(venster()).getByRole('button', { name: 'Annuleren' }))],
    ['Escape', () => fireEvent.keyDown(window, { key: 'Escape' })],
  ] as const)('%s zet het toetsenbord terug op de knop waar je vandaan kwam', async (_naam, sluit) => {
    await teken(drie());
    const knop = knoppen()[1];
    knop.focus();
    await tik(knop);
    expect(venster().contains(document.activeElement)).toBe(true);
    // Achter de vraag blijven de knoppen aan. Naar een knop die uit staat, kan het toetsenbord niet terug.
    expect(knoppen().map((k) => k.disabled)).toEqual([false, false, false]);
    await act(async () => { sluit(); });
    expect(document.activeElement).toBe(knop);
    expect(herstelVerzoeken()).toEqual([]);
  });

  it('annuleren verstuurt niets, en daarna vraagt elke rij het opnieuw, ook dezelfde', async () => {
    const { onMatrixImported } = await teken(drie());
    const bijHetOpenen = verzoeken.length;
    for (const keer of [1, 2]) {
      await tik(knoppen()[0]);
      expect(openVragen(), `keer ${keer}`).toHaveLength(1);
      await annuleer();
      expect(openVragen(), `keer ${keer}`).toEqual([]);
    }
    expect(verzoeken).toHaveLength(bijHetOpenen);
    expect(onMatrixImported).not.toHaveBeenCalled();
    expect(knoppen().map((k) => k.disabled)).toEqual([false, false, false]);
    // Wat je annuleerde, telt daarna niet meer mee.
    await tik(knoppen()[2]);
    expect(venster().textContent).toContain('di 1 dec, 09:05');
    await bevestig();
    expect(herstelVerzoeken()).toEqual([{ pad: HERSTEL, methode: 'POST', inhoud: { historyId: 'januari' } }]);
  });

  it('ververst de lijst terwijl de vraag openstaat, dan gaat ze nog altijd over dezelfde import', async () => {
    const { ververs } = await teken(drie());
    await tik(knoppen()[1]);
    // Eerst schuift ze een rij op, dan staat ze er niet meer bij.
    for (const lijst of [[invoer('april'), ...drie()], [invoer('april')]]) {
      await ververs(lijst);
      expect(venster().textContent).toContain('de import van zo 13 dec, 00:20 (februari.xlsx). Alleen februari gaat terug.');
      expect(openVragen()).toHaveLength(1);
    }
    await bevestig();
    expect(herstelVerzoeken()).toEqual([{ pad: HERSTEL, methode: 'POST', inhoud: { historyId: 'februari', uitleg: 'Alleen februari gaat terug.' } }]);
  });

  it('bevestigen verstuurt één verzoek met die import, en zolang het loopt staan alle knoppen Zet terug uit', async () => {
    const antwoord = houd();
    let klaar: () => void = () => {};
    const onMatrixImported = vi.fn(() => new Promise<void>((r) => { klaar = r; }));
    await teken(drie(), { onMatrixImported });
    await tik(knoppen()[1]);
    await bevestig();
    // Het venster is meteen op slot: een tweede tik komt er in een browser niet meer in (jsdom kent `inert` niet).
    expect(openVragen()).toEqual([]);
    expect(herstelVerzoeken()).toEqual([{ pad: HERSTEL, methode: 'POST', inhoud: { historyId: 'februari', uitleg: 'Alleen februari gaat terug.' } }]);
    expect(knoppen().map((k) => k.disabled)).toEqual([true, true, true]);
    // Een tik op een andere rij doet nu niets: geen tweede verzoek en geen nieuwe vraag.
    await tik(knoppen()[0]);
    expect(herstelVerzoeken()).toHaveLength(1);
    expect(openVragen()).toEqual([]);
    // Ook als de server lang niets laat horen: geen tweede verzoek, en de knoppen blijven uit.
    await wachtEenMinuut();
    expect(herstelVerzoeken()).toHaveLength(1);
    expect(knoppen().map((k) => k.disabled)).toEqual([true, true, true]);
    expect(onMatrixImported).not.toHaveBeenCalled();
    await antwoord(new Response('{"success":true}'));
    // Teruggezet, maar de lijsten zijn nog niet vernieuwd: de knoppen blijven uit.
    expect(meldingen).toEqual([{ message: 'Planning teruggezet naar de stand van vóór de import van zo 13 dec, 00:20.', tone: 'success' }]);
    expect(onMatrixImported).toHaveBeenCalledTimes(1);
    expect(knoppen().map((k) => k.disabled)).toEqual([true, true, true]);
    await act(async () => { klaar(); });
    expect(knoppen().map((k) => k.disabled)).toEqual([false, false, false]);
    // De volgende keer komt opnieuw eerst de vraag, ook bij dezelfde rij, en gaat het verzoek over de import die je dan kiest.
    await tik(knoppen()[1]);
    expect(openVragen()).toHaveLength(1);
    await annuleer();
    await tik(knoppen()[0]);
    expect(venster().textContent).toContain('(maart.xlsx)');
    expect(openVragen()).toHaveLength(1);
    expect(herstelVerzoeken()).toHaveLength(1);
    await bevestig();
    expect(herstelVerzoeken().map((v) => v.inhoud)).toEqual([{ historyId: 'februari', uitleg: 'Alleen februari gaat terug.' }, { historyId: 'maart' }]);
  });

  it('zegt de server dat er iets na te kijken is, dan staat dat in een tweede melding die lang genoeg blijft staan', async () => {
    const letOp = 'Let op, er staat een dienst op een dag met goedgekeurd verlof: A. Voorbeeld op 03/02/2027 (dienst 12).';
    herstel = async () => new Response(JSON.stringify({ success: true, letOp }));
    await teken(drie());
    await tik(knoppen()[1]);
    await bevestig();
    expect(meldingen).toEqual([
      { message: 'Planning teruggezet naar de stand van vóór de import van zo 13 dec, 00:20.', tone: 'success' },
      { message: letOp, tone: 'info', opties: { duurMs: 20_000 } },
    ]);
  });

  it.each([
    ['de server weigert', async () => new Response('{"error":"Het herstelpunt is niet meer beschikbaar."}', { status: 404 }), /^Terugzetten is mislukt\. Het herstelpunt is niet meer beschikbaar\./],
    ['er is geen verbinding', async () => { throw new TypeError('Failed to fetch'); }, /^Terugzetten is mislukt\./],
  ] as const)('mislukt het terugzetten (%s), dan zegt een rode melding dat en zijn alle knoppen Zet terug weer bruikbaar', async (_naam, antwoord, tekst) => {
    herstel = antwoord;
    const { onMatrixImported } = await teken(drie().map((e) => ({ ...e, filename: 'planning.xlsx' })));
    await tik(knoppen()[0]);
    await bevestig();
    expect(herstelVerzoeken()).toEqual([{ pad: HERSTEL, methode: 'POST', inhoud: { historyId: 'maart' } }]);
    // Zonder knop om het meteen opnieuw te proberen: wie wil terugzetten, bevestigt telkens opnieuw.
    expect(meldingen).toEqual([{ message: expect.stringMatching(tekst), tone: 'error' }]);
    expect(openVragen()).toEqual([]);
    expect(onMatrixImported).not.toHaveBeenCalled();
    expect(knoppen().map((k) => k.disabled)).toEqual([false, false, false]);
    // Er vertrekt niets vanzelf opnieuw, ook niet na een tijd of als de verbinding terug is.
    fireEvent(window, new Event('online'));
    await wachtEenMinuut();
    expect(herstelVerzoeken()).toHaveLength(1);
    expect(openVragen()).toEqual([]);
    // Dezelfde rij vraagt het opnieuw, en een andere rij gaat over haar eigen import, ook al heet het bestand hetzelfde.
    await tik(knoppen()[0]);
    expect(openVragen()).toHaveLength(1);
    expect(herstelVerzoeken()).toHaveLength(1);
    await annuleer();
    await tik(knoppen()[1]);
    expect(venster().textContent).toContain('zo 13 dec, 00:20 (planning.xlsx)');
    await bevestig();
    expect(herstelVerzoeken().map((v) => v.inhoud)).toEqual([{ historyId: 'maart' }, { historyId: 'februari', uitleg: 'Alleen februari gaat terug.' }]);
  });
});
