import {
  type Partij, type RuilVoorMelding, type RuilNamen, type RuilPlanningStand, type Gelezen,
  type MeldingTekst, veilig, lees, schoon, naamOf, noem, op,
} from "./bouwstenen.js";

// ---------------------------------------------------------------------------
// Een beslissing → de twee chauffeurs van de ruil
// ---------------------------------------------------------------------------

/**
 * Wie een stap zette, met dezelfde regel als het verloop per persoon (`doorVoor`
 * in shared/ruilVerloop.ts, die de rol van de actor uit het log leest): een
 * planner of admin beslist altijd als "de planning"; wie geen staf is en
 * weigert is de collega, wie geen staf is en annuleert de aanvrager.
 * src/meldingTeksten.test.ts houdt deze regel gelijk aan die van het verloop.
 */
export const ruilBeslisser = (naar: string, doorStaf: boolean): Partij | "planner" => {
  if (naar === "accepted") return "collega";
  if (naar === "rejected") return doorStaf ? "planner" : "collega";
  if (naar === "cancelled") return doorStaf ? "planner" : "aanvrager";
  return "planner";
};

export type RuilBeslissing = {
  ruil: RuilVoorMelding;
  namen?: RuilNamen;
  /** Status vóór en na de stap (één stap uit `ruilLogStappen`). */
  van: string;
  naar: string;
  /** Zette een planner of admin de stap? */
  doorStaf: boolean;
  /** Wat deze beslissing aantoonbaar in de planning zette; zonder = niets
   *  aangetoond, en dan zegt de tekst niet wie welke dienst rijdt. */
  planning?: RuilPlanningStand | null;
};

type Been = { dienst: string; iso: string; dag: string | null; rijder: Partij };

/**
 * Wie welk been rijdt na deze beweging, alleen voor de benen die aantoonbaar
 * verhuisden. Doorgevoerd: de aangeboden dienst bij de collega, de terugdienst
 * bij de aanvrager. Teruggedraaid: omgekeerd.
 */
const benenNa = (r: Gelezen, planning: RuilPlanningStand): Been[] => {
  const door = planning.richting === "doorgevoerd";
  const uit: Been[] = [];
  if (planning.benen.aangeboden && r.aangeboden) uit.push({ ...r.aangeboden, rijder: door ? "collega" : "aanvrager" });
  if (planning.benen.terug && r.terug?.dienst) uit.push({ dienst: r.terug.dienst, iso: r.terug.iso, dag: r.terug.dag, rijder: door ? "aanvrager" : "collega" });
  return uit;
};

/**
 * De melding van één stap voor één ontvanger. De rol van de ontvanger volgt
 * uit de ruil zelf: wie daarin aanvrager noch collega is (of allebei) krijgt
 * de neutrale zin, nooit een zin over zijn eigen diensten.
 */
export const ruilBeslisMelding = (b: RuilBeslissing, ontvangerId: unknown): MeldingTekst =>
  veilig("beslissing over een ruil", () => {
    const r = lees(b.ruil);
    const ontvanger = schoon(ontvangerId, 200);
    const rol: Partij | "ander" = !ontvanger || r.aanvragerId === r.collegaId
      ? "ander"
      : ontvanger === r.aanvragerId ? "aanvrager" : ontvanger === r.collegaId ? "collega" : "ander";
    const door = ruilBeslisser(b.naar, b.doorStaf);
    // De naam van de andere partij, midden in een zin; zonder naam "je collega".
    const anderePartij = (wie: Partij) => naamOf(wie === "aanvrager" ? b.namen?.aanvrager : b.namen?.collega, "je collega");
    const deRuil = noem(r, `de ${r.woord}`);
    const metTerugDienst = !!r.terug?.dienst;
    const stand = b.planning ?? null;
    const benen = stand && rol !== "ander" ? benenNa(r, stand) : [];
    const eigen = benen.find((x) => x.rijder === rol);
    const ander = benen.find((x) => x.rijder !== rol);
    // Staat alles wat de ruil verplaatst aantoonbaar zo? Anders verwijst de zin naar het rooster.
    const rooster = benen.length === (metTerugDienst ? 2 : 1) ? "" : " Bekijk je rooster.";
    /** "…, <naam> rijdt dienst X op dag", zonder de dag als die al in de zin staat. */
    const enDeAnder = (naVan: Been | undefined) =>
      ander ? `, ${anderePartij(ander.rijder)} rijdt dienst ${ander.dienst}${naVan && naVan.iso === ander.iso ? "" : op(ander.dag)}` : "";

    if (b.naar === "accepted") {
      const titel = "Dienstruil geaccepteerd";
      const nogGoedkeuren = "de planning moet nog goedkeuren";
      if (rol === "aanvrager") {
        const collega = naamOf(b.namen?.collega, "Je collega");
        return {
          titel,
          body: r.overname
            ? `${collega} wil je dienst${r.dienst ? ` ${r.dienst}` : ""}${r.dag ? ` van ${r.dag}` : ""} overnemen, ${nogGoedkeuren}.`
            : `${collega} accepteerde ${noem(r, "je ruil")}, ${nogGoedkeuren}.`,
        };
      }
      if (rol === "collega") return { titel, body: `Je accepteerde ${deRuil}, ${nogGoedkeuren}.` };
      return { titel, body: `${naamOf(b.namen?.collega, "De collega")} accepteerde ${deRuil}, ${nogGoedkeuren}.` };
    }

    if (b.naar === "approved") {
      const titel = "Dienstruil goedgekeurd";
      if (stand?.richting === "doorgevoerd" && rol === "collega" && eigen) {
        return { titel, body: `Goedgekeurd: je rijdt dienst ${eigen.dienst}${op(eigen.dag)}${enDeAnder(eigen)}.${rooster}` };
      }
      if (stand?.richting === "doorgevoerd" && rol === "aanvrager" && ander) {
        if (eigen) return { titel, body: `Goedgekeurd: je rijdt dienst ${eigen.dienst}${op(eigen.dag)}${enDeAnder(eigen)}.${rooster}` };
        // Geen dienst terug (overname of vrije dag), of de terugdienst staat
        // (nog) niet aantoonbaar bij de aanvrager: alleen wie de afgegeven
        // dienst rijdt. Nooit "je bent vrij": aangetoond is dat die ene dienst
        // verhuisde, niet wat de aanvrager die dag verder op zijn naam heeft.
        return { titel, body: `Goedgekeurd: ${anderePartij(ander.rijder)} rijdt dienst ${ander.dienst}${op(ander.dag)}.${rooster}` };
      }
      return { titel, body: `De planning keurde ${deRuil} goed. Bekijk je rooster.` };
    }

    if (b.naar === "rejected" || b.naar === "cancelled") {
      const titel = b.naar === "cancelled" ? "Dienstruil geannuleerd" : door === "collega" ? "Dienstruil geweigerd" : "Dienstruil afgewezen";
      if (door === "collega") {
        const wie = rol === "collega" ? "Je" : naamOf(b.namen?.collega, rol === "aanvrager" ? "Je collega" : "De collega");
        return { titel, body: `${wie} weigerde ${deRuil}.` };
      }
      if (door === "aanvrager") {
        const wie = rol === "aanvrager" ? "Je" : naamOf(b.namen?.aanvrager, rol === "collega" ? "Je collega" : "De aanvrager");
        return { titel, body: `${wie} trok ${noem(r, "de aanvraag", "voor")} in.` };
      }
      // De planning. Was de ruil al goedgekeurd, dan stond de wissel in de
      // planning en is hij nu teruggedraaid: zeg wie welke dienst weer rijdt.
      if (b.van === "approved") {
        if (stand?.richting === "teruggedraaid" && eigen) {
          return { titel, body: `De planning draaide de ${r.woord} terug: je rijdt dienst ${eigen.dienst}${op(eigen.dag)} weer zelf${enDeAnder(eigen)}.${rooster}` };
        }
        if (stand?.richting === "teruggedraaid" && ander) {
          return { titel, body: `De planning draaide de ${r.woord} terug: ${anderePartij(ander.rijder)} rijdt dienst ${ander.dienst}${op(ander.dag)} weer zelf.${rooster}` };
        }
        // Een handmatige wissel is nooit goedgekeurd: de planning zette hem zelf.
        return { titel, body: `De planning draaide ${noem(r, r.handmatig ? "de wissel" : `de goedgekeurde ${r.woord}`)} terug. Bekijk je rooster.` };
      }
      return { titel, body: b.naar === "cancelled" ? `De planning annuleerde ${deRuil}.` : `De planning wees ${deRuil} af.` };
    }

    if (b.naar === "completed") return { titel: "Dienstruil afgehandeld", body: `De planning handelde ${deRuil} af.` };
    return { titel: "Dienstruil bijgewerkt", body: `Er is een wijziging aan ${deRuil}.` };
  }, { titel: "Dienstruil bijgewerkt", body: "Er is beslist over een dienstruil waar je bij betrokken bent. Open de ruil om ze te bekijken." });
