import { busCijfers, nummerSleutel } from "../../../shared/liveBussen.js";
import { dagtypeVanDag, dienstregelingCode, isDagtypeCode, kalenderUitDekking, type DagtypeKalender } from "../../../shared/dagtype.js";
import { perDagVan } from "../../../shared/dagtypeKalender.js";
import { dekkingDagtypeVanDag } from "../../../shared/dekkingDagtype.js";
import { dienstenOpDag, dienstSleutel } from "../../../shared/dienstregeling.js";
import { isReservedCoverageKey } from "../dekkingsControle.js";
import { getActieveImport, getSegments } from "../dienstStorage.js";
import { getCoverageExpectations, getDagtypeCodes, getDagtypeKalender, getMatrixDagtypes, getServicesPerVersie } from "../storage.js";
import { getVehicles } from "../techniekStorage.js";
import { dienstDelen, type DagRit, type DagStand } from "./dienst.js";

/**
 * Wat Live voertuigen uit de database leest, en niets anders: de voertuigen, het
 * dienstoverzicht met zijn versies, de dienstopbouw, de dagtypekalender, de
 * dekking en van de planningsmatrix alleen de datum en het dagtype. Bewust
 * nooit de planning, de gebruikers of de ruilen: wie een dienst rijdt hoort
 * niet op dit scherm.
 *
 * Elke lezer hier gooit bij een leesfout. De lezers die een fout inslikken en
 * met een standaard verdergaan (`laadDagtypeKalender`, `dekkingNamen`) passen
 * hier niet: met een geraden dagtype verschijnt er een foute dienst.
 *
 * `dekkingNamen` herkent de lijst van een dag bovendien uit de bezetting, en die
 * lezen we hier niet. Wat hier uitkomt is dus de voorspelde lijst
 * (`dekkingDagtypeVanDag`): op een dag die anders loopt is dat niet de echte.
 * Daarom kiest ze in `koppel` nooit alleen welke dienst het is.
 */

export type EigenVloot = { nummers: ReadonlySet<string>; lijst: string[] };

/** De bussen die van ons zijn en in dienst: geen bedrijfswagens, geen privéwagens. */
export async function leesVloot(): Promise<EigenVloot> {
  const nummers = (await getVehicles())
    .filter((v) => v.categorie === "bus" && v.status !== "uit_dienst")
    .map((v) => busCijfers(v.busnr))
    .filter(Boolean);
  return { nummers: new Set(nummers), lijst: [...new Set(nummers)].sort((a, b) => a.localeCompare(b, "nl", { numeric: true })) };
}

/** Het dagtype van een dag, alleen als iemand het gezegd heeft: de planning
 *  (kolom B) of de dagtypekalender. Een dagtype dat uit de weekdag of uit de
 *  gewone week van de dekking volgt is een gok, en dan is er geen dienst. Zo ook
 *  een tekst in kolom B die geen code is en geen lijst van de dekking: elders
 *  telt die als een gewone schooldag. */
function zekerDagtype(datum: string, uitMatrix: readonly { datum: string; dagtype: string }[], kalender: DagtypeKalender, lijstNamen: readonly string[]) {
  const gezegd = [...new Set(uitMatrix.filter((r) => r.datum === datum).map((r) => r.dagtype).filter(Boolean))];
  if (gezegd.length > 1 || (gezegd[0] && !isDagtypeCode(gezegd[0]) && !lijstNamen.includes(gezegd[0]))) return null;
  const { code, bron } = dagtypeVanDag(datum, gezegd[0] ?? "", kalender);
  return code && (bron === "excel" || bron === "kalender") ? { code, gezegd: gezegd[0] ?? "" } : null;
}

/** Een dagtype in de dienstopbouw heet "21/0": alleen het deel vóór de streep telt. */
const kaleCode = (dagtypeCode: string) => dagtypeCode.split("/")[0]!.trim();

/** Waar de ritten van een dagtype staan: eerst het dagtype zelf, dan de
 *  maandag van dezelfde periode. De dienstopbouw geeft een weekdag die maar op
 *  enkele diensten afwijkt alleen die diensten mee. */
export const ritDagtypes = (code: string): string[] => {
  const zelf = dienstregelingCode(code);
  return [...new Set([code, zelf, ...(/^[2-5][1-5]$/.test(zelf) ? [`${zelf[0]}1`] : [])])];
};

/** De stand per dienstdag; een dag zonder zeker dagtype ontbreekt. */
export async function leesDagen(dagen: readonly string[]): Promise<Map<string, DagStand>> {
  const [{ versies, services }, dekking, kalenderDagen, codes, matrix, actief] = await Promise.all([
    getServicesPerVersie(),
    getCoverageExpectations(),
    getDagtypeKalender({ van: [...dagen].sort()[0], tot: [...dagen].sort().at(-1) }),
    getDagtypeCodes(),
    getMatrixDagtypes(dagen),
    getActieveImport(),
  ]);
  const kalender: DagtypeKalender = { ...kalenderUitDekking(dekking), perDag: perDagVan(kalenderDagen) };
  const koppeling = Object.fromEntries(codes.map((c) => [c.code, c.portaalDagtype]));
  const lijstNamen = Object.keys(dekking).filter((k) => !isReservedCoverageKey(k));
  const opDag = dienstenOpDag(versies, services, (d) => dienstSleutel(d.serviceNumber));

  const ritten = new Map<string, Promise<DagRit[]>>();
  const rittenVan = (code: string): Promise<DagRit[]> => {
    const bekend = ritten.get(code);
    if (bekend) return bekend;
    const lijsten = actief?.dagtypes.filter((d) => kaleCode(d) === code) ?? [];
    const lees = Promise.all(lijsten.map((dagtypeCode) => getSegments(actief!.id, { dagtypeCode }))).then((delen) =>
      delen.flat().flatMap((s): DagRit[] =>
        s.type === "RIT" && s.loop && s.rit
          ? [{ dienst: s.serviceNumber, loop: nummerSleutel(s.loop), rit: nummerSleutel(s.rit), begin: s.startMin, einde: s.eindeMin, van: s.vertrek, naar: s.aankomst }]
          : []));
    ritten.set(code, lees);
    return lees;
  };

  const uit = new Map<string, DagStand>();
  for (const datum of dagen) {
    const dagtype = zekerDagtype(datum, matrix, kalender, lijstNamen);
    if (!dagtype) continue;
    const lijst = dekking[dekkingDagtypeVanDag({ datum, rawDayType: dagtype.gezegd, kalender, lijstNamen, koppeling }).dayType] ?? [];
    uit.set(datum, {
      diensten: [...opDag.index(datum).values()].map((d) => ({ nummer: String(d.serviceNumber), delen: dienstDelen(d, dagtype.code) })),
      verwacht: lijst.length > 0 ? new Set(lijst.map(nummerSleutel)) : null,
      ritten: await Promise.all(ritDagtypes(dagtype.code).map(rittenVan)),
    });
  }
  return uit;
}
