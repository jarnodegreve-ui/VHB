import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AppDataProvider } from '../app/AppDataContext';
import type { AppData } from '../app/useAppData';
import { DefectFotoKnop } from '../components/DefectFoto';
import { DefectMeldenModal } from '../components/DefectMeldenModal';
import type { Defect } from '../lib/techniek';
import type { User } from '../types';
import { GeleBoekView } from './techniek/GeleBoekView';

/**
 * Een defect hoort op de Belgische dag waarop het gemeld is. De server geeft het
 * moment in wereldtijd, en dat loopt één uur (winter) of twee uur (zomer)
 * achter: wie net na middernacht meldt, stond op de dag ervoor. Telkens het
 * echte scherm met een vaste klok, en telkens ook een melding van laat op
 * dezelfde avond, die op haar dag moet blijven.
 */
const ANNA: User = { id: 'c1', name: 'Anna Voorbeeld', role: 'chauffeur', employeeId: 'c1', isActive: true };
const BEHEER: User = { id: 'beheer', name: 'Test Beheerder', role: 'admin', employeeId: 'beheer', isActive: true };

const melding = (gemeldOp: string): Defect => ({
  id: 'd1', vehicleId: 'b1', busnr: '990001', kortNr: 1, gemeldOp, gemeldDoor: 'c1', gemeldDoorNaam: 'Anna Voorbeeld', werktype: 'T', omschrijving: 'Deur 2 sluit traag', status: 'open',
  uitgevoerdOp: null, uitgevoerdDoor: null, uitgevoerdDoorNaam: null, uitgevoerdWerk: null, manuren: null, foto: true,
} as unknown as Defect);

/** Zoals de database het moment geeft: wereldtijd, met de zone erachter. */
const GEVALLEN = [
  { naam: 'winter, 00.30 uur', gemeldOp: '2026-12-31T23:30:00.123456+00:00', dag: 'vr 1 januari', nu: '2027-01-05T09:00:00Z' },
  { naam: 'winter, 23.30 uur', gemeldOp: '2027-01-01T22:30:00+00:00', dag: 'vr 1 januari', nu: '2027-01-05T09:00:00Z' },
  { naam: 'zomer, 00.30 uur', gemeldOp: '2026-07-14T22:30:00+00:00', dag: 'wo 15 juli', nu: '2026-07-19T09:00:00Z' },
  { naam: 'zomer, 01.30 uur', gemeldOp: '2026-07-14T23:30:00+00:00', dag: 'wo 15 juli', nu: '2026-07-19T09:00:00Z' },
  { naam: 'zomer, 23.30 uur', gemeldOp: '2026-07-15T21:30:00+00:00', dag: 'wo 15 juli', nu: '2026-07-19T09:00:00Z' },
];

const zetKlok = (nu: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(nu) });
let defecten: Defect[];

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.startsWith('/api/defecten/')) return new Response('beeld', { headers: { 'Content-Type': 'image/jpeg' } });
    return Response.json(url.startsWith('/api/defecten') ? defecten : []);
  }));
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
  URL.createObjectURL = vi.fn(() => 'blob:1');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); window.history.replaceState(null, '', '/'); vi.unstubAllGlobals(); vi.useRealTimers(); });

const toonGeleBoek = async () => {
  render(<AppDataProvider value={{ users: [BEHEER] } as unknown as AppData}><GeleBoekView currentUser={BEHEER} /></AppDataProvider>);
  await act(async () => {});
  return within(screen.getByRole('table', { name: 'Gele boek' })).getAllByRole('row')[1];
};

describe.each(GEVALLEN)('gemeld in de $naam', ({ gemeldOp, dag, nu }) => {
  beforeEach(() => { zetKlok(nu); defecten = [melding(gemeldOp)]; });

  it('het venster met de foto toont de Belgische dag', async () => {
    render(<DefectFotoKnop defect={defecten[0]} onGewist={() => undefined} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Foto bij .* openen$/ })); });
    expect(within(screen.getByRole('dialog', { name: /^Foto, / })).getByText(/^Anna Voorbeeld · /).textContent).toBe(`Anna Voorbeeld · ${dag}`);
  });

  it('de eigen lijst onder Defect melden ook', async () => {
    await act(async () => { render(<DefectMeldenModal open currentUser={ANNA} onClose={() => undefined} />); });
    const rij = screen.getByText('Deur 2 sluit traag').closest('li')!;
    expect(within(rij).getByText(dag)).toBeTruthy();
  });

  it('en het Gele boek ook, met de juiste leeftijd', async () => {
    const rij = await toonGeleBoek();
    expect(rij.querySelector('[title]')!.getAttribute('title')).toBe(dag);
    expect(within(rij).getByText('Open, 4 d')).toBeTruthy();
  });
});

describe('een melding van daarnet, net na middernacht', () => {
  it.each([
    ['winter', '2026-12-31T23:30:00+00:00', '2026-12-31T23:40:00Z'],
    ['zomer', '2026-07-14T22:30:00+00:00', '2026-07-14T22:40:00Z'],
  ])('is in de %s nul dagen oud in het Gele boek', async (_seizoen, gemeldOp, nu) => {
    zetKlok(nu);
    defecten = [melding(gemeldOp)];
    expect(within(await toonGeleBoek()).getByText('Open, 0 d')).toBeTruthy();
  });
});
