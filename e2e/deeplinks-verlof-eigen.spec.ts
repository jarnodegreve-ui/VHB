import { test, expect, type Page } from '@playwright/test';
import { ADMIN, CHAUFFEUR, seed, uitgeklapt, type Extra, type Fixture } from './helpers';
import { TECHNIEKER } from '../scripts/audit-fixtures.mjs';
import type { LeaveRequest } from '../src/types';

function aanvraag(id: string, startDate: string, status: LeaveRequest['status'] = 'approved', endDate = startDate): LeaveRequest {
  return { id, userId: CHAUFFEUR.id, startDate, endDate, status, type: 'betaald_verlof', createdAt: '2025-01-03T10:00:00Z' };
}

// Vandaag is 12 november. Openstaand en gepland lopen vooruit, historiek loopt terug.
const gemengd = [
  aanvraag('later', '2026-12-10'),
  aanvraag('wacht', '2026-12-02', 'pending'),
  aanvraag('voorbij', '2026-11-11'),
  aanvraag('afgewezen', '2026-12-14', 'rejected'),
  aanvraag('vandaag', '2026-11-10', 'approved', '2026-11-12'),
  aanvraag('eerst', '2026-11-24', 'pending'),
  aanvraag('geannuleerd', '2026-11-19', 'cancelled'),
];

// De jaarwissel hoort bij 2025. De elfde rij van dat jaar valt buiten de eerste tien.
const tweeJaren = [
  ...[2025, 2026].flatMap((jaar) => Array.from({ length: jaar === 2025 ? 11 : 12 }, (_, i) =>
    aanvraag(`${jaar}-dag-${i + 1}`, `${jaar}-10-${String(i + 1).padStart(2, '0')}`))),
  aanvraag('jaarwissel', '2025-12-30', 'approved', '2026-01-03'),
];
const oudDoel = '2025-dag-2';

async function start(page: Page, aanvragen: LeaveRequest[], user: Fixture = CHAUFFEUR, extra?: Extra) {
  await page.clock.setFixedTime(new Date('2026-11-12T10:00:00Z'));
  await seed(page, { user, extra: (pad, req) => pad === '/api/leave' ? aanvragen : extra?.(pad, req) });
}

// De kop en de teller staan samen boven de lijst. Bij staf staat daarnaast de teamlijst.
const sectie = (page: Page, titel: string) => page.getByText(titel, { exact: true }).locator('../..');
const jaarknop = (page: Page, jaar: number) => page.getByRole('button', { name: `${jaar} 12`, exact: true });
const jaarrijen = (page: Page, jaar: number) => jaarknop(page, jaar).locator('..').getByRole('listitem');
const meer = (page: Page, jaar: number) => jaarknop(page, jaar).locator('..').getByRole('button', { name: /^Toon 2 oudere/ });

async function controleerOpenRij(page: Page, id: string) {
  const periode = page.locator(`[data-record="${id}"]`);
  const open = page.getByRole('button', { expanded: true }).filter({ has: page.locator('[data-record]') });
  const knop = open.filter({ has: periode });
  await expect(page).toHaveURL(new RegExp(`/verlof/${id}$`));
  await expect(knop.locator('..').getByText(/^Aangevraagd op /)).toBeVisible();
  await uitgeklapt(periode);
  await expect(open).toHaveCount(1);
  return { knop, periode };
}

async function controleerDoel(page: Page, id: string) {
  const { knop, periode } = await controleerOpenRij(page, id);
  await expect(knop).toBeFocused();
  await expect(periode).toBeInViewport({ ratio: 1 });
}

test('eigen lijsten: de juiste volgorde, zonder een collega of een ziekmelding', async ({ page }) => {
  // Staf krijgt ook de aanvragen van anderen. Alleen de eigen lijsten moeten die weren.
  const eigen = gemengd.map((r) => ({ ...r, userId: ADMIN.id }));
  await start(page, [
    ...eigen,
    aanvraag('collega-wacht', '2026-12-01', 'pending'),
    aanvraag('collega-gepland', '2026-12-07'),
    aanvraag('collega-voorbij', '2026-11-06'),
    { ...aanvraag('ziek', '2026-11-26'), userId: ADMIN.id, type: 'ziekte' },
  ], ADMIN);
  await page.goto('/verlof');

  const datums = (titel: string) => sectie(page, titel).locator('[data-record]');
  await expect(datums('Mijn openstaande aanvragen')).toHaveText(['24/11/2026', '02/12/2026']);
  await expect(datums('Mijn geplande verloven')).toHaveText(['10/11 – 12/11/2026', '10/12/2026']);
  await expect(datums('Mijn historiek')).toHaveText(['14/12/2026', '19/11/2026', '11/11/2026']);
});

test('eigen lijsten: bij alleen ziekte blijven alle drie de lijsten leeg', async ({ page }) => {
  await start(page, [{ ...aanvraag('ziek', '2026-11-04'), type: 'ziekte' }]);
  await page.goto('/verlof');
  for (const tekst of ['Geen openstaande aanvragen.', 'Geen goedgekeurd verlof gepland.', 'Nog geen afgehandelde aanvragen.']) {
    await expect(page.getByText(tekst, { exact: true })).toBeVisible();
  }
  await expect(page.locator('[data-record]')).toHaveCount(0);
});

for (const [user, id, titel] of [
  [CHAUFFEUR, 'wacht', 'Mijn openstaande aanvragen'],
  [TECHNIEKER, 'later', 'Mijn geplande verloven'],
] as const) {
  test(`${user.role}: de link opent alleen de juiste rij in ${titel}`, async ({ page }) => {
    await start(page, gemengd.map((r) => ({ ...r, userId: user.id })), user);
    await page.goto('/verlof/' + id);
    await controleerDoel(page, id);
    await expect(sectie(page, titel).locator(`[data-record="${id}"]`)).toHaveCount(1);
  });
}

test('eigen historiek: elk jaar toont eerst tien en daarna zijn eigen twaalf aanvragen', async ({ page }) => {
  await start(page, tweeJaren);
  await page.goto('/verlof');
  await expect(jaarknop(page, 2026)).toHaveAttribute('aria-expanded', 'true');
  await expect(jaarknop(page, 2025)).toHaveAttribute('aria-expanded', 'false');
  await expect(jaarrijen(page, 2026)).toHaveCount(10);
  await expect(jaarrijen(page, 2025)).toHaveCount(0);

  await jaarknop(page, 2025).click();
  await expect(jaarrijen(page, 2025)).toHaveCount(10);
  await expect(jaarrijen(page, 2025).first()).toContainText('30/12/2025 – 03/01/2026');
  await expect(meer(page, 2025)).toContainText('10 van 12');
  await meer(page, 2026).click();
  await expect(jaarrijen(page, 2026)).toHaveCount(12);
  await expect(meer(page, 2026)).toHaveCount(0);
  await expect(jaarrijen(page, 2025)).toHaveCount(10);
  await meer(page, 2025).click();
  await expect(jaarrijen(page, 2025)).toHaveCount(12);
  await expect(meer(page, 2025)).toHaveCount(0);
  await expect(jaarrijen(page, 2025).last()).toContainText('01/10/2025');
  await jaarknop(page, 2025).click();
  await expect(jaarrijen(page, 2025)).toHaveCount(0);
  await jaarknop(page, 2025).click();
  await expect(jaarrijen(page, 2025)).toHaveCount(12);
  await expect(jaarrijen(page, 2026)).toHaveCount(12);
});

test('eigen historiek: een link brengt de elfde aanvraag in het open jaar in beeld en geeft haar focus', async ({ page }) => {
  await start(page, tweeJaren);
  await page.goto('/verlof/2026-dag-2');
  await controleerDoel(page, '2026-dag-2');
  await expect(jaarrijen(page, 2026)).toHaveCount(12);
  await expect(jaarrijen(page, 2026).nth(10)).toContainText('02/10/2026');
  await expect(jaarknop(page, 2025)).toHaveAttribute('aria-expanded', 'false');
});

async function controleerOudereAanvraag(page: Page) {
  await controleerDoel(page, oudDoel);
  await expect(jaarknop(page, 2025)).toHaveAttribute('aria-expanded', 'true');
  await expect(jaarrijen(page, 2025)).toHaveCount(12);
  await expect(jaarrijen(page, 2025).nth(10)).toContainText('02/10/2025');
  await expect(jaarrijen(page, 2026)).toHaveCount(10);
}

async function openVanuitMelding(page: Page) {
  const titel = 'Verlof goedgekeurd';
  await start(page, tweeJaren, CHAUFFEUR, (pad) => pad === '/api/meldingen' ? {
    meldingen: [{ id: 'm1', titel, tekst: 'Aanvraag van oktober', soort: 'verlof', doel: 'verlof/' + oudDoel, createdAt: '2026-11-12T08:00:00Z' }],
    ongelezen: 1,
  } : undefined);
  await page.goto('/meldingen');
  await page.getByText(titel, { exact: true }).click();
  return titel;
}

for (const beweging of ['no-preference', 'reduce'] as const) {
  const profiel = beweging === 'reduce' ? 'verminderde beweging' : 'normale beweging';
  test(`eigen historiek met ${profiel}: de elfde aanvraag in het oudere jaar blijft in beeld na herladen`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: beweging });
    await start(page, tweeJaren);
    await page.goto('/verlof/' + oudDoel);
    await controleerOudereAanvraag(page);
    await page.reload();
    await controleerOudereAanvraag(page);
  });

  test(`eigen historiek met ${profiel}: vanuit een melding naar de oudere rij, terug en opnieuw vooruit`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: beweging });
    const titel = await openVanuitMelding(page);
    await controleerOudereAanvraag(page);
    await page.goBack();
    await expect(page).toHaveURL(/\/meldingen$/);
    await expect(page.getByText(titel, { exact: true })).toBeVisible();
    await page.goForward();
    await controleerOudereAanvraag(page);
  });
}
