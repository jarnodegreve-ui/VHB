import { test, expect, type Page } from '@playwright/test';
import { ADMIN, USERS, gaIntern, seed } from './helpers';
import { dayOffset } from '../scripts/audit-fixtures.mjs';

/**
 * Planner en admin bewaren verlof en ziekte met de hele lijst: de server haalt
 * weg wat erin ontbreekt, en alleen het versienummer verraadt een oude lijst
 * (23-12-2026). Hier met de echte app en een server die dat nummer meegeeft
 * zoals de echte; alle gevallen staan in src/app/data/verlofLijst.test.tsx.
 *
 * De bestandsnaam begint met `deeplinks-`: zo draait de spec mee in het
 * desktopproject én in WebKit (playwright.config.ts kiest op naam).
 */
const [TEST, ALEX, DIMITRI] = ['Test Chauffeur', 'Alex De Paepe', 'Dimitri Van Hecke'].map((naam) => USERS.find((u) => u.name === naam)!);

const rij = (id: string, wie: typeof ALEX, van: number, tot: number, extra: object = {}) => ({
  id, userId: wie.id, startDate: dayOffset(van), endDate: dayOffset(tot), type: 'betaald_verlof', status: 'pending', createdAt: new Date().toISOString(), ...extra,
});
const ZIEK = { type: 'ziekte', status: 'approved' };

async function opzet(page: Page) {
  const server = {
    nummer: 1,
    lijst: [rij('dimitri', DIMITRI, 20, 22), rij('alex', ALEX, 10, 12), rij('ziek', ALEX, -1, 1, ZIEK)],
    stand: () => server.lijst.map((r) => `${r.id}:${r.status}`),
    /** Een collega keurt goed en meldt iemand ziek, en er komt een aanvraag bij. */
    intussen: () => {
      server.lijst = [...server.lijst.map((r) => (r.id === 'dimitri' ? { ...r, status: 'approved' } : r)), rij('nieuw', TEST, 40, 41), rij('ziek-test', TEST, 0, 1, ZIEK)];
      server.nummer += 1;
    },
  };
  await seed(page, { user: ADMIN });
  await page.route(/\/api\/leave(\/alex)?$/, async (route) => {
    const request = route.request();
    const antwoord = (json: unknown, status = 200) => route.fulfill({ status, json, headers: { 'x-collection-revision': `v${server.nummer}` } });
    if (request.method() === 'GET') return antwoord(server.lijst);
    if (request.method() === 'POST' && request.headers()['x-collection-revision'] !== `v${server.nummer}`) return antwoord({ error: 'Gewijzigd door iemand anders', conflict: 'revision' }, 409);
    const body = request.postDataJSON();
    server.lijst = request.method() === 'POST' ? body : server.lijst.map((r) => (r.id === 'alex' ? { ...r, status: body.status } : r));
    server.nummer += 1;
    return antwoord({ success: true, leave: server.lijst.find((r) => r.id === 'alex') });
  });
  return server;
}
/** Een rij in "Wachtend op goedkeuring". */
const wachtend = (page: Page, naam: string) => page.getByRole('checkbox', { name: `Selecteer ${naam}` });

test('Verlof: goedkeuren en meteen verlof vastleggen, terwijl het scherm een nieuwe aanvraag nog niet kent', async ({ page }) => {
  const server = await opzet(page);
  await page.goto('/verlof/alex');
  const goedkeuren = page.getByRole('button', { name: 'Goedkeuren', exact: true });
  await expect(goedkeuren).toBeVisible({ timeout: 15_000 });
  server.intussen();
  await goedkeuren.click();
  await expect(page.getByText(`Verlof goedgekeurd: ${ALEX.name}`)).toBeVisible();
  await expect(wachtend(page, DIMITRI.name), 'het scherm weet nog van niets').toBeVisible();
  await expect(wachtend(page, TEST.name)).toHaveCount(0);

  await page.getByRole('button', { name: 'Verlof registreren' }).first().click();
  const formulier = page.locator('form').filter({ hasText: 'Periode kiezen' });
  await formulier.getByLabel(/Chauffeur/).selectOption({ label: ALEX.name });
  for (const [veld, over] of [['Startdatum', 60], ['Einddatum', 61]] as const) {
    await formulier.getByLabel(veld, { exact: true }).fill(dayOffset(over).split('-').reverse().join('/'));
    await formulier.getByLabel(veld, { exact: true }).blur();
  }
  await formulier.getByRole('button', { name: 'Vastleggen' }).click();
  await expect(page.getByText(/^Alex De Paepe: betaald verlof .* vastgelegd\.$/)).toBeVisible();
  expect(server.stand()).toEqual(['dimitri:approved', 'alex:approved', 'ziek:approved', 'nieuw:pending', 'ziek-test:approved', `${server.lijst.at(-1)!.id}:approved`]);
  expect(server.lijst.at(-1)).toMatchObject({ userId: ALEX.id, startDate: dayOffset(60), endDate: dayOffset(61) });
  await expect(wachtend(page, TEST.name), 'en nu staat de nieuwe aanvraag er').toHaveCount(1);
  await expect(wachtend(page, DIMITRI.name)).toHaveCount(0);
});

test('Ziekte: een melding verwijderen en pas op een ander scherm "Ongedaan maken"', async ({ page }) => {
  const server = await opzet(page);
  await page.goto('/beheer/ziekte/ziek');
  await page.getByRole('button', { name: /^Melding verwijderen/ }).click({ timeout: 15_000 });
  const melding = page.getByRole('status').filter({ hasText: `Ziekmelding van ${ALEX.name} verwijderd.` });
  await expect(melding).toBeVisible();
  // De knop staat er zes seconden, met de muis erop zo lang als het duurt.
  await melding.hover();
  expect(server.stand()).toEqual(['dimitri:pending', 'alex:pending']);

  await gaIntern(page, '/verlof');
  await expect(wachtend(page, DIMITRI.name)).toBeVisible();
  server.intussen();
  // Even geen bereik: daarna haalt de app alles opnieuw op.
  await page.evaluate(() => { for (const soort of ['offline', 'online']) window.dispatchEvent(new Event(soort)); });
  await expect(wachtend(page, TEST.name), 'de app kent de nieuwe aanvraag').toBeVisible();
  await melding.getByRole('button', { name: 'Ongedaan maken', exact: true }).click();
  await expect.poll(server.stand).toEqual(['dimitri:approved', 'alex:pending', 'nieuw:pending', 'ziek-test:approved', 'ziek:approved']);
  await expect(page.getByText('Ziekmelding bijgewerkt.')).toBeVisible();
});
