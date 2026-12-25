import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { apiJson } from '../lib/api';
import type { LeaveRequest, User } from '../types';
import {
  BESLISREDEN_MAX, BESLIS_SLOT_MS, VerlofBeoordeling, dagenBovenVerlofLimiet,
  useVerlofLimieten, zonderZiekte, type VerlofBeoordelingActies,
} from './VerlofBeoordeling';

vi.mock('../lib/api', async (origineel) => ({
  ...await origineel<typeof import('../lib/api')>(),
  apiJson: vi.fn(),
}));

const users = ['Eerste', 'Tweede', 'Derde'].map((name, i) => ({
  id: String(i + 1), name, role: 'chauffeur', isActive: true,
})) as User[];
const aanvraag: LeaveRequest = {
  id: 'vraag', userId: '1', startDate: '2026-10-05', endDate: '2026-10-06',
  status: 'pending', type: 'betaald_verlof', createdAt: '2026-09-10T09:00:00Z',
};
const ander: LeaveRequest = { ...aanvraag, id: 'eerder', userId: '2', status: 'approved' };
const ziek: LeaveRequest = { ...ander, id: 'ziek', userId: '3', type: 'ziekte' };
const limieten = { standaard: 3, periodes: [], perDag: { '2026-10-06': 1 } };

beforeEach(() => {
  vi.stubGlobal('matchMedia', (media: string) => ({
    matches: true, media, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(apiJson).mockReset();
});

const acties = () => ({
  onDecide: vi.fn(), onCancel: vi.fn(), onClose: vi.fn(), onHistoriek: vi.fn(),
  isPlanner: true, today: '2026-10-06',
} satisfies VerlofBeoordelingActies);

function Paneel(props: VerlofBeoordelingActies) {
  const grenzen = useVerlofLimieten();
  return <VerlofBeoordeling {...props} aanvraag={aanvraag} users={users} shifts={[]}
    leaveRequests={[aanvraag, ander, ziek]} limieten={grenzen} wachtrij={<span>Volgende aanvraag</span>} />;
}

it('toont de opgehaalde daglimiet en geeft de aanvraag en haar getoonde status door', async () => {
  vi.mocked(apiJson).mockResolvedValue(limieten);
  const a = acties();
  render(<Paneel {...a} />);
  await screen.findByText('Boven de limiet');
  expect(apiJson).toHaveBeenCalledExactlyOnceWith('/api/verlof/limieten');
  expect(screen.getByText(/op 1 dag .*2 van 1/)).toBeTruthy();
  expect(screen.getByText('Tweede')).toBeTruthy();
  expect(screen.queryByText('Derde')).toBeNull();
  expect(screen.getByText('Volgende aanvraag')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Wijzigingsgeschiedenis' }));
  expect(a.onHistoriek).toHaveBeenCalledExactlyOnceWith(aanvraag);
  fireEvent.click(screen.getByRole('button', { name: 'Goedkeuren' }));
  await waitFor(() => expect(a.onDecide).toHaveBeenCalledExactlyOnceWith('vraag', 'approved', 'pending', undefined));
  expect(a.onCancel).not.toHaveBeenCalled();
  expect(a.onClose).not.toHaveBeenCalled();
});

it('laat een planner op de einddatum alleen het gekozen verlof annuleren', () => {
  const a = acties();
  render(<VerlofBeoordeling {...a} aanvraag={ander} users={users} shifts={[]}
    leaveRequests={[aanvraag, ander]} limieten={limieten} />);
  fireEvent.click(screen.getByRole('button', { name: 'Verlof annuleren' }));
  expect(a.onCancel).toHaveBeenCalledExactlyOnceWith('eerder');
  expect(a.onDecide).not.toHaveBeenCalled();
  expect(a.onClose).not.toHaveBeenCalled();
});

it('geeft de grenswaarden en de aparte dagtelling voor de kalender door', () => {
  expect(BESLIS_SLOT_MS).toBe(650);
  expect(BESLISREDEN_MAX).toBe(500);
  const verlofRequests = zonderZiekte([aanvraag, ander, ziek]);
  expect(verlofRequests).toEqual([aanvraag, ander]);
  expect(dagenBovenVerlofLimiet({ verlofRequests, users, limieten }, aanvraag.startDate, aanvraag.endDate, '1'))
    .toEqual([{ dag: '2026-10-06', afwezig: 2, limiet: 1 }]);
});
