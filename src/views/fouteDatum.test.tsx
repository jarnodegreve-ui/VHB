import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { PrintMaandrooster } from '../components/planningbeheer/PrintMaandrooster';
import { VerlofFeestdagenModal } from '../components/VerlofFeestdagenModal';
import { saveCoverageConfig } from '../lib/coverage';
import type { User } from '../types';
import { CoverageView } from './CoverageView';

/**
 * Een datumveld met een onbestaande getypte datum geeft niets door: in de staat
 * blijft de vorige datum staan. Een knop buiten een `Formulier` bewaarde, voegde
 * toe of drukte dan stil die vorige datum. Hier: er gebeurt niets en de focus
 * gaat naar dat veld. De proeven typen en verlaten het veld zoals een mens, ze
 * zetten de fout nooit zelf. Dat een dichte sectie eerst moet openklappen vóór
 * ze de focus aanneemt, meet alleen een echte browser: e2e/datumveld-fout.spec.ts.
 */

const CONFIG = {
  services: ['9101', '9102'],
  dayTypes: [{ name: 'schooldag', services: ['9101'] }, { name: 'vakantie', services: ['9102'] }],
  weekdays: ['', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', ''],
  weekdayPeriods: [{ vanaf: '2027-01-04', weekdays: ['', 'vakantie', 'vakantie', 'vakantie', 'vakantie', 'vakantie', ''] }],
  overrides: [{ from: '2027-02-08', to: '2027-02-12', dayType: 'vakantie' }],
};
vi.mock('../lib/coverage', () => ({
  fetchCoverageConfig: vi.fn(async () => structuredClone(CONFIG)),
  fetchCoverageGaps: vi.fn(async () => ({ from: '', to: '', days: [] })),
  fetchExpectationCheck: vi.fn(async () => ({ from: '', to: '', dagen: 0, afwijkingen: [] })),
  fetchExpectationVoorstel: vi.fn(),
  saveCoverageConfig: vi.fn(async () => ({ success: true })),
}));
vi.mock('../lib/availability', () => ({ fetchAvailability: vi.fn(async () => ({ drivers: [], days: [] })) }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-11T10:00:00+01:00') });
  vi.mocked(saveCoverageConfig).mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Typt en verlaat het veld, zoals een klik op een knop ernaast dat doet. */
const typ = (veld: HTMLElement, tekst: string) => {
  act(() => veld.focus());
  fireEvent.change(veld, { target: { value: tekst } });
  act(() => veld.blur());
};
const knop = (naam: string | RegExp) => screen.getByRole('button', { name: naam });

describe('Openstaande diensten, Instellen: een foute datum houdt Opslaan tegen', () => {
  const kop = (naam: RegExp) => screen.getAllByRole('button', { name: naam, hidden: true }).find((b) => b.hasAttribute('aria-expanded'))!;
  const UITZONDERINGEN = /^Uitzonderingen/;
  const WEEKDAGEN = /^Standaard per weekdag/;

  async function open(sectie: RegExp) {
    render(<CoverageView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Instellen' }));
    await waitFor(() => expect(kop(sectie)).toBeTruthy(), { timeout: 10_000 });
    fireEvent.click(kop(sectie));
  }
  /** Opslaan, en wachten tot de focus verzet is (een tik later) of de save vertrokken is. */
  const slaOp = async () => {
    fireEvent.click(knop('Opslaan'));
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  };
  const bewaard = () => vi.mocked(saveCoverageConfig).mock.calls.at(-1)?.[0];

  it.each([
    ['Van', UITZONDERINGEN, '30/02/2027', 'Die dag bestaat niet.', '09/02/2027', () => bewaard()?.overrides[0].from, '2027-02-09'],
    ['Tot en met', UITZONDERINGEN, '30/02/2027', 'Die dag bestaat niet.', '11/02/2027', () => bewaard()?.overrides[0].to, '2027-02-11'],
    ['Ingangsdatum van deze weekdag-toewijzing', WEEKDAGEN, '31/04/2027', 'Die dag bestaat niet.', '12/04/2027', () => bewaard()?.weekdayPeriods?.[0].vanaf, '2027-04-12'],
  ] as const)('%s', async (naam, sectie, fout, reden, goed, lees, iso) => {
    await open(sectie);
    const veld = screen.getByLabelText(naam);
    typ(veld, fout);
    expect(screen.getByText(reden)).toBeTruthy();
    await slaOp();
    expect(saveCoverageConfig).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(veld);

    typ(veld, goed);
    await slaOp();
    expect(saveCoverageConfig).toHaveBeenCalledTimes(1);
    expect(lees()).toBe(iso);
  });

  it.each([
    ['Tot en met', UITZONDERINGEN, WEEKDAGEN],
    ['Ingangsdatum van deze weekdag-toewijzing', WEEKDAGEN, UITZONDERINGEN],
  ] as const)('%s, de sectie intussen dichtgeklapt: alleen die sectie gaat weer open', async (naam, sectie, andere) => {
    await open(sectie);
    const veld = screen.getByLabelText(naam);
    typ(veld, '30/02/2027');
    fireEvent.click(kop(sectie));
    expect(kop(sectie).getAttribute('aria-expanded')).toBe('false');
    await slaOp();
    expect(saveCoverageConfig).not.toHaveBeenCalled();
    expect(kop(sectie).getAttribute('aria-expanded')).toBe('true');
    expect(kop(andere).getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(veld);
  });

  it('staat er ook een rij half ingevuld, dan gaat de focus eerst naar de foute datum', async () => {
    await open(UITZONDERINGEN);
    fireEvent.click(knop('Dag-type'));
    fireEvent.click(knop('9102'));
    await slaOp();
    expect(screen.getByText(/^Onvolledig, nog nodig: een naam/)).toBeTruthy();

    const veld = screen.getByLabelText('Van');
    typ(veld, '30/02/2027');
    await slaOp();
    expect(saveCoverageConfig).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(veld);
  });

  it('niemand zit vast: de rij weg, of een volledig lege rij, en Opslaan gaat door', async () => {
    await open(UITZONDERINGEN);
    fireEvent.click(knop('Uitzondering'));
    typ(screen.getAllByLabelText('Van').at(-1)!, '30/02/2027');
    await slaOp();
    expect(saveCoverageConfig).not.toHaveBeenCalled();

    fireEvent.click(screen.getAllByRole('button', { name: 'Uitzondering verwijderen' }).at(-1)!);
    await slaOp();
    expect(saveCoverageConfig).toHaveBeenCalledTimes(1);
    expect(bewaard()?.overrides).toEqual(CONFIG.overrides);

    // Een foute datum leegmaken laat een lege rij over, en die valt weg zoals altijd.
    fireEvent.click(knop('Uitzondering'));
    const veld = screen.getAllByLabelText('Van').at(-1)!;
    typ(veld, '30/02/2027');
    typ(veld, '');
    await slaOp();
    expect(saveCoverageConfig).toHaveBeenCalledTimes(2);
    expect(bewaard()?.overrides).toEqual(CONFIG.overrides);
  });

  it('een periode naar later, te beginnen met Van: schuift Tot en met mee op, dan volstaat één keer Opslaan', async () => {
    await open(UITZONDERINGEN);
    typ(screen.getByLabelText('Van'), '15/02/2027');
    expect(screen.getByText('Uiterlijk 12/02/2027.')).toBeTruthy();
    typ(screen.getByLabelText('Tot en met'), '19/02/2027');
    expect(screen.queryByText('Uiterlijk 12/02/2027.')).toBeNull();
    await slaOp();
    expect(saveCoverageConfig).toHaveBeenCalledTimes(1);
    expect(bewaard()?.overrides).toEqual([{ from: '2027-02-15', to: '2027-02-19', dayType: 'vakantie' }]);
  });

  it('eindigt de periode nog altijd vóór ze begint, dan bewaart er niets', async () => {
    await open(UITZONDERINGEN);
    typ(screen.getByLabelText('Van'), '15/02/2027');
    typ(screen.getByLabelText('Tot en met'), '14/02/2027');
    await slaOp();
    expect(saveCoverageConfig).not.toHaveBeenCalled();
    expect(screen.getByText('Uiterlijk 14/02/2027.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Van'));
  });
});

describe('extra vrije dagen, Toevoegen: een foute datum voegt niet de vorige toe', () => {
  it('niets erbij, de focus op de datum en alleen haar eigen fout; verbeterd gaat de getypte dag mee', async () => {
    render(<VerlofFeestdagenModal open onClose={() => {}} extra={[]} onSaved={() => {}} />);
    const venster = within(screen.getByRole('dialog'));
    const datum = venster.getByLabelText('Datum') as HTMLInputElement;
    await waitFor(() => expect(datum.disabled).toBe(false));
    typ(datum, '14/05/2027');
    typ(venster.getByLabelText('Naam'), 'Brugdag');
    typ(datum, '31/05/2027');
    typ(datum, '31/06/2027');
    fireEvent.click(venster.getByRole('button', { name: 'Toevoegen' }));
    expect(venster.getByText('Nog geen extra vrije dagen in 2027.')).toBeTruthy();
    expect(document.activeElement).toBe(datum);
    expect(venster.getByText('Die dag bestaat niet.')).toBeTruthy();
    expect(venster.queryByText('Kies een datum.')).toBeNull();

    typ(datum, '07/05/2027');
    fireEvent.click(venster.getByRole('button', { name: 'Toevoegen' }));
    expect(venster.getAllByRole('button', { name: 'Brugdag verwijderen' })).toHaveLength(1);
    expect(venster.getByText('vr 7 mei')).toBeTruthy();
  });
});

describe('print maandrooster: een foute maand drukt niet de vorige af', () => {
  it('er opent niets en de focus gaat naar de maand; verbeterd opent de getypte maand', () => {
    const geopend: string[] = [];
    vi.stubGlobal('open', (url: string) => { geopend.push(String(url)); return {} as Window; });
    render(<PrintMaandrooster users={[{ id: '9', name: 'Anna Voorbeeld', isActive: true } as User]} />);
    fireEvent.change(screen.getByLabelText('Chauffeur'), { target: { value: '9' } });
    const maand = screen.getByLabelText('Maand');
    typ(maand, '13/2027');
    fireEvent.click(knop('Open print-weergave'));
    expect(geopend).toEqual([]);
    expect(document.activeElement).toBe(maand);
    expect(screen.getByText('Die maand bestaat niet.')).toBeTruthy();

    typ(maand, '03/2027');
    fireEvent.click(knop('Open print-weergave'));
    expect(geopend).toHaveLength(1);
    expect(geopend[0]).toContain('print-month=2027-03');
  });
});
