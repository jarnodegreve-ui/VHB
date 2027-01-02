import { afterEach, expect, it, vi } from 'vitest';

/**
 * Loopt een ronde met browserproeven over middernacht, dan heeft een werker de
 * gedeelde testgegevens al geladen. Ze moeten daarna toch op vandaag staan
 * (CI, 01-01-2027 tussen 23.59 en 00.05 uur).
 */
afterEach(() => { vi.useRealTimers(); });

it('na middernacht staan de gedeelde testgegevens op de nieuwe dag', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-12T23:50:00') });
  const { apiFixtures, CHAUFFEUR, PLANNING } = await import('../scripts/audit-fixtures.mjs');
  const eersteDag = async () => {
    let dag = '';
    await apiFixtures(CHAUFFEUR, undefined)({
      request: () => ({ url: () => 'http://localhost/api/planning' }),
      fulfill: ({ body }: { body: string }) => { dag = JSON.parse(body)[0].date; },
    });
    return dag;
  };
  expect(await eersteDag()).toBe('2027-01-12');

  vi.setSystemTime(new Date('2027-01-13T00:10:00'));
  // Twee vragen tegelijk: ook de tweede wacht op de nieuwe gegevens.
  expect(await Promise.all([eersteDag(), eersteDag()])).toEqual(['2027-01-13', '2027-01-13']);
  // De proeven zelf lezen dezelfde lijst.
  expect(PLANNING[0].date).toBe('2027-01-13');
});
