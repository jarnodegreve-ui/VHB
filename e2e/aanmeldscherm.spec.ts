import { test, expect, type Page, type Route } from '@playwright/test';
import { apiFixtures, CHAUFFEUR, SESSION_KEY, dayOffset, sessieInitScript } from '../scripts/audit-fixtures.mjs';
import { logIn, zonderSessie } from './deeplinkHulp';
import { seed } from './helpers';

/**
 * Het aanmeldscherm is een eigen bestand (src/app/AanmeldScherm.tsx,
 * 31-12-2026). Het moet er altijd kunnen komen: vlot, op een oud tabblad na
 * een uitrol, zonder bereik en na een herstellink. Zonder service worker (die
 * is hier geblokkeerd); de precache staat in e2e/pwa.spec.ts.
 */
const STUK = '**/assets/LoginView-*.js';
const loginKnop = (page: Page) => page.getByRole('button', { name: 'Inloggen' });
const foutTitel = (page: Page) => page.getByRole('heading', { name: 'Het aanmeldscherm kon niet laden' });
const opnieuw = (page: Page) => page.getByRole('button', { name: 'Opnieuw proberen' });
const HERSTELLINK = '/#access_token=e2e&refresh_token=e2e&expires_in=3600&token_type=bearer&type=recovery';

/** Hoe vaak het document geladen is. */
const telLaden = (page: Page) => {
  const teller = { geladen: 0 };
  page.on('load', () => { teller.geladen += 1; });
  return teller;
};
/** Zo antwoordt Vercel op een bestand dat na een uitrol weg is: 200 met de pagina zelf. */
const nietMeer = (route: Route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>VHB Portaal</title>' });
const geenNet = (route: Route) => route.abort('internetdisconnected');

/** Een oud tabblad: het stuk is weg tot de pagina herladen is. */
async function oudTabblad(page: Page) {
  let paginas = 0;
  page.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) paginas += 1; });
  await page.route(STUK, (route) => (paginas > 1 ? route.continue() : nietMeer(route)));
}
/** Een sessie die de server niet meer aanvaardt: gedwongen uitlog zonder dat er een profiel geladen was. */
async function verlopenSessie(page: Page) {
  await page.addInitScript(sessieInitScript, { key: SESSION_KEY, user: CHAUFFEUR, view: '', thema: '', eenmalig: true });
  await page.route('**/api/**', (route) => (route.request().url().includes('/api/health')
    ? route.fulfill({ json: { ok: true } })
    : route.fulfill({ status: 401, json: { error: 'Sessie verlopen' } })));
  await page.route('**/auth/v1/**', (route) => route.fulfill({ status: 401, json: { error: 'invalid refresh token' } }));
}
const echteLink = (page: Page) => page.route('**/auth/v1/user**', async (route) => {
  // Een echte auth-server antwoordt nooit in nul milliseconden (zie uitloggen.spec.ts).
  if (route.request().method() === 'GET') await new Promise((klaar) => setTimeout(klaar, 400));
  await route.fulfill({ json: { id: 'auth-e2e', email: CHAUFFEUR.email, aud: 'authenticated', role: 'authenticated' } }).catch(() => undefined);
});

test.describe('het aanmeldscherm komt vlot', () => {
  test('zonder sessie en bij een herstellink vraagt de pagina het stuk al op vóór de bundel er is', async ({ page }) => {
    await zonderSessie(page, CHAUFFEUR);
    await echteLink(page);
    for (const adres of ['/', HERSTELLINK]) {
      let gevraagd!: () => void;
      const stukGevraagd = new Promise<void>((klaar) => { gevraagd = klaar; });
      page.on('request', (r) => { if (/\/assets\/LoginView-.*\.js$/.test(r.url())) gevraagd(); });
      // De bundel komt pas als het stuk gevraagd is: vraagt de bundel het zelf, dan komt hij nooit.
      const houdVast = async (route: Route) => { await stukGevraagd; await route.continue(); };
      await page.route('**/assets/index-*.js', houdVast);
      await page.goto('about:blank');
      await page.goto(adres, { waitUntil: 'commit' });
      await expect(page.getByLabel(/wachtwoord/i).first()).toBeVisible({ timeout: 15_000 });
      await page.unroute('**/assets/index-*.js', houdVast);
    }
  });

  test('wie aangemeld is, haalt het niet op', async ({ page }) => {
    const stukken: string[] = [];
    page.on('request', (r) => { if (/LoginView/.test(r.url())) stukken.push(r.url()); });
    await seed(page, { user: CHAUFFEUR });
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Accountmenu' })).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1000);
    expect(stukken).toEqual([]);
  });

  test('komt het stuk later dan de rest, dan blijft het laadscherm staan, landt het logo en krijgt het eerste veld de focus', async ({ page }) => {
    await zonderSessie(page, CHAUFFEUR);
    await page.addInitScript(() => {
      // Wat er na elkaar in beeld stond: het laadscherm, dan het formulier.
      const gezien: string[] = [];
      (window as unknown as { __gezien: string[] }).__gezien = gezien;
      const kijk = () => {
        const streep = document.querySelector('#root [data-streep]')?.getAttribute('data-streep') ?? 'stil';
        const wat = `${document.querySelector('#root input') ? 'formulier' : document.querySelector('#root [role=status]') ? 'laadscherm' : 'leeg'}:${streep}`;
        if (gezien.at(-1) !== wat) gezien.push(wat);
        requestAnimationFrame(kijk);
      };
      document.addEventListener('DOMContentLoaded', kijk);
    });
    await page.route(STUK, async (route) => { await new Promise((klaar) => setTimeout(klaar, 1500)); await route.continue(); });
    await page.goto('/');
    await expect(page.getByPlaceholder('naam@bedrijf.be')).toBeFocused({ timeout: 15_000 });
    await expect.poll(() => page.evaluate(() => (window as unknown as { __gezien: string[] }).__gezien)).toContain('formulier:stil');
    const gezien = await page.evaluate(() => (window as unknown as { __gezien: string[] }).__gezien);
    expect(gezien.filter((w) => w.startsWith('leeg')), 'nergens een leeg scherm').toEqual([]);
    expect(gezien).toContain('laadscherm:veegt');
    expect(gezien.find((w) => w.startsWith('formulier')), 'de lichtband loopt door').toBe('formulier:landt');
  });
});

test.describe('afgemeld op een oud tabblad na een uitrol', () => {
  // In een ander scherm herlaadde dit tabblad al: die vlag telt hier niet mee.
  const alHerladen = (page: Page) => page.addInitScript(() => window.sessionStorage.setItem('vhb-chunk-reload', '1'));

  test('verlopen sessie: één keer vanzelf herladen, en dan het aanmeldscherm met de uitleg', async ({ page }) => {
    const teller = telLaden(page);
    await alHerladen(page);
    await verlopenSessie(page);
    await oudTabblad(page);
    await page.goto('/');
    await expect(page.getByText(/sessie is verlopen omdat je een tijdje weg was/i)).toBeVisible({ timeout: 20_000 });
    await expect(loginKnop(page)).toBeVisible();
    await page.waitForTimeout(1500);
    expect(teller.geladen).toBe(2);
    await expect(loginKnop(page)).toBeVisible();
  });

  test('zelf uitloggen vanuit het portaal: de herlaad en het opruimen wachten niet op het stuk', async ({ page }) => {
    const teller = telLaden(page);
    await alHerladen(page);
    await page.addInitScript(sessieInitScript, { key: SESSION_KEY, user: CHAUFFEUR, view: '', thema: '', eenmalig: true });
    await zonderSessie(page, CHAUFFEUR);
    await oudTabblad(page);
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Accountmenu' })).toBeVisible({ timeout: 15_000 });
    await page.evaluate(async () => { await (await caches.open('vhb-ritbladen')).put('/api/me', new Response('{}')); });
    await page.getByRole('button', { name: 'Accountmenu' }).click();
    await page.getByRole('menuitem', { name: 'Uitloggen' }).click();
    await expect(loginKnop(page)).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1500);
    expect(teller.geladen).toBe(2);
    await expect(loginKnop(page)).toBeVisible();
    expect(await page.evaluate(() => caches.has('vhb-ritbladen'))).toBe(false);
    expect(await page.evaluate((sleutel) => window.localStorage.getItem(sleutel), SESSION_KEY)).toBeNull();
  });

  test('een half uur stil op een gedeeld toestel: idem', async ({ page }) => {
    const teller = telLaden(page);
    await alHerladen(page);
    await verlopenSessie(page);
    await oudTabblad(page);
    await page.addInitScript(() => {
      if (window.sessionStorage.getItem('proef-stil')) return;
      window.sessionStorage.setItem('proef-stil', '1');
      window.localStorage.setItem('vhb-gedeeld-toestel', '1');
      window.localStorage.setItem('vhb-laatste-activiteit', String(Date.now() - 45 * 60_000));
    });
    await page.goto('/');
    await expect(page.getByText(/Automatisch afgemeld: dit is een gedeeld toestel/)).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1500);
    expect(teller.geladen).toBe(2);
    await expect(loginKnop(page)).toBeVisible();
  });

  test('gedeactiveerd account: idem', async ({ page }) => {
    // De app zet deze reden vandaag nergens; de tekst bestaat en hoort de herlaad te overleven.
    const teller = telLaden(page);
    await alHerladen(page);
    await zonderSessie(page, CHAUFFEUR);
    await oudTabblad(page);
    await page.addInitScript(() => {
      if (window.sessionStorage.getItem('proef-reden')) return;
      window.sessionStorage.setItem('proef-reden', '1');
      window.sessionStorage.setItem('vhb-login-melding', 'account');
    });
    await page.goto('/');
    await expect(page.getByText('Je account is gedeactiveerd. Neem contact op met de planning.')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1500);
    expect(teller.geladen).toBe(2);
  });

  test('blijft het stuk weg, dan staat er een uitleg met een knop en geen herlaadlus', async ({ page }) => {
    const teller = telLaden(page);
    await verlopenSessie(page);
    await page.route(STUK, nietMeer);
    await page.goto('/');
    await expect(foutTitel(page)).toBeVisible({ timeout: 20_000 });
    // Langer dan de tijd waarna het scherm opnieuw kijkt of er bereik is.
    await page.waitForTimeout(7000);
    expect(teller.geladen).toBe(2);
    await expect(foutTitel(page)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Er ging iets mis' })).toHaveCount(0);

    // Is het bestand er weer, dan brengt de knop het scherm terug, met de uitleg.
    await page.unroute(STUK, nietMeer);
    await opnieuw(page).click();
    await expect(page.getByText(/sessie is verlopen omdat je een tijdje weg was/i)).toBeVisible({ timeout: 20_000 });
    await expect(loginKnop(page)).toBeVisible();
  });
});

test.describe('zonder bereik en zonder bewaarde versie', () => {
  test('afmelden op zijn plaats: een uitleg met een knop, niets van de vorige, en het scherm komt vanzelf zodra er bereik is', async ({ page }) => {
    const NOTITIE = 'Notitie alleen voor de vorige gebruiker';
    const teller = telLaden(page);
    await zonderSessie(page, CHAUFFEUR, (p) => (p.endsWith('/api/planning-notes') ? [{ date: dayOffset(0), note: NOTITIE }] : undefined));
    await page.goto('/');
    await logIn(page);
    await expect(page.getByRole('button', { name: 'Accountmenu' })).toBeVisible({ timeout: 15_000 });
    // Terug naar een pagina die aangemeld opent: het aanmeldscherm zat nog niet in het geheugen.
    await page.reload();
    await expect(page.getByRole('button', { name: 'Accountmenu' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(NOTITIE).first()).toBeVisible({ timeout: 15_000 });
    expect(teller.geladen).toBe(2);

    // Het netwerk is weg, en de browser zegt het ook (zie uitloggen.spec.ts:
    // bewust niet met context.setOffline).
    await page.route('**/api/**', geenNet);
    await page.route('**/assets/**', geenNet);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page.getByRole('button', { name: 'Accountmenu' }).click();
    await page.getByRole('menuitem', { name: 'Uitloggen' }).click();

    await expect(foutTitel(page)).toBeVisible({ timeout: 20_000 });
    await expect(opnieuw(page)).toBeVisible();
    await expect(opnieuw(page), 'de knop neemt de focus niet').not.toBeFocused();
    await expect(page.getByText(NOTITIE)).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(CHAUFFEUR.name.split(' ')[0]);
    await expect(page.getByRole('button', { name: 'Accountmenu' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Er ging iets mis' })).toHaveCount(0);
    expect(await page.evaluate(() => window.localStorage.getItem('vhb-last-auth-id'))).toBe('-');

    // Klikken zonder bereik: dezelfde uitleg, geen herlaad (die nam de hele pagina weg).
    await opnieuw(page).click();
    await expect(foutTitel(page)).toBeHidden();
    await expect(foutTitel(page)).toBeVisible({ timeout: 20_000 });
    expect(teller.geladen).toBe(2);

    await page.unroute('**/assets/**', geenNet);
    await page.unroute('**/api/**', geenNet);
    await expect(loginKnop(page)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByPlaceholder('naam@bedrijf.be')).toBeFocused();
    await logIn(page);
    await expect(page.getByRole('button', { name: 'Accountmenu' })).toBeVisible({ timeout: 15_000 });
  });
});

test.describe('herstellink', () => {
  test('hapert het stuk, dan herlaadt de pagina niet en komt het herstelscherm na een klik', async ({ page }) => {
    const teller = telLaden(page);
    await zonderSessie(page, CHAUFFEUR);
    await page.route('**/api/**', apiFixtures(CHAUFFEUR));
    await echteLink(page);
    await page.route(STUK, geenNet);
    await page.goto(HERSTELLINK);
    await expect(foutTitel(page)).toBeVisible({ timeout: 20_000 });
    await page.unroute(STUK, geenNet);
    await opnieuw(page).click();
    await expect(page.getByRole('heading', { name: 'Nieuw wachtwoord' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByLabel('Nieuw wachtwoord')).toBeFocused();
    expect(teller.geladen, 'een herlaad opent de app in plaats van het herstelscherm').toBe(1);
  });
});
