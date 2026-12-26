import type { Shift } from '../../types';
import { leesCodeWijzigingen } from '../ImportCodeWijzigingen';
import type { ImportPlan } from '../ImportPlanChauffeurs';
import type { MatrixVoorbeeld } from './matrixVoorbeeld';

const ISO_DAG = /^\d{4}-\d{2}-\d{2}$/;
const isTekstLijst = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string');

/**
 * Het plan uit het antwoord van het voorbeeld, of null. Niets raden: ontbreekt
 * het plan (oudere server, geblokkeerd, niet te berekenen) of heeft het een
 * onverwachte vorm, dan is er geen plan en zegt het scherm dat. De totalen
 * van de server moeten bij zijn lijst passen (aantal chauffeurs, dagen, en
 * per soort): "geen wijzigingen" staat er alleen als de server dat echt zei.
 */
function leesImportPlan(ruw: any): ImportPlan | null {
  const totaal = ruw?.totaal;
  const chauffeurs = ruw?.chauffeurs;
  if (!totaal || !Array.isArray(chauffeurs)) return null;
  const tel: Record<string, number> = { erbij: 0, weg: 0, gewijzigd: 0 };
  let dagen = 0;
  for (const c of chauffeurs) {
    if (typeof c?.id !== 'string' || typeof c.naam !== 'string' || !Array.isArray(c.dagen) || c.dagen.length === 0) return null;
    for (const d of c.dagen) {
      if (typeof d?.dag !== 'string' || !ISO_DAG.test(d.dag) || !isTekstLijst(d.was) || !isTekstLijst(d.wordt) || typeof tel[d.soort] !== 'number') return null;
      tel[d.soort] += 1;
      dagen += 1;
    }
  }
  if (totaal.chauffeurs !== chauffeurs.length || totaal.dagen !== dagen || Object.keys(tel).some((soort) => totaal[soort] !== tel[soort])) return null;
  return { totaal, chauffeurs };
}

/**
 * Het antwoord van de server als voorbeeld voor deze periode. Wat ontbreekt, wordt nul of leeg, ook een lijst die er geen is.
 * Een plan of codewijzigingen die ontbreken of niet kloppen, worden null: het scherm zegt dan dat ze niet berekend konden
 * worden, nooit "geen wijzigingen".
 */
export const previewToState = (data: any, periode: { van: string; tot: string }) => ({
  dienstConflicten: Array.isArray(data.dienstConflicten) ? data.dienstConflicten : [],
  gedeeldeCodediensten: Array.isArray(data.gedeeldeCodediensten) ? data.gedeeldeCodediensten : [],
  importedDays: data.importedDays || 0,
  detectedDrivers: data.detectedDrivers || 0,
  generatedShifts: data.generatedShifts || 0,
  matchedServices: data.matchedServices || 0,
  skippedAbsences: data.skippedAbsences || 0,
  startDate: data.startDate || null,
  endDate: data.endDate || null,
  fileStartDate: data.fileStartDate || null,
  fileEndDate: data.fileEndDate || null,
  importedDates: Array.isArray(data.importedDates) ? data.importedDates : [],
  existingStart: data.existingStart || null,
  existingEnd: data.existingEnd || null,
  replacedExistingDays: data.replacedExistingDays || 0,
  retainedDays: data.retainedDays || 0,
  unknownCodes: Array.isArray(data.unknownCodes) ? data.unknownCodes : [],
  unmatchedDrivers: Array.isArray(data.unmatchedDrivers) ? data.unmatchedDrivers : [],
  verlofBijCodediensten: Array.isArray(data.verlofBijCodediensten) ? data.verlofBijCodediensten : [],
  verlofConflicts: Array.isArray(data.verlofConflicts) ? data.verlofConflicts : [],
  ziekteDiensten: Array.isArray(data.ziekteDiensten) ? data.ziekteDiensten : [],
  controleMelding: typeof data.controleMelding === 'string' ? data.controleMelding : undefined,
  servicesWithoutSegments: Array.isArray(data.servicesWithoutSegments) ? data.servicesWithoutSegments : [],
  perDriver: Array.isArray(data.perDriver) ? data.perDriver : [],
  parserWaarschuwingen: Array.isArray(data.parserWaarschuwingen) ? data.parserWaarschuwingen : [],
  chauffeursNieuw: Array.isArray(data.chauffeursNieuw) ? data.chauffeursNieuw : [],
  chauffeursVerdwenen: Array.isArray(data.chauffeursVerdwenen) ? data.chauffeursVerdwenen : [],
  ziekTeRegistreren: Array.isArray(data.ziekTeRegistreren) ? data.ziekTeRegistreren : [],
  verwachtingsCheck: Array.isArray(data.verwachtingsCheck) ? data.verwachtingsCheck : [],
  ruilenNietToepasbaar: Array.isArray(data.ruilenNietToepasbaar) ? data.ruilenNietToepasbaar : [],
  plan: leesImportPlan(data.plan),
  codeWijzigingen: leesCodeWijzigingen(data.codeWijzigingen, periode.van, periode.tot),
  planPeriode: periode,
});

/** Wat deze import vervangt en wat blijft staan, naast de planning die nu in het portaal zit. */
export function berekenOverschrijving(matrixPreview: MatrixVoorbeeld | null, shifts: Shift[]) {
  if (!matrixPreview) return null;

  const { startDate, endDate, existingStart, existingEnd } = matrixPreview;
  // Een import vervangt alléén zijn eigen datumbereik: regels binnen het
  // bereik worden vervangen, alles daarbuiten blijft staan.
  const inSpan = (date: string) => Boolean(startDate && endDate && date >= startDate && date <= endDate);
  const affectedExistingShifts = shifts.filter((shift) => shift.date && inSpan(shift.date)).length;

  // Gat tussen de bestaande matrix en dit bestand. Server-bereik gebruiken,
  // niet shifts: dagen met enkel afwezigheidscodes tellen daar wél mee.
  const dayMs = 24 * 60 * 60 * 1000;
  const gapDagen = (van: string, tot: string) => Math.round((Date.parse(tot) - Date.parse(van)) / dayMs) - 1;
  let gap: { van: string; tot: string; dagen: number } | null = null;
  if (startDate && endDate && existingStart && existingEnd) {
    if (startDate > existingEnd && gapDagen(existingEnd, startDate) > 0) {
      gap = { van: existingEnd, tot: startDate, dagen: gapDagen(existingEnd, startDate) };
    } else if (endDate < existingStart && gapDagen(endDate, existingStart) > 0) {
      gap = { van: endDate, tot: existingStart, dagen: gapDagen(endDate, existingStart) };
    }
  }

  return {
    currentShiftCount: shifts.length,
    affectedExistingShifts,
    retainedExistingShifts: shifts.length - affectedExistingShifts,
    incomingShiftCount: matrixPreview.generatedShifts,
    currentStartDate: existingStart,
    currentEndDate: existingEnd,
    gap,
  };
}
