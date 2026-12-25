// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { controleerRouteImports } from '../scripts/route-imports.mjs';

const ingang = 'api/index.ts';
const opbouw = `
  import { mountOcpiRoutes } from './_lib/ocpi.js';
  import { mountPlanningRoutes } from './_lib/planningRoutes.js';
  import { helpers } from './_lib/helpers.js';
`;
const bron = 'api/_lib/rapporten/lader.ts';
const verbinding = 'api/_lib/rapporten/lader.ts -> api/_lib/planningRoutes.ts';

function controle(tekst: string, uitzonderingen: string[] = []) {
  return controleerRouteImports(new Map([[ingang, opbouw], [bron, tekst]]), uitzonderingen);
}

describe('imports uit HTTP-routes', () => {
  it('meldt het als de serveringang ontbreekt', () => {
    expect(controleerRouteImports(new Map())[0]).toContain(ingang);
  });

  it('laat de serveringang en gewone helpers toe en negeert commentaar en tekst', () => {
    expect(controle(`
      import { helpers } from '../helpers.js';
      // import { actie } from '../planningRoutes.js';
      const voorbeeld = "export * from '../planningRoutes.js'";
    `)).toEqual([]);
  });

  it.each([
    "import { actie } from '../planningRoutes.js';",
    "export * from '../planningRoutes.ts';",
    "export * as planning from '../planningRoutes.js';",
    "export type Actie = import('../planningRoutes.js').Actie;",
    "import '../planningRoutes';",
    "import type { Actie } from '@/api/_lib/planningRoutes';",
    "const module = import('.././planningRoutes.js');",
    "const module = require('../planningRoutes.js');",
  ])('meldt bron, regel en doel bij %s', (regel) => {
    const fouten = controle('\n' + regel);
    expect(fouten).toHaveLength(1);
    expect(fouten[0]).toContain(bron + ':2');
    expect(fouten[0]).toContain('api/_lib/planningRoutes.ts');
  });

  it('herkent ook een geregistreerde routemodule met een afwijkende naam', () => {
    const [fout] = controle("import { ocpiTokenGeldig } from\n  '../ocpi.js';");
    expect(fout).toContain(bron + ':2');
    expect(fout).toContain('api/_lib/ocpi.ts');
  });

  it('herkent een andere lokaal gekozen naam voor een nieuwe routeregistratie', () => {
    const [fout] = controleerRouteImports(new Map([
      [ingang, "import { mountNieuwRoutes as registreer } from './_lib/nieuw.js';"],
      ['api/_lib/cronRoutes.ts', "import { helper } from './nieuw.js';"],
    ]), []);
    expect(fout).toContain('api/_lib/nieuw.ts');
  });

  it.each(['ts', 'mts', 'mjs', 'tsx'])('bewaakt een nieuwe route vóór registratie (.%s)', (ext) => {
    const [fout] = controle("import { f } from '../nieuwRoutes." + ext + "';");
    expect(fout).toContain('api/_lib/nieuwRoutes.' + ext);
  });

  it('staat alleen het precieze paar toe, ook bij een andere spelling van hetzelfde pad', () => {
    const tekst = "import { actie } from '../planningRoutes.js';";
    expect(controle(tekst, [verbinding])).toEqual([]);
    const fouten = controleerRouteImports(new Map([
      [ingang, opbouw],
      [bron, "import '../planningRoutes.ts'; import '../ocpi.js';"],
      ['api/_lib/rapporten/ander.ts', tekst],
    ]), [verbinding]);
    expect(fouten).toHaveLength(2);
    expect(fouten[0]).toContain('api/_lib/ocpi.ts');
    expect(fouten[1]).toContain('ander.ts:1');
  });

  it('eist dat een vervallen uitzondering verdwijnt en blokkeert een latere terugkeer', () => {
    const [fout] = controle("// import '../planningRoutes';", [verbinding]);
    expect(fout).toContain(verbinding);
    expect(controle('')).toEqual([]);
    expect(controle("import '../planningRoutes';")).toHaveLength(1);
  });

  // Zonder tweede argument geldt de lijst van het project zelf.
  it('kent zelf geen uitzonderingen meer, ook niet voor de automatische taken', () => {
    expect(controleerRouteImports(new Map([[ingang, opbouw]]))).toEqual([]);
    const fouten = controleerRouteImports(new Map([
      [ingang, opbouw],
      ['api/_lib/cronRoutes.ts', "import { ocpiTokenGeldig } from './ocpi.js';"],
    ]));
    expect(fouten).toHaveLength(1);
    expect(fouten[0]).toContain('api/_lib/cronRoutes.ts:1');
    expect(fouten[0]).toContain('api/_lib/ocpi.ts');
  });
});
