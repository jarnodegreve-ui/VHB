import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { fireEvent } from '@testing-library/react';
import { CoverageView } from './CoverageView';
import { voorrangVoor } from '../components/dekking/InstellenPaneel';
import { fetchCoverageConfig, fetchCoverageGaps, saveCoverageConfig } from '../lib/coverage';

// React's act(...) verwacht deze vlag in een testomgeving.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Config met bestaande dag-types: zo verifiëren we dat een nieuw dag-type
// bovenaan verschijnt (anders verdwijnt het onder de lange chips-lijsten en
// lijkt "+ Dag-type" niets te doen — dat was de bug).
vi.mock('../lib/coverage', () => ({
  fetchCoverageConfig: vi.fn().mockResolvedValue({
    services: ['4101', '4102', '4103'],
    dayTypes: [
      { name: 'schooldag', services: ['4101'] },
      { name: 'zaterdag', services: [] },
    ],
    weekdays: ['zondag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'zaterdag'],
    overrides: [],
  }),
  fetchCoverageGaps: vi.fn().mockResolvedValue({ from: '', to: '', days: [] }),
  fetchExpectationCheck: vi.fn().mockResolvedValue({ from: '', to: '', dagen: 0, afwijkingen: [] }),
  saveCoverageConfig: vi.fn().mockResolvedValue({ success: true }),
}));
vi.mock('../lib/availability', () => ({
  fetchAvailability: vi.fn().mockResolvedValue({ drivers: [], days: [] }),
}));

const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };
const findBtn = (c: HTMLElement, re: RegExp) =>
  [...c.querySelectorAll('button')].find((b) => re.test(b.textContent || ''));
const nameInputs = (c: HTMLElement) =>
  [...c.querySelectorAll('input[placeholder="Naam dag-type"]')] as HTMLInputElement[];
// Het paneel Instellen is een eigen chunk (14-12): na de klik op Instellen
// staat eerst het skelet er, het paneel zelf zodra de module binnen is. Op een
// drukke machine is dat niet binnen twee microtaken, dus wachten we erop.
const paneelStaatEr = async (c: HTMLElement) => {
  // De module binnen act laten binnenkomen (zo ziet React het laden).
  await act(async () => {
    await import('../components/dekking/InstellenPaneel');
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
  await vi.waitFor(async () => {
    await flush();
    expect(findBtn(c, /Dag-type/i)).toBeTruthy();
  }, { timeout: 10_000, interval: 10 });
};

// Elke proef ruimt haar scherm op, ook als ze halverwege faalt. Bleef er een
// scherm staan, dan vochten twee schermen om de maand in het adres (het ene
// zet ze, het andere haalt ze weg) en liep de volgende proef vast in een lus.
const schermen: { root: ReturnType<typeof createRoot>; container: HTMLElement }[] = [];
const zetScherm = async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  schermen.push({ root, container });
  await act(async () => { root.render(<CoverageView />); });
  await flush();
  return { container, root };
};
afterEach(async () => {
  for (const { root, container } of schermen.splice(0)) {
    await act(async () => { root.unmount(); });
    container.remove();
  }
});

describe('CoverageView, dag-type toevoegen', () => {
  it('voegt een leeg dag-type bovenaan de lijst toe', async () => {
    const { container, root } = await zetScherm();

    await act(async () => { findBtn(container, /Instellen/i)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await paneelStaatEr(container);

    expect(nameInputs(container).map((i) => i.value)).toEqual(['schooldag', 'zaterdag']);

    await act(async () => { findBtn(container, /Dag-type/i)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush();

    const values = nameInputs(container).map((i) => i.value);
    expect(values).toHaveLength(3);
    expect(values[0]).toBe(''); // nieuw, leeg, bovenaan
    expect(values.slice(1)).toEqual(['schooldag', 'zaterdag']);

    await act(async () => { root.unmount(); });
  });
});

// Het paneel Instellen is een eigen chunk (14-12). Is de module er al (het
// scherm haalt ze op zodra het openstaat), dan staat het paneel er in de klik
// zelf, zonder skelet ertussen. Daarom meet deze proef synchroon, zonder te
// wachten: een opzet die bij elke opening eerst op de import wacht (een
// belofte, dus altijd een tel later) toont hier het skelet en gaat rood.
describe('CoverageView, het paneel Instellen staat er meteen zodra de module geladen is', () => {
  const skelet = (c: HTMLElement) => c.querySelector('[aria-busy="true"]');
  /** Eén synchrone klik: wat er daarna staat is wat de klik zelf tekende. */
  const klikSynchroon = (el: Element | undefined) => {
    act(() => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  };

  it('heropenen en een volgend bezoek tonen het paneel in de klik zelf, en een bewerking overleeft sluiten en heropenen', async () => {
    const { container: eerste } = await zetScherm();
    // De eerste opening: wachten tot de module binnen is.
    klikSynchroon(findBtn(eerste, /Instellen/i));
    await paneelStaatEr(eerste);

    // Een nieuw dag-type met een naam, nog niet opgeslagen.
    klikSynchroon(findBtn(eerste, /Dag-type/i));
    await act(async () => { fireEvent.change(nameInputs(eerste)[0], { target: { value: 'vakantie' } }); });
    expect(nameInputs(eerste).map((i) => i.value)).toEqual(['vakantie', 'schooldag', 'zaterdag']);

    // Sluiten en heropenen, synchroon gemeten: geen skelet, het paneel staat
    // er, en de bewerking ook, want de toestand woont in het scherm.
    klikSynchroon(findBtn(eerste, /Instellen/i));
    expect(nameInputs(eerste)).toHaveLength(0);
    klikSynchroon(findBtn(eerste, /Instellen/i));
    expect(skelet(eerste)).toBeNull();
    expect(nameInputs(eerste).map((i) => i.value)).toEqual(['vakantie', 'schooldag', 'zaterdag']);

    // Een volgend bezoek aan het scherm: het paneel staat er bij de eerste
    // klik, ook synchroon gemeten.
    const { container: tweede } = await zetScherm();
    klikSynchroon(findBtn(tweede, /Instellen/i));
    expect(skelet(tweede)).toBeNull();
    expect(findBtn(tweede, /^Opslaan$/)).toBeTruthy();
    // De instellingen van dit bezoek komen zoals altijd van de server.
    await vi.waitFor(async () => {
      await flush();
      expect(nameInputs(tweede).map((i) => i.value)).toEqual(['schooldag', 'zaterdag']);
    }, { timeout: 10_000, interval: 10 });
  });
});

describe('CoverageView, onvolledige rijen blokkeren Opslaan', () => {
  const klik = async (el: Element | undefined) => {
    await act(async () => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush();
  };
  const opent = async () => {
    const { container, root } = await zetScherm();
    await klik(findBtn(container, /Instellen/i));
    await paneelStaatEr(container);
    return { container, root };
  };

  it('een dag-type met diensten maar zonder naam wordt niet bewaard en zegt wat ontbreekt', async () => {
    const save = vi.mocked(saveCoverageConfig);
    save.mockClear();
    const { container, root } = await opent();
    await klik(findBtn(container, /Dag-type/i));
    // Nieuwe kaart staat open: vink een dienst aan, geen naam.
    await klik([...container.querySelectorAll('button')].find((b) => b.textContent === '4102'));
    await klik(findBtn(container, /^Opslaan$/));

    expect(save).not.toHaveBeenCalled();
    const naam = nameInputs(container)[0];
    expect(naam.getAttribute('aria-invalid')).toBe('true');
    const fout = document.getElementById(naam.getAttribute('aria-describedby')!);
    expect(fout?.textContent).toBe('Onvolledig, nog nodig: een naam. Vul aan of verwijder de rij.');
    // Focus gaat naar de rij met het probleem.
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(document.activeElement).toBe(naam);

    // Aanvullen wist de fout, daarna gaat Opslaan wel door.
    await act(async () => { fireEvent.change(naam, { target: { value: 'vakantie' } }); });
    expect(naam.getAttribute('aria-invalid')).toBeNull();
    await klik(findBtn(container, /^Opslaan$/));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].dayTypes.map((d) => d.name)).toEqual(['vakantie', 'schooldag', 'zaterdag']);

    await act(async () => { root.unmount(); });
    container.remove();
  });

  it('een volledig lege nieuwe rij valt stil weg, zoals vroeger', async () => {
    const save = vi.mocked(saveCoverageConfig);
    save.mockClear();
    const { container, root } = await opent();
    await klik(findBtn(container, /Dag-type/i));
    await klik(findBtn(container, /^Opslaan$/));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].dayTypes.map((d) => d.name)).toEqual(['schooldag', 'zaterdag']);
    await act(async () => { root.unmount(); });
    container.remove();
  });
});

// De dekking stopt op de grens van de planning (24-11): de server geeft geen
// dagen na `planningTot`. Een maand (deels) na die dag zegt dat in woorden en
// nooit "Alle verwachte diensten zijn ingevuld" voor dagen zonder planning.
describe('CoverageView, de grens van de planning', () => {
  const GRENS = '2027-01-03';
  const dag = (date: string, missing: string[]) => ({ date, dayType: 'schooldag', expected: 1, covered: 1 - missing.length, missing, unknown: [] });
  const gaten = vi.mocked(fetchCoverageGaps);
  afterEach(() => { gaten.mockReset(); gaten.mockResolvedValue({ from: '', to: '', days: [] }); });
  const open = async (maand: string) => {
    window.history.replaceState(null, '', `/openstaande-diensten/${maand}`);
    const { container, root } = await zetScherm();
    return { container, root, sluit: async () => { await act(async () => { root.unmount(); }); container.remove(); } };
  };
  const wacht = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); await flush(); };
  const klikVolgende = async (c: HTMLElement) => {
    await act(async () => { c.querySelector<HTMLButtonElement>('button[aria-label="Volgende maand"]')!.click(); });
    await flush();
  };

  it('januari 2027 (grens 3/1): de open diensten tot de grens, plus de regel', async () => {
    gaten.mockResolvedValue({ from: '2027-01-01', to: '2027-01-31', days: [dag('2027-01-02', ['4101'])], planningTot: GRENS });
    const { container, sluit } = await open('2027-01');
    await wacht();
    expect(container.textContent).toContain('De planning loopt tot en met 03/01/2027.');
    expect(container.textContent).toContain('1 niet-ingevulde dienst deze maand');
    expect(container.textContent).not.toContain('Nog geen planning');
    await sluit();
  });

  // Tegenlezing 25-11: "Geen openstaande diensten in januari 2027. Alle
  // verwachte diensten zijn ingevuld." ging over de hele maand, ook over de
  // dagen na de grens zonder planning. De lege staat spreekt nu alleen over
  // de dagen tot en met de grens.
  it('januari zonder open diensten tot de grens: de lege staat spreekt alleen over de dagen t/m de grens', async () => {
    gaten.mockResolvedValue({ from: '2027-01-01', to: '2027-01-31', days: [dag('2027-01-02', [])], planningTot: GRENS });
    const { container, sluit } = await open('2027-01');
    await wacht();
    expect(container.textContent).toContain('Geen openstaande diensten t/m 03/01/2027.');
    expect(container.textContent).toContain('Alle verwachte diensten t/m 03/01/2027 zijn ingevuld.');
    // Ook de kopregel boven de lijst spreekt alleen over de dagen t/m de grens.
    expect(container.textContent).not.toContain('Alle verwachte diensten zijn ingevuld');
    expect(container.textContent).not.toContain('Geen openstaande diensten in januari 2027.');
    expect(container.textContent).toContain('De planning loopt tot en met 03/01/2027.');
    await sluit();
  });

  it('een maand die precies op de grens eindigt: de lege staat zoals vroeger, geen regel', async () => {
    gaten.mockResolvedValue({ from: '2027-01-01', to: '2027-01-31', days: [dag('2027-01-02', [])], planningTot: '2027-01-31' });
    const { container, sluit } = await open('2027-01');
    await wacht();
    expect(container.textContent).toContain('Geen openstaande diensten in januari 2027.');
    expect(container.textContent).toContain('Alle verwachte diensten zijn ingevuld.');
    expect(container.textContent).not.toContain('t/m 31/01/2027');
    expect(container.textContent).not.toContain('De planning loopt');
    await sluit();
  });

  it('februari 2027 helemaal na de grens: geen planning, nooit "alles ingevuld"', async () => {
    gaten.mockResolvedValue({ from: '2027-02-01', to: '2027-02-28', days: [], planningTot: GRENS });
    const { container, sluit } = await open('2027-02');
    await wacht();
    expect(container.textContent).toContain('Nog geen planning voor februari 2027.');
    expect(container.textContent).toContain('De planning loopt tot en met 03/01/2027.');
    expect(container.textContent).not.toContain('Alle verwachte diensten zijn ingevuld');
    expect(container.textContent).not.toContain('Geen openstaande diensten');
    expect(container.textContent).not.toContain('Alleen dagen met gaten');
    await sluit();
  });

  it('zonder grens in het antwoord (geen grens of een leesfout): zoals vroeger, geen regel', async () => {
    gaten.mockResolvedValue({ from: '2027-02-01', to: '2027-02-28', days: [], planningTot: null });
    const { container, sluit } = await open('2027-02');
    await wacht();
    expect(container.textContent).toContain('Geen openstaande diensten in februari 2027.');
    expect(container.textContent).not.toContain('De planning loopt');
    expect(container.textContent).not.toContain('Nog geen planning');
    await sluit();
  });

  it('een maand die eindigt vóór de grens: geen regel', async () => {
    gaten.mockResolvedValue({ from: '2026-12-01', to: '2026-12-31', days: [dag('2026-12-02', [])], planningTot: GRENS });
    const { container, sluit } = await open('2026-12');
    await wacht();
    expect(container.textContent).not.toContain('De planning loopt');
    await sluit();
  });

  it('snelle maandwissel: de regel van januari blijft niet staan terwijl februari laadt', async () => {
    let februari!: (v: Awaited<ReturnType<typeof fetchCoverageGaps>>) => void;
    gaten.mockImplementation(async (van) => (van.startsWith('2027-01')
      ? { from: van, to: '2027-01-31', days: [dag('2027-01-02', ['4101'])], planningTot: GRENS }
      : new Promise((r) => { februari = r; })));
    const { container, sluit } = await open('2027-01');
    await wacht();
    expect(container.textContent).toContain('De planning loopt tot en met 03/01/2027.');
    await klikVolgende(container);
    // Februari is onderweg: geen regel en geen telling van januari.
    expect(container.textContent).toContain('Februari 2027');
    expect(container.textContent).not.toContain('De planning loopt');
    expect(container.textContent).not.toContain('niet-ingevulde');
    await act(async () => { februari({ from: '2027-02-01', to: '2027-02-28', days: [], planningTot: GRENS }); });
    await wacht();
    expect(container.textContent).toContain('Nog geen planning voor februari 2027.');
    await sluit();
  });

  it('een laat antwoord van januari raakt februari niet meer', async () => {
    let januari!: (v: Awaited<ReturnType<typeof fetchCoverageGaps>>) => void;
    gaten.mockImplementation(async (van) => (van.startsWith('2027-01')
      ? new Promise((r) => { januari = r; })
      : { from: van, to: '2027-02-28', days: [], planningTot: GRENS }));
    const { container, sluit } = await open('2027-01');
    await klikVolgende(container);
    await wacht();
    expect(container.textContent).toContain('Nog geen planning voor februari 2027.');
    await act(async () => { januari({ from: '2027-01-01', to: '2027-01-31', days: [dag('2027-01-02', ['4101'])], planningTot: '2027-01-31' }); });
    await wacht();
    expect(container.textContent).toContain('Nog geen planning voor februari 2027.');
    expect(container.textContent).toContain('De planning loopt tot en met 03/01/2027.');
    expect(container.textContent).not.toContain('niet-ingevulde');
    await sluit();
  });
});

// De dag herkent zijn lijst uit de planning (14-12, shared/dekkingHerkenning.ts):
// de server stuurt bij zo'n dag een opmerking mee. Ze staat bij de dag zonder
// dat je iets moet aantikken, want een andere lijst dan voorspeld is nooit stil.
describe('CoverageView, de opmerking bij de lijst van een dag', () => {
  const gaten = vi.mocked(fetchCoverageGaps);
  afterEach(() => { gaten.mockReset(); gaten.mockResolvedValue({ from: '', to: '', days: [] }); });
  const HERKEND = 'Herkend uit de planning: “vakantie”. Kolom B gaf “schooldag”.';
  const VAST = 'Gepland maar niet op deze lijst: 7216.';
  const open = async () => {
    gaten.mockResolvedValue({
      from: '2027-01-01', to: '2027-01-31', planningTot: '2027-01-31',
      days: [
        // Herkend: de badge toont de herkende lijst, de herkomst beschrijft de voorspelde.
        { date: '2027-01-05', dayType: 'vakantie', expected: 2, covered: 1, missing: ['4102'], bron: { soort: 'periode', vanaf: '2026-09-01', code: '22' }, opmerking: { soort: 'herkend', tekst: HERKEND } },
        // Een uitzondering blijft staan; kolom B zei een andere soort dag.
        { date: '2027-01-06', dayType: 'schooldag', expected: 2, covered: 1, missing: ['2103'], bron: { soort: 'uitzondering', from: '2027-01-06', to: '2027-01-06', anders: { code: '33', label: 'Woensdag schoolvakantie' } }, opmerking: { soort: 'vast', tekst: VAST } },
        // Een gewone dag: geen opmerking.
        { date: '2027-01-07', dayType: 'schooldag', expected: 2, covered: 1, missing: ['2102'], bron: { soort: 'basis' } },
      ],
    });
    window.history.replaceState(null, '', '/openstaande-diensten/2027-01');
    const { container } = await zetScherm();
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await flush();
    const rij = (datum: string) => container.querySelector<HTMLElement>(`tr[data-record="${datum}"]`)!;
    return { container, rij };
  };

  it('staat in de rij van de dag, zonder tik, in de tabel en in de telefoonlijst', async () => {
    const { container, rij } = await open();
    expect(rij('2027-01-05').textContent).toContain(HERKEND);
    expect(rij('2027-01-06').textContent).toContain(VAST);
    expect(rij('2027-01-07').textContent).not.toMatch(/Herkend|Gepland maar|Ook gepland|Geen lijst past/);
    expect(container.querySelector('li[data-record="2027-01-05"]')!.textContent).toContain(HERKEND);
    expect(container.querySelector('li[data-record="2027-01-06"]')!.textContent).toContain(VAST);
  });

  it('een herkende dag zonder open dienst staat toch in de lijst; een andere opmerking zonder open dienst telt alleen in het zijvak', async () => {
    gaten.mockResolvedValue({
      from: '2027-01-01', to: '2027-01-31', planningTot: '2027-01-31',
      days: [
        { date: '2027-01-05', dayType: 'vakantie', expected: 2, covered: 2, missing: [], bron: { soort: 'periode', vanaf: '2026-09-01', code: '22' }, opmerking: { soort: 'herkend', tekst: HERKEND } },
        { date: '2027-01-06', dayType: 'schooldag', expected: 2, covered: 2, missing: [], bron: { soort: 'basis' } },
        { date: '2027-01-07', dayType: 'schooldag', expected: 2, covered: 1, missing: ['2102'], bron: { soort: 'basis' } },
        { date: '2027-01-08', dayType: 'schooldag', expected: 2, covered: 2, missing: [], bron: { soort: 'basis' }, opmerking: { soort: 'extra', tekst: 'Ook gepland: 4111.' } },
      ],
    });
    window.history.replaceState(null, '', '/openstaande-diensten/2027-01');
    const { container } = await zetScherm();
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await flush();
    // "Alleen dagen met gaten" staat aan: de herkende dag heeft geen open
    // dienst en staat er toch, want de opmerking is het enige spoor van de
    // lijst die de dekking zelf koos.
    expect(container.querySelector('tr[data-record="2027-01-05"]')!.textContent).toContain(HERKEND);
    expect(container.querySelector('tr[data-record="2027-01-07"]')).not.toBeNull();
    // Een gewone volledige dag staat er niet, en een volledige dag waar iets
    // bij rijdt ook niet: die hield haar voorspelde lijst.
    expect(container.querySelector('tr[data-record="2027-01-06"]')).toBeNull();
    expect(container.querySelector('tr[data-record="2027-01-08"]')).toBeNull();
    // Het zijvak telt beide opmerkingen, en de herkende dag niet als dag met een gat.
    const rijVan = (naam: string) => [...container.querySelectorAll('*')].find((el) => el.children.length === 0 && el.textContent === naam)?.parentElement?.textContent;
    expect(rijVan('Dagen met een opmerking')).toBe('Dagen met een opmerking2');
    expect(rijVan('Dagen met gaten')).toBe('Dagen met gaten1');
    // Zonder de filter staat ook de dag met "Ook gepland" er.
    await act(async () => { findBtn(container, /Alleen dagen met gaten/)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush();
    expect(container.querySelector('tr[data-record="2027-01-08"]')!.textContent).toContain('Ook gepland: 4111.');
  });

  it('een herkende lijst krijgt geen uitleg van de voorspelde lijst; een uitzondering zegt dat ze voorgaat op kolom B', async () => {
    const { rij } = await open();
    // De herkomst van 05/01 gaat over "schooldag", de badge toont "vakantie": geen uitklapknop.
    expect(rij('2027-01-05').querySelector('button[aria-expanded]')).toBeNull();
    expect(rij('2027-01-05').textContent).toContain('vakantie');
    const knop = rij('2027-01-06').querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(knop.getAttribute('aria-expanded')).toBe('false');
    await act(async () => { knop.click(); });
    await flush();
    expect(rij('2027-01-06').textContent).toContain('Via de uitzondering 06/01/2027 t/m 06/01/2027 (Instellen → Uitzonderingen). De Lijn-dagtype 33 (woensdag schoolvakantie) uit de planning zegt een andere soort dag, de uitzondering gaat voor.');
    // De opmerking blijft erbij staan.
    expect(rij('2027-01-06').textContent).toContain(VAST);
  });
});

// Twee uitzonderingen op dezelfde dag (14-12): de dekking neemt de eerst
// bewaarde, niet de bovenste op het scherm (de lijst staat op datum). Jarno
// voegde een tweede uitzondering voor 17/12 toe onder een bestaande en zag
// niets veranderen; de regel die verliest zegt het nu zelf.
describe('voorrangVoor, per dag wint de eerst bewaarde regel', () => {
  type U = { from: string; to: string; dayType: string };
  // De bewaarde volgorde is de index; het scherm geeft de lijst op datum door.
  const zin = (bewaard: U[], i: number, verlopen: number[] = []) => {
    const alle = bewaard.map((o, n) => ({ o, i: n, verlopen: verlopen.includes(n) }));
    const opDatum = [...alle].sort((a, b) => a.o.from.localeCompare(b.o.from) || a.i - b.i);
    // De uitkomst mag niet van de volgorde op het scherm afhangen.
    expect(voorrangVoor(bewaard[i], i, opDatum)).toBe(voorrangVoor(bewaard[i], i, alle));
    return voorrangVoor(bewaard[i], i, opDatum);
  };

  it('twee eerdere regels op dezelfde dag: de eerst bewaarde wint, niet de eerste op datum', () => {
    const bewaard = [
      { from: '2031-12-25', to: '2031-12-25', dayType: 'zondag' },    // 0: de feestdag
      { from: '2031-12-22', to: '2032-01-04', dayType: 'zaterdag' },  // 1: de vakantie, begint vroeger
      { from: '2031-12-25', to: '2031-12-25', dayType: 'schooldag' }, // 2
    ];
    expect(zin(bewaard, 2)).toBe('Deze regel doet niets: op 25/12/2031 gaat de eerder toegevoegde uitzondering naar “zondag” voor. Pas de eerdere aan of haal deze weg.');
    // De vakantie zelf verliest alleen op de feestdag.
    expect(zin(bewaard, 1)).toBe('Op 25/12/2031 gaat de eerder toegevoegde uitzondering naar “zondag” voor.');
    expect(zin(bewaard, 0)).toBe('');
  });

  it('een regel die helemaal achter twee eerdere valt noemt per stuk de lijst die er echt geldt', () => {
    const bewaard = [
      { from: '2027-03-29', to: '2027-03-29', dayType: 'zondag' },             // 0: paasmaandag
      { from: '2027-03-29', to: '2027-04-09', dayType: 'vakantie ma/di/wo' },  // 1: de paasvakantie
      { from: '2027-03-29', to: '2027-03-31', dayType: 'schooldag' },          // 2
    ];
    expect(zin(bewaard, 2)).toBe('Deze regel doet niets: eerder toegevoegde uitzonderingen gaan voor op 29/03/2027 (“zondag”) en 30/03/2027 t/m 31/03/2027 (“vakantie ma/di/wo”). Pas de eerdere aan of haal deze weg.');
  });

  it('wint er een eerdere regel met dezelfde lijst, dan krijgt de dag wat deze regel zegt: geen melding', () => {
    const bewaard = [
      { from: '2031-12-24', to: '2031-12-26', dayType: 'schooldag' }, // 0: dezelfde lijst als 2
      { from: '2031-12-22', to: '2032-01-04', dayType: 'zaterdag' },  // 1: zou 2 overrulen, maar 0 gaat voor
      { from: '2031-12-25', to: '2031-12-25', dayType: 'schooldag' }, // 2
      { from: '2031-12-26', to: '2031-12-29', dayType: 'schooldag' }, // 3: 26/12 via 0, daarna verliest ze van 1
    ];
    expect(zin(bewaard, 2)).toBe('');
    expect(zin(bewaard, 3)).toBe('Op 27/12/2031 t/m 29/12/2031 gaat de eerder toegevoegde uitzondering naar “zaterdag” voor.');
  });

  it('overlappende eerdere regels geven elk stuk één keer; losse stukken met dezelfde lijst blijven apart', () => {
    const bewaard = [
      { from: '2032-01-01', to: '2032-01-03', dayType: 'zondag' },
      { from: '2032-01-02', to: '2032-01-05', dayType: 'zondag' },    // overlapt 0, zelfde lijst
      { from: '2032-01-08', to: '2032-01-08', dayType: 'zondag' },
      { from: '2032-01-01', to: '2032-01-09', dayType: 'schooldag' }, // 3
    ];
    expect(zin(bewaard, 3)).toBe('Eerder toegevoegde uitzonderingen gaan voor op 01/01/2032 t/m 05/01/2032 (“zondag”) en 08/01/2032 (“zondag”).');
  });

  it('een verlopen, onvolledige of latere regel gaat nooit voor; een omgekeerde eerdere telt zoals de dekking ze leest', () => {
    const dag = { from: '2031-12-25', to: '2031-12-25', dayType: 'schooldag' };
    const vakantie = { from: '2031-12-22', to: '2032-01-04', dayType: 'zaterdag' };
    expect(zin([vakantie, dag], 1, [0])).toBe('');
    expect(zin([{ ...vakantie, dayType: '' }, dag], 1)).toBe('');
    expect(zin([dag, vakantie], 0)).toBe('');
    expect(zin([{ ...vakantie, from: vakantie.to, to: vakantie.from }, dag], 1)).toContain('Deze regel doet niets: op 25/12/2031');
    // Een regel die zelf onvolledig of omgekeerd is krijgt haar eigen foutregel, geen voorrangszin.
    expect(zin([vakantie, { ...dag, to: '2031-12-24' }], 1)).toBe('');
    expect(zin([vakantie, { ...dag, dayType: '' }], 1)).toBe('');
  });
});

describe('CoverageView, een uitzondering die achter een eerdere komt zegt het zelf', () => {
  const NIETS = 'Deze regel doet niets: op 25/12/2031 gaat de eerder toegevoegde uitzondering naar “zaterdag” voor. Pas de eerdere aan of haal deze weg.';
  const DEELS = 'Op 01/01/2032 t/m 04/01/2032 gaat de eerder toegevoegde uitzondering naar “zaterdag” voor.';
  const openPaneel = async () => {
    vi.mocked(fetchCoverageConfig).mockResolvedValueOnce({
      services: ['4101', '4102', '4103'],
      dayTypes: [{ name: 'schooldag', services: ['4101'] }, { name: 'zaterdag', services: [] }],
      weekdays: ['zondag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'zaterdag'],
      // De bewaarde volgorde, niet de volgorde op het scherm.
      overrides: [
        { from: '2031-12-22', to: '2032-01-04', dayType: 'zaterdag' },  // 0: de vakantie, eerst bewaard
        { from: '2031-12-25', to: '2031-12-25', dayType: 'schooldag' }, // 1: valt helemaal achter 0
        { from: '2032-01-01', to: '2032-01-09', dayType: 'schooldag' }, // 2: overlapt 0 op 01/01 t/m 04/01
        { from: '2031-11-11', to: '2031-11-11', dayType: 'zaterdag' },  // 3: staat alleen
        { from: '2031-12-24', to: '2031-12-24', dayType: 'zaterdag' },  // 4: achter 0, maar dezelfde lijst
        { from: '2020-01-01', to: '2020-01-10', dayType: 'zaterdag' },  // 5 en 6: verlopen, doen niets meer
        { from: '2020-01-05', to: '2020-01-05', dayType: 'schooldag' },
      ],
    } as Awaited<ReturnType<typeof fetchCoverageConfig>>);
    const { container } = await zetScherm();
    await act(async () => { findBtn(container, /Instellen/i)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await paneelStaatEr(container);
    // De sectie Uitzonderingen is een accordeon: haar rijen bestaan pas als ze open is.
    const kop = [...container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')].find((b) => /Uitzonderingen/.test(b.textContent || ''))!;
    expect(kop.textContent).toContain('7 ingesteld · 2 verlopen');
    if (kop.getAttribute('aria-expanded') !== 'true') await act(async () => { kop.click(); });
    await flush();
    return container;
  };
  const telt = (c: HTMLElement, stuk: string) => (c.textContent ?? '').split(stuk).length - 1;

  it('noemt de dagen en de lijst die voorgaat; wie alleen staat, dezelfde lijst kiest of verlopen is krijgt niets', async () => {
    const container = await openPaneel();
    expect(container.textContent).toContain(NIETS);
    expect(container.textContent).toContain(DEELS);
    // Precies twee regels: geen bij de eerst bewaarde, de losse dag, dezelfde lijst of de verlopen regels.
    expect(telt(container, 'Deze regel doet niets')).toBe(1);
    expect(telt(container, 'gaat de eerder toegevoegde uitzondering naar')).toBe(2);
  });

  it('de regel verdwijnt zodra de uitzondering dezelfde lijst kiest, en opslaan bewaart de volgorde', async () => {
    const container = await openPaneel();
    // Op het scherm staan de uitzonderingen op datum: de zesde is die van 25/12/2031.
    const kiezers = [...container.querySelectorAll<HTMLSelectElement>('select[aria-label="Dag-type"]')];
    expect(kiezers.map((k) => k.value)).toEqual(['zaterdag', 'schooldag', 'zaterdag', 'zaterdag', 'zaterdag', 'schooldag', 'schooldag']);
    await act(async () => { fireEvent.change(kiezers[5], { target: { value: 'zaterdag' } }); });
    await flush();
    expect(container.textContent).not.toContain('Deze regel doet niets');
    expect(container.textContent).toContain(DEELS);
    // De regel houdt opslaan nooit tegen, en de volgorde die de dekking leest blijft de bewaarde.
    vi.mocked(saveCoverageConfig).mockClear();
    await act(async () => { findBtn(container, /^Opslaan/)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush();
    expect(vi.mocked(saveCoverageConfig)).toHaveBeenCalledTimes(1);
    const bewaard = vi.mocked(saveCoverageConfig).mock.calls[0][0] as { overrides: Array<{ from: string; dayType: string }> };
    expect(bewaard.overrides.map((o) => o.from)).toEqual(['2031-12-22', '2031-12-25', '2032-01-01', '2031-11-11', '2031-12-24', '2020-01-01', '2020-01-05']);
    expect(bewaard.overrides[1].dayType).toBe('zaterdag');
  });
});
