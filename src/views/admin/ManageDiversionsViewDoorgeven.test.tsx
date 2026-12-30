import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { Diversion } from '../../types';

/**
 * Beheer omleidingen is opgebouwd uit een hook met de toestand (useOmleidingenBeheer) en een paneel met het formulier
 * (OmleidingBewerkPaneel), in src/components/omleidingen. Deze proef loopt de knoppen af op de plaatsen waar die
 * samenkomen: de lijst, het formulier, de bijlagen, het menu en de vensters. Doet de juiste knop het juiste, met de
 * juiste omleiding? Alles loopt via het echte scherm, met een vaste klok en verzonnen gegevens.
 */
const server = vi.hoisted(() => ({
  /** Alles wat het scherm vroeg, in volgorde: bewaren, bijlagen, lezen en opnieuw ophalen. */
  gevraagd: [] as unknown[][],
  /** Zolang deze belofte openstaat, antwoordt de server niet. */
  poort: null as Promise<void> | null,
}));
vi.mock('../../lib/api', () => ({
  apiJson: vi.fn(async (adres: string) => { server.gevraagd.push(['lees', adres]); return []; }),
  apiFetch: vi.fn(async (adres: string, opties?: { method?: string; body?: string }) => {
    const { slot, filename } = JSON.parse(opties?.body ?? '{}') as { slot?: number; filename?: string };
    server.gevraagd.push(slot ? [opties?.method, adres, slot, filename] : [opties?.method, adres]);
    await server.poort;
    return new Response('{}', { status: 200 });
  }),
}));
vi.mock('../../lib/dataUrl', () => ({ leesAlsDataUrl: vi.fn(async () => 'data:application/pdf;base64,') }));

import { ManageDiversionsView } from './ManageDiversionsView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

const omleiding = (id: string, title: string, startDate: string, endDate?: string, extra: Partial<Diversion> = {}): Diversion =>
  ({ id, line: 'Alle', title, description: `Uitleg bij ${title}`, startDate, endDate, ...extra });
const MARKT = omleiding('o-markt', 'Markt afgesloten', '2026-11-02', '2026-11-20', { line: '883, 884', location: 'Dorpsplein' });
const BRUG = omleiding('o-brug', 'Brug dicht', '2026-11-16');
const WEG = omleiding('o-weg', 'Wegenwerken', '2026-10-01', '2026-10-20', { line: '12', bijlagen: [{ slot: 1, filename: 'plan.pdf' }] as Diversion['bijlagen'] });
const DRIE = [BRUG, WEG, MARKT];
const BASIS = '/beheer/omleidingen';

/** Hoe de server op een bewaring antwoordt: gelukt, of geweigerd met een fout bij een veld. */
let lukt = true;
let veldfouten: Record<string, string> = {};
/** Is het scherm breed genoeg voor het paneel naast de lijst? */
let breed = false;
const breedteluisteraars = new Set<() => void>();
const maakBreed = async () => { await act(async () => { breed = true; breedteluisteraars.forEach((f) => f()); }); await wacht(500); };

beforeEach(() => {
  // Donderdag 5 november 2026.
  vi.useFakeTimers({ now: new Date('2026-11-05T09:00:00.000Z') });
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() { return breed && query.includes('min-width'); },
    media: query,
    addEventListener: (_: string, f: () => void) => breedteluisteraars.add(f),
    removeEventListener: (_: string, f: () => void) => breedteluisteraars.delete(f),
  }));
  window.history.replaceState(null, '', BASIS);
  Object.assign(server, { gevraagd: [], poort: null });
  lukt = true; veldfouten = {}; breed = false;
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
/** De lijst zoals ze van de server binnenkomt, bijvoorbeeld na een wijziging door iemand anders. */
let zetLijst: (lijst: Diversion[]) => void = () => {};
/** Het echte scherm, met een lijst die alles overneemt wat bewaard wordt, zoals de datalaag. */
const teken = async (start: Diversion[], { perRecord = true, adres = '' } = {}) => {
  window.history.replaceState(null, '', BASIS + adres);
  function Scherm() {
    const [lijst, setLijst] = useState(start);
    zetLijst = setLijst;
    const schrijf = async (soort: string, wat: unknown, nieuw: Diversion[], opFouten?: (fouten: Record<string, string>) => void) => {
      server.gevraagd.push([soort, wat]);
      await server.poort;
      if (lukt) setLijst(nieuw); else opFouten?.(veldfouten);
      return lukt;
    };
    const perStuk = {
      onSaveDiversion: (d: Diversion, op?: (fouten: Record<string, string>) => void) => schrijf('bewaar', d, lijst.map((x) => (x.id === d.id ? d : x)), op),
      onCreateDiversion: (d: Diversion, op?: (fouten: Record<string, string>) => void) => schrijf('voeg toe', d, [...lijst, d], op),
      onDeleteDiversion: (id: string) => schrijf('verwijder', id, lijst.filter((x) => x.id !== id)),
    };
    return <ManageDiversionsView diversions={lijst} onSave={(nieuw) => { void schrijf('lijst', nieuw, nieuw); }} {...(perRecord ? perStuk : {})} onHerlaad={() => { server.gevraagd.push(['herlaad']); }} />;
  }
  render(<Scherm />);
  await wacht(500);
};

/** De vensters die open staan, het onderste eerst. Een venster dat aan het sluiten is, is meteen inert. */
const vensters = () => [...document.querySelectorAll('[role="dialog"]')].filter((el) => !el.closest('[inert]'));
const titels = () => vensters().map((el) => el.querySelector('h2')!.textContent);
/** De knoppen met die naam in het bovenste venster, of op het scherm als er geen venster open staat. */
const knoppen = (naam: string) => [...(vensters().at(-1) ?? document).querySelectorAll('button')]
  .filter((knop) => !knop.closest('[inert]') && (knop.getAttribute('aria-label') ?? knop.textContent!.trim()) === naam);
/** Klikt op de knop met die naam; staan er meer (Nieuwe omleiding in de kop en in het lege paneel), dan op de zoveelste. */
const klik = async (naam: string, [welke, aantal] = [1, 1]) => {
  expect(knoppen(naam), naam).toHaveLength(aantal);
  await act(async () => { fireEvent.click(knoppen(naam)[welke - 1]); });
  await wacht(500);
};
const kiesInMenu = async (naam: string) => {
  await klik('Meer acties');
  const keuze = [...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent!.trim() === naam)!;
  await act(async () => { fireEvent.click(keuze); });
  await wacht(500);
};

/** De rijen van de lijst met hun titel, en welke rij als open gemarkeerd staat. */
const rijen = () => [...document.querySelectorAll('ul[aria-label="Omleidingen"] h3')];
const namen = () => rijen().map((h) => h.textContent!.replace(/^.* · /, ''));
const gemarkeerd = () => [...document.querySelectorAll('[aria-current="true"] h3')].map((h) => h.getAttribute('data-vt-record'));
const kiesRij = async (id: string) => {
  await act(async () => { fireEvent.click(rijen().find((h) => h.getAttribute('data-vt-record') === id)!.closest('button')!); });
  await wacht(500);
};

const VELDEN = { lijn: 'line', plaats: 'location', titel: 'title', omschrijving: 'description', start: 'startDate', eind: 'endDate' } as const;
type Veld = keyof typeof VELDEN;
const vorm = () => document.getElementById('omleiding-form') as HTMLFormElement | null;
const vak = (naam: Veld) => document.getElementById(`omleiding-${naam}`) as HTMLInputElement;
const vul = async (naam: Veld, waarde: string) => {
  await act(async () => { fireEvent.focus(vak(naam)); fireEvent.change(vak(naam), { target: { value: waarde } }); fireEvent.blur(vak(naam)); });
  await wacht();
};
const toets = async (key: string) => { await act(async () => { fireEvent.keyDown(vak('lijn'), { key }); }); };
const typLijn = async (tekst: string) => { await act(async () => { fireEvent.change(vak('lijn'), { target: { value: tekst } }); }); };
const lijnen = () => [...vorm()!.querySelectorAll('button[aria-label^="Lijn "]')].map((k) => /^Lijn (.*) verwijderen$/.exec(k.getAttribute('aria-label')!)![1]);
/** De tekst onder elk veld met een fout. */
const fouten = () => Object.fromEntries((Object.keys(VELDEN) as Veld[]).map((v) => [v, document.getElementById(`omleiding-${v}-fout`)?.textContent]).filter(([, tekst]) => tekst));
/** Wat er verder onder een veld staat: de uitleg, en de melding van een datumveld zelf. */
const bij = (naam: Veld) => (vak(naam).getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent).filter(Boolean);
/** Versturen zoals Enter het doet, zonder dat de browser eerst zelf naar lege velden kijkt. */
const verstuur = async () => { await act(async () => { fireEvent.submit(vorm()!); }); await wacht(500); };
const kiesPdf = async (naam: string) => {
  const keuze = document.getElementById('omleiding-bijlage-upload')!;
  await act(async () => { fireEvent.change(keuze, { target: { files: [new File(['%PDF-1.4'], naam, { type: 'application/pdf' })] } }); });
  await wacht();
};
const pdfs = () => [...vorm()!.querySelectorAll('button[aria-label^="Bijlage "]')].map((k) => /^Bijlage (.*) verwijderen$/.exec(k.getAttribute('aria-label')!)![1]);

/** Alles wat het paneel toont: de kop met zijn regel en zijn fase, en elk veld. */
const paneel = () => {
  const kader = vorm()?.closest('[role="dialog"], section');
  if (!kader) return null;
  const fase = [...kader.querySelectorAll('span')].find((el) => ['Actief', 'Komend', 'Verlopen'].includes(el.textContent!));
  return {
    kop: kader.querySelector('h2')!.textContent, regel: kader.querySelector('p')!.textContent,
    // Een stille badge draagt een bolletje voor haar woord.
    fase: fase && [fase.textContent, fase.querySelector('span') !== null],
    lijnen: lijnen(), plaats: vak('plaats').value, titel: vak('titel').value, omschrijving: vak('omschrijving').value, start: vak('start').value, eind: vak('eind').value, pdfs: pdfs(),
  };
};
const LEEG = {
  kop: 'Nieuwe omleiding', regel: 'Vul de details in en voeg eventueel een PDF toe.', fase: undefined,
  lijnen: [], plaats: '', titel: '', omschrijving: '', start: '05/11/2026', eind: '', pdfs: [],
};
const VAN = {
  'o-markt': { kop: 'Omleiding bewerken', regel: 'Markt afgesloten, lijnen 883 en 884', fase: ['Actief', true], lijnen: ['883', '884'], plaats: 'Dorpsplein', titel: 'Markt afgesloten', omschrijving: 'Uitleg bij Markt afgesloten', start: '02/11/2026', eind: '20/11/2026', pdfs: [] },
  'o-brug': { kop: 'Omleiding bewerken', regel: 'Brug dicht, alle lijnen', fase: ['Komend', true], lijnen: ['Alle'], plaats: '', titel: 'Brug dicht', omschrijving: 'Uitleg bij Brug dicht', start: '16/11/2026', eind: '', pdfs: [] },
  'o-weg': { kop: 'Omleiding bewerken', regel: 'Wegenwerken, lijn 12', fase: ['Verlopen', false], lijnen: ['12'], plaats: '', titel: 'Wegenwerken', omschrijving: 'Uitleg bij Wegenwerken', start: '01/10/2026', eind: '20/10/2026', pdfs: ['plan.pdf'] },
};
const VRAAG = 'Wijzigingen niet bewaren?';
const LEEG_PANEEL = 'Kies een omleiding om te bewerken, of maak een nieuwe.';
/** Welke omleiding staat open, volgens het adres en volgens de lijst? */
const open = () => [window.location.pathname.slice(BASIS.length), ...gemarkeerd()];

describe('Beheer omleidingen, de lijst en het paneel', () => {
  it.each(['o-markt', 'o-brug', 'o-weg'] as const)('een rij opent haar eigen omleiding, en sluiten ruimt alles weer op (%s)', async (id) => {
    await teken(DRIE);
    expect(namen()).toEqual(['Markt afgesloten', 'Brug dicht', 'Wegenwerken']);
    expect([paneel(), open()]).toEqual([null, ['']]);
    await kiesRij(id);
    expect(paneel()).toEqual(VAN[id]);
    expect(open()).toEqual([`/${id}`, id]);
    await klik('Sluiten');
    expect([paneel(), open(), server.gevraagd]).toEqual([null, [''], []]);
  });

  it('een nieuwe omleiding begint leeg en vandaag, vanuit de kop, de lege lijst en het lege paneel', async () => {
    await teken([]);
    expect(document.body.textContent).toContain('Nog geen omleidingen');
    await klik('Nieuwe omleiding', [2, 2]);
    expect([paneel(), open()]).toEqual([LEEG, ['']]);
    cleanup();

    await teken(DRIE);
    await kiesRij('o-markt');
    await klik('Annuleren');
    await klik('Nieuwe omleiding');
    expect([paneel(), open()]).toEqual([LEEG, ['']]);
    cleanup();

    breed = true;
    await teken(DRIE);
    await klik('Annuleren');
    expect(document.body.textContent).toContain(LEEG_PANEEL);
    await klik('Nieuwe omleiding', [2, 2]);
    expect([paneel(), open()]).toEqual([LEEG, ['']]);
    cleanup();

    // Zonder omleidingen staat er geen leeg paneel naast de lege lijst.
    await teken([]);
    expect([knoppen('Nieuwe omleiding').length, document.body.textContent!.includes(LEEG_PANEEL)]).toEqual([2, false]);
  });

  it('op een breed scherm staat de eerste omleiding al open, tenzij het adres er een noemt', async () => {
    breed = true;
    await teken(DRIE);
    expect([paneel(), open()]).toEqual([VAN['o-markt'], ['', 'o-markt']]);
    cleanup();
    await teken(DRIE, { adres: '/o-brug' });
    expect([paneel(), open()]).toEqual([VAN['o-brug'], ['/o-brug', 'o-brug']]);
    // Een andere omleiding krijgt een vers formulier, de velden van de vorige gaan weg.
    const vorigVeld = vak('titel');
    await kiesRij('o-weg');
    expect([paneel(), vorigVeld.isConnected]).toEqual([VAN['o-weg'], false]);
  });

  it('na Annuleren blijft het paneel leeg op een breed scherm, na het kruisje niet', async () => {
    await teken(DRIE);
    await kiesRij('o-brug');
    await klik('Sluiten');
    await maakBreed();
    expect(paneel()).toEqual(VAN['o-markt']);
    await klik('Annuleren');
    await wacht(2000);
    expect([paneel(), open()]).toEqual([null, ['']]);
    expect(document.body.textContent).toContain(LEEG_PANEEL);
    await kiesRij('o-weg');
    expect([paneel(), open()]).toEqual([VAN['o-weg'], ['/o-weg', 'o-weg']]);
  });

  it('toont tien verlopen omleidingen en daarna de rest, en een link naar een oudere toont ze meteen', async () => {
    const oud = Array.from({ length: 13 }, (_, i) => omleiding(`o-oud-${i + 1}`, `Oud ${i + 1}`, '2026-09-01', `2026-10-${String(28 - i)}`));
    await teken([...oud, MARKT]);
    expect(namen()).toEqual(['Markt afgesloten', ...oud.slice(0, 10).map((d) => d.title)]);
    await klik('Toon 3 oudere11 van 14');
    expect(namen()).toEqual(['Markt afgesloten', ...oud.map((d) => d.title)]);
    cleanup();
    await teken([...oud, MARKT], { adres: '/o-oud-12' });
    expect(namen()).toHaveLength(14);
    expect([paneel()?.titel, open()]).toEqual(['Oud 12', ['/o-oud-12', 'o-oud-12']]);
  });
});

describe('Beheer omleidingen, het formulier', () => {
  it('zet een lijn erbij met een komma, Enter, Tab of door het vak te verlaten, en haalt ze weer weg', async () => {
    await teken(DRIE);
    await kiesRij('o-markt');
    await typLijn('12,');
    expect([lijnen(), vak('lijn').value]).toEqual([['883', '884', '12'], '']);
    for (const [tekst, key] of [['13', 'Enter'], ['14', 'Tab']]) {
      await typLijn(tekst);
      expect([lijnen().includes(tekst), vak('lijn').value]).toEqual([false, tekst]);
      await toets(key);
      expect([lijnen().at(-1), vak('lijn').value]).toEqual([tekst, '']);
    }
    await vul('lijn', '15');
    expect(lijnen()).toEqual(['883', '884', '12', '13', '14', '15']);
    // Backspace wist de laatste alleen als het vak leeg is.
    await typLijn('9'); await toets('Backspace');
    expect(lijnen().at(-1)).toBe('15');
    await typLijn(''); await toets('Backspace');
    expect(lijnen()).toEqual(['883', '884', '12', '13', '14']);
    await klik('Lijn 884 verwijderen');
    const uitleg = () => vorm()!.textContent!.includes('Leeg laten betekent: geldt voor alle lijnen.');
    expect([lijnen(), uitleg()]).toEqual([['883', '12', '13', '14'], false]);
    for (const lijn of lijnen()) await klik(`Lijn ${lijn} verwijderen`);
    expect([lijnen(), uitleg()]).toEqual([[], true]);
  });

  it('zonder lijn geldt een nieuwe omleiding voor alle lijnen, zoals de uitleg bij het veld zegt', async () => {
    await teken(DRIE);
    await klik('Nieuwe omleiding');
    await vul('titel', 'Marathon'); await vul('omschrijving', 'Rijd om via de ring.');
    await klik('Toevoegen');
    expect(fouten()).toEqual({});
    expect(server.gevraagd).toEqual([['voeg toe', expect.objectContaining({ line: 'Alle', title: 'Marathon' })]]);
    expect(paneel()).toBeNull();
  });

  it('haal je alle lijnen weg bij een bestaande omleiding, dan geldt ze voor alle lijnen', async () => {
    breed = true;
    await teken(DRIE, { adres: '/o-markt' });
    for (const lijn of ['883', '884']) await klik(`Lijn ${lijn} verwijderen`);
    await klik('Opslaan');
    expect(fouten()).toEqual({});
    expect(server.gevraagd).toEqual([['bewaar', { ...MARKT, line: 'Alle' }]]);
    expect(paneel()).toEqual({ ...VAN['o-markt'], regel: 'Markt afgesloten, alle lijnen', lijnen: ['Alle'] });
  });

  it('een lijn die nog in het vak staat gaat mee, ook als het vak niet verlaten is', async () => {
    // Op een telefoon blijft de focus in het vak bij een tik op de knop.
    await teken(DRIE);
    await klik('Nieuwe omleiding');
    await vul('titel', 'Marathon'); await vul('omschrijving', 'Rijd om via de ring.');
    await typLijn('883');
    await verstuur();
    await kiesRij('o-markt');
    await typLijn('12, 13');
    await verstuur();
    expect(server.gevraagd.map(([soort, d]) => [soort, (d as Diversion).line])).toEqual([['voeg toe', '883'], ['bewaar', '883, 884, 12, 13']]);
  });

  it('een lijn die je in het vak liet staan telt als onbewaard, en gaat niet naar een andere omleiding', async () => {
    await teken(DRIE);
    await klik('Nieuwe omleiding');
    await typLijn('88');
    await klik('Sluiten');
    await klik('Niet bewaren');
    await kiesRij('o-markt');
    expect(vak('lijn').value).toBe('');
    // Alleen een spatie is niets.
    await typLijn(' ');
    await klik('Sluiten');
    expect([paneel(), knoppen('Niet bewaren')]).toEqual([null, []]);
    await kiesRij('o-markt');
    await typLijn('77');
    await klik('Sluiten');
    await klik('Niet bewaren');
    await klik('Nieuwe omleiding');
    expect(vak('lijn').value).toBe('');
    await klik('Annuleren');
    await kiesRij('o-weg');
    expect(vak('lijn').value).toBe('');
    await verstuur();
    expect(server.gevraagd.map(([soort, d]) => [soort, (d as Diversion).id, (d as Diversion).line])).toEqual([['bewaar', 'o-weg', '12']]);
  });

  it('wie de lijn niet aanraakt, bewaart ze zoals ze er stond', async () => {
    await teken([omleiding('o-oud', 'Oude schrijfwijze', '2026-11-02', undefined, { line: '883/884' })]);
    await kiesRij('o-oud');
    await verstuur();
    expect(server.gevraagd.map(([, d]) => (d as Diversion).line)).toEqual(['883/884']);
  });

  it('bewaart een omleiding met wat er in elk veld staat, en sluit', async () => {
    await teken(DRIE);
    await kiesRij('o-markt');
    await klik('Lijn 884 verwijderen');
    await typLijn('885,');
    await vul('plaats', '  Station '); await vul('titel', 'Station dicht'); await vul('omschrijving', 'Rijd om via de ring.');
    await vul('start', '03/11/2026'); await vul('eind', '25/11/2026');
    await klik('Opslaan');
    expect(server.gevraagd).toEqual([['bewaar', { id: 'o-markt', line: '883, 885', location: 'Station', title: 'Station dicht', description: 'Rijd om via de ring.', startDate: '2026-11-03', endDate: '2026-11-25' }]]);
    expect([paneel(), open(), namen()]).toEqual([null, [''], ['Station dicht', 'Brug dicht', 'Wegenwerken']]);
  });

  it('zet elke fout van de server bij haar eigen veld, en die gaat weg zodra dat veld verandert', async () => {
    lukt = false;
    veldfouten = Object.fromEntries(Object.entries(VELDEN).map(([naam, sleutel]) => [sleutel, `Fout bij ${naam}`]));
    await teken(DRIE);
    await kiesRij('o-markt');
    await klik('Opslaan');
    const over: Record<string, string> = Object.fromEntries(Object.keys(VELDEN).map((naam) => [naam, `Fout bij ${naam}`]));
    expect([fouten(), open()]).toEqual([over, ['/o-markt', 'o-markt']]);
    for (const [naam, waarde] of [['lijn', '12'], ['plaats', 'Kerk'], ['titel', 'Kerk dicht'], ['omschrijving', 'Rijd om.'], ['start', '04/11/2026'], ['eind', '26/11/2026']] as const) {
      await vul(naam, waarde);
      delete over[naam];
      expect(fouten()).toEqual(over);
    }
  });

  it('stuurt niets weg zolang de titel of de omschrijving leeg is', async () => {
    await teken(DRIE);
    await kiesRij('o-markt');
    await vul('titel', ' '); await vul('omschrijving', ' ');
    await verstuur();
    expect([fouten(), server.gevraagd]).toEqual([{ titel: 'Vul een titel in', omschrijving: 'Vul een omschrijving in' }, []]);
    expect(paneel()?.kop).toBe('Omleiding bewerken');
  });

  it('neemt geen start na het einde aan en geen einde voor de start', async () => {
    await teken(DRIE);
    await kiesRij('o-markt');
    await vul('start', '21/11/2026');
    await vul('eind', '01/11/2026');
    expect([bij('start'), bij('eind')]).toEqual([['Uiterlijk 20/11/2026.'], ['Leeg = tot hij verwijderd wordt.', 'Vroegst 02/11/2026.']]);
    await vul('start', '20/11/2026');
    await vul('eind', '20/11/2026');
    await klik('Opslaan');
    expect(server.gevraagd).toEqual([['bewaar', { ...MARKT, startDate: '2026-11-20', endDate: '2026-11-20' }]]);
  });

  it('is bezig tot de server antwoordt: Annuleren gaat niet, en nog eens versturen doet niets', async () => {
    let klaar = () => {};
    server.poort = new Promise((los) => { klaar = los; });
    await teken(DRIE);
    await kiesRij('o-brug');
    await vul('titel', 'Brug weer open');
    await klik('Opslaan');
    const stand = () => (['Opslaan', 'Annuleren'].map((naam) => { const [knop] = knoppen(naam); return [knop.disabled, knop.getAttribute('aria-busy')]; }));
    expect(stand()).toEqual([[true, 'true'], [true, null]]);
    await verstuur();
    expect(server.gevraagd).toEqual([['bewaar', { ...BRUG, title: 'Brug weer open' }]]);
    await act(async () => { klaar(); });
    await wacht(500);
    expect([paneel(), namen()]).toEqual([null, ['Markt afgesloten', 'Brug weer open', 'Wegenwerken']]);
  });
});

describe('Beheer omleidingen, een nieuwe omleiding en de bijlagen', () => {
  it('maakt eerst de omleiding, laadt dan de wachtende PDF\'s op en haalt daarna alles opnieuw op', async () => {
    await teken(DRIE);
    await klik('Nieuwe omleiding');
    await typLijn('7,');
    await vul('titel', 'Kermis'); await vul('omschrijving', 'Rijd om via de kerk.');
    for (const naam of ['een.pdf', 'weg.pdf', 'twee.pdf']) await kiesPdf(naam);
    await klik('Bijlage weg.pdf verwijderen');
    expect([pdfs(), server.gevraagd]).toEqual([['een.pdf', 'twee.pdf'], []]);
    let klaar = () => {};
    // De server maakt de omleiding meteen, en laat op de eerste PDF wachten.
    const poort = new Promise<void>((los) => { klaar = los; });
    await act(async () => { fireEvent.click(knoppen('Toevoegen')[0]); server.poort = poort; });
    await wacht(500);
    const nieuw = server.gevraagd[0][1] as Diversion;
    expect(nieuw).toEqual({ id: expect.stringMatching(/^[\w-]{8,}$/), line: '7', title: 'Kermis', description: 'Rijd om via de kerk.', startDate: '2026-11-05' });
    expect([knoppen('PDF uploaden…').length, knoppen('Annuleren')[0].disabled]).toEqual([1, true]);
    await act(async () => { klaar(); });
    await wacht(500);
    expect(server.gevraagd.slice(1)).toEqual([
      ['POST', `/api/diversions/${nieuw.id}/bijlage`, 1, 'een.pdf'],
      ['POST', `/api/diversions/${nieuw.id}/bijlage`, 2, 'twee.pdf'],
      ['herlaad'],
    ]);
    expect([paneel(), open(), namen()]).toEqual([null, [''], ['Markt afgesloten', 'Kermis', 'Brug dicht', 'Wegenwerken']]);
    // De volgende nieuwe omleiding begint zonder de PDF's van de vorige, ook als die niet bewaard werd.
    await klik('Nieuwe omleiding');
    expect(paneel()).toEqual(LEEG);
    await kiesPdf('drie.pdf');
    expect(pdfs()).toEqual(['drie.pdf']);
    await klik('Annuleren');
    await klik('Niet bewaren');
    await klik('Nieuwe omleiding');
    expect(paneel()).toEqual(LEEG);
  });

  it('laadt bij een bestaande omleiding een PDF meteen op, op de eerste vrije plaats, en haalt er een weg', async () => {
    await teken(DRIE);
    await kiesRij('o-weg');
    await kiesPdf('kaart.pdf');
    expect(server.gevraagd).toEqual([['POST', '/api/diversions/o-weg/bijlage', 2, 'kaart.pdf'], ['herlaad']]);
    server.gevraagd = [];
    await klik('Bijlage plan.pdf verwijderen');
    expect(server.gevraagd).toEqual([['DELETE', '/api/diversions/o-weg/bijlage/1'], ['herlaad']]);
    expect(paneel()?.kop).toBe('Omleiding bewerken');
  });

  it('bewaart, voegt toe en verwijdert met de hele lijst als er geen bewaring per omleiding is', async () => {
    await teken([MARKT, BRUG], { perRecord: false });
    await kiesRij('o-brug');
    await vul('plaats', 'Kaai');
    await klik('Opslaan');
    await klik('Nieuwe omleiding');
    await typLijn('7,'); await vul('titel', 'Kermis'); await vul('omschrijving', 'Rijd om.');
    await klik('Toevoegen');
    await kiesRij('o-markt');
    await kiesInMenu('Verwijderen');
    const kaai = { ...BRUG, location: 'Kaai' };
    const kermis = expect.objectContaining({ line: '7', title: 'Kermis' });
    expect(server.gevraagd).toEqual([['lijst', [MARKT, kaai]], ['lijst', [MARKT, kaai, kermis]], ['lijst', [kaai, kermis]]]);
    expect([paneel(), open(), namen()]).toEqual([null, [''], ['Kermis', 'Brug dicht']]);
  });
});

describe('Beheer omleidingen, het menu en onbewaarde wijzigingen', () => {
  it('Mailen en Wijzigingsgeschiedenis openen hun eigen venster, voor de omleiding die openstaat', async () => {
    await teken(DRIE);
    await kiesRij('o-brug');
    await kiesInMenu('Mailen…');
    expect(titels()).toEqual(['Omleiding bewerken', 'Omleiding mailen']);
    expect(vensters().at(-1)!.textContent).toContain('Brug dicht');
    expect(server.gevraagd).toEqual([['lees', '/api/mails/verzendlijsten']]);
    await klik('Sluiten');
    server.gevraagd = [];
    await kiesInMenu('Wijzigingsgeschiedenis');
    expect(titels()).toEqual(['Omleiding bewerken', 'Wijzigingsgeschiedenis']);
    expect(vensters().at(-1)!.textContent).toContain('Brug dicht, alle lijnen');
    expect(server.gevraagd).toEqual([['lees', '/api/activity/diversion/o-brug']]);
    await klik('Sluiten');
    expect([titels(), paneel()]).toEqual([['Omleiding bewerken'], VAN['o-brug']]);
  });

  it.each([false, true])('Verwijderen neemt de omleiding die openstaat weg, ook met een onbewaarde wijziging (breed scherm: %s)', async (scherm) => {
    breed = scherm;
    await teken(DRIE);
    await kiesRij('o-brug');
    await vul('titel', 'Half getypt');
    await kiesInMenu('Verwijderen');
    expect([server.gevraagd, namen(), titels()]).toEqual([[['verwijder', 'o-brug']], ['Markt afgesloten', 'Wegenwerken'], []]);
    // Op een breed scherm komt de volgende omleiding in de plaats.
    expect([paneel(), open()]).toEqual(scherm ? [VAN['o-weg'], ['', 'o-weg']] : [null, ['']]);
  });

  it.each(['Annuleren', 'Sluiten'])('%s vraagt op een smal scherm eerst of de wijzigingen weg mogen', async (knop) => {
    await teken(DRIE);
    await kiesRij('o-brug');
    await vul('plaats', 'Kaai');
    await klik(knop);
    expect(titels()).toEqual(['Omleiding bewerken', VRAAG]);
    await klik('Verder bewerken');
    expect([titels(), paneel()]).toEqual([['Omleiding bewerken'], { ...VAN['o-brug'], plaats: 'Kaai' }]);
    await klik(knop);
    await klik('Niet bewaren');
    expect([titels(), paneel(), open(), server.gevraagd]).toEqual([[], null, [''], []]);
  });

  it('op een breed scherm vragen Annuleren, een andere rij en Nieuwe omleiding dat ook', async () => {
    breed = true;
    await teken(DRIE);
    await kiesRij('o-brug');
    await vul('plaats', 'Kaai');
    const stappen: [() => Promise<void>, unknown[]][] = [
      [() => kiesRij('o-weg'), [VAN['o-weg'], ['/o-weg', 'o-weg']]],
      [() => klik('Nieuwe omleiding'), [LEEG, ['']]],
      [() => klik('Annuleren'), [null, ['']]],
    ];
    for (const [stap, daarna] of stappen) {
      const voor = [paneel(), open()];
      await stap();
      expect(titels()).toEqual([VRAAG]);
      await klik('Verder bewerken');
      expect([titels(), paneel(), open()]).toEqual([[], ...voor]);
      await stap();
      await klik('Niet bewaren');
      expect([titels(), paneel(), open()]).toEqual([[], ...daarna]);
      if (daarna[0]) await vul('titel', 'Half getypt');
    }
    expect(server.gevraagd).toEqual([]);
  });

  it('op een breed scherm blijft een bewaarde omleiding open, en daarna is er niets meer te vragen', async () => {
    breed = true;
    await teken(DRIE);
    await kiesRij('o-brug');
    await vul('plaats', 'Kerk');
    await klik('Opslaan');
    expect([server.gevraagd, paneel(), open()]).toEqual([[['bewaar', { ...BRUG, location: 'Kerk' }]], { ...VAN['o-brug'], plaats: 'Kerk' }, ['/o-brug', 'o-brug']]);
    await kiesRij('o-weg');
    expect([titels(), paneel()]).toEqual([[], VAN['o-weg']]);
    await klik('Nieuwe omleiding');
    await typLijn('7,'); await vul('titel', 'Kermis'); await vul('omschrijving', 'Rijd om.');
    await klik('Toevoegen');
    expect([paneel()?.kop, paneel()?.regel, gemarkeerd().length]).toEqual(['Omleiding bewerken', 'Kermis, lijn 7', 1]);
  });

  it('op een breed scherm blijft je invoer staan als iemand anders die omleiding intussen weghaalt', async () => {
    breed = true;
    await teken(DRIE);
    await kiesRij('o-brug');
    await vul('titel', 'Half getypt');
    await act(async () => { zetLijst([MARKT, WEG]); });
    await wacht(500);
    expect([namen(), gemarkeerd(), paneel()?.titel]).toEqual([['Markt afgesloten', 'Wegenwerken'], [], 'Half getypt']);
  });
});
