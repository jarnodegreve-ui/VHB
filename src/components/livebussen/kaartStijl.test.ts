import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KLEUREN, kaartStijl, type Kleur } from './kaartStijl';

const css = readFileSync(resolve(__dirname, 'kaart.css'), 'utf8');
const blok = (kiezer: string) => {
  const m = css.match(new RegExp(`(?:^|\\n)${kiezer.replace('.', '\\.')} \\{([^}]*)\\}`))!;
  return new Map([...m[1]!.matchAll(/--kaart-([a-z0-9-]+):\s*([^;]+);/g)].map((r) => [r[1]!, r[2]!.trim()]));
};
const proefKleur = (n: Kleur) => `kleur-${n}`;

describe('de kleuren van de kaart', () => {
  it('staan allemaal in kaart.css, licht én donker, en geen enkele te veel', () => {
    for (const kiezer of ['.live-kaart', '.dark .live-kaart']) {
      const er = blok(kiezer);
      expect([...er.keys()].sort(), kiezer).toEqual([...KLEUREN].sort());
      for (const [naam, waarde] of er) expect(waarde, `${kiezer} ${naam}`).toMatch(/^(#[0-9a-f]{6}|var\(--color-[a-z0-9-]+\))$/);
    }
  });
});

describe('de regels van de kaart', () => {
  const { vlakken, namen } = kaartStijl(proefKleur);
  const f = (props: Record<string, unknown>, geomType = 2) => ({ props, geomType }) as never;
  const past = (laag: string, zoom: number, wat: never) => vlakken.filter((r) => r.dataLayer === laag && (r.minzoom ?? 0) <= zoom && (!r.filter || r.filter(zoom, wat)));

  it('een snelweg staat er van ver al op, een gewone straat pas dichterbij', () => {
    expect(past('transportation', 8, f({ class: 'motorway' }))).toHaveLength(2);
    expect(past('transportation', 10, f({ class: 'minor' }))).toHaveLength(0);
    expect(past('transportation', 14, f({ class: 'minor' }))).toHaveLength(2);
  });
  it('de rand van elke weg ligt onder de kleur van elke weg: kruispunten lopen door', () => {
    const wegen = vlakken.filter((r) => r.id).map((r) => r.id);
    expect(wegen).toEqual([...wegen.filter((s) => s === 'rand'), ...wegen.filter((s) => s === 'weg')]);
    expect(wegen.length).toBeGreaterThan(10);
  });
  it('namen komen eerst in het Nederlands', () => {
    const plaatsen = namen.filter((r) => r.dataLayer === 'place');
    expect(plaatsen.length).toBeGreaterThan(3);
    for (const r of plaatsen) expect((r.symbolizer as unknown as { centered: { symbolizer: { text: { labelProps: string[] } } } }).centered.symbolizer.text.labelProps).toEqual(['name:nl', 'name']);
  });
});
