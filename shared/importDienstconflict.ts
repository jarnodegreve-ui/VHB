/** Eén chauffeur met meerdere dienstnummers op dezelfde dienstdatum.
 * Alleen de ruilen die een betrokken deel echt verplaatst hebben. */
export type ImportDienstconflict = {
  date: string;
  driverId: string;
  driverName: string;
  diensten: string[];
  ruilen: { id: string; dienst: string; van: string; naar: string }[];
};
