import { HANDMATIGE_WISSEL_PREFIX } from "../../../shared/schemas/constanten.js";
import type { SwapRecord, SwapType } from "../types.js";
import { toLookupToken } from "./namen.js";
import { LEAVE_TYPE_LABEL } from "./verlof.js";

/**
 * Voorvoegsel van de reden bij een handmatige admin-dienstwissel. Eén bron:
 * de route schrijft ermee, de maandplanning herkent er de wissel aan (zodat
 * de cel gemerkt kan worden als "afwijkend van de Excel"). Bewust géén extra
 * kolom op swaps — de reden is sinds de verharding onveranderlijk zodra de
 * ruil 'pending' verlaat, en een handmatige wissel wordt direct goedgekeurd
 * aangemaakt.
 */
// Gedeeld met de client (badge in rooster/Mijn dag): shared/schemas/constanten.ts.
export { HANDMATIGE_WISSEL_PREFIX };

/** Log-acties waarmee een dienstwissel écht in de planning wordt doorgevoerd.
 *  Dit is de bron voor "welke wissels zijn er in die periode uitgevoerd": het
 *  wekelijkse ruiloverzicht én de tellers in het weekrapport lezen hem, want
 *  `decidedAt` op de wissel deugt daar niet voor: een latere terugdraai
 *  (annuleren, afwijzen) overschrijft het, en tot 20-09 deed afhandelen
 *  ('completed') dat ook. */
export const SWAP_UITVOERING_ACTIES = [
  "Dienstruil goedgekeurd",
  "Diensten handmatig gewisseld",
  "Dienst handmatig overgezet",
];

export const isHandmatigeWissel = (swap: { reason?: unknown } | null | undefined) =>
  String(swap?.reason ?? "").startsWith(HANDMATIGE_WISSEL_PREFIX);

/** Wat een chauffeur in de plaats van de naam van de uitvoerder leest. */
export const UITVOERDER_VOOR_CHAUFFEUR = "de planner";

/** Wat een chauffeur leest als een dienst overgezet is omdat iemand er niet is. */
const AFWEZIG_VOOR_CHAUFFEUR = "Afwezig";

const gaatOverAfwezigheid = (reden: string): boolean => {
  const tekst = reden.toLowerCase();
  return ["ziek", ...Object.values(LEAVE_TYPE_LABEL)].some((woord) => tekst.includes(woord.toLowerCase()));
};

/**
 * De reden die een admin bij een handmatige wissel opgaf, zoals een chauffeur
 * ze leest (Jarno 27-12). Gaat ze over een afwezigheid, dan staat er alleen
 * "Afwezig", zonder de toelichting erachter. Dat is zo voor elk verloftype en
 * voor elke tekst met "ziek" erin. Elke andere reden blijft letterlijk staan.
 * Eén regel voor de melding en voor `redenVoorChauffeur`. De opslag, Activiteit
 * en de schermen van de planning houden de volledige reden.
 */
export const wisselRedenVoorChauffeur = (reden: string): string =>
  gaatOverAfwezigheid(reden) ? AFWEZIG_VOOR_CHAUFFEUR : reden;

/**
 * De reden van een handmatige wissel zoals een chauffeur ze te zien krijgt:
 * "Handmatige wissel door <naam>, <reden>" wordt "Handmatige wissel door de
 * planner, <reden>" (Jarno 21-09: chauffeurs hoeven niet te zien WIE van de
 * planning het deed). De opslag blijft de naam dragen: staf, het weekblad en
 * het auditspoor hebben die attributie nodig. Het voorvoegsel blijft staan,
 * zodat `isHandmatigeWissel` en `kaleReden` op de client blijven werken.
 * Een gewone ruilreden komt heel terug, ook als er "ziek" in staat: dat zijn de
 * eigen woorden van wie de ruil vroeg. De reden van een handmatige wissel volgt
 * de regel van `wisselRedenVoorChauffeur`.
 *
 * De reden begint na het eerste scheidingsteken achter de naam: een komma, en
 * tot 06-09 een streep. De naam zelf telt dus niet mee. Een andere reden die
 * vlak achter zo'n streep staat, valt weg: dat was altijd al zo.
 */
export const redenVoorChauffeur = (reason: unknown): string | undefined => {
  if (reason === undefined || reason === null) return undefined;
  const tekst = String(reason);
  if (!tekst.startsWith(HANDMATIGE_WISSEL_PREFIX)) return tekst;
  const rest = tekst.slice(HANDMATIGE_WISSEL_PREFIX.length);
  const naNaam = rest.search(/,| \u2014 /);
  if (naNaam !== -1 && gaatOverAfwezigheid(rest.slice(naNaam))) {
    return `${HANDMATIGE_WISSEL_PREFIX}${UITVOERDER_VOOR_CHAUFFEUR}, ${AFWEZIG_VOOR_CHAUFFEUR}`;
  }
  const komma = rest.indexOf(",");
  return komma === -1
    ? `${HANDMATIGE_WISSEL_PREFIX}${UITVOERDER_VOOR_CHAUFFEUR}`
    : `${HANDMATIGE_WISSEL_PREFIX}${UITVOERDER_VOOR_CHAUFFEUR}${rest.slice(komma)}`;
};

/** Onbekende/ontbrekende waarden vallen terug op de klassieke 1-op-1 ruil. */
export const normalizeSwapType = (value: unknown): SwapType =>
  String(value ?? "").trim().toLowerCase() === "overname" ? "overname" : "ruil";

export const toPublicSwap = (swap: any): SwapRecord => {
  const swapType = normalizeSwapType(swap.swapType ?? swap.swap_type);
  return {
    id: String(swap.id),
    shiftId: String(swap.shiftId ?? swap.shiftid),
    requesterId: String(swap.requesterId ?? swap.requesterid),
    targetDriverId: swap.targetDriverId ?? swap.targetdriverid ?? undefined,
    status: swap.status,
    createdAt: String(swap.createdAt ?? swap.createdat),
    reason: swap.reason ?? undefined,
    decidedAt: swap.decidedAt ?? swap.decidedat ?? undefined,
    // Een overname heeft per definitie geen tegenprestatie: eventuele
    // meegestuurde return-velden negeren we, zodat de UI ze nooit toont.
    returnDate: swapType === "overname" ? undefined : (swap.returnDate ?? swap.return_date ?? undefined),
    returnCode: swapType === "overname" ? undefined : (swap.returnCode ?? swap.return_code ?? undefined),
    swapType,
    shiftDate: swap.shiftDate ?? swap.shift_date ?? undefined,
    shiftLine: swap.shiftLine ?? swap.shift_line ?? undefined,
    targetSeenAt: swap.targetSeenAt ?? swap.target_seen_at ?? undefined,
  };
};

export const toDatabaseSwap = (swap: SwapRecord) => {
  const swapType = normalizeSwapType(swap.swapType);
  return {
    id: String(swap.id),
    shiftid: String(swap.shiftId),
    requesterid: String(swap.requesterId),
    targetdriverid: swap.targetDriverId || null,
    status: swap.status,
    createdat: String(swap.createdAt),
    reason: swap.reason || null,
    decidedat: swap.decidedAt || null,
    return_date: swapType === "overname" ? null : (swap.returnDate || null),
    return_code: swapType === "overname" ? null : (swap.returnCode || null),
    swap_type: swapType,
    shift_date: swap.shiftDate || null,
    shift_line: swap.shiftLine || null,
    target_seen_at: swap.targetSeenAt || null,
  };
};

/**
 * Ruil zonder tegenprestatie — de planningcodes waarop een collega een dienst
 * mag overnemen zonder er iets voor terug te geven.
 *
 * Bewust een expliciete lijst en niet "alles wat geen dienst is": 'ziek' telt
 * óók niet als dienst maar mag natuurlijk geen dienst toegeschoven krijgen.
 * Wil je later 'f' (feestdag), 'kv' of 'ov' toelaten, dan is dít de enige
 * plek — de server valideert hierop en de UI toont hem via /api/availability.
 */
export const TAKEOVER_CODES = ["vrij", "bv", "tk", "ta"] as const;

const TAKEOVER_CODE_SET = new Set<string>(TAKEOVER_CODES);

export const isTakeoverCode = (code?: string | null) =>
  TAKEOVER_CODE_SET.has(toLookupToken(code));
