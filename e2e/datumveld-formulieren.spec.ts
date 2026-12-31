import { test, expect, type Page } from '@playwright/test';
import { ADMIN, seed } from './helpers';
import { DIVERSIONS } from '../scripts/audit-fixtures.mjs';

/**
 * Datumtranche PR 2: het typbare datumveld in echte formulieren, desktop en
 * iPhone. Een ongeldige datum houdt de save tegen (geen stille oude waarde),
 * een geldige gaat als ISO naar de server, Enter dient in.
 */

const dag = (plus: number) => {
  const d = new Date();
  d.setDate(d.getDate() + plus);
  return d.toLocaleDateString('sv-SE');
};
const dmj = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

type Schrijf = { methode: string; pad: string; body: any };
async function metSchrijfacties(page: Page, extra: (p: string) => unknown = () => undefined) {
  const schrijf: Schrijf[] = [];
  await seed(page, {
    user: ADMIN,
    extra: (p, req) => {
      if (req.method() !== 'GET') {
        let body: any = null;
        try { body = JSON.parse(req.postData() ?? 'null'); } catch { body = null; }
        schrijf.push({ methode: req.method(), pad: p, body });
        return body ?? {};
      }
      return extra(p);
    },
  });
  return schrijf;
}

/** Omleidingen met een revisie, zoals GET /api/diversions ze levert (per-record-API eist `_rev`). */
const metRevisie = (p: string) => (p.endsWith('/api/diversions') ? DIVERSIONS.map((d) => ({ ...d, _rev: 'r1' })) : undefined);

/**
 * Opent het bewerkformulier van de eerste omleiding en geeft het einddatumveld.
 *
 * Op de telefoon is dat een zijpaneel, en dat neemt bij het openen de focus. Het
 * veld staat er dan al 5 tot 35 ms (gemeten), nog buiten beeld. Wat een proef er
 * op dat moment invult, verlaat het veld met de focus mee en maakt plaats voor de
 * oude datum. Een mens is nooit zo snel; de proef wacht dus op die focus.
 */
async function openOmleiding(page: Page, isMobile: boolean) {
  await page.goto(`/beheer/omleidingen/${DIVERSIONS[0].id}`);
  const eind = page.getByLabel('Einddatum', { exact: true });
  await expect(eind).toBeVisible();
  if (isMobile) await expect(page.getByRole('dialog', { name: 'Omleiding bewerken', exact: true })).toBeFocused();
  return eind;
}

test('omleiding: onbestaande einddatum houdt Opslaan tegen, een geldige gaat als ISO mee', async ({ page, isMobile }) => {
  const schrijf = await metSchrijfacties(page, metRevisie);
  const eind = await openOmleiding(page, isMobile);

  await eind.fill('31/02/2027');
  await page.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect(page.getByText('Die dag bestaat niet.')).toBeVisible();
  expect(schrijf.filter((s) => s.pad.includes('/api/diversions'))).toEqual([]);

  const nieuw = dag(40);
  await eind.fill(dmj(nieuw));
  await page.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect.poll(() => schrijf.filter((s) => s.pad.includes('/api/diversions')).length).toBe(1);
  const put = schrijf.find((s) => s.pad.includes('/api/diversions'))!;
  expect(put.methode).toBe('PUT');
  expect(put.body.endDate).toBe(nieuw);
});

test('omleiding: einddatum vóór de start = de bestaande regel, nu ook bij typen', async ({ page, isMobile }) => {
  const schrijf = await metSchrijfacties(page, metRevisie);
  const eind = await openOmleiding(page, isMobile);
  await eind.fill(dmj(dag(-30)));
  await eind.press('Enter');
  await expect(page.getByText(`Vroegst ${dmj(DIVERSIONS[0].startDate)}.`)).toBeVisible();
  expect(schrijf.filter((s) => s.pad.includes('/api/diversions'))).toEqual([]);
  // Enter met een geldige datum dient in.
  await eind.fill(dmj(dag(20)));
  await eind.press('Enter');
  await expect.poll(() => schrijf.filter((s) => s.pad.includes('/api/diversions')).length).toBe(1);
  expect(schrijf.find((s) => s.pad.includes('/api/diversions'))!.body.endDate).toBe(dag(20));
});

test('vervaldata: getypte datum bewaart als ISO, een onbestaande dag bewaart niets', async ({ page }) => {
  const schrijf = await metSchrijfacties(page, (p) => (p.endsWith('/api/user-expiries') ? [] : undefined));
  await page.goto('/beheer/vervaldata/42');
  const modal = page.getByRole('dialog');
  const code95 = modal.getByLabel(/Code 95 geldig tot/i);
  await expect(code95).toBeVisible();

  await code95.fill('29/02/2027');
  await modal.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect(modal.getByText('Die dag bestaat niet.')).toBeVisible();
  expect(schrijf.filter((s) => s.pad.endsWith('/api/user-expiries'))).toEqual([]);

  await code95.fill('29/02/2028');
  await modal.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect.poll(() => schrijf.filter((s) => s.pad.endsWith('/api/user-expiries')).length).toBe(1);
  expect(schrijf.find((s) => s.pad.endsWith('/api/user-expiries'))!.body).toMatchObject({ userId: '42', validUntil: '2028-02-29' });
});

/** Noteert elke CSS-animatie die start op een foutregel (role="alert"). Vóór de actie installeren. */
const zakLogboek = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { __zak: { naam: string; tekst: string }[] };
  w.__zak = [];
  document.addEventListener('animationstart', (e) => {
    const el = e.target as HTMLElement;
    if (el.getAttribute('role') === 'alert') w.__zak.push({ naam: e.animationName, tekst: el.textContent ?? '' });
  }, true);
});
const gezakt = (page: Page) => page.evaluate(() => (window as unknown as { __zak: { naam: string; tekst: string }[] }).__zak);

// Ronde 6, punt 5: een veldfout verschijnt niet meer in één beeld maar zakt in
// (`zak-in`), opnieuw bij een andere tekst; de rol alert blijft.
test('datumveld: de fout zakt in, en opnieuw bij een andere fouttekst', async ({ page, isMobile }) => {
  await metSchrijfacties(page, metRevisie);
  const eind = await openOmleiding(page, isMobile);
  await zakLogboek(page);

  await eind.fill('31/02/2027');
  await eind.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'Die dag bestaat niet.' })).toBeVisible();
  await expect.poll(() => gezakt(page)).toEqual([{ naam: 'vhb-zak-in', tekst: 'Die dag bestaat niet.' }]);

  const vroegst = `Vroegst ${dmj(DIVERSIONS[0].startDate)}.`;
  await eind.fill(dmj(dag(-30)));
  await eind.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: vroegst })).toBeVisible();
  await expect.poll(() => gezakt(page)).toEqual([
    { naam: 'vhb-zak-in', tekst: 'Die dag bestaat niet.' },
    { naam: 'vhb-zak-in', tekst: vroegst },
  ]);
});

test('veld en maandveld: de fout zakt in; met minder beweging staat ze er meteen', async ({ page }) => {
  await seed(page, { user: ADMIN });
  await page.goto('/beheer/designsysteem');
  const opslaan = page.getByRole('button', { name: 'Opslaan (of Enter)' });
  await expect(opslaan).toBeVisible({ timeout: 15_000 });
  // Alleen het demoformulier: elders op de pagina staan voorbeelden met een vaste fout.
  const formulier = page.locator('form').filter({ has: opslaan });
  const fouten = formulier.getByRole('alert');
  // Het label leest als "Naam*" (het sterretje is aria-hidden), dus niet exact.
  const naam = formulier.getByLabel('Naam');
  await expect(fouten).toHaveCount(0);
  await zakLogboek(page);

  // Field: leeg indienen geeft een fout bij Naam en E-mailadres. Formulier zet
  // daarna de focus op het eerste foute veld (Naam), in een setTimeout na het
  // indienen. Pas typen als die focus er is: komt ze midden in `fill`, dan
  // typt WebKit in Naam (CI 25-11: "13/2026" in Naam). Zo ook na de tweede klik.
  await opslaan.click();
  await expect(fouten).toHaveCount(2);
  await expect(naam).toBeFocused();
  await expect.poll(async () => (await gezakt(page)).map((r) => r.naam)).toEqual(['vhb-zak-in', 'vhb-zak-in']);

  // MaandInput: een onbestaande maand.
  const maand = formulier.locator('#ds-maand');
  await maand.fill('13/2026');
  await maand.press('Enter');
  await expect(fouten).toHaveCount(3);
  await expect.poll(async () => (await gezakt(page)).length).toBe(3);

  // Minder beweging: geen animatie, de eindstand is dezelfde. Eerst alles
  // weer geldig (een ongeldige maand houdt het indienen tegen), dan opnieuw.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await formulier.getByRole('button', { name: 'Leegmaken' }).click();
  await maand.fill('03/2026');
  await maand.blur();
  await expect(fouten).toHaveCount(0);
  await opslaan.click();
  await expect(fouten).toHaveCount(2);
  await expect(naam).toBeFocused();
  await maand.fill('13/2026');
  await maand.press('Enter');
  await expect(fouten).toHaveCount(3);
  const stijl = await fouten.evaluateAll((els) => els.map((el) => [getComputedStyle(el).animationName, getComputedStyle(el).opacity, getComputedStyle(el).transform]));
  expect(stijl).toEqual([['none', '1', 'none'], ['none', '1', 'none'], ['none', '1', 'none']]);
  expect((await gezakt(page)).length).toBe(3);
});

/**
 * Punt 150 (30-12): typen en daarna langs de kalenderknop of de kalender het
 * veld verlaten zonder te kiezen. Het veld toonde de nieuwe datum en het
 * verzoek droeg de oude. De telefoon is de iPhone van het project zelf; voor
 * de computer bestaat er geen WebKit-project, dus krijgt dat hier zijn maten.
 */
const VELD = 'Einddatum';
const kalenderKnop = (page: Page, naam = VELD) => page.getByRole('textbox', { name: naam, exact: true }).locator('xpath=following-sibling::button[1]');
/** De kalender staat er en heeft de focus: pas dan is de sluitweg die van een gebruiker. */
async function kalenderOpen(page: Page, iso: string) {
  await expect(page.locator(`[role="dialog"] [data-iso="${iso}"]`)).toBeFocused();
}

for (const maat of ['telefoon', 'computer'] as const) {
  test.describe(`getypt en niets gekozen, ${maat}`, () => {
    if (maat === 'computer') test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });
    test.beforeEach(({ browserName }, info) => {
      const pc = info.project.name.startsWith('Desktop');
      test.skip(maat === 'telefoon' ? pc : !pc && browserName === 'chromium', 'Deze maat draait in een ander project');
    });

    const nieuw = dag(40);
    async function typEinddatum(page: Page) {
      const schrijf = await metSchrijfacties(page, metRevisie);
      const eind = await openOmleiding(page, maat === 'telefoon');
      await eind.fill(dmj(nieuw));
      return { eind, schrijf: () => schrijf.filter((s) => s.pad.includes('/api/diversions')) };
    }
    const opslaan = (page: Page) => page.getByRole('button', { name: 'Opslaan', exact: true });
    async function bewaard(schrijf: () => Schrijf[]) {
      await expect.poll(() => schrijf().length).toBe(1);
      expect(schrijf()[0].methode).toBe('PUT');
      expect(schrijf()[0].body.endDate).toBe(nieuw);
    }

    for (const opent of ['de kalenderknop', 'pijl omlaag'] as const) {
      test(`${opent}, een klik ernaast, Opslaan: het verzoek draagt de getypte datum`, async ({ page }) => {
        const { eind, schrijf } = await typEinddatum(page);
        if (opent === 'pijl omlaag') await eind.press('ArrowDown');
        else await kalenderKnop(page).click();
        await kalenderOpen(page, nieuw);
        await page.mouse.click(4, 4);
        await expect(page.locator('[role="dialog"] [role="grid"]')).toHaveCount(0);
        // Al vóór Opslaan: het sluiten zelf bevestigt, niet pas de klik daarna.
        await expect(eind).toHaveAttribute('data-datum', nieuw);
        await opslaan(page).click();
        await bewaard(schrijf);
      });
    }

    test('de kalender staat nog open en meteen Opslaan: het verzoek draagt de getypte datum', async ({ page }) => {
      test.skip(maat === 'telefoon', 'Het blad ligt daar over het hele scherm: Opslaan is pas te raken als het dicht is');
      const { schrijf } = await typEinddatum(page);
      await opslaan(page).scrollIntoViewIfNeeded();
      await kalenderKnop(page).click();
      await kalenderOpen(page, nieuw);
      await opslaan(page).click();
      await bewaard(schrijf);
    });

    test('met Tab langs de kalenderknop, Opslaan: het verzoek draagt de getypte datum', async ({ page }) => {
      const { eind, schrijf } = await typEinddatum(page);
      await page.keyboard.press('Tab');
      // Safari slaat knoppen over bij Tab (tenzij je dat in macOS aanzet); de proef volgt de browser.
      if (await kalenderKnop(page).evaluate((el) => el === document.activeElement)) {
        await expect(eind).not.toHaveAttribute('data-datum', nieuw);
        await page.keyboard.press('Tab');
      }
      await expect(eind).toHaveAttribute('data-datum', nieuw);
      await opslaan(page).click();
      await bewaard(schrijf);
    });

    test('een halve datum: geen fout zolang de kalender openstaat, wel erna, en er vertrekt niets', async ({ page }) => {
      const { eind, schrijf } = await typEinddatum(page);
      const fout = page.getByRole('alert').filter({ hasText: 'Gebruik dd/mm/jjjj' });
      await eind.fill('23/0');
      await kalenderKnop(page).click();
      await kalenderOpen(page, DIVERSIONS[0].endDate!);
      await expect(fout).toHaveCount(0);
      await page.mouse.click(4, 4);
      await expect(fout).toBeVisible();
      await expect(page.locator('[role="dialog"] [role="grid"]')).toHaveCount(0);
      await opslaan(page).click();
      await expect(eind).toBeFocused();
      expect(schrijf()).toEqual([]);
    });

    test('dagnavigatie: typen en dan een andere dag kiezen laadt alleen de gekozen dag', async ({ page }) => {
      const gelezen: string[] = [];
      await seed(page, { user: ADMIN, extra: (p) => { const m = /\/api\/dagafsluiting\/(\d{4}-\d{2}-\d{2})$/.exec(p); if (m) gelezen.push(m[1]); return undefined; } });
      const [start, getypt] = [dag(-3), dag(-40)];
      const gekozen = `${getypt.slice(0, 8)}${getypt.endsWith('15') ? '16' : '15'}`;
      await page.goto(`/beheer/dagadministratie/${start}`);
      // De kalender heet ook "Dag", dus op rol.
      const veld = page.getByRole('textbox', { name: 'Dag', exact: true });
      await expect(veld).toHaveValue(dmj(start));
      await expect.poll(() => gelezen).toContain(start);
      await veld.fill(dmj(getypt));
      await kalenderKnop(page, 'Dag').click();
      await kalenderOpen(page, getypt);
      await page.locator(`[role="dialog"] [data-iso="${gekozen}"]`).click();
      await expect(veld).toHaveValue(dmj(gekozen));
      await expect(page).toHaveURL(new RegExp(`/${gekozen}$`));
      await expect.poll(() => gelezen).toContain(gekozen);
      expect(gelezen).not.toContain(getypt);
    });
  });
}
