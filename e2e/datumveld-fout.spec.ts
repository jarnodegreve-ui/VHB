import { test, expect, type Locator, type Page } from '@playwright/test';
import { ADMIN, seed, uitgeklapt } from './helpers';

/**
 * Een onbestaande getypte datum in *Instellen* bij Openstaande diensten houdt
 * Opslaan tegen. Hier alleen wat een echte browser moet tonen: de sectie is
 * intussen dichtgeklapt, neemt dan geen focus aan (`inert`), en de knop staat
 * bovenaan, ver boven de rij. Al de rest staat in src/views/fouteDatum.test.tsx.
 */

const RIJEN = Array.from({ length: 20 }, (_, i) => {
  const dag = `2027-03-${String(i + 1).padStart(2, '0')}`;
  return { from: dag, to: dag, dayType: 'vakantie' };
});
const CONFIG = {
  services: ['9101', '9102'],
  dayTypes: [{ name: 'schooldag', services: ['9101'] }, { name: 'vakantie', services: ['9102'] }],
  weekdays: ['', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', ''],
  weekdayPeriods: [{ vanaf: '2027-01-04', weekdays: ['', 'vakantie', 'vakantie', 'vakantie', 'vakantie', 'vakantie', ''] }],
  overrides: RIJEN,
};
type Opslag = Pick<typeof CONFIG, 'overrides' | 'weekdayPeriods'>;

async function open(page: Page) {
  await page.clock.setFixedTime(new Date('2027-01-11T08:00:00+01:00'));
  await seed(page, { user: ADMIN, extra: (p) => (p.endsWith('/api/coverage-expectation-check') ? { afwijkingen: [] } : undefined) });
  const opgeslagen: Opslag[] = [];
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route((url) => url.pathname.endsWith('/api/coverage-expectations'), (route) => {
    if (route.request().method() !== 'PUT') return route.fulfill(json(CONFIG));
    opgeslagen.push(route.request().postDataJSON() as Opslag);
    return route.fulfill(json({ success: true }));
  });
  await page.route((url) => url.pathname.endsWith('/api/coverage-gaps'), (route) => route.fulfill(json({ from: '2027-01-01', to: '2027-01-31', days: [], planningTot: '2027-02-14' })));
  await page.goto('/openstaande-diensten/2027-01');
  await page.getByRole('button', { name: 'Instellen', exact: true }).click();
  return opgeslagen;
}

/** Staat in beeld en er ligt niets over: wat je in het midden aanraakt, is dit element. */
const inBeeld = (wat: string, doel: Locator) => expect.poll(() => doel.evaluate((el) => {
  const r = el.getBoundingClientRect();
  return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
}), `${wat} staat in beeld`).toBe(true);

for (const [sectie, naam, goed, bewaard] of [
  ['Uitzonderingen', 'Tot en met', '21/03/2027', (o: Opslag) => o.overrides.at(-1)?.to === '2027-03-21'],
  ['Standaard per weekdag', 'Ingangsdatum van deze weekdag-toewijzing', '12/04/2027', (o: Opslag) => o.weekdayPeriods[0].vanaf === '2027-04-12'],
] as const) {
  test(`Instellen, ${sectie} dicht met een foute datum erin: Opslaan bewaart niets, klapt open en zet de focus op dat veld`, async ({ page }) => {
    const opgeslagen = await open(page);
    const kop = page.getByRole('button', { name: new RegExp(`^${sectie}`) });
    await kop.click();
    const veld = page.getByLabel(naam, { exact: true }).last();
    await uitgeklapt(veld);
    await veld.fill('30/02/2027');
    await kop.click();
    await expect(kop).toHaveAttribute('aria-expanded', 'false');

    const opslaan = page.getByRole('button', { name: 'Opslaan', exact: true });
    await opslaan.click();
    await expect(kop).toHaveAttribute('aria-expanded', 'true');
    await expect(veld).toBeFocused();
    await uitgeklapt(veld);
    await inBeeld('het veld met de foute datum', veld);
    await inBeeld('de uitleg onder dat veld', page.getByText('Die dag bestaat niet.'));
    expect(opgeslagen).toHaveLength(0);

    await veld.fill(goed);
    await opslaan.click();
    await expect.poll(() => opgeslagen.length).toBe(1);
    expect(bewaard(opgeslagen[0])).toBe(true);
  });
}

test('Instellen, de sectie open en de foute datum onderaan het scherm: Opslaan bewaart niets en brengt het veld met zijn uitleg in beeld', async ({ page }) => {
  const opgeslagen = await open(page);
  await page.getByRole('button', { name: /^Uitzonderingen/ }).click();
  const veld = page.getByLabel('Tot en met', { exact: true }).nth(9);
  const opslaan = page.getByRole('button', { name: 'Opslaan', exact: true });
  await uitgeklapt(veld);
  await veld.fill('30/02/2027');
  // Rechtstreeks van het veld naar de knop, zoals iemand dat doet.
  await opslaan.click();
  await expect(veld).toBeFocused();

  // Het veld net binnen de onderrand: voor de browser staat het dan al in beeld,
  // maar de uitleg eronder niet, en op de telefoon ligt de onderbalk eroverheen.
  await veld.evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await opslaan.evaluate((el: HTMLButtonElement) => el.click());
  await expect(veld).toBeFocused();
  await inBeeld('het veld met de foute datum', veld);
  await inBeeld('de uitleg onder dat veld', page.getByText('Die dag bestaat niet.'));
  expect(opgeslagen).toHaveLength(0);
});

test('Instellen, een periode naar later die met Van begint: één keer Opslaan volstaat', async ({ page }) => {
  const opgeslagen = await open(page);
  await page.getByRole('button', { name: /^Uitzonderingen/ }).click();
  const van = page.getByLabel('Van', { exact: true }).last();
  const tot = page.getByLabel('Tot en met', { exact: true }).last();
  await uitgeklapt(tot);
  await van.fill('15/04/2027');
  await tot.click();
  await expect(page.getByText('Uiterlijk 20/03/2027.')).toBeVisible();
  await tot.fill('19/04/2027');
  // Rechtstreeks van het veld naar de knop: de eerste klik bewaart al.
  await page.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect.poll(() => opgeslagen.length).toBe(1);
  expect(opgeslagen[0].overrides.at(-1)).toMatchObject({ from: '2027-04-15', to: '2027-04-19' });
});
