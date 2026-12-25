import { type MeldingTekst, veilig, schoon, dagKort, tijdvakken, opsomming, op } from "./bouwstenen.js";

// ---------------------------------------------------------------------------
// Verzenden per tekst
// ---------------------------------------------------------------------------

/**
 * De ontvangers gegroepeerd per tekst, in de volgorde van de lijst: wie
 * dezelfde titel en tekst krijgt gaat samen in één verzending (zoals
 * `verstuurRoosterPushes`), wie een eigen tekst krijgt apart. Elke ontvanger
 * staat in precies één groep, een dubbel of leeg id telt niet: de lijst van
 * ontvangers zelf verandert er niet door.
 */
export const meldingenPerTekst = (
  ontvangers: readonly unknown[],
  tekstVoor: (userId: string) => MeldingTekst,
): Array<MeldingTekst & { userIds: string[] }> => {
  const groepen: Array<MeldingTekst & { userIds: string[] }> = [];
  for (const id of new Set(ontvangers.map((o) => String(o ?? "")).filter(Boolean))) {
    const tekst = tekstVoor(id);
    const groep = groepen.find((g) => g.titel === tekst.titel && g.body === tekst.body);
    if (groep) groep.userIds.push(id);
    else groepen.push({ titel: tekst.titel, body: tekst.body, userIds: [id] });
  }
  return groepen;
};

// ---------------------------------------------------------------------------
// Dienst toegewezen → de chauffeur
// ---------------------------------------------------------------------------

/**
 * "Je rijdt dienst 2116 op vr 13/11: 06:45–10:00 en 15:45–19:35." De uren zijn
 * de blokken die de route op naam van de chauffeur in de planning zet, alle
 * delen van een gesplitste dienst. Is één blok geen leesbaar tijdvak, dan
 * vallen de uren helemaal weg (een halve lijst leest als de hele dienst) en
 * verwijst de zin naar het rooster.
 */
export const dienstToegewezenTekst = (toewijzing: {
  dienst: unknown;
  datum: unknown;
  delen: ReadonlyArray<{ startTime?: unknown; endTime?: unknown }>;
}): string =>
  veilig("dienst toegewezen", () => {
    const dienst = schoon(toewijzing.dienst);
    const dag = dagKort(toewijzing.datum);
    const vakken = tijdvakken(Array.isArray(toewijzing.delen) ? toewijzing.delen : []);
    const uren = vakken ? opsomming(vakken) : "";
    const wat = `Je rijdt ${dienst ? `dienst ${dienst}` : "een dienst"}${op(dag)}`;
    return uren ? `${wat}: ${uren}.` : `${wat}. Bekijk je rooster.`;
  }, "Je kreeg een dienst toegewezen. Bekijk je rooster.");
