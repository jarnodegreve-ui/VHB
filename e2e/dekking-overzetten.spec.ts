import { test, expect, type Page } from '@playwright/test';
import { ADMIN, seed } from './helpers';

/**
 * Een open dienst die nog op naam staat van iemand die er niet is. Vanuit
 * Openstaande diensten zet een admin hem over, langs dezelfde weg als Beheer ›
 * Ziekte; een planner leest dat een admin dat kan en doet de andere diensten
 * van die dag gewoon. De echte bouw en de echte schil: de rol komt uit het
 * account, niet uit de proef. Vaste klok en verzonnen gegevens.
 */
const PLANNER = { ...ADMIN, id: '88', name: 'Pia Voorbeeld', role: 'planner', employeeId: 'VHB-000088', email: 'planner@voorbeeld.test' };
const DAG = '2026-12-17';
const kandidaat = (id: string, name: string) => ({ id, name, rustVoor: null, rustNa: null, dagenNaElkaar: 1, dagenDezeWeek: 1, dagenDezeMaand: 3, keren: 0, past: true, redenen: [] });
const PASSEND = [kandidaat('91', 'Anna Voorbeeld'), kandidaat('92', 'Bert Voorbeeld')];
const ZIN = 'Deze dienst staat nog op naam van Zoë Voorbeeld (ziek). Een admin kan de dienst overzetten.';

async function open(page: Page, user: typeof ADMIN | typeof PLANNER) {
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00+01:00'));
  await seed(page, {
    user,
    extra: (p) => (p.endsWith('/api/coverage-expectations') ? { services: ['2101', '2607'], dayTypes: [{ name: 'schooldag', services: ['2101', '2607'] }], weekdays: Array(7).fill('schooldag'), weekdayPeriods: [], overrides: [] }
      : p.endsWith('/api/coverage-expectation-check') ? { afwijkingen: [] }
        : ['/api/leave', '/api/swaps', '/api/diversions'].some((pad) => p.endsWith(pad)) ? [] : undefined),
  });
  // Na de seed gezet, dus eerst aan de beurt.
  let weg = false;
  const verstuurd: { pad: string; inhoud: unknown }[] = [];
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route((url) => url.pathname.endsWith('/api/coverage-gaps'), (route) => route.fulfill(json({
    from: '', to: '', planningTot: '2027-01-17',
    days: [{ date: DAG, dayType: 'schooldag', expected: 2, covered: weg ? 1 : 0, missing: weg ? ['2607'] : ['2101', '2607'], bron: { soort: 'basis' }, ...(weg ? {} : { uitval: { 2101: { id: '90', name: 'Zoë Voorbeeld', reason: 'ziek' } } }) }],
  })));
  await page.route((url) => url.pathname.endsWith('/api/coverage-advisor'), (route) => route.fulfill(json({
    segmenten: [{ startTime: '06:12', endTime: '09:30' }], tijdenOnbekend: false, minRustUren: 8, maxDagenNaElkaar: 6, kandidaten: PASSEND, kettingen: [], samenvatting: 'Anna past het best.',
  })));
  await page.route((url) => url.pathname.endsWith('/api/coverage-advisor/batch'), (route) => route.fulfill(json({
    items: (route.request().postDataJSON() as { items: { date: string; code: string }[] }).items.map((i) => ({ ...i, samenvatting: 'Anna past het best.', passend: PASSEND })),
  })));
  for (const pad of ['/api/admin/shift-swap', '/api/planning/assign-service']) {
    await page.route((url) => url.pathname.endsWith(pad), (route) => {
      verstuurd.push({ pad, inhoud: route.request().postDataJSON() });
      weg = true;
      return route.fulfill(json({ success: true, rows: 1 }));
    });
  }
  await page.goto('/openstaande-diensten/2026-12');
  await expect(dienst(page, '2101')).toBeVisible({ timeout: 15_000 });
  return { verstuurd };
}
const dienst = (page: Page, nummer: string) => page.locator('#hoofdinhoud').getByRole('button', { name: new RegExp(`^${nummer}`) }).filter({ visible: true });

test('een admin zet de dienst van een zieke over, en daarna staat hij niet meer open', async ({ page }) => {
  const { verstuurd } = await open(page, ADMIN);
  await dienst(page, '2101').click();
  const venster = page.getByRole('dialog');
  await expect(venster).toContainText('Anna past het best.');
  await expect(venster).not.toContainText('Een admin');
  await venster.getByRole('button', { name: 'Zet over' }).nth(1).click();
  await expect(page.getByText('gaat van Zoë Voorbeeld naar Bert Voorbeeld.')).toBeVisible();
  await page.getByRole('button', { name: 'Overzetten', exact: true }).click();
  await expect(page.getByText('Dienst 2101 overgezet van Zoë Voorbeeld naar Bert Voorbeeld.')).toBeVisible();
  await expect(dienst(page, '2101')).toHaveCount(0);
  await expect(dienst(page, '2607')).toBeVisible();
  expect(verstuurd).toEqual([{ pad: '/api/admin/shift-swap', inhoud: { date: DAG, line: '2101', fromDriverId: '90', toDriverId: '92', reason: 'Afwezig' } }]);
});

test('een planner ziet dezelfde kandidaten en leest dat een admin het kan; de andere dienst van die dag wijst een planner gewoon toe', async ({ page }) => {
  const { verstuurd } = await open(page, PLANNER);
  await dienst(page, '2101').click();
  const venster = page.getByRole('dialog');
  await expect(venster).toContainText(ZIN);
  await expect(venster).toContainText('Bert Voorbeeld');
  await expect(venster.getByRole('button', { name: /Zet over|Wijs toe|Toch/ })).toHaveCount(0);
  await venster.getByRole('button', { name: 'Sluiten' }).first().click();
  await expect(venster).toHaveCount(0);

  await page.getByRole('button', { name: 'Vul alle gaten van deze dag voor' }).filter({ visible: true }).click();
  await expect(venster).toContainText(ZIN);
  await expect(venster.getByRole('combobox', { name: 'Chauffeur voor dienst 2101' })).toHaveCount(0);
  await expect(venster.getByRole('combobox', { name: 'Chauffeur voor dienst 2607' })).toBeVisible();
  await venster.getByRole('button', { name: 'Wijs alles toe (1)' }).click();
  await page.getByRole('button', { name: 'Wijs alles toe', exact: true }).click();
  await expect(page.getByText('1 dienst toegewezen.')).toBeVisible();
  expect(verstuurd).toMatchObject([{ pad: '/api/planning/assign-service', inhoud: { date: DAG, serviceNumber: '2607' } }]);
});
