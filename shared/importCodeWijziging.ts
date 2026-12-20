/** Eén verdeling per datum en werkcode. Bij meerdere houders is er
 * geen eenduidige koppeling tussen vertrekkers en nieuwe chauffeurs. */
export type ImportCodeWijziging = {
  dag: string;
  code: string;
  nu: string[];
  straks: string[];
};
