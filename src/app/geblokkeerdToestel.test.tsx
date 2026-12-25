import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useSessie, type SessieKoppelingen } from './useSessie';

/** Een geblokkeerd toestel: het bewaarde rooster en de bewaarde ritbladen gaan weg, het portaal zelf blijft staan. */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const koppelingen = (): { current: SessieKoppelingen } => ({
  current: {
    showToast: vi.fn(), wisToasts: vi.fn(), wisFouten: vi.fn(), resetPush: vi.fn(), resetAll: vi.fn(), setIsInitialLoad: vi.fn(),
    loadAppData: vi.fn(async () => undefined), fetchUsers: vi.fn(async () => undefined), setCurrentView: vi.fn(), currentView: 'dashboard',
  },
});

describe('een geblokkeerd toestel', () => {
  it.each([
    ['device_revoked', 'revoked'],
    ['device_pending', 'pending'],
  ])('%s: het bewaarde rooster en de ritbladen gaan weg', async (code, stand) => {
    const bewaard = new Set(['vhb-portaal-test', 'vhb-ritbladen', 'vhb-bijlagen-v1']);
    vi.stubGlobal('caches', { keys: async () => [...bewaard], delete: async (naam: string) => bewaard.delete(naam) });
    const { result } = renderHook(() => useSessie(koppelingen()));
    expect(result.current.deviceBlocked).toBeNull();
    await act(async () => { window.dispatchEvent(new CustomEvent('vhb-device-blocked', { detail: { code } })); });
    expect(result.current.deviceBlocked).toBe(stand);
    expect([...bewaard]).toEqual(['vhb-portaal-test']);
  });
});
