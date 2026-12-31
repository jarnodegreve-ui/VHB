import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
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

const NIEUWE_LINK = 'Vernieuw je de pagina, dan moet je een nieuwe link vragen.';
const VANZELF = 'Zodra er weer verbinding is, komt het scherm vanzelf.';

/** Hoe vaak het foutscherm (of een ander) de server vroeg of hij er is. */
const telVragen = (page: Page) => {
  const teller = { gevraagd: 0 };
  page.on('request', (r) => { if (r.url().includes('/api/health')) teller.gevraagd += 1; });
  return teller;
};
/** Het tabblad verbergen of weer tonen, zoals de browser het aan de pagina meldt. */
const zetZichtbaar = (page: Page, stand: 'hidden' | 'visible') => page.evaluate((waarde) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => waarde });
  document.dispatchEvent(new Event('visibilitychange'));
}, stand);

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
  /** Houdt de bundel tegen tot `los`, en telt hoe vaak het stuk dan al gevraagd is. */
  async function zonderBundel(page: Page, adres: string) {
    const stand = { gevraagd: 0, los: () => {} };
    page.on('request', (r) => { if (/\/assets\/LoginView-.*\.js$/.test(r.url())) stand.gevraagd += 1; });
    const los = new Promise<void>((klaar) => { stand.los = klaar; });
    const bundel = page.waitForRequest('**/assets/index-*.js');
    await page.route('**/assets/index-*.js', async (route) => { await los; await route.continue(); });
    await page.goto(adres, { waitUntil: 'commit' });
    await bundel;
    return stand;
  }

  test('zonder sessie vraagt de pagina het stuk al op vóór de bundel er is', async ({ page }) => {
    await zonderSessie(page, CHAUFFEUR);
    const stand = await zonderBundel(page, '/');
    await expect.poll(() => stand.gevraagd).toBe(1);
    stand.los();
    await expect(loginKnop(page)).toBeVisible({ timeout: 15_000 });
  });

  test('bij een herstellink vraagt pas de bundel het op, en het herstelscherm komt er gewoon', async ({ page }) => {
    await zonderSessie(page, CHAUFFEUR);
    await echteLink(page);
    const stand = await zonderBundel(page, HERSTELLINK);
    await page.waitForTimeout(1000);
    expect(stand.gevraagd).toBe(0);
    stand.los();
    await expect(page.getByLabel('Nieuw wachtwoord')).toBeVisible({ timeout: 15_000 });
    expect(stand.gevraagd).toBe(1);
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
    const vragen = telVragen(page);
    await verlopenSessie(page);
    await page.route(STUK, nietMeer);
    await page.goto('/');
    await expect(foutTitel(page)).toBeVisible({ timeout: 20_000 });
    // Er is bereik: het scherm komt niet vanzelf, dus dat staat er ook niet.
    await expect(page.getByText('Probeer het opnieuw met de knop hieronder.')).toBeVisible();
    await expect(page.getByText(/vanzelf/)).toHaveCount(0);
    await expect(opnieuw(page), 'de eerste keer neemt de knop de focus niet').not.toBeFocused();
    // Langer dan de tijd waarna het scherm opnieuw kijkt of er bereik is.
    const tot = vragen.gevraagd;
    await page.waitForTimeout(7000);
    expect(vragen.gevraagd, 'het antwoord verandert niets meer, dus vraagt het niets meer').toBe(tot);
    expect(teller.geladen).toBe(2);
    await expect(foutTitel(page)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Er ging iets mis' })).toHaveCount(0);

    // Een klik mag nog eens herladen. Blijft het weg, dan staat de focus weer op de knop.
    await opnieuw(page).click();
    await expect.poll(() => teller.geladen, { timeout: 20_000 }).toBe(3);
    await expect(opnieuw(page)).toBeFocused({ timeout: 20_000 });

    // Is het bestand er weer, dan brengt de knop het scherm terug, met de uitleg.
    await page.unroute(STUK, nietMeer);
    await opnieuw(page).click();
    await expect(page.getByText(/sessie is verlopen omdat je een tijdje weg was/i)).toBeVisible({ timeout: 20_000 });
    await expect(loginKnop(page)).toBeVisible();
  });
});

test.describe('zonder bereik en zonder bewaarde versie', () => {
  test('komt het foutscherm in een verborgen tabblad, dan vraagt het pas iets als iemand kijkt', async ({ page }) => {
    await zonderSessie(page, CHAUFFEUR);
    await page.route('**/api/**', geenNet);
    await page.route(STUK, geenNet);
    await page.goto('/');
    await expect(page.getByText(VANZELF)).toBeVisible({ timeout: 20_000 });
    await opnieuw(page).click();
    await zetZichtbaar(page, 'hidden');
    await expect(foutTitel(page)).toBeVisible({ timeout: 20_000 });
    // De tekst komt pas met een antwoord: geen tekst is geen vraag.
    await page.waitForTimeout(6000);
    await expect(page.getByText(VANZELF)).toHaveCount(0);
    await zetZichtbaar(page, 'visible');
    await expect(page.getByText(VANZELF)).toBeVisible({ timeout: 10_000 });
  });

  test('afmelden op zijn plaats: een uitleg met een knop, niets van de vorige, en het scherm komt vanzelf zodra er bereik is', async ({ page }) => {
    const NOTITIE = 'Notitie alleen voor de vorige gebruiker';
    const teller = telLaden(page);
    await zonderSessie(page, CHAUFFEUR, (p) => (p.endsWith('/api/planning-notes') ? [{ date: dayOffset(0), note: NOTITIE }] : undefined));
    // Meteen aangemeld openen: is het stuk één keer opgehaald, dan kan WebKit het
    // zonder netwerk nog uit zijn eigen geheugen halen, en valt er niets te proeven.
    await page.addInitScript(sessieInitScript, { key: SESSION_KEY, user: CHAUFFEUR, view: '', thema: '', eenmalig: true });
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Accountmenu' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(NOTITIE).first()).toBeVisible({ timeout: 15_000 });
    expect(teller.geladen).toBe(1);

    // Het netwerk is weg, en de browser zegt het ook (zie uitloggen.spec.ts:
    // bewust niet met context.setOffline).
    await page.route('**/api/**', geenNet);
    await page.route('**/assets/**', geenNet);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page.getByRole('button', { name: 'Accountmenu' }).click();
    await page.getByRole('menuitem', { name: 'Uitloggen' }).click();

    await expect(foutTitel(page)).toBeVisible({ timeout: 20_000 });
    await expect(opnieuw(page)).toBeVisible();
    await expect(page.getByText(VANZELF)).toBeVisible();
    await expect(page.getByText(/met de knop|nieuwe link/)).toHaveCount(0);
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
    await expect(opnieuw(page), 'na een klik staat de focus weer op de knop').toBeFocused();
    expect(teller.geladen).toBe(1);
    await expect(page.getByText(VANZELF)).toBeVisible();

    // In een verborgen tabblad vraagt het niets, ook niet als het bereik terug is.
    await zetZichtbaar(page, 'hidden');
    await page.waitForTimeout(500);
    await page.unroute('**/assets/**', geenNet);
    await page.unroute('**/api/**', geenNet);
    const vragen = telVragen(page);
    await page.waitForTimeout(7000);
    expect(vragen.gevraagd).toBe(0);
    await expect(foutTitel(page)).toBeVisible();
    await zetZichtbaar(page, 'visible');
    await expect(loginKnop(page)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByPlaceholder('naam@bedrijf.be')).toBeFocused();
    await logIn(page);
    await expect(page.getByRole('button', { name: 'Accountmenu' })).toBeVisible({ timeout: 15_000 });
  });
});

test.describe('herstellink', () => {
  const herstelScherm = (page: Page) => page.getByRole('heading', { name: 'Nieuw wachtwoord' });
  async function metLink(page: Page) {
    await zonderSessie(page, CHAUFFEUR);
    await page.route('**/api/**', apiFixtures(CHAUFFEUR));
    await echteLink(page);
  }

  test('valt een bestand van het aanmeldscherm even weg, dan brengt de knop het herstelscherm, zonder herlaad', async ({ page, context }) => {
    // Elk bestand dat het scherm buiten de startbundel nodig heeft, apart:
    // WebKit laadt een scherm nooit meer als net een hulpbestand ervan wegviel.
    const pagina = await (await page.request.get('/')).text();
    const bestanden = pagina.match(/<meta name="vhb-aanmeldscherm" content="([^"]+)"/)![1].split(' ');
    for (const bestand of bestanden) {
      const tab = await context.newPage();
      const teller = telLaden(tab);
      await metLink(tab);
      await tab.route(`**${bestand}`, geenNet);
      await tab.goto(HERSTELLINK);
      await expect(foutTitel(tab), bestand).toBeVisible({ timeout: 20_000 });
      await expect(tab.getByText(`Probeer het opnieuw met de knop hieronder. ${NIEUWE_LINK}`)).toBeVisible();
      await expect(opnieuw(tab)).not.toBeFocused();
      await opnieuw(tab).click();
      await expect(foutTitel(tab)).toBeHidden();
      await expect(opnieuw(tab), 'opnieuw mislukt: de focus staat weer op de knop').toBeFocused({ timeout: 20_000 });

      await tab.unroute(`**${bestand}`, geenNet);
      await opnieuw(tab).click();
      await expect(herstelScherm(tab), bestand).toBeVisible({ timeout: 20_000 });
      await expect(tab.getByLabel('Nieuw wachtwoord')).toBeFocused();
      expect(teller.geladen, 'een herlaad opent de app in plaats van het herstelscherm').toBe(1);
      await tab.evaluate(() => window.localStorage.clear());
      await tab.close();
    }
  });

  test('zonder bereik: het herstelscherm komt vanzelf, en de tekst zegt wat vernieuwen kost', async ({ page }) => {
    const teller = telLaden(page);
    await metLink(page);
    await page.route(STUK, geenNet);
    await page.route('**/api/health', geenNet);
    await page.goto(HERSTELLINK);
    await expect(page.getByText(`${VANZELF} ${NIEUWE_LINK}`)).toBeVisible({ timeout: 20_000 });
    await page.unroute(STUK, geenNet);
    await page.unroute('**/api/health', geenNet);
    await expect(herstelScherm(page)).toBeVisible({ timeout: 20_000 });
    expect(teller.geladen).toBe(1);
  });

  test('hangt het stuk, dan is het laadscherm echt getekend', async ({ page, baseURL }) => {
    // WebKit tekent meestal niets zolang een vooraf gevraagd bestand hangt,
    // terwijl de tekst wel in de pagina staat: dan komt er ook geen nieuw
    // beeld. `first-contentful-paint` is hier niet bruikbaar, WebKit meldt het
    // soms niet terwijl het scherm er staat. Het bestand hangt op een eigen
    // server, want met page.route tekent WebKit wel. Zes keer openen, omdat
    // het niet elke keer gebeurt.
    const server = createServer((vraag, antwoord) => {
      if (/\/assets\/LoginView-/.test(vraag.url!)) return;
      void fetch(baseURL + vraag.url!).then(async (r) => {
        antwoord.writeHead(r.status, { 'content-type': r.headers.get('content-type') ?? '' });
        antwoord.end(Buffer.from(await r.arrayBuffer()));
      }).catch(() => antwoord.destroy());
    });
    await new Promise<void>((klaar) => { server.listen(0, () => klaar()); });
    const { port } = server.address() as AddressInfo;
    try {
      for (let keer = 1; keer <= 6; keer += 1) {
        await page.goto(`http://localhost:${port}/?${keer}${HERSTELLINK.slice(1)}`, { waitUntil: 'commit' });
        await expect(page.getByRole('status', { name: 'Portaal wordt geladen' }).first()).toBeVisible();
        const getekend = await page.evaluate(() => new Promise<boolean>((klaar) => {
          requestAnimationFrame(() => klaar(true));
          setTimeout(() => klaar(false), 10_000);
        }));
        expect(getekend, `nieuw beeld, keer ${keer}`).toBe(true);
      }
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });

  test('hangt het stuk, dan stelt het laadscherm geen vernieuwing voor die de link kost', async ({ page }) => {
    const teller = telLaden(page);
    await metLink(page);
    let laatLos!: () => void;
    const los = new Promise<void>((klaar) => { laatLos = klaar; });
    await page.route(STUK, async (route) => { await los; await route.continue(); });
    await page.goto(HERSTELLINK, { waitUntil: 'commit' });
    await expect(page.getByText(`Je mag gewoon wachten. ${NIEUWE_LINK}`)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button')).toHaveCount(0);
    laatLos();
    await expect(herstelScherm(page)).toBeVisible({ timeout: 20_000 });
    expect(teller.geladen).toBe(1);
  });
});
