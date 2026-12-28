import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { liveBussen } from '../scripts/audit-fixtures.mjs';
import { AXE_TAGS, CHAUFFEUR, seed } from './helpers';

/**
 * Live voertuigen (28-12): de kaart en de lijst in echte browsers. De regels zelf
 * (welke dienst, welke volgorde, waar een nummer komt) hebben hun eigen
 * proeven zonder browser. De vloot is verzonnen, en geen enkele proef raakt De
 * Lijn of de kaartdienst: `seed` vangt de tegels op.
 */
type Antwoord = ReturnType<typeof liveBussen>;

/** Opent het scherm; `antwoord` maakt elk antwoord van de server (de eerste keer is 1). */
async function open(page: Page, antwoord: (keer: number) => Antwoord = () => liveBussen(), thema?: 'light' | 'dark') {
  const buiten: string[] = [];
  const fouten: string[] = [];
  let keer = 0;
  page.on('request', (r) => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && u.hostname !== 'localhost') buiten.push(u.origin); });
  page.on('pageerror', (e) => fouten.push(e.message));
  await page.clock.install();
  await seed(page, { user: CHAUFFEUR, view: 'live-bussen', thema, extra: (pad) => (pad.endsWith('/api/live-bussen') ? antwoord((keer += 1)) : undefined) });
  await page.goto('/live-voertuigen');
  await expect(page.getByRole('list', { name: 'Bussen' })).toBeVisible({ timeout: 15_000 });
  return { buiten, fouten, keren: () => keer };
}
const kaart = (page: Page) => page.getByRole('region', { name: 'Kaart met de bussen' });
const bus = (page: Page, nummer: string) => kaart(page).getByRole('button', { name: new RegExp(`^Bus ${nummer}\\b`) });
const rij = (page: Page, nummer: string) => page.getByRole('list', { name: 'Bussen' }).getByRole('listitem').filter({ hasText: nummer });
const midden = async (page: Page, nummer: string) => { const v = (await bus(page, nummer).boundingBox())!; return { x: v.x + v.width / 2, y: v.y + v.height / 2 }; };

/** Alles wat over elkaar staat: nummers, de knoppen en de naam van de bron. */
const overElkaar = (page: Page) => page.evaluate(() => {
  const vakken = [...document.querySelectorAll<HTMLElement>('.live-bus-nummer')].map((el) => ({ naam: el.textContent ?? '', r: el.getBoundingClientRect() }));
  for (const naam of ['Dichterbij', 'Verder weg', 'Toon alle bussen']) vakken.push({ naam, r: document.querySelector(`button[aria-label="${naam}"]`)!.getBoundingClientRect() });
  vakken.push({ naam: 'bron', r: document.querySelector('a[href*="openstreetmap.org/copyright"]')!.getBoundingClientRect() });
  const uit: string[] = [];
  vakken.forEach((a, i) => vakken.slice(i + 1).forEach((b) => {
    if (/bus|bron|Dichterbij|weg/.test(a.naam) && /bus|bron|Dichterbij|weg/.test(b.naam)) return;
    if (a.r.left < b.r.right - 0.5 && a.r.right > b.r.left + 0.5 && a.r.top < b.r.bottom - 0.5 && a.r.bottom > b.r.top + 0.5) uit.push(`${a.naam} over ${b.naam}`);
  }));
  return uit;
});

test('elke bus staat op de kaart en in de lijst, en geen twee nummers staan over elkaar', async ({ page }) => {
  const { buiten, fouten } = await open(page);
  await expect(kaart(page).getByRole('button')).toHaveCount(10);
  await expect(page.getByRole('list', { name: 'Bussen' }).getByRole('listitem')).toHaveCount(10);
  await expect(bus(page, '990001')).toHaveAccessibleName('Bus 990001, Oosterdam Markt naar Westhoek Station, 7 minuten te laat');
  await expect(bus(page, '990001').locator('.live-bus-nummer')).toHaveAttribute('data-laat', '+7');
  await expect(bus(page, '990001')).toHaveText('990001');
  await expect(bus(page, '990004').locator('.live-bus-nummer')).not.toHaveAttribute('data-laat');
  expect(await overElkaar(page)).toEqual([]);
  // Ook na inzoomen en uitzoomen niet.
  for (const knop of ['Dichterbij', 'Verder weg', 'Verder weg', 'Verder weg']) {
    await page.getByRole('button', { name: knop }).click();
    await page.waitForTimeout(450);
    expect(await overElkaar(page), knop).toEqual([]);
  }
  // Het raakvlak is minstens 44 px, en de pagina schuift nooit opzij.
  const vak = (await bus(page, '990001').boundingBox())!;
  expect(Math.min(vak.width, vak.height)).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await expect(page.getByRole('link', { name: '© OpenStreetMap-bijdragers' })).toBeInViewport();
  // Alleen de kaartdienst, en die is hier onderschept.
  expect([...new Set(buiten)]).toEqual(['https://tile.openstreetmap.org']);
  expect(fouten).toEqual([]);
});

test('jouw dienst staat bovenaan, met het streepje', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('list', { name: 'Bussen' }).getByRole('listitem').first()).toContainText(/990006.*jouw dienst/);
});

test('een tik op een rij brengt de kaart naar die bus, een tik op een bus licht haar rij op', async ({ page, isMobile }) => {
  await open(page);
  await rij(page, '990008').getByRole('button').click();
  await expect(rij(page, '990008')).toHaveAttribute('aria-current', 'true');
  await expect(kaart(page)).toBeInViewport({ ratio: 0.9 });
  await expect(async () => {
    const vak = (await kaart(page).boundingBox())!;
    const b = await midden(page, '990008');
    expect(Math.hypot(b.x - (vak.x + vak.width / 2), b.y - (vak.y + vak.height / 2))).toBeLessThan(4);
  }).toPass({ timeout: 5_000 });

  await page.getByRole('button', { name: 'Toon alle bussen' }).click();
  await page.waitForTimeout(600);
  // Op het nummer tikken telt ook, niet alleen op de pijl.
  await bus(page, '990003').locator('.live-bus-nummer').click();
  await expect(rij(page, '990003')).toHaveAttribute('aria-current', 'true');
  await expect(rij(page, '990008')).not.toHaveAttribute('aria-current', 'true');
  await expect(bus(page, '990003')).toHaveAttribute('aria-pressed', 'true');
  if (isMobile) await expect(page.getByRole('list', { name: 'Bussen' }).getByRole('listitem').first()).toContainText('990003');
  else await expect(rij(page, '990003')).toBeInViewport();
});

test('met het toetsenbord: Enter op een bus kiest ze', async ({ page }) => {
  await open(page);
  await bus(page, '990002').focus();
  await page.keyboard.press('Enter');
  await expect(rij(page, '990002')).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('Space');
  await expect(rij(page, '990002')).not.toHaveAttribute('aria-current', 'true');
});

test('na verschuiven blijft de kaart staan bij elke verversing, en "Toon alle bussen" past ze weer in beeld', async ({ page }) => {
  // Elk volgend antwoord rijdt 990004 verder naar het noorden, tot buiten de kaart.
  const { keren } = await open(page, (keer) => {
    const s = liveBussen();
    return { ...s, bussen: s.bussen.map((b) => (b.bus === '990004' ? { ...b, lat: Number(b.lat) + (keer - 1) * 0.12 } : b)) };
  });
  await expect(bus(page, '990004')).toBeVisible();
  const vak = (await kaart(page).boundingBox())!;
  const inBeeld = async (nummer: string) => { const b = await midden(page, nummer); return b.x > vak.x && b.x < vak.x + vak.width && b.y > vak.y && b.y < vak.y + vak.height; };

  // Nog niets aangeraakt: rijdt een bus uit beeld, dan schuift de kaart mee.
  await page.clock.fastForward(21_000);
  await expect.poll(keren).toBe(2);
  await expect.poll(() => inBeeld('990004')).toBe(true);

  const [x, y] = [vak.x + vak.width * 0.45, vak.y + vak.height * 0.62];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 40, y - 30, { steps: 6 });
  await page.mouse.move(x - 60, y - 40, { steps: 4 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(600);
  const voor = await midden(page, '990003');
  for (let i = 3; i <= 5; i += 1) {
    await page.clock.fastForward(21_000);
    await expect.poll(keren).toBe(i);
  }
  await page.waitForTimeout(300);
  const na = await midden(page, '990003');
  expect(Math.hypot(na.x - voor.x, na.y - voor.y)).toBeLessThan(1);
  expect(await inBeeld('990004')).toBe(false);

  await page.getByRole('button', { name: 'Toon alle bussen' }).click();
  await expect.poll(() => inBeeld('990004')).toBe(true);
  await page.waitForTimeout(500);
  expect(await overElkaar(page)).toEqual([]);
});

test('ruim vijf minuten geen gegevens: komt de kaart terug, dan staat ze waar ze stond en verspringt de pagina niet', async ({ page }) => {
  let weg = false;
  // Het uur van de server loopt mee met de klok van de browser.
  const { keren, fouten } = await open(page, (keer) => {
    const s = liveBussen(Date.now() + (keer - 1) * 20_000);
    return weg ? { ...s, staat: 'geen_antwoord', opgehaald: null as never, bussen: [] } : s;
  });
  await rij(page, '990008').getByRole('button').click();
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Verder weg' }).click();
  await page.waitForTimeout(600);
  const plek = async () => { const vak = (await kaart(page).boundingBox())!; const b = await midden(page, '990003'); return { x: b.x - vak.x, y: b.y - vak.y }; };
  const voor = await plek();
  // Naar het einde van de lijst, zoals iemand die verder leest.
  const rol = page.locator('[data-scroll-root]');
  weg = true;
  for (let i = 0; i < 17; i += 1) { const n = keren(); await page.clock.fastForward(20_000); await expect.poll(keren).toBeGreaterThan(n); }
  await expect(page.getByText('Geen gegevens van De Lijn')).toBeVisible();
  weg = false;
  const boven = await rol.evaluate((el) => el.scrollTop);
  await page.clock.fastForward(20_000);
  await expect(bus(page, '990003')).toBeVisible();
  await page.waitForTimeout(700);
  const na = await plek();
  expect(Math.hypot(na.x - voor.x, na.y - voor.y)).toBeLessThan(3);
  expect(await rol.evaluate((el) => el.scrollTop)).toBe(boven);
  expect(fouten).toEqual([]);
});

test('omlaag slepen op de kaart start geen "trekken om te verversen"', async ({ page, isMobile, browserName }) => {
  test.skip(!isMobile || browserName !== 'chromium', 'aanrakingen nabootsen kan alleen in Chromium');
  await open(page);
  // Pas als de kaart er is houdt ze de vinger bij zich.
  await expect(bus(page, '990003')).toBeVisible();
  const verschuiving = await kaart(page).evaluate((el) => {
    const r = el.getBoundingClientRect();
    const stuur = (soort: string, dy: number) => {
      const t = new Touch({ identifier: 1, target: el, clientX: r.left + 150, clientY: r.top + 60 + dy });
      el.dispatchEvent(new TouchEvent(soort, { bubbles: true, cancelable: true, touches: [t], targetTouches: [t], changedTouches: [t] }));
    };
    stuur('touchstart', 0); stuur('touchmove', 40); stuur('touchmove', 120);
    return document.querySelector<HTMLElement>('[data-scroll-root]')!.style.transform;
  });
  expect(verschuiving).toBe('');
});

test('laadt de kaart niet, dan blijft de lijst volledig bruikbaar', async ({ page }) => {
  await page.route(/\/assets\/kaart-[^/]*\.js/, (route) => route.abort());
  let navigaties = 0;
  page.on('framenavigated', () => { navigaties += 1; });
  await open(page);
  await expect(page.getByRole('list', { name: 'Bussen' }).getByRole('listitem')).toHaveCount(10);
  const voor = navigaties;
  await page.clock.fastForward(2_000);
  await expect(page.getByText('De kaart kon niet laden. De lijst werkt gewoon verder.')).toBeVisible({ timeout: 10_000 });
  await rij(page, '990002').getByRole('button').click();
  await expect(rij(page, '990002')).toHaveAttribute('aria-current', 'true');
  expect(navigaties).toBe(voor);
});

test('donker: contrast en namen kloppen, ook met een gekozen en een verouderde bus', async ({ page }) => {
  await open(page, undefined, 'dark');
  await bus(page, '990001').click();
  await expect(rij(page, '990001')).toHaveAttribute('aria-current', 'true');
  await page.waitForTimeout(400);
  const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).include('main').analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
});
