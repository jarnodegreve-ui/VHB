import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BEWAAR_ELKE_MS,
  GEDEELD_TOESTEL_KEY,
  INACTIVITEIT_MS,
  LAATSTE_ACTIVITEIT_KEY,
  leesLaatsteActiviteit,
  startNaStilte,
  stilteVerlopen,
  useInactiviteitsUitlog,
  vergeetLaatsteActiviteit,
  zetGedeeldToestel,
} from './inactiviteit';

/**
 * Het half uur van een gedeeld toestel loopt door als de pagina dicht is
 * (04-12): de hook bewaart het moment van de laatste activiteit, en de start
 * van een volgende pagina leest of dat half uur om is. De afmelding zelf en
 * wat de start ermee doet, staan in e2e/uitloggen.spec.ts.
 */
const NU = new Date('2026-12-04T10:00:00Z').getTime();
const MINUUT = 60 * 1000;
const bewaard = () => window.localStorage.getItem(LAATSTE_ACTIVITEIT_KEY);
const tik = () => window.dispatchEvent(new Event('pointerdown'));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NU);
  window.localStorage.clear();
});
afterEach(() => { vi.useRealTimers(); });

describe('stilteVerlopen', () => {
  it('pas vanaf een half uur na het bewaarde moment', () => {
    expect(stilteVerlopen(NU - INACTIVITEIT_MS + 1, NU)).toBe(false);
    expect(stilteVerlopen(NU - INACTIVITEIT_MS, NU)).toBe(true);
    expect(stilteVerlopen(NU - 8 * 60 * MINUUT, NU)).toBe(true);
  });

  it('zonder bewaard moment nooit, en een moment in de toekomst ook niet', () => {
    expect(stilteVerlopen(null, NU)).toBe(false);
    expect(stilteVerlopen(NU + 5 * MINUUT, NU)).toBe(false);
  });
});

describe('leesLaatsteActiviteit', () => {
  it('geeft het bewaarde moment, en null voor niets of onleesbaars', () => {
    expect(leesLaatsteActiviteit()).toBeNull();
    for (const ruw of ['', 'gisteren', '0', '-5', 'NaN', 'Infinity']) {
      window.localStorage.setItem(LAATSTE_ACTIVITEIT_KEY, ruw);
      expect(leesLaatsteActiviteit(), ruw).toBeNull();
    }
    window.localStorage.setItem(LAATSTE_ACTIVITEIT_KEY, String(NU));
    expect(leesLaatsteActiviteit()).toBe(NU);
  });
});

describe('startNaStilte', () => {
  const zet = (gedeeld: boolean, moment: number | null) => {
    if (gedeeld) window.localStorage.setItem(GEDEELD_TOESTEL_KEY, '1');
    if (moment !== null) window.localStorage.setItem(LAATSTE_ACTIVITEIT_KEY, String(moment));
  };

  it('gedeeld toestel met een moment van meer dan een half uur geleden', () => {
    zet(true, NU - 31 * MINUUT);
    expect(startNaStilte()).toBe(true);
  });

  it('niet binnen het half uur', () => {
    zet(true, NU - 29 * MINUUT);
    expect(startNaStilte()).toBe(false);
  });

  it('niet zonder de schakelaar, hoe oud het moment ook is', () => {
    zet(false, NU - 8 * 60 * MINUUT);
    expect(startNaStilte()).toBe(false);
  });

  it('niet zonder bewaard moment: een toestel dat de regel nog niet kende start zoals vroeger', () => {
    zet(true, null);
    expect(startNaStilte()).toBe(false);
  });
});

describe('useInactiviteitsUitlog bewaart het moment van de laatste activiteit', () => {
  it('zet het moment bij het aangaan, en niets zolang de hook uit staat', () => {
    const uit = renderHook(() => useInactiviteitsUitlog(false, vi.fn()));
    tik();
    expect(bewaard()).toBeNull();
    uit.unmount();

    renderHook(() => useInactiviteitsUitlog(true, vi.fn()));
    expect(bewaard()).toBe(String(NU));
  });

  it('schrijft bij activiteit hoogstens één keer per interval', () => {
    const schrijf = vi.spyOn(Storage.prototype, 'setItem');
    renderHook(() => useInactiviteitsUitlog(true, vi.fn()));
    expect(schrijf).toHaveBeenCalledTimes(1);

    // Een reeks aanrakingen binnen het interval: geen nieuwe schrijfactie.
    for (let i = 0; i < 20; i++) {
      vi.advanceTimersByTime(BEWAAR_ELKE_MS / 40);
      tik();
    }
    expect(schrijf).toHaveBeenCalledTimes(1);
    expect(bewaard()).toBe(String(NU));

    // Na het interval wel, met het moment van die aanraking.
    vi.advanceTimersByTime(BEWAAR_ELKE_MS);
    tik();
    expect(schrijf).toHaveBeenCalledTimes(2);
    expect(bewaard()).toBe(String(Date.now()));
    schrijf.mockRestore();
  });

  it('activiteit in een verborgen tabblad telt niet', () => {
    renderHook(() => useInactiviteitsUitlog(true, vi.fn()));
    const zichtbaar = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    vi.advanceTimersByTime(5 * MINUUT);
    tik();
    expect(bewaard()).toBe(String(NU));
    zichtbaar.mockRestore();
  });

  it('de teller in de pagina blijft de maat: na een half uur stilte vuurt de afmelding één keer', () => {
    const onUitlog = vi.fn();
    renderHook(() => useInactiviteitsUitlog(true, onUitlog));
    vi.advanceTimersByTime(20 * MINUUT);
    tik();
    vi.advanceTimersByTime(29 * MINUUT);
    expect(onUitlog).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2 * MINUUT);
    expect(onUitlog).toHaveBeenCalledTimes(1);
    // Het bewaarde moment is dat van de laatste aanraking, niet van de afmelding.
    expect(bewaard()).toBe(String(NU + 20 * MINUUT));
  });

  it('werkt ook als de opslag weigert', () => {
    const schrijf = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('vol'); });
    const onUitlog = vi.fn();
    renderHook(() => useInactiviteitsUitlog(true, onUitlog));
    tik();
    vi.advanceTimersByTime(31 * MINUUT);
    expect(onUitlog).toHaveBeenCalledTimes(1);
    schrijf.mockRestore();
  });
});

describe('het bewaarde moment vergeten', () => {
  it('de schakelaar uitzetten haalt het moment weg; aanzetten laat het aan de hook', () => {
    window.localStorage.setItem(LAATSTE_ACTIVITEIT_KEY, String(NU - 45 * MINUUT));
    zetGedeeldToestel(true);
    expect(bewaard()).toBe(String(NU - 45 * MINUUT));
    zetGedeeldToestel(false);
    expect(bewaard()).toBeNull();
    expect(window.localStorage.getItem(GEDEELD_TOESTEL_KEY)).toBeNull();
  });

  it('vergeetLaatsteActiviteit laat de schakelaar staan', () => {
    window.localStorage.setItem(GEDEELD_TOESTEL_KEY, '1');
    window.localStorage.setItem(LAATSTE_ACTIVITEIT_KEY, String(NU));
    vergeetLaatsteActiviteit();
    expect(bewaard()).toBeNull();
    expect(window.localStorage.getItem(GEDEELD_TOESTEL_KEY)).toBe('1');
  });
});
