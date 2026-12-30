import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';

const { statusMock, bewaarMock } = vi.hoisted(() => ({ statusMock: vi.fn(), bewaarMock: vi.fn() }));
vi.mock('../lib/tweeStaps', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/tweeStaps')>(),
  leesTweeStapsStatus: statusMock,
}));
vi.mock('../lib/api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/api')>(),
  apiJson: vi.fn(async () => ({ staf: true, mfaVerplicht: false, aal: 'aal2', aanmeldingen: [] })),
}));
vi.mock('../lib/dashboardVoorkeuren', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/dashboardVoorkeuren')>(),
  bewaarVoorkeurDeel: bewaarMock,
}));

import { InstellingenView } from './InstellingenView';
import { STARTSCHERM_KEY } from '../lib/startscherm';
import type { WerkVoorkeurenBij } from '../app/useSessie';
import type { DashboardVoorkeuren, User } from '../types';

const ADMIN = { id: '1', name: 'Annelies Admin', email: 'admin@vhb.be', role: 'admin', isActive: true } as unknown as User;
const PLANNER = { id: '2', name: 'Pieter Planner', email: 'planner@vhb.be', role: 'planner', isActive: true } as unknown as User;

/** Instellingen met het profiel in state, zoals in de app (useSessie). */
function Proef({ start, metSetter = true }: { start: User; metSetter?: boolean }) {
  const [user, setUser] = useState<User>(start);
  const werkVoorkeurenBij: WerkVoorkeurenBij = (userId, wijzig) =>
    setUser((u) => (String(u.id) === userId ? { ...u, dashboardVoorkeuren: wijzig(u.dashboardVoorkeuren) } : u));
  return (
    <InstellingenView
      user={user}
      theme="light"
      onToggleTheme={() => {}}
      pushBeschikbaar={false}
      pushEnabled={false}
      onTogglePush={() => {}}
      onChangePassword={() => {}}
      onAgenda={() => {}}
      onProbleem={() => {}}
      onLogout={() => {}}
      onNavigate={() => {}}
      onVoorkeuren={metSetter ? werkVoorkeurenBij : undefined}
    />
  );
}

beforeEach(() => {
  statusMock.mockResolvedValue({ factorId: null, huidig: 'aal1', volgend: 'aal1' });
  bewaarMock.mockReset();
  bewaarMock.mockImplementation(async (patch: Partial<DashboardVoorkeuren>) => ({ verborgen: [], volgorde: [], ...patch }));
  localStorage.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, onchange: null,
    addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Instellingen › Weergave › Onderbalk (14-12)', () => {
  it('alleen een admin ziet de rij', () => {
    render(<Proef start={ADMIN} />);
    expect(screen.getByText('Onderbalk')).toBeTruthy();
    expect(screen.getByText(/Onderaan je telefoon staan Dashboard, Live voertuigen, Verlof, Dienstruil, Vervaldata en Meer\./)).toBeTruthy();
    cleanup();
    render(<Proef start={PLANNER} />);
    expect(screen.queryByText('Onderbalk')).toBeNull();
    cleanup();
    render(<Proef start={ADMIN} metSetter={false} />);
    expect(screen.queryByText('Onderbalk')).toBeNull();
  });

  it('de uitleg noemt de eigen balk', () => {
    render(<Proef start={{ ...ADMIN, dashboardVoorkeuren: { verborgen: [], volgorde: [], onderbalk: ['bezetting', 'looncontrole'] } }} />);
    expect(screen.getByText(/staan Dashboard, Maandplanning, Looncontrole en Meer\./)).toBeTruthy();
  });

  it('een wijziging aan de balk zet een net gekozen startscherm niet terug', async () => {
    render(<Proef start={ADMIN} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Startscherm' }), { target: { value: 'rooster' } });
    await waitFor(() => expect(bewaarMock).toHaveBeenCalledWith({ startscherm: 'rooster' }));
    expect(localStorage.getItem(STARTSCHERM_KEY)).toBe('rooster');

    fireEvent.click(screen.getByRole('button', { name: 'Aanpassen' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Vervaldata uit de balk halen' }));
    // De balk heeft een nieuw profiel gekregen; de spiegel van het
    // startscherm mag daarop niet de waarde van bij het aanmelden terugzetten.
    expect(screen.getByText(/staan Dashboard, Live voertuigen, Verlof, Dienstruil en Meer\./)).toBeTruthy();
    expect(localStorage.getItem(STARTSCHERM_KEY)).toBe('rooster');
  });
});
