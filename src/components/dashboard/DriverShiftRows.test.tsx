import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { DriverShiftRows } from './DriverShiftRows';

/**
 * Wat er op het dashboard van de rijen te zien is, staat in src/views/PlannerDashboardWidgets.test.tsx, door het
 * echte scherm heen. Hier staat alleen wat dat scherm nooit doorgeeft: een aftelling zonder stand.
 */
afterEach(cleanup);

it('een aftelling zonder stand krijgt de kleur van wie bezig is', () => {
  render(
    <DriverShiftRows
      emptyText="Niemand"
      items={[
        { id: 'c1', name: 'Anna Voorbeeld', lines: '2101', segs: ['08:00–16:30'], remaining: 'nog 2u', remainingTone: 'bezig' },
        { id: 'c2', name: 'Bert Voorbeeld', lines: '2102', segs: ['08:00–16:30'], remaining: 'nog 3u' },
      ]}
    />,
  );
  const [bezig, zonder] = ['nog 2u', 'nog 3u'].map((tekst) => screen.getByText(tekst).className);
  expect(bezig).toContain('text-oker-700');
  expect(zonder).toBe(bezig);
});
