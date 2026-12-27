import { toLookupToken } from './helpers.js';
import { berekenCodeBord } from './importCodeWijzigingen.js';
import { verwerkImportRuilen } from './importDiensten.js';
import { getLeaveData, getSwapsData, type bouwPlanningUitMatrix, type laadOpbouwBron } from './storage.js';
import type { PlanningMatrixRow } from './types.js';

/** Voorbeeld en bevestiging controleren elk hun eigen actuele invoer.
 * Dezelfde ruilen verplaatsen de tijdregels en bepalen het maandbord.
 * De controle wijzigt de houders in de opbouw die de import daarna opslaat. */
export async function controleerImport(
  bron: Awaited<ReturnType<typeof laadOpbouwBron>>,
  rows: PlanningMatrixRow[],
  opbouw: ReturnType<typeof bouwPlanningUitMatrix>,
  /** Alleen Zet terug: zie reapplyApprovedSwaps. */
  ookVoorbij = false,
) {
  const [leave, swaps] = await Promise.all([getLeaveData(), getSwapsData()]);
  const namen = new Map(bron.users.map(u => [String(u.id), u.name]));
  const naamVan = (id: string) => namen.get(String(id)) || `Onbekend (${id})`;
  const goedgekeurd = leave.filter(l => l.status === 'approved');
  const gepland = goedgekeurd.filter(l => l.type !== 'ziekte');
  const ziekte = goedgekeurd.filter(l => l.type === 'ziekte');

  // Houd verlof in Excel apart van verlof dat pas na de ruil botst.
  // Alleen gepland verlof bij een dienst met uren blokkeert de import.
  const matrixConflicts = verlofConflictsIn(opbouw.shifts, gepland, naamVan);
  const { reapplied, dienstConflicten, gedeeldeCodediensten } = await verwerkImportRuilen(opbouw, naamVan, swaps, ookVoorbij);
  const verlofConflicts = verlofConflictsIn(opbouw.shifts, gepland, naamVan);
  const matrixKeys = new Set(matrixConflicts.map(verlofConflictKey));
  const replayConflicts = verlofConflicts.filter(c => !matrixKeys.has(verlofConflictKey(c)));

  const bordBron = { bron, swaps, isCodeDienst: opbouw.codeStand.isCodeDienst };
  const straks = berekenCodeBord(bordBron, rows);
  // Bij twee verschillende nummers is de import al geblokkeerd. Eén bordcel
  // kan dan niet alle conflicterende opdrachten tonen. Blijf ze allebei melden
  // bij de betrokken chauffeur. verlofConflictsIn ontdubbelt per dag en code.
  const dubbel = new Set(dienstConflicten.filter(c => c.diensten.length > 1).map(verlofConflictKey));
  const codes = dubbel.size
    ? [...straks.opdrachten, ...opbouw.codeStand.opdrachten.filter(c => dubbel.has(verlofConflictKey(c)))]
    : straks.opdrachten;
  return {
    reapplied, dienstConflicten, gedeeldeCodediensten, matrixConflicts, replayConflicts, verlofConflicts, bordBron, straks, leave,
    verlofBijCodediensten: verlofConflictsIn(codes, gepland, naamVan),
    ziekteDiensten: verlofConflictsIn([...opbouw.shifts, ...codes], ziekte, naamVan),
  };
}

const verlofConflictKey = (c: { driverId: string; date: string }) => `${c.driverId}|${c.date}`;

const verlofConflictsIn = (
  shifts: Array<{ driverId: string; date: string; line: string }>,
  approvedLeave: Array<{ userId: string; startDate: string; endDate: string }>,
  naamVan: (id: string) => string,
) => {
  const uit: {
    driverId: string; driverName: string; date: string; serviceNumber: string;
    leaveStart: string; leaveEnd: string;
  }[] = [];
  if (!approvedLeave.length) return uit;
  // Eén melding per chauffeur, dienstdatum en nummer, ook bij meerdere delen.
  const gezien = new Set<string>();
  for (const shift of shifts) {
    const sleutel = `${shift.driverId}|${shift.date}|${toLookupToken(shift.line)}`;
    if (gezien.has(sleutel)) continue;
    const overlap = approvedLeave.find((l) =>
      String(l.userId) === String(shift.driverId) &&
      l.startDate <= shift.date &&
      l.endDate >= shift.date,
    );
    if (overlap) {
      gezien.add(sleutel);
      uit.push({
        driverId: shift.driverId,
        driverName: naamVan(shift.driverId),
        date: shift.date,
        serviceNumber: shift.line,
        leaveStart: overlap.startDate,
        leaveEnd: overlap.endDate,
      });
    }
  }
  return uit;
};
