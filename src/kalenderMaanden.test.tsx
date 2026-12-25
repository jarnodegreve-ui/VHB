import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiJson } from './lib/api';
import { maandPlus } from './lib/datum';
import { maandNaarMj } from './lib/maand';
import { maandNaarParam, maandUitParam } from './lib/maandplanning';
import { formatMaand } from './lib/format';
import { DagtypeKalenderView } from './views/admin/DagtypeKalenderView';
import { VerlofKalenderView } from './views/admin/VerlofKalenderView';
import { ScheduleView } from './views/ScheduleView';

const adres = vi.hoisted(() => ({ maand: '', vervang: vi.fn() }));
vi.mock('./app/router', () => ({ useRouteParam: () => [adres.maand, adres.vervang], navigeer: vi.fn() }));
vi.mock('./lib/api', () => ({ apiJson: vi.fn(), apiLijst: async () => ({ response: new Response(), data: [] }) }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-01T00:15:00') });
  vi.stubGlobal('matchMedia', (media: string) => ({
    media, matches: media === '(min-width: 1280px)', addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.mocked(apiJson).mockReset();
  adres.vervang.mockClear();
});

it('dagtypekalender en maandkiezer vinden dezelfde maand aan weerszijden van nieuwjaar', async () => {
  vi.mocked(apiJson).mockResolvedValueOnce({
    dagen: [{ datum: '2026-09-01', typedag: '23', maxVerlof: null, bron: 'import' }], afwijkingen: [],
    samenvatting: { aantal: 1, eerste: '2026-09-01', laatste: '2026-09-01', perRegime: [{ regime: 'school', aantal: 1 }] },
  });
  render(<DagtypeKalenderView magBeheren={false} />);
  const maand = await screen.findByLabelText<HTMLInputElement>('Maand');
  expect(maand.value).toBe('01/2027');
  fireEvent.click(screen.getByLabelText('Vorige maand'));
  expect(maand.value).toBe(maandNaarMj(maandPlus('2027-01', -1)));
  fireEvent.click(screen.getByLabelText('Volgende maand'));
  expect(maand.value).toBe(maandNaarMj(maandPlus('2026-12', 1)));
  fireEvent.click(screen.getByLabelText('Volgende maand'));
  expect(maand.value).toBe('02/2027');
  fireEvent.click(screen.getByLabelText('Maand kiezen'));
  fireEvent.click(screen.getByText('Deze maand'));
  expect(maand.value).toBe('01/2027');
});

it.each(['2024-02', '2026-12', '2024-13'])('rooster en verlofkalender verwerken de maand %s uit het adres', async maand => {
  adres.maand = maand;
  const keuze = maandUitParam(maand);
  const verwacht = formatMaand(keuze ? maandNaarParam(keuze) : '2027-01');
  const titel = (tekst: string) => tekst.toLowerCase() === verwacht;
  const user = { id: 'proef', name: 'Proef', employeeId: 'proef', role: 'chauffeur' } as const;
  // Een leeg rooster toont de lege toestand zonder maandkalender.
  const rit = { id: 'rit', driverId: user.id, date: '2026-12-23', startTime: '08:00', endTime: '09:00', line: 'T', busNumber: '', loopnr: '' };
  const rooster = render(<ScheduleView user={user} users={[user]} shifts={[rit]} />);
  expect((await screen.findAllByText(titel)).length).toBeGreaterThan(0);
  if (keuze) expect(adres.vervang).not.toHaveBeenCalled();
  else expect(adres.vervang).toHaveBeenCalledWith(null);
  rooster.unmount();
  adres.vervang.mockClear();

  vi.mocked(apiJson).mockResolvedValueOnce([]);
  render(<VerlofKalenderView users={[]} leaveRequests={[]} />);
  expect((await screen.findAllByText(titel)).length).toBeGreaterThan(0);
  if (keuze) expect(adres.vervang).not.toHaveBeenCalled();
  else expect(adres.vervang).toHaveBeenCalledWith(null);
});
