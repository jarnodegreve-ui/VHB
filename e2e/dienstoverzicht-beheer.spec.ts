import { test, expect, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import * as XLSX from 'xlsx';
import { ADMIN, AXE_TAGS, CHAUFFEUR, seed, wachtOpAnimaties } from './helpers';
import { TECHNIEKER } from '../scripts/audit-fixtures.mjs';
import { logIn, zonderSessie } from './deeplinkHulp';

/**
 * 3D.2 (23-09): één Dienstoverzicht op /beheer/dienstoverzicht voor planner
 * en admin. Fixtures (scripts/audit-fixtures.mjs): diensten 1 = 2101,
 * 2 = 2607, 3 = 2515 (drie delen, loop 4515).
 *
 * - oude paden (/dienstoverzicht, ook met record en query) gaan naar het
 *   nieuwe adres; een recordlink overleeft refresh en login;
 * - een verdwenen dienst geeft de nette 3C-melding, een chauffeur of
 *   technieker komt er niet (ook niet via een recordlink);
 * - het detailpaneel sluiten laat zoekterm en sortering staan, terug sluit het;
 * - rechten per rol in de UI; verwijderen wacht op de server (geen
 *   optimistische rij-verwijdering) en een mislukking laat de rij staan.
 */

const PLANNER = { id: '7', name: 'Pieter Planner', role: 'planner', employeeId: 'VHB-000007', email: 'pieter@vhb.be', isActive: true };
const pad = (page: Page) => new URL(page.url()).pathname;
const kop = (page: Page) => page.getByRole('heading', { name: 'Dienstoverzicht', level: 1 });
const paneel = (page: Page, nummer: string) => page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: `Dienst ${nummer}`, exact: true }) });
const zoekveld = (page: Page) => page.getByRole('searchbox', { name: 'Zoek dienst of loopnummer…' });
const zichtbaar = (page: Page, tekst: string) => page.getByText(tekst, { exact: true }).filter({ visible: true });
const desktop = (naam: string) => naam === 'Desktop (chromium)';

async function openScherm(page: Page, user: Record<string, unknown>, url = '/beheer/dienstoverzicht') {
  await seed(page, { user, view: 'dienstoverzicht' });
  await page.goto(url);
  await expect(kop(page)).toBeVisible({ timeout: 15_000 });
}

/** Houdt de volgende POST /api/services vast tot `antwoord` gezet is. */
async function houdOpslaanVast(page: Page) {
  let geef!: (r: { status: number; body: unknown }) => void;
  const antwoord = new Promise<{ status: number; body: unknown }>((r) => { geef = r; });
  let gevraagd!: () => void;
  const aangevraagd = new Promise<void>((r) => { gevraagd = r; });
  await page.route('**/api/services', async (route: Route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    gevraagd();
    const { status, body } = await antwoord;
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return { aangevraagd, geef };
}

test.describe('adres en recordlinks', () => {
  test('/dienstoverzicht gaat naar /beheer/dienstoverzicht', async ({ page }) => {
    await openScherm(page, ADMIN, '/dienstoverzicht');
    expect(pad(page)).toBe('/beheer/dienstoverzicht');
  });

  test('oude recordlink met query gaat naar de nieuwe recordlink en opent die dienst', async ({ page }) => {
    await openScherm(page, ADMIN, '/dienstoverzicht/3?bron=mail#x');
    const u = new URL(page.url());
    expect(u.pathname + u.search + u.hash).toBe('/beheer/dienstoverzicht/3?bron=mail#x');
    await expect(paneel(page, '2515')).toBeVisible();
  });

  test('refresh op een concrete dienst houdt het paneel met haar gegevens open', async ({ page }) => {
    await openScherm(page, ADMIN, '/beheer/dienstoverzicht/3');
    await expect(paneel(page, '2515')).toBeVisible();
    await page.reload();
    await expect(paneel(page, '2515')).toBeVisible();
    expect(pad(page)).toBe('/beheer/dienstoverzicht/3');
    await expect(paneel(page, '2515').getByLabel('Loopnummer (deel 3)', { exact: true })).toHaveValue('4515');
    await expect(paneel(page, '2515').getByLabel('Eindtijd (deel 3)', { exact: true })).toHaveValue('25:10');
  });

  test('link zonder sessie: na het inloggen dezelfde dienst', async ({ page }) => {
    await zonderSessie(page, ADMIN);
    await page.goto('/beheer/dienstoverzicht/3');
    await expect(page.getByRole('button', { name: 'Inloggen' })).toBeVisible();
    expect(pad(page)).toBe('/beheer/dienstoverzicht/3');
    await logIn(page);
    await expect(paneel(page, '2515')).toBeVisible({ timeout: 15_000 });
    expect(pad(page)).toBe('/beheer/dienstoverzicht/3');
  });

  test('oude link zonder sessie: na het inloggen dezelfde dienst op het nieuwe adres', async ({ page }) => {
    await zonderSessie(page, ADMIN);
    await page.goto('/dienstoverzicht/3');
    await expect(page.getByRole('button', { name: 'Inloggen' })).toBeVisible();
    await logIn(page);
    await expect(paneel(page, '2515')).toBeVisible({ timeout: 15_000 });
    expect(pad(page)).toBe('/beheer/dienstoverzicht/3');
  });

  test('verdwenen dienst: nette melding, geen paneel, Sluiten laat de lijst staan', async ({ page }) => {
    await openScherm(page, ADMIN, '/beheer/dienstoverzicht/bestaat-niet');
    await expect(page.getByText('Deze dienst is niet beschikbaar')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('status').filter({ hasText: 'niet beschikbaar' }).getByRole('button', { name: 'Sluiten' }).click();
    await expect(page.getByText('Deze dienst is niet beschikbaar')).toHaveCount(0);
    expect(pad(page)).toBe('/beheer/dienstoverzicht');
    await expect(zichtbaar(page, '2515').first()).toBeVisible();
  });

  for (const [naam, user] of [['chauffeur', CHAUFFEUR], ['technieker', TECHNIEKER]] as const) {
    test(`${naam}: een recordlink omzeilt de rolgrens niet en haalt geen diensten op`, async ({ page }) => {
      let dienstenGevraagd = false;
      page.on('request', (r) => { if (new URL(r.url()).pathname === '/api/services') dienstenGevraagd = true; });
      await seed(page, { user });
      await page.goto('/beheer/dienstoverzicht/3');
      await expect.poll(() => pad(page)).toBe('/');
      await expect(page.getByText('Dit scherm is niet beschikbaar voor jouw rol')).toBeVisible();
      await expect(kop(page)).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(dienstenGevraagd).toBe(false);
    });
  }
});

test.describe('paneel en navigatie', () => {
  test('sluiten laat zoekterm en sortering staan en haalt het id uit de URL', async ({ page }, info) => {
    test.skip(!desktop(info.project.name), 'kolomsortering = tabel = desktop');
    await openScherm(page, ADMIN);
    const tabel = page.getByRole('table', { name: 'Diensten' });
    await tabel.getByRole('button', { name: /Deel 1/ }).click();
    await tabel.getByRole('button', { name: /Deel 1/ }).click();
    await zoekveld(page).fill('45');
    await tabel.getByRole('button', { name: 'Dienst 2515 openen' }).click();
    await expect(paneel(page, '2515')).toBeVisible();
    expect(pad(page)).toBe('/beheer/dienstoverzicht/3');
    await paneel(page, '2515').getByRole('button', { name: 'Annuleren' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(pad(page)).toBe('/beheer/dienstoverzicht');
    await expect(zoekveld(page)).toHaveValue('45');
    await expect(tabel.getByRole('columnheader', { name: /Deel 1/ })).toHaveAttribute('aria-sort', 'descending');
    await expect.poll(() => tabel.locator('tbody tr td:first-child').allTextContents()).toEqual(['2607', '2515', '2101']);
  });

  test('terug sluit het paneel en blijft op het Dienstoverzicht; vooruit opent de dienst opnieuw', async ({ page }) => {
    await openScherm(page, ADMIN);
    await page.getByRole('button', { name: 'Dienst 2515 openen' }).filter({ visible: true }).click();
    await expect(paneel(page, '2515')).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(() => pad(page)).toBe('/beheer/dienstoverzicht');
    await expect(kop(page)).toBeVisible();
    await page.goForward();
    await expect(paneel(page, '2515')).toBeVisible();
    await expect.poll(() => pad(page)).toBe('/beheer/dienstoverzicht/3');
  });

  test('bewerken slaat op en sluit pas na een geslaagd antwoord', async ({ page }) => {
    await openScherm(page, ADMIN, '/beheer/dienstoverzicht/3');
    const p = paneel(page, '2515');
    await p.getByLabel('Loopnummer (deel 3)', { exact: true }).fill('4516');
    const opslaan = await houdOpslaanVast(page);
    await p.getByRole('button', { name: 'Dienst bijwerken' }).click();
    await opslaan.aangevraagd;
    await expect(p).toBeVisible();
    opslaan.geef({ status: 200, body: { ok: true } });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(pad(page)).toBe('/beheer/dienstoverzicht');
    await expect(zichtbaar(page, 'Deel 3 · loop 4516').or(zichtbaar(page, '4516')).first()).toBeVisible();
  });
});

test.describe('afwijkingen per dagtype (10-10)', () => {
  test('een afwijking toevoegen: dagtype kiezen, deel 2 aanpassen, opslaan stuurt varianten mee en de tabel toont de chip', async ({ page }) => {
    await openScherm(page, ADMIN, '/beheer/dienstoverzicht/3');
    const p = paneel(page, '2515');
    await p.getByRole('button', { name: 'Afwijking toevoegen' }).click();
    const blok = p.getByRole('group', { name: 'Afwijking 1' });
    await expect(blok).toBeVisible();
    // Vooraf gevuld met de gewone tijden van de dienst.
    await expect(blok.getByLabel('Starttijd (deel 1)', { exact: true })).toHaveValue('07:08');
    // Zonder dagtype weigert het formulier, met de fout bij de keuzelijst.
    await p.getByRole('button', { name: 'Dienst bijwerken' }).click();
    await expect(blok.getByRole('alert')).toHaveText(/minstens één dagtype/);
    await blok.getByRole('button', { name: 'Woensdag schooldag', exact: true }).click();
    await expect(blok.getByRole('button', { name: 'Woensdag schooldag', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(blok.getByRole('alert')).toHaveCount(0);
    // Zonder dubbelpunt, zoals op het iPhone-cijferklavier: wordt 12:00 en 14:00.
    await blok.getByLabel('Starttijd (deel 2)', { exact: true }).fill('1200');
    await blok.getByLabel('Eindtijd (deel 2)', { exact: true }).fill('1400');
    const opslaan = await houdOpslaanVast(page);
    const verzoek = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/services' && r.method() === 'POST');
    await p.getByRole('button', { name: 'Dienst bijwerken' }).click();
    const body = (await verzoek).postDataJSON() as Array<Record<string, unknown>>;
    const dienst = body.find((d) => d.serviceNumber === '2515')!;
    expect(dienst.varianten).toEqual([{ dagtypes: ['23'], startTime: '07:08', endTime: '08:34', loopnr: '4505', startTime2: '12:00', endTime2: '14:00', loopnr2: '4510', startTime3: '24:10', endTime3: '25:10', loopnr3: '4515' }]);
    opslaan.geef({ status: 200, body: { ok: true } });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // Tabel (breed): de chip met de volledige tekst als title; kaart (smal): uitgeschreven onder "Anders op".
    await expect(page.getByTitle(/^Woensdag schooldag: 07:08–08:34/).or(page.getByText(/^wo · 07:08–08:34/)).filter({ visible: true }).first()).toBeVisible();
  });

  test('een tweede afwijking kan hetzelfde dagtype niet kiezen; verwijderen geeft het weer vrij', async ({ page }) => {
    await openScherm(page, ADMIN, '/beheer/dienstoverzicht/3');
    const p = paneel(page, '2515');
    await p.getByRole('button', { name: 'Afwijking toevoegen' }).click();
    await p.getByRole('group', { name: 'Afwijking 1' }).getByRole('button', { name: 'Woensdag schooldag', exact: true }).click();
    await p.getByRole('button', { name: 'Afwijking toevoegen' }).click();
    const tweede = p.getByRole('group', { name: 'Afwijking 2' });
    // Het nieuwe blok krijgt de focus (en staat dus in beeld), en de bezette chip zegt waarom.
    await expect(tweede.getByRole('button', { name: 'Maandag schooldag', exact: true })).toBeFocused();
    await expect(tweede.getByRole('button', { name: 'Woensdag schooldag, al in afwijking 1', exact: true })).toBeDisabled();
    await expect(tweede.getByText('Grijze dagtypes staan al in een andere afwijking.')).toBeVisible();
    await expect(tweede.getByRole('button', { name: 'Donderdag schooldag', exact: true })).toBeEnabled();
    // Feestdag en juli-augustus zijn niet kiesbaar (een feestdag rijdt de zondagregeling); examen wel (dagtypekalender 11-10).
    await expect(tweede.getByRole('button', { name: 'Feestdag', exact: true })).toHaveCount(0);
    await expect(tweede.getByRole('button', { name: 'Maandag juli-augustus', exact: true })).toHaveCount(0);
    await expect(tweede.getByRole('button', { name: 'Maandag examen', exact: true })).toBeEnabled();
    await p.getByRole('button', { name: 'Afwijking 1 verwijderen' }).click();
    await expect(p.getByRole('group', { name: 'Afwijking 2' })).toHaveCount(0);
    await expect(p.getByRole('group', { name: 'Afwijking 1' }).getByRole('button', { name: 'Woensdag schooldag', exact: true })).toBeEnabled();
  });
});

test.describe('rechten per rol', () => {
  test('planner: Nieuwe dienst, Bewerken en geschiedenis; geen Excel-import en geen Verwijderen', async ({ page }) => {
    await openScherm(page, PLANNER);
    await expect(page.getByRole('button', { name: 'Nieuwe dienst' })).toBeVisible();
    await page.getByRole('button', { name: 'Meer acties' }).click();
    await expect(page.getByRole('menuitem', { name: 'CSV downloaden' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Excel importeren' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Acties voor dienst 2515' }).filter({ visible: true }).click();
    await expect(page.getByRole('menuitem', { name: 'Bewerken' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Wijzigingsgeschiedenis' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Verwijderen' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menuitem')).toHaveCount(0);
    await page.getByRole('button', { name: 'Dienst 2515 openen' }).filter({ visible: true }).click();
    await expect(paneel(page, '2515')).toBeVisible();
    await expect(paneel(page, '2515').getByRole('button', { name: 'Wijzigingsgeschiedenis' })).toBeVisible();
    await expect(paneel(page, '2515').getByRole('button', { name: /verwijderen/i })).toHaveCount(0);
  });

  test('admin: ook Excel importeren en Verwijderen', async ({ page }) => {
    await openScherm(page, ADMIN);
    await page.getByRole('button', { name: 'Meer acties' }).click();
    await expect(page.getByRole('menuitem', { name: 'Excel importeren' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Acties voor dienst 2515' }).filter({ visible: true }).click();
    await expect(page.getByRole('menuitem', { name: 'Verwijderen' })).toBeVisible();
  });
});

test.describe('verwijderen (admin, server-confirmed)', () => {
  test('de rij blijft zichtbaar tot de server bevestigt, daarna is ze weg', async ({ page }) => {
    await openScherm(page, ADMIN);
    await page.getByRole('button', { name: 'Acties voor dienst 2515' }).filter({ visible: true }).click();
    await page.getByRole('menuitem', { name: 'Verwijderen' }).click();
    const dialoog = page.getByRole('dialog', { name: 'Dienst 2515 verwijderen' });
    await expect(dialoog).toBeVisible();
    const opslaan = await houdOpslaanVast(page);
    await dialoog.getByRole('button', { name: 'Verwijderen' }).click();
    await opslaan.aangevraagd;
    await expect(dialoog.getByRole('button', { name: 'Verwijderen' })).toHaveAttribute('aria-busy', 'true');
    await expect(zichtbaar(page, '2515').first()).toBeVisible();
    opslaan.geef({ status: 200, body: { ok: true } });
    await expect(dialoog).toHaveCount(0);
    await expect(zichtbaar(page, '2515')).toHaveCount(0);
    await expect(zichtbaar(page, '2101').first()).toBeVisible();
  });

  test('mislukt verwijderen: de dienst blijft staan en de melding noemt welke en waarom', async ({ page }) => {
    await openScherm(page, ADMIN, '/beheer/dienstoverzicht/3');
    await paneel(page, '2515').getByRole('button', { name: 'Dienst 2515 verwijderen' }).click();
    const dialoog = page.getByRole('dialog', { name: 'Dienst 2515 verwijderen' });
    const opslaan = await houdOpslaanVast(page);
    await dialoog.getByRole('button', { name: 'Verwijderen' }).click();
    await opslaan.aangevraagd;
    opslaan.geef({ status: 403, body: { error: 'Diensten verwijderen is alleen beschikbaar voor admins.' } });
    await expect(page.getByText(/Verwijderen van dienst 2515/).first()).toBeVisible();
    await expect(page.getByText(/alleen beschikbaar voor admins/).first()).toBeVisible();
    await expect(page.getByText(/geen rechten/).first()).toBeVisible();
    // Het paneel en de rij blijven: niets is weg zonder bevestiging van de server.
    await expect(paneel(page, '2515')).toBeVisible();
    expect(pad(page)).toBe('/beheer/dienstoverzicht/3');
    await paneel(page, '2515').getByRole('button', { name: 'Annuleren' }).click();
    await expect(zichtbaar(page, '2515').first()).toBeVisible();
  });
});

test.describe('Excel-import (admin)', () => {
  test('begon er intussen een nieuwe dienstregeling, dan staat er wat er is en blijft de lijst staan', async ({ page }) => {
    const versie = { naam: null, opmerking: null, createdAt: '', createdBy: null, aantalDiensten: 3, geldigTot: null };
    await seed(page, { user: ADMIN, view: 'dienstoverzicht', extra: (p) => (p.endsWith('/api/dienstregelingen') ? { vandaag: '2026-12-31', versies: [
      { ...versie, id: 'v1', geldigVanaf: '2026-11-14', status: 'huidig' }, { ...versie, id: 'v2', geldigVanaf: '2027-01-01', status: 'toekomstig' },
    ] } : undefined) });
    await page.goto('/beheer/dienstoverzicht');
    await expect(page.getByRole('button', { name: 'Vanaf 14/11/2026', exact: true })).toBeVisible({ timeout: 15_000 });
    const boek = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(boek, XLSX.utils.json_to_sheet([{ Dienst: '9001', Start: '06:00', Eind: '14:00' }]), 'Blad1');
    await page.locator('input[type="file"][accept=".xlsx, .xls"]').setInputFiles({ name: 'diensten.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: XLSX.write(boek, { type: 'buffer', bookType: 'xlsx' }) });
    const vraag = page.getByRole('dialog', { name: 'Diensten importeren' });
    await expect(vraag).toContainText('Er zijn 1 diensten gevonden.');
    const opslaan = await houdOpslaanVast(page);
    const verzoek = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/services' && r.method() === 'POST');
    await vraag.getByRole('button', { name: 'Importeren' }).click();
    const koppen = (await verzoek).headers();
    expect([koppen['x-bulk-replace'], koppen['x-dienstregeling']]).toEqual(['1', 'v1']);
    opslaan.geef({ status: 409, body: { error: 'De dienstregeling is intussen gewijzigd', details: 'Intussen geldt een andere dienstregeling dan die op je scherm. Er is niets bewaard. Vernieuw de pagina en probeer het opnieuw.', conflict: 'dienstregeling' } });
    await expect(page.getByText('Opslaan van diensten is mislukt. Intussen geldt een andere dienstregeling dan die op je scherm. Er is niets bewaard. Vernieuw de pagina en probeer het opnieuw.').first()).toBeVisible();
    await expect(vraag).toHaveCount(0);
    await expect(zichtbaar(page, '2101').first()).toBeVisible();
    await expect(zichtbaar(page, '9001')).toHaveCount(0);
  });
});

test('gaat een nieuwe versie vandaag al in, dan hoort de eerste import daarna meteen bij die versie', async ({ page }) => {
  const versie = { naam: null, opmerking: null, createdAt: '', createdBy: null, aantalDiensten: 1, geldigTot: null };
  const nu = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' });
  const oud = { ...versie, id: 'v1', geldigVanaf: '2026-01-01', status: 'huidig' }, nieuw = { ...versie, id: 'v2', geldigVanaf: nu, status: 'huidig' };
  let begonnen = false;
  const bewaard: Array<Record<string, string>> = [];
  await seed(page, { user: ADMIN, view: 'dienstoverzicht' });
  const json = (route: Route, body: unknown, headers = {}) => route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(body) });
  await page.route('**/api/dienstregelingen', (route) => {
    if (route.request().method() === 'POST') { begonnen = true; return json(route, nieuw); }
    return json(route, { vandaag: nu, versies: begonnen ? [{ ...oud, status: 'verlopen' }, nieuw] : [oud] });
  });
  await page.route('**/api/services', (route) => {
    if (route.request().method() === 'POST') { bewaard.push(route.request().headers()); return json(route, { success: true }); }
    const nummer = begonnen ? '7108' : '2101';
    return json(route, [{ id: nummer, serviceNumber: nummer, startTime: '05:00', endTime: '13:00' }], { 'x-collection-revision': begonnen ? 'rev-v2' : 'rev-v1' });
  });
  await page.goto('/beheer/dienstoverzicht');
  await expect(zichtbaar(page, '2101').first()).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Nieuwe versie' }).click();
  const venster = page.getByRole('dialog', { name: 'Nieuwe versie van de dienstregeling' });
  await venster.locator('#versie-datum').fill(nu.split('-').reverse().join('/'));
  await venster.locator('#versie-datum').blur();
  await venster.getByRole('button', { name: 'Versie aanmaken' }).click();
  await expect(zichtbaar(page, '7108').first()).toBeVisible();
  await expect(zichtbaar(page, '2101')).toHaveCount(0);

  const boek = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(boek, XLSX.utils.json_to_sheet([{ Dienst: '9001', Start: '06:00', Eind: '14:00' }]), 'Blad1');
  await page.locator('input[type="file"][accept=".xlsx, .xls"]').setInputFiles({ name: 'diensten.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: XLSX.write(boek, { type: 'buffer', bookType: 'xlsx' }) });
  await page.getByRole('dialog', { name: 'Diensten importeren' }).getByRole('button', { name: 'Importeren' }).click();
  await expect.poll(() => bewaard.map((h) => [h['x-bulk-replace'], h['x-dienstregeling'], h['x-collection-revision']])).toEqual([['1', 'v2', 'rev-v2']]);
});

test.describe('toegankelijkheid', () => {
  for (const thema of ['light', 'dark'] as const) {
    test(`lijst en open detailpaneel (${thema}): geen ernstige axe-bevindingen, geen overloop`, async ({ page }) => {
      await seed(page, { user: ADMIN, view: 'dienstoverzicht', thema });
      await page.goto('/beheer/dienstoverzicht/3');
      await expect(paneel(page, '2515')).toBeVisible({ timeout: 15_000 });
      await page.waitForTimeout(400);
      await wachtOpAnimaties(page);
      const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      const blokkerend = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(blokkerend.map((v) => `${v.id}: ${JSON.stringify(v.nodes[0]?.target)}`)).toEqual([]);
      const overloop = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overloop).toBeLessThanOrEqual(0);
    });
  }
});
