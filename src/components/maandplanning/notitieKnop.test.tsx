import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const apiFetch = vi.hoisted(() => vi.fn());
const notify = vi.hoisted(() => vi.fn());
const meldSchrijffout = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api', async (importOriginal) => ({ ...await importOriginal<typeof import('../../lib/api')>(), apiFetch }));
vi.mock('../../lib/ui', async (importOriginal) => ({ ...await importOriginal<typeof import('../../lib/ui')>(), notify }));
vi.mock('../../lib/fouten', async (importOriginal) => ({ ...await importOriginal<typeof import('../../lib/fouten')>(), meldSchrijffout }));

import type { MonthCell } from '../../lib/monthPlanning';
import type { Cellen } from '../../lib/maandplanning';
import { CelDetailModal } from './CelDetailModal';
import { useCelDetail } from './useCelDetail';
import { useDienstwissel } from './useDienstwissel';

/**
 * De knop onder de notitie staat alleen aan als er iets te bewaren is. Bij het
 * openen van een cel kan hij precies onder de muis of de vinger komen te
 * liggen, en een tweede klik drukte hem dan mee in: dezelfde notitie werd
 * opnieuw bewaard (met een nieuwe melding voor de chauffeur), of er werd er een
 * "verwijderd" die er nooit was. De klik en de tik zelf staan in
 * e2e/maandplanning-weergave.spec.ts.
 */
const DAG = '2026-10-15';
const dienst: MonthCell = { code: '2101', kind: 'service', label: 'Dienst 2101', segments: ['05:30 - 13:45'] };
const anna = { id: '7', name: 'Anna Voorbeeld' };
const drivers = [anna];
const cells: Cellen = { '7': { [DAG]: dienst } };
const antwoord = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

function Venster() {
  const cel = useCelDetail({ monthFrom: '2026-10-01', monthTo: '2026-10-31' });
  const wissel = useDienstwissel({ selected: cel.selected, sluit: cel.sluit, drivers, cells, herlaad: () => undefined });
  return (
    <>
      {/* rauw: testharnas */}
      <button type="button" onClick={() => cel.open(anna, DAG, dienst)}>Open cel</button>
      <CelDetailModal
        cel={{ ...cel, vuil: cel.notitieGewijzigd, canEditNotes: true }}
        wissel={{ ...wissel, isAdmin: false, drivers, cells, werkdagenPerChauffeur: new Map() }}
      />
    </>
  );
}

/** Opent de cel, met wat de server over de notities zei. */
const open = async (notities: unknown) => {
  apiFetch.mockResolvedValueOnce(notities);
  render(<Venster />);
  await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button', { name: 'Open cel' }));
  await screen.findByRole('heading', { name: 'Anna Voorbeeld' });
};
const zonder = antwoord([]);
const met = antwoord([{ driverId: 7, date: DAG, note: 'Neem bus 412' }]);

const knop = () => screen.getByRole('button', { name: /^Notitie (opslaan|verwijderen)$/ }) as HTMLButtonElement;
const stand = () => `${knop().textContent?.trim()}: ${knop().disabled ? 'uit' : 'aan'}`;
const veld = () => screen.getByLabelText('Notitie voor de chauffeur') as HTMLTextAreaElement;
const typ = (tekst: string) => fireEvent.change(veld(), { target: { value: tekst } });
/** De notities die naar de server vertrokken. */
const bewaard = () => apiFetch.mock.calls.filter(([, opties]) => opties?.method === 'PUT').map(([, opties]) => JSON.parse(opties.body).note);
const dicht = () => waitFor(() => expect(screen.queryAllByRole('dialog')).toHaveLength(0));

beforeEach(() => { apiFetch.mockReset(); notify.mockClear(); meldSchrijffout.mockClear(); });
afterEach(() => { cleanup(); });

describe('de knop onder de notitie', () => {
  it.each([
    ['zonder notitie', zonder, ''],
    ['met een notitie', met, 'Neem bus 412'],
  ])('bij het openen staat hij uit en bewaart een klik niets, %s', async (_wat, notities, tekst) => {
    await open(notities);
    expect(veld().value).toBe(tekst);
    expect(stand()).toBe('Notitie opslaan: uit');
    fireEvent.click(knop());
    expect(bewaard()).toEqual([]);
  });

  it('typen zet hem aan, de oude tekst terugzetten weer uit; spaties ervoor of erna tellen niet, zoals op de server', async () => {
    await open(met);
    const standen = ['Neem bus 413', 'Neem bus 412', '  Neem bus 412 ', 'Neem bus 412, eerst tanken'].map((tekst) => { typ(tekst); return stand(); });
    expect(standen).toEqual(['Notitie opslaan: aan', 'Notitie opslaan: uit', 'Notitie opslaan: uit', 'Notitie opslaan: aan']);
  });

  it('zonder notitie zijn alleen spaties niets om te bewaren; een tekst wel, en die vertrekt één keer', async () => {
    await open(zonder);
    typ('   ');
    expect(stand()).toBe('Notitie opslaan: uit');
    typ('Eerst tanken');
    expect(stand()).toBe('Notitie opslaan: aan');
    apiFetch.mockResolvedValueOnce(antwoord({}));
    fireEvent.click(knop());
    await dicht();
    expect(bewaard()).toEqual(['Eerst tanken']);
  });

  it('een bestaande notitie leegmaken geeft Notitie verwijderen, en die werkt', async () => {
    await open(met);
    typ('');
    expect(stand()).toBe('Notitie verwijderen: aan');
    apiFetch.mockResolvedValueOnce(antwoord({}));
    fireEvent.click(knop());
    await dicht();
    expect(bewaard()).toEqual(['']);
    expect(notify).toHaveBeenCalledWith('Notitie verwijderd.', 'success');
  });

  it.each([
    ['met de knop zelf', () => { fireEvent.click(knop()); }],
    ['met de knop in de melding', () => { meldSchrijffout.mock.calls[0][2](); }],
  ])('na een mislukte opslag lukt bewaren opnieuw, %s', async (_hoe, opnieuw) => {
    await open(met);
    typ('Eerst tanken');
    apiFetch.mockResolvedValueOnce(antwoord({ error: 'weg' }, 500));
    fireEvent.click(knop());
    await waitFor(() => expect(meldSchrijffout).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(stand()).toBe('Notitie opslaan: aan'));
    apiFetch.mockResolvedValueOnce(antwoord({}));
    act(opnieuw);
    await dicht();
    expect(bewaard()).toEqual(['Eerst tanken', 'Eerst tanken']);
  });

  it('zonder geladen notities blijft hij uit, ook met een tekst in het veld', async () => {
    await open(antwoord({ error: 'weg' }, 500));
    typ('Eerst tanken');
    expect(veld().value).toBe('Eerst tanken');
    expect([veld().disabled, stand()]).toEqual([true, 'Notitie opslaan: uit']);
    fireEvent.click(knop());
    expect(bewaard()).toEqual([]);
  });

  // Dezelfde vraag als de knop: is er iets gewijzigd?
  it.each([
    ['een andere tekst: sluiten vraagt eerst iets', 'Eerst tanken', true],
    ['alleen een spatie erbij: sluiten sluit', 'Neem bus 412 ', false],
  ])('%s', async (_wat, tekst, vraagt) => {
    await open(met);
    typ(tekst);
    expect(knop().disabled).toBe(!vraagt);
    fireEvent.click(screen.getByRole('button', { name: 'Sluiten' }));
    if (vraagt) await screen.findByRole('dialog', { name: 'Wijzigingen niet bewaren?' });
    else await dicht();
  });
});
