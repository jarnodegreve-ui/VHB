import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ADMIN, AXE_TAGS, gaIntern, seed, wachtOpAnimaties } from './helpers';

/**
 * De back-up die de beheerder zelf downloadt. Wat erin ontbreekt staat in een
 * kop van het antwoord; hier komt die kop echt door de browser binnen. Welke
 * tekst bij welk geval hoort, staat in DebugView.backup.test.tsx.
 */
async function opSysteemstatus(page: Page, ontbreekt: string[][], wacht: Promise<void> = Promise.resolve()) {
  await seed(page, { user: ADMIN, view: 'beheer-debug' });
  await page.route('**/api/backup', async (route) => {
    await wacht;
    await route.fulfill({
      contentType: 'application/json',
      headers: { 'X-Backup-Ontbreekt': encodeURIComponent(JSON.stringify(ontbreekt.shift())) },
      body: '{"version":2}',
    });
  });
  await page.goto('/beheer/systeemstatus');
}
const melding = (page: Page) => page.getByText('Back-up onvolledig', { exact: true });

for (const [toestel, maat] of [['telefoon', null], ['pc', { width: 1440, height: 900 }]] as const) {
  test(`${toestel}: de kaart zegt wat er ontbreekt, en dat blijft staan tot een volledige back-up binnen is`, async ({ page }) => {
    if (maat) await page.setViewportSize(maat);
    await opSysteemstatus(page, [['defecten', 'werkprestaties', 'e-mailadressen van de accounts'], []]);
    const [bestand] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download back-up' }).click()]);
    expect(bestand.suggestedFilename()).toMatch(/^vhb-backup-\d{4}-\d{2}-\d{2}\.json$/);

    const vak = page.getByRole('status').filter({ has: melding(page) });
    await expect(vak).toContainText('ontbreken 3 delen die niet gelezen konden worden: defecten, werkprestaties en e-mailadressen van de accounts.');
    const opnieuw = page.getByRole('button', { name: 'Opnieuw downloaden' });
    await expect(vak).toBeInViewport({ ratio: 1 });
    await expect(opnieuw).toBeInViewport({ ratio: 1 });
    expect(await page.locator('[data-scroll-root]').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await wachtOpAnimaties(page);
    const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).include('.surface-card:has([role="status"])').analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);

    await gaIntern(page, '/overzicht');
    await expect(melding(page)).toHaveCount(0);
    await gaIntern(page, '/beheer/systeemstatus');
    await expect(melding(page)).toBeVisible();

    await Promise.all([page.waitForEvent('download'), opnieuw.click()]);
    await expect(melding(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Download back-up' })).toBeVisible();
  });
}

test('wie intussen op een ander scherm zit, leest het daar en staat er met één tik', async ({ page }) => {
  let klaar = () => {};
  await opSysteemstatus(page, [['werkprestaties']], new Promise<void>((los) => { klaar = los; }));
  await page.getByRole('button', { name: 'Download back-up' }).click();
  await expect(page.getByRole('button', { name: 'Exporteren…' })).toBeDisabled();
  await gaIntern(page, '/overzicht');
  await expect(page.getByRole('button', { name: 'Exporteren…' })).toHaveCount(0);
  klaar();
  await expect(page.getByText('Back-up onvolledig. Kijk bij Systeemstatus, onder Back-up.')).toBeVisible();
  await page.getByRole('button', { name: 'Bekijken' }).click();
  await expect(page).toHaveURL(/\/beheer\/systeemstatus$/);
  await expect(page.getByText('ontbreekt een deel dat niet gelezen kon worden: werkprestaties.')).toBeVisible();
});

test('op een laag scherm bedekt de melding met Bewaren de knop om opnieuw te downloaden niet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // De app op het beginscherm: na lang lezen opent het deelblad niet meer vanzelf.
  await page.addInitScript(() => Object.defineProperties(navigator, {
    standalone: { value: true },
    canShare: { value: () => true },
    share: { value: () => Promise.reject(new DOMException('', 'NotAllowedError')) },
  }));
  await opSysteemstatus(page, [['defecten', 'werkprestaties', 'e-mailadressen van de accounts']]);
  await page.getByRole('button', { name: 'Download back-up' }).click();

  const bewaren = page.getByRole('status').filter({ has: page.getByRole('button', { name: 'Bewaren' }) });
  const opnieuw = page.getByRole('button', { name: 'Opnieuw downloaden' });
  await expect(bewaren).toBeVisible();
  await wachtOpAnimaties(page);
  await expect(bewaren).toBeInViewport({ ratio: 1 });
  await expect(opnieuw).toBeInViewport({ ratio: 1 });
  const [knop, kaart] = [(await opnieuw.boundingBox())!, (await bewaren.boundingBox())!];
  expect(knop.y + knop.height).toBeLessThanOrEqual(kaart.y);
});
