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

import { DEFECT_CONCEPT_KEY } from '../lib/afmelden';
import { bewaarConcept } from '../lib/defectConcept';
import { DefectMeldenModal } from './DefectMeldenModal';

const IK = { id: '42', name: 'Chauffeur A', role: 'chauffeur' } as User;
const BUS = '00000000-0000-4000-8000-000000000001';
const BUS2 = '00000000-0000-4000-8000-000000000002';
const TEKST = 'Lange kras rechts achter';
const MELDING = { id: 'd1', vehicleId: BUS, busnr: '990001', gemeldOp: '2026-06-15T10:00:00Z', gemeldDoor: '42', werktype: 'T', omschrijving: TEKST, status: 'open', foto: false };
const BEELD = { groot: new Blob(['g'], { type: 'image/jpeg' }), klein: new Blob(['k'], { type: 'image/jpeg' }) };
const GEEN_BEREIK = new TypeError('Failed to fetch');

const data = new Map<string, string>();
const onGemeld = vi.fn();
const onClose = vi.fn();
let teller = 0;

/** Zoals de vier schermen het gebruiken: weg uit de pagina zodra het sluit. */
function Scherm({ user = IK, vasteBusId }: { user?: User; vasteBusId?: string }) {
  const [open, setOpen] = useState(true);
  return open ? <DefectMeldenModal open currentUser={user} vasteBusId={vasteBusId} onGemeld={onGemeld} onClose={() => { onClose(); setOpen(false); }} /> : null;
}
const kiezer = () => document.querySelector<HTMLInputElement>('input[type="file"]');
const tekstvak = () => screen.getByRole<HTMLTextAreaElement>('textbox');
const start = async (props: Parameters<typeof Scherm>[0] = {}) => {
  render(<Scherm {...props} />);
  await waitFor(() => expect(screen.getByRole<HTMLSelectElement>('combobox').options.length).toBeGreaterThan(1));
};
const vul = () => {
  fireEvent.change(screen.getByRole('combobox'), { target: { value: BUS } });
  fireEvent.change(tekstvak(), { target: { value: TEKST } });
};
const kies = async () => {
  fireEvent.click(kiezer()!);
  await act(async () => { fireEvent.change(kiezer()!, { target: { files: [new File(['x'], 'IMG.HEIC')] } }); });
};
const meld = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Melden' })); });

beforeEach(() => {
  data.clear();
  teller = 0;
  Object.defineProperty(window, 'localStorage', { configurable: true, value: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } } });
  for (const f of [...Object.values(m), onGemeld, onClose]) f.mockReset();
  m.laadVoertuigenKort.mockResolvedValue([{ id: BUS, busnr: '990001', kortNr: 1, type: 'lijnbus', categorie: 'bus' }, { id: BUS2, busnr: '990002', kortNr: 2, type: 'lijnbus', categorie: 'bus' }]);
  m.laadMijnDefecten.mockResolvedValue({ lijst: [], foto: true });
  m.meldDefect.mockResolvedValue(MELDING);
  m.stuurDefectFoto.mockResolvedValue(undefined);
  m.verkleinFoto.mockResolvedValue(BEELD);
  URL.createObjectURL = vi.fn(() => `blob:${++teller}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

describe('melden zonder foto blijft zoals het was', () => {
  it('de server kan nog geen foto bewaren: geen fotoveld', async () => {
    m.laadMijnDefecten.mockResolvedValue({ lijst: [], foto: false });
    await start();
    expect(kiezer()).toBeNull();
    expect(screen.queryByText('Foto toevoegen')).toBeNull();
  });
  it.each([true, false])('één melding, dezelfde inhoud, geen foto en niets op het toestel (fotoveld %s)', async (foto) => {
    m.laadMijnDefecten.mockResolvedValue({ lijst: [], foto });
    await start();
    vul();
    await meld();
    expect(m.meldDefect.mock.calls).toEqual([[{ vehicleId: BUS, werktype: 'T', omschrijving: TEKST }]]);
    expect(m.stuurDefectFoto).not.toHaveBeenCalled();
    expect(onGemeld.mock.calls).toEqual([[MELDING]]);
    expect(m.notify.mock.calls).toEqual([['Gemeld, de garage ziet het in de gele boek.', 'success']]);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(data.size).toBe(0);
  });
  it('geen bereik bij het melden: het venster blijft staan met de tekst erin', async () => {
    m.meldDefect.mockRejectedValue(GEEN_BEREIK);
    await start();
    vul();
    await meld();
    expect(m.meldSchrijffout).toHaveBeenCalledWith('Melden', GEEN_BEREIK);
    expect(tekstvak().value).toBe(TEKST);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('melden met een foto', () => {
  it('eerst de melding, dan pas de foto, bij die melding', async () => {
    const volgorde: string[] = [];
    m.meldDefect.mockImplementation(async () => { volgorde.push('melding'); return MELDING; });
    m.stuurDefectFoto.mockImplementation(async (id: string) => { volgorde.push(`foto bij ${id}`); });
    await start();
    vul();
    await kies();
    expect(screen.getByRole('img', { name: 'De gekozen foto' }).getAttribute('src')).toBe('blob:1');
    await meld();
    expect(volgorde).toEqual(['melding', 'foto bij d1']);
    expect(m.stuurDefectFoto.mock.calls[0][1]).toMatchObject(BEELD);
    expect(onGemeld.mock.calls).toEqual([[MELDING], [{ ...MELDING, foto: true }]]);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1');
  });
  it('lukt de melding niet, dan vertrekt er ook geen foto', async () => {
    m.meldDefect.mockRejectedValue(GEEN_BEREIK);
    await start();
    vul();
    await kies();
    await meld();
    expect(m.stuurDefectFoto).not.toHaveBeenCalled();
    expect(screen.getByRole('img', { name: 'De gekozen foto' })).toBeTruthy();
  });
  it('de foto blijft hangen: de melding is binnen, en alleen de foto gaat opnieuw', async () => {
    m.stuurDefectFoto.mockRejectedValueOnce(GEEN_BEREIK).mockRejectedValueOnce(Object.assign(new Error('Te veel foto’s na elkaar.'), { status: 429 }));
    await start();
    vul();
    await kies();
    await meld();
    expect(screen.getByText('Je melding is binnen')).toBeTruthy();
    expect(screen.getByText(/Waarschijnlijk geen bereik/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Melden' })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    const opnieuw = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Opnieuw sturen' })); });
    await opnieuw();
    expect(screen.getByText('Te veel foto’s na elkaar.')).toBeTruthy();
    await opnieuw();
    expect(m.meldDefect).toHaveBeenCalledTimes(1);
    expect(m.stuurDefectFoto).toHaveBeenCalledTimes(3);
    expect(onGemeld.mock.calls).toEqual([[MELDING], [{ ...MELDING, foto: true }]]);
    expect(m.notify).toHaveBeenLastCalledWith('De foto staat bij je melding.', 'success');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('sluiten met een foto die niet mee kon vraagt niets: de melding is binnen', async () => {
    m.stuurDefectFoto.mockRejectedValue(GEEN_BEREIK);
    await start();
    vul();
    await kies();
    await meld();
    fireEvent.click(screen.getAllByRole('button', { name: 'Sluiten' }).at(-1)!);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Wijzigingen niet bewaren?')).toBeNull();
  });
  it('wie het venster sluit terwijl de foto onderweg is, hoort het alsnog', async () => {
    let mis: (e: unknown) => void = () => {};
    m.stuurDefectFoto.mockImplementationOnce(() => new Promise((_ok, nee) => { mis = nee; }));
    await start();
    vul();
    await kies();
    await meld();
    fireEvent.click(screen.getByRole('button', { name: /sluiten/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => { mis(GEEN_BEREIK); });
    const [actie, err, opnieuw] = m.meldSchrijffout.mock.calls[0];
    expect([actie, err]).toEqual(['De foto sturen', GEEN_BEREIK]);
    await act(async () => { opnieuw(); });
    expect(m.meldDefect).toHaveBeenCalledTimes(1);
    expect(m.notify).toHaveBeenLastCalledWith('De foto staat bij je melding.', 'success');
    expect(onGemeld).toHaveBeenLastCalledWith({ ...MELDING, foto: true });
  });
  it('een foto die niet lukt: gewone uitleg, en melden kan zonder', async () => {
    m.verkleinFoto.mockRejectedValue(new Error('HEIC'));
    await start();
    vul();
    await kies();
    expect(screen.getByRole('alert').textContent).toBe('Deze foto lukt niet. Kies een andere, of meld zonder foto.');
    await meld();
    expect(m.meldDefect).toHaveBeenCalledTimes(1);
    expect(m.stuurDefectFoto).not.toHaveBeenCalled();
  });
  it('tijdens het verkleinen wacht Melden, en weghalen haalt ze echt weg', async () => {
    let klaar: (b: typeof BEELD) => void = () => {};
    m.verkleinFoto.mockImplementationOnce(() => new Promise((ok) => { klaar = ok; }));
    await start();
    vul();
    await kies();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Melden' }).disabled).toBe(true);
    await act(async () => { klaar(BEELD); });
    fireEvent.click(screen.getByRole('button', { name: 'Weghalen' }));
    expect(document.activeElement).toBe(kiezer());
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1');
    await meld();
    expect(m.stuurDefectFoto).not.toHaveBeenCalled();
  });
});

describe('de tekst bewaren vóór de camera opent', () => {
  const bewaard = () => JSON.parse(data.get(DEFECT_CONCEPT_KEY) ?? 'null');
  it('pas bij het openen van de kiezer, en daarna loopt ze mee', async () => {
    await start();
    vul();
    expect(data.size).toBe(0);
    fireEvent.click(kiezer()!);
    expect(bewaard()).toMatchObject({ wie: '42', vehicleId: BUS, werktype: 'T', omschrijving: TEKST });
    fireEvent.change(tekstvak(), { target: { value: `${TEKST}, ook een deuk` } });
    expect(bewaard().omschrijving).toBe(`${TEKST}, ook een deuk`);
    // Nooit de foto zelf, en niets anders dan de tekst van de melding.
    await kies();
    expect(Object.keys(bewaard()).sort()).toEqual(['omschrijving', 'op', 'vehicleId', 'werktype', 'wie']);
  });
  it('herlaadt de app, dan staat de tekst er weer en blijft ze bewaard', async () => {
    bewaarConcept('42', { vehicleId: BUS2, werktype: 'C', omschrijving: TEKST });
    await start();
    expect(tekstvak().value).toBe(TEKST);
    expect(screen.getByRole<HTMLSelectElement>('combobox').value).toBe(BUS2);
    expect(screen.getByRole('button', { name: 'Carrosserie' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Je tekst van daarnet staat er nog. Een foto kies je opnieuw.')).toBeTruthy();
    expect(data.size).toBe(1);
  });
  it('wie daarna op hetzelfde toestel aanmeldt, krijgt ze niet', async () => {
    bewaarConcept('42', { vehicleId: BUS, werktype: 'C', omschrijving: TEKST });
    await start({ user: { ...IK, id: '43' } });
    expect(tekstvak().value).toBe('');
    expect(data.size).toBe(0);
  });
  it('gaat het venster voor een andere bus open, dan komt ze niet terug', async () => {
    bewaarConcept('42', { vehicleId: BUS, werktype: 'C', omschrijving: TEKST });
    await start({ vasteBusId: BUS2 });
    expect(tekstvak().value).toBe('');
  });
  it('na het melden is ze weg, ook als de foto niet mee kon', async () => {
    m.stuurDefectFoto.mockRejectedValue(GEEN_BEREIK);
    await start();
    vul();
    await kies();
    expect(data.size).toBe(1);
    await meld();
    expect(screen.getByText('Je melding is binnen')).toBeTruthy();
    expect(data.size).toBe(0);
  });
  it('lukt de melding niet, dan blijft ze bewaard', async () => {
    m.meldDefect.mockRejectedValue(GEEN_BEREIK);
    await start();
    vul();
    await kies();
    await meld();
    expect(bewaard().omschrijving).toBe(TEKST);
  });
  it('na annuleren is ze weg', async () => {
    await start();
    vul();
    fireEvent.click(kiezer()!);
    fireEvent.click(screen.getByRole('button', { name: 'Annuleren' }));
    expect(data.size).toBe(1);
    fireEvent.click(await screen.findByRole('button', { name: 'Niet bewaren' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(data.size).toBe(0);
  });
});
