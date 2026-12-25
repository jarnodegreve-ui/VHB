import {
  type RuilVoorMelding, type RuilNamen, type MeldingTekst, veilig, lees, naamOf, op, schoon,
} from "./bouwstenen.js";

// ---------------------------------------------------------------------------
// Nieuwe aanvraag → de aangezochte collega
// ---------------------------------------------------------------------------

/**
 * De aanvraag, voor de collega aan wie ze gevraagd wordt: wat hij krijgt, en
 * wat de aanvrager daarvoor van hem neemt (een dienst of een vrije dag).
 */
export const ruilAanvraagMelding = (ruil: RuilVoorMelding, namen: RuilNamen = {}): MeldingTekst =>
  veilig("nieuwe ruilaanvraag", () => {
    const r = lees(ruil);
    const aanvrager = naamOf(namen.aanvrager, "Een collega");
    if (r.overname) {
      return {
        titel: "Vraag om een dienst over te nemen",
        body: r.aangeboden
          ? `${aanvrager} vraagt of je dienst ${r.aangeboden.dienst}${r.aangeboden.dag ? ` van ${r.aangeboden.dag}` : ""} wil overnemen, zonder tegenprestatie.`
          : `${aanvrager} vraagt of je een dienst wil overnemen, zonder tegenprestatie.`,
      };
    }
    if (!r.aangeboden) return { titel: "Nieuwe dienstruil-aanvraag", body: `${aanvrager} wil een dienst met je ruilen.` };
    const tegen = !r.terug
      ? ""
      : r.terug.dienst
        ? `, in ruil voor jouw dienst ${r.terug.dienst}${op(r.terug.dag)}`
        : `, in ruil voor jouw vrije dag${op(r.terug.dag)}`;
    return {
      titel: "Nieuwe dienstruil-aanvraag",
      body: `${aanvrager} vraagt een ruil: jij krijgt dienst ${r.aangeboden.dienst}${op(r.aangeboden.dag)}${tegen}.`,
    };
  }, { titel: "Nieuwe dienstruil-aanvraag", body: "Een collega vraagt je een dienstruil. Open de aanvraag om ze te bekijken." });

// ---------------------------------------------------------------------------
// De collega accepteerde → de planning (wacht op validatie)
// ---------------------------------------------------------------------------

/** Voor de planners en admins: wie akkoord ging, met welke ruil. */
export const ruilValidatieMelding = (ruil: RuilVoorMelding, namen: RuilNamen = {}): MeldingTekst =>
  veilig("ruil wacht op validatie", () => {
    const r = lees(ruil);
    const titel = "Dienstruil wacht op validatie";
    const collega = naamOf(namen.collega, "De collega");
    const aanvrager = schoon(namen.aanvrager, 80);
    const vanAanvrager = aanvrager ? ` van ${aanvrager}` : "";
    if (!r.aangeboden) return { titel, body: `${collega} accepteerde de ${r.woord}${vanAanvrager}, rij- en rusttijden checken.` };
    const dienst = `dienst ${r.aangeboden.dienst}`;
    if (r.overname) {
      return {
        titel,
        body: `${collega} wil ${dienst}${r.aangeboden.dag ? ` van ${r.aangeboden.dag}` : ""} overnemen${vanAanvrager}, zonder tegenprestatie. Rij- en rusttijden checken.`,
      };
    }
    const tegen = !r.terug
      ? ""
      : r.terug.dienst
        ? ` tegen dienst ${r.terug.dienst}${op(r.terug.dag)}`
        : ` tegen een vrije dag${op(r.terug.dag)}`;
    return {
      titel,
      body: `${collega} accepteerde de ruil${vanAanvrager}: ${dienst}${op(r.aangeboden.dag)}${tegen}. Rij- en rusttijden checken.`,
    };
  }, { titel: "Dienstruil wacht op validatie", body: "Een collega accepteerde een dienstruil, rij- en rusttijden checken." });
