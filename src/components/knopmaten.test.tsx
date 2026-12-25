import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { Button, IconButton, Segmented } from './primitives';

/**
 * Wat je op de telefoon met een vinger moet kunnen raken, en wat je met het toetsenbord aanwijst.
 * Een test tekent geen scherm: ze leest de maat uit de klassen. Een klasse zonder voorvoegsel
 * geldt op de telefoon, een klasse met `sm:` of `pointer-fine:` pas op een groter scherm of met
 * een muis.
 */
afterEach(cleanup);

/** De maat in punten, 0 als ze er niet staat. Eén stap in de maatvoering is 4 punten. */
const maat = (element: Element, soort: 'min-h' | 'h' | 'w' | 'py') =>
  4 * Math.max(0, ...[...element.classList].map((klasse) => Number(new RegExp(`^${soort}-([\\d.]+)$`).exec(klasse)?.[1] ?? 0)));
/** Een regel kleine tekst (`text-xs`) is 16 punten hoog. */
const REGEL = 16;
const knop = (ui: ReactElement) => { render(ui); return screen.getByRole('button', { name: 'Opslaan' }); };

describe('knoppen op de telefoon', () => {
  it.each(['sm', 'md', 'lg'] as const)('een knop in de maat %s is minstens 44 punten hoog', (size) => {
    expect(maat(knop(<Button size={size}>Opslaan</Button>), 'min-h')).toBeGreaterThanOrEqual(44);
  });

  it('een knop zonder maat ook', () => {
    expect(maat(knop(<Button>Opslaan</Button>), 'min-h')).toBeGreaterThanOrEqual(44);
  });

  it.each(['sm', 'md'] as const)('een knop met alleen een pictogram in de maat %s is minstens 44 op 44 punten', (size) => {
    const pictogram = knop(<IconButton label="Opslaan" size={size}><svg /></IconButton>);
    expect(maat(pictogram, 'h')).toBeGreaterThanOrEqual(44);
    expect(maat(pictogram, 'w')).toBeGreaterThanOrEqual(44);
  });

  it('elk deel van een schakelaar is uit zichzelf minstens 32 punten hoog', () => {
    render(<Segmented label="Dag kiezen" waarde="vandaag" opties={[{ waarde: 'vandaag', label: 'Vandaag' }, { waarde: 'morgen', label: 'Morgen' }]} onChange={() => {}} />);
    for (const naam of ['Vandaag', 'Morgen']) {
      const deel = screen.getByRole('button', { name: naam });
      expect(Math.max(maat(deel, 'min-h'), REGEL + 2 * maat(deel, 'py'))).toBeGreaterThanOrEqual(32);
    }
  });
});

describe('de ring rond wat je met het toetsenbord aanwijst', () => {
  const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const kleuren = (naam: string) => [...css.matchAll(new RegExp(`${naam}:\\s*([^;]+);`, 'g'))].map((m) => m[1].trim().toLowerCase());

  it('is overal het goud van de huisstijl', () => {
    const goud = kleuren('--color-oker-500');
    expect(goud).toHaveLength(1);
    expect(kleuren('--focus-ring')).toEqual(goud);
    expect(css).toMatch(/:focus-visible[^{}]*\{[^{}]*outline:\s*2px solid var\(--focus-ring\);/);
  });
});
