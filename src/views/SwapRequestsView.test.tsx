import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Shift, SwapRequest, User } from '../types';

const { apiJsonMock, appData } = vi.hoisted(() => ({
  apiJsonMock: vi.fn(),
  // Wat useOptioneleAppData teruggeeft: null = buiten de app-schil (zoals in
  // de meeste unit-tests), anders de collectiestaat van de datalaag.
  appData: { waarde: null as null | Record<string, unknown> },
}));
vi.mock('../lib/api', () => ({
  apiJson: apiJsonMock,
  apiFetch: vi.fn(async () => new Response('{}', { status: 200 })),
}));
vi.mock('../app/AppDataContext', () => ({
  useOptioneleAppData: () => appData.waarde,
  useAppDataContext: () => appData.waarde,
}));

import { SwapRequestsView } from './SwapRequestsView';
import { apiFetch } from '../lib/api';
import { _resetRuilBekekenVoorTests } from '../lib/ruilBekeken';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

const CHAUFFEUR = { id: 'c1', name: 'Chauffeur A', employeeId: 'C1', role: 'chauffeur', isActive: true } as User;
const PLANNER = { id: 'p1', name: 'Pieter Planner', employeeId: 'P1', role: 'planner', isActive: true, phone: '0472 12 34 56' } as User;
const PLANNER_ZONDER_NUMMER = { ...PLANNER, phone: '' } as User;

const toon = (users: User[], swaps: SwapRequest[] = []) => render(
  <SwapRequestsView user={CHAUFFEUR} swaps={swaps} shifts={[] as Shift[]} users={users} onSave={vi.fn().mockResolvedValue(true)} />,
);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-11-05T10:00:00+01:00'), toFake: ['Date'] });
  apiJsonMock.mockReset();
  apiJsonMock.mockResolvedValue({ ruilen: [], totaal: 0 });
  appData.waarde = null;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

// De ruilwizard zonder komende dienst zei "Vraag de planning om hulp" zonder
// een weg ernaartoe (controle 04-11, punt 40). Nu dezelfde uitweg als bij een
// verlof-conflict in het rooster: bellen als een planner een nummer heeft,
// anders de weg naar Contacten. Het nummer komt uit de gebruikerslijst.
describe('Dienstruil: wizard zonder komende dienst', () => {
  const openWizard = async () => {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Dienstruil aanvragen' })); });
    return screen.findByRole('dialog');
  };

  it('toont een belknop naar de planner met een nummer', async () => {
    toon([CHAUFFEUR, PLANNER]);
    const wizard = await openWizard();
    expect(within(wizard).getByText(/Vraag de planning om hulp/)).toBeTruthy();
    expect(within(wizard).getByRole('button', { name: 'Bel de planning' })).toBeTruthy();
    expect(within(wizard).queryByRole('button', { name: 'Contacten' })).toBeNull();
  });

  it('zonder nummer bij planner of beheerder: de weg naar Contacten, geen verzonnen nummer', async () => {
    toon([CHAUFFEUR, PLANNER_ZONDER_NUMMER]);
    const wizard = await openWizard();
    expect(within(wizard).queryByRole('button', { name: 'Bel de planning' })).toBeNull();
    expect(within(wizard).getByRole('button', { name: 'Contacten' })).toBeTruthy();
  });
});

// Een laadfout van de ruilen (voor een chauffeur laden ze uitgesteld) toonde
// "Nog geen ruilverzoeken" en "Geen openstaande dienstruilen". Dat is het
// patroon van ServicesView en MeldingenView: bij foutZonderData een Foutkaart
// met Opnieuw proberen, geen lege staat (controle 04-11, punt 8).
describe('Dienstruil: laadfout zonder gegevens', () => {
  it('toont in beide kolommen de Foutkaart met Opnieuw proberen, geen lege staat', async () => {
    const herlaadCollectie = vi.fn().mockResolvedValue(undefined);
    appData.waarde = { collectieStaat: { swaps: { geslaagd: false, mislukt: true } }, herlaadCollectie };
    toon([CHAUFFEUR, PLANNER]);
    expect(screen.getAllByText('De dienstruilen konden niet laden.')).toHaveLength(2);
    expect(screen.queryByText('Nog geen ruilverzoeken')).toBeNull();
    expect(screen.queryByText('Geen openstaande dienstruilen')).toBeNull();
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: /Opnieuw/ })[0]); });
    expect(herlaadCollectie).toHaveBeenCalledWith('swaps');
  });

  it('zonder fout blijft de lege staat zoals ze was', async () => {
    appData.waarde = { collectieStaat: { swaps: { geslaagd: true, mislukt: false } }, herlaadCollectie: vi.fn() };
    toon([CHAUFFEUR, PLANNER]);
    // Mijn verzoeken wacht eerst op het archief ("Laden…"), dan pas de lege staat.
    expect(await screen.findByText('Nog geen ruilverzoeken')).toBeTruthy();
    expect(screen.getByText('Geen openstaande dienstruilen')).toBeTruthy();
    expect(screen.queryByText('De dienstruilen konden niet laden.')).toBeNull();
  });
});

// Ronde 6, punt 16: in de beheertabel op desktop stond de rustwaarschuwing niet
// in de rij en waren Goedkeuren en Afwijzen iconen van één klik. Nu staat de
// waarschuwing in de statuscel, opent Goedkeuren bij te weinig rust eerst het
// paneel met de rustregels (een waarschuwing, geen blokkade) en vraagt Afwijzen
// altijd eerst een bevestiging. Zonder waarschuwing blijft Goedkeuren één klik.
// jsdom kent de CSS niet: de tabel (`hidden md:block`) staat hier gewoon in de
// boom, naast de telefoonlijst. De echte breedtes staan in de e2e-spec.
describe('Dienstruil: beheertabel op desktop', () => {
  const ALEX = { id: 'c2', name: 'Alex Collega', employeeId: 'C2', role: 'chauffeur', isActive: true } as User;
  const ADMIN = { id: 'a1', name: 'Ada Admin', employeeId: 'A1', role: 'admin', isActive: true } as User;
  const DAG = '2026-11-20';
  const TE_KORT: SwapRequest['rust'] = [{ wie: 'collega', datum: DAG, dienst: '2505', rustVoor: 340, rustNa: null, teKort: true }];
  const GENOEG: SwapRequest['rust'] = [{ wie: 'collega', datum: DAG, dienst: '2505', rustVoor: 660, rustNa: null, teKort: false }];
  const ruil = (extra: Partial<SwapRequest> = {}): SwapRequest => ({
    id: 'r1', shiftId: 's1', requesterId: CHAUFFEUR.id, targetDriverId: ALEX.id, status: 'accepted',
    createdAt: '2026-11-04T08:00:00.000Z', shiftDate: DAG, shiftLine: '2505', returnDate: '2026-11-25', returnCode: 'vrij', ...extra,
  });
  const beheer = (kijker: User, swaps: SwapRequest[], onDecide = vi.fn().mockResolvedValue(true)) => (
    <SwapRequestsView user={kijker} swaps={swaps} shifts={[] as Shift[]} users={[CHAUFFEUR, ALEX, PLANNER, ADMIN]} onSave={vi.fn().mockResolvedValue(true)} onDecide={onDecide} />
  );
  const toonBeheer = (kijker: User, swaps: SwapRequest[]) => {
    const onDecide = vi.fn().mockResolvedValue(true);
    return { onDecide, ...render(beheer(kijker, swaps, onDecide)) };
  };
  const tabel = () => within(screen.getByRole('table', { name: 'Dienstruilen' }));
  const klik = async (knop: HTMLElement) => { await act(async () => { fireEvent.click(knop); }); };
  /** Het beoordelingspaneel draagt de naam van de aanvrager. */
  const paneel = () => screen.findByRole('dialog', { name: CHAUFFEUR.name });

  it('te weinig rust: de badge staat in de rij en Goedkeuren opent eerst het paneel, zonder te beslissen', async () => {
    const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
    expect(tabel().getByText('Te weinig rust')).toBeTruthy();
    expect(tabel().queryByRole('button', { name: 'Goedkeuren' })).toBeNull();
    const knop = tabel().getByRole('button', { name: 'Goedkeuren, bekijk eerst de rusttijd' });
    expect(knop.getAttribute('title')).toBe('Bekijk eerst de rusttijd');
    await klik(knop);
    const open = await paneel();
    expect(within(open).getByRole('region', { name: 'Rusttijd' }).textContent).toContain('Te weinig rust: Alex Collega, dienst 2505');
    expect(onDecide).not.toHaveBeenCalled();
    // Een waarschuwing, geen blokkade: in het paneel kan de planner nog altijd goedkeuren.
    await klik(within(open).getByRole('button', { name: 'Goedkeuren' }));
    expect(onDecide).toHaveBeenCalledTimes(1);
    expect(onDecide).toHaveBeenCalledWith('r1', 'approved', 'accepted');
  });

  it('zonder waarschuwing (geen rust of genoeg rust) keurt Goedkeuren in één klik goed, zoals vroeger', async () => {
    const { onDecide } = toonBeheer(PLANNER, [ruil(), ruil({ id: 'r2', shiftLine: '2606', rust: GENOEG })]);
    expect(tabel().queryByText('Te weinig rust')).toBeNull();
    const knoppen = tabel().getAllByRole('button', { name: 'Goedkeuren' });
    expect(knoppen).toHaveLength(2);
    expect(knoppen[0].getAttribute('title')).toBe('Goedkeuren (rij-/rusttijden ok)');
    await klik(knoppen[0]);
    await klik(knoppen[1]);
    expect(onDecide).toHaveBeenCalledTimes(2);
    expect(onDecide).toHaveBeenCalledWith('r1', 'approved', 'accepted');
    expect(onDecide).toHaveBeenCalledWith('r2', 'approved', 'accepted');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Afwijzen vraagt eerst een bevestiging die de ruil noemt; Annuleren doet niets, bevestigen wijst af', async () => {
    const { onDecide } = toonBeheer(PLANNER, [ruil()]);
    await klik(tabel().getByRole('button', { name: 'Afwijzen' }));
    const vraag = await screen.findByRole('dialog', { name: 'Dienstruil afwijzen?' });
    expect(vraag.textContent).toContain('De aanvraag van Chauffeur A met Alex Collega voor dienst 2505 op ');
    expect(vraag.textContent).toContain('20 november wordt afgewezen.');
    expect(onDecide).not.toHaveBeenCalled();
    await klik(within(vraag).getByRole('button', { name: 'Annuleren' }));
    expect(onDecide).not.toHaveBeenCalled();

    await klik(tabel().getByRole('button', { name: 'Afwijzen' }));
    await klik(within(await screen.findByRole('dialog', { name: 'Dienstruil afwijzen?' })).getByRole('button', { name: 'Afwijzen' }));
    expect(onDecide).toHaveBeenCalledTimes(1);
    expect(onDecide).toHaveBeenCalledWith('r1', 'rejected', 'accepted');
  });

  it('de bevestiging geeft de status mee die de planner zag toen ze opende', async () => {
    const onDecide = vi.fn().mockResolvedValue(true);
    const { rerender } = render(beheer(ADMIN, [ruil({ status: 'pending' })], onDecide));
    await klik(tabel().getByRole('button', { name: 'Afwijzen' }));
    const vraag = await screen.findByRole('dialog', { name: 'Dienstruil afwijzen?' });
    // Intussen accepteert de collega: de lijst ververst onder de open bevestiging.
    rerender(beheer(ADMIN, [ruil({ status: 'accepted' })], onDecide));
    await klik(within(vraag).getByRole('button', { name: 'Afwijzen' }));
    expect(onDecide).toHaveBeenCalledWith('r1', 'rejected', 'pending');
  });

  it('planner bij een ruil die op de collega wacht: de badge staat er, Afwijzen vraagt ook daar een bevestiging', async () => {
    const { onDecide } = toonBeheer(PLANNER, [ruil({ status: 'pending', rust: TE_KORT })]);
    expect(tabel().getByText('Te weinig rust')).toBeTruthy();
    expect(tabel().queryByRole('button', { name: /goedkeuren/i })).toBeNull();
    await klik(tabel().getByRole('button', { name: 'Afwijzen' }));
    expect(await screen.findByRole('dialog', { name: 'Dienstruil afwijzen?' })).toBeTruthy();
    expect(onDecide).not.toHaveBeenCalled();
  });

  it('admin, Direct goedkeuren bij te weinig rust: eerst het paneel, geen bevestiging en geen beslissing', async () => {
    const { onDecide } = toonBeheer(ADMIN, [ruil({ status: 'pending', rust: TE_KORT })]);
    expect(tabel().queryByRole('button', { name: 'Direct goedkeuren' })).toBeNull();
    const knop = tabel().getByRole('button', { name: 'Direct goedkeuren, bekijk eerst de rusttijd' });
    expect(knop.getAttribute('title')).toBe('Bekijk eerst de rusttijd, collega heeft nog niet bevestigd');
    await klik(knop);
    const open = await paneel();
    expect(within(open).getByRole('region', { name: 'Rusttijd' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Direct goedkeuren' })).toBeNull();
    expect(onDecide).not.toHaveBeenCalled();
    // In het paneel loopt goedkeuren zoals altijd: de bestaande bevestiging van de admin.
    await klik(within(open).getByRole('button', { name: 'Goedkeuren' }));
    await klik(within(await screen.findByRole('dialog', { name: 'Direct goedkeuren' })).getByRole('button', { name: 'Toch goedkeuren' }));
    expect(onDecide).toHaveBeenCalledWith('r1', 'approved', 'pending');
  });

  it('admin, Direct goedkeuren zonder waarschuwing: de bestaande bevestiging, zoals vroeger', async () => {
    const { onDecide } = toonBeheer(ADMIN, [ruil({ status: 'pending' })]);
    const knop = tabel().getByRole('button', { name: 'Direct goedkeuren' });
    expect(knop.getAttribute('title')).toBe('Direct goedkeuren, collega heeft nog niet bevestigd');
    await klik(knop);
    const vraag = await screen.findByRole('dialog', { name: 'Direct goedkeuren' });
    expect(screen.queryByRole('dialog', { name: CHAUFFEUR.name })).toBeNull();
    expect(onDecide).not.toHaveBeenCalled();
    await klik(within(vraag).getByRole('button', { name: 'Toch goedkeuren' }));
    expect(onDecide).toHaveBeenCalledWith('r1', 'approved', 'pending');
  });

  it('een goedgekeurde ruil annuleren: het scherm belooft vooraf niets, en laat de uitkomst aan de server', async () => {
    const toasts: string[] = [];
    const opToast = (e: Event) => { toasts.push((e as CustomEvent<{ message: string }>).detail.message); };
    window.addEventListener('vhb-toast', opToast);
    const { onDecide } = toonBeheer(PLANNER, [ruil({ status: 'approved' })]);
    await klik(tabel().getByRole('button', { name: 'Annuleren' }));
    const vraag = await screen.findByRole('dialog', { name: 'Dienstruil annuleren' });
    expect(within(vraag).getByText('Deze goedgekeurde dienstruil annuleren? Daarna zie je bij wie elke dienst staat.')).toBeTruthy();
    expect(vraag.textContent).not.toContain('oorspronkelijke planning');
    const knoppen = within(vraag).getAllByRole('button', { name: 'Annuleren' });
    await klik(knoppen[knoppen.length - 1]);
    await waitFor(() => expect(onDecide).toHaveBeenCalledWith('r1', 'cancelled', 'approved'));
    // Vroeger stond hier "Aanvraag ingetrokken.", wat er ook met de diensten gebeurde.
    expect(toasts).toEqual([]);
    window.removeEventListener('vhb-toast', opToast);
  });

  it('een goedgekeurde ruil met een oud rust-veld toont de waarschuwing niet meer in de tabel', () => {
    // Na een goedkeuring houdt de lokale kopie het oude `rust`-veld tot de lijst ververst.
    toonBeheer(PLANNER, [ruil({ status: 'approved', rust: TE_KORT })]);
    expect(tabel().getByRole('button', { name: 'Afhandelen' })).toBeTruthy();
    expect(tabel().queryByText('Te weinig rust')).toBeNull();
  });

  it('de bevestiging blijft een zin als de collega, de dienst of de dag ontbreekt', async () => {
    toonBeheer(ADMIN, [ruil({ status: 'pending', targetDriverId: undefined, shiftDate: undefined, shiftLine: undefined })]);
    await klik(tabel().getByRole('button', { name: 'Afwijzen' }));
    const vraag = await screen.findByRole('dialog', { name: 'Dienstruil afwijzen?' });
    expect(vraag.textContent).toContain('De aanvraag van Chauffeur A voor de dienst wordt afgewezen.');
  });

  // De rijknop ligt onder de voet van het paneel dat ze opent, en de grendel
  // dekt alleen de eerste 0,7 s: een tweede klik op dezelfde plek daarna viel op
  // Afwijzen van de voet en wees af zonder bevestiging (gemeten op 1920 px, en
  // op 1280 en 1440 px met een goedgekeurde rij in de tabel). Opende het paneel
  // langs de rijknop, dan vraagt Afwijzen in de voet daarom dezelfde bevestiging
  // als in de rij. Via de naam volstaat na die 0,7 s één klik.
  it('paneel geopend langs de rijknop: Afwijzen in de voet vraagt eerst de bevestiging en geeft de status mee die de planner zag', async () => {
    const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
    await klik(tabel().getByRole('button', { name: 'Goedkeuren, bekijk eerst de rusttijd' }));
    await klik(within(await paneel()).getByRole('button', { name: 'Afwijzen' }));
    const vraag = await screen.findByRole('dialog', { name: 'Dienstruil afwijzen?' });
    expect(vraag.textContent).toContain('De aanvraag van Chauffeur A met Alex Collega voor dienst 2505 op ');
    expect(onDecide).not.toHaveBeenCalled();
    await klik(within(vraag).getByRole('button', { name: 'Afwijzen' }));
    expect(onDecide).toHaveBeenCalledTimes(1);
    expect(onDecide).toHaveBeenCalledWith('r1', 'rejected', 'accepted');
  });

  it('admin, paneel geopend langs Direct goedkeuren: ook daar vraagt Afwijzen in de voet de bevestiging, met de status pending', async () => {
    const { onDecide } = toonBeheer(ADMIN, [ruil({ status: 'pending', rust: TE_KORT })]);
    await klik(tabel().getByRole('button', { name: 'Direct goedkeuren, bekijk eerst de rusttijd' }));
    await klik(within(await paneel()).getByRole('button', { name: 'Afwijzen' }));
    const vraag = await screen.findByRole('dialog', { name: 'Dienstruil afwijzen?' });
    expect(onDecide).not.toHaveBeenCalled();
    await klik(within(vraag).getByRole('button', { name: 'Afwijzen' }));
    expect(onDecide).toHaveBeenCalledTimes(1);
    expect(onDecide).toHaveBeenCalledWith('r1', 'rejected', 'pending');
  });

  it('via de naam neemt de voet ook eerst 0,7 s niets aan; daarna wijst één klik af zonder bevestiging, ook nadat het paneel eerst langs de rijknop open stond', async () => {
    const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
    await klik(tabel().getByRole('button', { name: 'Goedkeuren, bekijk eerst de rusttijd' }));
    await klik(within(await paneel()).getByRole('button', { name: 'Sluiten' }));
    // Het paneel schuift eerst uit (±0,3 s) en verdwijnt dan uit de boom.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 3000 });
    expect(onDecide).not.toHaveBeenCalled();

    await klik(tabel().getByTitle('Details bekijken'));
    const open = await paneel();
    // jsdom kent `pointer-events` niet: hier alleen dat de voet op slot staat en weer vrijkomt.
    const voet = within(open).getByRole('button', { name: 'Afwijzen' }).parentElement!;
    expect(voet.className).toContain('pointer-events-none');
    await waitFor(() => expect(voet.className).not.toContain('pointer-events-none'), { timeout: 3000 });
    expect(onDecide).not.toHaveBeenCalled();
    await klik(within(open).getByRole('button', { name: 'Afwijzen' }));
    expect(onDecide).toHaveBeenCalledTimes(1);
    expect(onDecide).toHaveBeenCalledWith('r1', 'rejected', 'accepted');
    expect(screen.queryByRole('dialog', { name: 'Dienstruil afwijzen?' })).toBeNull();
  });

  // Herstelronde 2: de plaatsgrendel. Ook na de 0,7 s ligt Goedkeuren van de
  // voet onder de rijknop: wie opnieuw op dezelfde plek klikte ("de eerste klik
  // pakte niet") keurde goed zonder de rustregels te lezen. De rijknop onthoudt
  // daarom het punt van de klik; zolang de aanwijzer daar niet weg is geweest,
  // doet een klik in de voet op dat punt niets. jsdom kent `pointer-events`
  // niet: de tijdgrendel houdt hier niets tegen, deze tests meten alleen de
  // plaats. De echte geometrie en de wachttijden staan in de e2e-spec.
  describe('plaatsgrendel van de voet', () => {
    const P = { x: 900, y: 560 };
    type Punt = { x: number; y: number };
    /** Een klik met een aanwijzer of een vinger: detail 1 en een plaats. De
     *  `klik` van hierboven is voor de code een toetsenbordklik (detail 0). */
    const wijs = async (knop: HTMLElement, punt: Punt = P) => {
      await act(async () => { fireEvent.click(knop, { detail: 1, clientX: punt.x, clientY: punt.y }); });
    };
    /** De aanwijzer beweegt, of een vinger raakt het scherm. */
    const aanwijzer = async (soort: 'pointermove' | 'pointerdown', punt: Punt) => {
      await act(async () => { window.dispatchEvent(new MouseEvent(soort, { clientX: punt.x, clientY: punt.y, bubbles: true })); });
    };
    const openLangsRijknop = async (naam = 'Goedkeuren, bekijk eerst de rusttijd') => {
      await wijs(tabel().getByRole('button', { name: naam }));
      return paneel();
    };
    const inVoet = (open: HTMLElement, naam: string) => within(open).getByRole('button', { name: naam });

    it('een klik in de voet op (bijna) het punt van de openingsklik doet niets: geen beslissing, geen bevestiging, wel de rustregels in beeld', async () => {
      const inBeeld = vi.spyOn(Element.prototype, 'scrollIntoView');
      const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
      const open = await openLangsRijknop();
      expect(inBeeld).not.toHaveBeenCalled();
      await wijs(inVoet(open, 'Goedkeuren'));
      await wijs(inVoet(open, 'Goedkeuren'), { x: P.x + 11, y: P.y });
      await wijs(inVoet(open, 'Afwijzen'), { x: P.x - 8, y: P.y + 8 });
      await wijs(inVoet(open, 'Wijzigingsgeschiedenis'));
      expect(onDecide).not.toHaveBeenCalled();
      // Alleen het paneel: geen bevestiging, geen geschiedenis.
      expect(screen.getAllByRole('dialog')).toEqual([open]);
      expect(inBeeld).toHaveBeenCalledTimes(4);
      expect(inBeeld.mock.contexts.at(-1)).toBe(within(open).getByRole('region', { name: 'Rusttijd' }));
      expect(inBeeld).toHaveBeenLastCalledWith({ block: 'nearest', behavior: 'smooth' });
      inBeeld.mockRestore();
    });

    it('admin, geopend langs Direct goedkeuren: Goedkeuren in de voet op hetzelfde punt opent de bevestiging niet', async () => {
      const { onDecide } = toonBeheer(ADMIN, [ruil({ status: 'pending', rust: TE_KORT })]);
      const open = await openLangsRijknop('Direct goedkeuren, bekijk eerst de rusttijd');
      await wijs(inVoet(open, 'Goedkeuren'));
      expect(screen.queryByRole('dialog', { name: 'Direct goedkeuren' })).toBeNull();
      expect(screen.getAllByRole('dialog')).toEqual([open]);
      expect(onDecide).not.toHaveBeenCalled();
    });

    it('minder beweging: de rustregels komen zonder schuifanimatie in beeld', async () => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query.includes('prefers-reduced-motion'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
      }));
      const inBeeld = vi.spyOn(Element.prototype, 'scrollIntoView');
      toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
      await wijs(inVoet(await openLangsRijknop(), 'Goedkeuren'));
      expect(inBeeld).toHaveBeenLastCalledWith({ block: 'nearest', behavior: 'auto' });
      inBeeld.mockRestore();
    });

    it('een klik op een ander punt gaat gewoon door, vanaf de straal zelf (12 px)', async () => {
      const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
      const open = await openLangsRijknop();
      await wijs(inVoet(open, 'Goedkeuren'), { x: P.x + 12, y: P.y });
      expect(onDecide).toHaveBeenCalledTimes(1);
      expect(onDecide).toHaveBeenCalledWith('r1', 'approved', 'accepted');
    });

    // "Dezelfde plek" is voor de planner het icoon, niet één punt: een tweede
    // klik of tik elders op hetzelfde rij-icoon viel buiten de straal en keurde
    // goed. Het vak van de rijknop telt daarom mee, met een marge van 8 px.
    // jsdom meet niets (elk vak is 0 x 0, en dan geldt alleen de straal): hier
    // krijgt de rijknop het vak van een icoon van 40 x 32 px.
    describe('het vak van de rijknop', () => {
      const VAK = { left: 880, right: 920, top: 544, bottom: 576, width: 40, height: 32, x: 880, y: 544, toJSON: () => ({}) } as DOMRect;
      const HOEK = { x: VAK.left + 4, y: VAK.top + 4 };
      const openOpIcoon = async () => {
        const rijKnop = tabel().getByRole('button', { name: 'Goedkeuren, bekijk eerst de rusttijd' });
        vi.spyOn(rijKnop, 'getBoundingClientRect').mockReturnValue(VAK);
        await wijs(rijKnop, HOEK);
        return paneel();
      };

      it('een klik elders op het icoon, of binnen de marge ernaast, is geslikt, ook ver buiten de straal rond het punt', async () => {
        const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
        const open = await openOpIcoon();
        // De andere hoek van het icoon: 40 px van het punt van de eerste klik.
        await wijs(inVoet(open, 'Goedkeuren'), { x: VAK.right - 4, y: VAK.bottom - 4 });
        await wijs(inVoet(open, 'Goedkeuren'), { x: VAK.right + 8, y: VAK.bottom + 8 });
        await wijs(inVoet(open, 'Afwijzen'), { x: VAK.left - 8, y: VAK.top - 8 });
        expect(onDecide).not.toHaveBeenCalled();
        expect(screen.getAllByRole('dialog')).toEqual([open]);
      });

      it('net buiten de marge gaat de klik gewoon door', async () => {
        const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
        await wijs(inVoet(await openOpIcoon(), 'Goedkeuren'), { x: VAK.right + 9, y: VAK.bottom - 4 });
        expect(onDecide).toHaveBeenCalledTimes(1);
        expect(onDecide).toHaveBeenCalledWith('r1', 'approved', 'accepted');
      });

      it('de straal rond het punt blijft gelden waar ze buiten het vak met marge valt', async () => {
        const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
        const rijKnop = tabel().getByRole('button', { name: 'Goedkeuren, bekijk eerst de rusttijd' });
        vi.spyOn(rijKnop, 'getBoundingClientRect').mockReturnValue(VAK);
        // De klik valt op de linkerrand van het icoon; 11 px verder naar links
        // is buiten vak plus marge (8 px), binnen de straal (12 px).
        await wijs(rijKnop, { x: VAK.left, y: 560 });
        const open = await paneel();
        await wijs(inVoet(open, 'Goedkeuren'), { x: VAK.left - 11, y: 560 });
        expect(onDecide).not.toHaveBeenCalled();
        await wijs(inVoet(open, 'Goedkeuren'), { x: VAK.left - 12, y: 560 });
        expect(onDecide).toHaveBeenCalledTimes(1);
      });

      it('een beweging of aanraking binnen het vak lost de grendel niet, pas buiten het vak met marge', async () => {
        const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
        const open = await openOpIcoon();
        await aanwijzer('pointermove', { x: VAK.right - 2, y: VAK.bottom - 2 });
        await aanwijzer('pointerdown', { x: VAK.right + 8, y: VAK.top });
        await wijs(inVoet(open, 'Goedkeuren'), HOEK);
        expect(onDecide).not.toHaveBeenCalled();
        await aanwijzer('pointermove', { x: VAK.right + 9, y: VAK.top });
        await wijs(inVoet(open, 'Goedkeuren'), HOEK);
        expect(onDecide).toHaveBeenCalledTimes(1);
      });
    });

    // De geslikte klik annuleerde alleen de klik: het indrukken ervoor gaf de
    // knop van de voet al de focus, zonder focusring. Spatie of Enter keurde dan
    // goed zonder dat de aanwijzer bewoog en zonder dat de rustregels gelezen
    // waren. Het indrukken op de plek geeft daarom geen focus meer, en na de
    // geslikte klik staat de focus op het paneel.
    describe('focus na een geslikte klik', () => {
      /** Indrukken met een aanwijzer; `false` = de standaardactie (focus geven) is tegengehouden. */
      const drukIn = (knop: HTMLElement, punt: Punt = P) => fireEvent.mouseDown(knop, { detail: 1, clientX: punt.x, clientY: punt.y });

      it('indrukken op de plek geeft de knop eronder geen focus; elders en na wegbewegen wel', async () => {
        toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
        const open = await openLangsRijknop();
        expect(drukIn(inVoet(open, 'Goedkeuren'))).toBe(false);
        expect(drukIn(inVoet(open, 'Afwijzen'), { x: P.x + 11, y: P.y })).toBe(false);
        expect(drukIn(inVoet(open, 'Goedkeuren'), { x: P.x + 12, y: P.y })).toBe(true);
        await aanwijzer('pointermove', { x: P.x + 60, y: P.y });
        expect(drukIn(inVoet(open, 'Goedkeuren'))).toBe(true);
      });

      it('na de geslikte klik staat de focus op het paneel, ook als de knop ze toch kreeg', async () => {
        const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
        const open = await openLangsRijknop();
        const knop = inVoet(open, 'Goedkeuren');
        // Een browser die de focus geeft vóór het indrukken geannuleerd kan worden.
        knop.focus();
        expect(document.activeElement).toBe(knop);
        await wijs(knop);
        expect(document.activeElement).toBe(open);
        expect(onDecide).not.toHaveBeenCalled();
      });

      it('buiten een venster (de pagina, de achtergrond) blijft een klik op de plek wat hij was', async () => {
        toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
        await openLangsRijknop();
        const buiten = screen.getByRole('table', { name: 'Dienstruilen' });
        const opRij = vi.fn();
        buiten.addEventListener('click', opRij);
        expect(drukIn(buiten)).toBe(true);
        await wijs(buiten);
        expect(opRij).toHaveBeenCalledTimes(1);
        buiten.removeEventListener('click', opRij);
      });

      it('toetsenbord in de voet blijft gewoon werken: Tab naar Goedkeuren, Enter keurt goed', async () => {
        const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
        const open = await openLangsRijknop();
        const knop = inVoet(open, 'Goedkeuren');
        knop.focus();
        // Enter of spatie op een knop geeft een klik met detail 0.
        await klik(knop);
        expect(onDecide).toHaveBeenCalledTimes(1);
        expect(onDecide).toHaveBeenCalledWith('r1', 'approved', 'accepted');
      });
    });

    it('op een ander punt vraagt Afwijzen de bevestiging van de rijknop, zoals voorheen', async () => {
      const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
      await wijs(inVoet(await openLangsRijknop(), 'Afwijzen'), { x: P.x - 60, y: P.y });
      expect(await screen.findByRole('dialog', { name: 'Dienstruil afwijzen?' })).toBeTruthy();
      expect(onDecide).not.toHaveBeenCalled();
    });

    it('na wegbewegen werkt het punt zelf weer; een beweging binnen de straal lost de grendel niet', async () => {
      const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
      const open = await openLangsRijknop();
      await aanwijzer('pointermove', { x: P.x + 8, y: P.y + 8 });
      await wijs(inVoet(open, 'Goedkeuren'));
      expect(onDecide).not.toHaveBeenCalled();
      // De planner leest de rustregels (de aanwijzer gaat erheen) en komt terug.
      await aanwijzer('pointermove', { x: P.x - 150, y: P.y - 300 });
      await aanwijzer('pointermove', P);
      await wijs(inVoet(open, 'Goedkeuren'));
      expect(onDecide).toHaveBeenCalledTimes(1);
      expect(onDecide).toHaveBeenCalledWith('r1', 'approved', 'accepted');
    });

    it('een aanraking elders lost de grendel ook; een aanraking op het punt zelf niet', async () => {
      const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
      const open = await openLangsRijknop();
      await aanwijzer('pointerdown', P);
      await wijs(inVoet(open, 'Goedkeuren'));
      expect(onDecide).not.toHaveBeenCalled();
      await aanwijzer('pointerdown', { x: P.x, y: P.y - 200 });
      await wijs(inVoet(open, 'Goedkeuren'));
      expect(onDecide).toHaveBeenCalledTimes(1);
    });

    it('toetsenbord in de voet (detail 0) valt niet onder de plaatsgrendel, ook niet met de plaats van de openingsklik', async () => {
      const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
      const open = await openLangsRijknop();
      await act(async () => { fireEvent.click(inVoet(open, 'Goedkeuren'), { clientX: P.x, clientY: P.y }); });
      expect(onDecide).toHaveBeenCalledTimes(1);
      expect(onDecide).toHaveBeenCalledWith('r1', 'approved', 'accepted');
    });

    it('geopend met Enter of spatie: de focus staat op het paneel, niet op een knop die beslist, en er is geen plaatsgrendel', async () => {
      const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
      // Enter of spatie op de rijknop geeft een klik met detail 0 op (0, 0).
      await klik(tabel().getByRole('button', { name: 'Goedkeuren, bekijk eerst de rusttijd' }));
      const open = await paneel();
      expect(document.activeElement).toBe(open);
      expect(onDecide).not.toHaveBeenCalled();
      await wijs(inVoet(open, 'Goedkeuren'), { x: 0, y: 0 });
      expect(onDecide).toHaveBeenCalledTimes(1);
    });

    describe('opruiming', () => {
      /** Luisteraars op window voor de aanwijzer die er nog hangen: de twee die
       *  de grendel lossen (beweging, aanraking) en de twee die op de plek
       *  slikken (indrukken, klik). */
      const bespied = () => {
        const erbij = vi.spyOn(window, 'addEventListener');
        const eraf = vi.spyOn(window, 'removeEventListener');
        const hangend = () => erbij.mock.calls
          .filter(([soort, fn]) => /^(pointer(move|down)|mousedown|click)$/.test(soort) && !eraf.mock.calls.some(([s, f]) => s === soort && f === fn))
          .map(([soort]) => soort).sort();
        return { hangend, klaar: () => { erbij.mockRestore(); eraf.mockRestore(); } };
      };
      const GRENDEL = ['click', 'mousedown', 'pointerdown', 'pointermove'];

      it('het paneel sluiten wist de grendel en haalt de luisteraars van window; via de naam werkt het oude punt meteen', async () => {
        const { hangend, klaar } = bespied();
        const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
        const open = await openLangsRijknop();
        expect(hangend()).toEqual(GRENDEL);
        await klik(within(open).getByRole('button', { name: 'Sluiten' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 3000 });
        expect(hangend()).toEqual([]);

        await klik(tabel().getByTitle('Details bekijken'));
        await wijs(inVoet(await paneel(), 'Goedkeuren'));
        expect(onDecide).toHaveBeenCalledTimes(1);
        expect(hangend()).toEqual([]);
        klaar();
      });

      it('wegbewegen haalt de luisteraars weg; het scherm verlaten met de grendel aan ook', async () => {
        const { hangend, klaar } = bespied();
        const { unmount } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
        const open = await openLangsRijknop();
        expect(hangend()).toEqual(GRENDEL);
        await aanwijzer('pointermove', { x: P.x + 40, y: P.y });
        expect(hangend()).toEqual([]);

        // Dicht en opnieuw langs de rijknop: de grendel staat er weer, het scherm verdwijnt.
        await klik(within(open).getByRole('button', { name: 'Sluiten' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 3000 });
        await openLangsRijknop();
        expect(hangend()).toEqual(GRENDEL);
        unmount();
        expect(hangend()).toEqual([]);
        klaar();
      });

      it('toont het paneel een andere ruil, dan geldt de grendel van de vorige niet meer', async () => {
        const { hangend, klaar } = bespied();
        const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT }), ruil({ id: 'r2', shiftLine: '2606', rust: TE_KORT })]);
        const rij = (dienst: string) => within(screen.getAllByRole('row').find((r) => r.textContent?.includes(`Dienst ${dienst}`))!);
        await wijs(rij('2505').getByRole('button', { name: 'Goedkeuren, bekijk eerst de rusttijd' }));
        await paneel();
        expect(hangend()).toEqual(GRENDEL);
        // In het echt een link of de terugknop; jsdom kent de achtergrond van
        // het paneel niet, dus de naam van de andere rij is hier aanklikbaar.
        await klik(rij('2606').getByTitle('Details bekijken'));
        expect(hangend()).toEqual([]);
        await wijs(inVoet(await paneel(), 'Goedkeuren'));
        expect(onDecide).toHaveBeenCalledTimes(1);
        expect(onDecide).toHaveBeenCalledWith('r2', 'approved', 'accepted');
        klaar();
      });

      it('de bevestiging van Afwijzen in de rij sluiten wist de grendel en haalt de luisteraars van window, na Annuleren en na bevestigen', async () => {
        const { hangend, klaar } = bespied();
        const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
        await wijs(tabel().getByRole('button', { name: 'Afwijzen' }));
        const vraag = await screen.findByRole('dialog', { name: 'Dienstruil afwijzen?' });
        expect(hangend()).toEqual(GRENDEL);
        // Annuleren met het toetsenbord: de aanwijzer bewoog niet.
        await klik(within(vraag).getByRole('button', { name: 'Annuleren' }));
        expect(hangend()).toEqual([]);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 3000 });
        // De plek is gewist: in het paneel via de naam beslist een klik op het oude punt gewoon.
        await klik(tabel().getByTitle('Details bekijken'));
        const open = await paneel();
        await wijs(inVoet(open, 'Goedkeuren'));
        expect(onDecide).toHaveBeenCalledTimes(1);
        expect(onDecide).toHaveBeenLastCalledWith('r1', 'approved', 'accepted');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 3000 });

        // Opnieuw, en nu bevestigen op een andere plek: ook dan is alles weg.
        await wijs(tabel().getByRole('button', { name: 'Afwijzen' }));
        expect(hangend()).toEqual(GRENDEL);
        await wijs(within(await screen.findByRole('dialog', { name: 'Dienstruil afwijzen?' })).getByRole('button', { name: 'Afwijzen' }), { x: P.x - 60, y: P.y });
        expect(onDecide).toHaveBeenLastCalledWith('r1', 'rejected', 'accepted');
        await waitFor(() => expect(hangend()).toEqual([]));
        klaar();
      });
    });

    // Afwijzen in de rij opent de bevestiging midden in het venster. Op 768 tot
    // ±800 px breed, met de tabel naar rechts geschoven, ligt haar knop Afwijzen
    // onder Afwijzen van de rij: de tweede klik van een dubbelklik (of een
    // herhaalde klik later) bevestigde de vraag ongelezen. De rijknop zet daarom
    // dezelfde plaatsgrendel; de geometrie zelf staat in de e2e-spec.
    describe('Afwijzen in de rij', () => {
      const openVraag = async (hoe: (knop: HTMLElement) => Promise<void> = wijs) => {
        await hoe(tabel().getByRole('button', { name: 'Afwijzen' }));
        return screen.findByRole('dialog', { name: 'Dienstruil afwijzen?' });
      };

      it('een klik in de bevestiging op de plek van de rijknop bevestigt niets en sluit niets; elders op de knop wijst de klik af', async () => {
        // Ook zonder rustwaarschuwing: Afwijzen vraagt in elke rij een bevestiging.
        const { onDecide } = toonBeheer(PLANNER, [ruil()]);
        const vraag = await openVraag();
        const bevestig = within(vraag).getByRole('button', { name: 'Afwijzen' });
        expect(fireEvent.mouseDown(bevestig, { detail: 1, clientX: P.x, clientY: P.y }), 'indrukken op de plek geeft de knop geen focus').toBe(false);
        await wijs(bevestig);
        await wijs(bevestig, { x: P.x + 11, y: P.y });
        await wijs(within(vraag).getByRole('button', { name: 'Annuleren' }), { x: P.x - 8, y: P.y + 8 });
        expect(onDecide).not.toHaveBeenCalled();
        expect(screen.getAllByRole('dialog')).toEqual([vraag]);
        expect(document.activeElement).toBe(vraag);

        await wijs(bevestig, { x: P.x - 60, y: P.y });
        expect(onDecide).toHaveBeenCalledTimes(1);
        expect(onDecide).toHaveBeenCalledWith('r1', 'rejected', 'accepted');
      });

      it('na wegbewegen bevestigt een klik op het punt zelf weer gewoon', async () => {
        const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
        const vraag = await openVraag();
        // De planner leest de vraag (de aanwijzer gaat erheen) en komt terug.
        await aanwijzer('pointermove', { x: P.x - 200, y: P.y - 80 });
        await wijs(within(vraag).getByRole('button', { name: 'Afwijzen' }));
        expect(onDecide).toHaveBeenCalledTimes(1);
        expect(onDecide).toHaveBeenCalledWith('r1', 'rejected', 'accepted');
      });

      it('admin bij een ruil die op de collega wacht: dezelfde grendel, met de status pending', async () => {
        const { onDecide } = toonBeheer(ADMIN, [ruil({ status: 'pending' })]);
        const vraag = await openVraag();
        await wijs(within(vraag).getByRole('button', { name: 'Afwijzen' }));
        expect(onDecide).not.toHaveBeenCalled();
        await wijs(within(vraag).getByRole('button', { name: 'Afwijzen' }), { x: P.x, y: P.y + 40 });
        expect(onDecide).toHaveBeenCalledWith('r1', 'rejected', 'pending');
      });

      it('geopend met Enter of spatie is er geen plaatsgrendel: de bevestiging werkt op elk punt', async () => {
        const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
        const vraag = await openVraag(klik);
        await wijs(within(vraag).getByRole('button', { name: 'Afwijzen' }), { x: 0, y: 0 });
        expect(onDecide).toHaveBeenCalledTimes(1);
      });

      it('toetsenbord in de bevestiging (detail 0) valt niet onder de grendel', async () => {
        const { onDecide } = toonBeheer(PLANNER, [ruil({ rust: TE_KORT })]);
        const vraag = await openVraag();
        await act(async () => { fireEvent.click(within(vraag).getByRole('button', { name: 'Afwijzen' }), { clientX: P.x, clientY: P.y }); });
        expect(onDecide).toHaveBeenCalledTimes(1);
        expect(onDecide).toHaveBeenCalledWith('r1', 'rejected', 'accepted');
      });
    });
  });
});

// Tegenlezing 12-11 (ronde 6, punt 12): de uren van het bord tellen alleen als
// ze vers van de server kwamen, na de doorvoer komen ze uit de eigen planning
// (alle delen), en alleen stap 3 verstuurt de aanvraag.
describe('Dienstruil: uren van een dienst en wat de wizard verstuurt (tegenlezing 12-11)', () => {
  const ALEX = { id: 'c2', name: 'Alex Collega', employeeId: 'C2', role: 'chauffeur', isActive: true } as User;
  const UREN = /\d{2}:\d{2}–\d{2}:\d{2}/;
  const voorstel = (extra: Partial<SwapRequest> = {}): SwapRequest => ({
    id: 'v1', shiftId: 'x1', requesterId: ALEX.id, targetDriverId: CHAUFFEUR.id, status: 'pending',
    createdAt: '2026-11-04T08:00:00.000Z', shiftDate: '2026-12-05', shiftLine: '2323', returnDate: '2026-12-12', returnCode: 'vrij', ...extra,
  });
  const BORD = { month: '2026-12', dates: [], drivers: [], cells: { [ALEX.id]: { '2026-12-05': { code: '2323', kind: 'service', label: 'Dienst 2323', segments: ['06:45–10:00 (loop 4500)', '15:45–19:35'] } } } };
  /** apiFetch zoals de app hem ziet: het bord met de gegeven koppen, de rest leeg. */
  const bordAntwoord = (koppen: Record<string, string> = {}) => vi.mocked(apiFetch).mockImplementation(async (url) => (
    String(url).startsWith('/api/month-planning')
      ? new Response(JSON.stringify(BORD), { status: 200, headers: { 'content-type': 'application/json', ...koppen } })
      : new Response('{}', { status: 200 })
  ));
  const bordVerzoeken = () => vi.mocked(apiFetch).mock.calls.filter(([url]) => String(url).startsWith('/api/month-planning'));
  const kaart = (id: string) => document.querySelector<HTMLElement>(`[data-record="${id}"]`)!;
  const zetStandaard = () => { vi.mocked(apiFetch).mockReset(); vi.mocked(apiFetch).mockImplementation(async () => new Response('{}', { status: 200 })); };
  // jsdom kent scrollTo op een element niet; de wizard scrolt bij elke stapwissel naar boven.
  if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};
  beforeEach(zetStandaard);
  afterEach(zetStandaard);

  it('een bord uit de cache van de service worker (zonder bereik) toont geen uren; een vers antwoord wel', async () => {
    bordAntwoord({ 'X-VHB-Bron': 'cache' });
    const eerste = toon([CHAUFFEUR, ALEX], [voorstel()]);
    await waitFor(() => expect(bordVerzoeken()).toHaveLength(1));
    expect(bordVerzoeken()[0][0]).toBe('/api/month-planning?month=2026-12');
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(kaart('v1').textContent).toContain('Dienst 2323');
    expect(kaart('v1').textContent).not.toMatch(UREN);
    eerste.unmount();

    bordAntwoord();
    toon([CHAUFFEUR, ALEX], [voorstel()]);
    await waitFor(() => expect(kaart('v1').textContent).toMatch(/06:45–10:00\s·\s15:45–19:35/));
  });

  it('na de doorvoer: de uren van alle delen uit de eigen planning, en het bord wordt er niet voor gevraagd', async () => {
    const shifts = [
      { id: 'g1', date: '2026-12-06', startTime: '06:00', endTime: '10:00', line: '2404', busNumber: '', loopnr: '', driverId: CHAUFFEUR.id },
      { id: 'g2', date: '2026-12-06', startTime: '15:00', endTime: '19:00', line: '2404', busNumber: '', loopnr: '', driverId: CHAUFFEUR.id },
    ];
    render(<SwapRequestsView user={CHAUFFEUR} swaps={[voorstel({ id: 'a1', shiftId: 'g1', status: 'approved', shiftDate: '2026-12-06', shiftLine: '2404' })]} shifts={shifts} users={[CHAUFFEUR, ALEX]} onSave={vi.fn().mockResolvedValue(true)} onConfirmSeen={vi.fn()} />);
    expect(within(kaart('a1')).getByRole('button', { name: 'Begrepen, ik rijd deze dienst' })).toBeTruthy();
    // Vroeger alleen het eerste deel (de rij van de ruil): "06:00–10:00".
    expect(kaart('a1').textContent).toMatch(/06:00–10:00\s·\s15:00–19:00/);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(bordVerzoeken()).toHaveLength(0);
  });

  it('alleen stap 3 verstuurt: een submit vanuit stap 2 (Enter in het zoekveld) laat niets vertrekken, ook niet met alles al gekozen', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    apiJsonMock.mockImplementation(async (url: string) => {
      // De dag van mijn dienst (met takeover), daarna de komende weken van de collega.
      if (url.includes('takeover=1')) return { days: [{ date: '2026-11-20', working: [CHAUFFEUR.id, ALEX.id], leave: [], free: [], lines: { [CHAUFFEUR.id]: '2101', [ALEX.id]: '2303' } }] };
      if (url.startsWith('/api/availability')) return { days: [{ date: '2026-11-25', working: [ALEX.id], leave: [], free: [], lines: { [ALEX.id]: '2202' } }] };
      return { ruilen: [], totaal: 0 };
    });
    const mijnDienst = { id: 's1', date: '2026-11-20', startTime: '08:00', endTime: '16:00', line: '2101', busNumber: '', loopnr: '', driverId: CHAUFFEUR.id };
    render(<SwapRequestsView user={CHAUFFEUR} swaps={[]} shifts={[mijnDienst]} users={[CHAUFFEUR, ALEX]} onSave={onSave} />);
    const klik = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
    await klik(screen.getByRole('button', { name: 'Dienstruil aanvragen' }));
    const wizard = await screen.findByRole('dialog');
    await klik(within(wizard).getByRole('button', { name: /Dienst 2101/ }));
    await klik(await within(wizard).findByRole('button', { name: /Alex Collega/ }));
    await klik(await within(wizard).findByRole('button', { name: /Dienst 2202/ }));
    expect(within(wizard).getByRole('button', { name: 'Ruilverzoek versturen' })).toHaveProperty('disabled', false);

    // Terug naar stap 2: dienst, collega en tegenprestatie zijn gekozen. Een
    // submit van het formulier (zoals Enter in het zoekveld) doet niets.
    await klik(within(wizard).getByRole('button', { name: 'Vorige stap' }));
    expect(within(wizard).getByText('Stap 2 van 3')).toBeTruthy();
    await act(async () => { fireEvent.submit(wizard.querySelector('form')!); });
    expect(onSave).not.toHaveBeenCalled();
    expect(within(wizard).getByText('Stap 2 van 3')).toBeTruthy();
    expect(within(wizard).queryByRole('alert')).toBeNull();

    // In stap 3 verstuurt dezelfde submit gewoon, zoals vroeger.
    await klik(within(wizard).getByRole('button', { name: /Alex Collega/ }));
    await klik(await within(wizard).findByRole('button', { name: /Dienst 2202/ }));
    await act(async () => { fireEvent.submit(wizard.querySelector('form')!); });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].at(-1)).toMatchObject({ shiftId: 's1', targetDriverId: ALEX.id, returnDate: '2026-11-25', returnCode: '2202', status: 'pending' });
  });
});

// Ronde 17K: de rij van een eigen aanvraag onder Mijn verzoeken. Haar twee
// knoppen wijzigen iets en geen enkele proef bediende ze hier: intrekken zolang
// de planner nog niet goedkeurde, en voor de staf wissen uit de geschiedenis.
// Bij de staf staat een afgewezen of ingetrokken ruil ook onder Afgehandeld,
// met een knop met dezelfde naam: elke proef zoekt daarom in de rij zelf. Wat er
// echt naar de server vertrekt staat in e2e/deeplinks-ruil.spec.ts.
describe('Dienstruil: een eigen aanvraag onder Mijn verzoeken', () => {
  type Toast = { message: string; tone?: string };
  const ALEX = { id: 'c2', name: 'Alex Collega', employeeId: 'C2', role: 'chauffeur', isActive: true } as User;
  const ADMIN = { id: 'a1', name: 'Ada Admin', employeeId: 'A1', role: 'admin', isActive: true } as User;
  const DAG = '2026-11-20';
  const INTREKKEN = 'Aanvraag intrekken';
  const WISSEN = 'Uit geschiedenis wissen';
  const eigen = (kijker: User, extra: Partial<SwapRequest> = {}): SwapRequest => ({
    id: 'e1', shiftId: 's1', requesterId: kijker.id, targetDriverId: ALEX.id, status: 'pending',
    createdAt: '2026-11-04T08:00:00.000Z', shiftDate: DAG, shiftLine: '2505', returnDate: '2026-11-25', returnCode: 'vrij', ...extra,
  });
  const dienst = (id: string, date: string, line: string): Shift => (
    { id, date, startTime: '06:12', endTime: '09:30', line, busNumber: '', loopnr: '', driverId: CHAUFFEUR.id }
  );
  const opstelling = (kijker: User, swaps: SwapRequest[], shifts: Shift[] = []) => {
    const onDecide = vi.fn().mockResolvedValue(true);
    const onSave = vi.fn().mockResolvedValue(true);
    const beeld = (lijst: SwapRequest[]) => (
      <SwapRequestsView user={kijker} swaps={lijst} shifts={shifts} users={[CHAUFFEUR, ALEX, PLANNER, ADMIN]} onSave={onSave} onDecide={onDecide} />
    );
    const { rerender } = render(beeld(swaps));
    return { onDecide, onSave, ververs: (lijst: SwapRequest[]) => rerender(beeld(lijst)) };
  };
  const klik = async (knop: HTMLElement) => { await act(async () => { fireEvent.click(knop); }); };
  /** De kop van de rij: het aanraakdoel dat open- en dichtklapt. */
  const kop = (nummer: string) => within(screen.getByRole('list', { name: 'Mijn verzoeken' })).getByRole('button', { name: new RegExp(`Dienst ${nummer}`) });
  const rij = (nummer: string) => kop(nummer).closest('li')!;
  /** De knoppen onder de kop; wat dicht is telt niet mee. */
  const knoppen = (nummer: string) => within(rij(nummer)).getAllByRole('button').slice(1).map((k) => k.textContent);
  const vraag = (naam: string) => screen.findByRole('dialog', { name: naam });
  const vraagWeg = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  const toasts: Toast[] = [];
  const opToast = (e: Event) => { const { message, tone } = (e as CustomEvent<Toast>).detail; toasts.push({ message, tone }); };
  beforeEach(() => { toasts.length = 0; window.addEventListener('vhb-toast', opToast); });
  afterEach(() => window.removeEventListener('vhb-toast', opToast));

  const VOOR_STAF = { pending: [INTREKKEN], accepted: [INTREKKEN], approved: [], rejected: [WISSEN], cancelled: [WISSEN], completed: [] };
  it.each([
    ['chauffeur', CHAUFFEUR, { ...VOOR_STAF, rejected: [], cancelled: [] }],
    ['planner', PLANNER, VOOR_STAF],
    ['beheerder', ADMIN, VOOR_STAF],
  ])('%s: de status bepaalt welke knop er staat, en pas als de rij openstaat', async (_rol, kijker, verwacht) => {
    const statussen = Object.keys(verwacht) as Array<SwapRequest['status']>;
    opstelling(kijker, statussen.map((status, i) => eigen(kijker, { id: status, shiftLine: `250${i}`, status })));
    for (const [i, status] of statussen.entries()) {
      expect(knoppen(`250${i}`), `${status}, dicht`).toEqual([]);
      await klik(kop(`250${i}`));
      expect(knoppen(`250${i}`), `${status}, open`).toEqual(verwacht[status]);
    }
    // Elke rij staat los van de andere open of dicht, en klapt ook weer dicht. Haar
    // inhoud blijft staan voor de beweging, maar is dan niet te bereiken.
    await klik(kop('2500'));
    expect(kop('2500').getAttribute('aria-expanded')).toBe('false');
    expect(knoppen('2500')).toEqual([]);
    expect(rij('2500').textContent).toContain('Verloop');
    expect(kop('2501').getAttribute('aria-expanded')).toBe('true');
  }, 20_000);

  it('dicht: dag, dienst en status; open: uren, overname, verloop, rusttijd en dan pas de knop', async () => {
    opstelling(CHAUFFEUR, [
      eigen(CHAUFFEUR, {
        swapType: 'overname', returnDate: undefined, returnCode: undefined,
        rust: [{ wie: 'collega', datum: DAG, dienst: '2505', rustVoor: 340, rustNa: null, teKort: true }],
      }),
      // Doorgevoerd: de dienst staat niet meer in de eigen planning, dus zonder uren.
      eigen(CHAUFFEUR, { id: 'e2', shiftId: 'weg', shiftDate: '2026-11-21', shiftLine: '2606', status: 'approved' }),
      // Een oude ruil draagt zelf geen dag of dienst: de planning vult ze aan, ook in het verloop.
      eigen(CHAUFFEUR, {
        id: 'e3', shiftId: 's3', shiftDate: undefined, shiftLine: undefined, returnCode: '4101',
        rust: [{ wie: 'aanvrager', datum: '2026-11-25', dienst: '4101', rustVoor: 340, rustNa: null, teKort: true }],
      }),
      // Zonder dag in ruil is een ruil nog geen overname, en zonder einduur staan er geen uren.
      eigen(CHAUFFEUR, { id: 'e4', shiftId: 's4', shiftDate: '2026-11-23', shiftLine: '2808', returnDate: undefined, returnCode: undefined }),
    ], [dienst('s1', DAG, '2505'), dienst('s3', '2026-11-22', '2707'), { ...dienst('s4', '2026-11-23', '2808'), endTime: '' }]);

    expect(rij('2505').parentElement).toBe(screen.getByRole('list', { name: 'Mijn verzoeken' }));
    expect(kop('2505').textContent).toBe('Vr 20 novemberDienst 2505In behandeling');
    expect(kop('2606').textContent).toBe('Za 21 novemberDienst 2606Goedgekeurd');
    expect(kop('2707').textContent).toBe('Zo 22 novemberDienst 2707In behandeling');
    // Een link naar de ruil zoekt de titel hierop en zet er de focus.
    expect(kop('2505').querySelector('[data-record="e1"]')?.textContent).toBe('Vr 20 november');

    for (const nummer of ['2505', '2606', '2707', '2808']) await klik(kop(nummer));
    const tekst = rij('2505').textContent!;
    const plaatsen = ['06:12–09:30', 'Overname, geen tegenprestatie', 'Verloop', 'Te weinig rust: Alex Collega, dienst 2505', INTREKKEN].map((stuk) => tekst.indexOf(stuk));
    expect(plaatsen).not.toContain(-1);
    expect(plaatsen).toEqual([...plaatsen].sort((a, b) => a - b));
    const verloop = (nummer: string) => within(rij(nummer)).getByRole('region', { name: 'Verloop per persoon' }).textContent;
    expect(verloop('2505')).toContain('Chauffeur A (jij)');
    expect(verloop('2505')).toContain('Neemt dienst 2505 over op vr 20 nov');
    for (const nummer of ['2606', '2808']) expect(rij(nummer).textContent, nummer).not.toMatch(/–|Overname|Rusttijd/);
    expect(rij('2707').textContent).toContain('06:12–09:30');
    expect(rij('2707').textContent).toContain('Te weinig rust: Jij, dienst 4101');
    expect(verloop('2707')).toContain('Krijgt dienst 2707 op zo 22 nov');
  });

  it('intrekken vraagt eerst een bevestiging; Annuleren doet niets, bevestigen trekt precies die aanvraag in', async () => {
    // De aanvraag die we intrekken staat in het midden, dus nooit toevallig vooraan of achteraan.
    const { onDecide, onSave } = opstelling(CHAUFFEUR, [
      eigen(CHAUFFEUR, { status: 'accepted' }),
      eigen(CHAUFFEUR, { id: 'e2', shiftDate: '2026-11-21', shiftLine: '2606', status: 'accepted' }),
      eigen(CHAUFFEUR, { id: 'e3', shiftDate: '2026-11-22', shiftLine: '2707' }),
    ]);
    await klik(kop('2505'));
    await klik(kop('2606'));
    const intrekken = (nummer: string) => within(rij(nummer)).getByRole('button', { name: INTREKKEN });
    await klik(intrekken('2505'));
    const eerste = await vraag(INTREKKEN);
    expect(within(eerste).getByRole('heading', { name: INTREKKEN })).toBeTruthy();
    expect(within(eerste).getByText('Deze ruilaanvraag intrekken? Je collega en de planner zien hem dan niet meer.')).toBeTruthy();
    expect(within(eerste).getAllByRole('button').map((k) => k.textContent)).toEqual(['Annuleren', 'Intrekken']);
    expect(onDecide).not.toHaveBeenCalled();
    await klik(within(eerste).getByRole('button', { name: 'Annuleren' }));
    await vraagWeg();
    expect(onDecide).not.toHaveBeenCalled();
    expect(knoppen('2505')).toEqual([INTREKKEN]);

    await klik(intrekken('2606'));
    await klik(within(await vraag(INTREKKEN)).getByRole('button', { name: 'Intrekken' }));
    await vraagWeg();
    expect(onDecide.mock.calls).toEqual([['e2', 'cancelled', 'accepted']]);
    expect(toasts).toEqual([{ message: 'Aanvraag ingetrokken.', tone: 'success' }]);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('intrekken: één verzoek zolang de server niet antwoordde, en zonder succes geen melding van het scherm', async () => {
    const { onDecide } = opstelling(CHAUFFEUR, [eigen(CHAUFFEUR)]);
    let antwoord!: (gelukt: boolean) => void;
    onDecide.mockReturnValue(new Promise<boolean>((klaar) => { antwoord = klaar; }));
    await klik(kop('2505'));
    await klik(within(rij('2505')).getByRole('button', { name: INTREKKEN }));
    const bevestig = within(await vraag(INTREKKEN)).getByRole('button', { name: 'Intrekken' });
    await klik(bevestig);
    await klik(bevestig);
    expect(onDecide).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog')).toBeTruthy();
    // De reden van een mislukking meldt de datalaag; de aanvraag blijft staan zoals ze stond.
    await act(async () => { antwoord(false); });
    await vraagWeg();
    expect(toasts).toEqual([]);
    expect(kop('2505').getAttribute('aria-expanded')).toBe('true');
    expect(knoppen('2505')).toEqual([INTREKKEN]);
  });

  it('intrekken geeft de status mee die er stond toen de bevestiging openging', async () => {
    const { onDecide, ververs } = opstelling(CHAUFFEUR, [eigen(CHAUFFEUR)]);
    await klik(kop('2505'));
    await klik(within(rij('2505')).getByRole('button', { name: INTREKKEN }));
    const open = await vraag(INTREKKEN);
    // Intussen accepteert de collega: de lijst ververst onder de open bevestiging.
    ververs([eigen(CHAUFFEUR, { status: 'accepted' })]);
    expect(kop('2505').textContent).toContain('Wacht op planner');
    expect(kop('2505').getAttribute('aria-expanded')).toBe('true');
    await klik(within(open).getByRole('button', { name: 'Intrekken' }));
    expect(onDecide.mock.calls).toEqual([['e1', 'cancelled', 'pending']]);
  });

  it('na een verversing blijft de open rij open, houdt de knop de focus en gaat de nieuwe status mee', async () => {
    const tweede = eigen(CHAUFFEUR, { id: 'e2', shiftDate: '2026-11-21', shiftLine: '2606' });
    const { onDecide, ververs } = opstelling(CHAUFFEUR, [eigen(CHAUFFEUR), tweede]);
    await klik(kop('2606'));
    const knop = within(rij('2606')).getByRole('button', { name: INTREKKEN });
    act(() => knop.focus());
    // De rij erboven valt weg en de collega accepteert, terwijl er nog geen bevestiging openstaat.
    ververs([{ ...tweede, status: 'accepted' }]);
    expect(kop('2606').getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(knop);
    await klik(knop);
    await klik(within(await vraag(INTREKKEN)).getByRole('button', { name: 'Intrekken' }));
    await vraagWeg();
    expect(onDecide.mock.calls).toEqual([['e2', 'cancelled', 'accepted']]);
  });

  it('wissen (staf) noemt de ruil in de bevestiging en bewaart de lijst zonder precies die ruil', async () => {
    const lijst = [
      eigen(PLANNER, { status: 'rejected' }),
      eigen(PLANNER, { id: 'e2', shiftLine: '2606', status: 'rejected', verloop: [{ soort: 'geweigerd', door: 'collega', op: '2026-11-04T09:00:00.000Z' }] }),
      eigen(PLANNER, { id: 'e3', shiftLine: '2707', status: 'cancelled' }),
      eigen(CHAUFFEUR, { id: 'ander', shiftLine: '2808', status: 'approved' }),
    ];
    const { onDecide, onSave } = opstelling(PLANNER, lijst);
    const TITEL = 'Wissel uit de geschiedenis wissen';
    for (const [nummer, status, woord] of [['2505', 'Afgewezen', 'afgewezen'], ['2606', 'Geweigerd', 'geweigerd'], ['2707', 'Geannuleerd', 'ingetrokken']]) {
      const kopje = kop(nummer);
      expect(kopje.textContent).toContain(status);
      await klik(kopje);
      const vak = kopje.closest('li')!;
      expect(vak.textContent).toMatch(/Verloop.*Uit geschiedenis wissen$/);
      await klik(within(vak).getByRole('button', { name: WISSEN }));
      const open = await vraag(TITEL);
      expect(within(open).getByText(`Deze ${woord} wissel van Pieter Planner definitief wissen? Dit kan niet ongedaan gemaakt worden; het activiteitenlog houdt wel bij dat hij verwijderd is.`)).toBeTruthy();
      expect(within(open).getAllByRole('button').map((k) => k.textContent)).toEqual(['Annuleren', 'Wissen']);
      await klik(within(open).getByRole('button', { name: 'Annuleren' }));
      await vraagWeg();
    }
    expect(onSave).not.toHaveBeenCalled();

    await klik(within(rij('2606')).getByRole('button', { name: WISSEN }));
    await klik(within(await vraag(TITEL)).getByRole('button', { name: 'Wissen' }));
    await vraagWeg();
    expect(onSave).toHaveBeenCalledTimes(1);
    // Het scherm zegt alleen wat eruit moet, saveSwaps haalt de lijst vers op.
    // Een aanvraag die het scherm nog niet kent, blijft dus bewaard.
    const nu = [...lijst, eigen(CHAUFFEUR, { id: 'nieuw', shiftLine: '2909' })];
    expect(onSave.mock.calls[0][0](nu).map((s: SwapRequest) => s.id)).toEqual(['e1', 'e3', 'ander', 'nieuw']);
    expect(onDecide).not.toHaveBeenCalled();
  }, 20_000);
});

// Ronde 17M: de lijst rond die rijen, met Toon meer eronder, en de vijf toestanden
// zonder rijen in beeld. Naar Laden… en naar de stille regel bij een vraag van een
// collega keek nog geen enkele test. `staat` leest alles onder het kopje, zodat er
// precies één toestand kan staan. Wat een echte browser toevoegt (draaien, de focus)
// staat in e2e/deeplinks-ruil.spec.ts.
describe('Dienstruil: de lijst van Mijn verzoeken', () => {
  const ALEX = { id: 'c2', name: 'Alex Collega', employeeId: 'C2', role: 'chauffeur', isActive: true } as User;
  const ADMIN = { id: 'a1', name: 'Ada Admin', employeeId: 'A1', role: 'admin', isActive: true } as User;
  const KOP = 'Mijn verzoeken';
  const LADEN = 'Laden…';
  const STIL = 'Je hebt zelf geen ruil lopen.';
  const LEEG = 'Nog geen ruilverzoekenKies “Dienstruil aanvragen”, je collega en de planner keuren daarna goed.';
  const MISLUKT = 'Opnieuw proberenLaden mislukt';
  const OPNIEUW = /^Opnieuw proberen/;
  const twee = (n: number) => String(n).padStart(2, '0');
  const ruil = (id: string, extra: Partial<SwapRequest>): SwapRequest => ({
    id, shiftId: `s-${id}`, requesterId: CHAUFFEUR.id, targetDriverId: ALEX.id, status: 'pending',
    createdAt: '2026-11-04T08:00:00.000Z', returnDate: '2026-12-29', returnCode: 'vrij', ...extra,
  });
  /** `n` eigen aanvragen die nog lopen, de vroegste dag eerst: dienst 5001 en verder. */
  const eigen = (n: number, kijker: User = CHAUFFEUR) => Array.from({ length: n }, (_, i) => ruil(`e${i + 1}`, { requesterId: kijker.id, shiftDate: `2026-12-${twee(i + 1)}`, shiftLine: String(5001 + i) }));
  /** `n` eigen aanvragen van vroeger, zoals het archief ze geeft: dienst 6001 en verder. */
  const oud = (n: number, kijker: User = CHAUFFEUR) => Array.from({ length: n }, (_, i) => ruil(`o${i + 1}`, {
    requesterId: kijker.id, status: 'rejected', shiftDate: `2026-05-${twee(28 - i)}`, shiftLine: String(6001 + i), createdAt: '2026-05-01T08:00:00.000Z', decidedAt: `2026-05-${twee(28 - i)}T08:00:00.000Z`,
  }));
  /** Een collega vraagt iets aan de chauffeur; staf ziet elke open ruil. */
  const VRAAG = ruil('vraag', { requesterId: ALEX.id, targetDriverId: CHAUFFEUR.id, shiftDate: '2026-11-20', shiftLine: '2404' });

  /** Het archief in het klein: per pagina, met het totaal. `traag` = elk antwoord
   *  wacht tot `geef()`, `stuk` = het komt niet. */
  const archief = (alle: SwapRequest[], begin: { traag?: boolean; stuk?: boolean } = {}) => {
    const s = { traag: false, stuk: false, ...begin, gevraagd: [] as string[], geef: async () => {} };
    let wacht: Array<() => void> = [];
    s.geef = async () => { const nu = wacht; wacht = []; await act(async () => { nu.forEach((klaar) => klaar()); }); };
    apiJsonMock.mockImplementation(async (pad: string) => {
      const { pathname, searchParams } = new URL(pad, 'http://portaal.test');
      if (pathname !== '/api/swaps/archief') return {};
      s.gevraagd.push(pad);
      if (s.traag) await new Promise<void>((klaar) => { wacht.push(klaar); });
      if (s.stuk) throw new Error('stuk');
      const vanaf = Number(searchParams.get('vanaf'));
      return { ruilen: alle.slice(vanaf, vanaf + Number(searchParams.get('aantal'))), totaal: alle.length, grens: '2026-08-01' };
    });
    return s;
  };
  const scherm = async (kijker: User, swaps: SwapRequest[]) => {
    const beeld = (lijst: SwapRequest[]) => (
      <SwapRequestsView user={kijker} swaps={lijst} shifts={[] as Shift[]} users={[CHAUFFEUR, ALEX, PLANNER, ADMIN]} onSave={vi.fn().mockResolvedValue(true)} onDecide={vi.fn().mockResolvedValue(true)} />
    );
    const { rerender } = render(beeld(swaps));
    await act(async () => {});
    return { ververs: (lijst: SwapRequest[]) => act(async () => { rerender(beeld(lijst)); }) };
  };
  const kolom = () => screen.getByText(KOP).parentElement!;
  const lijst = () => within(kolom()).getByRole('list', { name: KOP });
  const rijen = () => [...lijst().children] as HTMLElement[];
  const diensten = () => rijen().map((rij) => /Dienst (\d+)/.exec(rij.textContent!)![1]);
  /** Alles onder het kopje, en bij een lijst alleen de voet onder haar rijen. */
  const staat = () => kolom().textContent!.replace(KOP, '');
  const voet = () => lijst().parentElement!.textContent!.replace(lijst().textContent!, '');
  const knop = (naam: RegExp) => within(kolom()).getByRole<HTMLButtonElement>('button', { name: naam });
  const klik = async (doel: HTMLElement) => { await act(async () => { fireEvent.click(doel); }); };

  it('zonder aanvraag: Laden… tot het archief antwoordt, en pas dan de lege kaart; ook als de laatste aanvraag wegvalt', async () => {
    const server = archief([], { traag: true });
    const { ververs } = await scherm(CHAUFFEUR, []);
    expect(staat()).toBe(LADEN);
    await server.geef();
    expect(staat()).toBe(LEEG);
    expect(within(kolom()).queryByRole('button')).toBeNull();
    await ververs(eigen(1));
    expect(diensten()).toEqual(['5001']);
    // Valt ze uit het venster, dan kan ze in het archief staan: eerst opnieuw vragen.
    await ververs([]);
    expect(staat()).toBe(LADEN);
    await server.geef();
    expect(staat()).toBe(LEEG);
    expect(server.gevraagd).toEqual(Array(2).fill('/api/swaps/archief?vanaf=0&aantal=10'));
  });

  it('wacht er een vraag van een collega: één stille regel in de plaats van de lege kaart, ook als die vraag later komt of wegvalt', async () => {
    const server = archief([], { traag: true });
    const { ververs } = await scherm(CHAUFFEUR, [VRAAG]);
    expect(staat()).toBe(LADEN);
    await server.geef();
    expect(staat()).toBe(STIL);
    await ververs([]);
    expect(staat()).toBe(LEEG);
    await ververs([VRAAG]);
    expect(staat()).toBe(STIL);
    // Ernaast staat ook nog wat al aanvaard is, en een goedgekeurde wissel die de
    // chauffeur nog moet bevestigen. Een geweigerde vraag niet meer.
    for (const status of ['accepted', 'approved'] as const) {
      await ververs([{ ...VRAAG, status }]);
      expect(staat(), status).toBe(STIL);
    }
    await ververs([{ ...VRAAG, status: 'rejected' }]);
    expect(staat()).toBe(LEEG);
    // Een eigen aanvraag erbij: de lijst, en van de stille regel blijft niets staan.
    await ververs([VRAAG, ...eigen(1)]);
    expect(diensten()).toEqual(['5001']);
    expect(staat()).toBe(lijst().textContent);
  });

  it.each([['planner', PLANNER], ['beheerder', ADMIN]])('%s: deze kolom wacht nooit op het archief en toont er niets uit', async (_rol, kijker) => {
    const server = archief(oud(1, kijker), { traag: true });
    const { ververs } = await scherm(kijker, []);
    expect(staat()).toBe(LEEG);
    await server.geef();
    // De ene vraag is van Afgehandeld: daar staat de eigen aanvraag van vroeger, hier niet.
    expect(server.gevraagd).toEqual(['/api/swaps/archief?vanaf=0&aantal=10']);
    expect(screen.getByText(/Dienst 6001/)).toBeTruthy();
    expect(staat()).toBe(LEEG);
    // Een open ruil tussen twee collega's staat bij staf ernaast: ook dan de stille regel.
    await ververs([VRAAG]);
    expect(staat()).toBe(STIL);
    await ververs(eigen(1, kijker));
    expect(diensten()).toEqual(['5001']);
    await ververs([]);
    expect(staat()).toBe(LEEG);
  });

  it('komt het archief niet en is er geen rij: de knop die opnieuw vraagt, nooit een lege staat', async () => {
    const server = archief(oud(2), { stuk: true });
    await scherm(CHAUFFEUR, [VRAAG]);
    expect(staat()).toBe(MISLUKT);
    expect(within(kolom()).queryByRole('list')).toBeNull();
    server.traag = true;
    await klik(knop(OPNIEUW));
    expect(staat()).toBe(LADEN);
    await server.geef();
    expect(staat()).toBe(MISLUKT);
    server.stuk = false;
    await klik(knop(OPNIEUW));
    await server.geef();
    expect(diensten()).toEqual(['6001', '6002']);
    expect(voet()).toBe('');
    expect(server.gevraagd).toEqual(Array(3).fill('/api/swaps/archief?vanaf=0&aantal=10'));
  });

  it('komt het archief niet en zijn er wel rijen: die blijven staan, met de knop eronder in dezelfde kaart', async () => {
    const server = archief(oud(12), { stuk: true });
    await scherm(CHAUFFEUR, eigen(3));
    expect(diensten()).toEqual(['5001', '5002', '5003']);
    expect(voet()).toBe(MISLUKT);
    expect(staat()).toBe(lijst().textContent! + MISLUKT);
    await klik(knop(OPNIEUW));
    expect(server.gevraagd).toHaveLength(2);
    expect(voet()).toBe(MISLUKT);
    server.stuk = false;
    await klik(knop(OPNIEUW));
    expect(diensten()).toEqual(['5001', '5002', '5003', '6001', '6002', '6003', '6004', '6005', '6006', '6007']);
    expect(voet()).toBe('Toon 5 meer10 van 15');
  });

  it.each([
    [1, 0, ['']],
    [10, 0, ['']],
    [11, 0, ['Toon 1 meer10 van 11', '']],
    [14, 0, ['Toon 4 meer10 van 14', '']],
    [3, 22, ['Toon 10 meer10 van 25', 'Toon 5 meer20 van 25', '']],
  ])('%i in het venster en %i in het archief: tien per tik, met de teller onder de rijen', async (lopend, vroeger, voeten) => {
    archief(oud(vroeger));
    await scherm(CHAUFFEUR, eigen(lopend));
    const alle = [...eigen(lopend), ...oud(vroeger)].map((r) => r.shiftLine);
    for (const [tik, verwacht] of voeten.entries()) {
      if (tik) await klik(knop(/^Toon \d+ meer/));
      expect(diensten(), `na ${tik} tikken`).toEqual(alle.slice(0, 10 * (tik + 1)));
      expect(voet(), `na ${tik} tikken`).toBe(verwacht);
    }
  });

  it('komt de volgende pagina nog, dan staat er al bij wat geladen was en is de knop bezig', async () => {
    const server = archief(oud(22));
    await scherm(CHAUFFEUR, eigen(3));
    server.traag = true;
    await klik(knop(/^Toon 10 meer/));
    expect(diensten()).toHaveLength(13);
    expect(voet()).toBe('Toon 10 meer13 van 25');
    expect([knop(/^Toon/).disabled, knop(/^Toon/).getAttribute('aria-busy')]).toEqual([true, 'true']);
    await server.geef();
    expect(diensten()).toHaveLength(20);
    expect(voet()).toBe('Toon 5 meer20 van 25');
    expect([knop(/^Toon/).disabled, knop(/^Toon/).getAttribute('aria-busy')]).toEqual([false, null]);
    expect(server.gevraagd).toEqual(['/api/swaps/archief?vanaf=0&aantal=10', '/api/swaps/archief?vanaf=10&aantal=10']);
  });

  it.each([['chauffeur', CHAUFFEUR], ['planner', PLANNER], ['beheerder', ADMIN]])('%s: konden de ruilen zelf niet laden, dan gaat die fout voor, ook boven rijen; mislukt pas een latere verversing, dan blijft de lijst staan', async (_rol, kijker) => {
    const herlaadCollectie = vi.fn().mockResolvedValue(undefined);
    appData.waarde = { collectieStaat: { swaps: { geslaagd: false, mislukt: true } }, herlaadCollectie };
    archief([]);
    const { ververs } = await scherm(kijker, eigen(1, kijker));
    expect(within(kolom()).getByRole('alert').textContent).toContain('De dienstruilen konden niet laden.');
    expect(staat()).toBe(within(kolom()).getByRole('alert').textContent);
    await klik(knop(OPNIEUW));
    expect(herlaadCollectie.mock.calls).toEqual([['swaps']]);
    for (const mislukt of [false, true]) {
      appData.waarde = { collectieStaat: { swaps: { geslaagd: true, mislukt } }, herlaadCollectie };
      await ververs(eigen(1, kijker));
      expect(diensten()).toEqual(['5001']);
      expect(screen.queryByRole('alert')).toBeNull();
    }
  });

  it('een stille verversing en een gedraaide telefoon: dezelfde rijen, evenveel, de open rij blijft open en houdt de focus', async () => {
    let breed = false;
    const luisteraars = new Set<() => void>();
    vi.stubGlobal('matchMedia', (media: string) => ({
      get matches() { return breed; }, media, addEventListener: (_: string, cb: () => void) => luisteraars.add(cb), removeEventListener: (_: string, cb: () => void) => luisteraars.delete(cb),
    }));
    const draai = () => act(async () => { breed = !breed; luisteraars.forEach((cb) => cb()); });
    const koppen = () => screen.getAllByText(/^(Mijn verzoeken|Openstaande dienstruilen)$/).map((kop) => kop.textContent);
    archief([]);
    const { ververs } = await scherm(CHAUFFEUR, [VRAAG, ...eigen(14)]);
    await klik(knop(/^Toon 4 meer/));
    const twaalfde = knop(/Dienst 5012/);
    await klik(twaalfde);
    twaalfde.focus();
    const vak = kolom();
    const kijk = (volgorde: string[], wat: string) => {
      expect(koppen(), wat).toEqual(volgorde);
      expect(kolom(), wat).toBe(vak);
      expect(rijen(), wat).toHaveLength(14);
      expect(twaalfde.getAttribute('aria-expanded'), wat).toBe('true');
      expect(document.activeElement, wat).toBe(twaalfde);
    };
    // Op de telefoon staat voor een chauffeur eerst wat op zijn antwoord wacht.
    const STAAND = ['Openstaande dienstruilen', KOP];
    kijk(STAAND, 'staand');
    await draai();
    kijk([KOP, 'Openstaande dienstruilen'], 'gedraaid');
    await ververs([VRAAG, ...eigen(14)]);
    kijk([KOP, 'Openstaande dienstruilen'], 'gedraaid en ververst');
    await draai();
    kijk(STAAND, 'weer staand');
  }, 20_000);
});

// Ronde 17N: de rij van een open ruil in Openstaande dienstruilen, zoals planner en
// beheerder ze zien. Geen enkele proef klapte er een open, en in geen enkele was een
// staflid zelf de aangezochte collega. jsdom toont ook Beheer dienstruilen, met
// dezelfde namen: elke proef zoekt daarom in deze lijst. Wat een echte browser
// toevoegt (wat er in beeld staat, toetsen, een link) staat in
// e2e/deeplinks-ruil.spec.ts.
describe('Dienstruil: de rij van een open ruil bij de staf', () => {
  const ALEX = { id: 'c2', name: 'Alex Collega', employeeId: 'C2', role: 'chauffeur', isActive: true } as User;
  const ADMIN = { id: 'a1', name: 'Ada Admin', employeeId: 'A1', role: 'admin', isActive: true } as User;
  const TECHNIEKER = { id: 't1', name: 'Tine Technieker', employeeId: 'T1', role: 'technieker', isActive: true } as User;
  const NAAMLOOS = { id: 'n1', name: '', employeeId: 'N1', role: 'chauffeur', isActive: true } as User;
  const STAF: Array<[string, User]> = [['planner', PLANNER], ['beheerder', ADMIN]];
  const LIJST = 'Openstaande dienstruilen';
  const DAG = '2026-11-20';
  const ruil = (extra: Partial<SwapRequest> = {}): SwapRequest => ({
    id: 'r1', shiftId: 's1', requesterId: CHAUFFEUR.id, targetDriverId: ALEX.id, status: 'pending',
    createdAt: '2026-11-04T08:00:00.000Z', shiftDate: DAG, shiftLine: '2505', returnDate: '2026-11-25', returnCode: 'vrij', ...extra,
  });
  const dienst = (id: string, date: string, line: string): Shift => (
    { id, date, startTime: '06:12', endTime: '09:30', line, busNumber: '', loopnr: '', driverId: CHAUFFEUR.id }
  );
  const rust = (wie: 'aanvrager' | 'collega', teKort: boolean): NonNullable<SwapRequest['rust']>[number] => (
    { wie, datum: DAG, dienst: '2505', rustVoor: teKort ? 340 : 660, rustNa: null, teKort }
  );
  const opstelling = async (kijker: User, swaps: SwapRequest[], shifts: Shift[] = []) => {
    const onDecide = vi.fn().mockResolvedValue(true);
    const onConfirmSeen = vi.fn().mockResolvedValue(true);
    const beeld = (lijst: SwapRequest[]) => (
      <SwapRequestsView user={kijker} swaps={lijst} shifts={shifts} users={[CHAUFFEUR, ALEX, PLANNER, ADMIN, TECHNIEKER, NAAMLOOS]} onSave={vi.fn().mockResolvedValue(true)} onDecide={onDecide} onConfirmSeen={onConfirmSeen} />
    );
    const { rerender } = render(beeld(swaps));
    await act(async () => {});
    return { onDecide, onConfirmSeen, ververs: (lijst: SwapRequest[]) => act(async () => { rerender(beeld(lijst)); }) };
  };
  const klik = async (knop: HTMLElement) => { await act(async () => { fireEvent.click(knop); }); };
  const rijen = (naam = LIJST) => [...screen.getByRole('list', { name: naam }).children] as HTMLElement[];
  /** De knop van een rij: alles wat er dicht te lezen is. */
  const kop = (i = 0, naam = LIJST) => rijen(naam)[i].querySelector<HTMLButtonElement>(':scope > button')!;
  const koppen = () => rijen().map((_, i) => kop(i).textContent);
  /** De tekst onder de knop, en de knoppen die er te bereiken zijn. */
  const inhoud = (i = 0) => rijen()[i].textContent!.replace(kop(i).textContent!, '');
  const knoppen = (i = 0) => within(rijen()[i]).getAllByRole('button').slice(1).map((k) => k.textContent);
  const isOpen = (i = 0, naam = LIJST) => kop(i, naam).getAttribute('aria-expanded');
  const bevestig = async (naam: string) => {
    await klik(within(await screen.findByRole('dialog')).getByRole('button', { name: naam }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  };

  it.each(STAF)('%s: dicht alleen de namen, de dag en de stand; wat de kijker kan doen staat pas in de uitklap', async (_rol, kijker) => {
    const aanMij = { targetDriverId: kijker.id };
    await opstelling(kijker, [
      ruil({ id: 'wacht' }),
      ruil({ id: 'akkoord', shiftDate: '2026-11-21', status: 'accepted' }),
      ruil({ id: 'antwoord', shiftDate: '2026-11-22', ...aanMij }),
      ruil({ id: 'bevestig', shiftDate: '2026-11-23', status: 'approved', ...aanMij }),
      ruil({ id: 'aanvaard', shiftDate: '2026-11-24', status: 'accepted', ...aanMij }),
    ]);
    const DICHT = [
      `Chauffeur A → ${kijker.name}Zo 22 novJouw antwoord`,
      `Chauffeur A → ${kijker.name}Ma 23 novGoedgekeurd`,
      'Chauffeur A → Alex CollegaZa 21 novWacht op planner',
      `Chauffeur A → ${kijker.name}Di 24 novWacht op planner`,
      'Chauffeur A → Alex CollegaVr 20 novIn behandeling',
    ];
    const KNOPPEN = [['Weigeren', 'Accepteren'], ['Begrepen, ik rijd deze dienst'], [], [], []];
    expect(koppen()).toEqual(DICHT);
    for (const i of DICHT.keys()) {
      expect([isOpen(i), inhoud(i), knoppen(i)], DICHT[i]).toEqual(['false', '', []]);
      await klik(kop(i));
      expect([isOpen(i), knoppen(i)], DICHT[i]).toEqual(['true', KNOPPEN[i]]);
      expect(inhoud(i), DICHT[i]).toMatch(/^Dienst 2505Verloop/);
      expect(inhoud(i).includes(`${kijker.name} (jij)`), DICHT[i]).toBe(DICHT[i].includes(kijker.name));
    }
    expect(koppen()).toEqual(DICHT);
    // Weer dicht: de inhoud blijft staan voor de beweging, maar is niet te bereiken.
    await klik(kop(0));
    expect([isOpen(0), knoppen(0), isOpen(1)]).toEqual(['false', [], 'true']);
    expect(inhoud(0)).toContain('Weigeren');
  }, 20_000);

  it.each([['chauffeur', CHAUFFEUR], ['technieker', TECHNIEKER]])('%s: wat op zijn antwoord wacht is een kaart met de knoppen meteen erbij, nooit deze rij', async (_rol, kijker) => {
    await opstelling(kijker, [ruil({ requesterId: ALEX.id, targetDriverId: kijker.id }), ruil({ id: 'ander', requesterId: ALEX.id, targetDriverId: PLANNER.id, shiftLine: '2606' })]);
    expect(screen.queryByRole('list', { name: LIJST })).toBeNull();
    const kolom = screen.getByText(LIJST).parentElement!;
    expect(kolom.textContent).toContain('Dienst 2505Vr 20 novemberJouw antwoord');
    expect(within(kolom).getAllByRole('button').map((k) => k.textContent)).toEqual(['Weigeren', 'Accepteren']);
    expect(document.body.textContent).not.toContain('2606');
  });

  it.each(STAF)('%s als aangezochte collega: weigeren, accepteren en bevestigen vertrekken voor precies die ruil', async (_rol, kijker) => {
    const aanMij = { targetDriverId: kijker.id };
    const { onDecide, onConfirmSeen, ververs } = await opstelling(kijker, [ruil({ id: 'ander' }), ruil({ id: 'r1', ...aanMij }), ruil({ id: 'r2', shiftDate: '2026-11-21', ...aanMij })]);
    const druk = async (i: number, naam: string) => {
      if (isOpen(i) === 'false') await klik(kop(i));
      await klik(within(rijen()[i]).getByRole('button', { name: naam }));
    };
    await druk(0, 'Weigeren');
    await bevestig('Weigeren');
    await druk(1, 'Accepteren');
    await bevestig('Accepteren');
    expect(onDecide.mock.calls).toEqual([['r1', 'rejected', 'pending'], ['r2', 'accepted', 'pending']]);
    // De planner keurde ze goed: nu vraagt dezelfde open rij een bevestiging.
    const BEGREPEN = 'Begrepen, ik rijd deze dienst';
    await ververs([ruil({ id: 'r2', shiftDate: '2026-11-21', status: 'approved', ...aanMij }), ruil({ id: 'r3', shiftDate: '2026-11-22', status: 'approved', ...aanMij })]);
    expect(isOpen(0)).toBe('true');
    await klik(kop(1));
    let antwoord!: (gelukt: boolean) => void;
    onConfirmSeen.mockReturnValueOnce(new Promise<boolean>((klaar) => { antwoord = klaar; }));
    await druk(0, BEGREPEN);
    expect(onConfirmSeen.mock.calls).toEqual([['r2']]);
    expect([knoppen(0), knoppen(1)], 'tot de server antwoordt').toEqual([['Bevestigen…'], [BEGREPEN]]);
    expect(within(rijen()[0]).getByRole<HTMLButtonElement>('button', { name: 'Bevestigen…' }).disabled).toBe(true);
    await act(async () => { antwoord(false); });
    expect(knoppen(0), 'niet gelukt').toEqual([BEGREPEN]);
    // Lukt het wel, dan is daarna ook de volgende te bevestigen.
    await druk(0, BEGREPEN);
    await druk(1, BEGREPEN);
    expect(onConfirmSeen.mock.calls).toEqual([['r2'], ['r2'], ['r3']]);
    expect(onDecide).toHaveBeenCalledTimes(2);
  }, 20_000);

  it('te weinig rust staat op de rij zelf, bij elke stand en één keer; genoeg of onbekende rust niet', async () => {
    const aanMij = { targetDriverId: PLANNER.id };
    await opstelling(PLANNER, [
      ruil({ id: 'onbekend' }),
      ruil({ id: 'leeg', shiftDate: '2026-11-21', rust: [] }),
      ruil({ id: 'genoeg', shiftDate: '2026-11-22', rust: [rust('collega', false)] }),
      ruil({ id: 'tekort', shiftDate: '2026-11-23', rust: [rust('collega', true)] }),
      ruil({ id: 'eerste', shiftDate: '2026-11-24', rust: [rust('aanvrager', true), rust('collega', false)] }),
      ruil({ id: 'tweede', shiftDate: '2026-11-25', rust: [rust('aanvrager', false), rust('collega', true)] }),
      ruil({ id: 'beiden', shiftDate: '2026-11-26', rust: [rust('aanvrager', true), rust('collega', true)] }),
      ruil({ id: 'antwoord', shiftDate: '2026-11-27', rust: [rust('collega', true)], ...aanMij }),
      // Net goedgekeurd: de waarschuwing blijft tot de lijst ververst, want de server stuurt dan geen rust meer mee.
      ruil({ id: 'goedgekeurd', shiftDate: '2026-11-28', status: 'approved', rust: [rust('collega', true)], ...aanMij }),
      ruil({ id: 'akkoord', shiftDate: '2026-11-29', status: 'accepted', rust: [rust('collega', true)] }),
    ]);
    const TE_WEINIG = 'Te weinig rust';
    const naDeDag = koppen().map((tekst) => tekst!.replace(/^.* nov/, ''));
    expect(naDeDag).toEqual([
      `Jouw antwoord${TE_WEINIG}`, `Goedgekeurd${TE_WEINIG}`, `Wacht op planner${TE_WEINIG}`,
      'In behandeling', 'In behandeling', 'In behandeling',
      ...Array(4).fill(`In behandeling${TE_WEINIG}`),
    ]);
    // Over wie het gaat staat in de uitklap.
    await klik(kop(7));
    expect(inhoud(7)).toMatch(/Te weinig rust: Chauffeur A, dienst 2505.*Alex Collega, dienst 2505/);
  });

  it('zonder collega, met een onbekende of lege naam, zonder dag en zonder dienst', async () => {
    await opstelling(PLANNER, [
      ruil({ id: 'open', targetDriverId: undefined }),
      ruil({ id: 'wie', shiftDate: '2026-11-21', requesterId: 'weg' }),
      ruil({ id: 'met-wie', shiftDate: '2026-11-22', targetDriverId: 'weg' }),
      // Een oude ruil draagt zelf geen dag of dienst: de planning vult ze aan, ook in het verloop.
      ruil({ id: 'oud', shiftId: 's3', shiftDate: undefined, shiftLine: undefined }),
      ruil({ id: 'naamloos', shiftDate: '2026-11-24', targetDriverId: NAAMLOOS.id }),
      ruil({ id: 'naamloze', shiftDate: '2026-11-25', requesterId: NAAMLOOS.id }),
      ruil({ id: 'niets', shiftId: 'weg', requesterId: 'weg', targetDriverId: 'ook-weg', shiftDate: undefined, shiftLine: undefined }),
    ], [dienst('s3', '2026-11-23', '2707')]);
    expect(koppen()).toEqual([
      'Chauffeur AVr 20 novIn behandeling',
      'Onbekend → Alex CollegaZa 21 novIn behandeling',
      'Chauffeur A → onbekendZo 22 novIn behandeling',
      'Chauffeur A → Alex CollegaMa 23 novIn behandeling',
      'Chauffeur A → onbekendDi 24 novIn behandeling',
      ' → Alex CollegaWo 25 novIn behandeling',
      'Onbekend → onbekendIn behandeling',
    ]);
    for (const i of rijen().keys()) await klik(kop(i));
    expect(inhoud(3)).toMatch(/^Dienst 270706:12–09:30Verloop.*Krijgt dienst 2707 op ma 23 nov/);
    expect(inhoud(6)).toMatch(/^Dienst --Verloop/);
  });

  it('open: dienst, uren, overname, verloop, rusttijd, toelichting en dan pas de knoppen; wat er niet is, laat niets achter', async () => {
    await opstelling(PLANNER, [
      ruil({ targetDriverId: PLANNER.id, swapType: 'overname', returnDate: undefined, returnCode: undefined, reason: 'Doktersbezoek', rust: [rust('collega', true)] }),
      ruil({ id: 'r2', shiftId: 's2', shiftDate: '2026-11-21', shiftLine: '2606' }),
      ruil({ id: 'r3', shiftId: 's3', shiftDate: '2026-11-22', shiftLine: '2707' }),
    ], [dienst('s1', DAG, '2505'), { ...dienst('s2', '2026-11-21', '2606'), endTime: '' }, { ...dienst('s3', '2026-11-22', '2707'), startTime: '' }]);
    for (const i of rijen().keys()) await klik(kop(i));
    const tekst = inhoud(0);
    const plaatsen = ['Dienst 2505', '06:12–09:30', 'Overname', 'Verloop', 'Chauffeur A', 'Pieter Planner (jij)', 'Te weinig rust: Jij, dienst 2505', 'Toelichting van de aanvrager', 'Doktersbezoek', 'Weigeren', 'Accepteren'].map((stuk) => tekst.indexOf(stuk));
    expect(plaatsen).not.toContain(-1);
    expect(plaatsen).toEqual([...plaatsen].sort((a, b) => a - b));
    // Ontbreekt het begin of het einde, dan staat er geen half tijdvak.
    expect(inhoud(1)).toMatch(/^Dienst 2606Verloop/);
    expect(inhoud(2)).toMatch(/^Dienst 2707Verloop/);
    expect(inhoud(1)).not.toMatch(/–|Overname|Rusttijd|Toelichting/);
  });

  it('dezelfde ruil in Beheer dienstruilen klapt apart open en dicht', async () => {
    const BEHEER = 'Beheer dienstruilen';
    await opstelling(PLANNER, [ruil()]);
    const stand = () => [isOpen(), isOpen(0, BEHEER)];
    expect(stand()).toEqual(['false', 'false']);
    await klik(kop());
    expect(stand()).toEqual(['true', 'false']);
    await klik(kop(0, BEHEER));
    expect(stand()).toEqual(['true', 'true']);
    await klik(kop());
    expect(stand()).toEqual(['false', 'true']);
  });

  it('een stille verversing: de open rij blijft open met de focus erop, ook als er een rij voor komt of wegvalt; valt ze zelf weg, dan blijven de andere zoals ze stonden', async () => {
    const eerste = ruil({ id: 'r1' });
    const tweede = ruil({ id: 'r2', shiftDate: '2026-11-21' });
    const { ververs } = await opstelling(PLANNER, [eerste, tweede]);
    const knop = kop(1);
    await klik(knop);
    act(() => knop.focus());
    const kijk = (i: number, tekst: string) => {
      expect(kop(i).textContent).toBe(tekst);
      expect([kop(i), isOpen(i), document.activeElement]).toEqual([knop, 'true', knop]);
    };
    await ververs([{ ...tweede, rust: [rust('collega', true)] }]);
    kijk(0, 'Chauffeur A → Alex CollegaZa 21 novIn behandelingTe weinig rust');
    await ververs([eerste, tweede]);
    kijk(1, 'Chauffeur A → Alex CollegaZa 21 novIn behandeling');
    expect(isOpen(0)).toBe('false');
    await ververs([eerste, { ...tweede, status: 'accepted' }]);
    kijk(0, 'Chauffeur A → Alex CollegaZa 21 novWacht op planner');
    // Iemand anders keurt goed: de ruil hoort hier niet meer.
    await ververs([eerste, { ...tweede, status: 'approved' }]);
    expect(koppen()).toEqual(['Chauffeur A → Alex CollegaVr 20 novIn behandeling']);
    expect(isOpen(0)).toBe('false');
    // Komt ze terug, dan weet het scherm nog dat ze openstond.
    await ververs([eerste, tweede]);
    expect([isOpen(0), isOpen(1)]).toEqual(['false', 'true']);
  });

  // De proef kiest zelf wanneer iets in beeld staat: jsdom kent geen plaatsen op het scherm.
  describe('"bekeken" aan de server', () => {
    const waarnemers: Array<{ el: Element; inBeeld: () => void }> = [];
    beforeEach(() => {
      vi.useRealTimers();
      vi.useFakeTimers({ now: new Date('2026-11-05T10:00:00+01:00'), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      waarnemers.length = 0;
      vi.stubGlobal('IntersectionObserver', class {
        constructor(private meld: (stand: Array<{ isIntersecting: boolean }>) => void) {}
        observe(el: Element) { waarnemers.push({ el, inBeeld: () => this.meld([{ isIntersecting: true }]) }); }
        disconnect() {}
      });
      _resetRuilBekekenVoorTests();
      vi.mocked(apiFetch).mockClear();
    });
    const wacht = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
    const verzoeken = () => vi.mocked(apiFetch).mock.calls;

    const BEKEKEN: SwapRequest['verloop'] = [
      { soort: 'aangevraagd', op: '2026-11-04T08:00:00.000Z', door: 'aanvrager' },
      { soort: 'bekeken', op: '2026-11-04T09:00:00.000Z', door: 'collega' },
    ];

    it.each(STAF)('%s als aangezochte collega: dicht nooit, open pas na 0,8 seconde in beeld, en daarna niet meer', async (_rol, kijker) => {
      const ander = ruil({ id: 'ander', shiftDate: '2026-11-21' });
      const { ververs } = await opstelling(kijker, [ruil({ targetDriverId: kijker.id }), ander]);
      await wacht(5000);
      expect([waarnemers, verzoeken()]).toEqual([[], []]);
      await klik(kop(0));
      // Het let op precies de inhoud van de uitklap, niet op de rij erboven.
      expect(waarnemers.map((w) => w.el.textContent)).toEqual([inhoud(0)]);
      await wacht(5000);
      expect(verzoeken(), 'open, maar niet in beeld').toEqual([]);
      waarnemers[0].inBeeld();
      await wacht(799);
      expect(verzoeken(), 'nog geen 0,8 seconde').toEqual([]);
      await wacht(1);
      expect(verzoeken()).toEqual([['/api/swaps/r1/bekeken', { method: 'POST', stil: true }]]);
      await klik(kop(0));
      await klik(kop(0));
      waarnemers.forEach((w) => w.inBeeld());
      await wacht(5000);
      expect(verzoeken()).toHaveLength(1);
      // De server meldt het terug, en de rust komt mee: de rij blijft open, met de focus waar de kijker stond.
      const accepteren = within(rijen()[0]).getByRole('button', { name: 'Accepteren' });
      act(() => accepteren.focus());
      await ververs([ruil({ targetDriverId: kijker.id, verloop: BEKEKEN, rust: [rust('collega', true)] }), ander]);
      expect([isOpen(0), knoppen(0)]).toEqual(['true', ['Weigeren', 'Accepteren']]);
      expect(document.activeElement).toBe(accepteren);
    });

    it.each(STAF)('%s: nooit voor een ruil die al bekeken is, die tussen twee anderen loopt of die geen antwoord meer vraagt', async (_rol, kijker) => {
      const aanMij = { targetDriverId: kijker.id };
      await opstelling(kijker, [
        ruil({ id: 'bekeken', verloop: BEKEKEN, ...aanMij }),
        ruil({ id: 'ander' }),
        ruil({ id: 'aanvaard', status: 'accepted', ...aanMij }),
        ruil({ id: 'goedgekeurd', status: 'approved', ...aanMij }),
      ]);
      expect(koppen().filter((tekst) => tekst!.endsWith('Jouw antwoord'))).toHaveLength(1);
      for (const i of rijen().keys()) await klik(kop(i));
      expect([...rijen().keys()].map((i) => isOpen(i))).toEqual(['true', 'true', 'true', 'true']);
      await wacht(5000);
      expect([waarnemers, verzoeken()]).toEqual([[], []]);
    });
  });
});

// Ronde 17O: de kaart waarmee je in stap 2 van een ruilaanvraag een collega kiest.
// Wie er staat en in welke volgorde, ligt vast in e2e/ruil.spec.ts. Hier wat nog geen
// enkele proef bekeek: wie als gekozen getoond wordt als je uit stap 3 terugkomt, en
// wat er overblijft van de aanvraag als je dan opnieuw kiest.
describe('Dienstruil: een collega kiezen in stap 2', () => {
  const collega = (id: string, name: string) => ({ id, name, employeeId: id, role: 'chauffeur', isActive: true }) as User;
  const [ANNA, BERT, CARL, ZOE] = [collega('k1', 'Anna Baert'), collega('k2', 'Bert Claeys'), collega('k3', 'Carl Dhondt'), collega('k4', 'Zoë Verhaeghe')];
  const DAG = '2026-11-20';
  /** Anna (BV) en Zoë (vrij) kunnen de dienst overnemen, Bert rijdt zelf en Carl heeft verlof. */
  const DIE_DAG = {
    date: DAG, working: [BERT.id], leave: [CARL.id], free: [ANNA.id, ZOE.id],
    lines: { [BERT.id]: '2303' }, takeover: { [ANNA.id]: 'bv', [ZOE.id]: 'vrij' }, reden: { [CARL.id]: 'Verlof' },
  };
  /** Daarna heeft iedereen dezelfde tien vrije dagen: een dag die van een vorige collega gekozen bleef, zou meteen opvallen. */
  const LATER = Array.from({ length: 10 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
  const ROLLEN: Array<[string, User]> = [['chauffeur', CHAUFFEUR], ['planner', PLANNER]];

  const klik = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
  const wizard = () => within(screen.getByRole('dialog'));
  const knop = (naam: string | RegExp) => wizard().getByRole<HTMLButtonElement>('button', { name: naam });
  const kaarten = () => wizard().getAllByRole<HTMLButtonElement>('button', { name: /Baert|Claeys|Dhondt|Evens|Verhaeghe/ });
  /** De naam en de korte regel op elke kaart; zonder regel alleen de naam. */
  const opschrift = (kaart: HTMLElement) => [...kaart.firstElementChild!.children].map((regel) => regel.textContent);
  /** Wat er op de keuzekaarten staat die als gekozen getoond worden, in elke stap. jsdom tekent niets: hoe dat eruitziet, meet e2e/deeplinks-ruil.spec.ts. */
  const gekozen = () => wizard().getAllByRole('button').filter((kaart) => kaart.classList.contains('bg-surface-muted')).map((kaart) => kaart.textContent);
  const terug = () => klik(knop('Vorige stap'));
  const kiesKaart = async (kaart: HTMLElement) => {
    await klik(kaart);
    expect(wizard().getByText('Stap 3 van 3')).toBeTruthy();
    // Wachten op de tegenprestaties: bij een andere collega komen die van de server.
    await waitFor(() => expect(wizard().queryByText('Diensten laden…')).toBeNull());
  };
  const kies = (u: User) => kiesKaart(knop(new RegExp(u.name)));
  const vrijeDagen = () => wizard().queryAllByRole('button', { name: /Vrije dag van de collega/ });
  const uitleg = () => wizard().getByRole<HTMLTextAreaElement>('textbox', { name: /Info voor je collega/ });
  /** De knop onderaan stap 3: haar tekst zegt welke vorm de aanvraag heeft. */
  const versturen = () => {
    const { textContent, disabled } = knop(/^(Ruilverzoek versturen|Vraag om over te nemen)$/);
    return [textContent, disabled ? 'uit' : 'aan'];
  };
  /** Stap 2 voor dienst 2101 op die dag. Een dag later rijdt de kijker dienst 2202: daarvoor laadt de beschikbaarheid nooit. */
  const openStap2 = async (kijker: User, dag = DIE_DAG, erbij: User[] = []) => {
    const collegas = [ZOE, CARL, BERT, ANNA, ...erbij];
    apiJsonMock.mockImplementation(async (url: string) => {
      if (url.includes('takeover=1')) {
        if (!url.includes(DAG)) throw new Error('geen bereik');
        return { days: [dag] };
      }
      if (url.startsWith('/api/availability')) return { days: LATER.map((date) => ({ date, working: [], leave: [], free: collegas.map((u) => u.id), lines: {} })) };
      return { ruilen: [], totaal: 0 };
    });
    const onSave = vi.fn().mockResolvedValue(true);
    const dienst = (id: string, date: string, line: string) => ({ id, date, startTime: '08:00', endTime: '16:00', line, busNumber: '', loopnr: '', driverId: kijker.id });
    render(<SwapRequestsView user={kijker} swaps={[]} shifts={[dienst('s1', DAG, '2101'), dienst('s2', '2026-11-21', '2202')]} users={[...collegas, CHAUFFEUR, PLANNER]} onSave={onSave} />);
    await klik(screen.getByRole('button', { name: 'Dienstruil aanvragen' }));
    await klik(knop(/Dienst 2101/));
    return onSave;
  };

  it.each(ROLLEN)('%s: terug uit stap 3 staat de gekozen collega nog als gekozen, en niemand anders', async (_rol, kijker) => {
    await openStap2(kijker);
    const IEDEREEN = [['Anna Baert', 'BV'], ['Bert Claeys', 'Dienst 2303'], ['Zoë Verhaeghe', 'Vrij'], ['Carl Dhondt', 'Verlof']];
    expect([kaarten().map(opschrift), gekozen()]).toEqual([IEDEREEN, []]);
    // Ook wie apart onder de lijst staat, en ook als het zoekveld de anderen verbergt.
    for (const [u, kaart] of [[CARL, 'Carl DhondtVerlof'], [ANNA, 'Anna BaertBV'], [BERT, 'Bert ClaeysDienst 2303']] as const) {
      await kies(u);
      await terug();
      expect([kaarten().map(opschrift), gekozen()]).toEqual([IEDEREEN, [kaart]]);
    }
    const zoek = () => wizard().getByRole<HTMLInputElement>('searchbox', { name: 'Zoek een collega' });
    expect([...kaarten(), zoek()], 'niets in stap 2 trekt de focus naar zich toe').not.toContain(document.activeElement);
    expect(kaarten().map((kaart) => kaart.tabIndex), 'ook een gekozen kaart is met Tab te bereiken').toEqual([0, 0, 0, 0]);
    fireEvent.change(zoek(), { target: { value: 'anna' } });
    expect([kaarten().length, gekozen()]).toEqual([1, []]);
    await kies(ANNA);
    await terug();
    expect([zoek().value, kaarten().length, gekozen()]).toEqual(['anna', 1, ['Anna BaertBV']]);
    fireEvent.change(zoek(), { target: { value: '' } });
    expect([kaarten().length, gekozen()]).toEqual([4, ['Anna BaertBV']]);
    // Een dienst kiezen in stap 1, ook dezelfde, laat de collega weer los.
    await terug();
    expect(gekozen()).toEqual([expect.stringContaining('Dienst 2101')]);
    await klik(knop(/Dienst 2101/));
    expect(gekozen()).toEqual([]);
  });

  it.each(ROLLEN)('%s: een andere collega na een overname is weer een gewone ruil, behalve als ook die mag overnemen', async (_rol, kijker) => {
    // Dora is vrij zonder code in de planning, Bert rijdt zelf: geen van beiden mag overnemen.
    const DORA = collega('k5', 'Dora Evens');
    const onSave = await openStap2(kijker, { ...DIE_DAG, free: [...DIE_DAG.free, DORA.id] }, [DORA]);
    for (const volgende of [DORA, BERT]) {
      await kies(ANNA);
      await klik(knop(/^Zonder tegenprestatie/));
      expect([versturen(), gekozen()]).toEqual([['Vraag om over te nemen', 'aan'], [expect.stringMatching(/^Zonder tegenprestatie/)]]);
      await terug();
      await kies(ZOE);
      expect(versturen()).toEqual(['Vraag om over te nemen', 'aan']);
      await terug();
      await kies(volgende);
      expect(knop(/^Zonder tegenprestatie/).disabled).toBe(true);
      expect([versturen(), gekozen()]).toEqual([['Ruilverzoek versturen', 'uit'], [expect.stringMatching(/^Ruilen/)]]);
      if (volgende !== BERT) await terug();
    }
    expect(onSave).not.toHaveBeenCalled();

    await klik(vrijeDagen()[2]);
    await klik(knop('Ruilverzoek versturen'));
    expect(onSave.mock.calls.map(([lijst]) => lijst)).toEqual([[expect.objectContaining({
      shiftId: 's1', requesterId: kijker.id, targetDriverId: BERT.id, status: 'pending', swapType: 'ruil', returnDate: LATER[2], returnCode: 'vrij',
    })]]);
  });

  it('opnieuw een collega kiezen, ook dezelfde: de tegenprestatie en de fout zijn weg, de lange lijst is weer ingeklapt en je uitleg blijft staan', async () => {
    const onSave = await openStap2(CHAUFFEUR);
    await kies(ANNA);
    fireEvent.change(uitleg(), { target: { value: 'Een verzonnen uitleg' } });
    for (const volgende of [BERT, BERT, CARL]) {
      expect(vrijeDagen()).toHaveLength(8);
      await klik(knop('Meer tonen (2 extra)'));
      expect(vrijeDagen()).toHaveLength(10);
      await klik(vrijeDagen()[1]);
      expect([versturen(), gekozen()]).toEqual([['Ruilverzoek versturen', 'aan'], [expect.stringMatching(/^Ruilen/), vrijeDagen()[1].textContent]]);
      await terug();
      await kies(volgende);
      expect([versturen(), gekozen(), uitleg().value]).toEqual([['Ruilverzoek versturen', 'uit'], [expect.stringMatching(/^Ruilen/)], 'Een verzonnen uitleg']);
    }
    expect(vrijeDagen()).toHaveLength(8);

    for (const volgende of [CARL, ANNA]) {
      await act(async () => { fireEvent.submit(screen.getByRole('dialog').querySelector('form')!); });
      expect(wizard().getByRole('alert').textContent).toBe('Kies eerst wat je van je collega overneemt.');
      await terug();
      await kies(volgende);
      expect([wizard().queryByRole('alert'), uitleg().value]).toEqual([null, 'Een verzonnen uitleg']);
    }
    expect(onSave).not.toHaveBeenCalled();
  });

  it('onder de naam staat één korte regel: de code, vrij, het dienstnummer of waarom niet', async () => {
    const [DORA, FEMKE] = [collega('k5', 'Dora Evens'), collega('k7', 'Femke Evens')];
    // Zoals de server het stuurt zonder verlof in het portaal: wie op een code of op 'vrij' staat, zit ook bij wie vrij is.
    // Bert rijdt twee diensten, en van Femke komt er geen reden mee.
    await openStap2(CHAUFFEUR, { ...DIE_DAG, lines: { [BERT.id]: '2303/2404' }, free: [ANNA.id, DORA.id, ZOE.id], takeover: { [ANNA.id]: 'tk', [DORA.id]: 'ta', [ZOE.id]: 'vrij' } }, [DORA, FEMKE]);
    expect(kaarten().map(opschrift)).toEqual([
      ['Anna Baert', 'TK'], ['Bert Claeys', 'Dienst 2303/2404'], ['Dora Evens', 'TA'], ['Zoë Verhaeghe', 'Vrij'],
      ['Carl Dhondt', 'Verlof'], ['Femke Evens', 'Niet beschikbaar'],
    ]);
    // Elke kaart is met Tab te bereiken, en ze kiest alleen: ze dient het formulier waarin ze staat nooit in.
    expect(kaarten().map((kaart) => [kaart.type, kaart.tabIndex])).toEqual(kaarten().map(() => ['button', 0]));
    // Ook wie die dag niet beschikbaar is, blijft te kiezen.
    await kies(FEMKE);
  });

  it('een lange lijst staat er helemaal: stap 2 toont elke collega, anders dan stap 1 en 3 die na acht inklappen', async () => {
    const VEEL = Array.from({ length: 60 }, (_, i) => collega(`v${i}`, `Collega ${String(i + 1).padStart(2, '0')} Evens`));
    const [vrij, rest] = [VEEL.slice(0, 30), VEEL.slice(30)];
    await openStap2(CHAUFFEUR, { ...DIE_DAG, free: [...DIE_DAG.free, ...vrij.map((u) => u.id)] }, VEEL);
    expect(kaarten().map((kaart) => opschrift(kaart)[0])).toEqual([ANNA, BERT, ...vrij, ZOE, CARL, ...rest].map((u) => u.name));
    await kies(rest[29]);
    await terug();
    expect(gekozen()).toEqual(['Collega 60 EvensNiet beschikbaar']);
  });

  it('twee collega’s met dezelfde naam zijn twee kaarten: alleen wie je koos, staat als gekozen en krijgt de aanvraag', async () => {
    const NAAMGENOOT = collega('k6', BERT.name);
    const fouten = vi.spyOn(console, 'error');
    const onSave = await openStap2(CHAUFFEUR, { ...DIE_DAG, free: [...DIE_DAG.free, NAAMGENOOT.id] }, [NAAMGENOOT]);
    const vanDieNaam = () => kaarten().filter((kaart) => opschrift(kaart)[0] === BERT.name);
    for (const kaart of ['Bert ClaeysDienst 2303', 'Bert ClaeysVrij']) {
      expect(vanDieNaam()).toHaveLength(2);
      await kiesKaart(vanDieNaam().find((k) => k.textContent === kaart)!);
      await terug();
      expect(gekozen()).toEqual([kaart]);
    }
    await kiesKaart(vanDieNaam().find((k) => k.textContent === 'Bert ClaeysVrij')!);
    await klik(vrijeDagen()[0]);
    await klik(knop('Ruilverzoek versturen'));
    expect(onSave.mock.calls.map(([[aanvraag]]) => aanvraag.targetDriverId)).toEqual([NAAMGENOOT.id]);
    // Droegen ze dezelfde sleutel, dan waarschuwt React dat het ze door elkaar kan halen.
    expect(fouten.mock.calls.map(String).filter((regel) => regel.includes('same key'))).toEqual([]);
    fouten.mockRestore();
  });

  it('tijdens het laden staat er niets van de vorige collega of de vorige dienst', async () => {
    await openStap2(CHAUFFEUR);
    await kies(ANNA);
    // Een traag net: vanaf hier komt elk antwoord pas met laatLos().
    const antwoord = apiJsonMock.getMockImplementation()!;
    let laatLos = () => {};
    apiJsonMock.mockImplementation((url: string) => new Promise((klaar, mis) => { laatLos = () => antwoord(url).then(klaar, mis); }));
    await terug();
    await klik(knop(/Bert Claeys/));
    expect(wizard().getByText('Diensten laden…')).toBeTruthy();
    expect(vrijeDagen()).toEqual([]);
    await act(async () => laatLos());
    expect(vrijeDagen()).toHaveLength(8);
    await terug();
    await terug();
    await klik(knop(/Dienst 2202/));
    expect(wizard().getByText('Beschikbaarheid laden…')).toBeTruthy();
    expect(wizard().queryByRole('button', { name: /Baert/ })).toBeNull();
    await act(async () => laatLos());
    expect(kaarten()).toHaveLength(4);
  });

  it('kon de beschikbaarheid niet laden: één lijst met alleen de namen, kiezen kan nog altijd, en een eerdere overname vervalt', async () => {
    await openStap2(CHAUFFEUR);
    await kies(ANNA);
    await klik(knop(/^Zonder tegenprestatie/));
    await terug();
    await terug();
    await klik(knop(/Dienst 2202/));
    expect([kaarten().map(opschrift), gekozen()]).toEqual([[['Anna Baert'], ['Bert Claeys'], ['Carl Dhondt'], ['Zoë Verhaeghe']], []]);
    await kies(ANNA);
    expect(versturen()).toEqual(['Ruilverzoek versturen', 'uit']);
    await terug();
    expect(gekozen()).toEqual([ANNA.name]);
  });
});
