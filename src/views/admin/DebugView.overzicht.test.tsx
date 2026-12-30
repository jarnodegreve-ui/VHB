import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { DebugView } from './DebugView';

const { apiFetch, apiJson, opslaan } = vi.hoisted(() => ({
  apiFetch: vi.fn(), apiJson: vi.fn(), opslaan: vi.fn(),
}));
vi.mock('../../lib/api', () => ({ apiFetch, apiJson }));
vi.mock('../../lib/appVersion', () => ({
  BUILD_INFO: { version: '2.1', sha: null, builtAt: '2026-07-11T08:00:00Z' },
  RELEASE: 'proef', getServiceWorkerVersion: async () => 'proefcache',
}));
vi.mock('../../lib/useOnline', () => ({ useOnline: () => true, isOnlineNu: () => true }));
vi.mock('./OcpiCard', () => ({ OcpiCard: () => null }));

const tijd = '2026-07-11T08:00:00Z';
const details = {
  env: 'proef', time: tijd, supabase: 'configured', tables: { voorbeeld: 'OK' },
  smtp: { status: 'configured', host: 'post.example.invalid', from: 'test@example.invalid' },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-11T12:00:00Z') });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Geen netwerk in de proef'); }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  const netwerk = globalThis.fetch;
  vi.unstubAllGlobals();
  expect(netwerk).not.toHaveBeenCalled();
  expect(opslaan).not.toHaveBeenCalled();
  expect(apiJson.mock.calls).toEqual([['/api/client-errors']]);
  expect(apiFetch.mock.calls.map(([pad]) => pad).sort()).toEqual([
    '/api/client-errors?groepeer=1', '/api/health/details', '/api/health/schema',
  ]);
  expect(apiFetch.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
});

async function toon(antwoord: unknown) {
  apiJson.mockResolvedValue([{ id: 'meting', createdAt: tijd, source: 'prestatie', message: 'LCP 5000 ms' }]);
  apiFetch.mockImplementation(async (pad: string) => {
    if (pad === '/api/health/details') return Response.json(details);
    if (pad === '/api/health/schema') return Response.json({ ok: true, migraties: { ontbrekend: [] } });
    if (pad === '/api/client-errors?groepeer=1') return Response.json(antwoord);
    throw new Error('Onverwacht verzoek');
  });
  render(<DebugView currentUser={{ id: 'proef', employeeId: 'proef', name: 'Beheer', role: 'admin' }}
    shifts={[]} services={[]} onSaveShifts={opslaan} onNavigate={vi.fn()} />);
  await screen.findByText('Schema-controle');
}

function kaart(naam: string) {
  return within(screen.getByText(naam).closest<HTMLElement>('.surface-card')!);
}

describe('Foutopvolging en statuskaarten', () => {
  it('houdt de eerste 25 losse meldingen in volgorde, apart van de laadtijd', async () => {
    await toon(Array.from({ length: 26 }, (_, i) => ({
      id: i, source: i === 0 ? undefined : 'proefbron', createdAt: tijd, message: 'Proefmelding ' + (i + 1),
    })));
    const fouten = kaart('Fouten');
    expect(fouten.getAllByText(/^Proefmelding /).map((el) => el.textContent))
      .toEqual(Array.from({ length: 25 }, (_, i) => 'Proefmelding ' + (i + 1)));
    expect(fouten.getByText('onbekend')).toBeTruthy();
    expect(fouten.getAllByText('proefbron')).toHaveLength(24);
    expect(fouten.queryByText(/LCP/)).toBeNull();
    expect(kaart('Laadtijd bij gebruikers').getByText('1 in 14 dagen')).toBeTruthy();
  });

  it('houdt versie, e-mailknop, tabellen en de lege foutenlijst bij hun eigen kaart', async () => {
    await toon([]);
    expect(kaart('Versie').getByText('proefcache')).toBeTruthy();
    const mail = kaart('E-mail');
    expect(mail.getByText(details.smtp.host)).toBeTruthy();
    expect(mail.getByRole('button', { name: 'Stuur testmail naar mezelf' })).toBeTruthy();
    expect(kaart('Tabellen en migraties').getByText('voorbeeld')).toBeTruthy();
    expect(kaart('Fouten').getByText('Geen fouten gerapporteerd.')).toBeTruthy();
  });
});
