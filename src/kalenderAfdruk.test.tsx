import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { verlofBalans } from '../shared/verlofSaldo';
import { apiJson } from './lib/api';
import { formatDatumDMJ } from './lib/format';
import { dagVan } from './lib/meldingen';
import type { LeaveRequest, User } from './types';
import { PrintDienstwisselsView } from './views/PrintDienstwisselsView';
import { PrintLeaveYearView } from './views/PrintLeaveYearView';

vi.mock('./lib/api', () => ({ apiJson: vi.fn() }));
beforeEach(() => { vi.spyOn(window, 'print').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('aanvraag en bevestiging op het ruilblad volgen de lokale dag van de meldingen', async () => {
  const createdAt = new Date('2026-03-29T00:15:00').toISOString();
  const targetSeenAt = new Date('2026-03-30T00:05:00').toISOString();
  vi.mocked(apiJson).mockResolvedValueOnce({ wissels: [{
    aanvragerNaam: 'Proef A', overnemerNaam: 'Proef B', uitgevoerdOp: targetSeenAt,
    swap: { id: 'proef', swapType: 'overname', shiftLine: 'T', shiftDate: '2026-03-31', createdAt, targetSeenAt },
  }] });
  render(<PrintDienstwisselsView query="ruiloverzicht-van=2026-03-01&ruiloverzicht-tot=2026-03-31" shifts={[]} />);
  const rij = (await screen.findByText('Proef A')).closest('tr')!;
  const dagen = [createdAt, targetSeenAt].map(t => formatDatumDMJ(dagVan(t)));
  expect(dagen).toEqual(['29/03/2026', '30/03/2026']);
  expect(Array.from(rij.cells).slice(-2).map(c => c.textContent)).toEqual(dagen);
});

it.each([[2026, 3], [2027, 2]])('het jaarblad en het saldo tellen alleen verlofdagen in %i', (year, dagen) => {
  const driver: User = { id: 'proef', name: 'Proef', employeeId: 'proef', role: 'chauffeur' };
  const leaves: LeaveRequest[] = [{
    id: 'vrij', userId: driver.id, type: 'betaald_verlof', status: 'approved',
    startDate: '2026-12-29', endDate: '2027-01-04', createdAt: '2026-11-15T12:00:00Z',
  }];
  const saldo = verlofBalans(leaves, driver.id, year, driver);
  // 1 januari is een feestdag en 3 januari 2027 een zondag.
  expect(saldo.betaaldGebruikt).toBe(dagen);
  render(<PrintLeaveYearView driver={driver} year={year} leaves={leaves} door="Proef" />);
  const rij = screen.getByText(`(deel in ${year})`).closest('tr')!;
  expect(rij.cells[2].textContent).toBe(String(saldo.betaaldGebruikt));
});
