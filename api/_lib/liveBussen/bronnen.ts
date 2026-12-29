import { busCijfers, nummerSleutel } from "../../../shared/liveBussen.js";
import { AANDRIJVING_LABEL, VOERTUIG_TYPE_LABEL } from "../../../shared/techniek.js";
import { dagtypeVanDag, dienstregelingCode, isDagtypeCode, kalenderUitDekking, type DagtypeKalender } from "../../../shared/dagtype.js";
import { perDagVan } from "../../../shared/dagtypeKalender.js";
import { dekkingDagtypeVanDag } from "../../../shared/dekkingDagtype.js";
import { dienstenOpDag, dienstSleutel } from "../../../shared/dienstregeling.js";
import { isReservedCoverageKey } from "../dekkingsControle.js";
import { getActieveImport, getSegments } from "../dienstStorage.js";
import { getCoverageExpectations, getDagtypeCodes, getDagtypeKalender, getMatrixDagen, getServicesPerVersie } from "../storage.js";
import type { Vehicle } from "../../../shared/schemas/techniek.js";
import { getVehicles } from "../techniekStorage.js";
import { dienstDelen, type DagRit, type DagStand } from "./dienst.js";

/**
 * Wat Live voertuigen uit de database leest, en niets anders: de voertuigen, het
 * dienstoverzicht met zijn versies, de dienstopbouw, de dagtypekalender, de
 * dekking en van de planningsmatrix de datum, het dagtype en welke dienstnummers
 * er gepland staan. Nooit bij wie: `getMatrixDagen` geeft geen naam terug. Ook
 * nooit de planning, de gebruikers of de ruilen, want wie een dienst rijdt hoort
 * niet op dit scherm.
 *
 * Elke lezer hier gooit bij een leesfout. De lezers die een fout inslikken en
 * met een standaard verdergaan (`laadDagtypeKalender`, `dekkingNamen`) passen
 * hier niet: met een geraden dagtype verschijnt er een foute dienst.
 *
 * De lijst van de dekking is hier de voorspelde (`dekkingDagtypeVanDag`): op een
 * dag die anders loopt is dat niet de echte. Ze telt dus alleen op een dag
 * waarvoor de planning geen enkele dienst noemt, en kiest ook dan in `koppel`
 * nooit alleen welke dienst het is.
 */

export type EigenVloot = {
  nummers: ReadonlySet<string>;
  /** Per nummer wat voor bus het is. Ontbreekt als we het niet zeker weten. */
  voertuigen: ReadonlyMap<string, string>;
};

/** Het merk (daar staat het model in) of anders het type, met de aandrijving.
 *  Van een voertuig gaat er verder niets mee, zeker geen nummerplaat. */
function voertuigTekst(v: Vehicle): string {
  const soort = v.merk?.trim() || (v.type === "ander" ? "" : VOERTUIG_TYPE_LABEL[v.type] ?? "");
  const kracht = v.aandrijving && v.aandrijving !== "ander" ? AANDRIJVING_LABEL[v.aandrijving] ?? "" : "";
  return soort && kracht ? `${soort}, ${kracht.toLowerCase()}` : soort || kracht;
}

/** De bussen die van ons zijn en in dienst: geen bedrijfswagens, geen privéwagens. */
export async function leesVloot(): Promise<EigenVloot> {
  const alle = await getVehicles();
  const eigen = alle.filter((v) => v.categorie === "bus" && v.status !== "uit_dienst" && busCijfers(v.busnr));
  // Dragen twee voertuigen dezelfde cijfers, ook een wagen of een bus uit
  // dienst, dan weten we niet welk van de twee er rijdt.
  const enig = (nummer: string) => alle.filter((v) => busCijfers(v.busnr) === nummer).length === 1;
  return {
    nummers: new Set(eigen.map((v) => busCijfers(v.busnr))),
    voertuigen: new Map(eigen.map((v) => [busCijfers(v.busnr), voertuigTekst(v)] as const).filter(([nummer, tekst]) => tekst && enig(nummer))),
  };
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
  const [{ versies, services }, dekking, kalenderDagen, codes, matrix, segmenten] = await Promise.all([
    getServicesPerVersie(),
    getCoverageExpectations(),
    getDagtypeKalender({ van: [...dagen].sort()[0], tot: [...dagen].sort().at(-1) }),
    getDagtypeCodes(),
    getMatrixDagen(dagen),
    getActieveImport().then((actief) => (actief ? getSegments(actief.id) : [])),
  ]);
  const kalender: DagtypeKalender = { ...kalenderUitDekking(dekking), perDag: perDagVan(kalenderDagen) };
  const koppeling = Object.fromEntries(codes.map((c) => [c.code, c.portaalDagtype]));
  const lijstNamen = Object.keys(dekking).filter((k) => !isReservedCoverageKey(k));
  const opDag = dienstenOpDag(versies, services, (d) => dienstSleutel(d.serviceNumber));

  /** De ritten uit de dienstopbouw per dagtype. */
  const ritten = new Map<string, DagRit[]>();
  for (const s of segmenten) {
    if (s.type !== "RIT") continue;
    const code = kaleCode(s.dagtypeCode);
    if (!ritten.has(code)) ritten.set(code, []);
    ritten.get(code)!.push({ dienst: s.serviceNumber, loop: nummerSleutel(s.loop), rit: nummerSleutel(s.rit), begin: s.startMin, einde: s.eindeMin, van: s.vertrek, naar: s.aankomst, lijn: s.lijn?.trim() || undefined });
  }
  const alleRitten = [...ritten.values()].flat();
  /** Staat er van elk deel van deze dienst een rit tussen op die loop en in die uren? */
  const kentDelen = (d: DagStand["diensten"][number], uit: readonly DagRit[]) => d.delen.every((p) => uit.some((r) =>
    nummerSleutel(r.dienst) === nummerSleutel(d.nummer) && r.loop === p.loop && r.begin >= p.begin && r.einde <= p.einde));
  /** De ritten van één dienst, op zijn nummer: op een examendag rijden er ook
   *  diensten van een andere dagsoort. Staat hij onder meer dan één dagtype, dan
   *  telt dat van de dag zelf, en anders alleen wat overal gelijk is. */
  const rittenOpNummer = (nummer: string, dagtypes: readonly string[]): DagRit[] => {
    const per = new Map([...ritten].map(([code, l]) => [code, l.filter((r) => nummerSleutel(r.dienst) === nummer)] as const).filter(([, l]) => l.length > 0));
    const zelf = dagtypes.find((code) => per.has(code));
    if (zelf) return per.get(zelf)!;
    const lijsten = [...per.values()];
    // Verschilt alleen de lijn, dan valt die weg en blijft de rit staan.
    const zonderLijn = (l: readonly DagRit[]) => JSON.stringify(l.map((r) => ({ ...r, lijn: undefined })));
    if (new Set(lijsten.map(zonderLijn)).size !== 1) return [];
    return lijsten[0]!.map((r, i) => (lijsten.every((l) => l[i]!.lijn === r.lijn) ? r : { ...r, lijn: undefined }));
  };

  const uit = new Map<string, DagStand>();
  for (const datum of dagen) {
    const dagtype = zekerDagtype(datum, matrix, kalender, lijstNamen);
    if (!dagtype) continue;
    const lijst = dekking[dekkingDagtypeVanDag({ datum, rawDayType: dagtype.gezegd, kalender, lijstNamen, koppeling }).dayType] ?? [];
    const diensten = [...opDag.index(datum).values()].map((d) => ({ nummer: String(d.serviceNumber), delen: dienstDelen(d, dagtype.code) }));
    const gekend = new Set(diensten.map((d) => nummerSleutel(d.nummer)));
    const nummers = new Set(matrix.filter((r) => r.datum === datum).flatMap((r) => r.diensten).map(nummerSleutel).filter((n) => gekend.has(n)));
    const dagtypes = ritDagtypes(dagtype.code);
    // De lijst van de dagsoort zegt pas welke diensten er horen te rijden als alle
    // geplande diensten erin staan. Op een examendag rijden er ook gewone diensten.
    const rittenVanDeDag = dagtypes.flatMap((code) => ritten.get(code) ?? []);
    const vanDeDag = new Set(rittenVanDeDag.map((r) => nummerSleutel(r.dienst)));
    const lijstKlopt = [...nummers].every((n) => vanDeDag.has(n));
    const verwacht = new Set(lijst.map(nummerSleutel));
    /** Staat hij in die lijst, dan kennen we zijn ritten van vandaag. Staat hij
     *  alleen onder een andere dagsoort, dan hoort hij er niet, tenzij de dekking
     *  hem verwacht. */
    const kent = (d: DagStand["diensten"][number], n: string) => (vanDeDag.has(n) ? kentDelen(d, rittenVanDeDag) : !verwacht.has(n) && kentDelen(d, alleRitten));
    const onbekend = new Set(diensten.filter((d) => { const n = nummerSleutel(d.nummer); return !nummers.has(n) && !(lijstKlopt && kent(d, n)); }).map((d) => nummerSleutel(d.nummer)));
    uit.set(datum, {
      diensten,
      verwacht: lijst.length > 0 ? verwacht : null,
      ritten: dagtypes.map((code) => ritten.get(code) ?? []),
      ...(nummers.size > 0 ? { gepland: { nummers, ritten: [...nummers].flatMap((n) => rittenOpNummer(n, dagtypes)), onbekend } } : {}),
    });
  }
  return uit;
}
