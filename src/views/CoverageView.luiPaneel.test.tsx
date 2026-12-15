import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { CoverageView } from './CoverageView';

// React's act(...) verwacht deze vlag in een testomgeving.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Het paneel Instellen is een eigen chunk (14-12): het scherm haalt het op
 * zodra het zelf openstaat en toont het skelet zolang het onderweg is. Hier
 * houdt een poort de module tegen, zodat het trage pad vast te leggen is.
 *
 * De poort houdt in vitest alleen de EERSTE import tegen (die van het scherm
 * bij het openen). Zolang haar fabriek wacht, staat de mock in de keten van
 * het importerende bestand, en een tweede `import()` van dezelfde module uit
 * dat bestand leest vitest dan als een import van de mock zelf: hij slaat de
 * fabriek over en laadt de echte module. Het paneel start bij de klik op
 * Instellen zo'n tweede import, dus de echte module komt daarna vanzelf
 * binnen, ook als de poort dicht blijft (gemeten 14-12: 53 tot 175 ms na de
 * klik). In een browser bestaat dat verschil niet: twee imports van dezelfde
 * chunk wachten daar op hetzelfde antwoord. Daarom staat wat "nog onderweg"
 * moet aantonen in dezelfde beurt als de klik, zonder await ertussen; met een
 * await stond het paneel er op een snelle runner al vóór de controle (main,
 * 14-12, na #884).
 *
 * Bewust één proef in dit bestand: de poort gaat één keer open en het scherm
 * onthoudt de geladen module, dus een tweede proef zou van de volgorde
 * afhangen. Het snelle pad (de module is er al) staat in
 * CoverageView.test.tsx, een chunk die niet binnenkomt in
 * CoverageView.paneelFout.test.tsx.
 */
const poort = vi.hoisted(() => {
  let laatDoor!: () => void;
  const wacht = new Promise<void>((r) => { laatDoor = r; });
  return { wacht, open: () => laatDoor(), gevraagd: false };
});
vi.mock('../components/dekking/InstellenPaneel', async (importOriginal) => {
  poort.gevraagd = true;
  await poort.wacht;
  return importOriginal<typeof import('../components/dekking/InstellenPaneel')>();
});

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
const klik = async (el: Element | undefined) => {
  await act(async () => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await flush();
};
const nameInputs = (c: HTMLElement) =>
  [...c.querySelectorAll('input[placeholder="Naam dag-type"]')] as HTMLInputElement[];
const skelet = (c: HTMLElement) => c.querySelector('[aria-busy="true"]');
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

// Het scherm gaat altijd weer weg, ook als de proef halverwege faalt.
const schermen: { root: ReturnType<typeof createRoot>; container: HTMLElement }[] = [];
const zetScherm = async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  schermen.push({ root, container });
  await act(async () => { root.render(<CoverageView />); });
  await flush();
  return container;
};
afterEach(async () => {
  for (const { root, container } of schermen.splice(0)) {
    await act(async () => { root.unmount(); });
    container.remove();
  }
});

describe('CoverageView, het paneel Instellen als eigen chunk: de chunk is nog onderweg', () => {
  it('het scherm vraagt het paneel al bij het openen, toont het skelet tot het binnen is, en daarna werkt de focus zoals altijd', async () => {
    const container = await zetScherm();
    // Vóór iemand op Instellen tikt: de module is al gevraagd (voorladen).
    await vi.waitFor(() => expect(poort.gevraagd).toBe(true), { timeout: 10_000, interval: 10 });
    expect(skelet(container)).toBeNull();

    // Instellen terwijl het paneel nog onderweg is: het skelet, geen paneel.
    // Eén beurt, zonder await: zie de kop van dit bestand.
    act(() => { findBtn(container, /Instellen/i)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(findBtn(container, /Instellen/i)!.getAttribute('aria-pressed')).toBe('true');
    expect(skelet(container)).not.toBeNull();
    expect(nameInputs(container)).toHaveLength(0);
    // De rest van het scherm blijft staan en bedienbaar.
    expect(container.querySelector('button[aria-label="Volgende maand"]')).not.toBeNull();

    // De module komt binnen: het paneel met de instellingen van de server.
    poort.open();
    await paneelStaatEr(container);
    expect(skelet(container)).toBeNull();
    expect(nameInputs(container).map((i) => i.value)).toEqual(['schooldag', 'zaterdag']);

    // Ook langs het trage pad hangen de refs van het scherm aan het paneel:
    // een nieuw dag-type krijgt de focus in zijn naamveld.
    await klik(findBtn(container, /Dag-type/i));
    await vi.waitFor(() => expect(document.activeElement).toBe(nameInputs(container)[0]), { timeout: 5_000, interval: 10 });
    expect(nameInputs(container)[0].value).toBe('');
  });
});
