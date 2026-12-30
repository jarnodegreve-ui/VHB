import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RitbladUitslag } from '../lib/ritbladControle';

const { controleerMock } = vi.hoisted(() => ({ controleerMock: vi.fn() }));
vi.mock('../lib/ritbladControle', () => ({ controleerRitbladen: controleerMock }));

import RitbladControle from './RitbladControle';

const vergeleken = (extra: Partial<Extract<RitbladUitslag, { soort: 'vergeleken' }>> = {}): RitbladUitslag => ({
  soort: 'vergeleken', totaal: 66, gevonden: 66, zonder: [], vermeld: [], onleesbaar: [], overig: [], ...extra,
});
const nummers = (n: number) => Array.from({ length: n }, (_, i) => String(2101 + i));
/** Toont de kaart met deze uitslag van een net opgeladen bestand. */
const toon = async (uitslag: RitbladUitslag) => {
  controleerMock.mockResolvedValue(uitslag);
  render(<RitbladControle versieId="v-jan" datum="2027-01-01" bestand={new File(['x'], 'januari.pdf')} />);
  return screen.findByRole('status');
};

beforeEach(() => {
  controleerMock.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('RitbladControle', () => {
  it('start niet vanzelf zonder net opgeladen bestand; de knop leest wat bewaard is', async () => {
    controleerMock.mockResolvedValue(vergeleken());
    render(<RitbladControle versieId="v-jan" datum="2027-01-01" />);
    expect(controleerMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Bladen nakijken' }));
    expect((await screen.findByRole('status')).textContent).toBe('66 van 66 diensten hebben een blad.');
    expect(controleerMock.mock.calls[0][0]).toMatchObject({ versieId: 'v-jan', datum: '2027-01-01', bestand: undefined });
  });

  it('start vanzelf met het gekozen bestand; opnieuw nakijken leest daarna de bewaarde bundel', async () => {
    await toon(vergeleken({ gevonden: 64, zonder: ['2107', '2310'] }));
    expect(controleerMock.mock.calls[0][0].bestand.name).toBe('januari.pdf');
    expect(screen.getByRole('status').textContent).toBe('64 van 66 diensten hebben een blad.Zonder herkenbaar blad: 2107, 2310');
    fireEvent.click(screen.getByRole('button', { name: 'Opnieuw nakijken' }));
    await waitFor(() => expect(controleerMock).toHaveBeenCalledTimes(2));
    expect(controleerMock.mock.calls[1][0].bestand).toBeUndefined();
  });

  it('klapt een lange lijst in', async () => {
    await toon(vergeleken({ gevonden: 46, zonder: nummers(20) }));
    const knop = screen.getByRole('button', { name: '20 diensten zonder herkenbaar blad' });
    expect(knop.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(/2101, 2102/)).toBeNull();
    fireEvent.click(knop);
    expect(knop.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/2101, 2102.*2120/)).toBeTruthy();
  });

  it('noemt bladzijden die niet te lezen zijn apart, en dat een ontbrekende dienst dan niet zeker is', async () => {
    const tekst = (await toon(vergeleken({ gevonden: 65, zonder: ['2107'], onleesbaar: [3, 4] }))).textContent;
    expect(tekst).toContain('2 bladzijden niet te lezen (3, 4).');
    expect(tekst).toContain('dat is dus niet zeker');
  });

  it('niets ontbreekt: een onleesbare bladzijde maakt het niet onzeker', async () => {
    const tekst = (await toon(vergeleken({ onleesbaar: [12] }))).textContent;
    expect(tekst).toBe('66 van 66 diensten hebben een blad.1 bladzijde niet te lezen (12).');
  });

  it('toont een vermelding op andermans blad en een ander soort nummer apart', async () => {
    const tekst = (await toon(vergeleken({ vermeld: ['4511'], overig: ['EEK6'] }))).textContent;
    expect(tekst).toContain('Alleen genoemd op het blad van een andere dienst, kijk na: 4511');
    expect(tekst).toContain('Niet meegeteld, geen nummer van drie of vier cijfers: EEK6.');
  });

  it('geen enkel nummer herkend vraagt of dit het juiste bestand is, zonder lijst', async () => {
    const tekst = (await toon(vergeleken({ totaal: 2, gevonden: 0, zonder: ['2101', '2102'] }))).textContent;
    expect(tekst).toContain('0 van 2 diensten hebben een blad.');
    expect(tekst).toContain('Is dit het juiste bestand?');
    expect(tekst).not.toContain('2101');
  });

  it.each([[{ soort: 'geen-tekst' }, 'scan'], [{ soort: 'geen-diensten' }, 'geen diensten']] as [RitbladUitslag, string][])('%o is niet te controleren, zonder telling', async (uitslag, woord) => {
    const tekst = (await toon(uitslag)).textContent;
    expect(tekst).toContain('Niet te controleren.');
    expect(tekst).toContain(woord);
    expect(tekst).not.toMatch(/\d/);
  });

  it('een mislukte controle zegt dat, en dat de ritbladen bewaard zijn', async () => {
    controleerMock.mockRejectedValue(new Error('stuk'));
    render(<RitbladControle versieId={null} bestand={new File(['x'], 'a.pdf')} />);
    const tekst = (await screen.findByRole('status')).textContent;
    expect(tekst).toContain('De controle lukte niet.');
    expect(tekst).toContain('De ritbladen zijn bewaard.');
    expect(tekst).not.toMatch(/\d/);
  });

  it('is nooit rood: groen als alles er is, amber als er iets na te kijken is, anders blauw', async () => {
    const klasse = async (uitslag: RitbladUitslag) => { const c = (await toon(uitslag)).className; cleanup(); return c; };
    const klassen = [await klasse(vergeleken()), await klasse(vergeleken({ gevonden: 65, zonder: ['2107'] })), await klasse(vergeleken({ vermeld: ['4511'] })), await klasse({ soort: 'geen-tekst' })];
    expect(klassen.map((k) => k.match(/bg-(\w+)-/)?.[1])).toEqual(['emerald', 'amber', 'amber', 'blue']);
  });

  it('stopt met lezen als het scherm weggaat', () => {
    controleerMock.mockReturnValue(new Promise(() => {}));
    const { unmount } = render(<RitbladControle versieId="v-jan" bestand={new File(['x'], 'a.pdf')} />);
    const { signal } = controleerMock.mock.calls[0][0] as { signal: AbortSignal };
    expect(signal.aborted).toBe(false);
    unmount();
    expect(signal.aborted).toBe(true);
  });
});
