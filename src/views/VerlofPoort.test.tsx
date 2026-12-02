import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { LeaveRequest, User } from '../types';
import { VERLOF_DICHT_TITEL, VERLOF_DICHT_UITLEG } from '../../shared/verlofToegang';

// De ingang van het scherm Verlof (02-12, vraag Jarno): dicht voor
// chauffeurs en techniekers = alleen de melding, het echte scherm wordt niet
// opgebouwd; staf houdt het scherm, met de stand erboven en voor de admin de
// knop. Het verlofscherm zelf is hier een stomp: deze proef gaat over de poort.

const { apiJsonMock, apiFetchMock } = vi.hoisted(() => ({ apiJsonMock: vi.fn(), apiFetchMock: vi.fn() }));
vi.mock('../lib/api', () => ({ apiJson: apiJsonMock, apiFetch: apiFetchMock }));
vi.mock('./LeaveManagementView', () => ({
  LeaveManagementView: ({ user }: { user: User }) => <div data-testid="verlofscherm">Verlofscherm van {user.name}</div>,
}));

import { VerlofPoort } from './VerlofPoort';
import { resetVerlofDichtVoorTest } from '../lib/verlofToegang';
import { WIS_PRIVE_GEBEURTENIS } from '../lib/afmelden';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mens = (id: string, role: User['role'], extra: Record<string, unknown> = {}) =>
  ({ id, name: `Persoon ${id}`, employeeId: id, role, isActive: true, ...extra }) as User;
const CHAUFFEUR = mens('c1', 'chauffeur');
const TECHNIEKER = mens('t1', 'technieker');
const PLANNER = mens('p1', 'planner');
const ADMIN = mens('a1', 'admin');
/** Het profiel zoals /api/me het geeft zolang het dicht staat. */
const dichtProfiel = (u: User) => ({ ...u, verlofDicht: true }) as User;

const BESLIST = { id: 'l1', userId: 'c1', type: 'betaald_verlof', status: 'approved', startDate: '2026-12-07', endDate: '2026-12-08', createdAt: '2026-11-01T08:00:00.000Z', decidedAt: '2026-11-20T08:00:00.000Z' } as LeaveRequest;

type Toast = { message: string; tone: string; action?: { label: string; run: () => void } };
let toasts: Toast[] = [];
const opToast = (e: Event) => { toasts.push((e as CustomEvent<Toast>).detail); };

/** De stille lezing van de stand: wat de server nu zegt. */
const serverZegt = (dicht: boolean | 'fout' | 'hangt') => {
  apiFetchMock.mockImplementation(async () => {
    if (dicht === 'hangt') return new Promise<Response>(() => undefined);
    if (dicht === 'fout') return new Response('{"error":"stuk"}', { status: 500 });
    return new Response(JSON.stringify({ dicht }), { status: 200 });
  });
};

const toon = (user: User, extra: Partial<Parameters<typeof VerlofPoort>[0]> = {}) =>
  render(<VerlofPoort user={user} leaveRequests={[]} users={[user]} onSave={vi.fn()} {...extra} />);

beforeEach(() => {
  resetVerlofDichtVoorTest();
  apiJsonMock.mockReset();
  apiFetchMock.mockReset();
  serverZegt('hangt');
  toasts = [];
  window.addEventListener('vhb-toast', opToast);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
  }));
});
afterEach(() => { cleanup(); window.removeEventListener('vhb-toast', opToast); vi.unstubAllGlobals(); });

describe('Verlof dicht: chauffeur en technieker', () => {
  it('toont alleen de melding met de tekst van Jarno, niet het verlofscherm', () => {
    for (const user of [CHAUFFEUR, TECHNIEKER]) {
      const { unmount } = toon(dichtProfiel(user));
      expect(screen.getByRole('heading', { level: 1, name: 'Verlof' })).toBeTruthy();
      expect(screen.getByText(VERLOF_DICHT_TITEL)).toBeTruthy();
      expect(screen.getByText(VERLOF_DICHT_UITLEG)).toBeTruthy();
      expect(VERLOF_DICHT_UITLEG).toBe('Vraag je verlof voorlopig aan op papier.');
      expect(screen.queryByTestId('verlofscherm')).toBeNull();
      expect(screen.queryByRole('button', { name: /aanvragen|zetten/i })).toBeNull();
      unmount();
    }
  });

  it('open (geen veld in het profiel) = het gewone verlofscherm, zonder strook', () => {
    toon(CHAUFFEUR);
    expect(screen.getByTestId('verlofscherm')).toBeTruthy();
    expect(screen.queryByText(VERLOF_DICHT_TITEL)).toBeNull();
    expect(document.querySelector('[data-verlof-toegang]')).toBeNull();
  });

  it('vraagt bij het openen één keer stil na of de stand veranderd is, en volgt het antwoord in beide richtingen', async () => {
    serverZegt(true);
    const eerste = toon(CHAUFFEUR);
    expect(screen.getByTestId('verlofscherm')).toBeTruthy(); // eerste beeld: het profiel
    await waitFor(() => expect(screen.getByText(VERLOF_DICHT_TITEL)).toBeTruthy());
    expect(screen.queryByTestId('verlofscherm')).toBeNull();
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    expect(apiFetchMock.mock.calls[0][0]).toBe('/api/verlof/toegang');
    eerste.unmount();

    // Een volgend bezoek begint bij wat de sessie al weet, ook met een oud profiel.
    serverZegt(false);
    toon(CHAUFFEUR);
    expect(screen.getByText(VERLOF_DICHT_TITEL)).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('verlofscherm')).toBeTruthy());
    expect(screen.queryByText(VERLOF_DICHT_TITEL)).toBeNull();
  });

  it('zonder antwoord of bij een serverfout blijft de stand van het profiel staan', async () => {
    serverZegt('fout');
    toon(dichtProfiel(CHAUFFEUR));
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText(VERLOF_DICHT_TITEL)).toBeTruthy();
    expect(screen.queryByTestId('verlofscherm')).toBeNull();
  });

  it('een antwoord in een onverwachte vorm telt als open, zoals op de server', async () => {
    apiFetchMock.mockImplementation(async () => new Response('[]', { status: 200 }));
    toon(CHAUFFEUR);
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByTestId('verlofscherm')).toBeTruthy();
  });

  it('het dichte scherm wist de badge: een beslissing die nog niet gezien was, geldt als gezien', () => {
    const gezien = vi.fn();
    toon(dichtProfiel(CHAUFFEUR), { leaveRequests: [BESLIST], lastSeenDecisionAt: '2026-11-10T00:00:00.000Z', onMarkDecisionsSeen: gezien });
    expect(gezien).toHaveBeenCalledTimes(1);
  });

  it('zonder nieuwe beslissing, voor een wachtende aanvraag, ziekte of het verlof van een ander meldt het niets', () => {
    const gezien = vi.fn();
    const lijst = [
      BESLIST, // al gezien
      { ...BESLIST, id: 'l2', status: 'pending', decidedAt: undefined },
      { ...BESLIST, id: 'l3', type: 'ziekte', decidedAt: '2026-11-25T08:00:00.000Z' },
      { ...BESLIST, id: 'l4', userId: 'iemand-anders', decidedAt: '2026-11-25T08:00:00.000Z' },
    ] as LeaveRequest[];
    toon(dichtProfiel(CHAUFFEUR), { leaveRequests: lijst, lastSeenDecisionAt: '2026-11-21T00:00:00.000Z', onMarkDecisionsSeen: gezien });
    expect(gezien).not.toHaveBeenCalled();
  });

  it('komt de app weer in beeld, dan vraagt het scherm opnieuw na en sluit het als er intussen dichtgezet is', async () => {
    // Een verlofscherm dat openstond toen de beheerder dichtzette (een PWA
    // die op Verlof hervat wordt): geen nieuwe mount, wel terug zichtbaar.
    serverZegt(false);
    toon(CHAUFFEUR);
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(screen.getByTestId('verlofscherm')).toBeTruthy();

    serverZegt(true);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screen.getByText(VERLOF_DICHT_TITEL)).toBeTruthy());
    expect(apiFetchMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('verlofscherm')).toBeNull();
  });

  it('na afmelden begint de volgende sessie weer bij haar eigen profiel', async () => {
    serverZegt(true);
    const eerste = toon(CHAUFFEUR);
    await waitFor(() => expect(screen.getByText(VERLOF_DICHT_TITEL)).toBeTruthy());
    eerste.unmount();
    window.dispatchEvent(new Event(WIS_PRIVE_GEBEURTENIS));
    serverZegt('hangt');
    toon(TECHNIEKER);
    expect(screen.getByTestId('verlofscherm')).toBeTruthy();
  });
});

describe('Verlof dicht: planner en admin', () => {
  it('houden altijd het verlofscherm, ook als het dicht staat', () => {
    for (const user of [PLANNER, ADMIN]) {
      const { unmount } = toon(dichtProfiel(user));
      expect(screen.getByTestId('verlofscherm')).toBeTruthy();
      expect(screen.queryByText(VERLOF_DICHT_TITEL)).toBeNull();
      unmount();
    }
  });

  it('staf vraagt alleen bij het openen na, niet bij terugkeer: de strook schuift niet in onder een klik', async () => {
    serverZegt(false);
    toon(PLANNER);
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    serverZegt(true);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await Promise.resolve(); });
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-verlof-toegang]')).toBeNull();
  });

  it('dicht: beiden lezen dat het dicht staat, alleen de admin krijgt Openzetten', () => {
    const planner = toon(dichtProfiel(PLANNER));
    expect(screen.getByText('Verlof staat dicht voor chauffeurs en techniekers')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Openzetten' })).toBeNull();
    planner.unmount();
    toon(dichtProfiel(ADMIN));
    expect(screen.getByText('Verlof staat dicht voor chauffeurs en techniekers')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Openzetten' })).toBeTruthy();
  });

  it('open: de planner ziet geen strook, de admin één regel met Dichtzetten', () => {
    const planner = toon(PLANNER);
    expect(document.querySelector('[data-verlof-toegang]')).toBeNull();
    planner.unmount();
    toon(ADMIN);
    expect(document.querySelector('[data-verlof-toegang="open"]')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Dichtzetten' })).toBeTruthy();
  });

  it('dichtzetten vraagt eerst een bevestiging; Annuleren verandert niets', async () => {
    toon(ADMIN);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Dichtzetten' })); });
    const venster = await screen.findByRole('dialog');
    expect(venster.textContent).toContain('Verlof dichtzetten voor chauffeurs en techniekers?');
    expect(apiJsonMock).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Annuleren' })); });
    expect(apiJsonMock).not.toHaveBeenCalled();
    expect(document.querySelector('[data-verlof-toegang="open"]')).toBeTruthy();
  });

  it('na de bevestiging bewaart de server, wisselt de strook en zegt een melding wat er nu geldt', async () => {
    apiJsonMock.mockResolvedValue({ dicht: true });
    toon(ADMIN);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Dichtzetten' })); });
    const venster = await screen.findByRole('dialog');
    const bevestig = Array.from(venster.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Dichtzetten')!;
    await act(async () => { fireEvent.click(bevestig); });

    expect(apiJsonMock).toHaveBeenCalledTimes(1);
    expect(apiJsonMock.mock.calls[0][0]).toBe('/api/verlof/toegang');
    expect(apiJsonMock.mock.calls[0][1]).toEqual({ method: 'PUT', body: JSON.stringify({ dicht: true }) });
    await waitFor(() => expect(document.querySelector('[data-verlof-toegang="dicht"]')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Openzetten' })).toBeTruthy();
    expect(toasts.some((t) => t.tone === 'success' && t.message === 'Verlof staat dicht voor chauffeurs en techniekers.')).toBe(true);
  });

  it('openzetten gaat langs dezelfde bevestiging en stuurt dicht: false', async () => {
    apiJsonMock.mockResolvedValue({ dicht: false });
    toon(dichtProfiel(ADMIN));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Openzetten' })); });
    const venster = await screen.findByRole('dialog');
    expect(venster.textContent).toContain('Verlof openzetten voor chauffeurs en techniekers?');
    const bevestig = Array.from(venster.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Openzetten')!;
    await act(async () => { fireEvent.click(bevestig); });

    expect(apiJsonMock.mock.calls[0][1]).toEqual({ method: 'PUT', body: JSON.stringify({ dicht: false }) });
    await waitFor(() => expect(document.querySelector('[data-verlof-toegang="open"]')).toBeTruthy());
    expect(toasts.some((t) => t.message === 'Verlof staat weer open voor chauffeurs en techniekers.')).toBe(true);
  });

  it('mislukt het bewaren, dan blijft de stand en komt er een foutmelding met Opnieuw proberen', async () => {
    apiJsonMock.mockRejectedValue(Object.assign(new Error('Instelling opslaan is mislukt.'), { status: 500 }));
    toon(ADMIN);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Dichtzetten' })); });
    const venster = await screen.findByRole('dialog');
    const bevestig = Array.from(venster.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Dichtzetten')!;
    await act(async () => { fireEvent.click(bevestig); });

    await waitFor(() => expect(toasts.some((t) => t.tone === 'error')).toBe(true));
    const fout = toasts.find((t) => t.tone === 'error')!;
    expect(fout.message).toContain('Verlof dichtzetten');
    expect(fout.action?.label).toBe('Opnieuw proberen');
    expect(document.querySelector('[data-verlof-toegang="open"]')).toBeTruthy();
  });

  it('een stille lezing die vóór de eigen wijziging vertrok, zet de strook niet terug', async () => {
    // De lezing van het openen blijft hangen tot na het dichtzetten.
    let losLaten!: (r: Response) => void;
    apiFetchMock.mockImplementation(() => new Promise<Response>((res) => { losLaten = res; }));
    apiJsonMock.mockResolvedValue({ dicht: true });
    toon(ADMIN);
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Dichtzetten' })); });
    const venster = await screen.findByRole('dialog');
    const bevestig = Array.from(venster.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Dichtzetten')!;
    await act(async () => { fireEvent.click(bevestig); });
    await waitFor(() => expect(document.querySelector('[data-verlof-toegang="dicht"]')).toBeTruthy());

    await act(async () => { losLaten(new Response(JSON.stringify({ dicht: false }), { status: 200 })); await Promise.resolve(); await Promise.resolve(); });
    expect(document.querySelector('[data-verlof-toegang="dicht"]')).toBeTruthy();
  });
});
