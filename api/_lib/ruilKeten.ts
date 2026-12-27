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
import { bordOpDag, dienstOpCel } from "./codeDienst.js";
import { toLookupToken } from "./helpers.js";
import { dienstMetDag, helemaalBij, leesBenen, naamVoorPlanning } from "./ruilBenen.js";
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

  /** Hoe een dienst van deze ruil daarna verder ging, tot waar een import hem brengt. */
  const gangVan = (eigen: Stap): Stap[] => {
    const gang = latere.filter((s) => zelfdeDienst(s, eigen));
    const start = gang.at(-1);
    if (start) for (const s of doorgegeven) if (plaatsVan(s.ruil) > plaatsVan(start.ruil) && s.van === gang.at(-1)!.naar && zelfdeDienst(s, start)) gang.push(s);
    return gang;
  };
  // Afgehandeld is een eindstatus. Zit er ergens verderop zo'n ruil tussen, dan
  // gaat die niet meer weg, en deze dus ook niet.
  const vast = (eigen: Stap) => gangVan(eigen).filter((s) => s.ruil.status !== "approved").at(-1);
  const doorAan = (s: Stap) => `${naamVoorPlanning(users, s.van, 36)} gaf ${dienstMetDag(s)} door aan ${naamVoorPlanning(users, s.naar, 36)}`;
  if (!eigenStappen.some(vast)) return `${doorAan(later)}. Annuleer eerst die latere ruil. Er is niets gewijzigd.`;

  // Rechtzetten kan dan alleen nog met de diensten zelf. Waar staan ze nu, in
  // het rooster (een codedienst alleen op het bord) en in de Maandplanning?
  // Lukt een lezing niet, dan blijft het een weigering, zonder raad.
  const zonderRaad = `${doorAan(vast(eigenStappen.find(vast)!)!)} en die ruil is afgehandeld. Er is niets gewijzigd.`;
  const nietGelezen = (err: unknown) => { console.error("Latere ruil: nagaan waar de diensten nu staan mislukte.", err); return undefined; };
  const benen = await leesBenen(ruil, { swaps }).catch(nietGelezen);
  if (benen === undefined) return zonderRaad;
  const beenVan = (e: Stap) => [benen?.aangeboden, benen?.terug].find((b) => b && b.gever === e.van && b.dag === e.dag && toLookupToken(b.dienst) === toLookupToken(e.dienst));
  const vak = (e: Stap, id: string) => benen?.standen.standOp(e.dag)?.bord.celVan(id);
  const toont = (e: Stap, id: string) => !!dienstOpCel(vak(e, id), e.dienst);
  const eindeVan = (e: Stap) => gangVan(e).at(-1)?.naar ?? e.naar;
  // In het rooster terug is niet genoeg: de volgende import volgt het bord.
  const staatTerug = (e: Stap) => {
    const been = beenVan(e);
    return !!been && helemaalBij(been.bij, e.van) && (eindeVan(e) === e.van || toont(e, e.van));
  };
  const terugBij = (eigen: Stap) => `D${dienstMetDag(eigen).slice(1)} staat al terug bij ${naamVoorPlanning(users, eigen.van)}`;

  const over = eigenStappen.filter((e) => !staatTerug(e));
  if (over.length === 0) {
    return `${eigenStappen.length > 1 ? "Beide diensten van deze ruil staan al terug" : terugBij(eigenStappen[0])}, er hoeft niets meer. Deze ruil annuleren kan niet, je kan ze gewoon afhandelen in Dienstruil.`;
  }

  // Overzetten kan nog wel in de Maandplanning, als die de dienst toont bij wie
  // hem heeft. Van wie uit dienst is staat hij in Openstaande diensten, als de
  // dag cellen heeft; een codedienst niet, die bestaat alleen op het bord.
  // Anders, of als niemand hem heeft, blijft de Excel over.
  const doorgaf = over.find(vast);
  const nog = doorgaf ?? over[0];
  const been = beenVan(nog);
  const einde = eindeVan(nog);
  const rijenNu: Array<{ driverId?: unknown; line?: unknown; startTime?: unknown; endTime?: unknown }> = benen?.standen.standOp(nog.dag)?.rijen ?? [];
  const delen = (id?: string) => new Set(rijenNu
    .filter((r) => toLookupToken(String(r.line ?? "")) === toLookupToken(nog.dienst) && (!id || String(r.driverId) === id))
    .map((r) => `${r.startTime}-${r.endTime}`)).size;
  // Heeft wie hem het laatst kreeg hem niet, dan heeft een ander hem alleen als
  // de Excel hem verplaatste. Noemt die nog altijd iemand uit deze keten, dan is
  // hij onderweg verdwenen en is de garage of het bureau van een ander diens
  // eigen dienst.
  let houdersNu = been?.bij.includes(einde) && delen(einde) === delen() ? [einde] : [];
  if (benen && been && houdersNu.length === 0) {
    const { vast: lijsten } = benen.standen;
    const kaal = await bordOpDag(nog.dag, lijsten.users, { ...lijsten, zonderAfwezigheid: true, swaps: [] }).catch(nietGelezen);
    if (!kaal) return zonderRaad;
    if (![nog.van, nog.naar, ...gangVan(nog).map((s) => s.naar)].some((id) => dienstOpCel(kaal.celVan(id), nog.dienst))) houdersNu = been.bij;
  }
  const uitDienst = (id: string) => users.find((u) => String(u.id) === id)?.isActive === false;
  const scherm = houdersNu.length === 0 ? null
    : houdersNu.every((id) => toont(nog, id)) ? "Maandplanning"
      : !been!.zonderBord && houdersNu.every(uitDienst) ? "Openstaande diensten"
        : null;
  // Is de doorgegeven dienst al terug, dan gaat het nog over de andere van de 1-op-1.
  const begin = doorgaf ? `${doorAan(vast(doorgaf)!)} en die ruil is afgehandeld.` : `${terugBij(eigenStappen.find(vast)!)}.`;
  return scherm
    ? `${begin} Een admin kan ${doorgaf ? "de dienst" : `ook ${dienstMetDag(nog)}`} overzetten in ${scherm}. Er is niets gewijzigd.`
    : `${begin} Zet ${doorgaf ? "hem" : dienstMetDag(nog)} in de Excel bij iemand buiten deze ruilen en lees die dag opnieuw in.`;
};
