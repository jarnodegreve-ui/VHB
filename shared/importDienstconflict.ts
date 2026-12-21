export type DubbelTijdvak = { dienst: string; startTime: string; endTime: string };
type DubbeleCode = { dienst: string; kolommen: string[] };
type ImportRuil = { id: string; dienst: string; van: string; naar: string };
export type GedeeldeCodedienst = DubbeleCode & { date: string; ruilen: ImportRuil[] };

/** Eén chauffeur met meerdere dienstnummers, herhaalde tijdvakken of een dubbele schoolrit.
 * Alleen de ruilen die een betrokken deel echt verplaatst hebben. */
export type ImportDienstconflict = {
  date: string;
  driverId: string;
  driverName: string;
  diensten: string[];
  dubbeleTijdvakken?: DubbelTijdvak[];
  dubbeleSchoolritten?: DubbeleCode[];
  ruilen: ImportRuil[];
};

export function tijdvakTekst({ dienst, startTime, endTime }: DubbelTijdvak) {
  return `dienst ${dienst} (${startTime}–${endTime})`;
}

/** Dezelfde reden bij bevestiging en heropbouw, ook als beide fouten tegelijk voorkomen. */
export function dienstconflictTekst({ diensten, dubbeleTijdvakken, dubbeleSchoolritten }: Pick<ImportDienstconflict, 'diensten' | 'dubbeleTijdvakken' | 'dubbeleSchoolritten'>) {
  const redenen = [];
  if (diensten.length > 1) redenen.push(`meerdere diensten (${diensten.join(', ')})`);
  if (dubbeleTijdvakken?.length) redenen.push(`${dubbeleTijdvakken.map(tijdvakTekst).join(', ')} dubbel`);
  for (const rit of dubbeleSchoolritten ?? []) redenen.push(`schoolrit ${rit.dienst} dubbel (in Excel bij ${rit.kolommen.join(', ')})`);
  return redenen.join(' en ');
}
