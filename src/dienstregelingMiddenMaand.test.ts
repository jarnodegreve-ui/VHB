// @vitest-environment node
import { expect, it } from 'vitest';
import { bordVanDag } from '../api/_lib/codeDienst';

it('het maandbord wisselt op 14 november van dienstregeling, ook binnen dezelfde maand', () => {
  const oud = [{ serviceNumber: '71' }];
  const nieuw = [{ serviceNumber: '82' }, { serviceNumber: 'K4' }];
  const bord = (dag: string) => bordVanDag(dag, {
    services: oud, codes: [{ code: 'K4', category: 'service' }],
    versies: [
      { id: 'oud', geldigVanaf: '2026-01-01', services: oud },
      { id: 'nieuw', geldigVanaf: '2026-11-14', services: nieuw },
    ],
    users: [], rows: [], leave: [], swaps: [],
  });
  const ervoor = bord('2026-11-13');
  expect(ervoor.isBekend('71')).toBe(true);
  expect(ervoor.isBekend('82')).toBe(false);
  expect(ervoor.isCodeDienst('K4')).toBe(true);
  for (const datum of ['2026-11-14', '2026-11-15']) {
    const vanaf = bord(datum);
    expect(vanaf.isBekend('71')).toBe(false);
    expect(vanaf.isBekend('82')).toBe(true);
    expect(vanaf.isCodeDienst('K4')).toBe(false);
  }
});
