import { test, expect, type Page } from '@playwright/test';
import { ADMIN, seed, uitgeklapt } from './helpers';

/**
 * Het paneel Instellen van Openstaande diensten is een eigen chunk (14-12):
 * zo zit het niet meer in de warmup van de staf. Het scherm haalt het op zodra
 * het zelf openstaat; zolang het onderweg is staat het skelet er. De toestand
 * en elke schrijfactie blijven in het scherm, dus focus, de blokkade van een
 * half ingevulde rij en een onbewaarde bewerking werken zoals vóór de
 * verhuizing. Komt de chunk niet binnen omdat er geen bereik is, dan staat op
 * de plaats van het paneel een foutkaart met "Opnieuw proberen" en wordt er
 * niets herladen. Blijft de chunk met bereik weg, dan herlaadt het scherm
 * hoogstens één keer en staat daarna dezelfde foutkaart er. Deze proeven
 * leggen dat vast op de echte bouw.
 *
 * Draait in iPhone 13 (chromium) met een eigen desktopvenster, zoals
 * dekking-grens.spec.ts. Vaste klok en eigen gegevens: niets hangt af van
 * vandaag.
 */
test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

const CONFIG = {
  services: ['2101', '2607'],
  dayTypes: [{ name: 'schooldag', services: ['2101', '2607'] }, { name: 'zaterdag', services: [] }],
  weekdays: ['', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'zaterdag'],
  weekdayPeriods: [],
  overrides: [],
};
const LEEG: Record<string, unknown[]> = { '/api/leave': [], '/api/swaps': [], '/api/diversions': [] };

type Opslag = { dayTypes: { name: string; services: string[] }[] };

const CHUNK = /\/assets\/InstellenPaneel-[^/]+\.js$/;

/**
 * Opent het scherm; `houdChunk` laat de chunk van het paneel pas door als de
 * proef dat zegt, `breekChunk` breekt elke aanvraag van de chunk af tot de
 * proef `herstelChunk()` roept.
 */
async function open(page: Page, { houdChunk = false, breekChunk = false } = {}) {
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00+01:00'));
  await seed(page, {
    user: ADMIN,
    extra: (p) => (p.endsWith('/api/coverage-expectation-check') ? { afwijkingen: [] }
      : Object.entries(LEEG).find(([pad]) => p.endsWith(pad))?.[1]),
  });
  const opgeslagen: Opslag[] = [];
  // Na de seed gezet, dus eerst aan de beurt.
  await page.route((url) => url.pathname.endsWith('/api/coverage-expectations'), async (route) => {
    if (route.request().method() === 'PUT') {
      opgeslagen.push(route.request().postDataJSON() as Opslag);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(CONFIG) });
  });
  await page.route((url) => url.pathname.endsWith('/api/coverage-gaps'), (route) => {
    const url = new URL(route.request().url());
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ from: url.searchParams.get('from'), to: url.searchParams.get('to'), days: [], planningTot: '2027-01-17' }) });
  });
  let laatDoor = () => {};
  let chunkGevraagd = 0;
  if (houdChunk) {
    const wacht = new Promise<void>((r) => { laatDoor = r; });
    await page.route(CHUNK, async (route) => {
      chunkGevraagd += 1;
      await wacht;
      await route.continue();
    });
  }
  let gebroken = breekChunk;
  if (breekChunk) {
    await page.route(CHUNK, async (route) => {
      chunkGevraagd += 1;
      if (gebroken) await route.abort('failed');
      else await route.continue();
    });
  }
  await page.goto('/openstaande-diensten/2026-12');
  await expect(page.getByRole('heading', { level: 1, name: 'Openstaande diensten' })).toBeVisible({ timeout: 15_000 });
  return {
    opgeslagen,
    laatDoor: () => laatDoor(),
    chunkGevraagd: () => chunkGevraagd,
    herstelChunk: () => { gebroken = false; },
  };
}

const instellen = (page: Page) => page.getByRole('button', { name: 'Instellen', exact: true });
const paneel = (page: Page) => page.locator('.surface-card').filter({ has: page.getByRole('heading', { name: 'Dekkingsinstellingen' }) });
const namen = (page: Page) => page.getByPlaceholder('Naam dag-type');

test.describe('Openstaande diensten, het paneel Instellen', () => {
  test('een trage chunk: eerst het skelet, daarna het paneel met de instellingen, en de focus werkt zoals altijd', async ({ page }) => {
    const { laatDoor, chunkGevraagd } = await open(page, { houdChunk: true });
    // Het scherm vraagt het paneel zelf al, vóór iemand op Instellen tikt.
    await expect.poll(chunkGevraagd, { timeout: 15_000 }).toBeGreaterThan(0);

    await instellen(page).click();
    await expect(instellen(page)).toHaveAttribute('aria-pressed', 'true');
    const skelet = page.locator('#hoofdinhoud [aria-busy="true"]');
    await expect(skelet).toBeVisible();
    await expect(paneel(page)).toHaveCount(0);
    // De rest van het scherm blijft bedienbaar terwijl het paneel onderweg is.
    await expect(page.getByRole('button', { name: 'Volgende maand' })).toBeEnabled();

    laatDoor();
    await expect(paneel(page)).toBeVisible();
    await expect(skelet).toHaveCount(0);
    await expect(namen(page)).toHaveCount(2);
    await expect(namen(page).nth(0)).toHaveValue('schooldag');
    await expect(namen(page).nth(1)).toHaveValue('zaterdag');

    // Ook langs dit trage pad landt de focus op het nieuwe naamveld.
    await paneel(page).getByRole('button', { name: 'Dag-type', exact: true }).click();
    await expect(namen(page)).toHaveCount(3);
    await expect(namen(page).first()).toHaveValue('');
    await expect(namen(page).first()).toBeFocused();
  });

  test('zonder bereik: een foutkaart op de plaats van het paneel, geen herlaad, en Opnieuw proberen haalt het paneel zodra er weer bereik is', async ({ page, context, browserName }) => {
    // Alleen Chromium. In de WebKit van Playwright loopt het eerste deel gelijk
    // (de foutkaart, geen herlaad; nagekeken op 14-12), maar die browser
    // vraagt een chunk waarvan de modulepreload-link van Vite mislukte niet
    // meer op, ook niet na een herlaad: het herstel aan het einde van deze
    // proef kan daar niet slagen. Wat er dan wel gebeurt (één herlaad, daarna
    // de foutkaart) staat in de proef hieronder, die in beide browsers loopt.
    test.skip(browserName !== 'chromium', 'de WebKit van Playwright vraagt een mislukte chunk niet opnieuw op');
    const { chunkGevraagd, herstelChunk } = await open(page, { breekChunk: true });
    // Het stille ophalen bij het openen van het scherm is al mislukt.
    await expect.poll(chunkGevraagd, { timeout: 15_000 }).toBeGreaterThan(0);

    await context.setOffline(true);
    // Een merkteken dat een herlaad van de pagina niet overleeft.
    await page.evaluate(() => { (window as unknown as { merkteken?: string }).merkteken = 'zelfde pagina'; });

    await instellen(page).click();
    await expect(instellen(page)).toHaveAttribute('aria-pressed', 'true');
    const kaart = page.getByRole('alert').filter({ hasText: 'De dekkingsinstellingen konden niet laden.' });
    // Eén stille herkansing (0,8 s), daarna de kaart.
    await expect(kaart).toBeVisible({ timeout: 15_000 });
    await expect(kaart).toContainText('Je bent offline; probeer opnieuw zodra er bereik is.');
    await expect(kaart.getByRole('button', { name: 'Opnieuw proberen' })).toBeVisible();
    await expect(paneel(page)).toHaveCount(0);
    await expect(page.locator('#hoofdinhoud [aria-busy="true"]')).toHaveCount(0);
    // Niets herladen en niets weggegooid: de pagina is dezelfde, de vlag van
    // het vangnet staat niet, en de rest van het scherm is er nog.
    expect(await page.evaluate(() => (window as unknown as { merkteken?: string }).merkteken)).toBe('zelfde pagina');
    expect(await page.evaluate(() => sessionStorage.getItem('vhb-chunk-reload'))).toBeNull();
    await expect(page.getByRole('heading', { level: 1, name: 'Openstaande diensten' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Volgende maand' })).toBeEnabled();

    // Weer bereik en de chunk is te halen: Opnieuw proberen toont het paneel.
    herstelChunk();
    await context.setOffline(false);
    await expect(kaart).not.toContainText('Je bent offline');
    await kaart.getByRole('button', { name: 'Opnieuw proberen' }).click();
    await expect(paneel(page)).toBeVisible({ timeout: 15_000 });
    await expect(namen(page)).toHaveCount(2);
    await expect(namen(page).nth(0)).toHaveValue('schooldag');
    await expect(kaart).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { merkteken?: string }).merkteken)).toBe('zelfde pagina');
  });

  test('met bereik en een chunk die wegblijft: één herlaad, daarna de foutkaart, en geen herlaad bij elke klik', async ({ page }) => {
    const { chunkGevraagd } = await open(page, { breekChunk: true });
    await expect.poll(chunkGevraagd, { timeout: 15_000 }).toBeGreaterThan(0);
    let navigaties = 0;
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) navigaties += 1; });
    const kop = page.getByRole('heading', { level: 1, name: 'Openstaande diensten' });
    const kaart = page.getByRole('alert').filter({ hasText: 'De dekkingsinstellingen konden niet laden.' });
    const merk = () => page.evaluate(() => (window as unknown as { merkteken?: string }).merkteken);

    // Eerste klik: het vangnet haalt de verse shell en herlaadt, één keer.
    await page.evaluate(() => { (window as unknown as { merkteken?: string }).merkteken = 'eerste pagina'; });
    await instellen(page).click();
    await expect.poll(() => navigaties, { timeout: 15_000 }).toBe(1);
    // De nieuwe pagina staat er pas als het merkteken van de oude weg is: in
    // WebKit kan de oude pagina na de melding van de navigatie nog even antwoorden.
    await expect.poll(() => merk().catch(() => 'onderweg'), { timeout: 15_000 }).toBeUndefined();
    await expect(kop).toBeVisible({ timeout: 15_000 });

    // Tweede klik, op de herladen pagina: geen herlaad meer, wel de foutkaart.
    await page.evaluate(() => { (window as unknown as { merkteken?: string }).merkteken = 'na de herlaad'; });
    await instellen(page).click();
    await expect(kaart).toBeVisible({ timeout: 15_000 });
    await expect(kaart).not.toContainText('Je bent offline');
    await expect(kaart.getByRole('button', { name: 'Opnieuw proberen' })).toBeVisible();
    await expect(paneel(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Volgende maand' })).toBeEnabled();

    // Opnieuw proberen en sluiten en heropenen herladen evenmin.
    await kaart.getByRole('button', { name: 'Opnieuw proberen' }).click();
    await expect(kaart.getByRole('button', { name: 'Opnieuw proberen' })).toBeEnabled({ timeout: 15_000 });
    await instellen(page).click();
    await expect(instellen(page)).toHaveAttribute('aria-pressed', 'false');
    await instellen(page).click();
    await expect(kaart).toBeVisible({ timeout: 15_000 });
    expect(navigaties).toBe(1);
    expect(await merk()).toBe('na de herlaad');
  });

  test('een nieuw dag-type krijgt de focus, een half ingevulde rij blokkeert Opslaan met de focus op wat ontbreekt', async ({ page }) => {
    const { opgeslagen } = await open(page);
    await instellen(page).click();
    await expect(paneel(page)).toBeVisible();
    await expect(namen(page)).toHaveCount(2);

    await paneel(page).getByRole('button', { name: 'Dag-type', exact: true }).click();
    await expect(namen(page)).toHaveCount(3);
    await expect(namen(page).first()).toBeFocused();
    await expect(namen(page).first()).toHaveValue('');

    // Een dienst aanvinken zonder naam: Opslaan bewaart niets en wijst het veld aan.
    const dienst = paneel(page).getByRole('button', { name: '2607', exact: true }).first();
    await uitgeklapt(dienst);
    await dienst.click();
    await paneel(page).getByRole('button', { name: 'Opslaan', exact: true }).click();
    await expect(namen(page).first()).toHaveAttribute('aria-invalid', 'true');
    await expect(namen(page).first()).toBeFocused();
    await expect(paneel(page).getByText('Onvolledig, nog nodig: een naam. Vul aan of verwijder de rij.')).toBeVisible();
    expect(opgeslagen).toHaveLength(0);

    // Aanvullen en opslaan: één schrijfactie met het nieuwe dag-type vooraan.
    await namen(page).first().fill('vakantie');
    await paneel(page).getByRole('button', { name: 'Opslaan', exact: true }).click();
    await expect.poll(() => opgeslagen.length).toBe(1);
    expect(opgeslagen[0].dayTypes).toEqual([
      { name: 'vakantie', services: ['2607'] },
      { name: 'schooldag', services: ['2101', '2607'] },
      { name: 'zaterdag', services: [] },
    ]);
  });

  test('een onbewaarde bewerking overleeft sluiten en heropenen van het paneel', async ({ page }) => {
    const { opgeslagen } = await open(page);
    await instellen(page).click();
    await expect(namen(page)).toHaveCount(2);
    await paneel(page).getByRole('button', { name: 'Dag-type', exact: true }).click();
    await namen(page).first().fill('vakantie');

    await instellen(page).click();
    await expect(instellen(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(paneel(page)).toHaveCount(0);

    await instellen(page).click();
    await expect(paneel(page)).toBeVisible();
    await expect(namen(page)).toHaveCount(3);
    await expect(namen(page).first()).toHaveValue('vakantie');
    expect(opgeslagen).toHaveLength(0);
  });
});
