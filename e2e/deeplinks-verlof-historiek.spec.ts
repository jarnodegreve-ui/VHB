import { test, expect, type Page } from '@playwright/test';
import { ADMIN, CHAUFFEUR, gaIntern, seed, type Fixture } from './helpers';
import type { LeaveRequest } from '../src/types';
import { TECHNIEKER } from '../scripts/audit-fixtures.mjs';

const PLANNER: Fixture = { id: '7', name: 'Test Planning', role: 'planner', employeeId: 'VHB-000007', email: 'planner@example.test', isActive: true };
const historiek = (page: Page) => page.getByRole('list', { name: 'Historiek', exact: true });
const filter = (page: Page) => page.getByRole('combobox', { name: 'Historiek van' });
const rijen = (page: Page) => historiek(page).getByRole('listitem');
const ouder = (page: Page) => page.getByRole('button', { name: /^Toon \d+ oudere/ });
const kop = (page: Page) => page.getByRole('heading', { level: 1, name: 'Verlof', exact: true });

function aanvraag(id: string, startDate: string, status: LeaveRequest['status'] = 'approved', userId = '43', endDate = startDate): LeaveRequest {
  return { id, userId, startDate, endDate, status, type: 'betaald_verlof', createdAt: '2026-09-01T10:00:00Z' };
}

// De klok staat op 12 november. De periode van 9 tot en met 12 loopt dus vandaag nog.
const buitenHistoriek: LeaveRequest[] = [
  aanvraag('vandaag', '2026-11-09', 'approved', '44', '2026-11-12'),
  aanvraag('wacht', '2026-11-20', 'pending', '44'),
  { ...aanvraag('ziek', '2026-11-06'), type: 'ziekte' },
];

// a komt eerst binnen, maar b komt bij een gelijke begindatum boven a.
const aanvragen: LeaveRequest[] = [
  ...buitenHistoriek,
  aanvraag('a', '2026-11-16', 'cancelled', '44'),
  aanvraag('gisteren', '2026-11-10', 'approved', '43', '2026-11-11'),
  aanvraag('b', '2026-11-16', 'rejected'),
];

const ouderVerlof: LeaveRequest[] = [
  aanvraag('ander', '2026-11-08', 'approved', '44'),
  ...Array.from({ length: 10 }, (_, i) => aanvraag('dag' + i, '2026-10-' + (20 - i))),
  { ...aanvraag('oud', '2026-10-01', 'rejected'), beslisReden: 'Onvoldoende bezetting in de ochtend' },
];

async function openVerlof(page: Page, user: Fixture, lijst: LeaveRequest[], viaDashboard = false) {
  await page.clock.setFixedTime(new Date('2026-11-12T10:00:00Z'));
  await seed(page, { user, extra: (p) => p.endsWith('/api/leave') ? lijst : undefined });
  const geladen = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/leave' && r.ok());
  if (viaDashboard) {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await gaIntern(page, '/verlof');
  } else {
    await page.goto('/verlof');
  }
  await geladen;
  await expect(kop(page)).toBeVisible();
}

test('planner: de selectie, einddatum en volgorde van de teamhistoriek', async ({ page }) => {
  await openVerlof(page, PLANNER, aanvragen);
  await expect(rijen(page)).toHaveText([
    /Alex De Paepe.*16\/11\/2026.*Afgewezen/,
    /Dimitri Van Hecke.*16\/11\/2026.*Geannuleerd/,
    /Alex De Paepe.*10\/11 – 11\/11\/2026/,
  ]);
  await expect(filter(page).getByRole('option')).toHaveText(['Iedereen', 'Alex De Paepe', 'Dimitri Van Hecke']);
});

test('admin: bij een lege lijst ontbreekt het hele blok voor de teamhistoriek', async ({ page }) => {
  await openVerlof(page, ADMIN, []);
  await expect(page.getByRole('button', { name: 'Verlof registreren' })).toBeVisible();
  await expect(page.getByText('Historiek', { exact: true })).toHaveCount(0);
  await expect(historiek(page)).toHaveCount(0);
  await expect(filter(page)).toHaveCount(0);
});

test('admin: ziekte, wachtende aanvragen en verlof tot vandaag blijven buiten de historiek', async ({ page }) => {
  await openVerlof(page, ADMIN, buitenHistoriek);
  await expect(page.getByText('Wachtend op goedkeuring', { exact: true })).toBeVisible();
  await expect(historiek(page)).toHaveCount(0);
  await expect(filter(page)).toHaveCount(0);
});

for (const user of [CHAUFFEUR, TECHNIEKER]) {
  test(user.role + ' ziet Verlof en de eigen historiek, zonder teamlijst', async ({ page }) => {
    await openVerlof(page, user, [aanvraag('eigen', '2026-11-02', 'approved', user.id)]);
    await expect(page.getByText('Mijn historiek', { exact: true })).toBeVisible();
    await expect(page.locator('[data-record="eigen"]')).toHaveText('02/11/2026');
    await expect(historiek(page)).toHaveCount(0);
    await expect(filter(page)).toHaveCount(0);
  });
}

async function openOudereAanvraag(page: Page) {
  await openVerlof(page, ADMIN, ouderVerlof, true);
  await expect(ouder(page)).toContainText('10 van 12');
  await ouder(page).click();
  await expect(rijen(page)).toHaveCount(12);
  await filter(page).selectOption('43');
  // Elf rijen voor één persoon: zonder reset zou de oudste nu al zichtbaar zijn.
  await expect(rijen(page)).toHaveCount(10);
  await expect(ouder(page)).toContainText('10 van 11');
  await ouder(page).click();
  await expect(rijen(page)).toHaveCount(11);
  const rij = rijen(page).last().getByRole('button');
  await expect(rij).toContainText('01/10/2026');
  await rij.scrollIntoViewIfNeeded();
  await rij.focus();
  await expect(rij).toBeFocused();
  const positie = await rij.evaluate((el) => el.getBoundingClientRect().top);
  await rij.press('Enter');
  await expect(page).toHaveURL(/\/verlof\/oud$/);
  const paneel = page.locator('section[aria-label="Alex De Paepe"], [role="dialog"][aria-label="Alex De Paepe"]');
  await expect(paneel).toContainText('Onvoldoende bezetting in de ochtend');
  await expect(paneel).toContainText('01/10/2026');
  await expect(paneel.getByRole('heading', { name: 'Alex De Paepe' })).toBeInViewport();
  return { paneel, rij, positie };
}

for (const actie of ['Sluiten', 'Terug']) {
  test('admin: een oudere rij openen en dan ' + actie, async ({ page }) => {
    const verzoeken: string[] = [];
    page.on('request', (r) => {
      const pad = new URL(r.url()).pathname;
      if (/^\/api\/leave(?:\/|$)/.test(pad)) verzoeken.push(r.method() + ' ' + pad);
    });
    const mobiel = (page.viewportSize()?.width ?? 1440) < 1024;
    const { paneel, rij, positie } = await openOudereAanvraag(page);
    if (mobiel) await expect(paneel).toBeFocused();
    else await expect(rij).toBeFocused();
    if (actie === 'Sluiten') await paneel.getByText('Sluiten', { exact: true }).click();
    else await page.goBack();

    await expect(paneel).toHaveCount(0);
    if (!mobiel && actie === 'Terug') {
      // De aanvraag vervangt de pagina in de historiek. Vooruit opent ze opnieuw.
      await expect(page).toHaveURL(/\/$/);
      await page.goForward();
      await expect(page).toHaveURL(/\/verlof\/oud$/);
      await expect(paneel).toContainText('Onvoldoende bezetting in de ochtend');
      await expect(filter(page)).toHaveValue('');
      await expect(rijen(page)).toHaveCount(10);
    } else {
      await expect(page).toHaveURL(/\/verlof$/);
      await expect(filter(page)).toHaveValue('43');
      await expect(rijen(page)).toHaveCount(11);
      if (mobiel) {
        await expect(rij).toBeFocused();
        await expect(rij).toBeInViewport();
        await expect.poll(() => rij.evaluate((el, y) => Math.abs(el.getBoundingClientRect().top - y), positie)).toBeLessThan(3);
      } else {
        // Bestaand gedrag van het inline paneel. Beoordeel een wijziging apart.
        await expect(page.locator('body')).toBeFocused();
        await expect(rij).not.toBeInViewport();
      }
    }
    expect(verzoeken).toEqual(['GET /api/leave']);
  });
}
