import { berekenCelWaarheid, type CelWaarheidInvoer } from "./celWaarheid.js";
import { laadBordVast } from "./codeDienst.js";
import { getLeaveData, getPlanningBordRijen, getSwapsData } from "./storage.js";

/** Een ruilketen kan bij een collega beginnen. Bereken daarom eerst het
 * volledige bord, maar stuur uitsluitend de zichtbare eigen opdrachten terug.
 * Afwezigheden liggen pas ná alle overdrachten en zijn per chauffeur. */
export function eigenCodeDiensten(id: string, bron: CelWaarheidInvoer) {
  const uit: { date: string; code: string; label: string }[] = [];
  const perMaand = new Map<string, CelWaarheidInvoer["rows"]>();
  for (const rij of bron.rows) {
    const maand = rij.source_date.slice(0, 7);
    if (!perMaand.has(maand)) perMaand.set(maand, []);
    perMaand.get(maand)!.push(rij);
  }
  for (const [maand, rows] of perMaand) {
    const { cells } = berekenCelWaarheid(maand, { ...bron, rows });
    for (const [date, cel] of Object.entries(cells[id] ?? {})) {
      if (cel.kind === "service" && cel.codeDienst) uit.push({ date, code: cel.code, label: cel.label });
    }
  }
  return uit.sort((a, b) => a.date.localeCompare(b.date));
}

export async function laadEigenCodeDiensten(id: string) {
  const [basis, rows, swaps, leave] = await Promise.all([
    laadBordVast(), getPlanningBordRijen(), getSwapsData(), getLeaveData({ userId: id }),
  ]);
  return eigenCodeDiensten(id, { ...basis, rows, swaps, leave });
}
