import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { User } from '../types';

const m = vi.hoisted(() => ({ laadVoertuigenKort: vi.fn(), meldDefect: vi.fn(), laadMijnDefecten: vi.fn(), stuurDefectFoto: vi.fn(), verkleinFoto: vi.fn(), notify: vi.fn(), meldSchrijffout: vi.fn() }));
vi.mock('../lib/techniek', async (echt) => ({ ...(await echt<typeof import('../lib/techniek')>()), laadVoertuigenKort: m.laadVoertuigenKort, meldDefect: m.meldDefect }));
vi.mock('../lib/defectFotoSturen', async (echt) => ({ ...(await echt<typeof import('../lib/defectFotoSturen')>()), laadMijnDefecten: m.laadMijnDefecten, stuurDefectFoto: m.stuurDefectFoto }));
vi.mock('../lib/fotoVerkleinen', () => ({ verkleinFoto: m.verkleinFoto }));
vi.mock('../lib/ui', async (echt) => ({ ...(await echt<typeof import('../lib/ui')>()), notify: m.notify }));
vi.mock('../lib/fouten', async (echt) => ({ ...(await echt<typeof import('../lib/fouten')>()), meldSchrijffout: m.meldSchrijffout }));

import { DefectMeldenModal } from './DefectMeldenModal';

/**
 * De melding is binnen, maar de foto bleef hangen. Opnieuw sturen kan alleen
 * zolang dat iets kan veranderen: bij geen bereik of een storing. Is de melding
 * al behandeld of weg, of weigert de server de foto zelf, dan krijgt dezelfde
 * foto altijd hetzelfde antwoord, en blijft er alleen Sluiten over.
 */
const ANNA = { id: '42', name: 'Anna Voorbeeld', role: 'chauffeur' } as User;
const BUS = '00000000-0000-4000-8000-000000000001';
const MELDING = { id: 'd1', vehicleId: BUS, busnr: '990001', gemeldOp: '2026-06-15T10:00:00Z', gemeldDoor: '42', werktype: 'T', omschrijving: 'Lange kras rechts achter', status: 'open', foto: false };
const GEEN_BEREIK = new TypeError('Failed to fetch');
const weigert = (status: number, tekst: string) => Object.assign(new Error(tekst), { status });
const AL_BEHANDELD = weigert(409, 'Deze melding is al behandeld, de foto wijzigen kan niet meer.');

const NOOIT_MEER: [number, string][] = [
  [409, AL_BEHANDELD.message],
  [404, 'Melding niet gevonden.'],
  [400, 'Dit bestand is geen geldige jpg.'],
  [413, 'De foto is te groot (hoogstens 1,5 MB).'],
];
const STRAKS_MISSCHIEN: [string, unknown][] = [
  ['geen bereik', GEEN_BEREIK],
  ['te lang onderweg', new DOMException('The operation was aborted.', 'AbortError')],
  ['te veel na elkaar (429)', weigert(429, 'Te veel foto’s na elkaar.')],
  ['een storing (500)', weigert(500, 'Kon de foto niet bewaren.')],
  ['onderhoud (503)', weigert(503, 'Het portaal is in onderhoud.')],
];

const onClose = vi.fn();

/** Zoals de schermen het gebruiken: weg uit de pagina zodra het sluit. */
function Scherm() {
  const [open, setOpen] = useState(true);
  return open ? <DefectMeldenModal open currentUser={ANNA} onClose={() => { onClose(); setOpen(false); }} /> : null;
}
const klik = (naam: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name: naam })); });
const opnieuw = () => screen.queryByRole('button', { name: 'Opnieuw sturen' });
/** De knop onder de tekst, niet het kruisje in de kop. */
const sluiten = () => screen.getAllByRole('button', { name: 'Sluiten' }).at(-1)!;

const meldMetFoto = async () => {
  render(<Scherm />);
  await waitFor(() => expect(screen.getByRole<HTMLSelectElement>('combobox').options.length).toBeGreaterThan(1));
  fireEvent.change(screen.getByRole('combobox'), { target: { value: BUS } });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: MELDING.omschrijving } });
  const kiezer = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  await act(async () => { fireEvent.change(kiezer, { target: { files: [new File(['x'], 'foto.jpg')] } }); });
  await klik('Melden');
};

beforeEach(() => {
  for (const f of [...Object.values(m), onClose]) f.mockReset();
  m.laadVoertuigenKort.mockResolvedValue([{ id: BUS, busnr: '990001', kortNr: 1, type: 'lijnbus', categorie: 'bus' }]);
  m.laadMijnDefecten.mockResolvedValue({ lijst: [], foto: true });
  m.meldDefect.mockResolvedValue(MELDING);
  m.verkleinFoto.mockResolvedValue({ groot: new Blob(['g'], { type: 'image/jpeg' }), klein: new Blob(['k'], { type: 'image/jpeg' }) });
  URL.createObjectURL = vi.fn(() => 'blob:1');
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

describe('het venster staat nog open', () => {
  it.each(NOOIT_MEER)('%i: de reden en alleen nog Sluiten', async (status, tekst) => {
    m.stuurDefectFoto.mockRejectedValue(weigert(status, tekst));
    await meldMetFoto();
    expect(screen.getByText('De foto kon niet mee')).toBeTruthy();
    expect(screen.getByText(tekst)).toBeTruthy();
    expect(opnieuw()).toBeNull();
    expect(document.activeElement).toBe(sluiten());
    fireEvent.click(sluiten());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(m.meldDefect).toHaveBeenCalledTimes(1);
  });

  it('geen bereik, en intussen behandelde de garage de melding: na de tweede poging is de knop weg', async () => {
    m.stuurDefectFoto.mockRejectedValueOnce(GEEN_BEREIK).mockRejectedValueOnce(AL_BEHANDELD);
    await meldMetFoto();
    opnieuw()!.focus();
    await klik('Opnieuw sturen');
    expect(screen.getByText(AL_BEHANDELD.message)).toBeTruthy();
    expect(opnieuw()).toBeNull();
    // De knop onder de vinger is weg: de focus valt niet terug op de pagina.
    expect(document.activeElement).toBe(sluiten());
    expect(m.meldDefect).toHaveBeenCalledTimes(1);
    expect(m.stuurDefectFoto).toHaveBeenCalledTimes(2);
  });

  it.each(STRAKS_MISSCHIEN)('%s: Opnieuw sturen blijft', async (_naam, fout) => {
    m.stuurDefectFoto.mockRejectedValue(fout);
    await meldMetFoto();
    await klik('Opnieuw sturen');
    expect(m.stuurDefectFoto).toHaveBeenCalledTimes(2);
    expect(opnieuw()).not.toBeNull();
  });
});

describe('het venster is al dicht', () => {
  /** Melden, sluiten terwijl de foto onderweg is, en dan pas het antwoord. */
  const sluitOnderweg = async (fout: unknown) => {
    let mis: (e: unknown) => void = () => {};
    m.stuurDefectFoto.mockImplementationOnce(() => new Promise((_ok, nee) => { mis = nee; }));
    await meldMetFoto();
    fireEvent.click(screen.getByRole('button', { name: /sluiten/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => { mis(fout); });
  };

  it.each(NOOIT_MEER)('%i: een melding met de reden, zonder knop', async (status, tekst) => {
    await sluitOnderweg(weigert(status, tekst));
    expect(m.meldSchrijffout).not.toHaveBeenCalled();
    expect(m.notify.mock.calls).toEqual([[`Je melding is binnen, maar de foto kon niet mee. ${tekst}`, 'error']]);
  });

  it('de knop in die melding geeft na een weigering geen nieuwe knop', async () => {
    await sluitOnderweg(GEEN_BEREIK);
    const nogEens = m.meldSchrijffout.mock.calls[0][2];
    expect(nogEens).toBeTypeOf('function');
    m.stuurDefectFoto.mockRejectedValueOnce(AL_BEHANDELD);
    await act(async () => { nogEens(); });
    expect(m.meldSchrijffout).toHaveBeenCalledTimes(1);
    expect(m.notify.mock.calls).toEqual([[`Je melding is binnen, maar de foto kon niet mee. ${AL_BEHANDELD.message}`, 'error']]);
  });

  it.each(STRAKS_MISSCHIEN)('%s: de melding houdt haar knop', async (_naam, fout) => {
    await sluitOnderweg(fout);
    expect(m.meldSchrijffout.mock.calls).toEqual([['De foto sturen', fout, expect.any(Function)]]);
    expect(m.notify).not.toHaveBeenCalled();
  });
});
