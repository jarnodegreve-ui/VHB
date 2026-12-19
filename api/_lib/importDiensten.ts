import type { ImportDienstconflict } from '../../shared/importDienstconflict.js';
import { dienstconflictenNaRuilen } from './eindplanning.js';
import { reapplyApprovedSwaps } from './planningHeropbouw.js';
import type { ShiftRecord } from './types.js';

/** Voorbeeld en bevestiging gebruiken dezelfde berekening. De aanroeper
 * schrijft bij een geldige import precies deze gewijzigde regels weg. */
export async function verwerkImportRuilen(
  shifts: ShiftRecord[], datums: string[], naamVan: (id: string) => string,
) {
  const voorRuilen = shifts.map(({ id, date, line, driverId }) => ({ id, date, line, driverId }));
  // De vervanging gebruikt de vroegste en laatste geselecteerde dag, ook
  // wanneer de Excel niet chronologisch is. Sorteer alleen de kopie.
  const dagen = [...datums].sort();
  const bereik = { van: dagen[0], tot: dagen[dagen.length - 1] };
  const perDeel = new Map<string, ImportDienstconflict['ruilen']>();
  const reapplied = await reapplyApprovedSwaps(shifts, bereik, (regelId, ruil, van, naar, dienst) => {
    const reeks = perDeel.get(regelId) ?? [];
    reeks.push({ id: ruil.id, dienst, van: naamVan(van), naar: naamVan(naar) });
    perDeel.set(regelId, reeks);
  });

  // Pas na de laatste ruil. Eén ruil van een gesplitste dienst wordt per
  // deel gemeld, maar de planner hoeft die ruil maar één keer te zien.
  const dienstConflicten: ImportDienstconflict[] = dienstconflictenNaRuilen({ voorRuilen, naRuilen: shifts })
    .map(({ date, driverId, diensten, delen }) => {
      const ruilen = new Map<string, ImportDienstconflict['ruilen'][number]>();
      for (const deel of delen) {
        for (const ruil of perDeel.get(deel.id) ?? []) {
          ruilen.set(JSON.stringify([ruil.id, ruil.dienst]), ruil);
        }
      }
      return { date, driverId, driverName: naamVan(driverId), diensten, ruilen: [...ruilen.values()] };
    });
  return { reapplied, dienstConflicten };
}
