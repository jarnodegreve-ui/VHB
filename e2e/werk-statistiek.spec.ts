import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ADMIN, AXE_TAGS, seed, wachtOpAnimaties } from './helpers';
import { werkStatistiek } from '../scripts/fixtures-werk-statistiek.mjs';

/**
 * Werkprestaties › Statistiek (30-12), op telefoon en pc, licht en donker: niets
 * loopt over de rand, de kleuren halen het contrast, en een tik op een bus of
 * maand filtert de rest zonder nieuwe vraag aan de server. De rekenregels zelf
 * staan in src/werkTelling.test.ts.
 */
const VANDAAG = '2026-12-30';

async function open(page: Page, thema: 'light' | 'dark') {
  const vragen: string[] = [];
  await page.clock.setFixedTime(new Date(`${VANDAAG}T10:00:00`));
  await seed(page, {
    user: ADMIN, view: 'werkprestaties', thema,
    extra: (pad, request) => {
      if (!pad.endsWith('/api/werkprestaties/rapport')) return undefined;
      const jaar = Number(new URL(request.url()).searchParams.get('jaar'));
      vragen.push(String(jaar));
      return werkStatistiek(jaar, VANDAAG);
    },
  });
  await page.goto('/techniek/prestaties');
  await page.getByRole('group', { name: /Onderdeel|Weergave/ }).getByRole('button', { name: 'Statistiek', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Uren per maand' })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return vragen;
}

const inOrde = async (page: Page, waar: string) => {
  const over = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('[data-scroll-root]')!;
    return [document.documentElement.scrollWidth - window.innerWidth, root.scrollWidth - root.clientWidth];
  });
  expect(Math.max(...over), `${waar}: loopt over de rand`).toBeLessThanOrEqual(1);
  await wachtOpAnimaties(page);
  const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(violations.map((v) => `${waar}: ${v.id} (${JSON.stringify(v.nodes[0]?.target)})`)).toEqual([]);
};

for (const thema of ['light', 'dark'] as const) {
  test(`statistiek, ${thema}: filteren op bus en maand, zonder overloop en met genoeg contrast`, async ({ page }) => {
    const vragen = await open(page, thema);
    await expect(page.getByText(/tegenover 2025 t\/m 30 dec$/)).toBeVisible();
    await inOrde(page, 'zonder filter');

    const bus = page.getByRole('button', { name: /^Bus 26/ });
    await bus.click();
    await expect(bus).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Laatste werk')).toBeVisible();
    await page.getByRole('button', { name: /^mei:/ }).click();
    await expect(page.getByText(/tegenover mei 2025$/)).toBeVisible();
    await inOrde(page, 'bus en maand gekozen');

    await page.getByRole('button', { name: 'Filter mei wissen' }).click();
    await page.getByRole('button', { name: 'Filter Bus 26 wissen' }).click();
    await expect(page.getByText('Laatste werk')).toHaveCount(0);
    expect(vragen, 'filteren vraagt niets aan de server').toEqual(['2026']);
  });
}
