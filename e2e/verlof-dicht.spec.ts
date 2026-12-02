import { test, expect, type Page, type Request } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ADMIN, AXE_TAGS, AXE_TIJDELIJK_UIT, CHAUFFEUR, seed, wachtOpAnimaties, type Extra, type Fixture } from './helpers';
import { TECHNIEKER } from '../scripts/audit-fixtures.mjs';
import { logIn, zonderSessie } from './deeplinkHulp';

/**
 * Verlof dicht voor chauffeurs en techniekers (02-12, vraag Jarno): zolang
 * de beheerder nog aan het verlof werkt, zien zij op het scherm Verlof alleen
 * een melding en vertrekt er niets naar de bezetting, de limieten of de
 * aanvraagroute. Planner en admin houden het gewone scherm; de admin zet het
 * om met een knop die eerst een bevestiging vraagt.
 *
 * De stand komt met het profiel mee (`verlofDicht` op /api/me) en wordt bij
 * elk bezoek stil nagevraagd (GET /api/verlof/toegang).
 */

const MELDING = 'Verlof aanvragen via het portaal is tijdelijk niet beschikbaar';
const UITLEG = 'Vraag je verlof voorlopig aan op papier.';
const PLANNER: Fixture = { id: '7', name: 'Test Planning', role: 'planner', employeeId: 'VHB-000007', email: 'planning@vhb.be', isActive: true };

/** Het profiel zoals de server het geeft zolang het dicht staat. */
const dicht = (user: Fixture): Fixture => ({ ...user, verlofDicht: true });

/** De server: de stand van nu, en een PUT die ze omzet. */
function toegang(begin: boolean) {
  const staat = { dicht: begin, puts: [] as unknown[] };
  const extra: Extra = (p: string, r: Request) => {
    if (!p.endsWith('/api/verlof/toegang')) return undefined;
    if (r.method() === 'PUT') {
      const body = JSON.parse(r.postData() ?? '{}') as { dicht?: boolean };
      staat.puts.push(body);
      staat.dicht = body.dicht === true;
    }
    return { dicht: staat.dicht };
  };
  return { staat, extra };
}

/** Elk /api-verzoek dat de pagina doet, als "METHODE pad". */
function volgVerzoeken(page: Page) {
  const verzoeken: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.pathname.startsWith('/api/')) verzoeken.push(`${r.method()} ${url.pathname}`);
  });
  return verzoeken;
}

const kop = (page: Page) => page.getByRole('heading', { level: 1, name: 'Verlof' });
const strook = (page: Page) => page.locator('[data-verlof-toegang]');

test.describe('verlof dicht: chauffeur en technieker', () => {
  for (const [naam, user] of [['chauffeur', CHAUFFEUR], ['technieker', TECHNIEKER]] as const) {
    test(`${naam}: het scherm Verlof toont alleen de melding en vraagt niets van het verlof op`, async ({ page }) => {
      const { extra } = toegang(true);
      const verzoeken = volgVerzoeken(page);
      await seed(page, { user: dicht(user), extra });
      await page.goto('/verlof');

      await expect(kop(page)).toBeVisible();
      await expect(page.getByText(MELDING)).toBeVisible();
      await expect(page.getByText(UITLEG)).toBeVisible();
      // Niets van het echte scherm: geen aanvraagknop, geen kalender, geen saldo.
      await expect(page.getByRole('button', { name: /Verlof aanvragen/ })).toHaveCount(0);
      await expect(page.getByText('Mijn openstaande aanvragen')).toHaveCount(0);
      await expect(strook(page)).toHaveCount(0);

      // De stille navraag is vertrokken; de bezetting en de limieten nooit.
      await expect.poll(() => verzoeken.filter((v) => v === 'GET /api/verlof/toegang').length).toBeGreaterThan(0);
      await wachtOpAnimaties(page);
      expect(verzoeken.filter((v) => /\/api\/leave\/bezetting|\/api\/verlof\/limieten/.test(v))).toEqual([]);
      expect(verzoeken.filter((v) => v === 'POST /api/leave')).toEqual([]);

      const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).disableRules(AXE_TIJDELIJK_UIT).analyze();
      expect(axe.violations.map((v) => v.id)).toEqual([]);
    });
  }

  test('een link naar een aanvraag landt op dezelfde melding, niet op "niet beschikbaar"', async ({ page }) => {
    const { extra } = toegang(true);
    await seed(page, { user: dicht(CHAUFFEUR), extra });
    await page.goto('/verlof/l2');
    await expect(kop(page)).toBeVisible();
    await expect(page.getByText(MELDING)).toBeVisible();
    await expect(page.getByText('Deze verlofaanvraag is niet beschikbaar')).toHaveCount(0);
  });

  test('het dashboard blijft zoals het is: de kaart Verlofsaldo staat er en leidt naar de melding (keuze Jarno)', async ({ page }) => {
    const { extra } = toegang(true);
    await seed(page, { user: dicht(CHAUFFEUR), view: 'dashboard', extra });
    await page.goto('/');
    const kaart = page.getByRole('button', { name: /^Verlofsaldo/ });
    await expect(kaart).toBeVisible({ timeout: 15_000 });
    // De fixture heeft één beslissing die de chauffeur nog niet zag: op
    // desktop staat ze als cijfer bij Verlof in de zijbalk.
    const desktop = (page.viewportSize()?.width ?? 0) >= 1024;
    const badge = page.getByRole('button', { name: 'Verlof 1', exact: true });
    if (desktop) await expect(badge).toBeVisible();

    await kaart.click();
    await expect(kop(page)).toBeVisible();
    await expect(page.getByText(MELDING)).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // Het dichte scherm wist dat cijfer: anders bleef het staan tot het
    // verlof weer opengaat.
    if (desktop) await expect(badge).toHaveCount(0);
  });

  test('na aanmelden via het inlogformulier staat de melding er meteen, zonder de stille navraag', async ({ page }) => {
    // Tegenlezing 02-12: na het formulier is het antwoord van de sessiestart
    // het profiel in de app, niet /api/me. De navraag krijgt hier nooit
    // antwoord: alleen het profiel kan de melding tonen.
    const verzoeken = volgVerzoeken(page);
    await zonderSessie(page, dicht(CHAUFFEUR));
    await page.route('**/api/verlof/toegang', (route) => route.abort());
    await page.goto('/verlof');
    await logIn(page);

    await expect(kop(page)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(MELDING)).toBeVisible();
    await expect(page.getByRole('button', { name: /Verlof aanvragen/ })).toHaveCount(0);
    await wachtOpAnimaties(page);
    expect(verzoeken.filter((v) => /\/api\/leave\/bezetting|\/api\/verlof\/limieten/.test(v))).toEqual([]);
  });

  test('een profiel van vóór het dichtzetten: de navraag bij het openen sluit het scherm alsnog', async ({ page }) => {
    // De app stond al open toen de beheerder dichtzette: het profiel zegt nog open.
    const { extra } = toegang(true);
    await seed(page, { user: CHAUFFEUR, extra });
    await page.goto('/verlof');
    await expect(page.getByText(MELDING)).toBeVisible();
    await expect(page.getByRole('button', { name: /Verlof aanvragen/ })).toHaveCount(0);
  });

  test('weer opengezet terwijl het profiel nog dicht zegt: het gewone scherm komt terug', async ({ page }) => {
    const { extra } = toegang(false);
    await seed(page, { user: dicht(CHAUFFEUR), extra });
    await page.goto('/verlof');
    await expect(page.getByRole('button', { name: /Verlof aanvragen/ })).toBeVisible();
    await expect(page.getByText(MELDING)).toHaveCount(0);
  });

  test('open (zonder instelling) verandert er niets voor de chauffeur', async ({ page }) => {
    // De fixtures kennen de route niet en antwoorden met een lege lijst, zoals
    // elke omgeving waar de beheerder nooit iets dichtzette.
    await seed(page, { user: CHAUFFEUR });
    await page.goto('/verlof');
    await expect(page.getByRole('button', { name: /Verlof aanvragen/ })).toBeVisible();
    await expect(page.getByText(MELDING)).toHaveCount(0);
    await expect(strook(page)).toHaveCount(0);
  });
});

test.describe('verlof dicht: planner en admin', () => {
  test('de planner houdt het scherm en leest erboven dat het dicht staat, zonder knop', async ({ page }) => {
    const { extra } = toegang(true);
    await seed(page, { user: dicht(PLANNER), extra });
    await page.goto('/verlof');
    await expect(kop(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Verlof registreren' })).toBeVisible();
    await expect(strook(page)).toHaveAttribute('data-verlof-toegang', 'dicht');
    await expect(strook(page)).toContainText('Verlof staat dicht voor chauffeurs en techniekers');
    await expect(strook(page).getByRole('button')).toHaveCount(0);
    await expect(page.getByText(MELDING)).toHaveCount(0);
  });

  test('open: de planner ziet geen strook', async ({ page }) => {
    const { extra } = toegang(false);
    const verzoeken = volgVerzoeken(page);
    await seed(page, { user: PLANNER, extra });
    await page.goto('/verlof');
    await expect(page.getByRole('button', { name: 'Verlof registreren' })).toBeVisible();
    // Pas oordelen nadat de stille navraag geantwoord heeft.
    await expect.poll(() => verzoeken.filter((v) => v === 'GET /api/verlof/toegang').length).toBeGreaterThan(0);
    await wachtOpAnimaties(page);
    await expect(strook(page)).toHaveCount(0);
  });

  test('open: de admin ziet één regel met Dichtzetten boven de kop', async ({ page }) => {
    const { extra } = toegang(false);
    await seed(page, { user: ADMIN, extra });
    await page.goto('/verlof');
    await expect(kop(page)).toBeVisible();
    await expect(strook(page)).toHaveAttribute('data-verlof-toegang', 'open');
    const knop = strook(page).getByRole('button', { name: 'Dichtzetten' });
    await expect(knop).toBeVisible();
    // Boven de kop, binnen de breedte van het scherm.
    const [s, k] = await Promise.all([strook(page).boundingBox(), kop(page).boundingBox()]);
    expect(s!.y + s!.height).toBeLessThanOrEqual(k!.y);
    const breedte = page.viewportSize()!.width;
    expect(s!.x).toBeGreaterThanOrEqual(0);
    expect(s!.x + s!.width).toBeLessThanOrEqual(breedte);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  test('de admin zet dicht: eerst een bevestiging, dan bewaart de server en wisselt de strook', async ({ page }) => {
    const { staat, extra } = toegang(false);
    await seed(page, { user: ADMIN, extra });
    await page.goto('/verlof');
    await strook(page).getByRole('button', { name: 'Dichtzetten' }).click();

    const venster = page.getByRole('dialog');
    await expect(venster).toContainText('Verlof dichtzetten voor chauffeurs en techniekers?');
    expect(staat.puts).toEqual([]);

    // Annuleren verandert niets.
    await venster.getByRole('button', { name: 'Annuleren' }).click();
    await expect(venster).toHaveCount(0);
    expect(staat.puts).toEqual([]);
    await expect(strook(page)).toHaveAttribute('data-verlof-toegang', 'open');

    await strook(page).getByRole('button', { name: 'Dichtzetten' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Dichtzetten' }).click();
    await expect(strook(page)).toHaveAttribute('data-verlof-toegang', 'dicht');
    expect(staat.puts).toEqual([{ dicht: true }]);
    await expect(page.getByText('Verlof staat dicht voor chauffeurs en techniekers.', { exact: true })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // Het verlofscherm zelf staat er nog.
    await expect(page.getByRole('button', { name: 'Verlof registreren' })).toBeVisible();

    const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).disableRules(AXE_TIJDELIJK_UIT).include('[data-verlof-toegang]').analyze();
    expect(axe.violations.map((v) => v.id)).toEqual([]);
  });

  test('de admin zet weer open langs dezelfde bevestiging', async ({ page }) => {
    const { staat, extra } = toegang(true);
    await seed(page, { user: dicht(ADMIN), extra });
    await page.goto('/verlof');
    await expect(strook(page)).toHaveAttribute('data-verlof-toegang', 'dicht');
    await strook(page).getByRole('button', { name: 'Openzetten' }).click();
    await expect(page.getByRole('dialog')).toContainText('Verlof openzetten voor chauffeurs en techniekers?');
    await page.getByRole('dialog').getByRole('button', { name: 'Openzetten' }).click();
    await expect(strook(page)).toHaveAttribute('data-verlof-toegang', 'open');
    expect(staat.puts).toEqual([{ dicht: false }]);
    await expect(page.getByText('Verlof staat weer open voor chauffeurs en techniekers.', { exact: true })).toBeVisible();
  });
});
