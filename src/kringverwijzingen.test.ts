// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { controleerKringen } from '../scripts/kringverwijzingen.mjs';

function controle(bestanden: Record<string, string>, bekend: string[] = []) {
  return controleerKringen(new Map(Object.entries(bestanden)), bekend);
}

describe('kringverwijzingen in productiecode', () => {
  it('laat een gedeelde module en meerdere paden naar hetzelfde bestand toe', () => {
    expect(controle({
      'src/a.ts': "import './b'; import './c';",
      'src/b.ts': "export * from './c';",
      'src/c.ts': "import 'react';",
    })).toEqual([]);
  });

  it('meldt een kring van twee één keer met regel en gesloten pad', () => {
    const fouten = controle({
      'src/a.ts': "\nimport './b.js'; import './b';",
      'src/b.ts': "import './a.ts';",
    });
    expect(fouten).toHaveLength(1);
    expect(fouten[0]).toContain('src/a.ts:2');
    expect(fouten[0]).toContain('src/a.ts -> src/b.ts -> src/a.ts');
  });

  it('volgt de projectalias, een map met index, heruitvoer en TSX', () => {
    const fouten = controle({
      'src/a.ts': "import { b } from '@/src/map';",
      'src/map/index.ts': "export * as b from '../c';",
      'src/c.tsx': "export { a } from './a.js';",
    });
    expect(fouten).toHaveLength(1);
    expect(fouten[0]).toContain('src/a.ts -> src/map/index.ts -> src/c.tsx -> src/a.ts');
  });

  it('meldt ook een import van het eigen bestand', () => {
    expect(controle({ 'src/a.ts': "import './a';" })[0]).toContain('src/a.ts -> src/a.ts');
  });

  it('laat een declaratiebestand geen kring sluiten', () => {
    expect(controle({ 'src/a.ts': "import './b';", 'src/b.d.ts': "export * from './a';" })).toEqual([]);
  });

  it.each([
    "import type { A } from './a';",
    "import { type A, type B } from './a';",
    "export type { A } from './a';",
    "export { type A } from './a';",
    "type T = import('./a').A;",
    "const laad = () => import('./a');",
    "// import './a';",
  ])('telt geen terugweg bij %s', (regel) => {
    expect(controle({ 'src/a.ts': "import './b';", 'src/b.ts': regel })).toEqual([]);
  });

  it.each([
    "import { type A, b } from './a';",
    "import b, { type A } from './a';",
    "export { type A, b } from './a';",
    "import * as a from './a';",
  ])('ziet de gewone verwijzing in %s', (regel) => {
    expect(controle({ 'src/a.ts': "import './b';", 'src/b.ts': regel })).toHaveLength(1);
  });

  const kring = {
    'src/a.ts': "import './b';",
    'src/b.ts': "import './c';",
    'src/c.ts': "import './a';",
  };
  const bekend = ['src/a.ts -> src/b.ts', 'src/b.ts -> src/c.ts', 'src/c.ts -> src/a.ts'];

  it('staat alleen de bekende verbindingen toe en weigert een kortere terugweg binnen dezelfde groep', () => {
    expect(controle(kring, bekend)).toEqual([]);
    const fouten = controle({ ...kring, 'src/b.ts': "import './c';\nimport './a';" }, bekend);
    expect(fouten).toHaveLength(1);
    expect(fouten[0]).toContain('src/b.ts:2');
    expect(fouten[0]).toContain('src/b.ts -> src/a.ts -> src/b.ts');
  });

  it('meldt ook een tweede, losstaande kring', () => {
    const fouten = controle({ ...kring, 'src/d.ts': "import './e';", 'src/e.ts': "import './d';" });
    expect(fouten).toHaveLength(2);
  });

  it('weigert een terugweg via een nieuw bestand naast de bestaande kring', () => {
    const fouten = controle({ ...kring, 'src/b.ts': "import './c'; import './d';", 'src/d.ts': "import './a';" }, bekend);
    expect(fouten).toHaveLength(1);
    expect(fouten[0]).toContain('src/b.ts -> src/d.ts -> src/a.ts -> src/b.ts');
  });

  it('laat geen uitzondering achter als een import of de weg terug verdwijnt', () => {
    const open = { ...kring, 'src/c.ts': "import type { A } from './a';" };
    const fouten = controle(open, bekend);
    expect(fouten).toHaveLength(3);
    for (const paar of bekend) expect(fouten.join('\n')).toContain(paar);
    expect(controle(open)).toEqual([]);
    expect(controle(kring)).toHaveLength(1);
  });

  // Zonder tweede argument geldt de lijst van het project zelf.
  it('kent zelf geen uitzonderingen meer, ook niet voor de back-ups', () => {
    expect(controleerKringen(new Map())).toEqual([]);
    const fouten = controleerKringen(new Map([
      ['api/_lib/opslag/backups.ts', "import { savePlanningData } from './planning.js';"],
      ['api/_lib/opslag/planning.ts', "import { BACKUPS_BUCKET } from './backups.js';"],
    ]));
    expect(fouten).toHaveLength(1);
    expect(fouten[0]).toContain('api/_lib/opslag/backups.ts -> api/_lib/opslag/planning.ts -> api/_lib/opslag/backups.ts');
  });
});
