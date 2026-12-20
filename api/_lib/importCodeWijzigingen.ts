import type { ImportCodeWijziging } from '../../shared/importCodeWijziging.js';
import { berekenCelWaarheid, chauffeursVoorBord } from './celWaarheid.js';
import { nameIdIndex, sortedNameToken, toLookupToken } from './helpers.js';
import type { laadOpbouwBron } from './storage.js';
import type { PlanningMatrixRow, SwapRecord } from './types.js';

/** Codediensten worden niet als roosterregels opgeslagen. Vergelijk dus de
 * twee maandborden, met exact dezelfde dienstregeling en ruilen. De losse
 * importcontrole kan twee gelijke codes bij één ontvanger tellen terwijl
 * het bord beide chauffeurs toont. Afwezigheden bedekken een opdracht pas
 * na de verdeling en krijgen hun eigen waarschuwing in het voorbeeld. */
export function berekenCodeWijzigingen({ bron, matrix, van, tot, swaps, straks, isCodeDienst }: {
  bron: Awaited<ReturnType<typeof laadOpbouwBron>>;
  matrix: PlanningMatrixRow[];
  van: string;
  tot: string;
  swaps: SwapRecord[];
  straks: PlanningMatrixRow[];
  isCodeDienst: (code: unknown, dag: string) => boolean;
}): ImportCodeWijziging[] | null {
  const chauffeurs = chauffeursVoorBord(bron.users);
  const naam = new Map(chauffeurs.map(c => [c.id, c.name]));
  const ids = nameIdIndex(chauffeurs);
  const groepen = new Map<string, { dag: string; code: string; nu: Set<string>; straks: Set<string> }>();

  function verzamel(rijen: PlanningMatrixRow[], kant: 'nu' | 'straks') {
    const maanden = new Map<string, PlanningMatrixRow[]>();
    for (const rij of rijen) {
      const dag = rij.source_date;
      if (dag < van || dag > tot) continue;
      const maand = dag.slice(0, 7);
      if (!maanden.has(maand)) maanden.set(maand, []);
      maanden.get(maand)!.push(rij);
      // Een onleesbare kolom verdwijnt van het bord. Meld dan geen
      // toevoeging, verwijdering of lege vergelijking met schijnzekerheid.
      for (const [houder, code] of Object.entries(rij.assignments)) {
        if (isCodeDienst(code, dag) && !ids.has(toLookupToken(houder)) && !ids.has(sortedNameToken(houder))) return false;
      }
    }
    for (const [maand, rows] of maanden) {
      const { cells } = berekenCelWaarheid(maand, { ...bron, rows, codes: bron.planningCodes, swaps, leave: [] });
      for (const [id, dagen] of Object.entries(cells)) {
        for (const [dag, cel] of Object.entries(dagen)) {
          if (!cel.codeDienst || cel.kind !== 'service') continue;
          const sleutel = dag + '/' + toLookupToken(cel.code);
          const groep = groepen.get(sleutel) ?? { dag, code: cel.code.toUpperCase(), nu: new Set<string>(), straks: new Set<string>() };
          groep[kant].add(id);
          groepen.set(sleutel, groep);
        }
      }
    }
    return true;
  }

  // De vervanging omvat ook dagen die in de nieuwe Excel ontbreken.
  if (!verzamel(straks, 'straks') || !verzamel(matrix, 'nu')) return null;
  const namen = (houders: Set<string>) => [...houders].map(id => naam.get(id)!).sort((a, b) => a.localeCompare(b, 'nl'));
  const wijzigingen: ImportCodeWijziging[] = [];
  for (const groep of groepen.values()) {
    if (groep.nu.size === groep.straks.size && [...groep.nu].every(id => groep.straks.has(id))) continue;
    wijzigingen.push({ dag: groep.dag, code: groep.code, nu: namen(groep.nu), straks: namen(groep.straks) });
  }
  return wijzigingen.sort((a, b) => a.dag.localeCompare(b.dag) || a.code.localeCompare(b.code, 'nl', { numeric: true }));
}
