import { expect, test, type Page } from '@playwright/test';
import { logIn, zonderSessie } from './deeplinkHulp';
import { ADMIN, CHAUFFEUR, gaIntern, seed } from './helpers';

/**
 * Het scherm Vandaag is weg (30-12, keuze Jarno). Een oude link, uit een mail,
 * een pushbericht of een bladwijzer, opent het Overzicht: met of zonder datum
 * erachter, met of zonder sessie. Een chauffeur krijgt wat hij altijd kreeg:
 * de melding dat het scherm niet voor zijn rol is.
 */
const pad = (page: Page) => new URL(page.url()).pathname;
const overzicht = (page: Page) => page.getByRole('heading', { level: 1, name: 'Overzicht', exact: true });
/** De lijst zelf, niet alleen de kop: de verlofaanvraag uit de gedeelde testgegevens. */
const rij = (page: Page) => page.getByText('Verlofaanvraag · Alex De Paepe', { exact: true }).locator('visible=true');

for (const oud of ['/vandaag', '/vandaag/2027-01-04']) {
  test(`${oud} opent het Overzicht, ook na herladen`, async ({ page }) => {
    const fouten: string[] = [];
    page.on('pageerror', (e) => fouten.push(e.message));
    await seed(page, { user: ADMIN });
    await page.goto(oud);
    await expect(overzicht(page)).toBeVisible({ timeout: 15_000 });
    await expect(rij(page)).toBeVisible();
    expect(pad(page)).toMatch(/^\/overzicht/);
    await page.reload();
    await expect(overzicht(page)).toBeVisible({ timeout: 15_000 });
    await expect(rij(page)).toBeVisible();
    expect(pad(page)).toMatch(/^\/overzicht/);
    expect(fouten).toEqual([]);
  });
}

test('een oude link in een portaal dat al openstaat, en het oude ?view= van een pushbericht', async ({ page }) => {
  await seed(page, { user: ADMIN });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 });
  await gaIntern(page, '/vandaag/2027-01-04');
  await expect(overzicht(page)).toBeVisible();
  await expect(rij(page)).toBeVisible();
  await page.goto('/?view=vandaag');
  await expect(overzicht(page)).toBeVisible({ timeout: 15_000 });
  await expect(rij(page)).toBeVisible();
});

test('zonder sessie: eerst inloggen, daarna het Overzicht', async ({ page }) => {
  await zonderSessie(page, ADMIN);
  await page.goto('/vandaag');
  await logIn(page);
  await expect(overzicht(page)).toBeVisible({ timeout: 15_000 });
  await expect(rij(page)).toBeVisible();
});

test('een chauffeur: de melding en zijn eigen startscherm, zoals voorheen', async ({ page }) => {
  await seed(page, { user: CHAUFFEUR });
  await page.goto('/vandaag');
  await expect(page.getByText('Dit scherm is niet beschikbaar voor jouw rol.')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => pad(page)).toBe('/');
  await expect(overzicht(page)).toHaveCount(0);
});
