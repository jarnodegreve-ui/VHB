import type { PlanningCode, PlanningMatrixRow, Service, User } from '../../types';
import { formatDatumDMJ, formatDayLong, WEEKDAY_SHORT_SUN } from '../../lib/format';
import { normalizePlanningToken, sortedNameToken } from '../../lib/planning';

/** "wo 17/09/2026": weekdag + dag/maand/jaar, nooit een rauwe of lokale datumnotatie. */
export const dagKort = (iso: string) => {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? formatDatumDMJ(iso) : `${WEEKDAY_SHORT_SUN[d.getDay()]} ${formatDatumDMJ(iso)}`;
};
/** "woensdag 17 september 2026": de kop van de gekozen dag. */
export const dagLang = (iso: string) => formatDayLong(iso, true);

/** De ingelezen rijen in een vaste vorm: tekst waar tekst hoort, en altijd een lijst met codes per chauffeur. */
export const veiligeRijen = (rows: PlanningMatrixRow[]) => rows.map((row) => ({
  ...row,
  source_date: String(row.source_date ?? ''),
  day_type: String(row.day_type ?? ''),
  assignments: row.assignments && typeof row.assignments === 'object' && !Array.isArray(row.assignments)
    ? Object.fromEntries(Object.entries(row.assignments).map(([driver, code]) => [String(driver), String(code ?? '')]))
    : {},
}));

/** Per dag en over alle dagen: hoeveel diensten er herkend zijn, welke codes niemand kent en welke namen geen gebruiker hebben. */
export function berekenControle(deferredRows: MatrixRij[], services: Service[], planningCodes: PlanningCode[], users: User[]) {
  const serviceCodeLookup = new Set(services.map((service) => normalizePlanningToken(service.serviceNumber)));
  const planningCodeLookup = new Set(planningCodes.map((code) => normalizePlanningToken(code.code)));
  // Zowel de directe token als de volgorde-onafhankelijke sleutel, exact
  // zoals de server (idByNameKey) — anders telt een omgekeerde naamvolgorde
  // of accentverschil hier onterecht als "niet-gematchte chauffeur".
  const knownDriverLookup = new Set<string>();
  for (const user of users) {
    const token = normalizePlanningToken(user.name);
    if (token.length > 0) {
      knownDriverLookup.add(token);
      knownDriverLookup.add(sortedNameToken(user.name));
    }
  }

  const globalUnknownCodeSet = new Set<string>();
  const globalUnmatchedDriverSet = new Set<string>();
  const generatedServicesPerDay = new Map<string, number>();
  const daySummaryByDate = new Map<string, {
    assignmentCount: number;
    generatedServices: number;
    unknownCodeCount: number;
    unmatchedDriverCount: number;
    unmatchedDrivers: string[];
  }>();
  for (const row of deferredRows) {
    const assignmentsEntries = Object.entries(row.assignments || {}) as Array<[string, string]>;
    let generatedServices = 0;
    let unknownCodeCount = 0;
    let unmatchedDriverCount = 0;
    const unmatchedDrivers: string[] = [];

    for (const [driver, code] of assignmentsEntries) {
      const normalizedCode = normalizePlanningToken(code);
      const normalizedDriver = normalizePlanningToken(driver);
      const hasKnownDriver = normalizedDriver.length > 0 &&
        (knownDriverLookup.has(normalizedDriver) || knownDriverLookup.has(sortedNameToken(driver)));
      const isKnownService = normalizedCode.length > 0 && serviceCodeLookup.has(normalizedCode);
      const isKnownPlanningCode = normalizedCode.length > 0 && planningCodeLookup.has(normalizedCode);

      if (isKnownService) {
        generatedServices += 1;
      }

      if (normalizedCode.length > 0 && !isKnownService && !isKnownPlanningCode) {
        unknownCodeCount += 1;
        globalUnknownCodeSet.add(normalizedCode);
      }

      if (normalizedDriver.length > 0 && !hasKnownDriver) {
        unmatchedDriverCount += 1;
        unmatchedDrivers.push(driver);
        globalUnmatchedDriverSet.add(driver);
      }
    }

    generatedServicesPerDay.set(row.source_date, generatedServices);
    daySummaryByDate.set(row.source_date, {
      assignmentCount: assignmentsEntries.length,
      generatedServices,
      unknownCodeCount,
      unmatchedDriverCount,
      unmatchedDrivers: unmatchedDrivers.sort((a, b) => a.localeCompare(b)),
    });
  }

  const rowsWithAssignments = deferredRows.filter((row) => (daySummaryByDate.get(row.source_date)?.assignmentCount || 0) > 0);
  const rowsWithIssues = deferredRows.filter((row) => {
    const summary = daySummaryByDate.get(row.source_date);
    return !!summary && (summary.unknownCodeCount > 0 || summary.unmatchedDriverCount > 0);
  });

  return {
    serviceCodeLookup,
    planningCodeLookup,
    daySummaryByDate,
    generatedServicesPerDay,
    globalUnknownCodes: Array.from(globalUnknownCodeSet).sort((a, b) => a.localeCompare(b)),
    globalUnmatchedDrivers: Array.from(globalUnmatchedDriverSet).sort((a, b) => a.localeCompare(b)),
    rowsWithAssignments,
    rowsWithIssues,
    totalGeneratedServices: Array.from<number>(generatedServicesPerDay.values()).reduce<number>((sum, value) => sum + value, 0),
  };
}

export type MatrixRij = ReturnType<typeof veiligeRijen>[number];
export type MatrixControle = ReturnType<typeof berekenControle>;

/** Wat meer dan één onderdeel van het scherm kan doen: een code toevoegen of naar een ander scherm gaan. */
export type MatrixActies = {
  /** Ontbreekt buiten de app-schil: dan staat er nergens een toevoegknop. */
  savePlanningCodes: ((codes: PlanningCode[]) => Promise<boolean>) | undefined;
  openNieuweCode: (code: string) => void;
  canOpenUserManagement: boolean;
  onOpenPlanningCodes: () => void;
  onOpenServiceOverview: () => void;
  onOpenUserManagement: () => void;
};
