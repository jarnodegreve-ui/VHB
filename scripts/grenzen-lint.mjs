#!/usr/bin/env node
/**
 * Grenzen-lint (05-10, audit punt 6): houdt de lagen uit elkaar. Faalt op een
 * import die een grens oversteekt. Draait via `npm run lint:grenzen` en in de
 * CI-job `checks`.
 *
 *  1. shared/ staat op zichzelf: geen import uit src/ of api/.
 *  2. src/ (de browser) importeert niets uit api/ (de server).
 *  3. api/ importeert niets uit src/.
 *     Tests mogen bij 1 tot 3 wel oversteken: ze vergelijken lagen juist.
 *  4. De opslaglaag (api/_lib/opslag/) is alleen bereikbaar via api/_lib/storage.ts.
 *     De integratietests bootsen dat ene bestand na; een route die een
 *     domeinbestand rechtstreeks importeert, valt daar stil buiten.
 *  5. Alleen api/index.ts importeert HTTP-routemodules. Een uitzondering zou per
 *     bron en doel in route-imports.mjs staan, sinds ronde 18C is er geen enkele.
 *  6. Gewone imports en heruitvoer mogen geen kring sluiten. Een uitzondering zou
 *     per richting in kringverwijzingen.mjs staan, sinds ronde 27A is er geen enkele.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { controleerRouteImports } from './route-imports.mjs';
import { controleerKringen } from './kringverwijzingen.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// Ook het gedeelde harnas van de API-integratietests telt als test.
const IS_TEST = /\.(test|spec)\.tsx?$|\/__fixtures__\/|^src\/apiIntegratie\/harnas\.ts$/;

const REGELS = [
  { naam: 'shared/ importeert uit src/ of api/', map: 'shared', verboden: /^(src|api)\//, tests: false },
  { naam: 'src/ importeert uit api/ (server-code in de browser)', map: 'src', verboden: /^api\//, tests: false },
  { naam: 'api/ importeert uit src/', map: 'api', verboden: /^src\//, tests: false },
  {
    naam: 'api/_lib/opslag/ rechtstreeks geïmporteerd (ga via api/_lib/storage.ts)',
    map: 'api', verboden: /^api\/_lib\/opslag\//, tests: true,
    behalve: (bestand) => bestand === 'api/_lib/storage.ts' || bestand.startsWith('api/_lib/opslag/'),
  },
  { naam: 'api/_lib/opslag/ rechtstreeks geïmporteerd (ga via api/_lib/storage.ts)', map: 'src', verboden: /^api\/_lib\/opslag\//, tests: true },
  { naam: 'api/_lib/opslag/ rechtstreeks geïmporteerd (ga via api/_lib/storage.ts)', map: 'dbtests', verboden: /^api\/_lib\/opslag\//, tests: true },
];

const bestanden = (map) => {
  const uit = [];
  const loop = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const vol = path.join(dir, e.name);
      if (e.isDirectory()) loop(vol);
      else if (/\.(ts|tsx|mts|mjs)$/.test(e.name)) uit.push(vol);
    }
  };
  loop(path.join(ROOT, map));
  return uit;
};

const IMPORT = /(?:from\s+|import\s*\(\s*|import\s+)["'](\.{1,2}\/[^"']+)["']/g;
const fouten = [];
const productie = new Map();
for (const regel of REGELS) {
  for (const vol of bestanden(regel.map)) {
    const rel = path.relative(ROOT, vol).split(path.sep).join('/');
    if (!regel.tests && IS_TEST.test(rel)) continue;
    if (regel.behalve?.(rel)) continue;
    const inhoud = fs.readFileSync(vol, 'utf8');
    // Regels 1 tot 3 selecteren precies de productiebestanden van de drie lagen.
    if (!regel.tests) productie.set(rel, inhoud);
    const regels = inhoud.split('\n');
    regels.forEach((tekst, i) => {
      for (const m of tekst.matchAll(IMPORT)) {
        const doel = path.relative(ROOT, path.resolve(path.dirname(vol), m[1])).split(path.sep).join('/');
        if (regel.verboden.test(doel)) fouten.push(`${rel}:${i + 1}  ${regel.naam}\n    ${tekst.trim()}`);
      }
    });
  }
}

fouten.push(...controleerRouteImports(productie));
fouten.push(...controleerKringen(productie));
if (fouten.length > 0) {
  console.error(`Grenzen-lint: ${fouten.length} overtreding(en)\n\n${fouten.join('\n')}`);
  process.exit(1);
}
console.log('Grenzen-lint: geen overtredingen.');
