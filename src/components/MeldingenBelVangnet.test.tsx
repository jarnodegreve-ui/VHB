import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AppDataProvider } from '../app/AppDataContext';
import type { AppData } from '../app/useAppData';
import { MeldingenBel } from './MeldingenBel';

/**
 * Het paneel achter de bel is een apart onderdeel dat pas bij het openen binnenkomt. Lukt dat de
 * eerste keer niet, dan probeert de bel het zelf nog eens en blijft de rest van de app staan.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const laden = vi.hoisted(() => ({ pogingen: 0 }));
vi.mock('./MeldingenPaneel', () => {
  laden.pogingen += 1;
  if (laden.pogingen === 1) throw new Error('onderdeel niet binnengekomen');
  return { MeldingenPaneel: () => <p>Het paneel staat open</p>, MeldingenWissenVraag: () => null };
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('de bel', () => {
  it('haalt haar paneel opnieuw als het de eerste keer niet binnenkomt', async () => {
    render(
      <AppDataProvider value={{ ongelezenMeldingen: 2, meldingen: [] } as unknown as AppData}>
        <p>De rest van de app</p>
        <MeldingenBel onNavigate={() => {}} />
      </AppDataProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Meldingen (2 ongelezen)' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(laden.pogingen).toBe(1);
    expect(screen.getByText('De rest van de app')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByText('Het paneel staat open')).toBeTruthy();
    expect(screen.getByText('De rest van de app')).toBeTruthy();
  });
});
