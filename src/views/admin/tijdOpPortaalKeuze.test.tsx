import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { WerkVoorkeurenBij } from '../../app/useSessie';
import type { AanwezigheidSessie } from '../../lib/aanwezigheid';
import type { DashboardVoorkeuren, User } from '../../types';
import { ActivityLogView } from './ActivityLogView';

/**
 * Wie meetelt in "Tijd op portaal" is een keuze van het account. Ze telt meteen, en ze zit in de
 * geladen gegevens van wie aangemeld is: weg van Activiteit en terug blijft ze dus staan, ook
 * zonder opnieuw te laden. Vaste klok (maandag 21 december 2026, 13 uur), verzonnen personen.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BEHEER: User = { id: 'b1', name: 'Test Beheerder', role: 'admin', employeeId: 'b1', isActive: true, dashboardVoorkeuren: { verborgen: ['documenten'], volgorde: [] } };
const periode = (userId: string, naam: string, van: string, tot: string): AanwezigheidSessie => ({ userId, naam, rol: 'chauffeur', van: `2026-12-21T${van}:00.000Z`, tot: `2026-12-21T${tot}:00.000Z` });
const AANWEZIG = [periode('c1', 'Anna Voorbeeld', '07:00', '09:00'), periode('c2', 'Bert Voorbeeld', '08:00', '09:00'), periode('c3', 'Celia Voorbeeld', '08:30', '09:00')];

let sessie: User;
let bewaard: unknown[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date('2026-12-21T12:00:00Z') });
  bewaard = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    expect(url).toBe('/api/me/voorkeuren');
    const { dashboard } = JSON.parse(String(init?.body)) as { dashboard: Partial<DashboardVoorkeuren> };
    bewaard.push(dashboard);
    return Response.json({ dashboardVoorkeuren: { verborgen: ['documenten'], volgorde: [], ...dashboard } });
  }));
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

/** Activiteit met de aangemelde gebruiker in het geheugen, zoals in de app. `open` = staat het scherm open. */
function App({ open }: { open: boolean }) {
  const [user, setUser] = useState(BEHEER);
  sessie = user;
  const werkVoorkeurenBij: WerkVoorkeurenBij = (userId, wijzig) =>
    setUser((u) => (String(u.id) === userId ? { ...u, dashboardVoorkeuren: wijzig(u.dashboardVoorkeuren) } : u));
  return open ? <ActivityLogView entries={[]} aanwezigheid={AANWEZIG} currentUser={user} werkVoorkeurenBij={werkVoorkeurenBij} /> : null;
}
const tegel = () => screen.getByRole('button', { name: /^Tijd op portaal, .* Kies wie meetelt$/ });
const teltMee = (naam: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: `${naam} telt mee` });
const vinkjes = () => AANWEZIG.map(({ naam }) => teltMee(naam).checked);

describe('Tijd op portaal: wie telt mee', () => {
  it('telt elke keuze meteen, houdt ze samen bij de gebruiker en toont ze nog na een ander scherm', async () => {
    const { rerender } = render(<App open />);
    expect(tegel().textContent).toBe('vandaag, 3 personen');
    fireEvent.click(tegel());
    expect(vinkjes()).toEqual([true, true, true]);

    fireEvent.click(teltMee('Bert Voorbeeld'));
    expect(vinkjes()).toEqual([true, false, true]);
    expect(tegel().textContent).toBe('vandaag, 2 personen, zonder 1');
    // Een tweede keuze komt bij de eerste.
    fireEvent.click(teltMee('Celia Voorbeeld'));
    expect(vinkjes()).toEqual([true, false, false]);
    expect(tegel().textContent).toBe('vandaag, 1 persoon, zonder 2');
    expect(sessie.dashboardVoorkeuren).toEqual({ verborgen: ['documenten'], volgorde: [], tijdNietMee: ['c2', 'c3'] });

    // Weg van het scherm: de twee keuzes vertrekken meteen, in één keer.
    expect(bewaard).toEqual([]);
    rerender(<App open={false} />);
    await act(async () => {});
    expect(bewaard).toEqual([{ tijdNietMee: ['c2', 'c3'] }]);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(bewaard).toHaveLength(1);
    rerender(<App open />);
    expect(tegel().textContent).toBe('vandaag, 1 persoon, zonder 2');
    expect(sessie.dashboardVoorkeuren).toEqual({ verborgen: ['documenten'], volgorde: [], tijdNietMee: ['c2', 'c3'] });
  });
});
