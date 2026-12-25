import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { User } from '../types';
import { STARTSCHERM_KEY } from '../lib/startscherm';
import { InstellingenView } from './InstellingenView';

const { bewaar } = vi.hoisted(() => ({ bewaar: vi.fn() }));
vi.mock('../lib/api', async (origineel) => ({
  ...await origineel<typeof import('../lib/api')>(),
  apiJson: async (pad: string) => pad === '/api/me/toestellen'
    ? { beschikbaar: true, gateActief: false, toestellen: [] }
    : { staf: false, mfaVerplicht: false, aal: 'aal1', aanmeldingen: [] },
}));
vi.mock('../lib/dashboardVoorkeuren', async (origineel) => ({
  ...await origineel<typeof import('../lib/dashboardVoorkeuren')>(), bewaarVoorkeurDeel: bewaar,
}));

afterEach(() => {
  cleanup();
  localStorage.removeItem(STARTSCHERM_KEY);
  vi.unstubAllGlobals();
});

it('koppelt de knoppen en de startkeuze aan hun eigen actie', async () => {
  vi.stubGlobal('matchMedia', (media: string) => ({
    media, matches: false,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
  }));
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Geen netwerk in deze proef'); }));
  const user = { id: '3', name: 'Ploeg A', role: 'chauffeur', email: 'ploeg@example.invalid', isActive: true } as User;
  const acties = {
    onToggleTheme: vi.fn(), onTogglePush: vi.fn(), onChangePassword: vi.fn(),
    onAgenda: vi.fn(), onProbleem: vi.fn(), onLogout: vi.fn(), onNavigate: vi.fn(),
  };
  render(<InstellingenView user={user} theme="light" pushBeschikbaar pushEnabled={false} {...acties} />);
  expect(screen.getByText(user.email!)).toBeTruthy();
  const start = screen.getByLabelText('Startscherm') as HTMLSelectElement;
  fireEvent.change(start, { target: { value: 'rooster' } });
  await waitFor(() => expect(start.disabled).toBe(false));
  expect(start.value).toBe('rooster');
  expect(localStorage.getItem(STARTSCHERM_KEY)).toBe('rooster');
  expect(bewaar.mock.calls).toEqual([[{ startscherm: 'rooster' }]]);

  for (const [knop, actie] of [
    ['Wijzigen', acties.onChangePassword], ['Koppelen', acties.onAgenda],
    ['Melden', acties.onProbleem], ['Uitloggen', acties.onLogout],
  ] as const) {
    vi.clearAllMocks();
    fireEvent.click(screen.getByRole('button', { name: knop }));
    expect(actie).toHaveBeenCalledTimes(1);
    expect(Object.values(acties).filter((fn) => fn.mock.calls.length)).toEqual([actie]);
  }
});
