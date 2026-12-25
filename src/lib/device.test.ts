import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Het kenmerk van een toestel (28C). De beheerder keurt een toestel goed op
 * dit kenmerk. Verandert het, dan staat iemand die gisteren nog binnen kon
 * vandaag weer voor het wachtscherm. De naam is wat de beheerder in de lijst
 * te zien krijgt.
 */
const SLEUTEL = 'vhb-device-token';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** De module opnieuw laden, zoals een herlaad van de pagina doet: wat alleen in het geheugen stond is weg. */
const herlaad = async () => { vi.resetModules(); return import('./device'); };

/** Een browser die de opslag weigert: helemaal, of alleen bij het schrijven (vol, of strikte privacy). */
const weigerOpslag = (wat: 'alles' | 'schrijven') => {
  const nee = () => { throw new DOMException('The operation is insecure.', 'SecurityError'); };
  if (wat === 'alles') vi.spyOn(Storage.prototype, 'getItem').mockImplementation(nee);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(nee);
};

beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('het kenmerk van een toestel', () => {
  it('wordt één keer gemaakt en bewaard, en is na een herlaad nog hetzelfde', async () => {
    const { getDeviceToken } = await herlaad();
    const eerste = getDeviceToken();
    expect(eerste).toMatch(UUID);
    expect(window.localStorage.getItem(SLEUTEL)).toBe(eerste);
    expect(getDeviceToken()).toBe(eerste);
    expect((await herlaad()).getDeviceToken()).toBe(eerste);
  });

  it('een toestel dat al een kenmerk heeft, houdt het: er wordt niets overschreven', async () => {
    window.localStorage.setItem(SLEUTEL, 'kenmerk-van-vorig-jaar');
    const schrijven = vi.spyOn(Storage.prototype, 'setItem');
    const { getDeviceToken, deviceHeaders } = await herlaad();
    expect(getDeviceToken()).toBe('kenmerk-van-vorig-jaar');
    expect(deviceHeaders()).toEqual({ 'X-Device-Token': 'kenmerk-van-vorig-jaar' });
    expect(schrijven).not.toHaveBeenCalled();
  });

  it('elk toestel krijgt een ander kenmerk', async () => {
    const eerste = (await herlaad()).getDeviceToken();
    window.localStorage.clear();
    expect((await herlaad()).getDeviceToken()).not.toBe(eerste);
  });

  it.each(['alles', 'schrijven'] as const)('kan er niets bewaard worden (%s geweigerd), dan houdt het tabblad één kenmerk', async (wat) => {
    weigerOpslag(wat);
    const { getDeviceToken, deviceHeaders } = await herlaad();
    const eerste = getDeviceToken();
    expect(eerste).toMatch(UUID);
    expect([getDeviceToken(), getDeviceToken()]).toEqual([eerste, eerste]);
    expect(deviceHeaders()).toEqual({ 'X-Device-Token': eerste });
    // Zo is het vandaag: na een herlaad is er dan niets om op terug te vallen en is het een nieuw toestel.
    expect((await herlaad()).getDeviceToken()).not.toBe(eerste);
  });

  it('kan de browser geen kenmerk maken, dan vertrekt een vraag zonder, in plaats van te mislukken', async () => {
    vi.stubGlobal('crypto', {});
    const { getDeviceToken, deviceHeaders } = await herlaad();
    expect(() => getDeviceToken()).toThrow();
    expect(deviceHeaders()).toEqual({});
  });
});

describe('de naam van een toestel', () => {
  const UA = {
    iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
    ipad: 'Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
    android: 'Mozilla/5.0 (Linux; Android 16; Verzonnen A1) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Mobile Safari/537.36',
    mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15',
    windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36 Edg/151.0.0.0',
    linux: 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0',
  };
  /** @param viaScherm wat de browser antwoordt op de vraag of de app los draait; `null` = die vraag kent hij niet. */
  const naam = async (ua: string, viaScherm: boolean | null, viaSafari?: boolean) => {
    vi.stubGlobal('navigator', { userAgent: ua, ...(viaSafari === undefined ? {} : { standalone: viaSafari }) });
    vi.stubGlobal('matchMedia', viaScherm === null ? undefined : (vraag: string) => ({ matches: vraag === '(display-mode: standalone)' && viaScherm }));
    return (await herlaad()).deriveDeviceName();
  };

  it.each([
    ['iPhone', UA.iphone],
    ['iPad', UA.ipad],
    ['Android', UA.android],
    ['Mac', UA.mac],
    ['Windows-pc', UA.windows],
    ['Toestel', UA.linux],
  ])('%s, in de browser en als geïnstalleerde app', async (verwacht, ua) => {
    expect(await naam(ua, false)).toBe(`${verwacht} · browser`);
    expect(await naam(ua, true)).toBe(`${verwacht} · app`);
  });

  it('een iPhone meldt de geïnstalleerde app ook langs de eigen weg van Safari', async () => {
    expect(await naam(UA.iphone, false, true)).toBe('iPhone · app');
    expect(await naam(UA.iphone, null, true)).toBe('iPhone · app');
    expect(await naam(UA.iphone, false, false)).toBe('iPhone · browser');
    expect(await naam(UA.iphone, null, false)).toBe('iPhone · browser');
  });

  it('een browser die geen van beide kent, telt als browser', async () => {
    expect(await naam(UA.windows, null)).toBe('Windows-pc · browser');
  });
});
