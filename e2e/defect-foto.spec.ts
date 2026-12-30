import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Page } from '@playwright/test';
import { ADMIN, AXE_TAGS, historiekOpgeruimd, kanScrollen, seed, CHAUFFEUR, wachtOpAnimaties } from './helpers';
import { DEFECTEN, GEHEIM, TECHNIEKER, alsTelefoonfoto, bekijk, kiesFoto, maakJpg, meld, openMelden, vul, zetFotoServer } from './defectFotoHulp';

/**
 * Een foto bij *Defect melden* (30-12): meesturen, bekijken en verwijderen, met
 * een echte jpg en een echte bestandskiezer. De regels van de server staan in
 * src/apiIntegratie/defectFoto.test.ts, de losse toestanden van het venster in
 * src/components/DefectMeldenFoto.test.tsx.
 */
const MET_FOTO = DEFECTEN.map((d) => ({ ...d, foto: d.id === 'd1' }));
const axe = async (page: Page, vlak: string) => {
  await wachtOpAnimaties(page);
  const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).include(vlak).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`)).toEqual([]);
};

test.describe('meesturen', () => {
  test('de melding gaat eerst, de foto verkleind en rechtop erna, zonder plaats of toestel', async ({ page }) => {
    const verkeer = await zetFotoServer(page);
    await page.goto('/mijn-dag');
    await openMelden(page);
    await vul(page);
    await kiesFoto(page, alsTelefoonfoto(await maakJpg(page, 2400, 1800)));
    await expect(page.getByText('Gaat mee met je melding')).toBeVisible();
    await meld(page);
    await expect(page.getByText('Gemeld, de garage ziet het in de gele boek.')).toBeVisible();
    expect(verkeer.meldingen).toEqual([{ vehicleId: 'v26', werktype: 'T', omschrijving: 'Kras rechts achter' }]);
    expect(verkeer.fotos.map((f) => f.pad)).toEqual(['/api/defecten/nieuw/foto']);
    const [{ groot, klein }] = verkeer.fotos;
    // Een kwartslag met de klok mee: links (rood) staat nu boven.
    expect(await bekijk(page, groot)).toEqual({ breed: 1200, hoog: 1600, boven: 'rood', onder: 'blauw' });
    expect(await bekijk(page, klein)).toEqual({ breed: 240, hoog: 320, boven: 'rood', onder: 'blauw' });
    for (const url of [groot, klein]) {
      const inhoud = Buffer.from(url.split(',')[1], 'base64').toString('latin1');
      expect(inhoud).not.toContain(GEHEIM);
      expect(inhoud).not.toContain('Exif');
    }
    await kanScrollen(page);
    await historiekOpgeruimd(page);
  });

  test('de foto kan niet mee: de melding is binnen, en alleen de foto gaat opnieuw', async ({ page }) => {
    let bereik = false;
    const verkeer = await zetFotoServer(page, { fotoLukt: () => bereik });
    await page.goto('/mijn-dag');
    await openMelden(page);
    await vul(page);
    await kiesFoto(page, await maakJpg(page, 800, 600));
    await meld(page);
    await expect(page.getByText('Je melding is binnen')).toBeVisible();
    await expect(page.getByText('De foto kon niet mee')).toBeVisible();
    await axe(page, '[role="dialog"]');
    bereik = true;
    await page.getByRole('button', { name: 'Opnieuw sturen' }).click();
    await expect(page.getByText('De foto staat bij je melding.')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(verkeer.meldingen).toHaveLength(1);
    expect(verkeer.fotos).toHaveLength(2);
  });

  test('een bestand dat geen foto is: gewone uitleg, en melden kan zonder', async ({ page }) => {
    const verkeer = await zetFotoServer(page);
    await page.goto('/mijn-dag');
    await openMelden(page);
    await vul(page);
    await kiesFoto(page, Buffer.from('dit is geen beeld'), 'IMG_0001.HEIC');
    await expect(page.getByRole('alert')).toHaveText('Deze foto lukt niet. Kies een andere, of meld zonder foto.');
    await meld(page);
    await expect(page.getByText('Gemeld, de garage ziet het in de gele boek.')).toBeVisible();
    expect([verkeer.meldingen.length, verkeer.fotos.length]).toEqual([1, 0]);
  });

  test('de app herlaadt terwijl de camera open is: de tekst staat er nog, tot ze gemeld of geannuleerd is', async ({ page }) => {
    await zetFotoServer(page);
    await page.goto('/mijn-dag');
    await openMelden(page);
    await vul(page, 'Deur 2 sluit traag');
    const kiezer = page.waitForEvent('filechooser');
    await page.getByText('Foto toevoegen').click();
    await kiezer;
    await page.reload();
    await openMelden(page);
    await expect(page.getByRole('textbox', { name: /Wat is er mis/ })).toHaveValue('Deur 2 sluit traag');
    await expect(page.getByRole('combobox', { name: 'Bus' })).toHaveValue('v26');
    await expect(page.getByText('Je tekst van daarnet staat er nog.')).toBeVisible();
    await page.getByRole('button', { name: 'Annuleren' }).click();
    await page.getByRole('button', { name: 'Niet bewaren' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await openMelden(page);
    await expect(page.getByRole('textbox', { name: /Wat is er mis/ })).toHaveValue('');
  });

  test('de server kan nog geen foto bewaren: het venster is zoals het was', async ({ page }) => {
    await seed(page, { user: CHAUFFEUR, view: 'mijn-dag' });
    await page.goto('/mijn-dag');
    const venster = await openMelden(page);
    await expect(venster.getByText('Jouw laatste meldingen')).toBeVisible();
    await expect(venster.locator('input[type="file"]')).toHaveCount(0);
  });

  test('op 360 breed met tekst op 200 procent past het fotoveld in zijn kolom', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await zetFotoServer(page);
    await page.goto('/mijn-dag');
    const venster = await openMelden(page);
    await page.addStyleTag({ content: 'html{font-size:32px!important}' });
    const veld = venster.locator('input[type="file"]').locator('..');
    const uitsteek = () => veld.evaluate((el) => {
      const kolom = el.closest('form')!.querySelector('textarea')!.getBoundingClientRect();
      return Math.max(...[el, ...el.querySelectorAll('label, img, p, button')].map((e) => Math.ceil(e.getBoundingClientRect().right - kolom.right)));
    });
    expect(await uitsteek()).toBeLessThanOrEqual(0);
    await kiesFoto(page, await maakJpg(page, 800, 600));
    await expect(page.getByText('Gaat mee met je melding')).toBeVisible();
    expect(await uitsteek()).toBeLessThanOrEqual(0);
  });

  for (const thema of ['light', 'dark'] as const) {
    test(`toegankelijk zonder en met foto (${thema})`, async ({ page }) => {
      await zetFotoServer(page, { thema });
      await page.goto('/mijn-dag');
      await openMelden(page);
      await axe(page, '[role="dialog"]');
      await kiesFoto(page, await maakJpg(page, 800, 600));
      await expect(page.getByRole('img', { name: 'De gekozen foto' })).toBeVisible();
      await axe(page, '[role="dialog"]');
    });
  }
});

const bekijkFlow = (naam: string, rij: 'li' | 'tr') => test(`${naam}: klein in de lijst, groot na een tik, en echt weg na verwijderen`, async ({ page }) => {
  const verkeer = await zetFotoServer(page, { user: TECHNIEKER, view: 'defecten', defecten: MET_FOTO });
  await page.goto('/techniek/defecten');
  const melding = page.locator(`${rij}:visible`).filter({ hasText: 'Bel doet het niet altijd' });
  const knop = melding.getByRole('button', { name: 'Foto bij Bus 26 openen' });
  await knop.scrollIntoViewIfNeeded();
  await expect(knop.locator('img')).toBeVisible();
  // Tabel en telefoonlijst staan allebei in de pagina: alleen de zichtbare laadt.
  expect(verkeer.gevraagd).toEqual(['d1 klein']);
  await expect(page.getByRole('button', { name: /^Foto bij/ })).toHaveCount(1);

  await knop.click();
  const venster = page.getByRole('dialog', { name: 'Foto, Bus 26' });
  await expect(venster.getByRole('img')).toBeVisible();
  await axe(page, '[role="dialog"]');
  const passend = (await venster.getByRole('img').boundingBox())!.width;
  await venster.getByRole('button', { name: 'Vergroten' }).click();
  expect((await venster.getByRole('img').boundingBox())!.width).toBeGreaterThan(passend * 1.5);
  await axe(page, '[role="dialog"]');

  await venster.getByRole('button', { name: 'Foto verwijderen' }).click();
  const vraag = page.getByRole('dialog', { name: 'Foto verwijderen?' });
  await vraag.getByRole('button', { name: 'Annuleren' }).click();
  await expect(vraag).toHaveCount(0);
  expect(verkeer.gewist).toEqual([]);
  await venster.getByRole('button', { name: 'Foto verwijderen' }).click();
  await vraag.getByRole('button', { name: 'Verwijderen' }).click();
  await expect(page.getByText('De foto is verwijderd.')).toBeVisible();
  expect(verkeer.gewist).toEqual(['/api/defecten/d1/foto']);
  await expect(knop).toHaveCount(0);
  await expect(melding).toBeVisible();
  await kanScrollen(page);
  await historiekOpgeruimd(page);
});

test.describe('bekijken op de telefoon', () => {
  bekijkFlow('gele boek', 'li');

  test('het bestand is weg: dat staat er, en de melding blijft leesbaar', async ({ page }) => {
    await zetFotoServer(page, { user: TECHNIEKER, view: 'defecten', defecten: MET_FOTO, bestandWeg: true });
    await page.goto('/techniek/defecten');
    await page.getByRole('button', { name: 'Foto bij Bus 26 openen' }).click();
    const venster = page.getByRole('dialog', { name: 'Foto, Bus 26' });
    await expect(venster).toContainText('De foto kon niet laden');
    await expect(venster).toContainText('Bel doet het niet altijd');
    await page.goBack();
    await expect(venster).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Gele boek', level: 1 })).toBeVisible();
  });
});

test.describe('bekijken op de computer', () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });
  bekijkFlow('gele boek', 'tr');

  test('ook in de fiche van de bus, bij Open defecten', async ({ page }) => {
    const verkeer = await zetFotoServer(page, { user: ADMIN, view: 'voertuigen', defecten: MET_FOTO });
    await page.goto('/techniek/voertuigen');
    await page.locator('tr:visible').filter({ hasText: '613 026' }).getByRole('button').first().click();
    const fiche = page.getByRole('dialog').first();
    const knop = fiche.getByRole('button', { name: 'Foto bij Bus 26 openen' });
    await knop.scrollIntoViewIfNeeded();
    await expect(knop.locator('img')).toBeVisible();
    await knop.click();
    await page.getByRole('dialog', { name: 'Foto, Bus 26' }).getByRole('button', { name: 'Foto verwijderen' }).click();
    await page.getByRole('dialog', { name: 'Foto verwijderen?' }).getByRole('button', { name: 'Verwijderen' }).click();
    await expect(knop).toHaveCount(0);
    expect(verkeer.gewist).toEqual(['/api/defecten/d1/foto']);
    await expect(fiche).toContainText('Bel doet het niet altijd');
    await expect(page.getByRole('dialog')).toHaveCount(1);
  });
});
