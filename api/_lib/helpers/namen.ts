export const toLookupToken = (value?: string | null) =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Volgorde-onafhankelijke naam-token: "Jan Peeters" en "Peeters Jan" → zelfde
 *  sleutel. Stond 4× lokaal uitgeschreven; dit is nu dé plek. */
export const sortedNameToken = (name: string) =>
  toLookupToken(name).split(/\s+/).filter(Boolean).sort().join(" ");

/**
 * Naam→id-index over beide token-vormen, mét botsingsdetectie: komen twee
 * verschillende gebruikers op dezelfde sleutel uit ("Jan Peeters" naast
 * "Peeters Jan"), dan wordt die sleutel onbruikbaar in plaats van last-wins —
 * dezelfde weigering die buildPlanningFromMatrix hanteert. Anders filtert de
 * dekking bij zo'n botsing de cel van de verkeerde chauffeur weg en meldt hij
 * een fantoom-gat op de verkeerde naam.
 */
const nameIdIndexMetBotsingen = (
  users: Array<{ id: string | number; name?: string | null }>,
): { map: Map<string, string>; botsingen: Set<string> } => {
  const map = new Map<string, string>();
  const botsingen = new Set<string>();
  const zet = (token: string, id: string) => {
    if (!token) return;
    const bestaand = map.get(token);
    if (bestaand !== undefined && bestaand !== id) botsingen.add(token);
    else map.set(token, id);
  };
  for (const u of users) {
    const id = String(u.id);
    zet(toLookupToken(u.name), id);
    zet(sortedNameToken(String(u.name ?? "")), id);
  }
  for (const token of botsingen) map.delete(token);
  return { map, botsingen };
};

export const nameIdIndex = (users: Array<{ id: string | number; name?: string | null }>): Map<string, string> =>
  nameIdIndexMetBotsingen(users).map;

export { nameIdIndexMetBotsingen };
