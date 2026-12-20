import { test, expect } from '@playwright/test';
import { ADMIN, CHAUFFEUR, seed } from './helpers';

const datum = (verschil: number) => {
  const d = new Date();
  d.setDate(d.getDate() + verschil);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};
const school = { date: datum(0), code: 'EEK6', label: 'Schoolrit' };
const garage = { date: datum(1), code: 'GAR', label: 'Garage' };
const extra = (opdrachten: typeof school[]) => (pad: string) => {
  if (pad.endsWith('/api/planning/codediensten')) return opdrachten;
  if (/\/api\/(planning|leave|swaps)$/.test(pad)) return [];
};

test('Mijn dag en Mijn week tonen de opdracht zonder uren, ook na een live wijziging', async ({ page }) => {
  const opdrachten = [school, garage];
  await seed(page, { user: CHAUFFEUR, extra: extra(opdrachten) });
  await page.goto('/mijn-dag');
  const week = page.getByRole('region', { name: 'Mijn week' }).getByRole('listitem');
  await expect(week.first()).toHaveAccessibleName(/dienst EEK6, zonder uren/);
  await expect(week.nth(1)).toHaveAccessibleName(/dienst GAR, zonder uren/);
  await expect(page.getByText('Schoolrit · Zonder uren', { exact: true })).toBeVisible();
  await expect(page.getByText('Geen dienst ingepland')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Ritblad van/ })).toHaveCount(0);
  opdrachten.shift();
  await page.evaluate(() => window.dispatchEvent(new Event('vhb-planning-changed')));
  await expect(week.first()).toHaveAccessibleName(/vrij$/);
  await expect(page.getByText('EEK6')).toHaveCount(0);
  await page.getByText('Morgen', { exact: true }).first().click();
  await expect(page.getByText('Garage · Zonder uren')).toBeVisible();
});

test('Rooster toont een schoolrit in lijst en maand zonder uren, ruilknop of ritblad', async ({ page }) => {
  await seed(page, { user: CHAUFFEUR, extra: extra([school]) });
  await page.goto('/rooster');
  await expect(page.getByText('Schoolrit · Zonder uren', { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Deze dienst ruilen|Ritblad van/ })).toHaveCount(0);
  if ((page.viewportSize()?.width ?? 0) < 1280) await page.getByText('maand', { exact: true }).first().click();
  await expect(page.getByRole('button', { name: /EEK6.*zonder uren/i })).toBeVisible();
  await expect(page.getByText('Schoolrit · Zonder uren', { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByText(/0u00 gepland|Geen dienst gepland/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Deze dienst ruilen|Ritblad van/ })).toHaveCount(0);
});

test('Een toekomstige codedienst komt vóór een latere dienst met uren en gisteren blijft in het verleden', async ({ page }) => {
  const uren = { id: 'later', date: datum(12), line: '2101', startTime: '06:00', endTime: '12:00', driverId: CHAUFFEUR.id };
  const opdrachten = [{ ...school, date: datum(-1) }, { ...garage, date: datum(9) }];
  await seed(page, { user: CHAUFFEUR, extra: p => p.endsWith('/api/planning') ? [uren] : extra(opdrachten)(p) });
  await page.goto('/mijn-dag');
  await expect(page.getByText('Garage · Zonder uren', { exact: true })).toBeVisible();
  await expect(page.getByText('06:00–12:00')).toHaveCount(0);
  await page.goto('/rooster');
  await page.getByRole('button', { name: /Toon verleden \(1\)/ }).click();
  await expect(page.getByText('Schoolrit · Zonder uren', { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Deze dienst ruilen' })).toHaveCount(1);
});

test('Een laadfout maakt een dag zonder tijdvakken niet vrij', async ({ page }) => {
  await seed(page, { user: CHAUFFEUR, extra: extra([school]) });
  await page.route('**/api/planning/codediensten?*', r => r.fulfill({ status: 500, json: {} }));
  for (const pad of ['/mijn-dag', '/rooster']) {
    await page.goto(pad);
    await expect(page.getByText(/Controleer de maandplanning/)).toBeVisible();
    await expect(page.getByText(/Vrij vandaag|Geen dienst ingepland|Nog geen diensten gepland/)).toHaveCount(0);
  }
});

test('Geen automatische afdruk als het maandbord faalt', async ({ page }) => {
  await page.addInitScript(() => { window.print = () => { document.title = 'Onvolledig afgedrukt'; }; });
  await seed(page, { user: ADMIN });
  await page.route('**/api/month-planning?*', r => r.fulfill({ status: 500, json: {} }));
  await page.goto('/?print-driver=alle&print-month=2027-01');
  await expect(page.getByText(/De maandplanning kon niet laden/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Afdrukken' })).toHaveCount(0);
  await expect(page).not.toHaveTitle('Onvolledig afgedrukt');
});

test('Op de afdruk telt een gesplitste dienst eenmaal naast een codedienst, alleen de bekende uren tellen mee', async ({ page }) => {
  await seed(page, { user: ADMIN, extra: p => {
    if (p.endsWith('/api/planning')) return [['07:00', '09:00'], ['13:00', '16:00']].map(([startTime, endTime], i) => ({
      id: 'deel-' + i, driverId: CHAUFFEUR.id, date: '2027-01-13', line: '2101', startTime, endTime,
    }));
    if (p.endsWith('/api/month-planning')) return { cells: { [CHAUFFEUR.id]: {
      '2027-01-12': { kind: 'service', code: 'BUR', label: 'Bureau', segments: [], codeDienst: true },
    } } };
  } });
  await page.goto('/?print-driver=' + CHAUFFEUR.id + '&print-month=2027-01');
  await expect(page.getByText('Dienst BUR')).toBeVisible();
  await expect(page.getByText('Diensten', { exact: true }).locator('..')).toHaveText(/Diensten2$/);
  await expect(page.getByText('Werkdagen', { exact: true }).locator('..')).toHaveText(/Werkdagen2$/);
  await expect(page.getByText('Bekende uren', { exact: true }).locator('..')).toHaveText(/5u$/);
  await expect(page.getByText('5u bekend')).toBeVisible();
});

for (const wie of [CHAUFFEUR.id, 'alle']) {
  test('Maandblad met alleen een schoolrit en een verborgen opdracht voor ' + wie, async ({ page }) => {
    await seed(page, { user: ADMIN, extra: (p) => {
      if (p.endsWith('/api/planning')) return [];
      if (p.endsWith('/api/month-planning')) return { cells: { [CHAUFFEUR.id]: {
        '2027-01-12': { kind: 'service', code: 'EEK6', label: 'Schoolrit', segments: [], codeDienst: true },
        '2027-01-13': { kind: 'absence', code: 'ziek', label: 'Ziek', segments: [], hiddenService: 'GAR' },
        '2027-01-14': { kind: 'service', code: '2101', label: 'Dienst 2101', segments: [] },
      } } };
    } });
    await page.goto('/?print-driver=' + wie + '&print-month=2027-01');
    await expect(page.getByText('Dienst EEK6')).toBeVisible();
    await expect(page.getByText('Zonder uren')).toBeVisible();
    await expect(page.getByText('1 dag', { exact: true })).toBeVisible();
    await expect(page.getByText('Afwezig', { exact: true }).locator('..')).toHaveText(/Afwezig1$/);
    await expect(page.getByText(/GAR|2101|^0u$/)).toHaveCount(0);
    await expect(page.getByText('Bekende uren').locator('..')).toHaveText(/—$/);
  });
}
