import { StrictMode, Suspense, useState, type ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { lazyWithRetry } from './lazyRetry';

/**
 * Een scherm dat zonder bereik niet binnenkomt, in de opbouw van de schil
 * (foutgrens met een sleutel, Suspense, het luie scherm): het portaal blijft
 * staan, en "Opnieuw proberen" haalt het scherm echt opnieuw op.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let bereik = false;
const herlaad = vi.fn();
const wis = vi.fn(async () => true);

function Schil({ Scherm }: { Scherm: ComponentType }) {
  const [poging, setPoging] = useState(0);
  return (
    <>
      <nav>De rest van het portaal</nav>
      <ErrorBoundary key={poging} fallback={<button onClick={() => setPoging((n) => n + 1)}>Opnieuw proberen</button>}>
        <Suspense fallback={<p>skelet</p>}><Scherm /></Suspense>
      </ErrorBoundary>
    </>
  );
}
/** Tijd laten lopen in kleine stappen: React mag tussen twee stappen renderen, zoals in een browser. */
async function laatLopen(ms: number) {
  for (let t = 0; t < ms; t += 50) await act(async () => { await vi.advanceTimersByTimeAsync(50); });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  bereik = false;
  herlaad.mockClear(); wis.mockClear();
  sessionStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async () => { if (!bereik) throw new TypeError('Failed to fetch'); return new Response(''); }));
  vi.stubGlobal('caches', { keys: vi.fn(async () => ['vhb-portaal-abc123']), delete: wis });
  Object.defineProperty(window, 'location', { value: { pathname: '/contacten', reload: herlaad }, writable: true });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe.each([['gewoon', false], ['StrictMode', true]] as const)('een scherm zonder bereik (%s)', (_naam, streng) => {
  it('laat het portaal staan, toont de fout één keer en haalt het scherm op zodra er weer bereik is', async () => {
    let pogingen = 0;
    const Scherm = lazyWithRetry(async () => {
      pogingen += 1;
      if (!bereik) throw new TypeError('Failed to fetch dynamically imported module');
      return { default: () => <p>Contacten</p> };
    }) as unknown as ComponentType;
    const inhoud = <Schil Scherm={Scherm} />;
    render(streng ? <StrictMode>{inhoud}</StrictMode> : inhoud);
    await laatLopen(10_000);
    expect(screen.getByText('De rest van het portaal')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Opnieuw proberen' })).toBeTruthy();
    expect(pogingen).toBe(2); // de gewone poging en één stille herkansing, daarna rust
    expect(herlaad).not.toHaveBeenCalled();
    expect(wis).not.toHaveBeenCalled();

    // Nog zonder bereik: opnieuw proberen probeert echt opnieuw, en eindigt weer op de knop.
    fireEvent.click(screen.getByRole('button', { name: 'Opnieuw proberen' }));
    await laatLopen(5_000);
    expect(pogingen).toBe(4);
    expect(screen.getByRole('button', { name: 'Opnieuw proberen' })).toBeTruthy();

    bereik = true;
    fireEvent.click(screen.getByRole('button', { name: 'Opnieuw proberen' }));
    await laatLopen(1_000);
    expect(screen.getByText('Contacten')).toBeTruthy();
    expect(herlaad).not.toHaveBeenCalled();
  });
});
