import { describe, expect, it } from 'vitest';
import { maakWerkRapport, rekenWerk, type WerkKeuze } from '../shared/werkTelling';

/**
 * De rekenkern van Werkprestaties › Statistiek: wat het scherm toont, uit de
 * telling die de server geeft. Alles is verzonnen.
 */
type Rij = [datum: string, bus: number | null, wie: string, soort: string, uren: number];
const werk = ([datum, bus, wie, werkcode, werkuren]: Rij) => ({
  datum, werkcode, werkuren, mecanicienId: wie, vehicleId: bus === null ? null : `v${bus}`, busnr: bus === null ? null : `9900${bus}`, kortNr: bus,
});
const NAAM: Record<string, string> = { a: 'Technieker A', b: 'Technieker B' };
const rapport = (vandaag: string, dit: Rij[], vorig: Rij[] = [], jaar = 2026) =>
  maakWerkRapport({ jaar, vandaag, dit: dit.map(werk), vorig: vorig.map(werk), naamVan: (id) => NAAM[id] });
const reken = (vandaag: string, dit: Rij[], vorig: Rij[] = [], keuze: WerkKeuze = {}, jaar = 2026) => rekenWerk(rapport(vandaag, dit, vorig, jaar).telling, keuze);

const DIT: Rij[] = [
  ['2026-01-05', 21, 'a', 'H', 4], ['2026-01-20', 21, 'b', 'O', 1.5], ['2026-03-02', 14, 'a', 'H', 2],
  ['2026-05-04', 21, 'a', 'H', 3], ['2026-05-04', 21, 'a', 'Kb', 0.5], ['2026-05-10', null, 'b', 'A', 2.25],
  ['2026-06-15', 14, 'b', 'H', 1],
];
const VORIG: Rij[] = [
  ['2025-01-05', 21, 'a', 'H', 2], ['2025-05-04', 14, 'b', 'H', 6], ['2025-06-15', 21, 'a', 'H', 1],
  ['2025-06-16', 21, 'a', 'H', 10], ['2025-11-03', 33, 'a', 'O', 20],
];

describe('de vergelijking met vorig jaar', () => {
  it('een lopend jaar vergelijkt tot en met dezelfde dag, een voorbij jaar met het hele jaar', () => {
    expect(reken('2026-06-15', DIT, VORIG)).toMatchObject({ uren: 14.25, toen: 9 });
    expect(reken('2026-06-16', DIT, VORIG)).toMatchObject({ uren: 14.25, toen: 19 });
    expect(reken('2027-01-01', DIT, VORIG)).toMatchObject({ uren: 14.25, toen: 39 });
  });

  it('de grens geldt ook na een filter, en in het vorige jaar per bus', () => {
    expect(reken('2026-06-15', DIT, VORIG, { bus: 'v21' })).toMatchObject({ uren: 9, toen: 3 });
    expect(reken('2026-06-15', DIT, VORIG, { maand: 5 })).toMatchObject({ uren: 1, toen: 1 });
    expect(reken('2026-06-15', DIT, VORIG).bussen.map((b) => [b.label, b.uren, b.toen])).toEqual([['Bus 21', 9, 3], ['Bus 14', 3, 6]]);
    // De maanden van vorig jaar staan er wel volledig: juni telt daar ook de dag na de grens.
    expect(reken('2026-06-15', DIT, VORIG).maandenToen).toEqual([2, 0, 0, 0, 6, 11, 0, 0, 0, 0, 20, 0]);
  });

  it('werk met een datum na vandaag telt nergens mee, en staat apart: samen is het weer het hele jaar', () => {
    const r = rapport('2026-06-15', [...DIT, ['2026-06-20', 21, 'a', 'H', 5]], VORIG);
    const uit = rekenWerk(r.telling, { bus: 'v21' });
    expect([uit.uren, uit.toen, uit.maanden[5], uit.bussen[0].uren, uit.naVandaag]).toEqual([9, 3, 0, 9, { uren: 5, aantal: 1 }]);
    expect(uit.laatste).toEqual({ maand: 4, dag: 4, soorten: ['H', 'Kb'] });
    const alles = rekenWerk(r.telling, {});
    expect([alles.uren + alles.naVandaag.uren, alles.aantal + alles.naVandaag.aantal]).toEqual([r.totaalUren, r.aantal]);
    // Is het jaar voorbij, dan telt alles gewoon mee.
    expect(rekenWerk(rapport('2027-01-02', [...DIT, ['2026-06-20', 21, 'a', 'H', 5]], VORIG).telling, {})).toMatchObject({ uren: 19.25, naVandaag: { uren: 0, aantal: 0 } });
  });

  it('een bus waaraan alleen vorig jaar gewerkt is, staat onderaan; pas als die dag er dit jaar ook was', () => {
    expect(reken('2026-10-31', DIT, VORIG).bussen.map((b) => b.id)).toEqual(['v21', 'v14']);
    const uit = reken('2026-11-03', DIT, VORIG).bussen;
    expect(uit.map((b) => [b.id, b.uren, b.toen])).toEqual([['v21', 9, 13], ['v14', 3, 6], ['v33', 0, 20]]);
    expect(uit.reduce((n, b) => n + b.toen, 0)).toBe(reken('2026-11-03', DIT, VORIG).toen);
  });

  it('een gekozen maand die nog moet komen, toont vorig jaar met die hele maand; de lopende maand niet', () => {
    const uit = reken('2026-10-31', DIT, VORIG, { maand: 10 });
    expect([uit.uren, uit.toen, uit.bussen.map((b) => [b.id, b.uren, b.toen])]).toEqual([0, 20, [['v33', 0, 20]]]);
    expect(reken('2026-11-02', DIT, VORIG, { maand: 10 })).toMatchObject({ uren: 0, toen: 0, bussen: [] });
  });

  it('29 februari: een schrikkeljaar vergelijkt met heel februari, en omgekeerd telt 29 februari pas vanaf 1 maart', () => {
    const schrikkel: Rij[] = [['2028-02-28', 21, 'a', 'H', 1], ['2028-02-29', 21, 'a', 'H', 2]];
    const gewoon: Rij[] = [['2027-02-28', 21, 'a', 'H', 4], ['2027-03-01', 21, 'a', 'H', 8]];
    expect(reken('2028-02-29', schrikkel, gewoon, {}, 2028)).toMatchObject({ uren: 3, toen: 4 });
    const erna: Rij[] = [['2029-02-28', 21, 'a', 'H', 16]];
    expect(reken('2029-02-28', erna, schrikkel, {}, 2029)).toMatchObject({ uren: 16, toen: 1 });
    expect(reken('2029-03-01', erna, schrikkel, {}, 2029)).toMatchObject({ uren: 16, toen: 3 });
  });
});

describe('filteren', () => {
  it('zonder keuze is de som die van het rapport, langs elke kant geteld', () => {
    const r = rapport('2026-06-15', DIT, VORIG);
    const uit = rekenWerk(r.telling, {});
    const som = (l: number[]) => l.reduce((a, b) => a + b, 0);
    expect([uit.uren, uit.aantal]).toEqual([r.totaalUren, r.aantal]);
    expect([som(uit.maanden), som(uit.techniekers.map((x) => x.uren)), som(uit.soorten.map((x) => x.uren)), som(uit.bussen.map((x) => x.uren)) + uit.zonderBus]).toEqual([14.25, 14.25, 14.25, 14.25]);
    expect(uit.zonderBus).toBe(2.25);
  });

  it('een keuze filtert de rest, niet de eigen lijst', () => {
    const uit = reken('2026-06-15', DIT, VORIG, { bus: 'v21' });
    expect([uit.uren, uit.aantal, uit.zonderBus]).toEqual([9, 4, 0]);
    expect(uit.maanden).toEqual([5.5, 0, 0, 0, 3.5, 0, 0, 0, 0, 0, 0, 0]);
    expect(uit.soorten).toEqual([{ id: 'H', label: 'H', uren: 7 }, { id: 'O', label: 'O', uren: 1.5 }, { id: 'Kb', label: 'Kb', uren: 0.5 }]);
    expect(uit.techniekers.map((x) => [x.label, x.uren])).toEqual([['Technieker A', 7.5], ['Technieker B', 1.5]]);
    expect(uit.bussen.map((b) => b.id)).toEqual(['v21', 'v14']);
    expect(uit.laatste).toEqual({ maand: 4, dag: 4, soorten: ['H', 'Kb'] });
    expect(uit.vaakst).toEqual({ soort: 'H', aantal: 2, uren: 7 });
  });

  it('twee keuzes samen, en een gekozen maand laat de andere vakjes van de bus staan', () => {
    const uit = reken('2026-06-15', DIT, VORIG, { maand: 0, wie: 'a' });
    expect([uit.uren, uit.aantal]).toEqual([4, 1]);
    expect(uit.maanden).toEqual([4, 0, 2, 0, 3.5, 0, 0, 0, 0, 0, 0, 0]);
    expect(uit.bussen.map((b) => [b.id, b.uren, b.toen, b.maanden[4]])).toEqual([['v21', 4, 2, 3.5]]);
    expect(uit.techniekers.map((x) => [x.id, x.uren])).toEqual([['a', 4], ['b', 1.5]]);
  });

  it('wat gekozen is, blijft in zijn lijst staan, ook met nul uren', () => {
    const uit = reken('2026-06-15', DIT, VORIG, { bus: 'v14', wie: 'b', soort: 'O', maand: 1 });
    expect(uit.bussen.map((b) => [b.id, b.uren])).toEqual([['v14', 0]]);
    expect(uit.techniekers).toEqual([{ id: 'b', label: 'Technieker B', uren: 0 }]);
    expect(uit.soorten).toEqual([{ id: 'O', label: 'O', uren: 0 }]);
    expect([uit.uren, uit.aantal, uit.laatste, uit.vaakst]).toEqual([0, 0, null, null]);
  });

  it('een nieuw jaar zonder werk geeft nullen en lege lijsten, met vorig jaar ernaast', () => {
    const uit = reken('2026-01-01', [], VORIG);
    expect([uit.uren, uit.aantal, uit.bussen, uit.soorten, uit.techniekers, uit.laatste, uit.vaakst]).toEqual([0, 0, [], [], [], null, null]);
    expect(uit).toMatchObject({ uren: 0, toen: 0 });
    expect(uit.maandenToen[10]).toBe(20);
  });
});

it('een werk van nul uren houdt zijn bus in de lijst, en bij gelijke stand is de soort met de meeste uren de vaakste', () => {
  const uit = reken('2026-06-15', [['2026-06-01', 21, 'a', 'O', 0], ['2026-05-01', 21, 'a', 'H', 3]]);
  expect(uit.vaakst).toEqual({ soort: 'H', aantal: 1, uren: 3 });
  expect(reken('2026-06-15', [['2026-06-01', 21, 'a', 'O', 0]]).bussen.map((b) => [b.id, b.uren])).toEqual([['v21', 0]]);
});

it('twee techniekers met dezelfde naam blijven twee rijen', () => {
  const uit = maakWerkRapport({ jaar: 2026, vandaag: '2026-06-15', dit: [werk(DIT[0]), werk(DIT[1])], vorig: [], naamVan: () => 'Technieker A' });
  expect(uit.perMecanicien.map((r) => [r.label, r.uren])).toEqual([['Technieker A (a)', 4], ['Technieker A (b)', 1.5]]);
});
