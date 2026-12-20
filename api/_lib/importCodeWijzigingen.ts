import type { ImportCodeWijziging } from '../../shared/importCodeWijziging.js';
import { berekenCelWaarheid, chauffeursVoorBord } from './celWaarheid.js';
import { nameIdIndex, sortedNameToken, toLookupToken } from './helpers.js';
import type { laadOpbouwBron } from './storage.js';
import type { PlanningMatrixRow, SwapRecord } from './types.js';

type BordBron = {
  bron: Awaited<ReturnType<typeof laadOpbouwBron>>;
  swaps: SwapRecord[];
  isCodeDienst: (code: unknown, dag: string) => boolean;
};

/** De toewijzingen na alle ruilen, vóór ziekte of verlof een cel bedekt.
 * Ook bij een onleesbare kolom blijven de andere opdrachten bruikbaar voor
 * waarschuwingen. Alleen de vergelijking van twee borden vereist volledigheid. */
export function berekenCodeBord({ bron, swaps, isCodeDienst }: BordBron, rijen: PlanningMatrixRow[]) {
  const ids = nameIdIndex(chauffeursVoorBord(bron.users));
  const maanden = new Map<string, PlanningMatrixRow[]>();
  const metCodedienst = new Set<string>();
  const opdrachten: { date: string; driverId: string; line: string }[] = [];
  let volledig = true;
  for (const rij of rijen) {
    const dag = rij.source_date;
    const maand = dag.slice(0, 7);
    if (!maanden.has(maand)) maanden.set(maand, []);
    maanden.get(maand)!.push(rij);
    for (const [houder, code] of Object.entries(rij.assignments)) {
      if (!isCodeDienst(code, dag)) continue;
      metCodedienst.add(maand);
      if (!ids.has(toLookupToken(houder)) && !ids.has(sortedNameToken(houder))) volledig = false;
    }
  }
  for (const [maand, rows] of maanden) {
    // Een ruil verplaatst een bestaande opdracht. Een maand zonder
    // codediensten hoeft ook bij een grote Excel geen bord op te bouwen.
    if (!metCodedienst.has(maand)) continue;
    const { cells } = berekenCelWaarheid(maand, { ...bron, rows, codes: bron.planningCodes, swaps, leave: [] });
    for (const [driverId, dagen] of Object.entries(cells)) {
      for (const [date, cel] of Object.entries(dagen)) {
        if (cel.codeDienst && cel.kind === 'service') opdrachten.push({ date, driverId, line: cel.code });
      }
    }
  }
  // Het bord groepeert per chauffeur. De planner ziet de eerste dagen eerst.
  opdrachten.sort((a, b) => a.date.localeCompare(b.date));
  return { opdrachten, volledig };
}

/** Vergelijk het voorgestelde bord uit de importcontrole met het huidige
 * bord over het hele vervangingsbereik, ook dagen die uit Excel verdwijnen. */
export function berekenCodeWijzigingen({ matrix, van, tot, straks, ...invoer }: BordBron & {
  matrix: PlanningMatrixRow[];
  van: string;
  tot: string;
  straks: ReturnType<typeof berekenCodeBord>;
}): ImportCodeWijziging[] | null {
  if (!straks.volledig) return null;
  const nu = berekenCodeBord(invoer, matrix.filter(r => r.source_date >= van && r.source_date <= tot));
  if (!nu.volledig) return null;
  const naam = new Map(chauffeursVoorBord(invoer.bron.users).map(c => [c.id, c.name]));
  const groepen = new Map<string, { dag: string; code: string; nu: Set<string>; straks: Set<string> }>();
  for (const kant of ['straks', 'nu'] as const) {
    const bord = kant === 'straks' ? straks : nu;
    for (const { date: dag, driverId, line } of bord.opdrachten) {
      const sleutel = dag + '/' + toLookupToken(line);
      const groep = groepen.get(sleutel) ?? { dag, code: line.toUpperCase(), nu: new Set<string>(), straks: new Set<string>() };
      groep[kant].add(driverId);
      groepen.set(sleutel, groep);
    }
  }
  const namen = (houders: Set<string>) => [...houders].map(id => naam.get(id)!).sort((a, b) => a.localeCompare(b, 'nl'));
  const wijzigingen: ImportCodeWijziging[] = [];
  for (const groep of groepen.values()) {
    if (groep.nu.size === groep.straks.size && [...groep.nu].every(id => groep.straks.has(id))) continue;
    wijzigingen.push({ dag: groep.dag, code: groep.code, nu: namen(groep.nu), straks: namen(groep.straks) });
  }
  return wijzigingen.sort((a, b) => a.dag.localeCompare(b.dag) || a.code.localeCompare(b.code, 'nl', { numeric: true }));
}
