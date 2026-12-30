import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ADMIN, AXE_TAGS, CHAUFFEUR, seed, wachtOpAnimaties, type Fixture } from './helpers';

/**
 * Toegankelijkheidsscan (axe-core, WCAG 2.1 AA) op dertien schermen — draait in
 * beide projecten, dus op iPhone én desktop. `serious`/`critical` laten de
 * test falen; `moderate`/`minor` worden gerapporteerd (annotatie + console)
 * maar blokkeren niet.
 */

const TAGS = AXE_TAGS;

/**
 * Tijdelijk uitgeschakelde regels: alleen als een hele axe-regel op de
 * bestaande schermen niet houdbaar is. Liever `UITGESLOTEN` hieronder, dan
 * blijft de regel elders gewoon actief. Leeg sinds de eerste run (03-09); de
 * regel label-content-name-mismatch (axe 4.14) draait hier WEL, de schermen
 * in deze lijst zijn er sinds 02-11 op in orde; alleen de vier tabelspecs
 * zetten haar uit (AXE_TIJDELIJK_UIT in helpers.ts).
 */
const TIJDELIJK_UIT: string[] = [];

/**
 * Tijdelijk uitgesloten elementen (per selector, mét reden): bestaande
 * AA-fouten in de views, buiten de scope van de e2e-ronde (03-09). De axe-
 * regel zelf (color-contrast) blijft aan voor de rest van het scherm.
 * Verwijder de regel zodra de view/component gefixt is.
 */
const UITGESLOTEN: string[] = [
  // Leeg sinds ronde 5 (22-09): de vier uitsluitingen van 03-09 (dock-labels
  // text-slate-400, verlofkalender-dagen, lege staat op emerald-50, oker-
  // badge) matchten niets meer, de dock stond daardoor permanent buiten de
  // scan. Nieuwe uitsluiting = selector + reden + het bestand dat het fixt.
];

type Scherm = { naam: string; user?: Fixture; view?: string; klaar: (page: Page) => Promise<void> };

const SCHERMEN: Scherm[] = [
  { naam: 'login', klaar: async (page) => { await expect(page.getByRole('button', { name: 'Inloggen' })).toBeVisible({ timeout: 15_000 }); } },
  { naam: 'chauffeur-dashboard', user: CHAUFFEUR, view: 'dashboard', klaar: async (page) => { await expect(page.getByText('Volgende dienst')).toBeVisible({ timeout: 15_000 }); } },
  { naam: 'chauffeur-rooster', user: CHAUFFEUR, view: 'rooster', klaar: async (page) => { await expect(page.getByRole('heading', { name: 'Rooster', level: 1 })).toBeVisible({ timeout: 15_000 }); } },
  { naam: 'chauffeur-verlof', user: CHAUFFEUR, view: 'verlof', klaar: async (page) => { await expect(page.getByRole('heading', { name: 'Verlof', level: 1 })).toBeVisible({ timeout: 15_000 }); } },
  { naam: 'admin-dashboard', user: ADMIN, view: 'dashboard', klaar: async (page) => { await expect(page.getByText('Open taken').first()).toBeVisible({ timeout: 15_000 }); } },
  { naam: 'admin-overzicht', user: ADMIN, view: 'werkvoorraad', klaar: async (page) => { await expect(page.getByRole('heading', { name: 'Overzicht', level: 1 })).toBeVisible({ timeout: 15_000 }); } },
  { naam: 'admin-gebruikers', user: ADMIN, view: 'gebruikers', klaar: async (page) => { await expect(page.getByRole('heading', { name: 'Gebruikers', level: 1 })).toBeVisible({ timeout: 15_000 }); } },
  // Ronde 5 (22-09): de schermen die chauffeurs het meest openen en de
  // twee brede stafschermen stonden nog buiten de scan.
  { naam: 'chauffeur-mijn-dag', user: CHAUFFEUR, view: 'mijn-dag', klaar: async (page) => { await expect(page.getByRole('button', { name: /Ritblad/ }).first()).toBeVisible({ timeout: 15_000 }); } },
  { naam: 'chauffeur-omleidingen', user: CHAUFFEUR, view: 'omleidingen', klaar: async (page) => { await expect(page.getByRole('heading', { name: 'Omleidingen', level: 1 })).toBeVisible({ timeout: 15_000 }); } },
  { naam: 'chauffeur-dienstruil', user: CHAUFFEUR, view: 'ruil-verzoeken', klaar: async (page) => { await expect(page.getByRole('heading', { name: 'Dienstruil', level: 1 })).toBeVisible({ timeout: 15_000 }); } },
  { naam: 'chauffeur-meldingen', user: CHAUFFEUR, view: 'meldingen', klaar: async (page) => { await expect(page.getByRole('heading', { name: 'Meldingen', level: 1 })).toBeVisible({ timeout: 15_000 }); } },
  { naam: 'admin-maandplanning', user: ADMIN, view: 'bezetting', klaar: async (page) => { await expect(page.getByRole('heading', { name: 'Maandplanning', level: 1 })).toBeVisible({ timeout: 15_000 }); } },
  { naam: 'admin-instellingen', user: ADMIN, view: 'instellingen', klaar: async (page) => { await expect(page.getByRole('heading', { name: 'Instellingen', level: 1 })).toBeVisible({ timeout: 15_000 }); } },
  // Filmnummers (01-10): de naslaglijst met lijntegels, filterrij en nummers.
  { naam: 'chauffeur-filmnummers', user: CHAUFFEUR, view: 'filmnummers', klaar: async (page) => { await expect(page.getByRole('list', { name: 'Bestemmingen' })).toBeVisible({ timeout: 15_000 }); } },
  // Live voertuigen (28-12): de lijst met busnummers en vertragingen.
  { naam: 'admin-live-bussen', user: ADMIN, view: 'live-bussen', klaar: async (page) => { await expect(page.getByRole('list', { name: 'Bussen' })).toBeVisible({ timeout: 15_000 }); } },
  // Mailtranche PR 3 (25-09): het mailbeheer met schakelaars, lijsten en log.
  { naam: 'admin-mails', user: ADMIN, view: 'beheer-mails', klaar: async (page) => { await expect(page.getByRole('heading', { name: 'Mails', level: 1 })).toBeVisible({ timeout: 15_000 }); } },
];

const beschrijf = (v: { id: string; impact?: string | null; help: string; nodes: { target: unknown[] }[] }) =>
  `[${v.impact}] ${v.id}: ${v.help}, ${v.nodes.length}× (bv. ${JSON.stringify(v.nodes[0]?.target)})`;

for (const scherm of SCHERMEN) {
  test(`a11y (WCAG 2.1 AA): ${scherm.naam}`, async ({ page }) => {
    if (scherm.user) await seed(page, { user: scherm.user, view: scherm.view });
    await page.goto('/');
    await scherm.klaar(page);
    // Lazy chunks, fonts en count-ups even laten landen.
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(500);

    await wachtOpAnimaties(page);
    let axe = new AxeBuilder({ page }).withTags(TAGS).disableRules(TIJDELIJK_UIT);
    for (const sel of UITGESLOTEN) axe = axe.exclude(sel);
    const resultaat = await axe.analyze();

    const blokkerend = resultaat.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    const overig = resultaat.violations.filter((v) => !blokkerend.includes(v));
    for (const v of overig) {
      test.info().annotations.push({ type: `a11y-${v.impact}`, description: beschrijf(v) });
      console.log(`  a11y ${scherm.naam} ${beschrijf(v)}`);
    }
    expect(blokkerend.map(beschrijf), `a11y-fouten (serious/critical) op ${scherm.naam}`).toEqual([]);
  });
}
