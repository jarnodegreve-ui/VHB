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
    ...[...new Set([...verderGegeven, ...eigenStappen].map((s) => s.dag))].map(async (dag) => [dag, await getShiftsOnDate(dag)] as const),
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

  const latere = verderGegeven
    .filter((s) => isRuilDoorgevoerd(s.ruil.status) && (plaatsVan(s.ruil) > plaatsVan(ruil) || tochLater(s)))
    .sort((a, b) => plaatsVan(a.ruil) - plaatsVan(b.ruil));
  const later = latere.at(-1);
  if (!later) {
    const halfVerwerkt = verderGegeven.find((s) => (s.ruil.status === "pending" || s.ruil.status === "accepted") && houders(s).includes(s.naar) && !houders(s).includes(s.van));
    return halfVerwerkt
      ? `${naamVoorPlanning(users, halfVerwerkt.van)} vroeg om ${dienstMetDag(halfVerwerkt)} door te geven aan ${naamVoorPlanning(users, halfVerwerkt.naar)}, en hij staat daar al. Keur die aanvraag eerst goed of wijs ze af.`
      : null;
  }

  /** Bij wie de dienst na de ruilen erna uitkomt, op het bord en na een import. */
  const eindeVan = (eigen: Stap) => {
    const start = latere.filter((s) => zelfdeDienst(s, eigen)).at(-1) ?? eigen;
    let bij = start.naar;
    for (const s of doorgegeven) if (plaatsVan(s.ruil) > plaatsVan(start.ruil) && s.van === bij && zelfdeDienst(s, start)) bij = s.naar;
    return bij;
  };
  const terugBij = (eigen: Stap) => `D${dienstMetDag(eigen).slice(1)} staat al terug bij ${naamVoorPlanning(users, eigen.van)}`;

  // Afgehandeld is een eindstatus: zo'n latere ruil gaat niet meer weg, en deze
  // dus ook niet. Staan de diensten intussen allemaal terug bij wie ze gaf (een
  // admin zette ze over), dan is er niets meer te doen.
  const over = eigenStappen.filter((e) => eindeVan(e) !== e.van || houders(e).some((id) => id !== e.van));
  if (over.length === 0 && latere.some((s) => s.ruil.status !== "approved")) {
    return `${eigenStappen.length > 1 ? "Beide diensten van deze ruil staan al terug" : terugBij(eigenStappen[0])}, er hoeft niets meer. Deze ruil annuleren kan niet, je kan ze gewoon afhandelen in Dienstruil.`;
  }

  const zin = `${naamVoorPlanning(users, later.van)} gaf ${dienstMetDag(later)} door aan ${naamVoorPlanning(users, later.naar)}`;
  if (later.ruil.status === "approved") return `${zin}. Annuleer eerst die latere ruil. Er is niets gewijzigd.`;

  // Overzetten kan nog wel: een chauffeur in dienst heeft een vak in de
  // Maandplanning, en van wie uit dienst is staat de dienst in Openstaande
  // diensten. Een codedienst bestaat alleen op het bord, dus daar moet de
  // houder in dienst zijn. Anders blijft de Excel over.
  const doorgaf = over.find((e) => zelfdeDienst(e, later));
  const nog = doorgaf ?? over[0];
  const bij = eindeVan(nog);
  const inRooster = houders(nog);
  const accounts = (inRooster.length > 0 && !inRooster.includes(bij) ? inRooster : [bij]).map((id) => users.find((u) => String(u.id) === id));
  const scherm = accounts.every((u) => u?.role === "chauffeur" && u.isActive !== false) ? "Maandplanning"
    : inRooster.length > 0 && accounts.every((u) => u?.isActive === false) ? "Openstaande diensten"
      : null;
  const begin = doorgaf ? `${zin} en die ruil is afgehandeld.` : `${terugBij(vorige(later)!)}.`;
  return scherm
    ? `${begin} Een admin kan ${doorgaf ? "de dienst" : `ook ${dienstMetDag(nog)}`} overzetten in ${scherm}. Er is niets gewijzigd.`
    : `${begin} Zet ${doorgaf ? "hem" : dienstMetDag(nog)} in de Excel bij iemand buiten deze ruilen en lees die dag opnieuw in.`;
};
