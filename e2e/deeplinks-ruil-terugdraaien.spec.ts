import { test, expect, type Locator, type Page, type Request } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ADMIN, AXE_TAGS, seed } from './helpers';

/**
 * Een goedgekeurde ruil annuleren of een wissel terugdraaien. Het scherm
 * beweert zelf niets meer over wie de dienst heeft: het toont de zin van de
 * server. Een weigering zegt wat eerst moet, een waarschuwing wat na te kijken
 * is. Allebei zijn ze lang, dus hier staat ook dat ze passen en leesbaar zijn,
 * op de telefoon en op de computer, licht en donker. Verzonnen gegevens.
 */
const PLANNER = { ...ADMIN, id: '88', name: 'Pia Voorbeeld', role: 'planner', employeeId: 'VHB-000088', email: 'planner@voorbeeld.test' };
const DAG = '2026-12-17';
const MENSEN = ['Anna', 'Bert', 'Celia'].map((naam, i) => ({ id: String(101 + i), name: `${naam} Voorbeeld`, role: 'chauffeur', employeeId: `VHB-10${i + 1}`, email: `${naam.toLowerCase()}@voorbeeld.test`, isActive: true }));
const RUIL = {
  id: 'weg-1', shiftId: 'x1', requesterId: '101', targetDriverId: '102', status: 'approved', reason: '', swapType: 'overname',
  createdAt: '2026-12-10T08:00:00.000Z', decidedAt: '2026-12-11T08:00:00.000Z', shiftDate: DAG, shiftLine: '2101',
};
const WEIGERING = 'Bert Voorbeeld gaf dienst 2101 op 17/12/2026 door aan Celia Voorbeeld. Annuleer eerst die latere ruil. Er is niets gewijzigd.';
const NAKIJKEN = 'De Excel toont dienst 2101 op 17/12/2026 nog bij Bert Voorbeeld. Pas dat aan voor je volgende import, anders gaat de dienst terug naar Bert Voorbeeld.';

type Antwoord = { status: number; body: Record<string, unknown> };

const bord = (maand: string) => {
  const [jaar, m] = maand.split('-').map(Number);
  const dates = Array.from({ length: new Date(jaar, m, 0).getDate() }, (_, i) => `${maand}-${String(i + 1).padStart(2, '0')}`);
  return {
    month: maand, dates, drivers: MENSEN.map((u) => ({ id: u.id, name: u.name, section: null })),
    cells: dates.includes(DAG) ? {
      101: { [DAG]: { code: '', kind: 'unknown', label: '', segments: [], swapId: RUIL.id, swapAway: true, swapTo: 'Bert Voorbeeld' } },
      102: { [DAG]: { code: '2101', kind: 'service', label: 'Dienst 2101', segments: ['06:12 - 09:30'], swapId: RUIL.id, swapFrom: 'Anna Voorbeeld' } },
    } : {},
    geimporteerd: { eerste: '2026-11-01', laatste: '2027-01-31' },
  };
};

async function open(page: Page, naar: string, thema: 'light' | 'dark', antwoord: Antwoord) {
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00+01:00'));
  let stand: Record<string, unknown> = RUIL;
  await seed(page, {
    user: PLANNER, thema,
    extra: (p: string, request: Request) => {
      if (p.endsWith('/api/users')) return [PLANNER, ...MENSEN];
      if (p.endsWith('/api/month-planning')) return bord(new URL(request.url()).searchParams.get('month') ?? '2026-12');
      return p.endsWith('/api/swaps') ? [stand] : undefined;
    },
  });
  const verstuurd: unknown[] = [];
  await page.route((url) => url.pathname.endsWith(`/api/swaps/${RUIL.id}`), (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    verstuurd.push(route.request().postDataJSON());
    if (antwoord.status === 200) stand = { ...RUIL, status: 'cancelled' };
    return route.fulfill({ status: antwoord.status, contentType: 'application/json', body: JSON.stringify(antwoord.status === 200 ? { success: true, swap: stand, ...antwoord.body } : antwoord.body) });
  });
  await page.goto(naar);
  return { verstuurd };
}

/** De melding staat er helemaal, binnen beeld, en is leesbaar. */
async function leesbaar(page: Page, tekst: string) {
  const melding = page.getByRole('status').filter({ hasText: tekst });
  await expect(melding).toBeVisible();
  await expect.poll(() => melding.evaluate((el) => {
    const vak = el.getBoundingClientRect();
    const zin = el.querySelector('p')!;
    return {
      stil: el.getAnimations().length === 0 && getComputedStyle(el).opacity === '1',
      inBeeld: vak.left >= 0 && vak.top >= 0 && vak.right <= innerWidth && vak.bottom <= innerHeight,
      heel: zin.scrollHeight <= zin.clientHeight + 1 && zin.scrollWidth <= zin.clientWidth + 1,
    };
  })).toEqual({ stil: true, inBeeld: true, heel: true });
  const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).include('[role="status"]').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}
const venster = (page: Page, naam: string) => page.getByRole('dialog', { name: naam });
const bevestig = async (vraag: Locator, knop: string) => { await vraag.getByRole('button', { name: knop, exact: true }).last().click(); };

for (const thema of ['light', 'dark'] as const) {
  const stand = thema === 'light' ? 'licht' : 'donker';

  test(`Dienstruil, ${stand}: annuleren wordt geweigerd zolang een latere ruil de dienst verder gaf`, async ({ page }) => {
    const { verstuurd } = await open(page, `/dienstruil/${RUIL.id}`, thema, { status: 409, body: { error: WEIGERING, duurMs: 10_000 } });
    await venster(page, 'Anna Voorbeeld').getByRole('button', { name: 'Annuleren', exact: true }).click();
    const vraag = venster(page, 'Dienstruil annuleren');
    await expect(vraag).toContainText('Deze goedgekeurde dienstruil annuleren? Daarna zie je bij wie elke dienst staat.');
    await bevestig(vraag, 'Annuleren');
    await leesbaar(page, WEIGERING);
    expect(verstuurd).toEqual([{ status: 'cancelled', ifStatus: 'approved' }]);
    await expect(page.getByText('Aanvraag ingetrokken.')).toHaveCount(0);
    // De ruil staat er nog zoals ze stond.
    await expect(page.getByText('Goedgekeurd').filter({ visible: true }).first()).toBeVisible();
  });

  test(`Dienstruil, ${stand}: na het annuleren staat er wat de Excel nog anders toont`, async ({ page }) => {
    const melding = `Dienstruil geannuleerd. Dienst 2101 op 17/12/2026 staat weer bij Anna Voorbeeld. ${NAKIJKEN}`;
    await open(page, `/dienstruil/${RUIL.id}`, thema, { status: 200, body: { melding, duurMs: 20_000 } });
    await venster(page, 'Anna Voorbeeld').getByRole('button', { name: 'Annuleren', exact: true }).click();
    await bevestig(venster(page, 'Dienstruil annuleren'), 'Annuleren');
    await leesbaar(page, melding);
    // Eén melding, en ze is te sluiten voor de twintig seconden om zijn.
    await expect(page.getByRole('status')).toHaveCount(1);
    await page.getByRole('button', { name: 'Sluit melding' }).click();
    await expect(page.getByRole('status')).toHaveCount(0);
  });

  test(`Maandplanning, ${stand}: een wissel terugdraaien toont de weigering, en daarna wat na te kijken is`, async ({ page }) => {
    const antwoord: Antwoord = { status: 409, body: { error: WEIGERING, duurMs: 10_000 } };
    const { verstuurd } = await open(page, `/maandplanning/2026-12/${DAG}`, thema, antwoord);
    // Dit venster heeft zelf geen naam, alleen een kop.
    const cel = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Bert Voorbeeld', exact: true }) });
    await page.locator('#hoofdinhoud').getByRole('button', { name: /2101/ }).filter({ visible: true }).first().click();
    await cel.getByRole('button', { name: 'Wissel terugdraaien' }).click();
    await expect(venster(page, 'Wissel terugdraaien?')).toContainText('Je draait de wissel van donderdag 17 december terug. Daarna zie je bij wie elke dienst staat. Beide chauffeurs krijgen een melding.');
    await bevestig(venster(page, 'Wissel terugdraaien?'), 'Terugdraaien');
    await expect(page.getByRole('status').filter({ hasText: WEIGERING })).toBeVisible();
    // Het venster blijft open, want er veranderde niets.
    await expect(cel).toBeVisible();
    await page.getByRole('button', { name: 'Sluit melding' }).click();

    const melding = `Wissel teruggedraaid. Dienst 2101 op 17/12/2026 staat weer bij Anna Voorbeeld. ${NAKIJKEN}`;
    Object.assign(antwoord, { status: 200, body: { melding, duurMs: 20_000 } });
    await cel.getByRole('button', { name: 'Wissel terugdraaien' }).click();
    await bevestig(venster(page, 'Wissel terugdraaien?'), 'Terugdraaien');
    await leesbaar(page, melding);
    await expect(cel).toHaveCount(0);
    expect(verstuurd).toEqual([{ status: 'cancelled', ifStatus: 'approved' }, { status: 'cancelled', ifStatus: 'approved' }]);
  });
}
