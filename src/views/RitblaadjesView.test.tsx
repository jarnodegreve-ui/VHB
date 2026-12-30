import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { User } from '../types';

const { apiFetchMock, openPdfMock, notifyMock, controleMock } = vi.hoisted(() => ({
  controleMock: vi.fn(),
  apiFetchMock: vi.fn(),
  openPdfMock: vi.fn(),
  notifyMock: vi.fn(),
}));
vi.mock('../lib/api', () => ({ apiFetch: apiFetchMock }));
// De mededelingstrook haalt zelf /api/mededeling op; buiten beeld houden.
vi.mock('../lib/mededeling', () => ({ useMededeling: () => null }));
vi.mock('../lib/ui', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/ui')>(),
  openPdfInNewTab: openPdfMock,
  notify: notifyMock,
}));
vi.mock('../lib/dataUrl', () => ({ leesAlsDataUrl: async () => 'data:application/pdf;base64,JVBERi0=' }));
// Het beheerblok van de mededeling is lui en brengt zod mee: niet nodig hier.
vi.mock('../components/MededelingBeheer', () => ({ default: () => null }));
// De controle van de bladen heeft eigen proeven; hier telt wat ze meekrijgt.
vi.mock('../components/RitbladControle', () => ({ default: (props: unknown) => { controleMock(props); return <span>controle</span>; } }));

import { RitblaadjesView } from './RitblaadjesView';

/**
 * Ritbladen per dienstregelingversie (13-10, keuzes Jarno): één kaart per
 * versie, een toekomstige bundel vooraf te openen, de vorige zolang haar
 * versie bestaat, "nog geen ritbladen" met een knop naar de vorige, en de
 * upload per versie met de schakelaar voor de push. Sinds 08-12 staat de
 * kaart van een vorige versie er alleen voor planner en admin.
 */
const PDF = (naam: string, token = 'vers') => `https://test.supabase.co/storage/v1/object/sign/ritblaadjes/${naam}.pdf?token=${token}`;
const CHAUFFEUR = { id: 'test-chauffeur', name: 'Test Chauffeur', role: 'chauffeur' } as User;
const ADMIN = { id: 'test-admin', name: 'Test Admin', role: 'admin' } as User;
const PLANNER = { id: 'test-planner', name: 'Test Planner', role: 'planner' } as User;
const TECHNIEKER = { id: 'test-technieker', name: 'Test Technieker', role: 'technieker' } as User;
const VANDAAG = '2026-11-20';

const versie = (id: string, geldigVanaf: string, status: 'verlopen' | 'huidig' | 'toekomstig', geldigTot: string | null, naam: string | null = null) => ({ id, naam, geldigVanaf, geldigTot, status });
const bundel = (naam: string) => ({ filename: `${naam}.pdf`, storagePath: `${naam}.pdf`, uploadedAt: '2026-09-01T08:00:00Z', uploadedBy: 'Jarno', sizeBytes: 2048, dienstregelingId: naam, url: PDF(naam) });
const SEP = versie('v-sep', '2026-09-01', 'verlopen', '2026-11-08', 'September 2026');
const NOV = versie('v-nov', '2026-11-09', 'huidig', '2026-12-31');
const JUN = versie('v-jun', '2026-06-01', 'verlopen', '2026-08-31');
const JAN = versie('v-jan', '2027-01-01', 'toekomstig', null, 'Januari 2027');

const lijst = (opties: { jan?: boolean } = {}) => ({
  datum: VANDAAG,
  versie: NOV,
  bundel: bundel('nov'),
  vorige: null,
  bundels: [
    { versie: SEP, bundel: bundel('sep') },
    { versie: NOV, bundel: bundel('nov') },
    { versie: JAN, bundel: opties.jan ? bundel('jan') : null },
  ],
});
const json = (body: unknown) => new Response(JSON.stringify(body));
/** Standaard antwoorden per pad; `meta` is wat /api/ritblaadje?datum= geeft. */
const mockApi = (opties: { lijst?: unknown; meta?: (datum: string | null) => unknown } = {}) => {
  apiFetchMock.mockImplementation(async (pad: string, init?: RequestInit) => {
    if (pad.startsWith('/api/ritbladen')) return json(opties.lijst ?? lijst());
    if (pad.startsWith('/api/ritblaadje') && (!init?.method || init.method === 'GET')) {
      const datum = new URL(pad, 'http://x').searchParams.get('datum');
      return json(opties.meta ? opties.meta(datum) : { ...bundel('nov'), url: PDF('nov', `voor-${datum ?? 'vandaag'}`) });
    }
    return json({ filename: 'x.pdf', versie: null });
  });
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${VANDAAG}T10:00:00`));
  apiFetchMock.mockReset();
  openPdfMock.mockReset();
  notifyMock.mockReset();
  controleMock.mockReset();
  const opslag = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => opslag.get(key) ?? null,
    setItem: (key: string, value: string) => opslag.set(key, value),
    removeItem: (key: string) => opslag.delete(key),
  });
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(pointer: coarse)', media: query,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Ritbladen per dienstregelingversie', () => {
  it.each([['planner', PLANNER], ['admin', ADMIN]])('%s: een kaart per versie, de huidige eerst, dan de toekomstige, dan de vorige', async (_rol, gebruiker) => {
    mockApi();
    render(<RitblaadjesView currentUser={gebruiker} />);
    const kaarten = await screen.findAllByRole('region');
    const titels = kaarten.map((k) => k.getAttribute('aria-label'));
    expect(titels).toEqual(['Ritblad per dienst', 'Huidige ritbladen', 'Vanaf 01/01/2027', 'Tot en met 08/11/2026']);
    expect(apiFetchMock).toHaveBeenCalledWith('/api/ritbladen', { cache: 'no-store' });
    expect(screen.getByText('Nu geldig')).toBeTruthy();
    expect(screen.getByText('Toekomstig')).toBeTruthy();
    expect(screen.getByText('Vorige')).toBeTruthy();
  });

  // De regel is "geen planner of admin". Een technieker heeft Ritbladen niet in
  // zijn menu (src/app/routes.tsx); hij loopt hier mee als bewaker van die regel.
  it.each([['chauffeur', CHAUFFEUR], ['technieker', TECHNIEKER]])('%s: de huidige en de toekomstige, geen kaart van een vorige dienstregeling', async (_rol, gebruiker) => {
    mockApi();
    render(<RitblaadjesView currentUser={gebruiker} />);
    const kaarten = await screen.findAllByRole('region');
    const titels = kaarten.map((k) => k.getAttribute('aria-label'));
    expect(titels).toEqual(['Ritblad per dienst', 'Huidige ritbladen', 'Vanaf 01/01/2027']);
    expect(screen.getByText('Nu geldig')).toBeTruthy();
    expect(screen.getByText('Toekomstig')).toBeTruthy();
    expect(screen.queryByText('Vorige')).toBeNull();
    expect(screen.queryByText(/Tot en met/)).toBeNull();
    // Beheerinfo (bestand, uploader) is niets voor een chauffeur.
    expect(screen.queryByText(/door Jarno/)).toBeNull();
    // De lijst staat als offline-kopie klaar, zonder tokens, en volledig: een
    // versie zonder eigen bundel zoekt haar vorige daar.
    const bewaard = localStorage.getItem('vhb-ritbladen-lijst')!;
    expect(bewaard).not.toContain('token=');
    expect(JSON.parse(bewaard).bundels[1].bundel.url).toBe(PDF('nov').split('?')[0]);
    expect(JSON.parse(bewaard).bundels).toHaveLength(3);
  });

  it.each([['chauffeur', CHAUFFEUR], ['technieker', TECHNIEKER]])('%s: heeft de huidige dienstregeling nog geen ritbladen, dan opent de knop de vorige, zonder kaart van die vorige', async (_rol, gebruiker) => {
    // Het echte geval na een wissel: de nieuwe versie geldt al, haar bundel is
    // er nog niet. De chauffeur mag dan niet zonder blad vallen.
    const zonderHuidige = { ...lijst(), bundel: null, vorige: { versie: SEP, bundel: bundel('sep') }, bundels: [{ versie: SEP, bundel: bundel('sep') }, { versie: NOV, bundel: null }, { versie: JAN, bundel: null }] };
    mockApi({ lijst: zonderHuidige, meta: (datum) => ({ ...bundel('sep'), url: PDF('sep', `voor-${datum ?? 'vandaag'}`) }) });
    render(<RitblaadjesView currentUser={gebruiker} />);
    const huidig = within(await screen.findByRole('region', { name: 'Huidige ritbladen' }));
    expect(huidig.getByText(/Nog geen ritbladen voor deze dienstregeling\. Tot ze er zijn, kan je de vorige ritbladen bekijken\./)).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Tot en met 08/11/2026' })).toBeNull();
    fireEvent.click(huidig.getByRole('button', { name: 'Vorige ritbladen openen' }));
    // De vorige opent op haar laatste dag, met een verse link.
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledWith('/api/ritblaadje?datum=2026-11-08', { cache: 'no-store' }));
    await waitFor(() => expect(openPdfMock).toHaveBeenCalledWith(PDF('sep', 'voor-2026-11-08')));
    // Ook de toekomstige zonder bundel wijst naar dezelfde vorige.
    const jan = within(screen.getByRole('region', { name: 'Vanaf 01/01/2027' }));
    expect(jan.getByRole('button', { name: 'Vorige ritbladen openen' })).toBeTruthy();
  });

  it('met een muis: de hint over de knop Openen staat er alleen als er voor deze rol een kaart met die knop is', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false, media: query,
      addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
    }));
    const hint = /Werkt de preview niet op je toestel/;
    // Alleen de vorige versie heeft een bundel: een chauffeur heeft geen knop Openen, dus geen hint.
    const zonderHuidige = { ...lijst(), bundel: null, vorige: { versie: SEP, bundel: bundel('sep') }, bundels: [{ versie: SEP, bundel: bundel('sep') }, { versie: NOV, bundel: null }, { versie: JAN, bundel: null }] };
    mockApi({ lijst: zonderHuidige });
    const chauffeur = render(<RitblaadjesView currentUser={CHAUFFEUR} />);
    // De huidige en de toekomstige kaart dragen elk de knop naar de vorige.
    expect(await screen.findAllByRole('button', { name: 'Vorige ritbladen openen' })).toHaveLength(2);
    expect(screen.queryByText(hint)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Openen' })).toBeNull();
    chauffeur.unmount();
    // Een planner ziet op dezelfde lijst de kaart van de vorige, met Openen en dus met de hint.
    const planner = render(<RitblaadjesView currentUser={PLANNER} />);
    await screen.findByRole('region', { name: 'Tot en met 08/11/2026' });
    expect(screen.getByText(hint)).toBeTruthy();
    planner.unmount();
    // Met een eigen bundel voor vandaag heeft ook de chauffeur de knop en de hint.
    mockApi();
    render(<RitblaadjesView currentUser={CHAUFFEUR} />);
    await screen.findByRole('region', { name: 'Huidige ritbladen' });
    expect(screen.getByText(hint)).toBeTruthy();
  });

  it('"Toon oudere" onder de vorige ritbladen is er voor staf, niet voor een chauffeur', async () => {
    const tweeVorige = { ...lijst(), bundels: [{ versie: JUN, bundel: bundel('jun') }, ...lijst().bundels] };
    mockApi({ lijst: tweeVorige });
    const staf = render(<RitblaadjesView currentUser={PLANNER} />);
    await screen.findByRole('region', { name: 'Tot en met 08/11/2026' });
    // De jongste vorige staat er, de oudere achter de knop.
    expect(screen.queryByRole('region', { name: 'Tot en met 31/08/2026' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Toon 1 oudere/ }));
    expect(await screen.findByRole('region', { name: 'Tot en met 31/08/2026' })).toBeTruthy();
    staf.unmount();
    render(<RitblaadjesView currentUser={CHAUFFEUR} />);
    await screen.findByRole('region', { name: 'Huidige ritbladen' });
    expect(screen.queryByRole('button', { name: /oudere/ })).toBeNull();
    expect(screen.queryByText(/Tot en met/)).toBeNull();
  });

  it('een versie zonder bundel zegt dat, met een knop naar de vorige ritbladen; Openen vraagt per versie een verse link voor haar dag', async () => {
    mockApi();
    render(<RitblaadjesView currentUser={CHAUFFEUR} />);
    const jan = within(await screen.findByRole('region', { name: 'Vanaf 01/01/2027' }));
    expect(jan.getByText(/Nog geen ritbladen voor deze dienstregeling/)).toBeTruthy();
    // De vorige voor januari is de huidige (november): die opent op vandaag.
    fireEvent.click(jan.getByRole('button', { name: 'Vorige ritbladen openen' }));
    await waitFor(() => expect(openPdfMock).toHaveBeenCalledWith(PDF('nov', 'voor-vandaag')));
    expect(apiFetchMock).toHaveBeenCalledWith('/api/ritblaadje', { cache: 'no-store' });
  });

  it('planner: de kaart van de vorige versie opent haar bundel op haar laatste dag', async () => {
    mockApi();
    render(<RitblaadjesView currentUser={PLANNER} />);
    const sep = within(await screen.findByRole('region', { name: 'Tot en met 08/11/2026' }));
    fireEvent.click(sep.getByRole('button', { name: 'Openen' }));
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledWith('/api/ritblaadje?datum=2026-11-08', { cache: 'no-store' }));
    await waitFor(() => expect(openPdfMock).toHaveBeenCalledWith(PDF('nov', 'voor-2026-11-08')));
    expect(openPdfMock).not.toHaveBeenCalledWith(PDF('sep'));
  });

  it('een toekomstige bundel is vooraf te openen op haar eerste dag', async () => {
    mockApi({ lijst: lijst({ jan: true }) });
    render(<RitblaadjesView currentUser={CHAUFFEUR} />);
    const jan = within(await screen.findByRole('region', { name: 'Vanaf 01/01/2027' }));
    expect(jan.queryByText(/Nog geen ritbladen/)).toBeNull();
    fireEvent.click(jan.getByRole('button', { name: 'Openen' }));
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledWith('/api/ritblaadje?datum=2027-01-01', { cache: 'no-store' }));
  });

  it('valt zonder bereik terug op de bewaarde lijst en zegt dat', async () => {
    mockApi();
    const eerste = render(<RitblaadjesView currentUser={CHAUFFEUR} />);
    await screen.findByRole('region', { name: 'Huidige ritbladen' });
    eerste.unmount();
    apiFetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    render(<RitblaadjesView currentUser={CHAUFFEUR} />);
    await screen.findByText('Offline', { exact: true });
    expect(screen.getByRole('region', { name: 'Vanaf 01/01/2027' })).toBeTruthy();
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it('admin: upload per versie stuurt de versie en de schakelaar "Chauffeurs verwittigen" mee', async () => {
    mockApi();
    render(<RitblaadjesView currentUser={ADMIN} />);
    const jan = within(await screen.findByRole('region', { name: 'Vanaf 01/01/2027' }));
    // Beheerinfo wél voor staf.
    expect(screen.getAllByText(/door Jarno/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('switch', { name: 'Chauffeurs verwittigen' }));
    fireEvent.click(jan.getByRole('button', { name: 'Upload PDF' }));
    const bestand = new File(['%PDF-1.4'], 'januari.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('PDF kiezen'), { target: { files: [bestand] } });
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledWith('/api/ritblaadje?versie=v-jan', expect.objectContaining({ method: 'POST' })));
    const aanroep = apiFetchMock.mock.calls.find((c) => c[0] === '/api/ritblaadje?versie=v-jan')!;
    expect(JSON.parse(aanroep[1].body)).toMatchObject({ filename: 'januari.pdf', melden: false });
    await waitFor(() => expect(notifyMock).toHaveBeenCalledWith('Ritbladen bijgewerkt.', 'success'));
  });

  it('admin: de controle krijgt het gekozen bestand, alleen op de kaart van die oplading', async () => {
    // De server geeft het nieuwe pad terug, en daarna staat het in de lijst.
    let opgeladen: string | null = null;
    apiFetchMock.mockImplementation(async (pad: string, init?: RequestInit) => {
      if (pad.startsWith('/api/ritbladen')) {
        const l = lijst();
        return json({ ...l, bundels: l.bundels.map((b) => (opgeladen && b.versie.id === 'v-jan' ? { ...b, bundel: bundel(opgeladen) } : b)) });
      }
      if (init?.method === 'POST') { opgeladen = 'jan-nieuw'; return json({ ...bundel(opgeladen), versie: JAN }); }
      return json(null);
    });
    render(<RitblaadjesView currentUser={ADMIN} />);
    const jan = within(await screen.findByRole('region', { name: 'Vanaf 01/01/2027' }));
    // Zonder bundel valt er niets na te kijken; de andere kaarten starten niet vanzelf.
    expect(jan.queryByText('controle')).toBeNull();
    expect((await screen.findAllByText('controle')).length).toBe(2);
    expect(controleMock.mock.calls.every(([p]) => p.bestand === undefined)).toBe(true);
    controleMock.mockClear();
    fireEvent.click(jan.getByRole('button', { name: 'Upload PDF' }));
    const bestand = new File(['%PDF-1.4'], 'januari.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('PDF kiezen'), { target: { files: [bestand] } });
    await waitFor(() => expect(controleMock).toHaveBeenCalledWith({ versieId: 'v-jan', datum: '2027-01-01', bestand }));
    expect(controleMock.mock.calls.filter(([p]) => p.bestand).every(([p]) => p.versieId === 'v-jan')).toBe(true);
    // Een collega verving de bundel intussen: het oude bestand telt niet meer.
    opgeladen = 'jan-collega';
    fireEvent.click(within(screen.getByRole('region', { name: 'Tot en met 08/11/2026' })).getByRole('button', { name: /^Verwijder / }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Verwijderen' }));
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledWith('/api/ritblaadje?versie=v-sep', { method: 'DELETE' }));
    await waitFor(() => expect(controleMock.mock.calls.filter(([p]) => p.versieId === 'v-jan').at(-1)?.[0].bestand).toBeUndefined());
    expect(controleMock.mock.calls.some(([p]) => p.versieId === 'v-jan')).toBe(true);
  });

  it('admin: valt de controle uit, dan blijft de kaart met haar knoppen staan en zegt ze dat', async () => {
    mockApi();
    const stil = vi.spyOn(console, 'error').mockImplementation(() => {});
    controleMock.mockImplementation(() => { throw new Error('module niet geladen'); });
    render(<RitblaadjesView currentUser={ADMIN} />);
    const nu = within(await screen.findByRole('region', { name: 'Huidige ritbladen' }));
    expect(await nu.findByText(/controle van de bladen kon niet laden/)).toBeTruthy();
    expect(nu.getByRole('button', { name: 'Openen' })).toBeTruthy();
    expect(nu.getByRole('button', { name: 'Vervangen' })).toBeTruthy();
    stil.mockRestore();
  });

  it.each([['planner', PLANNER], ['chauffeur', CHAUFFEUR]])('%s: geen controle van de bladen', async (_, gebruiker) => {
    mockApi();
    render(<RitblaadjesView currentUser={gebruiker} />);
    await screen.findByRole('region', { name: 'Huidige ritbladen' });
    await new Promise((r) => { setTimeout(r, 20); });
    expect(controleMock).not.toHaveBeenCalled();
  });

  it('admin: verwijderen vraagt een bevestiging en richt zich op die versie', async () => {
    mockApi();
    render(<RitblaadjesView currentUser={ADMIN} />);
    const sep = within(await screen.findByRole('region', { name: 'Tot en met 08/11/2026' }));
    fireEvent.click(sep.getByRole('button', { name: 'Verwijder tot en met 08/11/2026' }));
    const dialoog = await screen.findByRole('dialog');
    fireEvent.click(within(dialoog).getByRole('button', { name: /^Verwijderen$|^Bevestigen$|^Ja/ }));
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledWith('/api/ritblaadje?versie=v-sep', { method: 'DELETE' }));
  });
});
