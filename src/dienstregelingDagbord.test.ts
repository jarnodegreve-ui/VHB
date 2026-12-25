// @vitest-environment node
import { expect, it } from 'vitest';
import { bordVanDag } from '../api/_lib/codeDienst';

const oud = [{ serviceNumber: '71', startTime: '06:00', endTime: '12:00' }];
const nieuw = [{ serviceNumber: '82', startTime: '13:00', endTime: '18:00' }, { serviceNumber: 'K4' }];
const versies = [
  { id: 'oud', geldigVanaf: '2026-01-01', services: oud },
  { id: 'nieuw', geldigVanaf: '2027-01-01', services: nieuw },
];

it.each([
  ['2026-12-31', '71', '82', '06:00', true],
  ['2027-01-01', '82', '71', '13:00', false],
  ['2027-01-02', '82', '71', '13:00', false],
] as const)('het bord kent de diensten van %s, ook met de lijst van een andere dag', (datum, geldig, vervallen, begin, alleenCode) => {
  const bord = bordVanDag(datum, {
    users: [{ id: 'a', name: 'Proef A', role: 'chauffeur' }],
    rows: [{ source_date: datum, assignments: { 'Proef A': geldig } }],
    services: alleenCode ? nieuw : oud, versies,
    codes: [{ code: 'K4', category: 'service' }], leave: [], swaps: [],
  });
  expect(bord.isBekend(geldig)).toBe(true);
  expect(bord.isBekend(vervallen)).toBe(false);
  expect(bord.celVan('a')).toMatchObject({ kind: 'service', code: geldig, segments: [expect.stringContaining(begin)] });
  // K4 is altijd bekend. Pas vanaf januari staat hij ook in het dienstoverzicht.
  expect(bord.isBekend('K4')).toBe(true);
  expect(bord.isCodeDienst('K4')).toBe(alleenCode);
  expect(bord.bronLeeg).toBeNull();
});

it('een lege nieuwe dienstregeling valt niet terug op de gevulde lijst van december', () => {
  const bord = bordVanDag('2027-01-01', {
    users: [], rows: [], services: oud, versies: [versies[0], { ...versies[1], services: [] }],
    codes: [{ code: 'K4', category: 'service' }], leave: [], swaps: [],
  });
  expect(bord.bronLeeg).toBe('dienstoverzicht');
  expect(bord.isBekend('71')).toBe(false);
});
