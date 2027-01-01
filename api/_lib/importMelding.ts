import type { LeaveRecord, PlanningMatrixRow, ShiftRecord, SwapRecord } from "./types.js";
import type { laadOpbouwBron } from "./storage.js";
import { berekenCelWaarheid, chauffeursVoorBord } from "./celWaarheid.js";
import { afwezigOp, isTakeoverCode, nameIdIndex, sortedNameToken, toLookupToken } from "./helpers.js";
import { gewijzigdeDagenPerChauffeur, roosterDagAfdrukken } from "./roosterMelding.js";
import { dienstenOpDag } from "../../shared/dienstregeling.js";

/**
 * Wie een seintje krijgt na een import, over welke dagen, en wat er dan staat.
 *
 * Een dienst met uren staat in de planning: het verschil tussen de rijen van
 * voor en na is de gewijzigde dag (roosterMelding.ts). Een codedienst
 * (schoolrit, bureau, garage) en een dienst zonder uren hebben geen rijen. Die
 * staan alleen op het bord, en daar worden de matrix van voor en die van na de
 * import vergeleken, met dezelfde ruilen, codes en dienstregeling.
 *
 * Er wordt niets bewaard om mee te vergelijken: beide borden worden op dat
 * moment met dezelfde code berekend. Een uitrol kan dus geen verschil maken dat
 * er niet is, en de afdrukken van de wachtrij blijven zoals ze waren.
 *
 * Over ziekte gaat nooit een seintje (regel van 06-10). Verlof en andere
 * afwezigheden geven er geen bij.
 */

type Bron = Awaited<ReturnType<typeof laadOpbouwBron>>;
type Invoer = {
  bron: Bron; swaps: SwapRecord[]; isCodeDienst: (code: unknown, dag: string) => boolean;
  leave: LeaveRecord[];
  /** De matrix van voor de import, null als ze niet te lezen was. */
  matrixVoor: PlanningMatrixRow[] | null;
  planningVoor: ShiftRecord[];
  /** Wat de import schrijft: de matrix, en de diensten met uren na de ruilen. */
  matrixNa: PlanningMatrixRow[];
  planningNa: ShiftRecord[];
  van: string | null; tot: string | null;
};
type BordDienst = { driverId: string; date: string; line: string };

export const sleutel = (id: string, dag: string) => `${id}|${dag}`;

/**
 * Een dienst met uren die wegvalt op een dag waarop de chauffeur ziek is, in de
 * Excel of in het portaal. "Je hebt die dag geen dienst meer" gaat dan
 * onrechtstreeks over ziekte. Staat er nog een dienst met uren op zijn naam,
 * dan is het gewoon een andere dienst.
 */
export const verdwijntDoorZiekte = (ziekInExcel: boolean, afwezig: { type: string } | null, heeftUren: boolean) =>
  !heeftUren && (ziekInExcel || afwezig?.type === "ziekte");

/**
 * Bij wie een kolom van de matrix hoort, en wie er op welke dag ziek in staat.
 * Ook de wachtrij en de knop vragen het hier (planningHeropbouw.ts).
 */
export const ziekteInMatrix = (bron: Pick<Bron, "users" | "planningCodes">) => {
  const alle = nameIdIndex(bron.users);
  const opBord = nameIdIndex(chauffeursVoorBord(bron.users));
  const idVan = (naam: string) => {
    for (const index of [opBord, alle]) {
      const id = index.get(toLookupToken(naam)) ?? index.get(sortedNameToken(naam));
      if (id) return id;
    }
    return null;
  };
  const codes = new Map(bron.planningCodes.map((code) => [toLookupToken(code.code), code]));
  /** "ziek", of een andere afwezigheid met ziekte in de omschrijving (herval ziekte). */
  const isZiek = (code: unknown) => {
    const token = toLookupToken(String(code ?? ""));
    const bekend = codes.get(token);
    return token === "ziek" || (!!bekend && bekend.category !== "service" && /ziek/i.test(bekend.description ?? ""));
  };
  /** Wie op welke dag ziek staat in de Excel, wat een ruil er ook over legt. */
  const ziekIn = (rijen: PlanningMatrixRow[]) => new Set(rijen.flatMap((rij) => Object.entries(rij.assignments ?? {})
    .filter(([, code]) => isZiek(code)).map(([naam]) => sleutel(idVan(naam) ?? "", rij.source_date))));
  return { idVan, ziekIn };
};

export const importMelding = (invoer: Invoer) => {
  const { bron, leave, van, tot } = invoer;
  const inPeriode = (dag: unknown) => !!van && !!tot && String(dag) >= van && String(dag) <= tot;
  const { idVan, ziekIn } = ziekteInMatrix(bron);

  const oudDagen = roosterDagAfdrukken(invoer.planningVoor.filter((rij) => inPeriode(rij.date)));
  const nieuwDagen = roosterDagAfdrukken(invoer.planningNa);
  const ziekNa = ziekIn(invoer.matrixNa);
  const dagen = new Map<string, string[]>();
  for (const [id, gewijzigd] of gewijzigdeDagenPerChauffeur(oudDagen, nieuwDagen)) {
    const over = gewijzigd.filter((dag) => !verdwijntDoorZiekte(ziekNa.has(sleutel(id, dag)), afwezigOp(leave, id, dag), !!nieuwDagen.get(id)?.[dag]));
    if (over.length) dagen.set(id, over);
  }

  const uitkomst = { dagen, rijen: invoer.planningNa as Array<ShiftRecord | BordDienst>, hadDiensten: (id: string) => oudDagen.has(id) };
  try {
    const { isCodeDienst } = invoer;
    const diensten = dienstenOpDag(bron.versies, bron.services, (dienst) => toLookupToken(dienst.serviceNumber));
    const isDienst = (code: string, dag: string) => diensten.index(dag).has(toLookupToken(code)) || isCodeDienst(code, dag);
    /** Niets of vrij. Elke andere code zonder dienst is een afwezigheid, ook met het vinkje "Vrije dag". */
    const isVrij = (code: string) => ["", "vrij"].includes(toLookupToken(code));
    /** Het bord na de ruilen: de diensten zonder rijen in de planning, en de dagen met iets anders dan een dienst of vrij. */
    const bordVan = (rijen: PlanningMatrixRow[]) => {
      const zonderRijen = new Map<string, BordDienst>();
      const afwezig = new Set<string>();
      for (const maand of new Set(rijen.map((rij) => rij.source_date.slice(0, 7)))) {
        const { cells } = berekenCelWaarheid(maand, { ...bron, rows: rijen, codes: bron.planningCodes, swaps: invoer.swaps, leave: [] });
        for (const [driverId, dagenVan] of Object.entries(cells)) for (const [date, cel] of Object.entries(dagenVan)) {
          const plek = sleutel(driverId, date);
          if (cel.kind !== "service" || isTakeoverCode(cel.code)) {
            if (!isVrij(cel.code)) afwezig.add(plek);
          } else if (cel.codeDienst || cel.segments.length === 0) zonderRijen.set(plek, { driverId, date, line: cel.code.trim().toUpperCase() });
        }
      }
      return { zonderRijen, afwezig };
    };

    const na = bordVan(invoer.matrixNa);
    // Met verlof of ziekte erover ziet de chauffeur die dienst niet op het bord.
    uitkomst.rijen = [...invoer.planningNa, ...[...na.zonderRijen.values()].filter(({ driverId, date }) => !afwezigOp(leave, driverId, date))];

    const matrixVoor = invoer.matrixVoor?.filter((rij) => inPeriode(rij.source_date));
    // Een kolom die niemand meer herkent: van wie dat was weten we niet. Een
    // dienst die er al stond zou dan nieuw lijken, en wie ziek stond vrij.
    const leesbaar = matrixVoor?.every((rij) => Object.entries(rij.assignments ?? {})
      .every(([naam, code]) => idVan(naam) || (!isDienst(String(code ?? ""), rij.source_date) && isVrij(String(code ?? "")))));
    if (!matrixVoor || !leesbaar) return uitkomst;

    const voor = bordVan(matrixVoor);
    const ziekVoor = ziekIn(matrixVoor);
    const metBordDienst = new Set([...voor.zonderRijen.values()].map(({ driverId }) => driverId));
    uitkomst.hadDiensten = (id) => oudDagen.has(id) || metBordDienst.has(id);
    for (const [plek, { driverId, date }] of [...voor.zonderRijen, ...na.zonderRijen]) {
      if (toLookupToken(voor.zonderRijen.get(plek)?.line) === toLookupToken(na.zonderRijen.get(plek)?.line) || dagen.get(driverId)?.includes(date)) continue;
      if (voor.afwezig.has(plek) || na.afwezig.has(plek) || ziekVoor.has(plek) || ziekNa.has(plek)) continue;
      if (!afwezigOp(leave, driverId, date)) dagen.set(driverId, [...(dagen.get(driverId) ?? []), date].sort());
    }
  } catch (err) {
    // De planning staat er al. Dan het seintje zoals bij een dienst met uren.
    console.error("Codediensten en diensten zonder uren vergelijken na de import is mislukt.", err);
  }
  return uitkomst;
};
