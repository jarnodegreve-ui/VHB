import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ADMIN, AXE_TAGS, seed } from './helpers';

/**
 * Dekking-grens (24-11, akkoord Jarno): de dekking stopt op de laatste dag met
 * een dienst, de grens waarop Rooster en Maandplanning al stoppen. De server
 * geeft geen dagen na die grens en zegt in `planningTot` tot wanneer er
 * planning is; het dashboard leest de grens uit datzelfde antwoord (niet uit
 * `x-planning-tot`, een ander verzoek).
 * Daarna is een dag niet "open" en ook niet "gedekt": er is geen planning.
 *
 * Draait in iPhone 13 (chromium): de naam staat in geen eigen project van
 * playwright.config.ts. De proeven zetten zelf een desktopvenster, want
 * "Deze week" bestaat pas vanaf lg. Elke proef heeft een vaste klok en eigen
 * gegevens (grens 03/01/2027, zoals productie op 24-11): niets hangt af van
 * vandaag, ook verlof, ruilen en omleidingen niet (`ZONDER_VANDAAG`).
 */
test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

const GRENS = '2027-01-03';
const iso = (d: Date) => d.toISOString().slice(0, 10);
const dagenTussen = (van: string, tot: string) => {
  const uit: string[] = [];
  for (let d = new Date(`${van}T00:00:00Z`); iso(d) <= tot; d.setUTCDate(d.getUTCDate() + 1)) uit.push(iso(d));
  return uit;
};

/** Zoals de server sinds 24-11: dagen van [van, tot] tot en met de grens, plus `planningTot`. */
const dekking = (van: string, tot: string, grens: string | null, open: Record<string, string[]>, verwacht: Record<string, number> = {}) => ({
  from: van,
  to: tot,
  days: dagenTussen(van, grens && grens < tot ? grens : tot).map((date) => {
    const missing = open[date] ?? [];
    const expected = verwacht[date] ?? 2;
    return { date, dayType: 'schooldag', expected, covered: expected - missing.length, missing, unknown: [], bron: { soort: 'basis' } };
  }),
  planningTot: grens,
});

const CONFIG = {
  services: ['2101', '2607'],
  dayTypes: [{ name: 'schooldag', services: ['2101', '2607'] }],
  weekdays: Array(7).fill('schooldag'),
  weekdayPeriods: [],
  overrides: [],
};

/** Een paar diensten tot de grens: het dashboard heeft planning (geen "begin hier"). */
const PLANNING = dagenTussen('2026-12-28', GRENS).map((date, i) => ({ id: `p${i}`, date, startTime: '06:12', endTime: '14:30', line: '2101', busNumber: '', loopnr: '4500', driverId: '42' }));

/**
 * Wat de gedeelde testgegevens rond de ECHTE datum van vandaag zetten
 * (`dayOffset` in scripts/audit-fixtures.mjs, in Node, los van de klok van de
 * pagina) en wat Vandaag, het dashboard en Openstaande diensten lezen: verlof
 * (een goedgekeurd verlof van Test Chauffeur, 20 tot 16 dagen terug), de
 * dienstruil (tegenprestatie over 3 dagen) en de omleidingen. Vast en leeg,
 * anders viel zo'n record bij een bepaalde echte datum op de dagen van deze
 * proeven (nakijker 25-11: rood als vandaag tussen 18/01 en 23/01/2027 lag).
 */
const ZONDER_VANDAAG: Record<string, unknown[]> = { '/api/leave': [], '/api/swaps': [], '/api/diversions': [] };

type Opties = { nu: string; grens: string | null; header?: boolean; open?: Record<string, string[]>; verwacht?: Record<string, number>; vasthouden?: (van: string) => Promise<void> | undefined };

async function open(page: Page, pad: string, { nu, grens, header = true, open: gaten = {}, verwacht = {}, vasthouden }: Opties) {
  await page.clock.setFixedTime(new Date(nu));
  await seed(page, {
    user: ADMIN,
    extra: (p) => (p.endsWith('/api/coverage-expectations') ? CONFIG
      : p.endsWith('/api/coverage-expectation-check') ? { afwijkingen: [] }
        : Object.entries(ZONDER_VANDAAG).find(([pad]) => p.endsWith(pad))?.[1]),
  });
  // Na de seed gezet, dus eerst aan de beurt.
  await page.route((url) => url.pathname.endsWith('/api/planning'), (route) => route.fulfill({
    status: 200, contentType: 'application/json', headers: header && grens ? { 'x-planning-tot': grens } : {}, body: JSON.stringify(PLANNING),
  }));
  await page.route((url) => url.pathname.endsWith('/api/coverage-gaps'), async (route) => {
    const url = new URL(route.request().url());
    const van = url.searchParams.get('from') ?? '';
    const tot = url.searchParams.get('to') ?? '';
    await vasthouden?.(van);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(dekking(van, tot, grens, gaten, verwacht)) });
  });
  await page.goto(pad);
}

const dezeWeek = (page: Page) => page.getByRole('list', { name: 'Dekking per dag' });
/** De kop van het paneel (OpsPanel): titel links, de korte stand rechts. */
const paneelKop = (page: Page) => page.locator('.surface-card').filter({ has: dezeWeek(page) }).last().locator('> div').first();

test.describe('Dashboard, Deze week', () => {
  test('over de grens heen (klok 30/12/2026): na 3/1 geen stip en geen telling, de open dienst blijft', async ({ page }) => {
    await open(page, '/', { nu: '2026-12-30T08:00:00+01:00', grens: GRENS, open: { '2026-12-31': ['2607'] } });
    const lijst = dezeWeek(page);
    await expect(lijst.getByRole('listitem')).toHaveCount(7, { timeout: 15_000 });
    const cellen = lijst.getByRole('listitem');
    // 30/12 tot 3/1: vier gedekt, één open; 4/1 en 5/1: geen planning.
    await expect(lijst.locator('[aria-label="gedekt"]')).toHaveCount(4);
    await expect(cellen.nth(1)).toHaveAttribute('title', /open: 2607/);
    await expect(cellen.nth(5)).toHaveAttribute('title', /geen planning/);
    await expect(cellen.nth(6)).toHaveAttribute('title', /geen planning/);
    await expect(cellen.nth(5)).toContainText('geen planning');
    await expect(cellen.nth(5).locator('[aria-label="gedekt"]')).toHaveCount(0);
    await expect(paneelKop(page)).toContainText('1 open');
    // axe op de strook. De groene stip van een gedekte dag (aria-label op een
    // kale span, aria-prohibited-attr) bestond al vóór 24-11 en valt buiten
    // deze proef; de nieuwe cellen dragen hun betekenis als tekst.
    const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).include('[aria-label="Dekking per dag"]').exclude('[aria-label="gedekt"]').analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' | ')}`)).toEqual([]);
  });

  test('alles gedekt tot de grens: de kop zegt tot wanneer, niet "alles gedekt" voor de hele week', async ({ page }) => {
    await open(page, '/', { nu: '2026-12-30T08:00:00+01:00', grens: GRENS });
    await expect(dezeWeek(page).getByRole('listitem')).toHaveCount(7, { timeout: 15_000 });
    await expect(dezeWeek(page).locator('[aria-label="gedekt"]')).toHaveCount(5);
    await expect(paneelKop(page)).toContainText(/alles gedekt t\/m \S+ 3 jan/);
  });

  test('een week helemaal na de grens (klok 10/01/2027): zeven dagen zonder planning, geen "nog geen verwachte diensten"', async ({ page }) => {
    await open(page, '/', { nu: '2027-01-10T08:00:00+01:00', grens: GRENS });
    const lijst = dezeWeek(page);
    await expect(lijst.getByRole('listitem')).toHaveCount(7, { timeout: 15_000 });
    await expect(lijst.locator('[aria-label="gedekt"]')).toHaveCount(0);
    for (let i = 0; i < 7; i += 1) await expect(lijst.getByRole('listitem').nth(i)).toHaveAttribute('title', /geen planning/);
    await expect(paneelKop(page)).toContainText('geen planning');
    await expect(page.getByText('Nog geen verwachte diensten')).toHaveCount(0);
  });

  // De grens komt uit het antwoord van de dekking zelf, niet uit x-planning-tot
  // (tegenlezing 24-11: een ander verzoek, dat de grens kan missen of een
  // oudere kan dragen terwijl de dagen al afgekapt zijn).
  test('zonder x-planning-tot, met planningTot in de dekking: de week na de grens blijft "geen planning"', async ({ page }) => {
    await open(page, '/', { nu: '2027-01-10T08:00:00+01:00', grens: GRENS, header: false });
    const lijst = dezeWeek(page);
    await expect(lijst.getByRole('listitem')).toHaveCount(7, { timeout: 15_000 });
    for (let i = 0; i < 7; i += 1) await expect(lijst.getByRole('listitem').nth(i)).toHaveAttribute('title', /geen planning/);
    await expect(paneelKop(page)).toContainText('geen planning');
    await expect(page.getByText('Nog geen verwachte diensten')).toHaveCount(0);
  });

  test('zonder x-planning-tot, met planningTot in de dekking: over de grens heen zeven cellen, "alles gedekt t/m"', async ({ page }) => {
    await open(page, '/', { nu: '2026-12-30T08:00:00+01:00', grens: GRENS, header: false });
    const lijst = dezeWeek(page);
    await expect(lijst.getByRole('listitem')).toHaveCount(7, { timeout: 15_000 });
    await expect(lijst.locator('[aria-label="gedekt"]')).toHaveCount(5);
    await expect(lijst.getByRole('listitem').nth(5)).toHaveAttribute('title', /geen planning/);
    await expect(paneelKop(page)).toContainText(/alles gedekt t\/m \S+ 3 jan/);
  });

  test('de laatste dag vóór de grens heeft geen verwachte diensten (zondag 3/1): de strook blijft, geen "nog geen verwachte diensten"', async ({ page }) => {
    await open(page, '/', { nu: '2027-01-03T08:00:00+01:00', grens: GRENS, verwacht: { [GRENS]: 0 } });
    const lijst = dezeWeek(page);
    await expect(lijst.getByRole('listitem')).toHaveCount(7, { timeout: 15_000 });
    for (let i = 1; i < 7; i += 1) await expect(lijst.getByRole('listitem').nth(i)).toHaveAttribute('title', /geen planning/);
    await expect(page.getByText('Nog geen verwachte diensten')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Verwachte diensten instellen' })).toHaveCount(0);
    // Niets verwacht tot de grens: ook geen "alles gedekt".
    await expect(paneelKop(page)).not.toContainText('gedekt');
    await expect(paneelKop(page)).not.toContainText('geen planning');
  });

  test('zonder grens van de server: zoals vroeger', async ({ page }) => {
    await open(page, '/', { nu: '2026-12-30T08:00:00+01:00', grens: null, open: { '2026-12-31': ['2607'] } });
    const lijst = dezeWeek(page);
    await expect(lijst.getByRole('listitem')).toHaveCount(7, { timeout: 15_000 });
    await expect(lijst.locator('[aria-label="gedekt"]')).toHaveCount(6);
    await expect(lijst.getByText('geen planning')).toHaveCount(0);
    await expect(paneelKop(page)).toContainText('1 open');
  });
});

// Vandaag leest dezelfde dekking als "Deze week" (tegenlezing 24-11): een dag na
// de grens krijgt geen rij van de server, en las dan als "Alles geregeld".
test.describe('Vandaag', () => {
  test('maandag 4/1 na de grens (klok 30/12/2026): "Geen planning", geen "Alles geregeld" of "Niets te melden", een streepje in de strook', async ({ page }) => {
    await open(page, '/vandaag/2027-01-04', { nu: '2026-12-30T08:00:00+01:00', grens: GRENS, open: { '2027-01-02': ['2607'] } });
    await expect(page.getByRole('heading', { level: 1, name: 'Maandag' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Geen planning voor maandag/)).toBeVisible();
    await expect(page.getByText(/Alles geregeld/)).toHaveCount(0);
    await expect(page.getByText(/Niets te melden/)).toHaveCount(0);
    await expect(page.getByText('Elke verwachte dienst heeft een chauffeur.')).toHaveCount(0);
    await expect(page.getByText('De planning loopt tot en met 03/01/2027.')).toBeVisible();
    const strook = page.getByRole('group', { name: 'Dag kiezen' });
    await expect(strook.getByRole('button')).toHaveCount(7);
    // 30/12 tot 3/1 zoals vroeger (2/1 één open dienst), 4/1 en 5/1 geen planning.
    await expect(strook.getByRole('button').nth(3)).toHaveAccessibleName(/: 1 punt vraagt een beslissing$/);
    await expect(strook.getByRole('button').nth(4)).toHaveAccessibleName(/: niets te beslissen$/);
    for (const i of [5, 6]) {
      await expect(strook.getByRole('button').nth(i)).toHaveAccessibleName(/: geen planning$/);
      await expect(strook.getByRole('button').nth(i).locator('[data-teller]')).toHaveAttribute('data-teller', '–');
    }
    await expect(strook.getByRole('button').nth(4).locator('[data-teller]')).toHaveAttribute('data-teller', '0');
  });

  test('zonder grens in de dekking: zoals vroeger', async ({ page }) => {
    await open(page, '/vandaag/2027-01-04', { nu: '2026-12-30T08:00:00+01:00', grens: null });
    await expect(page.getByRole('heading', { level: 1, name: 'Maandag' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Geen planning/)).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Dag kiezen' }).getByRole('button').nth(5)).toHaveAccessibleName(/: (niets te beslissen|\d+ punt)/);
  });
});

test.describe('Openstaande diensten', () => {
  const NU = '2026-12-30T08:00:00+01:00';
  const titel = (page: Page) => page.getByRole('heading', { name: 'Openstaande diensten', level: 1 });
  const regel = (page: Page) => page.getByText('De planning loopt tot en met 03/01/2027.');

  test('januari 2027: de open diensten tot de grens, plus de regel', async ({ page }) => {
    await open(page, '/openstaande-diensten/2027-01', { nu: NU, grens: GRENS, open: { '2027-01-02': ['2607'] } });
    await expect(titel(page)).toBeVisible({ timeout: 15_000 });
    await expect(regel(page)).toBeVisible();
    await expect(page.getByText('1 niet-ingevulde dienst deze maand')).toBeVisible();
    await expect(page.getByText(/Nog geen planning/)).toHaveCount(0);
  });

  test('januari 2027 zonder open dienst tot de grens: de lege staat spreekt alleen over de dagen t/m 03/01', async ({ page }) => {
    await open(page, '/openstaande-diensten/2027-01', { nu: NU, grens: GRENS });
    await expect(titel(page)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Geen openstaande diensten t/m 03/01/2027.')).toBeVisible();
    await expect(page.getByText('Alle verwachte diensten t/m 03/01/2027 zijn ingevuld.')).toBeVisible();
    // Ook de kopregel boven de lijst: nergens de onbegrensde zin.
    await expect(page.getByText('Alle verwachte diensten zijn ingevuld')).toHaveCount(0);
    await expect(page.getByText(/Geen openstaande diensten in januari/)).toHaveCount(0);
    await expect(regel(page)).toBeVisible();
  });

  test('februari 2027: geen planning voor die maand, nooit "alle verwachte diensten zijn ingevuld"', async ({ page }) => {
    await open(page, '/openstaande-diensten/2027-02', { nu: NU, grens: GRENS });
    await expect(titel(page)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Nog geen planning voor februari 2027.')).toBeVisible();
    await expect(regel(page)).toBeVisible();
    await expect(page.getByText('Alle verwachte diensten zijn ingevuld')).toHaveCount(0);
    await expect(page.getByText(/Geen openstaande diensten/)).toHaveCount(0);
  });

  test('naar de volgende maand: de regel van januari blijft niet staan terwijl februari laadt', async ({ page }) => {
    let laatGaan!: () => void;
    const februari = new Promise<void>((r) => { laatGaan = r; });
    await open(page, '/openstaande-diensten/2027-01', {
      nu: NU, grens: GRENS, open: { '2027-01-02': ['2607'] },
      vasthouden: (van) => (van.startsWith('2027-02') ? februari : undefined),
    });
    await expect(regel(page)).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Volgende maand' }).click();
    await expect(page.getByText('Februari 2027', { exact: true })).toBeVisible();
    await expect(regel(page)).toHaveCount(0);
    await expect(page.getByText(/niet-ingevulde/)).toHaveCount(0);
    laatGaan();
    await expect(page.getByText('Nog geen planning voor februari 2027.')).toBeVisible();
    await expect(regel(page)).toBeVisible();
  });
});

/**
 * Lijsten uit de planning (Instellen, 29-11): de server telt sinds #851 alleen
 * de dagen t/m de grens. Het scherm zegt dat ("Geteld t/m"), geeft bij een
 * maand helemaal na de grens de juiste reden voor een leeg voorstel, en een
 * voorstel dat pas binnenkomt na een maandwissel komt niet onder de nieuwe
 * maand te staan.
 */
test.describe('Openstaande diensten, lijsten uit de planning', () => {
  const NU = '2026-12-30T08:00:00+01:00';
  const VOORSTEL = { dayType: 'schooldag', dagen: 2, codes: [{ code: '2101', dagen: 2 }, { code: '2607', dagen: 2 }] };

  async function metVoorstel(page: Page, pad: string, antwoord: (van: string) => Promise<unknown>) {
    await open(page, pad, { nu: NU, grens: GRENS });
    // Na de seed gezet (de laatste route wint), vóór de eerste klik.
    await page.route((url) => url.pathname.endsWith('/api/coverage-expectations/voorstel'), async (route) => {
      const van = new URL(route.request().url()).searchParams.get('from') ?? '';
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(await antwoord(van)) });
    });
    await page.getByRole('button', { name: 'Instellen' }).click();
    await page.getByRole('button', { name: /Lijsten uit de planning/ }).click();
  }
  const haalOp = (page: Page, maand: string) => page.getByRole('button', { name: `Haal voorstel op (${maand})` });

  test('januari 2027 loopt over de grens: het voorstel zegt tot wanneer het telde', async ({ page }) => {
    await metVoorstel(page, '/openstaande-diensten/2027-01', async (van) => ({ from: van, dagen: 3, voorstellen: [VOORSTEL] }));
    await haalOp(page, 'januari 2027').click();
    await expect(page.getByText('2101 · 2607')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Geteld t/m 03/01/2027.')).toBeVisible();
  });

  test('februari 2027 helemaal na de grens: een leeg voorstel noemt de echte reden', async ({ page }) => {
    await metVoorstel(page, '/openstaande-diensten/2027-02', async (van) => ({ from: van, dagen: 0, voorstellen: [] }));
    await haalOp(page, 'februari 2027').click();
    await expect(page.getByText('Nog geen planning voor februari 2027. De planning loopt tot en met 03/01/2027.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/te weinig dagen per dag-type/)).toHaveCount(0);
    await expect(page.getByText(/^Geteld t\/m/)).toHaveCount(0);
  });

  test('december 2026 binnen de planning: geen "Geteld t/m", de gewone reden bij een leeg voorstel', async ({ page }) => {
    await metVoorstel(page, '/openstaande-diensten/2026-12', async (van) => ({ from: van, dagen: 31, voorstellen: [] }));
    await haalOp(page, 'december 2026').click();
    await expect(page.getByText('Geen voorstel mogelijk, te weinig dagen per dag-type in deze maand.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/^Geteld t\/m/)).toHaveCount(0);
  });

  test('een voorstel dat pas na de maandwissel binnenkomt, komt niet onder de nieuwe maand', async ({ page }) => {
    let laatGaan!: () => void;
    const december = new Promise<void>((r) => { laatGaan = r; });
    let decemberGevraagd!: () => void;
    const gevraagd = new Promise<void>((r) => { decemberGevraagd = r; });
    await metVoorstel(page, '/openstaande-diensten/2026-12', async (van) => {
      if (van.startsWith('2026-12')) { decemberGevraagd(); await december; }
      return { from: van, dagen: 31, voorstellen: [VOORSTEL] };
    });
    await haalOp(page, 'december 2026').click();
    await gevraagd;
    await page.getByRole('button', { name: 'Volgende maand' }).click();
    // De knop van januari is meteen bruikbaar, niet "Berekenen…" van december.
    await expect(haalOp(page, 'januari 2027')).toBeEnabled({ timeout: 15_000 });
    const antwoord = page.waitForResponse((r) => r.url().includes('/api/coverage-expectations/voorstel'));
    laatGaan();
    await antwoord;
    // Even laten landen: een laat antwoord dat toch meetelde, staat er na één beeld.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await expect(page.getByText('2101 · 2607')).toHaveCount(0);
    await expect(haalOp(page, 'januari 2027')).toBeEnabled();
  });
});
