import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { LeaveRequest, User } from '../types';

// Een eigen openstaande aanvraag intrekken (controle 04-11, punt 40): één
// record verwijderen gaat met een ongedaan-toast, niet met een
// bevestigvenster (huisregel, zoals een ziekmelding verwijderen). Dus: meteen
// bewaard zonder de aanvraag, en "Ongedaan maken" zet haar terug.

const { apiJsonMock } = vi.hoisted(() => ({ apiJsonMock: vi.fn() }));
vi.mock('../lib/api', () => ({
  apiJson: apiJsonMock,
  apiFetch: vi.fn(async () => new Response('{}', { status: 200 })),
}));

import { LeaveManagementView } from './LeaveManagementView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

const CHAUFFEUR = { id: 'c1', name: 'Chauffeur A', employeeId: 'C1', role: 'chauffeur', isActive: true, verlofbudget: 24 } as User;
const AANVRAAG = { id: 'l1', userId: 'c1', type: 'betaald_verlof', status: 'pending', startDate: '2026-12-07', endDate: '2026-12-08', createdAt: '2026-11-01T08:00:00.000Z' } as LeaveRequest;

type Toast = { message: string; tone: string; action?: { label: string; run: () => void } };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-11-05T10:00:00+01:00'), toFake: ['Date'] });
  apiJsonMock.mockReset();
  apiJsonMock.mockResolvedValue({});
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('Verlof: eigen aanvraag intrekken', () => {
  const andere = { ...AANVRAAG, id: 'l2', startDate: '2026-12-10', endDate: '2026-12-10' };
  it.each([
    { geval: 'de enige aanvraag', over: [] },
    { geval: 'één van twee aanvragen', over: [andere] },
  ])('trekt $geval in zonder bevestigvenster en herstelt alleen die aanvraag', async ({ over }) => {
    const toasts: Toast[] = [];
    const opToast = (e: Event) => { toasts.push((e as CustomEvent<Toast>).detail); };
    window.addEventListener('vhb-toast', opToast);
    onTestFinished(() => window.removeEventListener('vhb-toast', opToast));
    const onSave = vi.fn().mockResolvedValue(true);
    const scherm = (lijst: LeaveRequest[]) => <LeaveManagementView user={CHAUFFEUR} leaveRequests={lijst} users={[CHAUFFEUR]} onSave={onSave} />;
    const { rerender } = render(scherm([...over, AANVRAAG]));

    // De rij openklappen (de periode is de titel), dan intrekken.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /07\/12 – 08\/12\/2026/ })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Aanvraag intrekken' })); });

    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toEqual(over);
    const toast = await waitFor(() => {
      const t = toasts.find((x) => x.message === 'Aanvraag ingetrokken.');
      expect(t).toBeTruthy();
      return t!;
    });
    expect(toast.action?.label).toBe('Ongedaan maken');

    // Ongedaan maken moet de laatste lijst gebruiken, ook na een tussentijdse wijziging.
    const bijgewerkt = over.map((r) => ({ ...r, comment: 'Intussen aangepast' }));
    rerender(scherm(bijgewerkt));
    await act(async () => { toast.action!.run(); });
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave.mock.calls[1][0]).toEqual([...bijgewerkt, AANVRAAG]);
  });
});

describe('Verlof: eigen verlofrij', () => {
  const klik = async (knop: HTMLElement) => { await act(async () => { fireEvent.click(knop); }); };

  // Alleen de eigen rij. Bij de staf kan dezelfde aanvraag ook in de teamlijst staan.
  const openRij = async (id: string) => {
    const element = document.querySelector(`[data-record="${id}"]`)?.closest('li');
    if (!element) throw new Error(`Eigen verlofrij ${id} ontbreekt`);
    const rij = within(element);
    const knop = rij.getByRole('button', { expanded: false });
    await klik(knop);
    expect(knop.getAttribute('aria-expanded')).toBe('true');
    return rij;
  };

  it.each(['chauffeur', 'technieker', 'planner', 'admin'] as const)(
    '%s ziet de juiste acties op openstaand en op goedgekeurd verlof tot vandaag',
    async (role) => {
      const user = { ...CHAUFFEUR, role };
      const vandaag: LeaveRequest = { ...AANVRAAG, id: 'nu', status: 'approved', startDate: '2026-11-05', endDate: '2026-11-05' };
      const onSave = vi.fn();
      const onDecide = vi.fn().mockResolvedValue(true);
      render(<LeaveManagementView user={user} users={[user]} leaveRequests={[AANVRAAG, vandaag]} onSave={onSave} onDecide={onDecide} />);

      const openstaand = await openRij(AANVRAAG.id);
      expect(openstaand.getByText('Betaald verlof · 2 dagen')).toBeTruthy();
      expect(openstaand.queryByText('In behandeling')).toBeNull();
      expect(openstaand.getByRole('button', { name: 'Aanvraag intrekken' })).toBeTruthy();
      expect(openstaand.queryByRole('button', { name: 'Verlof annuleren' })).toBeNull();

      const gepland = await openRij(vandaag.id);
      expect(gepland.getByText('05/11/2026')).toBeTruthy();
      expect(gepland.getByText('Betaald verlof · 1 dag')).toBeTruthy();
      expect(gepland.queryByText('Goedgekeurd')).toBeNull();
      expect(gepland.queryByRole('button', { name: 'Aanvraag intrekken' })).toBeNull();
      expect(onSave).not.toHaveBeenCalled();
      expect(onDecide).not.toHaveBeenCalled();
      if (role === 'chauffeur' || role === 'technieker') {
        expect(gepland.queryByRole('button', { name: 'Verlof annuleren' })).toBeNull();
        return;
      }

      const annuleer = gepland.getByRole('button', { name: 'Verlof annuleren' });
      const dialoog = () => screen.getByRole('dialog', { name: 'Verlof annuleren' });
      // Beide knoppen heten nu ‘Annuleren’. De eerste sluit, de tweede bevestigt.
      const knoppen = () => within(dialoog()).getAllByRole('button', { name: 'Annuleren' });
      await klik(annuleer);
      expect(within(dialoog()).getByText('Eigen verlofaanvraag annuleren?')).toBeTruthy();
      expect(knoppen()).toHaveLength(2);
      await klik(knoppen()[0]);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(onDecide).not.toHaveBeenCalled();
      await klik(annuleer);
      expect(onDecide).not.toHaveBeenCalled();
      await klik(knoppen()[1]);
      expect(onDecide.mock.calls).toEqual([['nu', 'cancelled', 'approved', undefined]]);
      expect(onSave).not.toHaveBeenCalled();
    },
  );

  it('toont de status en alleen bij een afwijzing met reden de uitleg, zonder acties', async () => {
    const gisteren = { ...AANVRAAG, startDate: '2026-11-04', endDate: '2026-11-04' };
    const aanvragen: LeaveRequest[] = [
      { ...gisteren, id: 'voorbij', status: 'approved' },
      { ...gisteren, id: 'geannuleerd', status: 'cancelled', beslisReden: 'Oude tekst' },
      { ...gisteren, id: 'zonder', status: 'rejected' },
      { ...gisteren, id: 'met', status: 'rejected', comment: 'Familiefeest', beslisReden: 'Te weinig bezetting' },
    ];
    const onSave = vi.fn();
    const onDecide = vi.fn();
    render(<LeaveManagementView user={CHAUFFEUR} users={[CHAUFFEUR]} leaveRequests={aanvragen} onSave={onSave} onDecide={onDecide} />);

    for (const [id, status] of [['voorbij', 'Goedgekeurd'], ['geannuleerd', 'Geannuleerd'], ['zonder', 'Afgewezen'], ['met', 'Afgewezen']]) {
      const rij = await openRij(id);
      expect(rij.getByText(status)).toBeTruthy();
      expect(rij.queryByRole('button', { name: /intrekken|annuleren/i })).toBeNull();
      expect(rij.getByText(/^Aangevraagd op .*1 november/)).toBeTruthy();
      if (id === 'met') {
        expect(rij.getByText('“Familiefeest”')).toBeTruthy();
        expect(rij.getByText('Reden van afwijzing:')).toBeTruthy();
        expect(rij.getByText('Te weinig bezetting')).toBeTruthy();
      } else {
        expect(rij.queryByText(/Reden van afwijzing|Oude tekst/)).toBeNull();
      }
    }
    expect(onDecide).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('telt een feestdag en een zondag niet mee in de rij', async () => {
    // 10 t/m 12 november omvat de feestdag van de 11e. De 8e is zondag.
    const aanvragen: LeaveRequest[] = [
      { ...AANVRAAG, id: 'feestdag', type: 'klein_verlet', status: 'approved', startDate: '2026-11-10', endDate: '2026-11-12' },
      { ...AANVRAAG, id: 'zondag', status: 'approved', startDate: '2026-11-07', endDate: '2026-11-08' },
    ];
    render(<LeaveManagementView user={CHAUFFEUR} users={[CHAUFFEUR]} leaveRequests={aanvragen} onSave={vi.fn()} />);
    const rij = await openRij('feestdag');
    expect(rij.getByText('10/11 – 12/11/2026')).toBeTruthy();
    expect(rij.getByText('Klein verlet · 2 dagen')).toBeTruthy();
    const weekend = await openRij('zondag');
    expect(weekend.getByText('Betaald verlof · 1 dag')).toBeTruthy();
    expect(weekend.queryByText('Nieuw')).toBeNull();
  });

  it.each([
    ['09:59:59', false],
    ['10:00:00', false],
    ['10:00:01', true],
  ] as const)('beslissing om %s met laatst gezien om 10 uur krijgt Nieuw = %s', async (tijd, nieuw) => {
    const beslist: LeaveRequest = { ...AANVRAAG, status: 'approved', decidedAt: `2026-11-03T${tijd}Z` };
    const onSave = vi.fn();
    const gezien = vi.fn();
    render(<LeaveManagementView user={CHAUFFEUR} users={[CHAUFFEUR]} leaveRequests={[beslist]} onSave={onSave}
      lastSeenDecisionAt="2026-11-03T10:00:00Z" onMarkDecisionsSeen={gezien} />);

    const rij = await openRij(beslist.id);
    expect(!!rij.queryByText('Nieuw')).toBe(nieuw);
    expect(gezien).toHaveBeenCalledTimes(nieuw ? 1 : 0);
    expect(onSave).not.toHaveBeenCalled();
  });
});

// Ronde 6, punt 13 (herstel na tegenlezing): de stand van een dag bestaat uit
// twee getallen, het aantal afwezigen en de limiet. Kwamen de limieten niet
// van de server (fout, of een antwoord dat het schema niet haalt), dan staat
// er geen stand en geen knop: de limiet wordt niet geraden uit de standaard.
describe('Verlof: de stand van een dag wacht op de echte limieten', () => {
  const DAG = '2026-11-18';
  const metLimieten = (limieten: () => unknown) => {
    apiJsonMock.mockImplementation(async (pad: string) => {
      if (pad.startsWith('/api/leave/bezetting')) return { dagen: [{ datum: DAG, aantal: 1 }] };
      if (pad === '/api/verlof/limieten') return limieten();
      return {};
    });
  };
  const openDag = async () => {
    render(<LeaveManagementView user={CHAUFFEUR} leaveRequests={[]} users={[CHAUFFEUR]} onSave={vi.fn()} />);
    const cel = await screen.findByRole('button', { name: /^18: .*1 van \d afwezig$/ });
    await act(async () => { fireEvent.click(cel); });
    return cel;
  };
  const vanafKnop = () => screen.queryByRole('button', { name: 'Verlof aanvragen vanaf deze dag' });

  it('geldige limieten: de stand rekent met de limiet van de server en de knop staat er', async () => {
    metLimieten(() => ({ standaard: 1, periodes: [] }));
    await openDag();
    expect(await screen.findByText('Volzet, 1 van 1 afwezig')).toBeTruthy();
    expect(document.querySelector('[data-dagstand]')?.getAttribute('data-dagstand')).toBe('volzet');
    expect(vanafKnop()).toBeTruthy();
  });

  it('limieten mislukt: geen stand en geen knop, de kalendercel kleurt zoals vroeger met de standaard', async () => {
    metLimieten(() => { throw new Error('kapot'); });
    const cel = await openDag();
    expect(cel.getAttribute('aria-label')).toBe('18: deels vrij, 1 van 2 afwezig');
    expect(await screen.findByText('De bezetting van deze dag is niet geladen.')).toBeTruthy();
    expect(document.querySelector('[data-dagstand]')).toBeNull();
    expect(vanafKnop()).toBeNull();
  });

  it('een antwoord met een ongeldige periode telt als niet geladen, ook al is het een 200', async () => {
    // parseVerlofLimieten valt dan terug op de standaard van 2 en verliest perDag.
    metLimieten(() => ({ standaard: 1, periodes: [{ id: 'p1', naam: '', van: '2026-11-01', tot: '2026-11-30', max: 0 }], perDag: { [DAG]: 0 } }));
    await openDag();
    expect(await screen.findByText('De bezetting van deze dag is niet geladen.')).toBeTruthy();
    expect(document.querySelector('[data-dagstand]')).toBeNull();
    expect(vanafKnop()).toBeNull();
  });
});

// Ronde 6, punt 4 (deel 2): de kalender bladert met richting. De nieuwe maand
// komt van rechts bij "volgende" en van links bij "vorige", ook bij een sprong
// (Vandaag): de kant volgt uit de vergelijking van de twee maanden. De
// vingerveeg zelf ligt vast in src/lib/useMaandVeeg.test.tsx en, met een echte
// vinger, in e2e/verlofmaand.spec.ts.
describe('Verlof: de kalender bladert met richting', () => {
  const bezettingVragen = () => apiJsonMock.mock.calls.map((c) => String(c[0])).filter((p) => p.startsWith('/api/leave/bezetting'));
  const maanden = () => [...document.querySelectorAll<HTMLElement>('[data-verlofmaand]')].map((el) => el.dataset.verlofmaand);
  /** De kant waar de maand vandaan komt: de beginstand die RichtingWissel op het nieuwe raster zet. */
  const kant = (maand: string) => {
    const doos = document.querySelector<HTMLElement>(`[data-verlofmaand="${maand}"]`)!.parentElement!;
    const x = /translateX\((-?\d+(?:\.\d+)?)px\)/.exec(doos.style.transform)?.[1];
    return x === undefined ? 0 : Math.sign(Number(x));
  };
  const klik = async (naam: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: naam })); }); };
  const toon = async () => {
    apiJsonMock.mockImplementation(async (pad: string) => {
      if (pad.startsWith('/api/leave/bezetting')) return { dagen: [] };
      if (pad === '/api/verlof/limieten') return { standaard: 2, periodes: [] };
      return {};
    });
    render(<LeaveManagementView user={CHAUFFEUR} leaveRequests={[]} users={[CHAUFFEUR]} onSave={vi.fn()} />);
    await waitFor(() => expect(bezettingVragen()).toHaveLength(1));
  };

  it('pijlen: volgende komt van rechts, vorige van links, en elke getoonde maand vraagt haar bezetting één keer', async () => {
    await toon();
    expect(maanden()).toEqual(['2026-11']);
    expect(bezettingVragen()).toEqual(['/api/leave/bezetting?van=2026-11-01&tot=2026-11-30']);

    await klik('Volgende maand');
    expect(maanden()).toContain('2026-12');
    expect(kant('2026-12')).toBe(1);
    await waitFor(() => expect(maanden()).toEqual(['2026-12']));

    await klik('Vorige maand');
    expect(kant('2026-11')).toBe(-1);
    await waitFor(() => expect(maanden()).toEqual(['2026-11']));
    expect(bezettingVragen()).toEqual([
      '/api/leave/bezetting?van=2026-11-01&tot=2026-11-30',
      '/api/leave/bezetting?van=2026-12-01&tot=2026-12-31',
      '/api/leave/bezetting?van=2026-11-01&tot=2026-11-30',
    ]);
  });

  it('Vandaag: vanuit een latere maand komt de huidige van links, vanuit een vroegere van rechts', async () => {
    await toon();
    expect(screen.queryByRole('button', { name: 'Vandaag' })).toBeNull();

    // Twee maanden verder (de laatste stap was "volgende", kant rechts): Vandaag gaat terug in de tijd.
    await klik('Volgende maand');
    await klik('Volgende maand');
    await waitFor(() => expect(maanden()).toEqual(['2027-01']));
    await klik('Vandaag');
    expect(kant('2026-11')).toBe(-1);
    await waitFor(() => expect(maanden()).toEqual(['2026-11']));
    expect(screen.queryByRole('button', { name: 'Vandaag' })).toBeNull();

    // Twee maanden terug (de laatste stap was "vorige", kant links): Vandaag gaat vooruit.
    await klik('Vorige maand');
    await klik('Vorige maand');
    await waitFor(() => expect(maanden()).toEqual(['2026-09']));
    await klik('Vandaag');
    expect(kant('2026-11')).toBe(1);
    await waitFor(() => expect(maanden()).toEqual(['2026-11']));
  });

  it('de gekozen dag en het dagdetail blijven staan bij een maandwissel', async () => {
    await toon();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^18: / })); });
    expect(screen.getByRole('heading', { name: /^Verlof op wo 18 november/ })).toBeTruthy();
    await klik('Volgende maand');
    await waitFor(() => expect(maanden()).toEqual(['2026-12']));
    expect(screen.getByRole('heading', { name: /^Verlof op wo 18 november/ })).toBeTruthy();
    await klik('Vorige maand');
    await waitFor(() => expect(maanden()).toEqual(['2026-11']));
    expect(screen.getByRole('heading', { name: /^Verlof op wo 18 november/ })).toBeTruthy();
  });
});
