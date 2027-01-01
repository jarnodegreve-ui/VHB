import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { Defect } from '../lib/techniek';
import { PrintGeleBoekView } from './PrintGeleBoekView';

/**
 * De afdruk van het Gele boek noemt dezelfde dag als het scherm: de Belgische
 * dag waarop het defect gemeld is. De duur telt de meldingsdag mee, dus een dag
 * te vroeg gaf ook een dag te veel. Zie ook defectNaMiddernacht.test.tsx.
 */
const toon = async (gemeldOp: string, rest: Partial<Defect> = {}) => {
  const defect = {
    id: 'd1', vehicleId: 'b1', busnr: '990001', kortNr: 1, gemeldOp, gemeldDoor: 'c1', gemeldDoorNaam: 'Anna Voorbeeld', werktype: 'T', omschrijving: 'Deur 2 sluit traag', status: 'open',
    uitgevoerdOp: null, uitgevoerdDoor: null, uitgevoerdDoorNaam: null, uitgevoerdWerk: null, manuren: null, ...rest,
  };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json([defect])));
  render(<PrintGeleBoekView filter="alles" />);
  await act(async () => {});
  const cellen = [...screen.getByText('Deur 2 sluit traag').closest('tr')!.cells].map((c) => c.textContent);
  return { datum: cellen[1], duur: cellen[6] };
};
const zetKlok = (nu: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(nu) });

beforeEach(() => { vi.stubGlobal('print', vi.fn()); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('de afdruk van het Gele boek', () => {
  it.each([
    ['winter, 00.30 uur', '2026-12-31T23:30:00.123456+00:00', '2027-01-05T09:00:00Z', '01-jan-27'],
    ['winter, 23.30 uur', '2027-01-01T22:30:00+00:00', '2027-01-05T09:00:00Z', '01-jan-27'],
    ['zomer, 00.30 uur', '2026-07-14T22:30:00+00:00', '2026-07-19T09:00:00Z', '15-jul-26'],
    ['zomer, 01.30 uur', '2026-07-14T23:30:00+00:00', '2026-07-19T09:00:00Z', '15-jul-26'],
    ['zomer, 23.30 uur', '2026-07-15T21:30:00+00:00', '2026-07-19T09:00:00Z', '15-jul-26'],
  ])('gemeld in de %s: de Belgische dag, en vijf dagen', async (_naam, gemeldOp, nu, datum) => {
    zetKlok(nu);
    expect(await toon(gemeldOp)).toEqual({ datum, duur: '5' });
  });

  it('net na middernacht gemeld en dezelfde dag uitgevoerd: één dag', async () => {
    zetKlok('2027-01-05T09:00:00Z');
    expect(await toon('2026-12-31T23:30:00+00:00', { status: 'uitgevoerd', uitgevoerdOp: '2027-01-01', uitgevoerdWerk: 'Deur bijgesteld' })).toEqual({ datum: '01-jan-27', duur: '1' });
  });
});
