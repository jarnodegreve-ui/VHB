import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ToastEventDetail } from '../../lib/ui';
import { DebugView } from './DebugView';

/**
 * De back-up die de beheerder zelf downloadt: ontbreekt er een deel, dan zegt de
 * kaart dat, en ze blijft het zeggen. Alleen verzonnen gegevens.
 */
const { apiFetch, apiJson } = vi.hoisted(() => ({ apiFetch: vi.fn(), apiJson: vi.fn() }));
vi.mock('../../lib/api', () => ({ apiFetch, apiJson }));
vi.mock('../../lib/useOnline', () => ({ useOnline: () => true, isOnlineNu: () => true }));
vi.mock('./OcpiCard', () => ({ OcpiCard: () => null }));

const ADVIES = 'Download de back-up beter opnieuw en bewaar dan het nieuwe bestand.';
const WERK = `Back-up onvolledigIn het bestand van do 5 nov, 14:05 ontbreekt een deel dat niet gelezen kon worden: werkprestaties. ${ADVIES}`;
const ONBEKEND = 'Niet zeker of de back-up volledig isDe server zei niet of alles in het bestand van do 5 nov, 14:05 zit. Vernieuw de pagina en download de back-up opnieuw.';
/** Elke tekst die over een onvolledige back-up kan gaan. */
const WAARSCHUWT = /onvolledig|ontbre|niet zeker/i;

const BESTAND = new Blob(['{}'], { type: 'application/json' });
/** Een antwoord met de namen in de kop, met een kop van tekst, of zonder kop.
 *  Alleen als bestand te lezen: voor de browser is het te groot om te ontleden. */
const antwoord = (kop?: string[] | string, blob: () => Promise<Blob> = async () => BESTAND) => {
  const headers = new Headers(kop === undefined ? {} : { 'x-backup-ontbreekt': Array.isArray(kop) ? encodeURIComponent(JSON.stringify(kop)) : kop });
  const nooit = () => { throw new Error('Het bestand wordt niet gelezen'); };
  return { ok: true, status: 200, headers, blob, json: nooit, text: nooit, arrayBuffer: nooit };
};
const mislukt = () => ({ ok: false, status: 500, headers: new Headers(), json: async () => ({ error: 'Back-up genereren is mislukt' }) });

let backups: Array<(uitkomst: unknown) => void> = [];
let toasts: ToastEventDetail[] = [];
const opToast = (e: Event) => { toasts.push((e as CustomEvent<ToastEventDetail>).detail); };
const scrollen = vi.fn();
let bewaard: ReturnType<typeof vi.spyOn>;

const rust = () => act(async () => { await new Promise((klaar) => setTimeout(klaar, 0)); });
const wisPrive = () => act(() => { window.dispatchEvent(new Event('vhb-wis-prive')); });

const zetDeelblad = (share?: () => Promise<void>) => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (q: string) => ({ matches: !!share && q.includes('standalone'), media: q, addEventListener: () => {}, removeEventListener: () => {} }) });
  Object.defineProperty(navigator, 'share', { configurable: true, value: share });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: share ? () => true : undefined });
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-05T13:05:00Z') });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Geen netwerk in deze proef'); }));
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:proef') });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollen });
  bewaard = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  zetDeelblad();
  backups = [];
  apiFetch.mockImplementation((pad: string) => {
    if (pad === '/api/backup') return new Promise((klaar, fout) => { backups.push((uitkomst) => (uitkomst instanceof Error ? fout(uitkomst) : klaar(uitkomst))); });
    if (pad === '/api/health/schema') return Promise.resolve(Response.json({ ok: true, migraties: { ontbrekend: [], registerFout: null } }));
    if (pad === '/api/health/details') return Promise.resolve(Response.json({ tables: {} }));
    return Promise.resolve(Response.json({ groepen: [], statusBeschikbaar: true }));
  });
  apiJson.mockResolvedValue([]);
  // De melding leeft langer dan het scherm: begin elke proef zonder.
  wisPrive();
  toasts = [];
  window.addEventListener('vhb-toast', opToast);
});
afterEach(() => {
  cleanup();
  window.removeEventListener('vhb-toast', opToast);
  zetDeelblad();
  delete (Element.prototype as Partial<Element>).scrollIntoView;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const open = async () => {
  const onNavigate = vi.fn();
  const { unmount } = render(<DebugView currentUser={{ id: 'test', name: 'Testbeheer', employeeId: 'test', role: 'admin' }}
    shifts={[]} services={[]} onSaveShifts={vi.fn()} onNavigate={onNavigate} />);
  await rust();
  return { sluit: unmount, onNavigate };
};
const kaart = () => screen.getByRole('heading', { name: 'Back-up' }).closest<HTMLElement>('.surface-card')!;
const knop = () => within(kaart()).getByRole<HTMLButtonElement>('button', { name: /^(Download back-up|Opnieuw downloaden|Exporteren…)$/ });
const tekst = () => kaart().textContent ?? '';
const begin = () => { fireEvent.click(knop()); return backups.length - 1; };
const komtAan = async (nr: number, uitkomst: unknown) => { backups[nr]?.(uitkomst); await rust(); };
const download = async (uitkomst: unknown) => { await komtAan(begin(), uitkomst); };

describe('er ontbreekt een deel', () => {
  it('het bestand komt er, en de kaart zegt wat erin ontbreekt en wat je best doet', async () => {
    await open();
    await download(antwoord(['werkprestaties']));
    expect(URL.createObjectURL).toHaveBeenCalledWith(BESTAND);
    expect(bewaard).toHaveBeenCalledTimes(1);
    expect(tekst()).toContain(WERK);
    expect(within(kaart()).getByRole('status').textContent).toBe(WERK);
    expect(knop().textContent).toBe('Opnieuw downloaden');
    // De kaart staat open: daar hoort geen tweede bericht over dezelfde zaak bij.
    expect(toasts.map((t) => t.tone)).toEqual(['success']);
  });

  it.each([
    [['defecten', 'looncodes'], 'ontbreken 2 delen die niet gelezen konden worden: defecten en looncodes.'],
    [['defecten', 'werkprestaties', 'looncodes'], 'ontbreken 3 delen die niet gelezen konden worden: defecten, werkprestaties en looncodes.'],
  ])('meer dan één deel: %j', async (namen, zin) => {
    await open();
    await download(antwoord(namen));
    expect(tekst()).toContain(`Back-up onvolledigIn het bestand van do 5 nov, 14:05 ${zin} ${ADVIES}`);
  });

  it('de melding gaat niet vanzelf weg, en staat er nog als je van het scherm weggaat en terugkomt', async () => {
    const eerste = await open();
    await download(antwoord(['werkprestaties']));
    eerste.sluit();
    vi.setSystemTime(new Date('2026-11-05T16:00:00Z'));
    await open();
    expect(tekst()).toContain(WERK);
    // Wat er al stond, wordt niet opnieuw voorgelezen en trekt het scherm niet mee.
    expect(within(kaart()).queryByRole('status')).toBeNull();
    expect(scrollen).toHaveBeenCalledTimes(1);
  });

  it('wie intussen verder keek, krijgt de melding in beeld, met de knop erbij', async () => {
    await open();
    await download(antwoord(['werkprestaties']));
    expect(scrollen).toHaveBeenCalledTimes(1);
    expect(scrollen.mock.calls[0][0]).toMatchObject({ block: 'nearest' });
    expect((scrollen.mock.contexts[0] as HTMLElement).textContent).toBe(`${WERK}Opnieuw downloaden`);
  });
});

describe('een volgende download', () => {
  const metMelding = async () => { const scherm = await open(); await download(antwoord(['werkprestaties'])); return scherm; };

  it('alles zit erin: de melding gaat weg', async () => {
    await metMelding();
    expect(tekst()).toContain(WERK);
    await download(antwoord([]));
    expect(tekst()).not.toMatch(WAARSCHUWT);
    expect(knop().textContent).toBe('Download back-up');
    expect(bewaard).toHaveBeenCalledTimes(2);
  });

  it('er ontbreekt weer iets: de melding gaat over het nieuwe bestand', async () => {
    await metMelding();
    vi.setSystemTime(new Date('2026-11-05T13:30:00Z'));
    await download(antwoord(['defecten']));
    expect(tekst()).toContain(`In het bestand van do 5 nov, 14:30 ontbreekt een deel dat niet gelezen kon worden: defecten. ${ADVIES}`);
    expect(tekst()).not.toMatch(/werkprestaties|14:05/);
  });

  it('zolang hij loopt blijft de melding staan', async () => {
    await metMelding();
    const nr = begin();
    await rust();
    expect([knop().textContent, knop().disabled]).toEqual(['Exporteren…', true]);
    expect(tekst()).toContain(WERK);
    await komtAan(nr, antwoord([]));
  });

  it.each([
    ['de server geeft een fout', () => mislukt()],
    ['er is geen verbinding', () => new TypeError('Failed to fetch')],
    ['de verbinding valt halverwege weg', () => antwoord([], async () => { throw new TypeError('network error'); })],
  ])('hij mislukt, %s: de melding over het vorige bestand blijft staan', async (_geval, uitkomst) => {
    await metMelding();
    toasts = [];
    await download(uitkomst());
    expect(bewaard).toHaveBeenCalledTimes(1);
    expect(toasts.map((t) => [t.tone, t.action?.label])).toEqual([['error', 'Opnieuw proberen']]);
    expect(toasts[0].message).toMatch(/^Back-up downloaden is mislukt\. /);
    expect(tekst()).toContain(WERK);
    expect(knop().disabled).toBe(false);
  });

  it('"Opnieuw proberen" na een fout start er één, ook bij twee tikken', async () => {
    await open();
    await download(mislukt());
    const opnieuw = toasts[0].action!;
    act(() => { opnieuw.run(); opnieuw.run(); });
    expect(backups).toHaveLength(2);
    await komtAan(1, antwoord(['werkprestaties']));
    expect(tekst()).toContain(WERK);
  });

  it('je sluit het deelblad zonder te bewaren: er is geen nieuw bestand, dus er verandert niets', async () => {
    await metMelding();
    zetDeelblad(async () => { throw Object.assign(new Error('weg'), { name: 'AbortError' }); });
    await download(antwoord([]));
    expect(tekst()).toContain(WERK);
  });
});

describe('de server zegt niet of alles erin zit', () => {
  it.each([
    ['geen kop, een oudere server', undefined],
    ['een kop die niet te lezen is', '%'],
    ['geen lijst', encodeURIComponent('{"a":1}')],
    ['geen namen', encodeURIComponent('[1]')],
    ['een lege naam', encodeURIComponent('[""]')],
    ['een lege kop', ''],
  ])('%s: dan zegt het scherm dat, en niet dat er iets ontbreekt of dat alles in orde is', async (_geval, kop) => {
    await open();
    await download(antwoord(kop));
    expect(bewaard).toHaveBeenCalledTimes(1);
    expect(tekst()).toContain(ONBEKEND);
    expect(tekst()).not.toMatch(/onvolledig|ontbre/i);
  });
});

describe('alles zit erin', () => {
  it('geen waarschuwing, alleen het bestand', async () => {
    await open();
    await download(antwoord([]));
    expect(toasts.map((t) => [t.tone, t.message])).toEqual([['success', '"vhb-backup-2026-11-05.json" gedownload.']]);
    expect(tekst()).not.toMatch(WAARSCHUWT);
    expect([knop().textContent, scrollen.mock.calls.length]).toEqual(['Download back-up', 0]);
  });

  it('wie het scherm alleen opent, ziet de knop en niets anders, en er vertrekt niets', async () => {
    await open();
    expect(backups).toEqual([]);
    expect([knop().textContent, knop().disabled]).toEqual(['Download back-up', false]);
    expect(tekst()).not.toMatch(WAARSCHUWT);
  });
});

describe('je bent intussen op een ander scherm', () => {
  it('een bericht zegt dat de back-up onvolledig is, met een knop erheen', async () => {
    const { sluit, onNavigate } = await open();
    const nr = begin();
    sluit();
    await komtAan(nr, antwoord(['werkprestaties']));
    expect(bewaard).toHaveBeenCalledTimes(1);
    const bericht = toasts.filter((t) => WAARSCHUWT.test(t.message));
    expect(bericht.map((t) => [t.tone, t.message, t.action?.label])).toEqual([['info', 'Back-up onvolledig. Kijk bij Systeemstatus, onder Back-up.', 'Bekijken']]);
    bericht[0].action!.run();
    expect(onNavigate).toHaveBeenCalledWith('beheer-debug');
    await open();
    expect(tekst()).toContain(WERK);
  });

  it('zit alles erin, dan komt dat bericht er niet', async () => {
    const { sluit } = await open();
    const nr = begin();
    sluit();
    await komtAan(nr, antwoord([]));
    expect(bewaard).toHaveBeenCalledTimes(1);
    expect(toasts.filter((t) => WAARSCHUWT.test(t.message))).toEqual([]);
  });

  it('kom je terug terwijl hij nog loopt, dan kun je geen tweede starten', async () => {
    const { sluit } = await open();
    const nr = begin();
    sluit();
    await open();
    expect([knop().textContent, knop().disabled]).toEqual(['Exporteren…', true]);
    fireEvent.click(knop());
    await komtAan(nr, antwoord(['werkprestaties']));
    expect(backups).toHaveLength(1);
    expect(tekst()).toContain(WERK);
  });
});

describe('er meldt zich iemand anders aan op dit toestel', () => {
  it('de melding is weg', async () => {
    await open();
    await download(antwoord(['werkprestaties']));
    expect(tekst()).toContain(WERK);
    wisPrive();
    expect(tekst()).not.toMatch(WAARSCHUWT);
  });

  it.each([
    ['een bestand met een gat', () => antwoord(['werkprestaties'])],
    ['een volledig bestand', () => antwoord([])],
    ['een fout', () => mislukt()],
    ['een verbroken verbinding', () => new TypeError('Failed to fetch')],
  ])('wat daarna nog binnenkomt van de vorige, doet niets meer: %s', async (_geval, uitkomst) => {
    await open();
    const nr = begin();
    wisPrive();
    expect(knop().disabled).toBe(false);
    await komtAan(nr, uitkomst());
    expect(bewaard).not.toHaveBeenCalled();
    expect(toasts).toEqual([]);
    expect(tekst()).not.toMatch(WAARSCHUWT);
  });

  it('en het haalt ook de melding van de nieuwe gebruiker niet weg', async () => {
    await open();
    const oud = begin();
    wisPrive();
    await download(antwoord(['werkprestaties']));
    await komtAan(oud, antwoord([]));
    expect(tekst()).toContain(WERK);
  });

  it('en het geeft de knop niet vrij terwijl de download van de nieuwe gebruiker nog loopt', async () => {
    await open();
    const oud = begin();
    wisPrive();
    const nieuw = begin();
    await komtAan(oud, antwoord([]));
    expect([knop().textContent, knop().disabled]).toEqual(['Exporteren…', true]);
    await komtAan(nieuw, antwoord(['werkprestaties']));
    expect(tekst()).toContain(WERK);
  });
});
