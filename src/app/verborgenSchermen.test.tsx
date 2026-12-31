import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Role, User, View } from '../types';

/**
 * Een scherm dat niet in het menu staat (`verborgen` in routes.tsx), heeft een
 * knop op zijn ouderscherm (`ouder`). Valt die knop weg, dan is het scherm
 * alleen nog te openen voor wie het adres kent. Deze proef loopt elk verborgen
 * scherm af, voor elke rol die het mag zien: het ouderscherm staat in het menu,
 * de knop staat op het ouderscherm en gaat naar het juiste scherm.
 */
vi.mock('../lib/api', async (echt) => {
  const antwoord = (pad: string) => {
    if (pad === '/api/health/details') return { env: 'proef', time: '2026-12-21T10:00:00Z', supabase: 'configured', smtp: { status: 'configured', from: 'test@voorbeeld.invalid', host: 'post.voorbeeld.invalid' }, tables: {} };
    if (pad === '/api/health/schema') return { ok: true, probes: [], migraties: { ontbrekend: [], registerFout: null } };
    if (pad.startsWith('/api/client-errors')) return { groepen: [], statusBeschikbaar: true };
    if (pad.startsWith('/api/dienstregelingen')) return { vandaag: '2026-12-21', versies: [] };
    return { lastImport: null, approvedLeave: [], approvedSwaps: [] };
  };
  return {
    ...(await echt<typeof import('../lib/api')>()),
    apiFetch: async (pad: string) => Response.json(antwoord(pad)),
    apiJson: async (pad: string) => (pad === '/api/client-errors' ? [] : antwoord(pad)),
  };
});
vi.mock('../views/admin/OcpiCard', () => ({ OcpiCard: () => null }));

import { ServicesView } from '../views/ServicesView';
import { DebugView } from '../views/admin/DebugView';
import { ManageSchedulesView } from '../views/admin/ManageSchedulesView';
import { SidebarNav } from './SidebarNav';
import { ROUTES, magView, padVan, routeVan, sidebarRoutes } from './routes';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROLLEN: readonly Role[] = ['chauffeur', 'technieker', 'planner', 'admin'];
/** Instellingen heeft geen ouderscherm: het accountmenu in de bovenbalk opent het, op elk scherm. */
const ZONDER_OUDER: readonly View[] = ['instellingen'];

const wie = (role: Role): User => ({ id: 'test', name: 'Test Persoon', employeeId: 'test', role });
/** Elk ouderscherm, zoals SchermInhoud het toont. Een nieuw ouderscherm komt hier bij. */
const OUDERSCHERM: Partial<Record<View, (rol: Role, ga: (view: View) => void) => ReactElement>> = {
  'beheer-roosters': (rol, ga) => <ManageSchedulesView shifts={[]} onSave={vi.fn()} users={[]} history={[]} canAdminOverride={rol === 'admin'} onMatrixImported={async () => undefined} onNavigate={ga} />,
  dienstoverzicht: (rol, ga) => <ServicesView services={[]} onSave={vi.fn()} canAdminOverride={rol === 'admin'} onNavigate={ga} />,
  'beheer-debug': (rol, ga) => <DebugView currentUser={wie(rol)} shifts={[]} services={[]} onSaveShifts={vi.fn()} onNavigate={ga} />,
};

const verborgen = ROUTES.filter((r) => r.verborgen && !ZONDER_OUDER.includes(r.view));
const gevallen = verborgen.flatMap((r) => ROLLEN.filter((rol) => magView(rol, r.view)).map((rol) => ({ view: r.view, label: r.label, rol })));
const inMenu = (rol: Role) => (['algemeen', 'planning', 'afwezigheid', 'communicatie', 'techniek', 'systeem'] as const).flatMap((s) => sidebarRoutes(rol, s)).map((r) => r.view);

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Geen netwerk in deze proef'); })); });
afterEach(() => {
  cleanup();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

describe('een verborgen scherm blijft te openen', () => {
  it('de vier van Planning en het Designsysteem, elk met een ouderscherm; alleen Instellingen heeft er geen', () => {
    expect(Object.fromEntries(verborgen.map((r) => [r.view, r.ouder]))).toEqual({
      'planning-matrix': 'beheer-roosters',
      'planning-codes': 'beheer-roosters',
      dagtypekalender: 'beheer-roosters',
      dienstopbouw: 'dienstoverzicht',
      designsysteem: 'beheer-debug',
    });
    // Andersom: een scherm dat zelf in het menu staat, heeft geen ouder nodig.
    expect(ROUTES.filter((r) => r.ouder && !r.verborgen)).toEqual([]);
  });

  it.each(gevallen)('$label als $rol: het ouderscherm staat in het menu en heeft een knop erheen', async ({ view, label, rol }) => {
    const ouder = routeVan(view).ouder!;
    expect(inMenu(rol)).toContain(ouder);
    expect(inMenu(rol)).not.toContain(view);
    const scherm = OUDERSCHERM[ouder];
    expect(scherm, `zet het ouderscherm ${ouder} in OUDERSCHERM`).toBeDefined();
    window.history.replaceState(null, '', padVan(ouder));
    const ga = vi.fn();
    const { container } = render(scherm!(rol, ga));
    await act(async () => {});
    // De knop draagt de naam zelf, of staat in de rij met die naam.
    const naam = await within(container).findByText(label);
    const knop = naam.closest('button') ?? naam.parentElement!.parentElement!.querySelector('button')!;
    expect(knop.disabled).toBe(false);
    fireEvent.click(knop);
    expect(ga.mock.calls).toEqual([[view]]);
  });

  it('de drie knoppen in Beheer planning hebben elk hun eigen naam voor een schermlezer', async () => {
    render(OUDERSCHERM['beheer-roosters']!('planner', vi.fn()));
    await act(async () => {});
    expect(screen.getAllByRole('button', { name: /openen$/ }).map((k) => [k.getAttribute('aria-label'), k.textContent])).toEqual([
      ['Planningsoverzicht openen', 'Openen'], ['Planningscodes openen', 'Openen'], ['Dagtypekalender openen', 'Openen'],
    ]);
  });
});

describe('het menu bij een verborgen scherm', () => {
  const menu = (rol: Role, currentView: View) => render(<SidebarNav rol={rol} currentView={currentView} badges={{}} onNavigate={vi.fn()} />);
  const opgelicht = () => [...document.querySelectorAll('[aria-current]')].map((een) => [een.textContent, een.getAttribute('aria-current')]);

  it.each(gevallen)('$label als $rol: de regel van het ouderscherm licht op, niet als het open scherm zelf', ({ view, rol }) => {
    const ouder = routeVan(view).ouder!;
    menu(rol, view);
    expect(opgelicht()).toEqual([[routeVan(ouder).label, 'true']]);
    cleanup();
    menu(rol, ouder);
    expect(opgelicht()).toEqual([[routeVan(ouder).label, 'page']]);
  });

  it('Instellingen licht niets op', () => {
    menu('admin', 'instellingen');
    expect(opgelicht()).toEqual([]);
  });

  it('een dichtgeklapte groep gaat open voor een scherm eronder, en alleen dan', () => {
    localStorage.setItem('vhb-nav-Beheer', '0');
    localStorage.setItem('vhb-nav-Systeem', '0');
    const groep = (naam: string) => [...document.querySelectorAll('button[aria-expanded]')].find((een) => een.textContent!.startsWith(naam))!.getAttribute('aria-expanded');
    const standen = (view: View) => { menu('admin', view); const stand = [groep('Beheer'), groep('Systeem')]; cleanup(); return stand; };
    expect(standen('dashboard')).toEqual(['false', 'false']);
    for (const view of ['planning-matrix', 'planning-codes', 'dagtypekalender', 'dienstopbouw'] as const) expect(standen(view)).toEqual(['true', 'false']);
    expect(standen('designsysteem')).toEqual(['false', 'true']);
    // De eigen keuze blijft bewaard: terug op het dashboard is de groep weer dicht.
    expect(standen('dashboard')).toEqual(['false', 'false']);
  });
});
