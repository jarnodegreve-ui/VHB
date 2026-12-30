import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Defect } from '../lib/techniek';

const m = vi.hoisted(() => ({ laadDefectFoto: vi.fn(), wisDefectFoto: vi.fn(), notify: vi.fn(), meldSchrijffout: vi.fn() }));
vi.mock('../lib/defectFoto', () => ({ laadDefectFoto: m.laadDefectFoto, wisDefectFoto: m.wisDefectFoto }));
vi.mock('../lib/ui', async (echt) => ({ ...(await echt<typeof import('../lib/ui')>()), notify: m.notify }));
vi.mock('../lib/fouten', async (echt) => ({ ...(await echt<typeof import('../lib/fouten')>()), meldSchrijffout: m.meldSchrijffout }));

import { DefectFotoKnop } from './DefectFoto';

const DEFECT = { id: 'd1', vehicleId: 'v1', busnr: '990001', kortNr: null, gemeldOp: '2026-06-15T10:00:00Z', gemeldDoor: '42', gemeldDoorNaam: 'Chauffeur A', werktype: 'C', omschrijving: 'Kras rechts achter', status: 'open', foto: true } as unknown as Defect;
type Seintje = (rijen: { isIntersecting: boolean }[]) => void;
let seintjes: Seintje[] = [];
let teller = 0;
const zichtbaar = (ja = true) => act(async () => { seintjes.forEach((s) => s([{ isIntersecting: ja }])); });

function Rij() {
  const [d, setD] = useState(DEFECT);
  return <ul><li>{d.omschrijving}{d.foto && <DefectFotoKnop defect={d} onGewist={() => setD({ ...d, foto: false })} />}<button>Meer acties</button></li></ul>;
}
const knop = () => screen.queryByRole('button', { name: /Foto bij .* openen/ });

beforeEach(() => {
  seintjes = [];
  teller = 0;
  for (const f of Object.values(m)) f.mockReset();
  m.laadDefectFoto.mockImplementation(async (_id: string, maat: string) => new Blob([maat], { type: 'image/jpeg' }));
  vi.stubGlobal('IntersectionObserver', class { constructor(s: Seintje) { seintjes.push(s); } observe() {} disconnect() {} });
  URL.createObjectURL = vi.fn(() => `blob:${++teller}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('het kleine beeld', () => {
  it('vraagt niets zolang de rij niet echt in beeld is, en daarna één keer', async () => {
    render(<Rij />);
    await zichtbaar(false);
    expect(m.laadDefectFoto).not.toHaveBeenCalled();
    await zichtbaar();
    await zichtbaar();
    expect(m.laadDefectFoto.mock.calls).toEqual([['d1', 'klein']]);
    expect(knop()!.querySelector('img')!.getAttribute('src')).toBe('blob:1');
  });
  it('een browser zonder IntersectionObserver laadt meteen', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    await act(async () => { render(<Rij />); });
    expect(m.laadDefectFoto).toHaveBeenCalledTimes(1);
  });
  it('gaat uit het geheugen als de rij verdwijnt, ook als ze nog moest aankomen', async () => {
    let aan: (b: Blob) => void = () => {};
    m.laadDefectFoto.mockImplementationOnce(() => new Promise((ok) => { aan = ok; }));
    const { unmount } = render(<Rij />);
    await zichtbaar();
    unmount();
    await act(async () => { aan(new Blob(['x'])); });
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    render(<Rij />);
    await zichtbaar();
    cleanup();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1');
  });
});

describe('de geopende foto', () => {
  const open = async () => {
    render(<Rij />);
    await act(async () => { fireEvent.click(knop()!); });
    return screen.getByRole('dialog', { name: /^Foto, / });
  };
  it('groot, met de melding erbij, en Vergroten en Passend', async () => {
    const venster = await open();
    expect(m.laadDefectFoto).toHaveBeenLastCalledWith('d1', 'groot');
    expect(venster.textContent).toContain('Kras rechts achter');
    expect(venster.textContent).toContain('Chauffeur A');
    expect(screen.getByRole('img', { name: 'Foto bij de melding: Kras rechts achter' })).toBeTruthy();
    Element.prototype.scrollTo = vi.fn() as never;
    fireEvent.click(screen.getByRole('button', { name: 'Vergroten' }));
    expect(screen.getByRole('group', { name: /Vergrote foto/ }).tabIndex).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Passend' }));
    expect(screen.queryByRole('group', { name: /Vergrote foto/ })).toBeNull();
  });
  it('het bestand is weg: dat staat er, en de melding blijft leesbaar', async () => {
    m.laadDefectFoto.mockRejectedValue(Object.assign(new Error('x'), { status: 404 }));
    const venster = await open();
    expect(venster.textContent).toContain('De foto kon niet laden');
    expect(venster.textContent).toContain('Kras rechts achter');
    expect(screen.queryByRole('button', { name: 'Vergroten' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Foto verwijderen' })).toBeTruthy();
  });
  it('verwijderen vraagt eerst, en haalt dan alleen de foto weg', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Foto verwijderen' }));
    expect(m.wisDefectFoto).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Foto verwijderen?' }).textContent).toContain('De melding zelf blijft staan.');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Verwijderen' })); });
    expect(m.wisDefectFoto.mock.calls).toEqual([['d1']]);
    expect(m.notify).toHaveBeenCalledWith('De foto is verwijderd.', 'success');
    expect(knop()).toBeNull();
    expect(document.body.textContent).toContain('Kras rechts achter');
    // De knop is weg: de focus gaat naar de rij, niet naar bovenaan de pagina.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Meer acties' })));
  });
  it('lukt verwijderen niet, dan blijft de foto staan', async () => {
    const mis = new TypeError('Failed to fetch');
    m.wisDefectFoto.mockRejectedValue(mis);
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Foto verwijderen' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Verwijderen' })); });
    expect(m.meldSchrijffout).toHaveBeenCalledWith('De foto verwijderen', mis);
    expect(knop()).toBeTruthy();
    expect(screen.getByRole('dialog', { name: /^Foto, / })).toBeTruthy();
  });
});
