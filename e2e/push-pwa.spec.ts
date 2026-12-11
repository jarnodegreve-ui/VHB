import { test, expect, type BrowserContext, type Page, type Route } from '@playwright/test';
import { createECDH } from 'node:crypto';
import { CHAUFFEUR, SESSION_KEY, apiFixtures, sessieInitScript } from '../scripts/audit-fixtures.mjs';
import { logIn } from './deeplinkHulp';

/**
 * Een push-abonnement dat wegvalt (controle-ronde 09-12, nr. 3). Draait alleen
 * in het project `pwa` (de bestandsnaam eindigt op pwa.spec.ts, zie
 * playwright.config.ts): de andere projecten blokkeren de service worker, en
 * dan komt de app nooit voorbij `serviceWorker.ready`.
 *
 * Headless Chromium heeft geen push-service, dus nooit een abonnement: precies
 * de stand nadat iOS, de push-service of de app zelf het opruimde. De
 * markering `vhb-push-aan` (src/lib/push.ts) zegt wie push hier aanzette;
 * uitzetten en afmelden wissen ze.
 */

const PUSH_AAN_KEY = 'vhb-push-aan';
const PUSH_SYNC_KEY = 'vhb-push-sync';
const MELDING = 'Meldingen staan niet meer aan op dit toestel.';
// Een geldige P-256-sleutel in base64url, per run vers gemaakt; de app gebruikt ze pas bij het aanzetten.
const VAPID = createECDH('prime256v1').generateKeys('base64url');

/** Dezelfde weg als de app (src/lib/push.ts): worker klaar, dan het abonnement. */
const abonnementGelezen = (page: Page) => page.evaluate(async () => {
  const registratie = await navigator.serviceWorker.ready;
  await registratie.pushManager.getSubscription();
  await new Promise((klaar) => requestAnimationFrame(() => requestAnimationFrame(klaar)));
});

const lees = (page: Page, sleutel: string) => page.evaluate((k) => window.localStorage.getItem(k), sleutel);

/** Alleen bij de eerste laadbeurt van het tabblad: na een herlaad moet blijken wat de app ermee deed. */
const eenmaligInOpslag = (page: Page, waarden: Record<string, string>) => page.addInitScript((w) => {
  if (window.sessionStorage.getItem('e2e-opslag-gezet')) return;
  window.sessionStorage.setItem('e2e-opslag-gezet', '1');
  for (const [sleutel, waarde] of Object.entries(w)) window.localStorage.setItem(sleutel, waarde);
}, waarden);

/**
 * De API van de chauffeur, met een VAPID-sleutel. context.route: ook wat de
 * service worker zelf ophaalt komt hier langs. Telt de vragen naar de sleutel.
 */
const zetApi = async (context: BrowserContext) => {
  const teller = { sleutel: 0 };
  await context.route('**/api/**', apiFixtures(CHAUFFEUR, (p: string) => {
    if (p.endsWith('/api/auth/session')) return CHAUFFEUR;
    if (!p.endsWith('/api/push/public-key')) return undefined;
    teller.sleutel += 1;
    return { publicKey: VAPID };
  }));
  return teller;
};

const paginaFouten = (page: Page) => {
  const fouten: string[] = [];
  // De preview-server kent /_vercel/speed-insights/script.js niet (zie e2e/pwa.spec.ts).
  page.on('pageerror', (err) => { if (err.message !== "Unexpected token '<'") fouten.push(err.message); });
  return fouten;
};

test('stond push hier aan voor deze gebruiker en is het abonnement weg: één melding, en de knop vraagt de toestemming opnieuw', async ({ page, context }) => {
  const fouten = paginaFouten(page);
  await page.addInitScript(sessieInitScript, { key: SESSION_KEY, user: CHAUFFEUR, view: 'mijn-dag', thema: 'light' });
  await eenmaligInOpslag(page, { [PUSH_AAN_KEY]: CHAUFFEUR.id });
  const api = await zetApi(context);

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 });
  const melding = page.getByText(MELDING, { exact: true });
  await expect(melding).toBeVisible({ timeout: 15_000 });
  await expect(melding).toHaveCount(1);
  expect(await lees(page, PUSH_AAN_KEY), 'de markering gaat mee met de melding').toBeNull();

  // De knop werkt met de stand van de tik, niet met die van toen de melding
  // verscheen: de browser vraagt de toestemming, en headless weigert ze.
  await page.getByRole('button', { name: 'Opnieuw aanzetten' }).click();
  await expect(page.getByText('Meldingen geweigerd, sta notificaties toe in je browserinstellingen en probeer opnieuw.')).toBeVisible();
  await expect(melding).toHaveCount(0);

  // Een herlaad brengt de melding niet terug.
  const voor = api.sleutel;
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => api.sleutel, { timeout: 15_000 }).toBeGreaterThan(voor);
  await abonnementGelezen(page);
  await expect(melding).toHaveCount(0);
  expect(fouten).toEqual([]);
});

test('de stempel van vóór deze versie en de markering van iemand anders: geen melding', async ({ page, context }) => {
  const fouten = paginaFouten(page);
  await page.addInitScript(sessieInitScript, { key: SESSION_KEY, user: CHAUFFEUR, view: 'mijn-dag', thema: 'light' });
  // De stempel is de rem op het opnieuw registreren en stond na elke geslaagde
  // registratie, dus ook op toestellen waar push nooit wegviel.
  await eenmaligInOpslag(page, {
    [PUSH_SYNC_KEY]: JSON.stringify({ endpoint: 'https://push.test/weg', at: Date.now() }),
    [PUSH_AAN_KEY]: 'iemand-anders',
  });
  await zetApi(context);

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 });
  // De app las de markering (ze is weg): de beslissing over de melding is genomen.
  await expect.poll(() => lees(page, PUSH_AAN_KEY), { timeout: 15_000 }).toBeNull();
  await abonnementGelezen(page);
  await expect(page.getByText(MELDING, { exact: true })).toHaveCount(0);
  expect(fouten).toEqual([]);
});

test('start zonder sessie: de markering gaat weg, zoals bij een afmelding', async ({ page, context }) => {
  await eenmaligInOpslag(page, { [PUSH_AAN_KEY]: CHAUFFEUR.id });
  await zetApi(context);

  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Inloggen' })).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => lees(page, PUSH_AAN_KEY), { timeout: 15_000 }).toBeNull();
});

test('start met een verlopen sessie die niet te verversen is: de markering blijft, en wie zich weer aanmeldt hoort dat zijn meldingen uit staan', async ({ page, context }) => {
  await page.clock.install();
  await page.addInitScript(sessieInitScript, { key: SESSION_KEY, user: CHAUFFEUR, view: 'mijn-dag', thema: 'light' });
  // Het token is verlopen bij de start, en pas dan (zie e2e/uitloggen.spec.ts:
  // een open pagina ververst een verlopen token zelf).
  await page.addInitScript((sleutel) => {
    const bewaard = JSON.parse(window.localStorage.getItem(sleutel) ?? 'null');
    if (bewaard) window.localStorage.setItem(sleutel, JSON.stringify({ ...bewaard, expires_at: Math.floor(Date.now() / 1000) - 60 }));
  }, SESSION_KEY);
  await eenmaligInOpslag(page, { [PUSH_AAN_KEY]: CHAUFFEUR.id });
  await zetApi(context);
  // Het verversen van de oude sessie bereikt de aanmeldserver niet; een
  // aanmelding via het formulier komt wel door.
  let verversingen = 0;
  await context.route('**/auth/v1/**', (route: Route) => {
    if (route.request().url().includes('grant_type=refresh_token')) {
      verversingen += 1;
      return route.abort('connectionfailed');
    }
    const nu = Math.floor(Date.now() / 1000);
    return route.fulfill({
      json: {
        access_token: 'e2e', refresh_token: 'e2e', token_type: 'bearer', expires_in: 3600, expires_at: nu + 3600,
        user: { id: 'auth-e2e', email: CHAUFFEUR.email, aud: 'authenticated', role: 'authenticated' },
      },
    });
  });

  await page.goto('/');
  // Supabase probeert het verversen een halve minuut opnieuw: de klok vooruit
  // tot het inlogscherm er staat, en dan nog eens voorbij die halve minuut.
  await expect(async () => {
    await page.clock.fastForward(35_000);
    await expect(page.getByRole('button', { name: 'Inloggen' })).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 25_000 });
  await page.clock.fastForward(35_000);
  expect(verversingen, 'de start probeerde het verlopen token te verversen').toBeGreaterThan(0);
  expect(await lees(page, SESSION_KEY), 'de sessie staat er nog').not.toBeNull();
  expect(await lees(page, PUSH_AAN_KEY), 'de markering blijft voor wie terugkomt').toBe(CHAUFFEUR.id);

  await logIn(page);
  await expect(page.getByText(MELDING, { exact: true })).toBeVisible({ timeout: 15_000 });
  expect(await lees(page, PUSH_AAN_KEY)).toBeNull();
});
