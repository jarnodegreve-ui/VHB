import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { User } from '../types';

vi.mock('../views/PrintLeaveYearView', () => ({ PrintLeaveYearView: () => <p>het blad</p> }));

const { default: PrintModus } = await import('./PrintModus');

/**
 * Het verlofjaar op papier: het blad opent meteen de printdialoog, dus het mag er
 * pas staan als vaststaat welke dagen niet meetellen. Konden de extra vrije dagen
 * niet laden, dan komt er geen blad met een saldo dat niet klopt.
 */
const IK = { id: 'c1', name: 'Test Chauffeur', role: 'chauffeur' } as User;
type Staat = { geslaagd: boolean; mislukt: boolean };
const toon = (feestdagen: Staat | undefined, isInitialLoad = false) => render(
  <PrintModus currentUser={IK} users={[IK]} shifts={[]} leaveRequests={[]} isInitialLoad={isInitialLoad} feestdagen={feestdagen} onGeenBlad={() => {}} />,
);

beforeEach(() => { window.history.replaceState({}, '', '/?print-verlof-driver=c1&print-verlof-jaar=2026'); });
afterEach(() => { cleanup(); window.history.replaceState({}, '', '/'); });

describe('verlofjaar op papier', () => {
  it('zijn ze er, dan staat het blad er', async () => {
    toon({ geslaagd: true, mislukt: false });
    await waitFor(() => expect(screen.getByText('het blad')).toBeTruthy());
  });

  it('wacht op de extra vrije dagen', async () => {
    toon(undefined);
    await new Promise((klaar) => setTimeout(klaar, 50));
    expect(screen.queryByText('het blad')).toBeNull();
    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('konden ze niet laden, dan zegt het tabblad dat en komt er geen blad', async () => {
    toon({ geslaagd: false, mislukt: true });
    await new Promise((klaar) => setTimeout(klaar, 50));
    expect(screen.queryByText('het blad')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('De extra vrije dagen konden niet laden');
    expect(screen.getByRole('button', { name: 'Opnieuw proberen' })).toBeTruthy();
  });
});
