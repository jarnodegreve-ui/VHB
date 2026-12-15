import { test, expect, type Locator, type Page } from '@playwright/test';
import { CHAUFFEUR, seed } from './helpers';

/**
 * Toasts boven het toetsenbord (controle-ronde 09-12, nr. 4). iOS krimpt de
 * layout-viewport niet als het toetsenbord opkomt: de stapel boven het dock
 * lag dan achter het toetsenbord en een foutmelding bij het versturen van een
 * formulier was niet te zien. Een browser in een proef heeft geen toetsenbord,
 * dus deze spec vervangt `window.visualViewport` door een nep met dezelfde
 * maten min een hoogte die de proef kiest, zoals iOS het meldt: de
 * layout-viewport blijft even hoog, de zichtbare krimpt. Of het op het toestel
 * zelf klopt, is nog op een iPhone na te kijken.
 */

const TOETSENBORD = 300;

async function nepToetsenbord(page: Page) {
  await page.addInitScript(() => {
    let hoogte = 0;
    const nep = new EventTarget();
    Object.defineProperties(nep, {
      height: { get: () => window.innerHeight - hoogte },
      width: { get: () => window.innerWidth },
      offsetTop: { get: () => 0 },
      offsetLeft: { get: () => 0 },
      pageTop: { get: () => window.scrollY },
      pageLeft: { get: () => window.scrollX },
      scale: { get: () => 1 },
    });
    Object.defineProperty(window, 'visualViewport', { value: nep, configurable: true });
    Object.assign(window, {
      zetToetsenbord: (h: number) => { hoogte = h; nep.dispatchEvent(new Event('resize')); },
    });
  });
}

const zetToetsenbord = (page: Page, hoogte: number) =>
  page.evaluate((h) => (window as unknown as { zetToetsenbord: (h: number) => void }).zetToetsenbord(h), hoogte);

/** Een GET die faalt geeft de gebundelde laadfout-toast, 10 s zichtbaar. */
async function metLaadfout(page: Page) {
  await seed(page, { user: CHAUFFEUR });
  await page.route(/\/api\/swaps(\?|$)/, (r) => (r.request().method() === 'GET'
    ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Serverfout"}' })
    : r.fallback()));
}

type Vak = { boven: number; onder: number; rechts: number; hoogte: number };

const vak = (el: Locator) => el.evaluate((node): Vak => {
  const r = node.getBoundingClientRect();
  return { boven: Math.round(r.top), onder: Math.round(r.bottom), rechts: Math.round(r.right), hoogte: Math.round(r.height) };
});

/** Het vak van de toast zodra ze stilstaat: geen verschuiving of schaal meer
 *  (inloop en layout-animatie voorbij) en volledig zichtbaar. Rust en maat
 *  komen uit één lezing, er valt geen beeld tussen. Twee gelijke lezingen na
 *  elkaar bewijzen geen rust: op een trage runner valt er soms langer dan
 *  zo'n tussentijd geen beeld, ook midden in een animatie (WebKit in CI, 11-12:
 *  de onderkant op 553 en 417 waar 352 hoort). */
async function inRust(el: Locator) {
  let rust = null as Vak | null;
  await expect.poll(async () => {
    rust = await el.evaluate((node): Vak | null => {
      const stijl = getComputedStyle(node);
      const vlak = stijl.transform === 'none' || new DOMMatrixReadOnly(stijl.transform).isIdentity;
      if (!vlak || stijl.opacity !== '1') return null;
      const r = node.getBoundingClientRect();
      return { boven: Math.round(r.top), onder: Math.round(r.bottom), rechts: Math.round(r.right), hoogte: Math.round(r.height) };
    });
    return rust !== null;
  }, { message: 'de toast staat stil', intervals: [100] }).toBe(true);
  return rust!;
}

/** De berekende waarde: voor een vast element de gebruikte maat in px, ook
 *  waar de klasse `auto` zet. Lees dus alleen de kant die de klasse zet. */
const afstand = (el: Locator, kant: 'top' | 'bottom') => el.evaluate((node, k) => getComputedStyle(node)[k], kant);

test('telefoon: een toast hangt boven het toetsenbord zolang het open staat, daarna weer boven het dock', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'de stapel staat alleen onder md onderaan');
  await nepToetsenbord(page);
  await metLaadfout(page);
  await page.goto('/');

  const toast = page.getByRole('status').filter({ hasText: 'niet laden' });
  await expect(toast).toBeVisible({ timeout: 15_000 });
  const stapel = page.locator('[aria-live="polite"]').filter({ has: toast });
  const hoogte = await page.evaluate(() => window.innerHeight);
  const bovenDock = await afstand(stapel, 'bottom');
  const dicht = (await inRust(toast)).onder;
  // Zonder de wijziging lag de toast hier onder de bovenrand van het toetsenbord.
  expect(dicht).toBeGreaterThan(hoogte - TOETSENBORD);

  await zetToetsenbord(page, TOETSENBORD);
  await expect.poll(() => afstand(stapel, 'bottom')).toBe(`${TOETSENBORD + 12}px`);
  const open = await inRust(toast);
  expect(open.onder).toBeLessThanOrEqual(hoogte - TOETSENBORD - 8);
  expect(open.boven).toBeGreaterThanOrEqual(0);

  await zetToetsenbord(page, 0);
  await expect.poll(() => afstand(stapel, 'bottom')).toBe(bovenDock);
  expect((await inRust(toast)).onder).toBe(dicht);
});

test('vanaf md blijft de stapel rechtsboven, ook met het toetsenbord open (iPad)', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'tabletbreedte in de telefoonprojecten, met WebKit erbij');
  await page.setViewportSize({ width: 834, height: 1112 });
  await nepToetsenbord(page);
  await metLaadfout(page);
  await page.goto('/');

  const toast = page.getByRole('status').filter({ hasText: 'niet laden' });
  await expect(toast).toBeVisible({ timeout: 15_000 });
  const stapel = page.locator('[aria-live="polite"]').filter({ has: toast });
  expect(await afstand(stapel, 'top')).toBe('16px');
  const plaats = (await inRust(toast)).boven;
  const stapelHoogte = (await vak(stapel)).hoogte;

  await zetToetsenbord(page, TOETSENBORD);
  // De stapel heeft de meting gezien, maar md:top-4 en md:bottom-auto winnen:
  // ze blijft rechtsboven en rekt niet uit tot boven het toetsenbord (dan zou
  // ze een groot stuk van het scherm onklikbaar maken).
  await expect(stapel).toHaveAttribute('style', new RegExp(`--toetsenbord-h: ${TOETSENBORD}px`));
  expect(await afstand(stapel, 'top')).toBe('16px');
  expect((await vak(stapel)).hoogte).toBe(stapelHoogte);
  const open = await inRust(toast);
  expect(open.boven).toBe(plaats);
  expect(open.rechts).toBeGreaterThan(834 - 40);
});
