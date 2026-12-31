import { defineConfig, devices } from '@playwright/test';

/**
 * E2E-smoke voor het VHB-portaal — iPhone-first, plus een desktop-project en
 * (sinds golf 4) een pwa-project mét service worker.
 *
 * Draait lokaal (`npm run test:e2e`) én in de GitHub-CI (.github/workflows/
 * ci.yml) — sinds de mocks (sessie in localStorage + page.route-fixtures) is
 * er geen testaccount of backend meer nodig. Boot de échte gebouwde app op
 * een iPhone-viewport (alle mobiele specs) en op 1440×900 (desktop.spec.ts:
 * master-detail, tabellen, paginering). a11y.spec.ts draait op beide.
 *
 * Het project `pwa` (alleen e2e/pwa.spec.ts, `npm run test:e2e:pwa`) laat de
 * service worker wél toe: registratie, koude offline start van Mijn dag,
 * Rooster en Maandplanning uit de SW-cache en de update-flow met de
 * "Vernieuw"-toast. Het draait apart van de smoke (eigen stap in de job
 * e2e (1/3), zie ci.yml) en is sinds 09-10 blokkerend: drie weken
 * continue-on-error lieten geen enkele rode run op main zien.
 *
 * Eenmalig lokaal: `npx playwright install chromium webkit`.
 */

// De testdata (dayOffset in scripts/audit-fixtures.mjs, vandaagIso in de
// e2e-helpers) rekent in de tijdzone van dit Node-proces, de browser draait
// met `timezoneId` in Europe/Brussels. Op een runner in UTC viel "vandaag"
// tussen 00:00 en 02:00 Brusselse tijd op twee verschillende dagen en faalden
// de specs die op vandaag rekenen (main 24-09, 00:07). Hier gezet, vóór de
// workers starten, zodat ze het erven: Node en browser in dezelfde zone.
process.env.TZ = 'Europe/Brussels';

// E2E_PORT: parallelle sessies/worktrees kiezen elk een vrije poort (4173 blijft de standaard).
const PORT = Number(process.env.E2E_PORT) > 0 ? Number(process.env.E2E_PORT) : 4173;

/** Specs die alleen op het desktop-project horen (én a11y, dat op beide draait). */
const DESKTOP_SPECS = /(desktop|a11y|aanmeldscherm|omleidingen-layout|ziekte-overzicht|ritblad-(?:zoom|controle)|rapporten|beheer-tabellen|techniek-loon-tabellen|werk-statistiek|planning-tabellen|planning-upload|deeplinks[\w-]*|datumveld[\w-]*|dagadministratie-grens|\/dienstoverzicht[\w-]*|scroll-lock|lagen|panelen|laadfouten|rooster-gereden|codediensten|beheer-mails|omleiding-mailen|bijlage-viewer|document-viewer|filmnummers|live-bussen|toon-meer|ruil-archief|lijsten-groei|startmeting|klok|maandplanning-weergave|terugkeren|vroege-start|persoonskaart|skeletvorm|tellers|verwissel|voorschil|laadgates|toestellen-beslist|rooster-weergave|zijpaneel|cijferletter|rooster-lijst|dashboard-rijen|laadplein|tooltip|verlof-dicht)\.spec\.ts$/;
/** Specs die NIET op het mobiele standaardproject horen: desktop-only, de pwa-spec en de WebKit-only paginafouten. */
const NIET_MOBIEL = /(desktop|pwa|paginafouten)\.spec\.ts$/;
const PWA_SPEC = /pwa\.spec\.ts$/;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',

  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'on-first-retry',
    // Schermbeeld van elke mislukte poging, ook van een eerste poging die bij
    // de herkansing slaagt; CI bewaart het samen met `error-context.md`
    // (ci.yml, stap "Foutcontext van mislukte pogingen"). Kost niets zolang
    // een proef slaagt.
    screenshot: 'only-on-failure',
    // Service worker blokkeren: die onderschept anders de GET-calls naar
    // /api/**, waardoor page.route-mocks niet aankomen en de test op de
    // SPA-fallback (index.html) stuit. We testen hier de app, niet de sw —
    // het sw-gedrag zelf zit in het project `pwa` hieronder (context.route
    // i.p.v. page.route, want Playwright routeert SW-fetches op contextniveau).
    serviceWorkers: 'block',
    // De tijdzone van het portaal, los van de machine van de runner (datumtranche PR 1).
    timezoneId: 'Europe/Brussels',
  },

  projects: [
    {
      // De mobiele regressies ook in Safari's engine: focus, History API en
      // view-transition-lagen gedragen zich daar anders dan in Chromium.
      name: 'iPhone 13 (webkit)',
      testMatch: /(aanmeldscherm|duo|mobiele-navigatie|scroll-lock|lagen|panelen|dock-transitie|activiteit-layout|beheer-dienstoverzicht-layout|dienstoverzicht-beheer|omleidingen-layout|ziekte-overzicht|ritblad-(?:zoom|controle)|rapporten|warmup-verlaten|deeplinks[\w-]*|datumveld[\w-]*|dagadministratie-grens|laadfouten|rooster-gereden|codediensten|beheer-mails|omleiding-mailen|planning-upload|bijlage-viewer|document-viewer|uitnodiging|filmnummers|live-bussen|uitloggen|startmeting|klok|maandplanning-weergave|terugkeren|vroege-start|persoonskaart|skeletvorm|verwissel|voorschil|laadgates|rooster-weergave|datum-vorm|cijferletter|rooster-lijst|laadplein|dock-strook|tooltip|verlof-dicht|toast-toetsenbord|onderbalk|paginafouten)\.spec\.ts$/,
      use: { ...devices['iPhone 13'], browserName: 'webkit' },
    },
    {
      // De volledige mobiele suite in Chromium; de regressies hierboven
      // draaien aanvullend in WebKit.
      name: 'iPhone 13 (chromium)',
      testIgnore: NIET_MOBIEL,
      use: {
        ...devices['iPhone 13'],
        browserName: 'chromium',
        defaultBrowserType: 'chromium',
      },
    },
    {
      // Desktop 1440×900: de lg+-layouts (master-detail, tabel i.p.v.
      // kaartlijst). Alleen desktop.spec.ts en a11y.spec.ts.
      name: 'Desktop (chromium)',
      testMatch: DESKTOP_SPECS,
      use: {
        browserName: 'chromium',
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
      },
    },
    {
      // PWA: dezelfde iPhone-emulatie, maar mét service worker. Alleen
      // pwa.spec.ts; niet in `npm run test:e2e` (zie package.json): een
      // eigen stap in CI houdt de uitslag van de service worker los van de
      // smoke, zodat een rode run meteen zegt waar het zit.
      name: 'pwa',
      testMatch: PWA_SPEC,
      use: {
        ...devices['iPhone 13'],
        browserName: 'chromium',
        defaultBrowserType: 'chromium',
        serviceWorkers: 'allow',
      },
    },
  ],

  // Bouwt de app met dummy-Supabase-env (zodat het loginscherm rendert i.p.v.
  // de "configuratie ontbreekt"-melding) en serveert de dist via vite preview.
  webServer: {
    // E2E_SKIP_BUILD=1: alleen serveren. Uitsluitend voor een tweede run
    // direct ná een run met dezelfde env in dezelfde job (CI: de pwa-stap na
    // de smoke), zodat de app niet twee keer gebouwd wordt. Lokaal niet
    // gebruiken tenzij je zeker weet dat dist met de dummy-env gebouwd is.
    command: process.env.E2E_SKIP_BUILD === '1'
      ? `npm run preview -- --port ${PORT} --strictPort`
      : `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    // Altijd vers bouwen: Vite bakt import.meta.env tijdens de build in, dus een
    // hergebruikte server kan met de verkeerde (of ontbrekende) env gebouwd zijn.
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      VITE_SUPABASE_URL: `http://localhost:${PORT}`,
      VITE_SUPABASE_ANON_KEY: 'e2e-dummy-anon-key',
    },
  },
});
