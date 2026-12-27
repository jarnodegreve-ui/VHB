/**
 * Een dienst die na elkaar van hand tot hand gaat: Anna geeft hem aan Bert,
 * Bert geeft hem door aan Celia. De eerste ruil annuleren terwijl de tweede nog
 * geldt, zet het bord op Anna en laat het rooster op Celia staan. Daarna rijdt
 * er twee keer iemand, of niemand.
 *
 * Daarom wacht de eerste op de tweede. De regel geldt voor Annuleren en
 * Afwijzen van een goedgekeurde ruil en voor Wissel terugdraaien in de
 * Maandplanning. De twee wegen (PATCH /api/swaps/:id en de lijst van
 * POST /api/swaps) vragen ze hier, voor er iets verhuist.
 */
import { isRuilDoorgevoerd } from "../../shared/ruilOvergangen.js";
import { toLookupToken } from "./helpers.js";
import { dienstMetDag, naamVoorPlanning } from "./ruilBenen.js";
import { ontvangstenVanRuil } from "./ruilRegels.js";
import { getShiftsOnDate, getUsersData } from "./storage.js";
import type { SwapRecord } from "./types.js";

/** Eén dienst die door één ruil van iemand naar iemand gaat. */
type Stap = { ruil: SwapRecord; van: string; naar: string; dag: string; dienst: string };

const stappenVan = (ruil: SwapRecord): Stap[] =>
  ontvangstenVanRuil(ruil).map((o) => ({ ruil, van: String(o.geverId ?? ""), naar: o.driverId, dag: o.date, dienst: String(o.krijgt ?? "").trim() }));

const zelfdeDienst = (a: Stap, b: Stap) =>
  a.dag === b.dag && !!toLookupToken(a.dienst) && toLookupToken(a.dienst) === toLookupToken(b.dienst);

/**
 * Waarom deze goedgekeurde ruil niet geannuleerd kan worden, of null.
 *
 * "Later" is wat het bord en een import later noemen: de volgorde van
 * goedkeuren (`decidedAt`, bij gelijke tijd de volgorde van de lijst). Twee
 * beslissingen vlak na elkaar kunnen hun tijdstip omgekeerd gekregen hebben;
 * dan geeft het rooster de doorslag: rijdt iemand de dienst die hem alleen via
 * de ontvanger van deze ruil kon krijgen, dan is die ruil de latere.
 *
 * Een aanvraag die nog niet goedgekeurd is telt mee zodra haar dienst al bij de
 * volgende staat: haar goedkeuring is dan bezig of bleef halverwege steken.
 */
export const laterRuilFout = async (ruil: SwapRecord, swaps: SwapRecord[]): Promise<string | null> => {
  const eigenStappen = stappenVan(ruil);
  const vorige = (s: Stap) => eigenStappen.find((e) => e.naar === s.van && zelfdeDienst(e, s));
  const verderGegeven = swaps.filter((s) => String(s.id) !== String(ruil.id)).flatMap(stappenVan).filter(vorige);
  // De gewone annulering eindigt hier, zonder extra lezing.
  if (verderGegeven.length === 0) return null;

  const doorgevoerd = swaps
    .filter((s) => isRuilDoorgevoerd(s.status))
    .sort((a, b) => String(a.decidedAt ?? "").localeCompare(String(b.decidedAt ?? "")));
  const plaats = new Map(doorgevoerd.map((s, i) => [String(s.id), i]));
  const plaatsVan = (s: SwapRecord) => plaats.get(String(s.id)) ?? -1;
  const doorgegeven = doorgevoerd.flatMap(stappenVan);

  const [users, ...dagen] = await Promise.all([
    getUsersData(),
    ...[...new Set(verderGegeven.map((s) => s.dag))].map(async (dag) => [dag, await getShiftsOnDate(dag)] as const),
  ]);
  const rijenPerDag = new Map(dagen);
  /** Bij wie de dienst in het rooster staat. Leeg voor een codedienst. */
  const houders = (s: Stap) =>
    (rijenPerDag.get(s.dag) ?? []).filter((r) => toLookupToken(String(r.line ?? "")) === toLookupToken(s.dienst)).map((r) => String(r.driverId));

  /** Iedereen die de dienst via deze stap en de stappen erna kon krijgen. */
  const bereikVan = (start: Stap) => {
    const bereik = new Set([start.naar]);
    for (let vorig = 0; vorig < bereik.size;) {
      vorig = bereik.size;
      for (const s of doorgegeven) if (zelfdeDienst(s, start) && bereik.has(s.van)) bereik.add(s.naar);
    }
    return bereik;
  };
  const tochLater = (s: Stap) => {
    const eigen = vorige(s)!;
    const nu = houders(s);
    return nu.length > 0 && !nu.includes(eigen.van) && !nu.includes(eigen.naar)
      && !doorgegeven.some((d) => d.naar === eigen.van && zelfdeDienst(d, s))
      && nu.some((id) => bereikVan(s).has(id));
  };

  const later = verderGegeven
    .filter((s) => isRuilDoorgevoerd(s.ruil.status) && (plaatsVan(s.ruil) > plaatsVan(ruil) || tochLater(s)))
    .sort((a, b) => plaatsVan(a.ruil) - plaatsVan(b.ruil))
    .at(-1);
  if (!later) {
    const halfVerwerkt = verderGegeven.find((s) => (s.ruil.status === "pending" || s.ruil.status === "accepted") && houders(s).includes(s.naar) && !houders(s).includes(s.van));
    return halfVerwerkt
      ? `${naamVoorPlanning(users, halfVerwerkt.van)} vroeg om ${dienstMetDag(halfVerwerkt)} door te geven aan ${naamVoorPlanning(users, halfVerwerkt.naar)}, en hij staat daar al. Keur die aanvraag eerst goed of wijs ze af.`
      : null;
  }

  const zin = `${naamVoorPlanning(users, later.van)} gaf ${dienstMetDag(later)} door aan ${naamVoorPlanning(users, later.naar)}`;
  if (later.ruil.status === "approved") return `${zin}. Annuleer eerst die latere ruil. Er is niets gewijzigd.`;

  // Afgehandeld is een eindstatus: die ruil gaat niet meer weg. Overzetten kan
  // nog wel: een chauffeur in dienst heeft een vak in de Maandplanning, en van
  // wie uit dienst is staat de dienst in Openstaande diensten. Een codedienst
  // bestaat alleen op het bord, dus daar moet de houder in dienst zijn. Anders
  // blijft de Excel over.
  let bij = later.naar;
  for (const s of doorgegeven) if (plaatsVan(s.ruil) > plaatsVan(later.ruil) && s.van === bij && zelfdeDienst(s, later)) bij = s.naar;
  const inRooster = houders(later);
  const accounts = (inRooster.length > 0 && !inRooster.includes(bij) ? inRooster : [bij]).map((id) => users.find((u) => String(u.id) === id));
  const scherm = accounts.every((u) => u?.role === "chauffeur" && u.isActive !== false) ? "Maandplanning"
    : inRooster.length > 0 && accounts.every((u) => u?.isActive === false) ? "Openstaande diensten"
      : null;
  return scherm
    ? `${zin} en die ruil is afgehandeld. Een admin kan de dienst overzetten in ${scherm}. Er is niets gewijzigd.`
    : `${zin} en die ruil is afgehandeld. Zet hem in de Excel bij iemand buiten deze ruilen en lees die dag opnieuw in.`;
};
