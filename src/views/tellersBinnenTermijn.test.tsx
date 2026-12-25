import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AppDataProvider } from '../app/AppDataContext';
import type { AppData } from '../app/useAppData';
import type { User } from '../types';
import { VervaldataView } from './admin/VervaldataView';
import { GeleBoekView } from './techniek/GeleBoekView';
import { VoertuigenView } from './techniek/VoertuigenView';

/**
 * De tegels die tellen wat bijna vervalt of blijft liggen. De tegel, de knop eronder en de lijst
 * rekenen met dezelfde termijn: dertig dagen bij Vervaldata en bij Voertuigen, veertien in het
 * Gele boek. Telkens het echte scherm, met een vaste klok (maandag 21 december 2026) en met iets
 * net binnen en net buiten de termijn.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DERTIG_DAGEN = '2027-01-20';
const EENENDERTIG_DAGEN = '2027-01-21';
const BEHEER: User = { id: 'beheer', name: 'Test Beheerder', role: 'admin', employeeId: 'beheer', isActive: true };
const chauffeur = (id: string, name: string, isActive = true): User => ({ id, name, role: 'chauffeur', employeeId: id, isActive });
let antwoorden: Record<string, unknown>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T10:00:00Z') });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json((await antwoorden[url.split('?')[0]]) ?? [])));
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => { cleanup(); window.history.replaceState(null, '', '/'); vi.unstubAllGlobals(); vi.useRealTimers(); });

const toon = async (scherm: React.ReactNode) => {
  render(<AppDataProvider value={{ users: [BEHEER] } as unknown as AppData}>{scherm}</AppDataProvider>);
  await act(async () => {});
};
/** De tegel is een knop met label, getal en uitleg; de knop boven de lijst draagt alleen het label. */
const tegel = (begin: string) => screen.getByRole('button', { name: new RegExp(`^${begin}\\s*\\d`) });
const klik = (knop: HTMLElement) => act(async () => { fireEvent.click(knop); });
const rijen = (tabel: string) => within(screen.getByRole('table', { name: tabel })).getAllByRole('row').slice(1).map((rij) => rij.textContent ?? '');

describe('Vervaldata, binnen 30 dagen', () => {
  const USERS = [chauffeur('c1', 'Anna Voorbeeld'), chauffeur('c2', 'Bert Voorbeeld'), chauffeur('c3', 'Celia Voorbeeld'), chauffeur('c4', 'Dirk Voorbeeld'), chauffeur('c5', 'Els Voorbeeld', false)];

  it('telt en toont wie binnen dertig dagen vervalt, en niemand anders, ook niet wie uit dienst is', async () => {
    antwoorden = {
      '/api/user-expiries': [
        { userId: 'c1', soort: 'code95', validUntil: DERTIG_DAGEN },
        { userId: 'c2', soort: 'code95', validUntil: EENENDERTIG_DAGEN },
        { userId: 'c3', soort: 'code95', validUntil: '2026-12-20' },
        { userId: 'c5', soort: 'code95', validUntil: DERTIG_DAGEN },
      ],
    };
    await toon(<VervaldataView users={USERS} />);
    expect(tegel('Binnen 30 dagen').textContent).toMatch(/^Binnen 30 dagen1/);
    await klik(screen.getByRole('button', { name: 'Binnen 30 dagen' }));
    const zichtbaar = screen.getAllByRole('button', { name: /^Vervaldata van .* bewerken$/ }).map((knop) => knop.getAttribute('aria-label'));
    expect(new Set(zichtbaar)).toEqual(new Set(['Vervaldata van Anna Voorbeeld bewerken']));
  });
});

describe('Voertuigen, binnen 30 dagen', () => {
  const bus = (id: string, kortNr: number, status = 'actief') => ({
    id, busnr: `900 00${kortNr}`, kortNr, nummerplaat: null, chassisnr: null, merk: 'Testmerk', type: 'lijnbus', categorie: 'bus', aandrijving: 'elektrisch',
    status, inDienst: null, uitDienst: null, zitplaatsen: null, opmerking: null,
  });

  it('telt en toont de voertuigen in dienst die binnen dertig dagen aan de beurt zijn, op hun eerste datum', async () => {
    antwoorden = {
      '/api/vehicles': [bus('b1', 1), bus('b2', 2), bus('b3', 3, 'uit_dienst')],
      '/api/vehicle-expiries': [
        { vehicleId: 'b1', soort: 'keuring', validUntil: '2028-06-30' },
        { vehicleId: 'b1', soort: 'brandblussers', validUntil: DERTIG_DAGEN },
        { vehicleId: 'b1', soort: 'tachograaf', validUntil: '2027-12-01' },
        { vehicleId: 'b2', soort: 'keuring', validUntil: EENENDERTIG_DAGEN },
        { vehicleId: 'b3', soort: 'keuring', validUntil: DERTIG_DAGEN },
      ],
    };
    await toon(<VoertuigenView currentUser={BEHEER} />);
    expect(tegel('Binnen 30 dagen').textContent).toMatch(/^Binnen 30 dagen1/);
    await klik(screen.getByRole('button', { name: 'Binnen 30 dagen' }));
    expect(screen.getByText('1 van 3')).toBeTruthy();
    expect(screen.getAllByText('Bus 1').length).toBeGreaterThan(0);
    expect(screen.queryByText('Bus 2')).toBeNull();
  });
});

describe('Gele boek, ouder dan 14 dagen', () => {
  const melding = (id: string, gemeldOp: string) => ({
    id, vehicleId: 'b1', busnr: '900 001', kortNr: 1, werktype: 'T', omschrijving: `Melding ${id}`, status: 'open', gemeldOp: `${gemeldOp}T08:00:00Z`,
    gemeldDoor: 'c1', gemeldDoorNaam: 'Anna Voorbeeld', uitgevoerdOp: null, uitgevoerdDoor: null, uitgevoerdDoorNaam: null, uitgevoerdWerk: null, manuren: null,
  });
  const meldingen = () => rijen('Gele boek').map((rij) => /Melding [A-D]/.exec(rij)?.[0]);

  it('telt een melding pas na veertien dagen als oud, in de tegel en in de lijst', async () => {
    antwoorden = { '/api/defecten': [melding('A', '2026-12-07'), melding('B', '2026-12-06'), melding('C', '2026-11-25')] };
    await toon(<GeleBoekView currentUser={BEHEER} />);
    expect(tegel('Techniek').textContent).toBe('Techniek3open, 2 ouder dan 14 dagen');
    await klik(screen.getByRole('button', { name: 'Ouder dan 14 dagen' }));
    expect(meldingen()).toEqual(['Melding B', 'Melding C']);
  });

  it('telt wat al uitgevoerd is niet mee, ook niet vlak nadat Alles op het scherm stond', async () => {
    const uitgevoerd = { ...melding('D', '2026-11-20'), status: 'uitgevoerd', uitgevoerdOp: '2026-12-01T08:00:00Z', uitgevoerdDoor: 'c2', uitgevoerdDoorNaam: 'Bert Voorbeeld', uitgevoerdWerk: 'Nagekeken' };
    antwoorden = { '/api/defecten': [melding('A', '2026-12-07'), melding('B', '2026-12-06'), uitgevoerd] };
    await toon(<GeleBoekView currentUser={BEHEER} />);
    await klik(screen.getByRole('button', { name: 'Alles' }));
    expect(meldingen()).toEqual(['Melding A', 'Melding B', 'Melding D']);
    expect(tegel('Techniek').textContent).toBe('Techniek2open, 1 ouder dan 14 dagen');
    // De server antwoordt nog niet: op het scherm staan nog altijd de meldingen van Alles.
    antwoorden = { '/api/defecten': new Promise(() => {}) };
    await klik(screen.getByRole('button', { name: 'Ouder dan 14 dagen' }));
    expect(meldingen()).toEqual(['Melding B']);
  });
});
