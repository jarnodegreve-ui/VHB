export type DubbelTijdvak = { dienst: string; startTime: string; endTime: string };

/** Eén chauffeur met meerdere dienstnummers of herhaalde tijdvakken op dezelfde dienstdatum.
 * Alleen de ruilen die een betrokken deel echt verplaatst hebben. */
export type ImportDienstconflict = {
  date: string;
  driverId: string;
  driverName: string;
  diensten: string[];
  dubbeleTijdvakken?: DubbelTijdvak[];
  ruilen: { id: string; dienst: string; van: string; naar: string }[];
};

export function tijdvakTekst({ dienst, startTime, endTime }: DubbelTijdvak) {
  return `dienst ${dienst} (${startTime}–${endTime})`;
}

/** Dezelfde reden bij bevestiging en heropbouw, ook als beide fouten tegelijk voorkomen. */
export function dienstconflictTekst({ diensten, dubbeleTijdvakken }: Pick<ImportDienstconflict, 'diensten' | 'dubbeleTijdvakken'>) {
  const redenen = [];
  if (diensten.length > 1) redenen.push(`meerdere diensten (${diensten.join(', ')})`);
  if (dubbeleTijdvakken?.length) redenen.push(`${dubbeleTijdvakken.map(tijdvakTekst).join(', ')} dubbel`);
  return redenen.join(' en ');
}
