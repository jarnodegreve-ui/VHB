import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { DatePicker } from '../components/DatePicker';
import { Periodekiezer } from '../components/Periodekiezer';
import type { Periode } from '../../shared/rapporten/periode';
import type { User } from '../types';

/**
 * Twee datums die elkaar begrenzen. Wie een periode naar later schuift en met Van begint, krijgt een fout over de oude
 * Tot en met. Schuift die daarna mee op, dan leest het veld zijn eigen tekst opnieuw: vroeger bleef de oude fout
 * staan, en hield ze de eerste klik op Opslaan tegen. Het hele verhaal in een formulier met Opslaan staat in
 * fouteDatum.test.tsx.
 */
vi.mock('../lib/api', () => ({
  apiJson: vi.fn(async (adres: string) => (adres === '/api/verlof/limieten' ? { standaard: 2, periodes: [] } : { dagen: [] })),
  apiFetch: vi.fn(async () => new Response('{}', { status: 200 })),
}));
import { LeaveManagementView } from './LeaveManagementView';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-11T10:00:00+01:00') });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

/** Typt en verlaat het veld, zoals een klik of Tab naar het volgende dat doet. */
const typ = (veld: HTMLElement, tekst: string) => {
  act(() => veld.focus());
  fireEvent.change(veld, { target: { value: tekst } });
  act(() => veld.blur());
};
const fouten = (waar: HTMLElement = document.body) => within(waar).queryAllByRole('alert').map((el) => el.textContent);

describe('het veld zelf', () => {
  type Stand = { waarde: string; min?: string; max?: string };
  let doorgegeven: string[];
  /** Zoals het scherm eromheen het doet: een andere grens, of meteen ook een andere datum. */
  let zet: (wat: Partial<Stand>) => void;
  function Scherm(begin: Stand) {
    const [s, setS] = useState(begin);
    zet = (wat) => act(() => setS((nu) => ({ ...nu, ...wat })));
    return <DatePicker aria-label="Datum" value={s.waarde} min={s.min} max={s.max} onChange={(waarde) => { doorgegeven.push(waarde); setS((nu) => ({ ...nu, waarde })); }} />;
  }
  const veld = () => screen.getByLabelText('Datum') as HTMLInputElement;
  beforeEach(() => { doorgegeven = []; });

  it.each([
    { hoe: 'naar later', begin: { waarde: '2027-02-08', max: '2027-02-12' }, tekst: '15/02/2027', fout: 'Uiterlijk 12/02/2027.', grens: { max: '2027-02-19' }, dag: '2027-02-15' },
    { hoe: 'naar vroeger', begin: { waarde: '2027-02-12', min: '2027-02-08' }, tekst: '05/02/2027', fout: 'Vroegst 08/02/2027.', grens: { min: '2027-02-01' }, dag: '2027-02-05' },
    { hoe: 'helemaal weg', begin: { waarde: '', max: '2027-02-12' }, tekst: '15022027', fout: 'Uiterlijk 12/02/2027.', grens: { max: undefined }, dag: '2027-02-15' },
  ])('de grens schuift $hoe en de getypte datum mag nu: ze gaat door, één keer', ({ begin, tekst, fout, grens, dag }) => {
    render(<Scherm {...begin} />);
    typ(veld(), tekst);
    expect(fouten()).toEqual([fout]);
    zet(grens);
    expect(doorgegeven).toEqual([dag]);
    expect(fouten()).toEqual([]);
    expect(veld().value).toBe(dag.split('-').reverse().join('/'));
    expect(veld().validity.valid).toBe(true);
    expect('datumFout' in veld().dataset).toBe(false);
  });

  it('mag ze nog altijd niet, dan noemt de fout de grens van nu', () => {
    render(<Scherm waarde="2027-02-08" max="2027-02-12" />);
    typ(veld(), '15/02/2027');
    zet({ max: '2027-02-14' });
    expect(fouten()).toEqual(['Uiterlijk 14/02/2027.']);
    expect(veld().value).toBe('15/02/2027');
    zet({ max: '2027-02-15' });
    expect(doorgegeven).toEqual(['2027-02-15']);
  });

  it('een dag die niet bestaat, blijft een fout', () => {
    render(<Scherm waarde="2027-02-08" max="2027-02-12" />);
    typ(veld(), '30/02/2027');
    zet({ max: '2027-03-31' });
    expect(fouten()).toEqual(['Die dag bestaat niet.']);
    expect(veld().value).toBe('30/02/2027');
    expect(doorgegeven).toEqual([]);
  });

  it('een veld zonder fout verandert niet, ook niet als zijn datum nu buiten de grens valt', () => {
    render(<Scherm waarde="2027-02-08" min="2027-02-01" max="2027-02-12" />);
    zet({ min: '2027-02-10' });
    zet({ min: undefined, max: '2027-02-05' });
    expect(veld().value).toBe('08/02/2027');
    expect(fouten()).toEqual([]);
    expect(doorgegeven).toEqual([]);
  });

  it('wie in het veld staat, wordt niet gestoord: pas bij het verlaten telt de grens van nu', () => {
    render(<Scherm waarde="2027-02-08" max="2027-02-12" />);
    act(() => veld().focus());
    fireEvent.change(veld(), { target: { value: '15/02/2027' } });
    fireEvent.keyDown(veld(), { key: 'Enter' });
    expect(fouten()).toEqual(['Uiterlijk 12/02/2027.']);
    zet({ max: '2027-02-19' });
    expect(fouten()).toEqual(['Uiterlijk 12/02/2027.']);
    expect(doorgegeven).toEqual([]);
    // Nog midden in een andere datum: niets leest mee.
    fireEvent.change(veld(), { target: { value: '16/0' } });
    zet({ max: '2027-02-20' });
    expect([veld().value, fouten(), doorgegeven]).toEqual(['16/0', [], []]);
    fireEvent.change(veld(), { target: { value: '16/02/2027' } });
    act(() => veld().blur());
    expect(doorgegeven).toEqual(['2027-02-16']);
  });

  it('zet het scherm er zelf een andere datum in (ander record, formulier leeg), dan vervalt wat er getypt stond', () => {
    render(<Scherm waarde="2027-02-08" max="2027-02-12" />);
    typ(veld(), '15/02/2027');
    zet({ waarde: '2027-03-01', max: '2027-03-31' });
    expect(veld().value).toBe('01/03/2027');
    expect(fouten()).toEqual([]);
    expect(doorgegeven).toEqual([]);
  });
});

describe('de periode van een rapport', () => {
  let periode: Periode;
  function Rapport() {
    const [waarde, setWaarde] = useState<Periode>({ van: '2027-01-01', tot: '2027-01-31' });
    periode = waarde;
    return <Periodekiezer waarde={waarde} onChange={setWaarde} vandaag="2027-01-11" />;
  }
  const veld = (naam: string) => screen.getByLabelText(naam) as HTMLInputElement;

  it('eerst Van naar later, dan Tot en met: de hele nieuwe periode telt', () => {
    render(<Rapport />);
    typ(veld('Van'), '01/03/2027');
    typ(veld('Tot en met'), '31/03/2027');
    expect(periode).toEqual({ van: '2027-03-01', tot: '2027-03-31' });
    expect(fouten()).toEqual([]);
  });

  it.each([
    { naam: 'Van', tekst: '15/02/2027', keuze: 'dit-kwartaal', wordt: { van: '2027-01-01', tot: '2027-03-31' } },
    { naam: 'Tot en met', tekst: '31/12/2026', keuze: 'vorige-maand', wordt: { van: '2026-12-01', tot: '2026-12-31' } },
  ])('een snelkeuze wint van wat er nog met een fout in $naam stond', ({ naam, tekst, keuze, wordt }) => {
    render(<Rapport />);
    typ(veld(naam), tekst);
    expect(fouten()).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('Periode'), { target: { value: keuze } });
    expect(periode).toEqual(wordt);
    expect([veld('Van').value, veld('Tot en met').value]).toEqual([wordt.van, wordt.tot].map((d) => d.split('-').reverse().join('/')));
    expect(fouten()).toEqual([]);
  });
});

describe('verlof aanvragen', () => {
  const ANNA = { id: 'c1', name: 'Anna Voorbeeld', employeeId: 'c1', role: 'chauffeur', isActive: true } as User;
  const venster = () => screen.getByRole('dialog');
  const veld = (naam: string) => within(venster()).getByLabelText(naam) as HTMLInputElement;
  const gekozen = () => [veld('Startdatum').dataset.datum, veld('Einddatum').dataset.datum];
  const open = async () => {
    await act(async () => { render(<LeaveManagementView user={ANNA} users={[ANNA]} leaveRequests={[]} onSave={() => true} onDecide={async () => true} />); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Verlof aanvragen' })); });
  };

  it('eerst Tot en met te vroeg, dan Van naar voren: allebei tellen', async () => {
    await open();
    typ(veld('Startdatum'), '22/02/2027');
    typ(veld('Einddatum'), '19/02/2027');
    expect(gekozen()).toEqual(['2027-02-22', undefined]);
    typ(veld('Startdatum'), '15/02/2027');
    expect(gekozen()).toEqual(['2027-02-15', '2027-02-19']);
    expect(fouten(venster())).toEqual([]);
  });

  it('kiest iemand daarna in de kalender, dan vervalt wat er nog met een fout stond: de eerste dag is het begin, de tweede het einde', async () => {
    const kies = (dag: string) => act(async () => { fireEvent.click(within(venster()).getByRole('gridcell', { name: new RegExp(`\\b${dag} feb 2027`) })); });
    await open();
    typ(veld('Startdatum'), '22/02/2027');
    typ(veld('Einddatum'), '19/02/2027');
    await kies('15');
    expect(gekozen()).toEqual(['2027-02-15', undefined]);
    expect([veld('Startdatum').value, veld('Einddatum').value]).toEqual(['15/02/2027', '']);
    await kies('26');
    expect(gekozen()).toEqual(['2027-02-15', '2027-02-26']);
    expect(fouten(venster())).toEqual([]);

    // Ook als de gekozen dag de datum is die er al stond.
    typ(veld('Startdatum'), '28/02/2027');
    expect(fouten(venster())).toEqual(['Uiterlijk 26/02/2027.']);
    await kies('15');
    expect(gekozen()).toEqual(['2027-02-15', undefined]);
    expect(veld('Startdatum').value).toBe('15/02/2027');
    expect(fouten(venster())).toEqual([]);
  });

  it('Periode wissen maakt allebei leeg, ook een datum die er nog met een fout stond', async () => {
    await open();
    typ(veld('Startdatum'), '22/02/2027');
    typ(veld('Einddatum'), '19/02/2027');
    await act(async () => { fireEvent.click(within(venster()).getByRole('button', { name: 'Periode wissen' })); });
    expect(gekozen()).toEqual([undefined, undefined]);
    expect([veld('Startdatum').value, veld('Einddatum').value]).toEqual(['', '']);
    expect(fouten(venster())).toEqual([]);
  });
});
