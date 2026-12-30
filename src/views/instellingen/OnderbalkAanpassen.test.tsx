import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';

const { bewaarMock, foutMock } = vi.hoisted(() => ({ bewaarMock: vi.fn(), foutMock: vi.fn() }));
vi.mock('../../lib/dashboardVoorkeuren', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../lib/dashboardVoorkeuren')>(),
  bewaarVoorkeurDeel: bewaarMock,
}));
vi.mock('../../lib/fouten', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../lib/fouten')>(),
  meldSchrijffout: foutMock,
}));

import { OnderbalkAanpassen, opsomming, useEigenOnderbalk, verplaatsPlek } from './OnderbalkAanpassen';
import type { WerkVoorkeurenBij } from '../../app/useSessie';
import type { DashboardVoorkeuren, User } from '../../types';

const ADMIN = { id: '1', name: 'Annelies Admin', email: 'admin@vhb.be', role: 'admin', isActive: true } as unknown as User;

/** Wat de sessie nu als voorkeuren heeft (zoals de balk ze leest). */
let profiel: DashboardVoorkeuren | undefined;

/** Proefopstelling zoals in de app: het profiel zit in state en de setter
 *  werkt zoals werkVoorkeurenBij uit useSessie. */
function Proef({ start }: { start?: DashboardVoorkeuren }) {
  const [user, setUser] = useState<User>({ ...ADMIN, dashboardVoorkeuren: start });
  const werkVoorkeurenBij: WerkVoorkeurenBij = (userId, wijzig) =>
    setUser((u) => (String(u.id) === userId ? { ...u, dashboardVoorkeuren: wijzig(u.dashboardVoorkeuren) } : u));
  profiel = user.dashboardVoorkeuren;
  const balk = useEigenOnderbalk(user, werkVoorkeurenBij);
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => { void balk.bewaarNu(); }}>Nu bewaren</button>
      <OnderbalkAanpassen
        open={open}
        onClose={() => { setOpen(false); void balk.bewaarNu(); }}
        user={user}
        plekken={balk.plekken}
        isStandaard={balk.isStandaard}
        onChange={balk.kies}
      />
    </>
  );
}

const inDeBalk = () => within(screen.getByRole('region', { name: 'In je balk' })).getAllByRole('listitem')
  .map((li) => li.querySelector('p')?.textContent);
const knop = (naam: string) => screen.getByRole('button', { name: naam }) as HTMLButtonElement;
const server = (onderbalk?: string[]): DashboardVoorkeuren => ({ verborgen: [], volgorde: [], ...(onderbalk ? { onderbalk } : {}) });

beforeEach(() => {
  bewaarMock.mockReset();
  foutMock.mockReset();
  bewaarMock.mockImplementation(async (patch: { onderbalk: string[] | null }) => server(patch.onderbalk ?? undefined));
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, onchange: null,
    addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); profiel = undefined; });

describe('hulpjes', () => {
  it('opsomming en verplaatsen', () => {
    expect(opsomming(['A'])).toBe('A');
    expect(opsomming(['A', 'B', 'C'])).toBe('A, B en C');
    expect(verplaatsPlek(['live-bussen', 'verlof', 'bezetting'], 1, -1)).toEqual(['verlof', 'live-bussen', 'bezetting']);
    expect(verplaatsPlek(['live-bussen', 'verlof'], 1, 1)).toEqual(['live-bussen', 'verlof']);
  });
});

describe('Onderbalk aanpassen (14-12)', () => {
  it('zonder eigen keuze: de standaard, Dashboard en Meer vast, toevoegen kan pas na wegnemen', () => {
    render(<Proef />);
    expect(inDeBalk()).toEqual(['Dashboard', 'Live voertuigen', 'Verlof', 'Dienstruil', 'Vervaldata', 'Meer']);
    expect(knop('Maandplanning toevoegen').disabled).toBe(true);
    expect(screen.getByText(/Je balk is vol/)).toBeTruthy();
    expect(knop('Standaard herstellen').disabled).toBe(true);
    // Dashboard staat niet bij de schermen om toe te voegen.
    expect(screen.queryByRole('button', { name: 'Dashboard toevoegen' })).toBeNull();
  });

  it('wegnemen en toevoegen staan meteen in de balk en gaan als één wijziging naar de server', async () => {
    render(<Proef />);
    fireEvent.click(knop('Vervaldata uit de balk halen'));
    expect(profiel?.onderbalk).toEqual(['live-bussen', 'verlof', 'ruil-verzoeken']);
    fireEvent.click(knop('Maandplanning toevoegen'));
    expect(profiel?.onderbalk).toEqual(['live-bussen', 'verlof', 'ruil-verzoeken', 'bezetting']);
    expect(inDeBalk()).toEqual(['Dashboard', 'Live voertuigen', 'Verlof', 'Dienstruil', 'Maandplanning', 'Meer']);
    expect(screen.getByText('Maandplanning staat nu in je balk.')).toBeTruthy();
    expect(bewaarMock).not.toHaveBeenCalled();
    await waitFor(() => expect(bewaarMock).toHaveBeenCalledTimes(1));
    expect(bewaarMock).toHaveBeenCalledWith({ onderbalk: ['live-bussen', 'verlof', 'ruil-verzoeken', 'bezetting'] });
  });

  it('terug in de standaardvolgorde bewaart geen eigen keuze meer (null)', async () => {
    render(<Proef start={server(['verlof', 'live-bussen', 'ruil-verzoeken', 'vervaldata'])} />);
    expect(knop('Standaard herstellen').disabled).toBe(false);
    fireEvent.click(knop('Verlof omlaag'));
    expect(profiel?.onderbalk).toBeUndefined();
    await waitFor(() => expect(bewaarMock).toHaveBeenCalledWith({ onderbalk: null }));
  });

  it('Standaard herstellen en Klaar: meteen bewaard, zonder te wachten', () => {
    render(<Proef start={server(['bezetting', 'looncontrole'])} />);
    fireEvent.click(knop('Standaard herstellen'));
    expect(profiel?.onderbalk).toBeUndefined();
    expect(inDeBalk()).toEqual(['Dashboard', 'Live voertuigen', 'Verlof', 'Dienstruil', 'Vervaldata', 'Meer']);
    fireEvent.click(knop('Klaar'));
    expect(bewaarMock).toHaveBeenCalledTimes(1);
    expect(bewaarMock).toHaveBeenCalledWith({ onderbalk: null });
  });

  it('minstens één scherm blijft tussen Dashboard en Meer', () => {
    render(<Proef start={server(['bezetting'])} />);
    expect(knop('Maandplanning uit de balk halen').disabled).toBe(true);
    expect(screen.getByText(/minstens één scherm/)).toBeTruthy();
    expect(screen.getByText('Nog 3 plekken vrij.')).toBeTruthy();
  });

  it('mislukt bewaren: terug naar wat de server bevestigde, met een melding en opnieuw proberen', async () => {
    bewaarMock.mockRejectedValueOnce(Object.assign(new Error('Netwerk weg'), { status: 0 }));
    render(<Proef start={server(['bezetting', 'live-bussen'])} />);
    fireEvent.click(knop('Live voertuigen uit de balk halen'));
    expect(profiel?.onderbalk).toEqual(['bezetting']);
    fireEvent.click(knop('Nu bewaren'));
    await waitFor(() => expect(foutMock).toHaveBeenCalledTimes(1));
    expect(foutMock.mock.calls[0][0]).toBe('Onderbalk opslaan');
    expect(profiel?.onderbalk).toEqual(['bezetting', 'live-bussen']);
    // Opnieuw proberen stuurt dezelfde keuze nog eens, meteen.
    await act(async () => { foutMock.mock.calls[0][2](); });
    expect(bewaarMock).toHaveBeenLastCalledWith({ onderbalk: ['bezetting'] });
    await waitFor(() => expect(profiel?.onderbalk).toEqual(['bezetting']));
  });

  it('mislukt een oudere keuze terwijl een nieuwere wacht: geen melding, de nieuwere wint', async () => {
    let faal: (e: Error) => void = () => {};
    bewaarMock.mockImplementationOnce(() => new Promise<DashboardVoorkeuren>((_, nee) => { faal = nee; }));
    render(<Proef />);
    fireEvent.click(knop('Vervaldata uit de balk halen'));
    fireEvent.click(knop('Nu bewaren'));
    fireEvent.click(knop('Dienstruil uit de balk halen'));
    await act(async () => { faal(Object.assign(new Error('Netwerk weg'), { status: 0 })); });
    expect(foutMock).not.toHaveBeenCalled();
    expect(profiel?.onderbalk).toEqual(['live-bussen', 'verlof']);
    await waitFor(() => expect(bewaarMock).toHaveBeenLastCalledWith({ onderbalk: ['live-bussen', 'verlof'] }));
  });

  it('opnieuw proberen na een fout overschrijft geen keuze die daarna kwam', async () => {
    bewaarMock.mockRejectedValueOnce(Object.assign(new Error('Netwerk weg'), { status: 0 }));
    render(<Proef start={server(['bezetting', 'live-bussen'])} />);
    fireEvent.click(knop('Live voertuigen uit de balk halen'));
    fireEvent.click(knop('Nu bewaren'));
    await waitFor(() => expect(foutMock).toHaveBeenCalledTimes(1));
    fireEvent.click(knop('Looncontrole toevoegen'));
    expect(profiel?.onderbalk).toEqual(['bezetting', 'live-bussen', 'looncontrole']);
    await act(async () => { foutMock.mock.calls[0][2](); });
    expect(profiel?.onderbalk).toEqual(['bezetting', 'live-bussen', 'looncontrole']);
  });

  it('een laat antwoord op een oudere keuze zet de balk niet terug', async () => {
    let geefAntwoord: (v: DashboardVoorkeuren) => void = () => {};
    bewaarMock.mockImplementationOnce(() => new Promise<DashboardVoorkeuren>((klaar) => { geefAntwoord = klaar; }));
    render(<Proef />);
    fireEvent.click(knop('Vervaldata uit de balk halen'));
    fireEvent.click(knop('Nu bewaren'));
    expect(bewaarMock).toHaveBeenCalledTimes(1);
    fireEvent.click(knop('Dienstruil uit de balk halen'));
    expect(profiel?.onderbalk).toEqual(['live-bussen', 'verlof']);
    await act(async () => { geefAntwoord(server(['live-bussen', 'verlof', 'ruil-verzoeken'])); });
    expect(profiel?.onderbalk).toEqual(['live-bussen', 'verlof']);
    await waitFor(() => expect(bewaarMock).toHaveBeenCalledTimes(2));
    expect(bewaarMock).toHaveBeenLastCalledWith({ onderbalk: ['live-bussen', 'verlof'] });
    await waitFor(() => expect(profiel?.onderbalk).toEqual(['live-bussen', 'verlof']));
  });

  it('weggaan terwijl er nog iets wacht: meteen bewaren', () => {
    const { unmount } = render(<Proef />);
    fireEvent.click(knop('Vervaldata uit de balk halen'));
    expect(bewaarMock).not.toHaveBeenCalled();
    unmount();
    expect(bewaarMock).toHaveBeenCalledWith({ onderbalk: ['live-bussen', 'verlof', 'ruil-verzoeken'] });
  });
});
