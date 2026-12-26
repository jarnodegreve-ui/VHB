import { downloadBlob, notify } from '../../lib/ui';
import { csvTekst } from '../../lib/csv';
import { formatDatumDMJ } from '../../lib/format';
import { normalizePlanningToken } from '../../lib/planning';
import type { MatrixControle, MatrixRij } from './matrixControle';

/** De knop "Exporteer problemen": elke onbekende code en elke naam zonder gebruiker, over alle ingelezen dagen. */
export function exporteerProblemen(deferredRows: MatrixRij[], derived: MatrixControle) {
  const problemReportRows = deferredRows.flatMap((row) => {
    const formattedDate = formatDatumDMJ(row.source_date);
    const unknownRows = (Object.entries(row.assignments || {}) as Array<[string, string]>)
      .filter(([, code]) => {
        const normalizedCode = normalizePlanningToken(code);
        return normalizedCode.length > 0 && !derived.opDag(row.source_date)?.nummers.has(normalizedCode) && !derived.planningCodeLookup.has(normalizedCode);
      })
      .map(([driver, code]) => ({
        date: formattedDate,
        dayType: row.day_type || '',
        type: 'onbekende_code',
        driver,
        code,
        details: 'Geen match in Dienstoverzicht of Planningscodes',
      }));
    const unmatchedRows = Object.keys(row.assignments || {})
      .filter((driver) => (derived.daySummaryByDate.get(row.source_date)?.unmatchedDrivers || []).includes(driver))
      .map((driver) => ({
        date: formattedDate,
        dayType: row.day_type || '',
        type: 'niet_gematchte_chauffeur',
        driver,
        code: row.assignments?.[driver] || '',
        details: 'Geen match met gebruikerslijst',
      }));
    return [...unknownRows, ...unmatchedRows];
  });

  if (problemReportRows.length === 0) {
    notify('Er zijn momenteel geen problemen om te exporteren.', 'info');
    return;
  }

  const header = ['datum', 'dagtype', 'type', 'chauffeur', 'code', 'details'];
  // csvTekst: chauffeursnaam/code/details komen uit de Excel — formule-guard.
  const csv = csvTekst([
    header,
    ...problemReportRows.map((row) => [row.date, row.dayType, row.type, row.driver, row.code, row.details]),
  ], ';');

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  void downloadBlob('planning-matrix-problemen.csv', blob);
}
