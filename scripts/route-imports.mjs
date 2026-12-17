import { posix as pad } from 'node:path';
import ts from 'typescript';

const INGANG = 'api/index.ts';
// Eén richting per uitzondering. Haal de regel weg zodra de laatste import
// uit die route verdwijnt, zodat de verbinding niet stilletjes terugkomt.
const BESTAAND = [
  'api/_lib/cronRoutes.ts -> api/_lib/coverageRoutes.ts',
  'api/_lib/planningRoutes.ts -> api/_lib/coverageRoutes.ts',
  'api/_lib/rapporten/ruilPlanningLaders.ts -> api/_lib/coverageRoutes.ts',
  'api/_lib/cronRoutes.ts -> api/_lib/ocpi.ts',
];

// De server gebruikt .js in imports van TypeScript-bestanden. In tsconfig
// verwijst @/ naar de projectmap.
function doelVan(bron, naam) {
  const [module] = naam.split(/[?#]/);
  if (!module.startsWith('@/') && !module.startsWith('.')) return;
  const doel = module.startsWith('@/') ? pad.normalize(module.slice(2)) : pad.join(pad.dirname(bron), module);
  return pad.extname(doel) ? doel.replace(/\.js$/, '.ts') : doel + '.ts';
}

// Ook ocpi.ts registreert HTTP-routes. Lees de mountXRoutes-imports uit de
// serveringang zodat de bescherming niet alleen van de bestandsnaam afhangt.
function geregistreerdeRoutes(tekst) {
  const routes = new Set();
  const ingang = ts.createSourceFile(INGANG, tekst, ts.ScriptTarget.Latest);
  for (const regel of ingang.statements) {
    if (!ts.isImportDeclaration(regel)) continue;
    const namen = regel.importClause?.namedBindings;
    if (!namen || !ts.isNamedImports(namen)) continue;
    if (namen.elements.some(e => /^mount\w+Routes$/.test((e.propertyName ?? e.name).text))) {
      routes.add(doelVan(INGANG, regel.moduleSpecifier.text));
    }
  }
  return routes;
}

// Lees de syntaxboom zodat ook bijvoorbeeld 'export * as naam from ...'
// meetelt, zonder voorbeelden in commentaar of gewone tekst mee te nemen.
function modulePad(knoop) {
  if (ts.isImportDeclaration(knoop) || ts.isExportDeclaration(knoop)) return knoop.moduleSpecifier;
  if (ts.isImportTypeNode(knoop)) return knoop.argument.literal;
  if (ts.isExternalModuleReference(knoop)) return knoop.expression;
  if (ts.isCallExpression(knoop)) {
    const fn = knoop.expression;
    if (fn.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(fn) && fn.text === 'require')) {
      return knoop.arguments[0];
    }
  }
}

/**
 * Controleer ook heruitvoer, type-imports en letterlijke dynamische imports.
 * @param {Map<string, string>} bronnen Productiebestanden met hun inhoud.
 * @param {string[]} uitzonderingen
 */
export function controleerRouteImports(bronnen, uitzonderingen = BESTAAND) {
  if (!bronnen.has(INGANG)) return ['Kan de routemodules niet controleren. ' + INGANG + ' ontbreekt.'];
  const routes = geregistreerdeRoutes(bronnen.get(INGANG));
  const ongebruikt = new Set(uitzonderingen);
  const fouten = [];
  for (const [bron, tekst] of bronnen) {
    if (bron === INGANG) continue;
    const bestand = ts.createSourceFile(bron, tekst, ts.ScriptTarget.Latest);
    function bezoek(knoop) {
      ts.forEachChild(knoop, bezoek);
      const naam = modulePad(knoop);
      if (!naam || !ts.isStringLiteralLike(naam)) return;
      const doel = doelVan(bron, naam.text);
      if (!doel || (!routes.has(doel) && !/^api\/_lib\/.*Routes\.(ts|tsx|mts|mjs)$/.test(doel))) return;
      const paar = bron + ' -> ' + doel;
      if (uitzonderingen.includes(paar)) {
        ongebruikt.delete(paar);
        return;
      }
      const regel = bestand.getLineAndCharacterOfPosition(naam.getStart(bestand)).line + 1;
      fouten.push(bron + ':' + regel + '  Import uit HTTP-routemodule ' + doel +
        '. Zet gedeelde logica in een eigen module.');
    }
    bezoek(bestand);
  }
  for (const paar of ongebruikt) {
    fouten.push('Verwijder de vervallen uitzondering in scripts/route-imports.mjs: ' + paar);
  }
  return fouten;
}
