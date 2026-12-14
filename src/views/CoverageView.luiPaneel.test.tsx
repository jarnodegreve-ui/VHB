import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { fireEvent } from '@testing-library/react';
import { CoverageView } from './CoverageView';

// React's act(...) verwacht deze vlag in een testomgeving.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Het paneel Instellen is een eigen chunk (14-12): het scherm haalt het op
 * zodra het zelf openstaat, toont het skelet zolang het onderweg is, en gaat
 * daarna nooit meer langs Suspense. Hier komt de module pas binnen als de
 * proef de poort opent, zodat het trage pad vast te leggen is.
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

describe('CoverageView, het paneel Instellen als eigen chunk', () => {
  it('het scherm vraagt het paneel al bij het openen, en toont het skelet tot het binnen is', async () => {
    const container = await zetScherm();
    // Vóór iemand op Instellen tikt: de module is al gevraagd (voorladen).
    await vi.waitFor(() => expect(poort.gevraagd).toBe(true), { timeout: 10_000, interval: 10 });
    expect(skelet(container)).toBeNull();

    // Instellen terwijl het paneel nog onderweg is: het skelet, geen paneel.
    await klik(findBtn(container, /Instellen/i));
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
  });

  it('eens geladen staat het paneel er meteen, en een bewerking overleeft sluiten en heropenen', async () => {
    poort.open();
    const eerste = await zetScherm();
    await klik(findBtn(eerste, /Instellen/i));
    await paneelStaatEr(eerste);

    // Een nieuw dag-type met een naam, nog niet opgeslagen.
    await klik(findBtn(eerste, /Dag-type/i));
    await act(async () => { fireEvent.change(nameInputs(eerste)[0], { target: { value: 'vakantie' } }); });
    expect(nameInputs(eerste).map((i) => i.value)).toEqual(['vakantie', 'schooldag', 'zaterdag']);

    // Sluiten en heropenen: geen skelet meer (de module is er), en de
    // bewerking staat er nog, want de toestand woont in het scherm.
    await klik(findBtn(eerste, /Instellen/i));
    expect(nameInputs(eerste)).toHaveLength(0);
    await klik(findBtn(eerste, /Instellen/i));
    expect(skelet(eerste)).toBeNull();
    expect(nameInputs(eerste).map((i) => i.value)).toEqual(['vakantie', 'schooldag', 'zaterdag']);

    // Een volgend bezoek aan het scherm: het paneel staat er bij de eerste
    // klik, zonder wachten en zonder skelet.
    const tweede = await zetScherm();
    await klik(findBtn(tweede, /Instellen/i));
    expect(skelet(tweede)).toBeNull();
    expect(nameInputs(tweede).map((i) => i.value)).toEqual(['schooldag', 'zaterdag']);
  });
});
