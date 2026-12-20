import type { ImportCodeWijziging } from '../../shared/importCodeWijziging.js';
import { toLookupToken } from './helpers.js';
import { verwerkImportRuilen } from './importDiensten.js';
import { bouwPlanningUitMatrix, type laadOpbouwBron } from './storage.js';
import type { CodeOpdracht, PlanningMatrixRow, SwapRecord } from './types.js';

/** Vergelijk de uiteindelijke houders op id. De Excel mag dezelfde code
 * meermaals bevatten of de doorgevoerde ruil al verwerkt hebben. */
function vergelijkCodeOpdrachten(
  nu: CodeOpdracht[], straks: CodeOpdracht[], naamVan: (id: string) => string,
): ImportCodeWijziging[] {
  const groepen = new Map<string, { dag: string; code: string; nu: Set<string>; straks: Set<string> }>();
  function verzamel(opdrachten: CodeOpdracht[], kant: 'nu' | 'straks') {
    for (const { date: dag, line, driverId } of opdrachten) {
      const sleutel = dag + '/' + toLookupToken(line);
      const groep = groepen.get(sleutel) ?? { dag, code: line.trim().toUpperCase(), nu: new Set<string>(), straks: new Set<string>() };
      groep[kant].add(String(driverId));
      groepen.set(sleutel, groep);
    }
  }
  verzamel(straks, 'straks');
  verzamel(nu, 'nu');
  const namen = (ids: Set<string>) => [...ids].map(naamVan).sort((a, b) => a.localeCompare(b, 'nl'));
  const wijzigingen: ImportCodeWijziging[] = [];
  for (const groep of groepen.values()) {
    if (groep.nu.size === groep.straks.size && [...groep.nu].every(id => groep.straks.has(id))) continue;
    wijzigingen.push({ dag: groep.dag, code: groep.code, nu: namen(groep.nu), straks: namen(groep.straks) });
  }
  return wijzigingen.sort((a, b) => a.dag.localeCompare(b.dag) || a.code.localeCompare(b.code, 'nl', { numeric: true }));
}

/** Alleen voor het voorbeeld. Dezelfde dienstregeling, namen en ruilen
 * als bij de voorgestelde opbouw. Verlof en ziekte bedekken de opdracht,
 * maar nemen haar niet weg. Ook ontbrekende dagen in het bereik vervallen. */
export async function berekenCodeWijzigingen({ bron, matrix, van, tot, swaps, straks, naamVan }: {
  bron: Awaited<ReturnType<typeof laadOpbouwBron>>;
  matrix: PlanningMatrixRow[];
  van: string;
  tot: string;
  swaps: SwapRecord[];
  straks: CodeOpdracht[];
  naamVan: (id: string) => string;
}): Promise<ImportCodeWijziging[] | null> {
  const rows = matrix.filter(r => r.source_date >= van && r.source_date <= tot);
  const vorige = bouwPlanningUitMatrix({ ...bron, rows });
  // Een onleesbare oude kolom kan anders lijken op een nieuwe toewijzing.
  if (vorige.summary.unmatchedDrivers.length || vorige.summary.unknownCodes.length) return null;
  if (vorige.codeStand.opdrachten.length) {
    const { dienstConflicten } = await verwerkImportRuilen(vorige, naamVan, swaps);
    // De historische noodweergave bij een dubbele dienst blijft op het bord.
    if (dienstConflicten.length) return null;
  }
  return vergelijkCodeOpdrachten(vorige.codeStand.opdrachten, straks, naamVan);
}
