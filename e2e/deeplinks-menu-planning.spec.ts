import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN, AXE_TAGS, gaIntern, seed, wachtOpAnimaties } from './helpers';

/**
 * Menu van Planning (30-12, keuze Jarno): vier schermen staan niet meer in het
 * menu en openen met een knop. Planningsoverzicht, Planningscodes en
 * Dagtypekalender vanaf Beheer planning, Dienstopbouw vanaf Dienstoverzicht.
 * De proef gaat de hele weg langs de echte app: knop, scherm, adres, wat er in
 * het menu oplicht, en terug.
 */
const PLANNER = { ...ADMIN, id: '88', name: 'Test Planner', role: 'planner', employeeId: 'VHB-000088', email: 'planner@voorbeeld.test' };
const ROLLEN = [{ rol: 'planner', user: PLANNER }, { rol: 'admin', user: ADMIN }];
const PLANNING = { naam: 'Beheer planning', pad: '/beheer/planning' };
const DIENSTEN = { naam: 'Dienstoverzicht', pad: '/beheer/dienstoverzicht' };
const SCHERMEN = [
  { naam: 'Planningsoverzicht', pad: '/beheer/planningsoverzicht', ouder: PLANNING, knop: 'Planningsoverzicht openen' },
  { naam: 'Planningscodes', pad: '/beheer/planningscodes', ouder: PLANNING, knop: 'Planningscodes openen' },
  { naam: 'Dagtypekalender', pad: '/beheer/dagtypekalender', ouder: PLANNING, knop: 'Dagtypekalender openen' },
  { naam: 'Dienstopbouw', pad: '/beheer/dienstopbouw', ouder: DIENSTEN, knop: 'Dienstopbouw' },
];

const kop = (page: Page, naam: string) => page.getByRole('heading', { level: 1, name: naam, exact: true });
const pad = (page: Page) => new URL(page.url()).pathname;
const zijbalk = (page: Page) => page.locator('aside[aria-label="Zijbalk"]');
const inhoud = (page: Page) => page.locator('#hoofdinhoud');
/** Wat er in het menu oplicht, met zijn soort: 'page' is het open scherm, 'true' het scherm erboven. */
const opgelicht = (page: Page) => zijbalk(page).locator('[aria-current]').evaluateAll((een) => een.map((e) => `${e.textContent}: ${e.getAttribute('aria-current')}`));

for (const { rol, user } of ROLLEN) {
  for (const { naam, pad: adres, ouder, knop } of SCHERMEN) {
    test(`${rol}: ${ouder.naam} → ${naam} en terug`, async ({ page }) => {
      await seed(page, { user });
      await page.goto(ouder.pad);
      await expect(kop(page, ouder.naam)).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => opgelicht(page)).toEqual([`${ouder.naam}: page`]);
      await expect(zijbalk(page).getByRole('button', { name: naam, includeHidden: true })).toHaveCount(0);

      await inhoud(page).getByRole('button', { name: knop, exact: true }).click();
      await expect(kop(page, naam)).toBeVisible({ timeout: 15_000 });
      expect(pad(page)).toBe(adres);
      await expect.poll(() => opgelicht(page)).toEqual([`${ouder.naam}: true`]);

      // Het adres zelf blijft werken, met dezelfde regel opgelicht.
      await page.reload();
      await expect(kop(page, naam)).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => opgelicht(page)).toEqual([`${ouder.naam}: true`]);

      await page.goBack();
      await expect(kop(page, ouder.naam)).toBeVisible({ timeout: 15_000 });
      expect(pad(page)).toBe(ouder.pad);
      await expect.poll(() => opgelicht(page)).toEqual([`${ouder.naam}: page`]);
    });
  }
}

test('een dichtgeklapte groep Beheer gaat open voor een scherm eronder, en de opgelichte regel brengt je naar het ouderscherm', async ({ page, isMobile }) => {
  await page.addInitScript(() => localStorage.setItem('vhb-nav-Beheer', '0'));
  await seed(page, { user: ADMIN });
  await page.goto('/updates');
  await expect(kop(page, 'Updates')).toBeVisible({ timeout: 15_000 });
  const groep = zijbalk(page).locator('button[aria-expanded]').filter({ hasText: /^Beheer/ });
  await expect(groep).toHaveAttribute('aria-expanded', 'false');

  await gaIntern(page, '/beheer/planningscodes');
  await expect(kop(page, 'Planningscodes')).toBeVisible({ timeout: 15_000 });
  await expect(groep).toHaveAttribute('aria-expanded', 'true');
  // Op de telefoon staat hetzelfde menu achter Meer.
  if (isMobile) await page.getByRole('navigation', { name: 'Hoofdnavigatie' }).getByRole('button', { name: 'Meer', exact: true }).click();
  const regel = zijbalk(page).getByRole('button', { name: 'Beheer planning', exact: true });
  await expect(regel).toHaveAttribute('aria-current', 'true');
  await regel.click();
  await expect(kop(page, 'Beheer planning')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => opgelicht(page)).toEqual(['Beheer planning: page']);
});

/**
 * Knoppen die buiten het beeld vallen of over elkaar liggen, en wat er breder is
 * dan zijn vak. Op 200 procent telt de hele pagina niet mee: daar schuiven deze
 * twee schermen al door de bovenbalk en andere kaarten.
 */
const meet = (page: Page, namen: string[], heel: boolean) => page.evaluate(({ namen, heel }) => {
  const hoofd = document.querySelector('#hoofdinhoud')!;
  const vakken = namen.map((naam) => {
    const knop = [...hoofd.querySelectorAll('button')].find((k) => (k.getAttribute('aria-label') ?? k.textContent) === naam);
    return { naam, knop, r: knop?.getBoundingClientRect() };
  });
  const breed = document.documentElement.clientWidth;
  return {
    weg: vakken.filter(({ r }) => !r || r.width === 0).map((v) => v.naam),
    buiten: vakken.filter(({ r }) => r && (r.left < 0 || r.right > breed + 0.5)).map((v) => v.naam),
    overElkaar: vakken.flatMap((a, i) => vakken.slice(i + 1).filter((b) => a.r && b.r
      && a.r.left < b.r.right - 0.5 && b.r.left < a.r.right - 0.5 && a.r.top < b.r.bottom - 0.5 && b.r.top < a.r.bottom - 0.5).map((b) => `${a.naam} / ${b.naam}`)),
    teBreed: [
      ...vakken.filter(({ knop }) => { const vak = knop?.closest('.surface-card') ?? knop?.parentElement; return !!vak && vak.scrollWidth > vak.clientWidth + 1; }).map((v) => `het vak van ${v.naam}`),
      ...(heel && [document.documentElement, document.querySelector('[data-scroll-root]')!].some((e) => e.scrollWidth > e.clientWidth + 1) ? ['de pagina'] : []),
    ],
  };
}, { namen, heel });
const HEEL = { weg: [], buiten: [], overElkaar: [], teBreed: [] };
const PLEKKEN = [
  { ...PLANNING, knoppen: SCHERMEN.filter((s) => s.ouder === PLANNING).map((s) => s.knop) },
  { ...DIENSTEN, knoppen: ['Meer acties', 'Dienstopbouw', 'Nieuwe dienst'] },
];

for (const breedte of [360, 390, 1024, 1440]) {
  test.describe(`op ${breedte} px`, () => {
    test.use({ viewport: { width: breedte, height: 800 } });
    for (const { naam, pad: adres, knoppen } of PLEKKEN) {
      test(`${naam}: de knoppen blijven in beeld, ook met de tekst op 200 procent`, async ({ page }) => {
        await seed(page, { user: ADMIN });
        await page.goto(adres);
        await expect(kop(page, naam)).toBeVisible({ timeout: 15_000 });
        await expect(inhoud(page).getByRole('button', { name: knoppen.at(-1)!, exact: true })).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await expect.poll(() => meet(page, knoppen, true)).toEqual(HEEL);
        await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
        await expect.poll(() => meet(page, knoppen, false)).toEqual(HEEL);
      });
    }
  });
}

for (const thema of ['light', 'dark'] as const) {
  for (const { naam, pad: adres, knoppen } of PLEKKEN) {
    test(`${naam} (${thema}): toegankelijk volgens axe`, async ({ page }) => {
      await seed(page, { user: ADMIN, thema });
      await page.goto(adres);
      await expect(inhoud(page).getByRole('button', { name: knoppen.at(-1)!, exact: true })).toBeVisible({ timeout: 15_000 });
      await wachtOpAnimaties(page);
      const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    });
  }
}

test.describe('een eigen onderbalk met een van de vier', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  const tabs = (page: Page) => page.getByRole('navigation', { name: 'Hoofdnavigatie' }).getByRole('button').evaluateAll((knoppen) => knoppen.map((k) => k.getAttribute('aria-label')));
  for (const { wat, onderbalk, verwacht } of [
    { wat: 'naast andere schermen: die plek valt weg, de rest blijft staan', onderbalk: ['bezetting', 'planning-codes', 'dienstopbouw', 'verlof'], verwacht: ['Dashboard', 'Maandplan', 'Verlof', 'Meer'] },
    { wat: 'alle vier: de standaardbalk', onderbalk: ['planning-matrix', 'planning-codes', 'dagtypekalender', 'dienstopbouw'], verwacht: ['Dashboard', 'Live', 'Verlof', 'Dienstruil', 'Vervaldata', 'Meer'] },
  ]) {
    test(wat, async ({ page }) => {
      await seed(page, { user: { ...ADMIN, dashboardVoorkeuren: { verborgen: [], volgorde: [], onderbalk } } });
      await page.goto('/updates');
      await expect(kop(page, 'Updates')).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => tabs(page)).toEqual(verwacht);
    });
  }
});
