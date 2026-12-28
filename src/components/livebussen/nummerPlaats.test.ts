import { describe, expect, it } from 'vitest';
import { busOnderTik, nummerVak, pijlVak, plaatsNummers, raakt, type Merk, type Plek, type Vak } from './nummerPlaats';

const KAART = { w: 359, h: 264 };
const KNOPPEN: Vak = { l: 305, t: 8, r: 351, o: 142 };
const BRON: Vak = { l: 205, t: 246, r: 359, o: 264 };
const merk = (id: string, x: number, y: number, o: Partial<Merk> = {}): Merk => ({ id, x, y, w: 52, h: 20, rang: 2, ...o });

/** Alles wat fout kan staan, als leesbare regels. */
function fouten(merken: Merk[], plek: Map<string, Plek>, vrij: Vak[] = []): string[] {
  const uit: string[] = [];
  const v = merken.map((m) => ({ m, v: nummerVak(m, plek.get(m.id)!) }));
  v.forEach((a, i) => {
    v.slice(i + 1).forEach((b) => { if (raakt(a.v, b.v)) uit.push(`${a.m.id} over ${b.m.id}`); });
    merken.forEach((m) => { if (raakt(a.v, pijlVak(m))) uit.push(`${a.m.id} over de pijl van ${m.id}`); });
    vrij.forEach((z) => { if (raakt(a.v, z)) uit.push(`${a.m.id} over een knop`); });
  });
  return uit;
}

/** Een vaste reeks "toevallige" getallen: elke run toetst hetzelfde. */
const reeks = (zaad: number) => () => { zaad = (zaad * 1664525 + 1013904223) % 4294967296; return zaad / 4294967296; };

describe('de plaats van een nummer op de kaart', () => {
  it('staat boven de pijl zolang daar plaats is', () => {
    expect(plaatsNummers([merk('a', 180, 130)], KAART).get('a')).toEqual({ dx: 0, dy: -20, kant: 0 });
  });
  it('wijkt aan de rand en onder de knoppen', () => {
    const merken = [merk('boven', 180, 10), merk('links', 6, 130), merk('knop', 296, 60), merk('bron', 280, 230)];
    const plek = plaatsNummers(merken, KAART, [KNOPPEN, BRON]);
    expect(fouten(merken, plek, [KNOPPEN, BRON])).toEqual([]);
    for (const m of merken) {
      const v = nummerVak(m, plek.get(m.id)!);
      expect(v.l >= 0 && v.t >= 0 && v.r <= KAART.w && v.o <= KAART.h, m.id).toBe(true);
    }
    expect(plek.get('boven')!.kant).toBe(1);
  });
  it('nooit twee nummers over elkaar, hoe dicht de bussen ook staan (400 willekeurige kaarten)', () => {
    const toeval = reeks(20261228);
    for (let keer = 0; keer < 400; keer += 1) {
      const n = 2 + Math.floor(toeval() * 19);
      // De helft van de kaarten met een kluitje: bussen op enkele pixels van elkaar.
      const spreiding = keer % 2 ? 1 : 0.12;
      const merken = Array.from({ length: n }, (_, i) => merk(`b${i}`, 60 + toeval() * 220 * spreiding, 60 + toeval() * 160 * spreiding, {
        w: toeval() < 0.3 ? 78 : 52, rang: Math.floor(toeval() * 3),
      }));
      const plek = plaatsNummers(merken, KAART, [KNOPPEN, BRON]);
      expect(plek.size).toBe(n);
      expect(fouten(merken, plek, [KNOPPEN, BRON]), `kaart ${keer}`).toEqual([]);
    }
  });
  it('twintig bussen op precies dezelfde plek (de stelplaats) krijgen elk hun eigen plaats binnen de kaart', () => {
    const merken = Array.from({ length: 20 }, (_, i) => merk(`b${i}`, 180, 130));
    const plek = plaatsNummers(merken, KAART, [KNOPPEN, BRON]);
    expect(fouten(merken, plek, [KNOPPEN, BRON])).toEqual([]);
    expect([...plek.values()].some((p) => p.kant === null)).toBe(true);
    for (const m of merken) {
      const v = nummerVak(m, plek.get(m.id)!);
      expect(v.l >= 0 && v.t >= 0 && v.r <= KAART.w && v.o <= KAART.h, m.id).toBe(true);
    }
  });
  it('de gekozen bus kiest eerst, dan wie te laat is', () => {
    const merken = [merk('rest', 180, 130), merk('laat', 184, 130, { rang: 1 }), merk('gekozen', 188, 130, { rang: 0 })];
    const plek = plaatsNummers(merken, KAART);
    expect(plek.get('gekozen')!.kant).toBe(0);
    expect(plek.get('laat')!.kant).toBe(1);
  });
});

describe('een nummer springt niet heen en weer', () => {
  it('het blijft onder de pijl staan zolang dat kan, ook als boven weer vrij is', () => {
    const samen = [merk('a', 180, 130), merk('b', 190, 131)];
    const eerst = plaatsNummers(samen, KAART);
    expect(eerst.get('b')!.kant).toBe(1);
    const daarna = plaatsNummers([merk('b', 192, 133)], KAART, [], eerst);
    expect(daarna.get('b')!.kant).toBe(1);
  });
  it('een nieuwe bus neemt niemands plaats in', () => {
    const eerst = plaatsNummers([merk('a', 180, 130)], KAART);
    const plek = plaatsNummers([merk('a', 180, 130), merk('nieuw', 178, 129, { rang: 0 })], KAART, [], eerst);
    expect(plek.get('a')!.kant).toBe(0);
  });
  it('is de plaats niet goed meer, dan schuift het wel', () => {
    const eerst = plaatsNummers([merk('a', 180, 130)], KAART);
    expect(plaatsNummers([merk('a', 180, 12)], KAART, [], eerst).get('a')!.kant).toBe(1);
  });
  it('een nummer dat ver weg moest komt terug zodra er dichtbij plaats is', () => {
    const ver: Plek = { dx: 90, dy: 0, kant: null };
    expect(plaatsNummers([merk('a', 180, 130)], KAART, [], new Map([['a', ver]])).get('a')!.kant).toBe(0);
  });
  it('kleine verschuivingen laten de meeste nummers staan, en nooit twee over elkaar', () => {
    const toeval = reeks(7);
    let merken = Array.from({ length: 14 }, (_, i) => merk(`b${i}`, 40 + toeval() * 240, 40 + toeval() * 180));
    let plek = plaatsNummers(merken, KAART, [KNOPPEN, BRON]);
    let verhuisd = 0;
    for (let keer = 0; keer < 50; keer += 1) {
      merken = merken.map((m) => ({ ...m, x: m.x + toeval() * 2 - 1, y: m.y + toeval() * 2 - 1 }));
      const nieuw = plaatsNummers(merken, KAART, [KNOPPEN, BRON], plek);
      expect(fouten(merken, nieuw, [KNOPPEN, BRON])).toEqual([]);
      verhuisd += merken.filter((m) => nieuw.get(m.id)!.kant !== plek.get(m.id)!.kant).length;
      plek = nieuw;
    }
    // 14 bussen, 50 verversingen: hoogstens af en toe een nummer dat moet wijken.
    expect(verhuisd).toBeLessThan(35);
  });
});

describe('welke bus bedoelt een tik', () => {
  const merken = [merk('a', 180, 130), merk('b', 195, 130)];
  const plek = plaatsNummers(merken, KAART);
  it('het nummer onder de vinger, ook als het in het raakvlak van een andere bus ligt', () => {
    const p = plek.get('b')!;
    expect(busOnderTik({ x: 195 + p.dx, y: 130 + p.dy }, merken, plek, 'a')).toBe('b');
  });
  it('anders de dichtste pijl', () => {
    expect(busOnderTik({ x: 183, y: 130 }, merken, plek, 'b')).toBe('a');
    expect(busOnderTik({ x: 193, y: 130 }, merken, plek, 'a')).toBe('b');
  });
  it('op dezelfde plek de bus die de browser aanwees, en ver van alles geen', () => {
    const samen = [merk('a', 180, 130), merk('b', 180, 130)];
    expect(busOnderTik({ x: 180, y: 130 }, samen, plaatsNummers(samen, KAART), 'b')).toBe('b');
    expect(busOnderTik({ x: 20, y: 250 }, merken, plek)).toBeNull();
  });
});
