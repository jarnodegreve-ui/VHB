import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WARMUP_VIEWS, warmViews } from './viewLoaders';

/**
 * Wat na het openen vooraf op het toestel van een chauffeur komt. Het rooster hoort daarbij: het
 * opent dan meteen, ook als het bereik intussen weg is. De lijst met bestanden per scherm komt
 * normaal uit de bouw en is hier verzonnen.
 */
const KAART: Record<string, string[]> = {
  'views/DashboardView': ['/assets/Dashboard.js'],
  'views/MijnDagView': ['/assets/MijnDag.js'],
  'views/ScheduleView': ['/assets/Rooster.js', '/assets/Rooster-deel.js'],
  'views/DiversionsView': ['/assets/Omleidingen.js'],
  'views/SwapRequestsView': ['/assets/Dienstruil.js'],
};
let gehaald: string[];

beforeEach(() => {
  vi.useFakeTimers();
  gehaald = [];
  vi.stubGlobal('__VHB_VIEW_CHUNKS__', KAART);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => { gehaald.push(url); return new Response(''); }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('vooraf op het toestel van een chauffeur', () => {
  it('komt ook het rooster, met al zijn onderdelen', async () => {
    const stop = warmViews(WARMUP_VIEWS.chauffeur);
    window.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(3000);
    stop();
    expect(gehaald).toEqual(expect.arrayContaining(['/assets/Rooster.js', '/assets/Rooster-deel.js']));
    expect(gehaald).toEqual(expect.arrayContaining(['/assets/Dashboard.js', '/assets/MijnDag.js', '/assets/Omleidingen.js']));
  });
});
