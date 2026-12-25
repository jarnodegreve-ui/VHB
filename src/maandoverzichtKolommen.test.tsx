import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { berekenMaandoverzicht, bouwMaandoverzichtAoa } from '../api/_lib/maandoverzicht';
import { PLANNING_RAPPORTEN } from '../shared/rapporten/definities/planning';
import MaandoverzichtTabel from './components/maandplanning/MaandoverzichtTabel';
import { OVERZICHT_KOLOMMEN } from './lib/maandoverzicht';

afterEach(cleanup);

it('het venster, Excel en het rapport volgen alle kolommen van de maandtelling', () => {
  // Verschillende aantallen maken ook twee verwisselde cellen zichtbaar.
  const dagen = Array.from({ length: 21 }, (_, i) => `2026-07-${String(i + 1).padStart(2, '0')}`);
  const cellen = (codes: string) => Object.fromEntries([...codes].map((code, i) =>
    [dagen[i], { code: code === 'Z' ? 'ZIEK' : code, kind: 'service' }]));
  const invoer: Parameters<typeof berekenMaandoverzicht> = [
    dagen, [{ id: 'a', name: 'Proef A' }, { id: 'b', name: 'Proef B' }],
    { a: cellen('TWWZZZBBBBVVVVVXXXXXX'), b: cellen('TWZBVX') },
    [{ serviceNumber: 'T', startTime: '06:00', endTime: '13:05' }],
    [{ code: 'W', countsAsShift: true }, { code: 'B', isPaidAbsence: true }, { code: 'V', isDayOff: true }],
  ];
  const telling = berekenMaandoverzicht(...invoer);
  const excel = bouwMaandoverzichtAoa('2026-07', ...invoer);
  const rapport = PLANNING_RAPPORTEN.find(r => r.id === 'overzicht-per-chauffeur')!;
  const { container } = render(<MaandoverzichtTabel year={2026} monthIndex={6}
    overzicht={{ ...telling, dagen: dagen.length }} sort={{ kolom: 'naam', richting: 1 }} sorteer={() => {}} />);
  const tabel = container.querySelector('table')!;
  const tekst = (rij: HTMLTableRowElement) => Array.from(rij.cells, c => c.textContent?.trim());

  // De naam staat in de rij, Sectie alleen in het rapport. Overig staat in het venster achteraan.
  const sleutels = Object.keys(telling.rijen[0]).filter(k => k !== 'driverId').sort();
  const venster = [...OVERZICHT_KOLOMMEN.map(([id]) => id), 'overig'];
  const blad = ['naam', 'diensten', 'minuten', 'anderWerk', 'ziek', 'betaald', 'vrij', 'overig', 'dagen'];
  // Eerst rechtstreeks vergelijken, ook als het voorbeeld hieronder nog moet worden bijgewerkt.
  expect.soft([...venster].sort(), 'Kolommen van het venster').toEqual(sleutels);
  expect.soft(tabel.tHead!.rows[0].cells, 'Koppen van het venster').toHaveLength(sleutels.length);
  expect.soft(excel[3], 'Koppen van Excel').toHaveLength(sleutels.length);
  expect.soft(rapport.kolommen.map(k => k.id).filter(k => k !== 'sectie').sort(), 'Kolommen van het rapport').toEqual(sleutels);
  expect([...blad].sort(), 'Volgorde in het voorbeeld voor Excel').toEqual(sleutels);
  const totalen = Object.keys(telling.totaal).sort();
  expect(totalen).toEqual(sleutels.filter(k => k !== 'naam'));
  expect(rapport.kolommen.filter(k => k.totaal).map(k => k.id).sort()).toEqual(totalen);

  expect(excel[3]).toEqual(['chauffeur', 'diensten', 'uren diensten', 'ander werk', 'ziek', 'betaalde afwezigheid', 'vrij', 'overig', 'dagen ingepland']);
  expect(tekst(tabel.tHead!.rows[0])).toEqual(['Chauffeur', 'Diensten', 'Uren', 'Ander werk', 'Ziek', 'Betaald afw.', 'Vrij', 'Dagen', 'Overig']);
  const verwacht = [
    ['Proef A', '1', '7:05', '2', '3', '4', '5', '21', 'X×6'],
    ['Proef B', '1', '7:05', '1', '1', '1', '1', '6', 'X×1'],
  ];
  expect(Array.from(tabel.tBodies[0].rows, tekst)).toEqual(verwacht);
  verwacht.forEach((rij, i) => {
    expect(excel[i + 4].map(String)).toEqual(blad.map(k => rij[venster.indexOf(k)]));
  });
  expect(excel.at(-1)).toEqual(['totaal', 2, '14:10', 3, 4, 5, 6, 7, 27]);
  // Alleen de getoonde totalen controleren. Overig heeft in het venster geen som.
  expect(tekst(tabel.tFoot!.rows[0]).slice(0, 8)).toEqual(['Totaal', '2', '14:10', '3', '4', '5', '6', '27']);
});
