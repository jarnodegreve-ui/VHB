import { expect, test, type Page } from '@playwright/test';
import { ADMIN, seed } from './helpers';

/**
 * Het Designsysteem staat niet in het menu (30-12, keuze Jarno): je komt er via
 * de rij onderaan Systeemstatus. Titel en adres kloppen, het menu toont geen
 * andere regel als open scherm, en terug in de browser is weer Systeemstatus.
 */
const kop = (page: Page, naam: string) => page.getByRole('heading', { level: 1, name: naam, exact: true });
const pad = (page: Page) => new URL(page.url()).pathname;
const opgelicht = (page: Page) => page.locator('aside[aria-label="Zijbalk"] [aria-current="page"]');

test('Systeemstatus → Designsysteem en terug', async ({ page }) => {
  await seed(page, { user: ADMIN, view: 'beheer-debug' });
  await page.goto('/beheer/systeemstatus');
  await expect(kop(page, 'Systeemstatus')).toBeVisible({ timeout: 15_000 });
  await expect(opgelicht(page)).toHaveText('Systeemstatus');
  await expect(page.locator('aside[aria-label="Zijbalk"]').getByText('Designsysteem')).toHaveCount(0);

  await page.locator('#hoofdinhoud').getByRole('button', { name: 'Bekijken', exact: true }).click();
  await expect(kop(page, 'Designsysteem')).toBeVisible({ timeout: 15_000 });
  expect(pad(page)).toBe('/beheer/designsysteem');
  await expect(opgelicht(page)).toHaveCount(0);

  await page.goBack();
  await expect(kop(page, 'Systeemstatus')).toBeVisible();
  expect(pad(page)).toBe('/beheer/systeemstatus');
  await expect(opgelicht(page)).toHaveText('Systeemstatus');
});
