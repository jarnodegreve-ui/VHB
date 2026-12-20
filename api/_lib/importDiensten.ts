import type { ImportDienstconflict } from '../../shared/importDienstconflict.js';
import { dienstconflictenNaRuilen } from './eindplanning.js';
import { reapplyApprovedSwaps } from './planningHeropbouw.js';
import type { SwapRecord } from './types.js';
import type { buildPlanningFromMatrix } from './storage.js';

/** Voorbeeld en bevestiging gebruiken dezelfde berekening. De aanroeper
 * schrijft bij een geldige import precies deze gewijzigde regels weg. */
export async function verwerkImportRuilen(
  opbouw: Awaited<ReturnType<typeof buildPlanningFromMatrix>>, naamVan: (id: string) => string,
  swaps?: SwapRecord[],
) {
  const { shifts, codeStand } = opbouw;
  const voorRuilen = shifts.map(({ id, date, line, driverId }) => ({ id, date, line, driverId }));
  // De vervanging gebruikt de vroegste en laatste geselecteerde dag, ook
  // wanneer de Excel niet chronologisch is. Sorteer alleen de kopie.
  const dagen = [...codeStand.dagen].filter(Boolean).sort();
  const bereik = { van: dagen[0], tot: dagen[dagen.length - 1] };
  const perDeel = new Map<string, ImportDienstconflict['ruilen']>();
  const reapplied = await reapplyApprovedSwaps(opbouw, bereik, (regelId, ruil, van, naar, dienst) => {
    const reeks = perDeel.get(regelId) ?? [];
    reeks.push({ id: ruil.id, dienst, van: naamVan(van), naar: naamVan(naar) });
    perDeel.set(regelId, reeks);
  }, swaps);

  // Pas na de laatste ruil. Eén ruil van een gesplitste dienst wordt per
  // deel gemeld, maar de planner hoeft die ruil maar één keer te zien.
  const dienstConflicten: ImportDienstconflict[] = dienstconflictenNaRuilen({
    voorRuilen, naRuilen: shifts, codeOpdrachten: codeStand.opdrachten,
  }).map(({ date, driverId, diensten, delen, dubbeleTijdvakken, codes = [] }) => {
    const ruilen = new Map<string, ImportDienstconflict['ruilen'][number]>();
    for (const sleutel of [...delen.map(d => d.id), ...codes.map(c => c.sleutel)]) {
      for (const ruil of perDeel.get(sleutel) ?? []) {
        ruilen.set(JSON.stringify([ruil.id, ruil.dienst]), ruil);
      }
    }
    return { date, driverId, driverName: naamVan(driverId), diensten, dubbeleTijdvakken, ruilen: [...ruilen.values()] };
  });
  return { reapplied, dienstConflicten };
}
