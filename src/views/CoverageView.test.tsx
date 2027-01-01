import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { fireEvent } from '@testing-library/react';
import { CoverageView } from './CoverageView';
import { voorrangVoor } from '../components/dekking/InstellenPaneel';
import { fetchCoverageConfig, fetchCoverageGaps, fetchExpectationVoorstel, saveCoverageConfig } from '../lib/coverage';
import { FEESTDAGEN } from '../lib/schoolkalender';
import { _resetOnlineStoreVoorTests } from '../lib/useOnline';
import type { DayGap, DayTypeBron } from '../../shared/coverageGaps';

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
  fetchExpectationVoorstel: vi.fn(),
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

// De weekdagen, de periodes en de uitzonderingen wijzen naar een lijst. Tot
// 22-12 deden ze dat met haar naam: een nieuwe naam volgde niet in de periodes,
// die de oude naam hielden, en Opslaan maakte die dagen dan stil leeg. Wie
// onderweg de naam van een andere lijst typte, nam bovendien haar dagen over.
// De ruimere limiet: deze proeven typen toets per toets in het echte scherm, op
// een drukke machine duurt dat soms langer dan de gewone vijf seconden.
describe('CoverageView, een nieuwe naam voor een lijst volgt overal waar ze gekozen is (22-12)', { timeout: 20_000 }, () => {
  const CONFIG = {
    services: ['2101', '7216', '4101'],
    dayTypes: [
      { name: 'school DI', services: ['2101'] },
      { name: 'school DI extra', services: ['7216'] },
      { name: 'vakantie', services: ['4101'] },
    ],
    weekdays: ['', 'vakantie', 'school DI', 'vakantie', 'vakantie', 'vakantie', ''],
    weekdayPeriods: [
      { vanaf: '2030-01-07', weekdays: ['', 'vakantie', 'school DI', 'vakantie', 'school DI extra', 'vakantie', ''] },
      { vanaf: '2030-09-02', weekdays: ['', '', 'school DI', '', '', '', ''] },
    ],
    overrides: [
      { from: '2030-02-05', to: '2030-02-05', dayType: 'school DI extra' },
      { from: '2030-02-12', to: '2030-02-12', dayType: 'school DI' },
    ],
  };
  const klik = async (el: Element | null | undefined) => {
    await act(async () => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush();
  };
  const opent = async () => {
    vi.mocked(fetchCoverageConfig).mockResolvedValueOnce(structuredClone(CONFIG));
    const { container } = await zetScherm();
    await klik(findBtn(container, /Instellen/i));
    await paneelStaatEr(container);
    return container;
  };
  const veld = (c: HTMLElement, naam: string) => nameInputs(c).find((i) => i.value === naam)!;
  const nieuweLijst = (c: HTMLElement) => klik([...c.querySelectorAll('button')].find((b) => b.textContent === 'Dag-type'));
  const verwijder = (input: HTMLInputElement) => klik(input.closest('div')!.querySelector('button[aria-label="Dag-type verwijderen"]'));
  /** Zoals met de hand: het veld in, terug wissen tot aan `tot`, dan `naar` afmaken, toets per toets, en het veld uit. */
  const typ = (input: HTMLInputElement, tot: string, naar: string) => {
    fireEvent.focus(input);
    for (let n = input.value.length - 1; n >= tot.length; n--) fireEvent.change(input, { target: { value: input.value.slice(0, n) } });
    expect(input.value).toBe(tot);
    for (let n = tot.length + 1; n <= naar.length; n++) fireEvent.change(input, { target: { value: naar.slice(0, n) } });
    fireEvent.blur(input);
  };
  /** Waar elke lijst gekozen staat, zoals Opslaan het verstuurt. */
  const bewaard = async (c: HTMLElement) => {
    const save = vi.mocked(saveCoverageConfig);
    save.mockClear();
    await klik(findBtn(c, /^Opslaan$/));
    expect(save).toHaveBeenCalledTimes(1);
    const { weekdays, weekdayPeriods, overrides, dayTypes } = save.mock.calls[0][0];
    return { namen: dayTypes.map((d) => d.name), weekdays, periodes: weekdayPeriods.map((p) => p.weekdays), uitzonderingen: overrides.map((o) => o.dayType) };
  };
  /** De dagen van CONFIG, met de naam die "school DI" en "school DI extra" intussen dragen. */
  const zoals = (DI: string, EXTRA: string) => ({
    weekdays: ['', 'vakantie', DI, 'vakantie', 'vakantie', 'vakantie', ''],
    periodes: [['', 'vakantie', DI, 'vakantie', EXTRA, 'vakantie', ''], ['', '', DI, '', '', '', '']],
    uitzonderingen: [EXTRA, DI],
  });

  it('zonder wijziging gaat alles terug zoals het kwam', async () => {
    const c = await opent();
    expect(await bewaard(c)).toEqual({ namen: ['school DI', 'school DI extra', 'vakantie'], ...zoals('school DI', 'school DI extra') });
  });

  it('in de weekdagen, in elke periode en in de uitzonderingen, ook in beeld', async () => {
    const c = await opent();
    await klik(findBtn(c, /Standaard per weekdag/));
    fireEvent.change(veld(c, 'school DI'), { target: { value: '2030 school DI' } });
    expect([...c.querySelectorAll<HTMLSelectElement>('select[aria-label^="Dag-type voor Dinsdag"]')].map((s) => s.value))
      .toEqual(['2030 school DI', '2030 school DI', '2030 school DI']);
    expect(await bewaard(c)).toEqual({ namen: ['2030 school DI', 'school DI extra', 'vakantie'], ...zoals('2030 school DI', 'school DI extra') });
  });

  it('wie onderweg de naam van een andere lijst typt, neemt haar dagen niet mee', async () => {
    // "school DI extra" wordt "school DI lang": tussen het wissen en het
    // typen staat er even "school DI", de naam van de gewone dinsdag.
    const c = await opent();
    typ(veld(c, 'school DI extra'), 'school DI', 'school DI lang');
    expect(await bewaard(c)).toEqual({ namen: ['school DI', 'school DI lang', 'vakantie'], ...zoals('school DI', 'school DI lang') });
  });

  it('een nieuwe lijst waarvan de naam met die van een andere begint, neemt niets over', async () => {
    const c = await opent();
    await nieuweLijst(c);
    typ(veld(c, ''), '', 'school DI kort');
    expect(await bewaard(c)).toEqual({ namen: ['school DI kort', 'school DI', 'school DI extra', 'vakantie'], ...zoals('school DI', 'school DI extra') });
  });

  it('een naam die eerst helemaal gewist wordt, ook als je het veld even verlaat', async () => {
    const c = await opent();
    const input = veld(c, 'school DI');
    typ(input, '', '');
    typ(input, '', 'dinsdag');
    expect(await bewaard(c)).toEqual({ namen: ['dinsdag', 'school DI extra', 'vakantie'], ...zoals('dinsdag', 'school DI extra') });
  });

  it('twee namen omwisselen: elke lijst houdt haar eigen dagen', async () => {
    const c = await opent();
    const [di, extra] = [veld(c, 'school DI'), veld(c, 'school DI extra')];
    typ(di, '', '');
    typ(extra, 'school DI', 'school DI');
    typ(di, '', 'school DI extra');
    expect(await bewaard(c)).toEqual({ namen: ['school DI extra', 'school DI', 'vakantie'], ...zoals('school DI extra', 'school DI') });
  });

  it('twee lijsten met dezelfde naam: Opslaan houdt de eerste, en wie dat rechtzet heeft elke dag nog bij haar eigen lijst', async () => {
    const c = await opent();
    const input = veld(c, 'school DI extra');
    typ(input, 'school DI', 'school DI');
    expect(await bewaard(c)).toEqual({ namen: ['school DI', 'vakantie'], ...zoals('school DI', 'school DI') });
    typ(input, 'school DI', 'school DI lang');
    expect(await bewaard(c)).toEqual({ namen: ['school DI', 'school DI lang', 'vakantie'], ...zoals('school DI', 'school DI lang') });
    // Eén van de twee verwijderen maakt alleen haar eigen dagen leeg, ook al dragen ze dezelfde naam.
    typ(input, 'school DI', 'school DI');
    await verwijder(input);
    expect(await bewaard(c)).toEqual({ namen: ['school DI', 'vakantie'], ...zoals('school DI', ''), uitzonderingen: ['school DI'] });
  });

  it('een verwijderde lijst laat haar dagen leeg, ook als een andere lijst onderweg even haar naam draagt', async () => {
    const c = await opent();
    // De uitzondering van de verwijderde lijst verdwijnt met de lijst, zoals altijd.
    await verwijder(veld(c, 'school DI'));
    typ(veld(c, 'school DI extra'), 'school DI', 'school DI lang');
    expect(await bewaard(c)).toEqual({ namen: ['school DI lang', 'vakantie'], ...zoals('', 'school DI lang'), uitzonderingen: ['school DI lang'] });
  });

  it('eerst de naam wissen en dan de lijst verwijderen is ook verwijderen: haar dagen zijn leeg, haar uitzonderingen weg', async () => {
    const c = await opent();
    const input = veld(c, 'school DI');
    typ(input, '', '');
    await verwijder(input);
    expect(await bewaard(c)).toEqual({ namen: ['school DI extra', 'vakantie'], ...zoals('', 'school DI extra'), uitzonderingen: ['school DI extra'] });
  });

  it('verwijderd en met dezelfde naam opnieuw gemaakt is een nieuwe lijst: haar dagen blijven leeg, in beeld en bij Opslaan', async () => {
    const c = await opent();
    await klik(findBtn(c, /Standaard per weekdag/));
    await verwijder(veld(c, 'school DI'));
    await nieuweLijst(c);
    typ(veld(c, ''), '', 'school DI');
    expect([...c.querySelectorAll<HTMLSelectElement>('select[aria-label^="Dag-type voor Dinsdag"]')].map((s) => s.value)).toEqual(['', '', '']);
    expect(await bewaard(c)).toEqual({ namen: ['school DI', 'school DI extra', 'vakantie'], ...zoals('', 'school DI extra'), uitzonderingen: ['school DI extra'] });
  });

  it('ook wat net gekozen of voorgezet is volgt een nieuwe naam', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-11-01T08:00:00Z') });
    try {
      const c = await opent();
      for (const kop of [/Standaard per weekdag/, /^Uitzonderingen/, /Kalender 2026/]) await klik(findBtn(c, kop));
      const kies = (label: string, naam: string) => fireEvent.change(c.querySelector(`select[aria-label="${label}"]`)!, { target: { value: naam } });
      kies('Dag-type voor Zaterdag', 'school DI');
      kies('Dag-type voor Zondag vanaf 2030-01-07', 'school DI');
      kies('Dag-type', 'vakantie'); // de eerste uitzondering
      kies('Dag-type voor feestdagen', 'school DI');
      await klik(findBtn(c, /Zet voor in de lijst/));
      typ(veld(c, 'vakantie'), '', 'verlof');
      typ(veld(c, 'school DI'), 'school DI', 'school DI 2');
      const na = await bewaard(c);
      expect([na.weekdays[6], na.periodes[0][0], na.uitzonderingen[0]]).toEqual(['school DI 2', 'school DI 2', 'verlof']);
      expect(na.uitzonderingen.length).toBeGreaterThan(2);
      expect(new Set(na.uitzonderingen.slice(1))).toEqual(new Set(['school DI 2']));
    } finally {
      vi.useRealTimers();
    }
  });

  const voorzet = (c: HTMLElement) => ['feestdagen', 'vakantie ma/di/wo', 'vakantie donderdag', 'vakantie vrijdag']
    .map((groep) => c.querySelector<HTMLSelectElement>(`select[aria-label="Dag-type voor ${groep}"]`)!);

  it('de kalender-voorzet houdt de gekozen lijst vast na een nieuwe naam, ook voor wat ze al voorzette', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-11-01T08:00:00Z') });
    try {
      const c = await opent();
      await klik(findBtn(c, /Kalender 2026/));
      fireEvent.change(voorzet(c)[0], { target: { value: 'school DI' } });
      const input = veld(c, 'school DI');
      typ(input, 'school DI', 'school DI 2');
      expect(voorzet(c)[0].value).toBe('school DI 2');
      await klik(findBtn(c, /Zet voor in de lijst/));
      typ(input, 'school DI', 'school DI');
      typ(input, 'school DI', 'school DI 3');
      const { uitzonderingen } = await bewaard(c);
      expect(uitzonderingen.length).toBeGreaterThan(2);
      expect(new Set(uitzonderingen.slice(1))).toEqual(new Set(['school DI 3']));
    } finally {
      vi.useRealTimers();
    }
  });

  it('de kalender-voorzet stelt bij het openen zelf een lijst voor, op haar naam', async () => {
    const namen = ['schooldag', 'zondag', 'vakantie ma/di/wo', 'vakantie donderdag', 'vakantie vrijdag'];
    vi.mocked(fetchCoverageConfig).mockResolvedValueOnce({ ...structuredClone(CONFIG), dayTypes: namen.map((name) => ({ name, services: ['2102'] })) });
    const { container: c } = await zetScherm();
    await klik(findBtn(c, /Instellen/i));
    await paneelStaatEr(c);
    await klik(findBtn(c, /Kalender 2026/));
    expect(voorzet(c).map((s) => s.value)).toEqual(namen.slice(1));
    fireEvent.change(voorzet(c)[2], { target: { value: '' } });
    expect(voorzet(c).map((s) => s.value)).toEqual(['zondag', 'vakantie ma/di/wo', '', 'vakantie vrijdag']);
  });

  // Een trage eerste laadbeurt en intussen een andere maand vragen de instellingen
  // allebei. Tot 22-12 wiste het tweede antwoord wat er na het eerste ingevuld was.
  describe('het laden van de instellingen', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2030-01-10T08:00:00Z') });
      window.history.replaceState(null, '', '/openstaande-diensten/2030-01');
    });
    afterEach(() => { vi.useRealTimers(); window.history.replaceState(null, '', '/'); });
    /** Januari vraagt de instellingen, en voor ze er zijn vraagt februari ze ook. */
    const tweeOnderweg = async () => {
      const antwoord: { klaar: (c: typeof CONFIG) => void; mis: (e: Error) => void }[] = [];
      for (let i = 0; i < 2; i++) vi.mocked(fetchCoverageConfig).mockImplementationOnce(() => new Promise((klaar, mis) => { antwoord.push({ klaar, mis }); }));
      const { container: c } = await zetScherm();
      await klik(c.querySelector('button[aria-label="Volgende maand"]'));
      expect(antwoord).toHaveLength(2);
      return { c, antwoord };
    };
    const opentInstellen = async (c: HTMLElement) => {
      await klik(findBtn(c, /Instellen/i));
      await paneelStaatEr(c);
    };

    it.each([['de eerste maand', 0, 1], ['de tweede maand', 1, 0]])('wat je invult na het antwoord van %s blijft staan als het andere nog binnenkomt', async (_eerst, eerst, daarna) => {
      const { c, antwoord } = await tweeOnderweg();
      await act(async () => { antwoord[eerst].klaar(structuredClone(CONFIG)); });
      await opentInstellen(c);
      typ(veld(c, 'school DI'), 'school DI', 'school DI (winter)');
      await nieuweLijst(c);
      typ(veld(c, ''), '', 'zondag');
      await act(async () => { antwoord[daarna].klaar(structuredClone(CONFIG)); });
      await flush();
      expect(await bewaard(c)).toEqual({ namen: ['zondag', 'school DI (winter)', 'school DI extra', 'vakantie'], ...zoals('school DI (winter)', 'school DI extra') });
    });

    it.each(['Opnieuw proberen', 'een andere maand'])('mislukt de eerste keer, dan komen ze met %s alsnog binnen', async (hoe) => {
      let c: HTMLElement;
      if (hoe === 'Opnieuw proberen') {
        vi.mocked(fetchCoverageConfig).mockRejectedValueOnce(new Error('geen bereik')).mockResolvedValueOnce(structuredClone(CONFIG));
        c = (await zetScherm()).container;
        await klik(findBtn(c, /Opnieuw proberen/));
      } else {
        const { c: scherm, antwoord } = await tweeOnderweg();
        await act(async () => { antwoord[0].mis(new Error('geen bereik')); });
        await act(async () => { antwoord[1].klaar(structuredClone(CONFIG)); });
        c = scherm;
      }
      await opentInstellen(c);
      expect(await bewaard(c)).toEqual({ namen: ['school DI', 'school DI extra', 'vakantie'], ...zoals('school DI', 'school DI extra') });
    });

    it.each([['de eerste maand', 0, 1], ['de tweede maand', 1, 0]])('komt het antwoord van %s eerst, dan zie je toch de open diensten van de maand in beeld', async (_eerst, eerst, daarna) => {
      const gaten = vi.mocked(fetchCoverageGaps);
      gaten.mockImplementation(async (van, tot) => ({ from: van, to: tot, days: [{ date: tot, dayType: 'vakantie', expected: 1, covered: 0, missing: [`dienst van ${van}`] }] }));
      try {
        const { c, antwoord } = await tweeOnderweg();
        await act(async () => { antwoord[eerst].klaar(structuredClone(CONFIG)); });
        await flush();
        await act(async () => { antwoord[daarna].klaar(structuredClone(CONFIG)); });
        await flush();
        expect(c.textContent).toContain('dienst van 2030-02-01');
        expect(c.textContent).not.toContain('dienst van 2030-01-01');
      } finally { gaten.mockResolvedValue({ from: '', to: '', days: [] }); }
    });

    it('ga je meteen terug, dan maakt een oudere laadbeurt die mislukt de maand niet stil leeg', async () => {
      const gaten = vi.mocked(fetchCoverageGaps);
      try {
        const { c, antwoord } = await tweeOnderweg();
        let klaar!: () => void;
        gaten.mockImplementationOnce((van, tot) => new Promise((k) => { klaar = () => k({ from: van, to: tot, days: [{ date: tot, dayType: 'vakantie', expected: 1, covered: 0, missing: [`dienst van ${van}`] }] }); }));
        gaten.mockRejectedValueOnce(new Error('geen bereik'));
        await klik(c.querySelector('button[aria-label="Vorige maand"]'));
        await act(async () => { antwoord[0].klaar(structuredClone(CONFIG)); });
        await act(async () => { klaar(); });
        await flush();
        expect(c.textContent).toContain('dienst van 2030-01-01');
      } finally { gaten.mockReset().mockResolvedValue({ from: '', to: '', days: [] }); }
    });

    // De server vervangt bij Opslaan alles wat er stond: wat nog niet geladen
    // is, zou leeg vertrekken en elke lijst wissen.
    it.each(['nog onderweg', 'niet geladen door een fout'])('zijn ze %s, dan kan Opslaan niet; eens ze er zijn wel', async (stand) => {
      const vraag = vi.mocked(fetchCoverageConfig);
      let klaar!: (c: typeof CONFIG) => void;
      if (stand === 'nog onderweg') vraag.mockImplementationOnce(() => new Promise((k) => { klaar = k; }));
      else vraag.mockRejectedValueOnce(new Error('geen bereik')).mockResolvedValueOnce(structuredClone(CONFIG));
      const { container: c } = await zetScherm();
      await klik(findBtn(c, /Instellen/i));
      const opslaan = await vi.waitFor(async () => {
        await flush();
        const knop = findBtn(c, /^Opslaan$/) as HTMLButtonElement | undefined;
        expect(knop).toBeTruthy();
        return knop!;
      }, { timeout: 10_000, interval: 10 });
      const save = vi.mocked(saveCoverageConfig).mockClear();
      await klik(opslaan);
      expect(save).not.toHaveBeenCalled();
      expect(opslaan.disabled).toBe(true);
      if (stand === 'nog onderweg') await act(async () => { klaar(structuredClone(CONFIG)); });
      else await klik(findBtn(c, /Opnieuw proberen/));
      await paneelStaatEr(c);
      expect(await bewaard(c)).toEqual({ namen: ['school DI', 'school DI extra', 'vakantie'], ...zoals('school DI', 'school DI extra') });
    });
  });

  // De voorzet bewaart niets: is haar lijst weg, dan telt de naam waarop ze
  // gekozen was. Anders kregen de feestdagen in een vakantieweek stil de
  // vakantielijst, en de andere niets (tegenlezing 22-12).
  describe('de kalender-voorzet zet elke feestdag op de gekozen lijst', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T08:00:00Z') }); });
    afterEach(() => { vi.useRealTimers(); });

    const instellingen = () => ({
      services: ['2102'], weekdays: ['', '', '', '', '', '', ''], weekdayPeriods: [], overrides: [],
      dayTypes: ['schooldag', 'zondag', 'vakantie ma/di/wo', 'vakantie donderdag', 'vakantie vrijdag'].map((name) => ({ name, services: ['2102'] })),
    });
    const opentPaneel = async (c: HTMLElement) => {
      await klik(findBtn(c, /Instellen/i));
      await paneelStaatEr(c);
      await klik(findBtn(c, /Kalender 2026/));
    };
    const opentVoorzet = async () => {
      vi.mocked(fetchCoverageConfig).mockResolvedValueOnce(instellingen());
      const { container } = await zetScherm();
      await opentPaneel(container);
      return container;
    };
    const kiesFeest = (c: HTMLElement, naam: string) => fireEvent.change(voorzet(c)[0], { target: { value: naam } });
    const zetVoor = (c: HTMLElement) => klik(findBtn(c, /Zet voor in de lijst/));
    const maakOpnieuw = async (c: HTMLElement, naam: string) => {
      await verwijder(veld(c, naam));
      await nieuweLijst(c);
      typ(veld(c, ''), '', naam);
    };
    const opslaan = async (c: HTMLElement) => {
      vi.mocked(saveCoverageConfig).mockClear();
      await klik(findBtn(c, /^Opslaan$/));
      return vi.mocked(saveCoverageConfig).mock.calls[0]?.[0].overrides;
    };
    /** De lijst die elke feestdag krijgt (geen op een zondag): bij overlap wint de eerste uitzondering. */
    const feestdagen = async (c: HTMLElement) => {
      const uitzonderingen = (await opslaan(c)) ?? [];
      return FEESTDAGEN.filter((f) => f.datum >= '2026-12-01' && new Date(`${f.datum}T00:00:00Z`).getUTCDay() !== 0)
        .map((f) => uitzonderingen.find((u) => u.from <= f.datum && f.datum <= u.to)?.dayType);
    };
    const alle = (naam: string) => Array<string>(10).fill(naam);

    it('ook als die lijst verwijderd en opnieuw gemaakt is', async () => {
      const c = await opentVoorzet();
      await maakOpnieuw(c, 'zondag');
      expect(voorzet(c)[0].value).toBe('zondag');
      await zetVoor(c);
      expect(await feestdagen(c)).toEqual(alle('zondag'));
      // Het zijn gewone dagen van die nieuwe lijst: ze volgen haar naam.
      typ(veld(c, 'zondag'), '', 'feestdag');
      expect(await feestdagen(c)).toEqual(alle('feestdag'));
    });

    it('ook als er tussendoor bewaard is, en ook een lijst die je zelf koos', async () => {
      const c = await opentVoorzet();
      kiesFeest(c, 'schooldag');
      await verwijder(veld(c, 'schooldag'));
      expect(await opslaan(c)).toEqual([]);
      await nieuweLijst(c);
      typ(veld(c, ''), '', 'schooldag');
      expect(voorzet(c)[0].value).toBe('schooldag');
      await zetVoor(c);
      expect(await feestdagen(c)).toEqual(alle('schooldag'));
    });

    it('bestaat die lijst niet meer, dan houdt Opslaan de feestdagen tegen in plaats van ze over te slaan', async () => {
      const c = await opentVoorzet();
      await verwijder(veld(c, 'zondag'));
      await zetVoor(c);
      expect(await opslaan(c)).toBeUndefined();
      await nieuweLijst(c);
      typ(veld(c, ''), '', 'zondag');
      expect(await feestdagen(c)).toEqual(alle('zondag'));
    });

    // Voorgezet terwijl de lijst weg was: is ze terug, dan zijn het weer haar dagen.
    it.each([
      ['getypt', async (c: HTMLElement) => { await nieuweLijst(c); typ(veld(c, ''), '', 'zondag'); }],
      ['overgenomen uit de planning', async (c: HTMLElement) => {
        vi.mocked(fetchExpectationVoorstel).mockResolvedValueOnce({ from: '', to: '', dagen: 4, voorstellen: [{ dayType: 'zondag', dagen: 4, codes: [{ code: '2102', dagen: 4 }] }] });
        await klik(findBtn(c, /Lijsten uit de planning/));
        await klik(findBtn(c, /Haal voorstel op/));
        await klik(findBtn(c, /Maak dag-type met deze lijst/));
      }],
    ])('een lijst die terugkomt (%s) houdt die feestdagen na een nieuwe naam, en neemt ze mee als ze verwijderd wordt', async (_hoe, haalTerug) => {
      const c = await opentVoorzet();
      await verwijder(veld(c, 'zondag'));
      await zetVoor(c);
      await haalTerug(c);
      typ(veld(c, 'zondag'), '', 'feestdag');
      await nieuweLijst(c);
      typ(veld(c, ''), '', 'zondag');
      expect(await feestdagen(c)).toEqual(alle('feestdag'));
      await verwijder(veld(c, 'feestdag'));
      expect((await opslaan(c))!.filter((u) => !u.dayType.startsWith('vakantie'))).toEqual([]);
    });

    // Stap 2 hieronder zette de feestdagen stil op de schooldagen (tegenlezing 22-12).
    it.each(['na', 'voor'])('een lijst die er al stond neemt ze niet over als haar naam %s het voorzetten even zo luidt', async (wanneer) => {
      const c = await opentVoorzet();
      await verwijder(veld(c, 'zondag'));
      if (wanneer === 'na') await zetVoor(c);
      const schooldag = veld(c, 'schooldag');
      // 1. In de verkeerde kaart getypt: zolang ze zo heet, telt die naam bij Opslaan.
      typ(schooldag, '', 'zondag');
      if (wanneer === 'voor') await zetVoor(c);
      expect(await feestdagen(c)).toEqual(alle('zondag'));
      // 2. Rechtgezet: er is weer geen lijst met die naam, dus Opslaan wacht.
      typ(schooldag, '', 'schooldag');
      expect(await opslaan(c)).toBeUndefined();
      // 3. De bedoelde lijst komt erbij en krijgt ze.
      await nieuweLijst(c);
      typ(veld(c, ''), '', 'zondag');
      expect(await feestdagen(c)).toEqual(alle('zondag'));
    });

    // Een lege kaart van voor het voorzetten telt ook als een lijst die er al stond.
    it('zolang zo\'n lijst hun naam draagt, houden ze die naam: een nieuwe lijst die onderweg even zo heet neemt ze niet mee', async () => {
      const c = await opentVoorzet();
      await verwijder(veld(c, 'zondag'));
      await nieuweLijst(c);
      const eerst = veld(c, '');
      await zetVoor(c);
      typ(eerst, '', 'zondag');
      expect(await feestdagen(c)).toEqual(alle('zondag'));
      // Stap 1 en 2 namen de feestdagen stil mee (tegenlezing 22-12).
      await nieuweLijst(c);
      typ(veld(c, ''), '', 'zondag laat');
      expect(await feestdagen(c)).toEqual(alle('zondag'));
      typ(veld(c, 'zondag laat'), 'zondag la', 'zondag la');
      await verwijder(veld(c, 'zondag la'));
      expect(await feestdagen(c)).toEqual(alle('zondag'));
      // Heet die eerste kaart toch anders, dan wacht Opslaan in plaats van ze mee te nemen.
      typ(eerst, '', 'feestdag');
      expect(await opslaan(c)).toBeUndefined();
    });

    it('ook een kaart van dit bezoek stond er al, als je de lijst daarna met de hand koos', async () => {
      const c = await opentVoorzet();
      await nieuweLijst(c);
      const avond = veld(c, '');
      typ(avond, '', 'feestavond');
      kiesFeest(c, 'schooldag');
      await verwijder(veld(c, 'schooldag'));
      typ(avond, '', 'schooldag');
      await zetVoor(c);
      typ(avond, '', 'feestavond');
      expect(await opslaan(c)).toBeUndefined();
      await nieuweLijst(c);
      typ(veld(c, ''), '', 'schooldag');
      expect(await feestdagen(c)).toEqual(alle('schooldag'));
    });

    it('een nieuwe lijst die meteen langer heet krijgt ze ook', async () => {
      const c = await opentVoorzet();
      await verwijder(veld(c, 'zondag'));
      await zetVoor(c);
      await nieuweLijst(c);
      typ(veld(c, ''), '', 'zondag 2027');
      expect(await feestdagen(c)).toEqual(alle('zondag 2027'));
    });

    it('ook als haar naam net leeg staat: Opslaan wacht op de naam, en die volgt', async () => {
      const c = await opentVoorzet();
      const input = veld(c, 'zondag');
      typ(input, '', '');
      await zetVoor(c);
      expect(await opslaan(c)).toBeUndefined();
      typ(input, '', 'feestdag');
      expect(await feestdagen(c)).toEqual(alle('feestdag'));
    });

    it('ook als een andere lijst op dat moment dezelfde naam draagt', async () => {
      const c = await opentVoorzet();
      await nieuweLijst(c);
      const vooraan = veld(c, '');
      typ(vooraan, '', 'zondag');
      await zetVoor(c);
      typ(vooraan, '', 'kermis');
      expect(await feestdagen(c)).toEqual(alle('zondag'));
    });

    it('ook als de instellingen nog eens binnenkomen: je keuze blijft en volgt een nieuwe naam', async () => {
      // Een trage eerste laadbeurt en intussen een andere maand: twee antwoorden.
      const antwoord: ((c: ReturnType<typeof instellingen>) => void)[] = [];
      for (let i = 0; i < 2; i++) vi.mocked(fetchCoverageConfig).mockImplementationOnce(() => new Promise((klaar) => { antwoord.push(klaar); }));
      const { container: c } = await zetScherm();
      await klik(c.querySelector('button[aria-label="Volgende maand"]'));
      await act(async () => { antwoord[0](instellingen()); });
      await opentPaneel(c);
      const eigen = ['schooldag', '', 'schooldag', 'zondag'];
      eigen.forEach((naam, i) => fireEvent.change(voorzet(c)[i], { target: { value: naam } }));
      await act(async () => { antwoord[1](instellingen()); });
      await flush();
      expect(voorzet(c).map((s) => s.value)).toEqual(eigen);
      typ(veld(c, 'schooldag'), 'schooldag', 'schooldag 2');
      expect(voorzet(c).map((s) => s.value)).toEqual(['schooldag 2', '', 'schooldag 2', 'zondag']);
      await zetVoor(c);
      expect(await feestdagen(c)).toEqual(alle('schooldag 2'));
    });

    it.each([['ma/di/wo', 1], ['donderdag', 4], ['vrijdag', 5]])('en elke groep vakantiedagen op haar eigen lijst, ook na een nieuwe naam (%s)', async (groep, dag) => {
      const c = await opentVoorzet();
      await zetVoor(c);
      typ(veld(c, `vakantie ${groep}`), '', 'proef');
      const groepen = (await opslaan(c))!.filter((u) => u.dayType !== 'zondag')
        .map((u) => `${new Date(`${u.from}T00:00:00Z`).getUTCDay()} ${u.dayType}`);
      expect([...new Set(groepen)].sort()).toEqual(['1 vakantie ma/di/wo', '4 vakantie donderdag', '5 vakantie vrijdag']
        .map((g) => (g.startsWith(`${dag} `) ? `${dag} proef` : g)));
    });

    it('zelf gekozen "overslaan" blijft staan, ook als er een naam wijzigt', async () => {
      const c = await opentVoorzet();
      kiesFeest(c, '');
      typ(veld(c, 'schooldag'), '', 'zondag kort');
      expect(voorzet(c)[0].value).toBe('');
      await zetVoor(c);
      expect((await opslaan(c))!.map((u) => u.dayType).filter((naam) => naam.includes('zondag'))).toEqual([]);
    });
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

// De uitleg bij het dag-type ("waarom is dit een schooldag?"), vastgelegd vóór
// de badge met haar uitleg een eigen bestand kreeg (ronde 17L). De tabel en de
// telefoonlijst staan allebei in de DOM en tonen dezelfde stand: elke controle
// hieronder kijkt naar allebei. De rij van een herkende lijst staat hierboven.
describe('CoverageView, de uitleg bij het dag-type van een dag', () => {
  const gaten = vi.mocked(fetchCoverageGaps);
  // Vaste klok buiten de maanden hieronder: de lopende maand staat bewust niet in het adres.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T08:00:00Z') }); });
  afterEach(() => {
    vi.useRealTimers();
    gaten.mockReset();
    gaten.mockResolvedValue({ from: '', to: '', days: [] });
    vi.unstubAllGlobals();
    _resetOnlineStoreVoorTests();
  });
  const wacht = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); await flush(); };
  const dag = (date: string, rest: Partial<DayGap>): DayGap => ({ date, dayType: 'schooldag', expected: 2, covered: 1, missing: ['2102'], ...rest });
  /** Het scherm op januari 2027 met deze dagen; `dagen` mag onderweg wijzigen. */
  const toon = async (dagen: DayGap[]) => {
    gaten.mockImplementation(async (van, tot) => ({ from: van, to: tot, planningTot: '2027-12-31', days: structuredClone(dagen.filter((d) => d.date >= van && d.date <= tot)) }));
    window.history.replaceState(null, '', '/openstaande-diensten/2027-01');
    const { container } = await zetScherm();
    await wacht();
    const rijen = (datum: string) => ['tr', 'li'].map((soort) => container.querySelector<HTMLElement>(`${soort}[data-record="${datum}"]`)!);
    /** Het vak onder de datum, met de badge en haar uitleg. */
    const vak = (rij: HTMLElement) => rij.querySelector('th > span:last-child, li > div > div > div')!;
    const knoppen = (datum: string) => rijen(datum).map((rij) => vak(rij).querySelector('button'));
    /** De ene stand van tabel en lijst; verschillen ze, dan faalt de proef hier. */
    const stand = (datum: string) => {
      const [tabel, lijst] = rijen(datum).map((rij, i) => {
        const knop = knoppen(datum)[i];
        // Van boven naar beneden: eerst de badge, dan de regels eronder.
        const [badge, ...regels] = [...vak(rij).children].map((deel) => deel.textContent);
        return {
          badge,
          regels,
          knop: knop && { naam: knop.getAttribute('aria-label'), tip: knop.title, open: knop.getAttribute('aria-expanded') },
        };
      });
      expect(lijst, `tabel en lijst tonen hetzelfde op ${datum}`).toEqual(tabel);
      return tabel;
    };
    const tik = async (datum: string, waar: 'tabel' | 'lijst') => {
      const knop = knoppen(datum)[waar === 'tabel' ? 0 : 1]!;
      await act(async () => { knop.click(); });
      await flush();
    };
    return { container, stand, tik, knoppen };
  };
  const BASIS = 'Via de basis-weekdagtoewijzing (Instellen → Standaard per weekdag).';

  const UITZONDERING = { soort: 'uitzondering', from: '2027-01-04', to: '2027-01-08' } as const;
  const PERIODE = { soort: 'periode', vanaf: '2026-09-01' } as const;
  const EXAMEN = { code: '54', label: 'Donderdag examen' };
  const BEVESTIGD = ' De Lijn-dagtype 24 uit de planning geeft dezelfde periode.';
  const ZONDER_LIJST = ' De Lijn-dagtype 54 (donderdag examen) uit de planning heeft in de dekking geen lijst, dus geldt de dekkingskalender.';
  const BRONNEN: [string, DayTypeBron, string][] = [
    ['kolom B van de Excel', { soort: 'excel' }, 'Dag-type komt uit de Excel-import (kolom B) en gaat vóór alle instellingen.'],
    ['een uitzondering', UITZONDERING, 'Via de uitzondering 04/01/2027 t/m 08/01/2027 (Instellen → Uitzonderingen).'],
    ['een uitzondering, bevestigd', { ...UITZONDERING, code: '24' }, `Via de uitzondering 04/01/2027 t/m 08/01/2027 (Instellen → Uitzonderingen).${BEVESTIGD}`],
    ['een uitzondering, de lijst van de code ontbreekt', { ...UITZONDERING, zonderLijst: EXAMEN }, `Via de uitzondering 04/01/2027 t/m 08/01/2027 (Instellen → Uitzonderingen).${ZONDER_LIJST}`],
    ['een uitzondering, de code zegt een andere soort dag', { ...UITZONDERING, anders: EXAMEN }, 'Via de uitzondering 04/01/2027 t/m 08/01/2027 (Instellen → Uitzonderingen). De Lijn-dagtype 54 (donderdag examen) uit de planning zegt een andere soort dag, de uitzondering gaat voor.'],
    ['een weekdagperiode', PERIODE, 'Via de weekdagperiode vanaf 01/09/2026 (Instellen → Standaard per weekdag).'],
    ['een weekdagperiode, bevestigd', { ...PERIODE, code: '24' }, `Via de weekdagperiode vanaf 01/09/2026 (Instellen → Standaard per weekdag).${BEVESTIGD}`],
    ['een weekdagperiode, de lijst van de code ontbreekt', { ...PERIODE, zonderLijst: EXAMEN }, `Via de weekdagperiode vanaf 01/09/2026 (Instellen → Standaard per weekdag).${ZONDER_LIJST}`],
    ['de basis', { soort: 'basis' }, BASIS],
    ['de basis, bevestigd', { soort: 'basis', code: '24' }, `${BASIS}${BEVESTIGD}`],
    ['de basis, de lijst van de code ontbreekt', { soort: 'basis', zonderLijst: EXAMEN }, `${BASIS}${ZONDER_LIJST}`],
    ['een De Lijn-dagtype', { soort: 'dagtype', code: '34', label: 'Donderdag schoolvakantie', naam: 'vakantie' }, 'Via De Lijn-dagtype 34 (donderdag schoolvakantie) uit de planning: de lijst “vakantie” van dezelfde periode, want de dekkingskalender gaf een andere.'],
  ];

  it('elke herkomst heeft haar eigen zin: vooraf alleen als tip op de badge, na een tik eronder', async () => {
    const datum = (i: number) => `2027-01-${String(i + 4).padStart(2, '0')}`;
    const { stand, tik } = await toon(BRONNEN.map(([, bron], i) => dag(datum(i), { bron })));
    for (const [i, [wat, , zin]] of BRONNEN.entries()) {
      expect(stand(datum(i)), `${wat}, dicht`).toMatchObject({ badge: 'schooldag', regels: [], knop: { tip: zin, open: 'false' } });
      await tik(datum(i), 'tabel');
      expect(stand(datum(i)), `${wat}, open`).toMatchObject({ badge: 'schooldag', regels: [zin], knop: { tip: zin, open: 'true' } });
    }
  });

  it('de knop heet naar de dag en haar type; een dag zonder type toont een streepje en heet ook zo', async () => {
    const { stand, tik } = await toon([dag('2027-01-07', { bron: { soort: 'basis' } }), dag('2027-01-08', { dayType: '', bron: UITZONDERING })]);
    expect(stand('2027-01-07')).toMatchObject({ badge: 'schooldag', knop: { naam: 'Waarom is do 7 jan een schooldag?' } });
    expect(stand('2027-01-08')).toMatchObject({ badge: '—', knop: { naam: 'Waarom is vr 8 jan een dag zonder type?' } });
    await tik('2027-01-08', 'lijst');
    expect(stand('2027-01-08').regels).toEqual(['Via de uitzondering 04/01/2027 t/m 08/01/2027 (Instellen → Uitzonderingen).']);
  });

  it('is de herkomst niet bekend, dan is de badge gewoon tekst zonder knop', async () => {
    const { stand } = await toon([
      dag('2027-01-04', { dayType: '', bron: { soort: 'geen' } }),
      // Een antwoord uit de cache van een oudere versie, en een soort die deze versie nog niet kent.
      dag('2027-01-05', {}),
      dag('2027-01-06', { bron: { soort: 'iets nieuws' } as unknown as DayTypeBron }),
    ]);
    expect(stand('2027-01-04')).toEqual({ badge: '—', regels: [], knop: null });
    expect(stand('2027-01-05')).toEqual({ badge: 'schooldag', regels: [], knop: null });
    expect(stand('2027-01-06')).toEqual({ badge: 'schooldag', regels: [], knop: null });
  });

  it('één uitleg tegelijk, dezelfde in tabel en lijst, boven de opmerking; een tweede tik sluit ze en verder gebeurt er niets', async () => {
    const opmerking = { soort: 'extra', tekst: 'Ook gepland: 4111.' } as const;
    const { container, stand, tik } = await toon([dag('2027-01-07', { bron: { soort: 'basis' }, opmerking }), dag('2027-01-08', { bron: { soort: 'excel' } })]);
    const open = () => ['2027-01-07', '2027-01-08'].map((d) => stand(d).knop?.open);
    expect(open()).toEqual(['false', 'false']);
    await tik('2027-01-07', 'lijst');
    expect(open()).toEqual(['true', 'false']);
    expect(stand('2027-01-07').regels).toEqual([BASIS, 'Ook gepland: 4111.']);
    await tik('2027-01-08', 'tabel');
    expect(open()).toEqual(['false', 'true']);
    expect(stand('2027-01-07').regels).toEqual(['Ook gepland: 4111.']);
    // Wat in de tabel openging, gaat in de lijst ook dicht.
    await tik('2027-01-08', 'lijst');
    expect(open()).toEqual(['false', 'false']);
    expect(gaten).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/openstaande-diensten/2027-01');
    expect(container.ownerDocument.querySelector('[role="dialog"]')).toBeNull();
  });

  it('de open uitleg hoort bij haar dag: weg in een andere maand, open bij het terugkeren', async () => {
    // Twee keer de vierde van de maand: de hele datum telt, niet alleen het nummer van de dag.
    const { container, stand, tik } = await toon([dag('2027-01-04', { bron: { soort: 'basis' } }), dag('2027-02-04', { bron: { soort: 'basis' } })]);
    await tik('2027-01-04', 'tabel');
    const blader = async (naam: string) => {
      await act(async () => { container.querySelector<HTMLButtonElement>(`button[aria-label="${naam}"]`)!.click(); });
      await wacht();
    };
    await blader('Volgende maand');
    expect(stand('2027-02-04')).toMatchObject({ regels: [], knop: { open: 'false' } });
    expect(container.textContent).not.toContain(BASIS);
    await blader('Vorige maand');
    expect(stand('2027-01-04')).toMatchObject({ regels: [BASIS], knop: { open: 'true' } });
  });

  it('het filter, Instellen en een toewijzing laten de open uitleg staan, en een tik op de badge laat het filter met rust', async () => {
    const dagen = [dag('2027-01-07', { bron: { soort: 'basis' } }), dag('2027-01-08', { covered: 2, missing: [], bron: { soort: 'excel' } })];
    const { container, stand, tik } = await toon(dagen);
    const getoond = () => [...container.querySelectorAll('tr[data-record]')].map((rij) => rij.getAttribute('data-record'));
    const klik = async (naam: RegExp) => { await act(async () => { findBtn(document.body, naam)!.click(); }); await wacht(); };
    const open = { regels: [BASIS], knop: { open: 'true' } };
    expect(getoond()).toEqual(['2027-01-07']);
    await tik('2027-01-07', 'tabel');
    expect(stand('2027-01-07')).toMatchObject(open);
    expect(getoond()).toEqual(['2027-01-07']);
    await klik(/^Alleen dagen met gaten$/);
    expect(getoond()).toEqual(['2027-01-07', '2027-01-08']);
    expect(stand('2027-01-07')).toMatchObject(open);
    await klik(/^Instellen$/);
    await paneelStaatEr(container);
    expect(stand('2027-01-07')).toMatchObject(open);
    // De open dienst toewijzen: daarna haalt het scherm de dagen stil opnieuw op.
    const kandidaat = { id: '7', name: 'Test Chauffeur', rustVoor: null, rustNa: null, dagenNaElkaar: 1, dagenDezeWeek: 0, dagenDezeMaand: 0, keren: 0, past: true, redenen: [] };
    const verzoeken: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (adres: string, init?: RequestInit) => {
      verzoeken.push(`${init?.method ?? 'GET'} ${adres}`);
      return Response.json({ segmenten: [], kandidaten: [kandidaat], kettingen: [], samenvatting: 'Test Chauffeur is vrij.', minRustUren: 8, maxDagenNaElkaar: 6 });
    }));
    await klik(/^2102$/);
    await klik(/^Wijs toe$/);
    dagen[0] = dag('2027-01-07', { covered: 2, missing: [], bron: { soort: 'basis' } });
    await klik(/^Toewijzen$/);
    expect(verzoeken).toContain('POST /api/planning/assign-service');
    expect(container.querySelector('tr[data-record="2027-01-07"]')!.textContent).toContain('volledig gedekt');
    expect(stand('2027-01-07')).toMatchObject(open);
  });

  it('een verversing op de achtergrond laat de uitleg open en toont de nieuwe herkomst', async () => {
    const dagen = [dag('2027-01-07', { bron: { soort: 'basis' } })];
    const { stand, tik, knoppen } = await toon(dagen);
    const knop = knoppen('2027-01-07')[0]!;
    knop.focus();
    await tik('2027-01-07', 'tabel');
    // Het bereik valt weg en komt terug: dan haalt het scherm de dagen stil opnieuw op.
    let bereik = false;
    vi.stubGlobal('fetch', vi.fn(async () => { if (!bereik) throw new TypeError('geen bereik'); return new Response(null, { status: 200 }); }));
    const ververs = async (wordt: Partial<DayGap>) => {
      dagen[0] = dag('2027-01-07', wordt);
      const keren = gaten.mock.calls.length;
      for (const nu of [false, true]) {
        bereik = nu;
        await act(async () => { window.dispatchEvent(new Event(nu ? 'online' : 'offline')); });
        await wacht();
      }
      expect(gaten).toHaveBeenCalledTimes(keren + 1);
    };
    await ververs({ dayType: 'zaterdag', bron: { soort: 'excel' } });
    const excel = 'Dag-type komt uit de Excel-import (kolom B) en gaat vóór alle instellingen.';
    expect(stand('2027-01-07')).toEqual({ badge: 'zaterdag', regels: [excel], knop: { naam: 'Waarom is do 7 jan een zaterdag?', tip: excel, open: 'true' } });
    // Het is nog dezelfde knop: wie met het toetsenbord werkt, blijft erop staan.
    expect(document.activeElement).toBe(knop);
    // Herkent de dekking intussen een andere lijst, dan valt de uitleg weg.
    const tekst = 'Herkend uit de planning: “vakantie”.';
    await ververs({ dayType: 'vakantie', bron: { soort: 'excel' }, opmerking: { soort: 'herkend', tekst } });
    expect(stand('2027-01-07')).toEqual({ badge: 'vakantie', regels: [tekst], knop: null });
    await ververs({ bron: { soort: 'basis' } });
    expect(stand('2027-01-07')).toMatchObject({ badge: 'schooldag', regels: [BASIS], knop: { open: 'true' } });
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
