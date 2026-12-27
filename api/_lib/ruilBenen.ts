/**
 * Waar de diensten van een ruil nu staan. Een ruil heeft één of twee benen: de
 * aangeboden dienst, en bij een 1-op-1 de terugdienst. Per been: wie rijdt hem
 * volgens het rooster, en wie toont de Maandplanning?
 *
 * Een schoolrit, bureau of garage heeft geen rijen in het rooster. Daar is het
 * bord de waarheid (codeDienst.ts).
 *
 * Alles hier leest of rekent, niets schrijft. Goedkeuren en terugdraaien
 * (ruilDoorvoer.ts) beslissen hiermee vóór er iets verhuist.
 */
import type { BordVast } from "./codeDienst.js";
import { kort, laadDagStanden } from "./dubbeleInplanning.js";
import { DAG_DMJ, toLookupToken } from "./helpers.js";
import { getShiftsOnDate, swapHasReturnShift, type SwapBenen } from "./storage.js";
import type { SwapRecord } from "./types.js";

type Persoon = { id: unknown; name?: unknown; isActive?: unknown };

export type Been = {
  dag: string;
  dienst: string;
  gever: string;
  ontvanger: string;
  /** Een schoolrit, bureau of garage: geen rijen, het bord telt. */
  code: boolean;
  /** Wie hem rijdt, één id per deel van de dienst. Leeg = niemand. */
  bij: string[];
  /** Wie de Maandplanning toont. `via` = de ruil die hem daar bracht, zonder = de
   *  Excel. `afgehandeld` = die ruil kan niet meer weg. */
  bord: Array<{ id: string; via?: string; afgehandeld?: boolean }>;
  /** De Maandplanning heeft voor die dag geen enkele cel. */
  zonderBord: boolean;
};

export type RuilBenen = {
  aangeboden: Been;
  terug: Been | null;
  users: Persoon[];
  standen: Awaited<ReturnType<typeof laadDagStanden>>;
};

/** Naam in een melding aan de planning, met wat de planner moet weten: het
 *  account is uit dienst of bestaat niet meer. */
export const naamVoorPlanning = (users: readonly Persoon[], id: string, max = 38): string => {
  const u = users.find((x) => String(x.id) === id);
  if (!u) return "een verwijderd account";
  return u.isActive === false ? `${kort(String(u.name), max - 13)} (uit dienst)` : kort(String(u.name), max);
};

/** "dienst 2101 op 15/07/2026", ingekort zodat een melding onder 240 tekens blijft. */
export const dienstMetDag = (b: { dienst: string; dag: string }) => `dienst ${kort(b.dienst, 20)} op ${DAG_DMJ(b.dag)}`;

type Rij = { driverId?: unknown; line?: unknown; startTime?: unknown; endTime?: unknown };
type VanNaar = Pick<Been, "dienst" | "gever" | "ontvanger">;

/** Hetzelfde nummer kan die dag bij meer dan één chauffeur staan: bureau en
 *  garage gewoon, een dienst als de Excel hem twee keer noemt. Heeft een van de
 *  twee van deze ruil hem, dan gaat het niet over de anderen. */
const vanDezeRuil = <T extends { id: string }>(wie: T[], b: VanNaar): T[] => {
  const eigen = wie.filter(({ id }) => id === b.gever || id === b.ontvanger);
  return eigen.length > 0 ? eigen : wie;
};

/** Per deel van de dienst (begin en einde) bij wie hij staat. Het nummer wordt
 *  letterlijk vergeleken, zoals de verplaatsing zelf (movePlanningRows). */
const rijders = (rijen: Rij[], b: VanNaar): string[] => {
  const delen = new Map<string, Array<{ id: string }>>();
  for (const r of rijen) {
    if (String(r.line) !== b.dienst) continue;
    const deel = `${String(r.startTime)}-${String(r.endTime)}`;
    delen.set(deel, [...(delen.get(deel) ?? []), { id: String(r.driverId) }]);
  }
  return [...delen.values()].flatMap((wie) => vanDezeRuil(wie, b).map(({ id }) => id));
};

/** Hetzelfde been met het rooster van nu. Het bord wordt niet opnieuw gelezen. */
export const metVersRooster = async (b: Been): Promise<Been> =>
  (b.code ? b : { ...b, bij: rijders(await getShiftsOnDate(b.dag), b) });

/** De benen van een ruil, of null bij een oude ruil zonder dienst-info. De
 *  Maandplanning legt er alleen de goedgekeurde ruilen in `swaps` over. */
export const leesBenen = async (swap: any, vooraf: { swaps: any[]; vast?: BordVast }): Promise<RuilBenen | null> => {
  if (!swap.shiftDate || !swap.shiftLine || !swap.targetDriverId) return null;
  const metTerug = swapHasReturnShift(swap);
  const standen = await laadDagStanden(metTerug ? [swap.shiftDate, swap.returnDate] : [swap.shiftDate], vooraf);
  const users = standen.vast.users as Persoon[];
  const been = (gever: unknown, ontvanger: unknown, dag: unknown, line: unknown): Been => {
    const dienst = String(line);
    const wie = { dienst, gever: String(gever), ontvanger: String(ontvanger) };
    const stand = standen.standOp(String(dag).trim());
    const cellen = users.flatMap((u) => {
      const id = String(u.id);
      const cel = stand?.bord.celVan(id);
      return cel ? [{ id, cel }] : [];
    });
    const bord = vanDezeRuil(cellen
      .filter(({ cel }) => !cel.swapAway && toLookupToken(cel.code) === toLookupToken(dienst))
      .map(({ id, cel }) => ({ id, ...(cel.swapId ? { via: cel.swapId, afgehandeld: cel.swapDone } : {}) })), wie);
    const rijen = rijders(stand?.rijen ?? [], wie);
    const code = rijen.length === 0 && !!stand?.bord.isCodeDienst(dienst);
    return { dag: String(dag), ...wie, code, bij: code ? bord.map((b) => b.id) : rijen, bord, zonderBord: cellen.length === 0 };
  };
  return {
    aangeboden: been(swap.requesterId, swap.targetDriverId, swap.shiftDate, swap.shiftLine),
    terug: metTerug ? been(swap.targetDriverId, swap.requesterId, swap.returnDate, swap.returnCode) : null,
    users,
    standen,
  };
};

export const helemaalBij = (ids: readonly string[], id: string) => ids.length > 0 && ids.every((x) => x === id);
const toontBij = (b: Been, id: string) => b.bord.some((x) => x.id === id);
const toontAlleenGever = (b: Been) => toontBij(b, b.gever) && !toontBij(b, b.ontvanger);

/**
 * Bleef een eerdere goedkeuring van deze open ruil halverwege steken? Dan staat
 * de aangeboden dienst in het rooster al bij de collega, terwijl de
 * Maandplanning hem nog bij de aanvrager toont: geen Excel en geen andere ruil
 * bracht hem daar. Zonder dat bewijs is het geen halve goedkeuring, maar een
 * dienst die de collega gewoon heeft.
 *
 * Staat ook de terugdienst al bij de aanvrager, dan is er niets meer te doen
 * dan goedkeuren, wie het ook verwerkte.
 */
export const isHalfDoorgevoerd = ({ aangeboden: a, terug }: RuilBenen): boolean =>
  !a.code && helemaalBij(a.bij, a.ontvanger) && (toontAlleenGever(a) || (!!terug && helemaalBij(terug.bij, terug.ontvanger)));

const nietBij = (b: Been, id: string, users: Persoon[]): string => {
  const andere = b.bij.find((x) => x !== id);
  const wat = b.bij.some((x) => x !== andere) ? `Een deel van ${dienstMetDag(b)}` : `D${dienstMetDag(b).slice(1)}`;
  const waar = andere ? `staat bij ${naamVoorPlanning(users, andere)}, niet bij ${naamVoorPlanning(users, id)}` : `staat niet meer in de planning bij ${naamVoorPlanning(users, id)}`;
  // Rechtzetten in de Maandplanning kan niet zolang deze aanvraag open staat.
  const bracht = b.bord.find((x) => x.id === andere && x.via);
  const raad = !bracht ? "Zet dat eerst recht met een import, of wijs deze ruil af."
    : bracht.afgehandeld ? "Wijs deze ruil af."
      : "Annuleer eerst de ruil die hem daar bracht, of wijs deze af.";
  return `${wat} ${waar}. Er is niets gewijzigd. ${raad}`;
};

export const AANGEBODEN_WEG = "De planning is intussen gewijzigd, de dienst staat niet meer op naam van de aanvrager. Vernieuw de pagina en beoordeel opnieuw.";

/**
 * Welke benen een goedkeuring nog moet verplaatsen, of waarom ze niet kan: elke
 * dienst moet volledig staan bij wie hem geeft. Een terugdienst die al bij de
 * aanvrager staat (de Excel is bijgewerkt) hoeft niet meer te verhuizen, een
 * aangeboden dienst bij de collega alleen na een halve goedkeuring.
 */
export const doorvoerVan = (benen: RuilBenen): { fout: string } | { doen: SwapBenen } => {
  const { aangeboden: a, terug: t, users } = benen;
  const klaar = isHalfDoorgevoerd(benen);
  if (!klaar && !helemaalBij(a.bij, a.gever)) return { fout: a.bij.includes(a.gever) ? nietBij(a, a.gever, users) : AANGEBODEN_WEG };
  const terugKlaar = !!t && helemaalBij(t.bij, t.ontvanger);
  if (t && !terugKlaar && !helemaalBij(t.bij, t.gever)) return { fout: nietBij(t, t.gever, users) };
  return { doen: { aangeboden: !klaar, terug: !!t && !terugKlaar } };
};

/** Lijkt een ruil al verwerkt in het rooster, staat dan ook elk deel van elke
 *  dienst bij wie hem krijgt? */
export const onvolledigFout = ({ aangeboden, terug, users }: RuilBenen): string | null => {
  const b = [aangeboden, ...(terug ? [terug] : [])].find((x) => !helemaalBij(x.bij, x.ontvanger));
  return b ? nietBij(b, b.ontvanger, users) : null;
};

/** Een dienst verdween terwijl de goedkeuring liep. Wat al verhuisd is blijft
 *  staan. Toont de Maandplanning hem nog bij de aanvrager, dan zet afwijzen het
 *  terug, en maakt opnieuw goedkeuren het af als alleen de terugdienst ontbrak.
 *  Zonder dat bewijs herkent niemand het later, dus dan belooft de melding niets. */
export const tijdensGoedkeurenFout = ({ aangeboden: a, users }: RuilBenen, weg: Been): string => {
  const wat = weg === a ? `Een deel van dienst ${kort(a.dienst, 20)}` : `Dienst ${kort(a.dienst, 20)}`;
  const raad = !toontAlleenGever(a) ? "Wijs de ruil af en kijk die dag daarna zelf na."
    : weg === a ? "Wijs de ruil af, dan gaat dat deel terug."
      : "Wijs de ruil af, of keur opnieuw goed als die dienst terug is.";
  return `${wat} staat al bij ${naamVoorPlanning(users, a.ontvanger)}, maar ${weg === a ? "de rest" : dienstMetDag(weg)} werd net verplaatst. De ruil is niet goedgekeurd. ${raad}`;
};

/** Per been: toont de Maandplanning de dienst zelf al bij wie hem krijgt (de
 *  Excel of een andere ruil)? Dan zet niemand hem terug. */
export const bordToontAl = ({ aangeboden, terug }: RuilBenen): SwapBenen => {
  const kan = (b: Been | null) => !!b && toontBij(b, b.ontvanger);
  return { aangeboden: kan(aangeboden), terug: kan(terug) };
};

/** Per been: verhuisde een halve goedkeuring het, met het bewijs dat de
 *  Maandplanning de dienst nog bij de gever toont? */
export const halfVerhuisd = ({ aangeboden, terug }: RuilBenen): SwapBenen => {
  const kan = (b: Been | null) => !!b && !b.code && b.bij.includes(b.ontvanger) && toontAlleenGever(b);
  return { aangeboden: kan(aangeboden), terug: kan(terug) };
};

// --- Een goedgekeurde ruil terugdraaien ---------------------------------------

/** De andere ruil waardoor de ontvanger de dienst houdt. `benen` komt van een
 *  Maandplanning zonder de ruil die teruggedraaid wordt. */
export const blijftDoor = (b: Been): string | undefined =>
  b.bij.includes(b.ontvanger) ? b.bord.find((x) => x.id === b.ontvanger)?.via : undefined;

/**
 * Wat er met één been gebeurde, in zinnen voor de planner. `let` zijn de zinnen
 * die hij moet nakijken: het rooster en de Maandplanning spreken elkaar tegen,
 * of er viel niets terug te zetten. Zonder zulke zinnen klopt alles, behalve op
 * een dag die de Maandplanning niet toont (`zonderBord`): dat zegt de aanroeper.
 */
export const naTerugdraaien = (b: Been, verplaatst: number, users: Persoon[], swaps: SwapRecord[]): { gewoon: string[]; let: string[] } => {
  const naam = (id: string) => naamVoorPlanning(users, id);
  const wie = (ids: string[]) => [...new Set(ids)].map(naam).join(" en ") || "niemand";
  const wat = dienstMetDag(b);
  const Wat = `D${wat.slice(1)}`;

  const andere = swaps.find((s) => String(s.id) === blijftDoor(b));
  if (andere) {
    const met = String(andere.requesterId) === b.ontvanger ? andere.targetDriverId : andere.requesterId;
    return { gewoon: [], let: [`${Wat} blijft bij ${naam(b.ontvanger)}, door een andere ruil met ${naam(String(met))}.`] };
  }
  if (b.code) {
    if (helemaalBij(b.bij, b.gever)) return { gewoon: [`${Wat} staat weer bij ${naam(b.gever)}.`], let: [] };
    return { gewoon: [], let: [helemaalBij(b.bij, b.ontvanger)
      ? `De Excel toont ${wat} bij ${naam(b.ontvanger)}, dus die blijft daar tot je de Excel aanpast.`
      : `De Maandplanning toont ${wat} bij ${wie(b.bij)}. Kijk die dag na.`] };
  }

  // Een andere beslissing kon de dienst net verplaatsen: dan telt wat er echt verhuisde.
  const verwacht = b.bij.filter((id) => id === b.ontvanger).length;
  if (verplaatst !== verwacht) return { gewoon: [], let: [`${Wat} werd net verplaatst. Kijk die dag na.`] };
  const nu = b.bij.map((id) => (id === b.ontvanger ? b.gever : id));
  const terug = helemaalBij(nu, b.gever);
  const gewoon = terug ? [`${Wat} staat weer bij ${naam(b.gever)}.`] : [];
  const kijkNa: string[] = [];
  if (nu.length === 0) kijkNa.push(`${Wat} staat niet in het rooster, er is niets teruggezet.`);
  else if (!terug) {
    const elders = wie(nu.filter((id) => id !== b.gever));
    kijkNa.push(nu.includes(b.gever) ? `Een deel van ${wat} staat bij ${elders}, niet bij ${naam(b.gever)}.` : `${Wat} staat bij ${elders}, er is niets teruggezet.`);
  }
  const bord = b.bord.map((x) => x.id);
  if (b.zonderBord) return { gewoon, let: kijkNa };
  if (terug && helemaalBij(bord, b.ontvanger)) {
    kijkNa.push(`De Excel toont ${wat} nog bij ${naam(b.ontvanger)}. Pas dat aan voor je volgende import, anders gaat de dienst terug naar ${naam(b.ontvanger)}.`);
  } else if (bord.length === 0 ? nu.length > 0 : !bord.every((id) => nu.includes(id))) {
    kijkNa.push(`De Maandplanning toont ${kijkNa.length ? "die" : wat} bij ${wie(bord)}. Kijk die dag na.`);
  }
  return { gewoon, let: kijkNa };
};
