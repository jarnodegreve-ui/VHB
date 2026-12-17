import ts from 'typescript';

// Alleen deze gerichte verbindingen zijn al onderdeel van een kring.
// Verwijder een uitzondering zodra de import of de weg terug verdwijnt.
const BESTAAND = [
  'api/_lib/dienstStorage.ts -> api/_lib/storage.ts',
  'api/_lib/opslag/backups.ts -> api/_lib/opslag/diensten.ts',
  'api/_lib/opslag/backups.ts -> api/_lib/opslag/planning.ts',
  'api/_lib/opslag/backups.ts -> api/_lib/opslag/ruilen.ts',
  'api/_lib/opslag/diensten.ts -> api/_lib/dienstStorage.ts',
  'api/_lib/opslag/planning.ts -> api/_lib/opslag/backups.ts',
  'api/_lib/opslag/planningOpbouw.ts -> api/_lib/opslag/diensten.ts',
  'api/_lib/opslag/planningOpbouw.ts -> api/_lib/opslag/planning.ts',
  'api/_lib/opslag/ruilen.ts -> api/_lib/opslag/planning.ts',
  'api/_lib/storage.ts -> api/_lib/opslag/backups.ts',
  'api/_lib/storage.ts -> api/_lib/opslag/diensten.ts',
  'api/_lib/storage.ts -> api/_lib/opslag/planning.ts',
  'api/_lib/storage.ts -> api/_lib/opslag/planningOpbouw.ts',
  'api/_lib/storage.ts -> api/_lib/opslag/ruilen.ts',
];

// Alleen statische imports en heruitvoer laden een module direct.
// Bij een gemengde lijst volstaat één gewoon symbool, ook een standaardimport.
function gewoneVerwijzing(regel) {
  if (!ts.isImportDeclaration(regel) && !ts.isExportDeclaration(regel)) return false;
  if (!regel.moduleSpecifier || regel.isTypeOnly || regel.importClause?.isTypeOnly) return false;
  const lijst = (regel.importClause?.namedBindings ?? regel.exportClause)?.elements;
  return !!regel.importClause?.name || !lijst?.length || lijst.some(item => !item.isTypeOnly);
}

function bouwGraaf(bronnen) {
  // Zelfde modulekeuze en projectalias als in tsconfig.json. TypeScript zoekt
  // alleen tussen de door grenzen-lint geselecteerde productiebronnen.
  const opties = { moduleResolution: ts.ModuleResolutionKind.Bundler, baseUrl: '.', paths: { '@/*': ['./*'] } };
  const host = { fileExists: f => bronnen.has(f), readFile: f => bronnen.get(f) };
  const graaf = new Map();
  for (const [bron, tekst] of bronnen) {
    const bestand = ts.createSourceFile(bron, tekst, ts.ScriptTarget.Latest);
    if (bestand.isDeclarationFile) continue;
    const doelen = new Map();
    for (const regel of bestand.statements) {
      if (!gewoneVerwijzing(regel)) continue;
      const naam = regel.moduleSpecifier.text;
      if (!naam.startsWith('.') && !naam.startsWith('@/')) continue;
      const doel = ts.resolveModuleName(naam, bron, opties, host).resolvedModule?.resolvedFileName;
      if (!doel || doelen.has(doel)) continue;
      doelen.set(doel, bestand.getLineAndCharacterOfPosition(regel.getStart(bestand)).line + 1);
    }
    graaf.set(bron, doelen);
  }
  return graaf;
}

// Zoek voor elke import een kortste weg van doel naar bron. Zo valt een
// nieuwe verbinding ook op als beide bestanden al in dezelfde kring liggen.
function terugweg(graaf, doel, bron) {
  const wachtrij = [doel];
  const voorganger = new Map([[doel, null]]);
  for (const huidig of wachtrij) {
    if (huidig === bron) {
      const pad = [];
      for (let stap = bron; stap !== null; stap = voorganger.get(stap)) pad.push(stap);
      return pad.reverse();
    }
    for (const volgende of graaf.get(huidig)?.keys() ?? []) {
      if (voorganger.has(volgende)) continue;
      voorganger.set(volgende, huidig);
      wachtrij.push(volgende);
    }
  }
}

/**
 * @param {Map<string, string>} bronnen Productiebestanden met hun inhoud.
 * @param {string[]} uitzonderingen
 */
export function controleerKringen(bronnen, uitzonderingen = BESTAAND) {
  const graaf = bouwGraaf(bronnen);
  const inKring = new Set();
  const fouten = [];
  for (const [bron, doelen] of graaf) {
    for (const [doel, regel] of doelen) {
      const paar = bron + ' -> ' + doel;
      if (inKring.has(paar)) continue;
      const terug = terugweg(graaf, doel, bron);
      if (!terug) continue;
      inKring.add(paar);
      if (uitzonderingen.includes(paar)) continue;
      const pad = [bron, ...terug];
      fouten.push(bron + ':' + regel + '  Nieuwe kringverwijzing\n    ' + pad.join(' -> '));
      // Eén melding per gevonden pad, ook als het pad bekende delen bevat.
      for (let i = 1; i < terug.length; i++) {
        inKring.add(terug[i - 1] + ' -> ' + terug[i]);
      }
    }
  }
  for (const paar of uitzonderingen) {
    if (inKring.has(paar)) continue;
    fouten.push('Verwijder de vervallen uitzondering in scripts/kringverwijzingen.mjs: ' + paar);
  }
  return fouten;
}
