import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '@playwright/test';
import { AXE_TAGS, historiekOpgeruimd, kanScrollen, wachtOpAnimaties } from './helpers';
import { kiesFoto, maakJpg, meld, openMelden, vul, zetFotoServer } from './defectFotoHulp';

/**
 * De foto bij een melding bleef hangen zonder bereik, en intussen heeft de
 * garage de melding behandeld. Opnieuw sturen helpt dan niet meer: er blijft één
 * knop over. Welke antwoorden van de server zo eindigen en welke niet, staat in
 * src/components/DefectMeldenFotoGeweigerd.test.tsx.
 */
const REDEN = 'Deze melding is al behandeld, de foto wijzigen kan niet meer.';

const flow = (thema: 'light' | 'dark') => test(`na een weigering blijft alleen Sluiten over (${thema})`, async ({ page }) => {
  const verkeer = await zetFotoServer(page, { thema });
  let pogingen = 0;
  // Na zetFotoServer: de laatste route wint.
  await page.route(/\/api\/defecten\/[^/]+\/foto/, (route) => (++pogingen === 1
    ? route.abort('internetdisconnected')
    : route.fulfill({ status: 409, json: { error: REDEN, currentStatus: 'uitgevoerd' } })));
  await page.goto('/mijn-dag');
  const venster = await openMelden(page);
  await vul(page);
  await kiesFoto(page, await maakJpg(page, 800, 600));
  await meld(page);
  const opnieuw = venster.getByRole('button', { name: 'Opnieuw sturen' });
  await opnieuw.click();

  await expect(venster.getByText(REDEN)).toBeVisible();
  await expect(venster.getByText('Je melding is binnen')).toBeVisible();
  await expect(opnieuw).toHaveCount(0);
  // Niet het kruisje in de kop, maar de knop onder de tekst.
  const sluiten = venster.getByRole('button', { name: 'Sluiten', exact: true }).last();
  await expect(sluiten).toHaveText('Sluiten');
  await expect(sluiten).toBeFocused();
  await wachtOpAnimaties(page);
  const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).include('[role="dialog"]').analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`)).toEqual([]);

  await sluiten.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect([verkeer.meldingen.length, pogingen]).toEqual([1, 2]);
  await kanScrollen(page);
  await historiekOpgeruimd(page);
});

test.describe('op de telefoon', () => {
  flow('light');
  flow('dark');
});

test.describe('op de computer', () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });
  flow('light');
});
