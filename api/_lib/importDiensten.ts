import type { GedeeldeCodedienst, ImportDienstconflict } from '../../shared/importDienstconflict.js';
import { toLookupToken } from './helpers.js';
import { dienstconflictenNaRuilen } from './eindplanning.js';
import { reapplyApprovedSwaps } from './planningHeropbouw.js';
import type { CodeOpdracht, SwapRecord } from './types.js';
import type { buildPlanningFromMatrix } from './storage.js';

/** Voorbeeld en bevestiging gebruiken dezelfde berekening. De aanroeper
 * schrijft bij een geldige import precies deze gewijzigde regels weg. */
export async function verwerkImportRuilen(
  opbouw: Awaited<ReturnType<typeof buildPlanningFromMatrix>>, naamVan: (id: string) => string,
  swaps?: SwapRecord[], ookVoorbij = false,
) {
  const { shifts, codeStand } = opbouw;
  const excelHouder = new Map(codeStand.opdrachten.map(c => [c.sleutel, c.driverId]));
  const voorRuilen = shifts.map(({ id, date, line, driverId }) => ({ id, date, line, driverId }));
  // De vervanging gebruikt de vroegste en laatste geselecteerde dag, ook
  // wanneer de Excel niet chronologisch is. Sorteer alleen de kopie.
  const dagen = [...codeStand.dagen].filter(Boolean).sort();
  const bereik = { van: dagen[0], tot: dagen[dagen.length - 1] };
  const perDeel = new Map<string, ImportDienstconflict['ruilen']>();
  const volgorde = new Map<string, number>();
  const reapplied = await reapplyApprovedSwaps(opbouw, bereik, (regelId, ruil, van, naar, dienst) => {
    if (!volgorde.has(ruil.id)) volgorde.set(ruil.id, volgorde.size);
    const reeks = perDeel.get(regelId) ?? [];
    reeks.push({ id: ruil.id, dienst, van: naamVan(van), naar: naamVan(naar) });
    perDeel.set(regelId, reeks);
  }, swaps, ookVoorbij);

  // Pas na de laatste ruil. Eén ruil van een gesplitste dienst wordt per
  // deel gemeld, maar de planner hoeft die ruil maar één keer te zien.
  function ruilenVoor(sleutels: string[]) {
    const ruilen = new Map<string, ImportDienstconflict['ruilen'][number]>();
    for (const sleutel of sleutels) {
      for (const ruil of perDeel.get(sleutel) ?? []) {
        ruilen.set(JSON.stringify([ruil.id, toLookupToken(ruil.dienst)]), ruil);
      }
    }
    // De kolommen in Excel hoeven niet in de volgorde van de ruilen te staan.
    return [...ruilen.values()].sort((a, b) => volgorde.get(a.id)! - volgorde.get(b.id)!);
  }
  const dienstConflicten: ImportDienstconflict[] = dienstconflictenNaRuilen({
    voorRuilen, naRuilen: shifts, codeOpdrachten: codeStand.opdrachten,
  }).map(({ date, driverId, diensten, delen, dubbeleTijdvakken, codes = [] }) => {
    const ruilen = ruilenVoor([...delen.map(d => d.id), ...codes.map(c => c.sleutel)]);
    return { date, driverId, driverName: naamVan(driverId), diensten, dubbeleTijdvakken, ruilen };
  });

  // Alleen bij een nieuwe import. Op het maandbord kan de historische
  // weergave twee opdrachten weer over twee personen verdelen.
  const gedeeldeCodediensten: GedeeldeCodedienst[] = [];
  for (const groep of dubbeleCodes(codeStand.opdrachten)) {
    const { date, driverId, line } = groep[0];
    const houders = new Set(groep.map(c => excelHouder.get(c.sleutel)!));
    const ruilen = ruilenVoor(groep.map(c => c.sleutel));
    if (houders.size < 2 || !ruilen.length) continue;
    const kolommen = [...houders].map(naamVan).sort((a, b) => a.localeCompare(b, 'nl'));
    const dienst = toLookupToken(line).toUpperCase();
    if (/^EEK\d+$/.test(dienst)) {
      let conflict = dienstConflicten.find(c => c.driverId === driverId && c.date === date);
      if (!conflict) {
        conflict = { date, driverId, driverName: naamVan(driverId), diensten: [dienst], ruilen };
        dienstConflicten.push(conflict);
      }
      (conflict.dubbeleSchoolritten ??= []).push({ dienst, kolommen });
    } else if (dienst === 'BUR' || dienst === 'GAR' || dienst === 'BD') {
      gedeeldeCodediensten.push({ date, dienst, kolommen, ruilen });
    }
  }
  return { reapplied, dienstConflicten, gedeeldeCodediensten };
}

/** Alleen opdrachten die na alle overnames bij dezelfde chauffeur uitkomen.
 * Een losse derde houder op dezelfde dag hoort niet bij deze ruil. */
function dubbeleCodes(opdrachten: CodeOpdracht[]) {
  const groepen = new Map<string, CodeOpdracht[]>();
  for (const c of opdrachten) {
    const sleutel = JSON.stringify([c.date, c.driverId, toLookupToken(c.line)]);
    const groep = groepen.get(sleutel) ?? [];
    groep.push(c);
    groepen.set(sleutel, groep);
  }
  return [...groepen.values()].filter(groep => groep.length > 1);
}
