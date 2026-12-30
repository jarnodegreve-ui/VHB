import { test, expect, type Page } from '@playwright/test';
import { DEFECTEN, SESSION_KEY, TECHNIEKER, apiFixtures, sessieInitScript } from '../scripts/audit-fixtures.mjs';

/**
 * Een foto bij een defect mét service worker (30-12). Draait alleen in het
 * project `pwa` (de bestandsnaam eindigt op pwa.spec.ts). De service worker
 * bewaart antwoorden voor onderweg; een foto hoort daar nooit bij, want ze is
 * alleen voor de melder en de garage en gaat na 90 dagen weg.
 */
/** Alles wat er in Cache Storage staat: het adres en de soort inhoud. */
const bewaard = (page: Page) => page.evaluate(async () => {
  const uit: string[] = [];
  for (const naam of await caches.keys()) {
    const cache = await caches.open(naam);
    for (const vraag of await cache.keys()) uit.push(`${new URL(vraag.url).pathname} ${(await cache.match(vraag))?.headers.get('content-type')}`);
  }
  return uit;
});

test('de service worker laat een foto door en bewaart ze niet', async ({ page, context }) => {
  // Een jpg van één punt, groot genoeg voor deze proef.
  const jpg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APn+v//Z', 'base64');
  const gevraagd: string[] = [];
  await page.addInitScript(sessieInitScript, { key: SESSION_KEY, user: TECHNIEKER, view: 'defecten', thema: 'light', eenmalig: false });
  // context.route: ook wat de service worker zelf ophaalt komt hier langs.
  await context.route('**/api/**', apiFixtures(TECHNIEKER, (pad: string) => (pad.endsWith('/api/defecten') ? DEFECTEN.map((d) => ({ ...d, foto: d.id === 'd1' })) : undefined)));
  await context.route('**/api/defecten/*/foto*', (route) => {
    gevraagd.push(new URL(route.request().url()).searchParams.get('maat') ?? '');
    return route.fulfill({ contentType: 'image/jpeg', body: jpg, headers: { 'Cache-Control': 'no-store' } });
  });
  await page.goto('/techniek/defecten');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 15_000 });
  await page.reload();
  const knop = page.getByRole('button', { name: 'Foto bij Bus 26 openen' });
  await knop.scrollIntoViewIfNeeded();
  await expect(knop.locator('img')).toBeVisible();
  await knop.click();
  await expect(page.getByRole('dialog', { name: 'Foto, Bus 26' }).getByRole('img')).toBeVisible();
  expect(gevraagd).toEqual(expect.arrayContaining(['klein', 'groot']));

  const inhoud = await bewaard(page);
  expect(inhoud.length, 'de service worker bewaart hier wel iets').toBeGreaterThan(0);
  expect(inhoud.filter((r) => r.includes('/foto') || r.includes('image/jpeg'))).toEqual([]);
});
