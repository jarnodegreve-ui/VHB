import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { laadDefecten } = vi.hoisted(() => ({ laadDefecten: vi.fn() }));
vi.mock('../../lib/techniek', () => ({
  laadVoertuigen: async () => [{ id: 'v1', busnr: '990 001', categorie: 'bus', status: 'actief' }],
  laadVoertuigVervaldata: async () => [],
  laadDefecten,
}));
vi.mock('../../lib/useOnline', () => ({ useOnline: () => true, pingBereik: async () => true }));

import { BusTechniek } from './BusTechniek';

/** De dag van een defect, zoals ze in de lijst staat als je op `nu` kijkt. De
 *  tijdstempels hebben de vorm die de database geeft: in wereldtijd, met zone. */
const gemeld = async (nu: string, gemeldOp: string) => {
  vi.setSystemTime(Date.parse(nu));
  laadDefecten.mockResolvedValue([{ id: 'd1', vehicleId: 'v1', busnr: '990 001', werktype: 'T', omschrijving: 'Deur sluit traag', status: 'open', gemeldOp }]);
  render(<BusTechniek bus="990001" geheugen={{ current: new Map() }} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  fireEvent.click(screen.getByRole('button', { name: /^Defecten/ }));
  return screen.getByRole('listitem').textContent!.replace('Deur sluit traagTechniek', '');
};

beforeEach(() => { vi.useFakeTimers(); Element.prototype.scrollIntoView = vi.fn(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('de dag van een defect op Live voertuigen', () => {
  it.each([
    ['van een jaar geleden', '2027-01-04T09:00:00+01:00', '2026-01-02T09:15:00.123456+00:00', 'gemeld vr 2 jan 2026'],
    ['van oudejaarsavond, gezien op nieuwjaar', '2027-01-01T08:00:00+01:00', '2026-12-31T21:30:00.123456+00:00', 'gemeld do 31 dec 2026'],
    ['van oudejaarsavond, gezien om 0.20 uur: in wereldtijd is het dan nog hetzelfde jaar', '2027-01-01T00:20:00+01:00', '2026-12-31T20:00:00+00:00', 'gemeld do 31 dec 2026'],
  ])('krijgt het jaar erbij als het niet dat van nu is: %s', async (_wat, nu, gemeldOp, verwacht) => {
    expect(await gemeld(nu, gemeldOp)).toBe(verwacht);
  });
  it.each([
    ['gewoon', '2027-01-08T14:40:00+01:00', '2027-01-02T09:15:00.123456+00:00', 'gemeld za 2 jan'],
    ['op nieuwjaar om 0.30 uur gemeld: in wereldtijd is dat nog vorig jaar', '2027-01-01T08:00:00+01:00', '2026-12-31T23:30:00.123456+00:00', 'gemeld vr 1 jan'],
  ])('staat zonder jaar zolang het dit jaar is: %s', async (_wat, nu, gemeldOp, verwacht) => {
    expect(await gemeld(nu, gemeldOp)).toBe(verwacht);
  });
  it.each([
    ['winter, 0.30 uur', '2026-12-15T09:00:00+01:00', '2026-12-14T23:30:00.123456+00:00', 'gemeld di 15 dec'],
    ['winter, 23.30 uur', '2026-12-15T09:00:00+01:00', '2026-12-14T22:30:00.123456+00:00', 'gemeld ma 14 dec'],
    ['zomer, 0.30 uur', '2026-06-15T12:00:00+02:00', '2026-06-10T22:30:00.123456+00:00', 'gemeld do 11 jun'],
    ['zomer, 1.30 uur', '2026-06-15T12:00:00+02:00', '2026-06-10T23:30:00Z', 'gemeld do 11 jun'],
    ['zomer, 23.30 uur', '2026-06-15T12:00:00+02:00', '2026-06-10T21:30:00Z', 'gemeld wo 10 jun'],
  ])('is de Belgische dag, niet die van de wereldtijd: %s', async (_wat, nu, gemeldOp, verwacht) => {
    expect(await gemeld(nu, gemeldOp)).toBe(verwacht);
  });
});
