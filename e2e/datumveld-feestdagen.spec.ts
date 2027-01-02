import { test, expect, type Locator, type Page } from '@playwright/test';
import { ADMIN, seed } from './helpers';

/**
 * Het venster *Feestdagen*, met een dag die ingetikt is zonder op Toevoegen te
 * drukken. Hier alleen wat een echte browser moet tonen: Enter in Datum
 * verstuurt het formulier, de fout staat met haar veld in beeld, en een trage
 * lezing zegt het zonder iets te verschuiven. Al de rest staat in
 * src/views/feestdagenVenster.test.tsx.
 */
type Dag = { id: string; datum: string; naam: string };

/** `lezing`: zolang wacht de server met het antwoord op de lezing van dit openen. */
async function open(page: Page, lezing?: Promise<void>) {
  await page.clock.setFixedTime(new Date('2027-01-11T08:00:00+01:00'));
  await seed(page, { user: ADMIN });
  let dagen: Dag[] = [{ id: 'a', datum: '2027-05-07', naam: 'Brugdag' }];
  let gelezen = 0;
  const bewaard: string[][] = [];
  await page.route((url) => url.pathname === '/api/verlof/feestdagen', async (route) => {
    if (route.request().method() === 'PUT') {
      dagen = (route.request().postDataJSON() as { extra: Dag[] }).extra;
      bewaard.push(dagen.map((d) => `${d.datum} ${d.naam}`));
    } else {
      gelezen += 1;
      // De eerste lezing is die van het begin van de sessie.
      if (gelezen > 1) await lezing;
    }
    await route.fulfill({ json: { extra: dagen } });
  });
  await page.goto('/verlof');
  await expect.poll(() => gelezen).toBe(1);
  await page.getByRole('button', { name: 'Meer acties', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Feestdagen' }).click();
  const venster = page.getByRole('dialog').filter({ hasText: 'Valt een feestdag in een verlofperiode' });
  return {
    venster, bewaard,
    datum: venster.getByLabel('Datum', { exact: true }),
    naam: venster.getByLabel('Naam', { exact: true }),
    toevoegen: venster.getByRole('button', { name: 'Toevoegen', exact: true }),
    opslaan: venster.getByRole('button', { name: 'Opslaan', exact: true }),
  };
}

/** Staat in beeld en er ligt niets over: wat je in het midden aanraakt, is dit element. */
const inBeeld = (wat: string, doel: Locator) => expect.poll(() => doel.evaluate((el) => {
  const r = el.getBoundingClientRect();
  return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
}), `${wat} staat in beeld`).toBe(true);

test('Feestdagen, een ingetikte dag en Enter in Datum: ze is bewaard, ook zonder Toevoegen', async ({ page }) => {
  const { venster, bewaard, datum, naam } = await open(page);
  await naam.fill('Brugdag in november');
  await datum.fill('12/11/2027');
  await datum.press('Enter');
  await expect(venster).toHaveCount(0);
  expect(bewaard).toEqual([['2027-05-07 Brugdag', '2027-11-12 Brugdag in november']]);
});

test('Feestdagen, een ingetikte dag die niet mag: Opslaan bewaart niets en brengt het veld met zijn uitleg in beeld', async ({ page }) => {
  const { venster, bewaard, datum, naam, opslaan } = await open(page);
  await naam.fill('Nog een brugdag');
  await datum.fill('07/05/2027');
  await opslaan.click();
  await expect(datum).toBeFocused();
  await inBeeld('de datum', datum);
  await inBeeld('de uitleg onder de datum', venster.getByText('Die dag staat al in de lijst.'));
  expect(bewaard).toHaveLength(0);

  await datum.fill('12/11/2027');
  await opslaan.click();
  await expect(venster).toHaveCount(0);
  expect(bewaard).toEqual([['2027-05-07 Brugdag', '2027-11-12 Nog een brugdag']]);
});

test('Feestdagen, een trage lezing: na een seconde staat er "Laden…", en er verschuift niets als de dagen er zijn', async ({ page }) => {
  let los = () => {};
  const { venster, toevoegen, opslaan } = await open(page, new Promise((klaar) => { los = klaar; }));
  const laden = venster.getByText('Laden…', { exact: true });
  const plaats = () => toevoegen.evaluate((el: HTMLElement) => el.offsetTop);
  expect(await laden.evaluate((el) => el.getAnimations()[0]?.effect?.getTiming().delay), 'een gewone lezing is klaar voor de tekst verschijnt').toBe(1000);
  await expect.poll(() => laden.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
  await expect(opslaan).toBeDisabled();
  const tijdens = await plaats();

  los();
  await expect(opslaan).toBeEnabled();
  await expect(laden).toHaveCount(0);
  expect(await plaats()).toBe(tijdens);
});
