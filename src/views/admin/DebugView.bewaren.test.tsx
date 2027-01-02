import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect, useRef, useState } from 'react';
import { useToasts } from '../../app/useToasts';
import { ToastStack, type Toast } from '../../components/ToastStack';
import type { ToastEventDetail } from '../../lib/ui';
import { DebugView } from './DebugView';

/**
 * De back-up op de iPhone, met het portaal op het beginscherm. Het bestand gaat
 * daar langs het deelblad, en duurde het lezen te lang, dan langs een melding
 * met Bewaren. De kaart zwijgt pas als het volledige bestand bewaard is, en
 * Bewaren bewaart het nieuwste. De meldingen zijn hier de echte van de app,
 * alleen het netwerk en het deelblad zijn nagebootst. Alleen verzonnen gegevens.
 */
const { apiFetch, apiJson } = vi.hoisted(() => ({ apiFetch: vi.fn(), apiJson: vi.fn() }));
vi.mock('../../lib/api', () => ({ apiFetch, apiJson }));
vi.mock('../../lib/useOnline', () => ({ useOnline: () => true, isOnlineNu: () => true }));
vi.mock('./OcpiCard', () => ({ OcpiCard: () => null }));

/** Elke tekst die over een onvolledige back-up kan gaan. */
const WAARSCHUWT = /onvolledig|ontbre|niet zeker/i;
/** De namen in de kop en de inhoud, met elk een eigen lengte om ze te herkennen. */
const GAT = { kop: ['werkprestaties'], inhoud: 'gat' };
const VOLLEDIG = { kop: [], inhoud: 'volledig' };
type Bestand = typeof GAT | typeof VOLLEDIG;
const welk = (b: Blob) => [GAT, VOLLEDIG].find(({ inhoud }) => inhoud.length === b.size)!.inhoud;

/** Wat de gebruiker in het deelblad doet, of waarmee het weigert. */
type Deelblad = 'bewaard' | 'AbortError' | 'NotAllowedError';
let deelblad: Array<Deelblad | Promise<Deelblad>> = [];
/** Wat er op het toestel terechtkomt, in volgorde. */
let bewaard: string[] = [];
let backups: Array<(antwoord: unknown) => void> = [];

let schil: { toasts: Toast[]; ga: (scherm: 'systeemstatus' | 'rooster') => void; meldAf: () => void };
/** Zoals App: geeft de meldingen door, en haalt ze bij het afmelden weg vóór de rest. */
function Schil() {
  const nee = useRef(false);
  const { toasts, showToast, dismissToast, wisToasts } = useToasts({ sessieBeeindigdRef: nee, toestelGeblokkeerdRef: nee, opnieuwLaden: () => undefined });
  const [scherm, ga] = useState<'systeemstatus' | 'rooster' | 'aanmelden'>('systeemstatus');
  useEffect(() => {
    const opToast = (e: Event) => { const d = (e as CustomEvent<ToastEventDetail>).detail; showToast(d.message, d.tone, d.action, d.opties); };
    window.addEventListener('vhb-toast', opToast);
    return () => window.removeEventListener('vhb-toast', opToast);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  schil = { toasts, ga, meldAf: () => { wisToasts(); window.dispatchEvent(new Event('vhb-wis-prive')); ga('aanmelden'); } };
  return (
    <>
      {scherm === 'systeemstatus' && <DebugView currentUser={{ id: 'test', name: 'Testbeheer', employeeId: 'test', role: 'admin' }} shifts={[]} services={[]} onSaveShifts={vi.fn()} onNavigate={vi.fn()} />}
      <div data-testid="stapel"><ToastStack toasts={toasts} onDismiss={dismissToast} /></div>
    </>
  );
}

const wacht = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const rust = () => wacht(5);

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date('2026-11-05T13:05:00Z') });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Geen netwerk in deze proef'); }));
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: (b: Blob) => { bewaard.push(welk(b)); return 'blob:proef'; } });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (q: string) => ({ matches: q.includes('standalone'), media: q, addEventListener: () => {}, removeEventListener: () => {} }) });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
  Object.defineProperty(navigator, 'share', {
    configurable: true,
    value: async ({ files: [bestand] }: { files: File[] }) => {
      const naam = await deelblad.shift();
      if (naam !== 'bewaard') throw Object.assign(new Error(naam), { name: naam });
      bewaard.push(welk(bestand));
    },
  });
  deelblad = []; bewaard = []; backups = [];
  apiFetch.mockImplementation((pad: string) => {
    if (pad === '/api/backup') return new Promise((klaar) => { backups.push(klaar); });
    if (pad === '/api/health/schema') return Promise.resolve(Response.json({ ok: true, migraties: { ontbrekend: [], registerFout: null } }));
    if (pad === '/api/health/details') return Promise.resolve(Response.json({ tables: {} }));
    return Promise.resolve(Response.json({ groepen: [], statusBeschikbaar: true }));
  });
  apiJson.mockResolvedValue([]);
  // De melding leeft langer dan het scherm: begin elke proef zonder.
  window.dispatchEvent(new Event('vhb-wis-prive'));
  render(<Schil />);
  await rust();
});
afterEach(() => {
  cleanup();
  for (const naam of ['share', 'canShare']) Object.defineProperty(navigator, naam, { configurable: true, value: undefined });
  delete (Element.prototype as Partial<Element>).scrollIntoView;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const kaart = () => screen.getByRole('heading', { name: 'Back-up' }).closest<HTMLElement>('.surface-card')!;
const waarschuwt = () => WAARSCHUWT.test(kaart().textContent ?? '');
const knop = () => within(kaart()).getByRole<HTMLButtonElement>('button', { name: /^(Download back-up|Opnieuw downloaden|Exporteren…)$/ });
/** De knoppen op de meldingen van nu. Een melding die vertrekt, telt niet meer mee. */
const meldingKnoppen = () => schil.toasts.flatMap(({ action }) => action?.label ?? []);
/** De knop op het scherm, de nieuwste achteraan. Een melding die vertrekt, staat er nog even. */
const opStapel = () => within(screen.getByTestId('stapel')).getAllByRole('button', { name: 'Bewaren' });
const tikBewaren = async (doel = opStapel().at(-1)!) => { fireEvent.click(doel); await rust(); };
/** Eén download, met wat het deelblad daarna een voor een antwoordt. */
const download = async ({ kop, inhoud }: Bestand, ...antwoorden: typeof deelblad) => {
  fireEvent.click(knop());
  await rust();
  deelblad = antwoorden;
  backups.at(-1)!({ ok: true, status: 200, headers: new Headers({ 'x-backup-ontbreekt': encodeURIComponent(JSON.stringify(kop)) }), blob: async () => new Blob([inhoud], { type: 'application/json' }) });
  await rust();
};

describe('de kaart zwijgt pas als het volledige bestand bewaard is', () => {
  /** Het bestand met het gat staat op het toestel, en zijn melding is weg. */
  const eerstMetGat = async () => {
    await download(GAT, 'NotAllowedError', 'bewaard');
    await tikBewaren();
    await wacht(21_000);
    expect([bewaard, waarschuwt(), meldingKnoppen()]).toEqual([['gat'], true, []]);
  };

  it('het volledige bestand staat klaar, maar niemand tikt op Bewaren', async () => {
    await eerstMetGat();
    await download(VOLLEDIG, 'NotAllowedError');
    expect([meldingKnoppen(), waarschuwt()]).toEqual([['Bewaren'], true]);
    await wacht(21_000);
    expect([bewaard, waarschuwt(), meldingKnoppen()]).toEqual([['gat'], true, []]);
  });

  it('een tik op Bewaren bewaart het, en dan is de waarschuwing weg', async () => {
    await eerstMetGat();
    await download(VOLLEDIG, 'NotAllowedError', 'bewaard');
    await tikBewaren();
    expect([bewaard, waarschuwt(), knop().textContent]).toEqual([['gat', 'volledig'], false, 'Download back-up']);
  });

  it('na de tik sluit je het deelblad zonder te bewaren: de waarschuwing blijft', async () => {
    await eerstMetGat();
    await download(VOLLEDIG, 'NotAllowedError', 'AbortError');
    await tikBewaren();
    expect([bewaard, waarschuwt()]).toEqual([['gat'], true]);
  });

  it('ook na de tik weigert het deelblad: dan gaat het langs de gewone weg, en dat telt als bewaard', async () => {
    await eerstMetGat();
    await download(VOLLEDIG, 'NotAllowedError', 'NotAllowedError');
    await tikBewaren();
    expect([bewaard, waarschuwt()]).toEqual([['gat', 'volledig'], false]);
  });

  it('een bestand met een gat waarschuwt al voor de tik', async () => {
    await download(GAT, 'NotAllowedError');
    expect([bewaard, waarschuwt(), meldingKnoppen()]).toEqual([[], true, ['Bewaren']]);
  });
});

describe('Bewaren bewaart het nieuwste bestand', () => {
  it.each([
    ['eerst met een gat, dan volledig', GAT, VOLLEDIG, false],
    ['eerst volledig, dan met een gat', VOLLEDIG, GAT, true],
  ])('twee keer na elkaar, %s', async (_wat, eerste, tweede, waarschuwing) => {
    await download(eerste, 'NotAllowedError');
    await wacht(5_000);
    await download(tweede, 'NotAllowedError', 'bewaard');
    expect(meldingKnoppen()).toEqual(['Bewaren']);
    await tikBewaren();
    expect([bewaard, waarschuwt()]).toEqual([[tweede.inhoud], waarschuwing]);
  });

  it('de nieuwe melding blijft twintig seconden staan, ook als de vorige bijna weg was', async () => {
    await download(GAT, 'NotAllowedError');
    await wacht(17_000);
    await download(VOLLEDIG, 'NotAllowedError');
    await wacht(19_000);
    expect(meldingKnoppen()).toEqual(['Bewaren']);
    await wacht(1_000);
    expect([meldingKnoppen(), bewaard, waarschuwt()]).toEqual([[], [], true]);
  });

  it.each([['je bewaart', 'bewaard', ['volledig'], false], ['je sluit het', 'AbortError', [], true]] as const)(
    'het deelblad opent de tweede keer vanzelf en %s: de knop voor het vorige bestand is weg',
    async (_wat, antwoord, opToestel, waarschuwing) => {
      await download(GAT, 'NotAllowedError');
      await wacht(5_000);
      await download(VOLLEDIG, antwoord);
      expect([meldingKnoppen(), bewaard, waarschuwt()]).toEqual([[], opToestel, waarschuwing]);
    },
  );

  it('een tik op de melding die net vertrekt, maakt de kaart nooit stil over een gat', async () => {
    await download(VOLLEDIG, 'NotAllowedError');
    const oude = opStapel()[0];
    await download(GAT, 'NotAllowedError', 'bewaard');
    await tikBewaren(oude);
    expect([bewaard, waarschuwt()]).toEqual([['volledig'], true]);
  });

  it('en bewaart zo een tik alsnog het bestand met het gat, dan komt de waarschuwing terug', async () => {
    await download(GAT, 'NotAllowedError');
    const oude = opStapel()[0];
    await download(VOLLEDIG, 'bewaard', 'bewaard');
    expect(waarschuwt()).toBe(false);
    await tikBewaren(oude);
    expect([bewaard, waarschuwt()]).toEqual([['volledig', 'gat'], true]);
  });
});

describe('afmelden terwijl het deelblad open staat', () => {
  it.each([['vanzelf', []], ['met Bewaren', ['NotAllowedError']]] as const)('het ging %s open: wie zich daarna aanmeldt, ziet niets van de vorige', async (_hoe, eerst) => {
    let sluit: (d: Deelblad) => void = () => undefined;
    const open = new Promise<Deelblad>((klaar) => { sluit = klaar; });
    await download(GAT, ...eerst, open);
    if (eerst.length > 0) await tikBewaren();
    act(() => schil.meldAf());
    sluit('bewaard');
    await rust();
    expect([bewaard, schil.toasts]).toEqual([['gat'], []]);
    act(() => schil.ga('systeemstatus'));
    await rust();
    expect([waarschuwt(), knop().textContent, knop().disabled]).toEqual([false, 'Download back-up', false]);
  });
});
