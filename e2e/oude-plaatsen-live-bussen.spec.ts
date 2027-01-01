import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { liveBussen } from '../scripts/audit-fixtures.mjs';
import { AXE_TAGS, CHAUFFEUR, seed, volgPaginafouten } from './helpers';

/**
 * Live voertuigen als De Lijn alleen nog oude plaatsen van onze bussen doorgeeft:
 * het scherm zegt van wanneer de laatste is, en niet dat er geen bus rijdt. De
 * naam van dit bestand eindigt op `live-bussen`, zo draait het op de drie
 * toestellen van playwright.config.ts. Alles is verzonnen.
 */
const NU = Date.parse('2026-06-15T14:40:00+02:00');

for (const thema of ['light', 'dark'] as const) {
  test(`alleen oude plaatsen: het uur van de laatste, en de bussen zodra ze er weer zijn (${thema})`, async ({ page, isMobile }) => {
    const fouten = volgPaginafouten(page);
    let keer = 0;
    await page.clock.install({ time: NU });
    await seed(page, {
      user: { ...CHAUFFEUR, role: 'planner' }, view: 'live-bussen', thema,
      extra: (pad) => {
        if (!pad.endsWith('/api/live-bussen')) return undefined;
        keer += 1;
        return keer === 1 ? { ...liveBussen(NU), bussen: [], laatstGemeten: new Date(NU - 28 * 60_000).toISOString() } : liveBussen(NU + 20_000);
      },
    });
    await page.goto('/live-voertuigen');
    await expect(page.getByRole('heading', { name: 'Geen recente posities' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('De laatste positie die we van onze bussen hebben, is van 14:12. Rijden er nu bussen, dan geeft De Lijn niet door waar ze zijn.')).toBeVisible();
    await expect(page.locator('main')).toContainText('Bijgewerkt om 14:39');
    await expect(page.locator('main')).not.toContainText(/onderweg|geen bus|een minuut oud|9900\d\d/);
    if (isMobile) {
      await page.setViewportSize({ width: 320, height: 640 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    }
    const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).include('main').analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
    await page.clock.fastForward(20_000);
    await expect(page.getByRole('list', { name: 'Bussen' }).getByRole('listitem')).toHaveCount(10);
    await expect(page.getByRole('heading', { name: 'Geen recente posities' })).toHaveCount(0);
    expect(fouten).toEqual([]);
  });
}
