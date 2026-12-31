import { test, expect } from '@playwright/test';
import { DEFECTEN, GEHEIM, TECHNIEKER, alsTelefoonfoto, bekijk, kiesFoto, maakJpg, meld, openMelden, vul, zetFotoServer } from './defectFotoHulp';

/**
 * Het deel van defect-foto.spec.ts dat van de browser zelf afhangt, in de engine
 * van Safari: tekenen, rechtop zetten en opnieuw schrijven als jpg. Hier gezet
 * met `test.use`, zodat het in het gewone telefoonproject meedraait.
 */
test.use({ browserName: 'webkit' });

test('een staande telefoonfoto vertrekt rechtop, verkleind en zonder plaats', async ({ page }) => {
  const verkeer = await zetFotoServer(page);
  await page.goto('/mijn-dag');
  await openMelden(page);
  await vul(page);
  await kiesFoto(page, alsTelefoonfoto(await maakJpg(page, 2400, 1800)));
  await expect(page.getByText('Gaat mee met je melding')).toBeVisible();
  await meld(page);
  await expect(page.getByText('Gemeld, de garage ziet het in de gele boek.')).toBeVisible();
  const [{ groot, klein }] = verkeer.fotos;
  expect(await bekijk(page, groot)).toEqual({ breed: 1200, hoog: 1600, boven: 'rood', onder: 'blauw' });
  expect(await bekijk(page, klein)).toEqual({ breed: 240, hoog: 320, boven: 'rood', onder: 'blauw' });
  expect(Buffer.from(groot.split(',')[1], 'base64').toString('latin1')).not.toContain(GEHEIM);
});

test('klein in het gele boek, groot na een tik', async ({ page }) => {
  const verkeer = await zetFotoServer(page, { user: TECHNIEKER, view: 'defecten', defecten: DEFECTEN.map((d) => ({ ...d, foto: d.id === 'd1' })) });
  await page.goto('/techniek/defecten');
  const knop = page.getByRole('button', { name: 'Foto bij Bus 26 openen' });
  await knop.scrollIntoViewIfNeeded();
  await expect(knop.locator('img')).toBeVisible();
  expect(verkeer.gevraagd).toEqual(['d1 klein']);
  await knop.click();
  await expect(page.getByRole('dialog', { name: 'Foto, Bus 26' }).getByRole('img')).toBeVisible();
});
