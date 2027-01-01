import { variantenAfdruk } from "../../shared/dagtype.js";
import type { AuthenticatedRequest, SwapRecord } from "./types.js";
import { DAG_DMJ, afwezigOp, brusselsDay, isHandmatigeWissel, toLookupToken } from "./helpers.js";
import { ROOSTER_MELDING_RUST_MINUTEN } from "../../shared/roosterMelding.js";
import {
  type DagAfdrukken, gewijzigdeDagen, gewijzigdeDagenPerChauffeur, roosterAfdrukken, roosterDagAfdrukken, verstuurRoosterPushes,
} from "./roosterMelding.js";
import { sleutel as dagSleutel, verdwijntDoorZiekte, ziekteInMatrix } from "./importMelding.js";
import { fingerprintVan } from "./foutgroepen.js";
import {
  applySwapsToPlanningRows, buildPlanningFromMatrix, getAppSetting, getLeaveData, getPlanningCodesData, getPlanningData,
  getPlanningMatrixRows, getPlanningVersion, getSwapsData, getUsersData, logActivity, logClientError, replacePlanningData,
  setAppSetting, summarizeTokens, swapRaaktBereik,
} from "./storage.js";
import { dienstconflictenNaRuilen } from "./eindplanning.js";
import { dienstconflictTekst } from "../../shared/importDienstconflict.js";
import { type HeropbouwPlan, bouwHeropbouwPlan } from "../../shared/heropbouwPlan.js";
import { type RuilNietToepasbaar, beschrijfRuilNietToepasbaar } from "../../shared/ruilNietToepasbaar.js";
import { isIsoDag } from "../../shared/rapporten/periode.js";

/**
 * Planning heropbouwen uit de opgeslagen matrix: de ENE kern achter
 *  - de knop "Planning opnieuw opbouwen" (POST /api/planning/sync-from-matrix,
 *    bron "handmatig"), en
 *  - het automatisch bijwerken na een inhoudelijke wijziging in het
 *    dienstoverzicht (POST /api/services, bron "dienstoverzicht").
 *
 * Gedeeld: opbouw uit de matrix, replay van goedgekeurde ruilen, de blokkade
 * op onbekende codes en niet-gematchte chauffeurs, de atomaire vervanging, de
 * log en de push-diff per chauffeur.
 *
 * De automatische weg is bewust STRENGER, want niemand kijkt naar een
 * bevestigingsvenster: zij mag alleen tijden, delen en loopnummers van
 * bestaande diensten bijwerken. Zou de heropbouw ook veranderen WIE welke
 * dienst op welke dag rijdt (een dienst erbij of weg, bv. door een gewiste
 * planning, een testdienst of een ruil die niet meer toepasbaar is), dan
 * gebeurt er niets en krijgt de planner de reden plus de weg naar de knop.
 */

export type HeropbouwBron = "handmatig" | "dienstoverzicht";

type PlanningRij = {
  id?: unknown; date?: unknown; startTime?: unknown; endTime?: unknown; line?: unknown;
  loopnr?: unknown; busNumber?: unknown; driverId?: unknown;
};

type OpbouwSamenvatting = Awaited<ReturnType<typeof buildPlanningFromMatrix>>["summary"];
type ReplayTelling = {
  applied: number; skipped: number; alVerwerkt: number; opBord?: number;
  /** De gemiste ruilen die ná de opbouw met de planning in tegenspraak zijn,
   *  bij naam (06-11). Ontbreekt of leeg: niets te melden. */
  nietToepasbaar?: RuilNietToepasbaar[];
};

export type HeropbouwUitkomst =
  | {
    status: "bijgewerkt";
    summary: OpbouwSamenvatting;
    reapplied: ReplayTelling;
    /** Chauffeurs van wie het rooster door déze heropbouw wijzigde. */
    gewijzigdeChauffeurs: number;
    /** Aantal chauffeurs dat NU een push kreeg (handmatig); 0 bij uitstel. */
    gemeld: number;
    /** true = de melding wacht op rust (automatische weg). */
    meldingUitgesteld: boolean;
  }
  /** Alleen automatisch: de verse opbouw is identiek aan wat er stond. */
  | { status: "ongewijzigd"; summary: OpbouwSamenvatting }
  /** Alleen automatisch: er valt niets bij te werken. */
  | { status: "overgeslagen"; reden: "geen-matrix" | "lege-planning"; melding: string }
  | {
    status: "geblokkeerd";
    reden: "onbekende-codes" | "dubbele-diensten" | "toewijzing";
    melding: string;
    unknownCodes: string[];
    unmatchedDrivers: string[];
  }
  /** De planning werd twee keer op rij tijdens het rekenen door iemand anders gewijzigd. */
  | { status: "bezet"; melding: string }
  /** Alleen handmatig met `droog`: niets geschreven, dit is wat de heropbouw zou doen. */
  | { status: "droog"; plan: HeropbouwPlan };

/** Uitkomst voor het antwoord van POST /api/services. */
export type AutoHeropbouwUitkomst = HeropbouwUitkomst | { status: "mislukt"; melding: string };

/** Heropbouw-replay: goedgekeurde ruilen opnieuw toepassen op een vers
 *  gegenereerde planning. De matrix (Excel) kent de ruilen immers niet —
 *  zonder deze stap veegde elke import/heropbouw alle doorgevoerde wissels
 *  weer weg (en moest de planner ze in Excel overtypen). Volgorde op
 *  decidedAt zodat een latere ruil op het resultaat van een eerdere werkt. */
export const reapplyApprovedSwaps = async (
  { shifts, codeStand }: Awaited<ReturnType<typeof buildPlanningFromMatrix>>,
  bereik?: { van: string | null; tot: string | null },
  bijVerplaatsing?: Parameters<typeof applySwapsToPlanningRows<SwapRecord>>[3],
  swaps?: SwapRecord[],
  /** Noem ook gemiste ruilen op voorbije dagen bij naam. Alleen Zet terug: dat zet geregeld dagen terug die al voorbij zijn. */
  ookVoorbij = false,
) => {
  // Ook 'completed': een voltooide ruil is gereden zoals gewisseld (zelfde
  // regel als de maandplanning-weergave). Zonder 'completed' draaide een
  // heropbouw die wissel stil terug en spraken rooster en maandplanning
  // elkaar tegen.
  const approved = (swaps ?? await getSwapsData())
    .filter((sw) => sw.status === "approved" || sw.status === "completed")
    .sort((a, b) => String(a.decidedAt ?? "").localeCompare(String(b.decidedAt ?? "")));
  // Alleen ruilen binnen het geïmporteerde bereik meetellen. Zonder deze filter
  // telde élke historische ruil buiten het bereik als "niet toepasbaar", zodat
  // de import-log een almaar groeiend "(x niet toepasbaar)" meldde terwijl er
  // niets mis was — en een échte mismatch (dienst intussen handmatig verlegd)
  // daarin verdronk.
  // Beide benen tellen (swapRaaktBereik): een maandoverschrijdende 1-op-1-
  // ruil met het terugbeen ín de periode moest anders stil terug.
  const relevant = bereik?.van && bereik?.tot
    ? approved.filter((sw) => swapRaaktBereik(sw, { van: bereik.van!, tot: bereik.tot! }))
    : approved;
  // De dagversie en de gecodeerde opdrachten komen uit dezelfde opbouw
  // als de tijdregels. Ook een terugruil kan in een andere versie vallen.
  const uit = applySwapsToPlanningRows(shifts, relevant, codeStand.isCodeDienst, bijVerplaatsing, codeStand);
  // De gemiste ruilen bij naam, zodat voorbeeld en log zeggen wie, welke
  // dienst, welke dag en bij wie de dienst dan wel staat (06-11: een
  // telling "(7 niet toepasbaar)" verborg een wissel die stil verloren ging).
  // Alleen vandaag en later: aan een voorbije dag valt niets meer te doen,
  // en zulke regels verdrongen de verse wissel (tegenlezing 06-11). Die
  // tellen nog mee in de telling. Volgorde: eerstvolgende dag eerst, daarbinnen
  // de jongste beslissing.
  let nietToepasbaar: RuilNietToepasbaar[] = [];
  const vandaag = brusselsDay(new Date().toISOString());
  const komend = uit.nietToepasbaar
    .map((m) => ({ ...m, dag: String(m.been === "terug" ? m.ruil.returnDate : m.ruil.shiftDate) }))
    .filter((m) => ookVoorbij || m.dag >= vandaag)
    .sort((a, b) => Number(a.dag < vandaag) - Number(b.dag < vandaag) || a.dag.localeCompare(b.dag) || String(b.ruil.decidedAt ?? "").localeCompare(String(a.ruil.decidedAt ?? "")));
  if (komend.length > 0) {
    const users = await getUsersData();
    const naam = (id: unknown) => users.find((u) => String(u.id) === String(id))?.name || `Onbekend (${String(id)})`;
    nietToepasbaar = komend.map(({ ruil, been, dienstBij, dag }) => ({
      id: String(ruil.id),
      van: naam(ruil.requesterId),
      naar: naam(ruil.targetDriverId),
      dienst: String(been === "terug" ? ruil.returnCode : ruil.shiftLine),
      dag,
      been,
      dienstBij: dienstBij.map(naam),
      handmatig: isHandmatigeWissel(ruil),
    }));
  }
  return { applied: uit.applied, skipped: uit.skipped, alVerwerkt: uit.alVerwerkt, opBord: uit.opBord, nietToepasbaar };
};

// --- Wat telt als "het dienstoverzicht wijzigde" ---------------------------

const DIENST_VELDEN = [
  "startTime", "endTime", "loopnr", "startTime2", "endTime2", "loopnr2", "startTime3", "endTime3", "loopnr3",
] as const;

/**
 * Afdruk van alles in het dienstoverzicht waar de planning-opbouw naar kijkt:
 * per dienstnummer de schrijfwijze, de drie tijdsblokken en de loopnummers.
 * Bewust NIET op id: de Excel-import van het dienstoverzicht geeft elke dienst
 * een verse id, ook als er inhoudelijk niets wijzigde. Dubbele nummers: de
 * laatste wint, net als in de opbouw zelf.
 */
export const dienstenAfdruk = (services: ReadonlyArray<Record<string, unknown>>): string => {
  const perNummer = new Map<string, string>();
  for (const s of services) {
    const nummer = String(s?.serviceNumber ?? "").trim();
    // De afwijkingen per dagtype tellen mee (10-10): een gewijzigde
    // woensdagtijd moet de planning net zo goed bijwerken.
    perNummer.set(toLookupToken(nummer), [nummer, ...DIENST_VELDEN.map((veld) => String(s?.[veld] ?? "").trim()), variantenAfdruk(s?.varianten)].join("|"));
  }
  return [...perNummer].sort(([a], [b]) => a.localeCompare(b)).map(([sleutel, waarde]) => `${sleutel}=${waarde}`).join("\n");
};

/** Verschilt het opgeslagen dienstoverzicht inhoudelijk van wat er stond? */
export const dienstenVerschillenVoorPlanning = (
  vorige: ReadonlyArray<Record<string, unknown>>,
  volgende: ReadonlyArray<Record<string, unknown>>,
): boolean => dienstenAfdruk(vorige) !== dienstenAfdruk(volgende);

// --- Afdrukken van de planning ----------------------------------------------

const tekst = (v: unknown) => String(v ?? "");
const dienstSleutel = (r: PlanningRij) =>
  `${tekst(r.date)}|${tekst(r.startTime)}|${tekst(r.endTime)}|${tekst(r.line)}|${tekst(r.loopnr)}|${tekst(r.busNumber)}`;

// De push-diff (wie ziet welke dag veranderen) staat sinds 09-10 in
// ./roosterMelding.ts: per chauffeur per dag een afdruk, en de melding noemt de
// dagen. Hier blijven alleen de afdrukken die de vangrails van de automatische
// weg nodig hebben.

/** Wie rijdt welke dienst op welke dag, los van tijden, delen en loopnummers. */
const toewijzingen = (rows: ReadonlyArray<PlanningRij>) =>
  new Map(rows.map((r) => [`${tekst(r.date)}|${toLookupToken(tekst(r.line))}|${tekst(r.driverId)}`, r] as const));

const rijAfdruk = (r: PlanningRij) => `${tekst(r.id)}|${tekst(r.driverId)}|${dienstSleutel(r)}`;
const zelfdeRijen = (a: ReadonlyArray<PlanningRij>, b: ReadonlyArray<PlanningRij>) => {
  if (a.length !== b.length) return false;
  const links = a.map(rijAfdruk).sort();
  const rechts = b.map(rijAfdruk).sort();
  return links.every((waarde, i) => waarde === rechts[i]);
};

// --- Meldingswachtrij: één melding per chauffeur per reeks wijzigingen ------
//
// Het dienstoverzicht slaat per dienst op: wie een nieuwe dienstregeling
// invoert, bewaart tien tot twintig keer kort na elkaar, en elke save herbouwt
// de planning. Zou elke heropbouw meteen pushen, dan krijgt een chauffeur die
// drie van die diensten rijdt drie keer "Rooster bijgewerkt".
//
// Daarom pusht de automatische weg niet zelf. Ze noteert per geraakte
// chauffeur de afdruk van zijn rooster van VÓÓR de eerste wijziging (de
// basis) en het moment van de laatste wijziging. De cron
// /api/cron/rooster-meldingen (elke 5 minuten) verstuurt pas na
// ROOSTER_MELDING_RUST_MS zonder nieuwe wijziging, en alleen naar wie zijn
// rooster dan nog van de basis verschilt. Gevolg: één melding per chauffeur
// per reeks, over de EINDtoestand; wie na een vergissing weer bij zijn oude
// rooster uitkomt, krijgt niets. De handmatige knop pusht meteen (zoals
// altijd) en neemt de wachtrij mee, zodat niemand twee keer hetzelfde hoort.
// Wie een dienst door ziekte kwijt is, krijgt daarover geen roostermelding
// (zonderZiekte). Geen migratie: de wachtrij is één rij in app_settings.

export const ROOSTER_MELDING_WACHTRIJ_KEY = "rooster_melding_wachtrij";
export const ROOSTER_MELDING_RUST_MS = ROOSTER_MELDING_RUST_MINUTEN * 60 * 1000;
export { ROOSTER_MELDING_RUST_MINUTEN };

/**
 * Basis van één chauffeur in de wachtrij: zijn dag-afdrukken van vóór de
 * eerste wijziging ({} = had geen diensten). Een wachtrij van vóór 09-10 draagt
 * per chauffeur nog één tekst (de afdruk van het hele rooster); die wordt nog
 * één keer op de oude manier vergeleken en meldt dan zonder dagen.
 */
type Basis = DagAfdrukken | string;

type Wachtrij = {
  /** ISO-moment van de laatste automatische heropbouw die iets wijzigde. */
  laatsteWijziging: string;
  /** Per chauffeur zijn basis. */
  basis: Record<string, Basis>;
};

const LEGE_WACHTRIJ = { laatsteWijziging: null, basis: {} };

const leesBasis = (ruw: unknown): Basis => {
  if (ruw && typeof ruw === "object" && !Array.isArray(ruw)) {
    return Object.fromEntries(Object.entries(ruw as Record<string, unknown>).map(([dag, afdruk]) => [dag, tekst(afdruk)]));
  }
  return tekst(ruw);
};

const leesWachtrij = async (): Promise<Wachtrij | null> => {
  const ruw = await getAppSetting<{ laatsteWijziging?: unknown; basis?: unknown }>(ROOSTER_MELDING_WACHTRIJ_KEY);
  if (!ruw || typeof ruw !== "object") return null;
  const basis = ruw.basis && typeof ruw.basis === "object" && !Array.isArray(ruw.basis) ? ruw.basis as Record<string, unknown> : {};
  const laatsteWijziging = typeof ruw.laatsteWijziging === "string" ? ruw.laatsteWijziging : "";
  if (!laatsteWijziging || Object.keys(basis).length === 0) return null;
  return { laatsteWijziging, basis: Object.fromEntries(Object.entries(basis).map(([id, b]) => [id, leesBasis(b)])) };
};

const isRijp = (wachtrij: Wachtrij, nu: number) => {
  const sinds = Date.parse(wachtrij.laatsteWijziging);
  return !Number.isFinite(sinds) || nu - sinds >= ROOSTER_MELDING_RUST_MS;
};

/** De huidige stand waartegen een wachtrij vergeleken wordt: dag-afdrukken, en de oude afdruk alleen als een basis die nog nodig heeft. */
type Stand = { dagen: ReadonlyMap<string, DagAfdrukken>; rijen: ReadonlyArray<PlanningRij> };

/**
 * Wie uit de wachtrij heeft nu een ander rooster dan zijn basis, en op welke
 * dagen? Een oude basis (één tekst) geeft de chauffeur zonder dagen terug.
 */
const teMeldenUitWachtrij = (wachtrij: Wachtrij, stand: Stand): Map<string, string[]> => {
  const uit = new Map<string, string[]>();
  let oudeAfdrukken: Map<string, string> | null = null;
  for (const [id, basis] of Object.entries(wachtrij.basis)) {
    if (typeof basis === "string") {
      oudeAfdrukken ??= roosterAfdrukken(stand.rijen);
      if (basis !== (oudeAfdrukken.get(id) ?? "")) uit.set(id, []);
      continue;
    }
    const dagen = gewijzigdeDagen(basis, stand.dagen.get(id));
    if (dagen.length > 0) uit.set(id, dagen);
  }
  return uit;
};

const NIET_VERSTUURD = "De roostermeldingen zijn niet verstuurd: nakijken wie ziek is, is mislukt. De wachtrij blijft staan, de volgende beurt probeert het opnieuw.";

/**
 * Over ziekte gaat nooit een bericht naar een chauffeur (regel van 06-10). De
 * cron, de knop en het bewaren gaan alle drie langs hier, met de regel van de
 * import: een dag waarop iemand ziek is en geen dienst met uren meer heeft, valt
 * uit de melding. Wie geen dag overhoudt valt helemaal weg, want een lege lijst
 * met dagen geeft de algemene tekst.
 *
 * Er wordt alleen gelezen als er ergens een dienst wegviel. Lukt dat lezen niet,
 * dan gooit de cron en blijft de wachtrij staan. De knop en het bewaren zwijgen
 * dan over elke dag waarop een dienst wegviel, en melden de rest.
 */
const zonderZiekte = async (teMelden: Map<string, string[]>, stand: Stand, bijLeesfout: "gooi" | "zwijg"): Promise<Map<string, string[]>> => {
  const heeftUren = (id: string, dag: string) => !!stand.dagen.get(id)?.[dag];
  const zonderUren = [...teMelden].flatMap(([id, dagen]) => dagen.filter((dag) => !heeftUren(id, dag)));
  if (zonderUren.length === 0) return teMelden;
  const laatVallen = (valtWeg: (id: string, dag: string) => boolean) => {
    const uit = new Map<string, string[]>();
    for (const [id, dagen] of teMelden) {
      const over = dagen.filter((dag) => !valtWeg(id, dag));
      // Een wachtrij in de oude vorm kent geen dagen en houdt haar algemene tekst.
      if (over.length > 0 || dagen.length === 0) uit.set(id, over);
    }
    return uit;
  };
  try {
    // Op een dag die niet bestaat geeft de database een fout, en dan bleef de wachtrij voor altijd staan.
    const echt = zonderUren.filter(isIsoDag).sort();
    const [van, tot] = [echt[0], echt[echt.length - 1]];
    const [leave, matrix, users, planningCodes] = await Promise.all([
      getLeaveData({ endOnOrAfter: van }), getPlanningMatrixRows({ van, tot }), getUsersData(), getPlanningCodesData(),
    ]);
    const ziek = ziekteInMatrix({ users, planningCodes }).ziekIn(matrix);
    return laatVallen((id, dag) => verdwijntDoorZiekte(ziek.has(dagSleutel(id, dag)), afwezigOp(leave, id, dag), heeftUren(id, dag)));
  } catch (err) {
    if (bijLeesfout === "gooi") {
      const regel = { source: "rooster-meldingen", message: NIET_VERSTUURD };
      // Zonder versie gaat een fout die op Opgelost staat nooit meer open (foutgroepen.ts). Zelfde vorm als in vite.config.ts.
      const release = (process.env.VERCEL_GIT_COMMIT_SHA ?? "").slice(0, 7) || undefined;
      await logClientError({ ...regel, release, fingerprint: fingerprintVan(regel) });
      throw new Error(NIET_VERSTUURD, { cause: err });
    }
    console.error("Nakijken wie ziek is, is mislukt. Over de dagen waarop een dienst wegviel gaat geen roostermelding uit.", err);
    return laatVallen((id, dag) => !heeftUren(id, dag));
  }
};

/**
 * Automatische weg, ná het vervangen: de geraakte chauffeurs in de wachtrij
 * zetten. Een wachtrij die al rijp was (de cron liep nog niet, of draait niet
 * in deze omgeving) hoort bij de VORIGE reeks: die gaat eerst de deur uit,
 * tegen de stand van vóór deze heropbouw. Die melding noemt alleen de dagen,
 * niet wat er nu staat: de dagen zijn geteld tegen `oud`, maar de planning is
 * op dit moment al door deze heropbouw vervangen, dus `oud.rijen` is niet meer
 * waar. Wie door deze heropbouw opnieuw wijzigt, leest de stand in de melding
 * van de nieuwe reeks.
 */
const zetInWachtrij = async (gewijzigd: readonly string[], oud: Stand, nu: number) => {
  let wachtrij = await leesWachtrij();
  if (wachtrij && isRijp(wachtrij, nu)) {
    await verstuurRoosterPushes(await zonderZiekte(teMeldenUitWachtrij(wachtrij, oud), oud, "zwijg"));
    wachtrij = null;
  }
  const basis: Record<string, Basis> = { ...(wachtrij?.basis ?? {}) };
  for (const id of gewijzigd) if (!(id in basis)) basis[id] = oud.dagen.get(id) ?? {};
  await setAppSetting(ROOSTER_MELDING_WACHTRIJ_KEY, { laatsteWijziging: new Date(nu).toISOString(), basis });
};

/**
 * Cron: verstuur de wachtrij zodra het lang genoeg stil is. Faalt het
 * nakijken of het versturen, dan blijft de wachtrij staan en probeert de
 * volgende beurt het opnieuw. Kwam er tijdens het versturen een wijziging bij,
 * dan blijft de wachtrij bestaan met als nieuwe basis het rooster waarover net
 * gemeld is.
 */
export const verstuurRoosterMeldingen = async (nu = Date.now()): Promise<{ status: "leeg" | "wacht" | "verstuurd"; ontvangers: number }> => {
  const wachtrij = await leesWachtrij();
  if (!wachtrij) return { status: "leeg", ontvangers: 0 };
  if (!isRijp(wachtrij, nu)) return { status: "wacht", ontvangers: 0 };
  const rijen = await getPlanningData() as PlanningRij[];
  const huidig: Stand = { dagen: roosterDagAfdrukken(rijen), rijen };
  // De tekst noemt de stand van dit moment: dezelfde lezing als de vergelijking.
  const teMelden = await zonderZiekte(teMeldenUitWachtrij(wachtrij, huidig), huidig, "gooi");
  const ontvangers = await verstuurRoosterPushes(teMelden, { rijen });
  const later = await leesWachtrij();
  if (later && later.laatsteWijziging !== wachtrij.laatsteWijziging) {
    const basis: Record<string, Basis> = { ...later.basis };
    for (const id of Object.keys(wachtrij.basis)) basis[id] = huidig.dagen.get(id) ?? {};
    await setAppSetting(ROOSTER_MELDING_WACHTRIJ_KEY, { laatsteWijziging: later.laatsteWijziging, basis });
  } else {
    await setAppSetting(ROOSTER_MELDING_WACHTRIJ_KEY, LEGE_WACHTRIJ);
  }
  return { status: "verstuurd", ontvangers };
};

// --- De kern ------------------------------------------------------------------

/** Hoogstens zoveel gemiste ruilen voluit in één logregel; het voorbeeld en
 *  het heropbouw-venster tonen ze altijd allemaal. */
const NIET_TOEPASBAAR_VOLUIT = 20;

export const replayTekst = (reapplied: ReplayTelling) => {
  const basis = `${reapplied.applied} goedgekeurde ruil(en) opnieuw doorgevoerd${reapplied.alVerwerkt > 0 ? `, ${reapplied.alVerwerkt} al in de Excel verwerkt` : ""}${(reapplied.opBord ?? 0) > 0 ? `, ${reapplied.opBord} van een code-dienst op het bord` : ""}${reapplied.skipped > 0 ? ` (${reapplied.skipped} niet toepasbaar)` : ""}`;
  const lijst = reapplied.nietToepasbaar ?? [];
  if (lijst.length === 0) return basis;
  // Ook bij een 1-op-1 die als doorgevoerd telt kan een been verloren gaan,
  // dus de lijst staat los van de telling "niet toepasbaar".
  const rest = lijst.length > NIET_TOEPASBAAR_VOLUIT ? `; en nog ${lijst.length - NIET_TOEPASBAAR_VOLUIT}` : "";
  return `${basis}. Let op, ruilen die de planning nu tegenspreekt: ${lijst.slice(0, NIET_TOEPASBAAR_VOLUIT).map((r) => beschrijfRuilNietToepasbaar(r, DAG_DMJ)).join("; ")}${rest}`;
};

const dienstLabel = (r: PlanningRij) => `${DAG_DMJ(tekst(r.date))} dienst ${tekst(r.line)}`;

const NAAR_DE_KNOP = "Controleer dit en bouw de planning zelf opnieuw op in Beheer planning.";

/**
 * Bouwt de planning opnieuw op uit de opgeslagen matrix en het huidige
 * dienstoverzicht. Gooit bij een technische fout; de aanroeper beslist wat
 * dat betekent (de knop: 500, de automatische weg: nooit de save laten falen).
 */
export const heropbouwPlanning = async (
  req: AuthenticatedRequest,
  bron: HeropbouwBron,
  opties: { /** Droge run (09-10): alleen tonen wat er zou veranderen, niets schrijven. */ droog?: boolean } = {},
): Promise<HeropbouwUitkomst> => {
  const automatisch = bron === "dienstoverzicht";
  // Hooguit twee pogingen: schreef iemand anders (import, ruil-doorvoer)
  // tijdens het rekenen in planning of matrix, dan is de verse set al
  // verouderd. Eén keer opnieuw rekenen op de nieuwe stand; gebeurt het weer,
  // dan stoppen we zonder te schrijven.
  for (let poging = 1; poging <= 2; poging++) {
    const versieVoor = await getPlanningVersion();
    const [generatedPlanning, vorigePlanning] = await Promise.all([buildPlanningFromMatrix(), getPlanningData()]);
    const { summary, shifts } = generatedPlanning;

    if (automatisch && summary.importedDays === 0) {
      return { status: "overgeslagen", reden: "geen-matrix", melding: "er is nog geen planning geïmporteerd, er valt niets bij te werken." };
    }

    // De replay wijzigt de houder ter plaatse. Bewaar net als bij de import
    // de oorspronkelijke verdeling van deze poging, ook bij een herlezing.
    const voorRuilen = shifts.map(({ id, date, line, driverId }) => ({ id, date, line, driverId }));
    const reapplied = await reapplyApprovedSwaps(generatedPlanning);

    // Zelfde vangrails als /import: zonder deze guard liet een naamswijziging
    // in gebruikersbeheer ("unmatched driver") hier stilletjes alle diensten
    // van die chauffeur uit de planning vallen bij het heropbouwen.
    if (summary.unknownCodes.length > 0 || summary.unmatchedDrivers.length > 0) {
      const uitkomst: HeropbouwUitkomst = {
        status: "geblokkeerd",
        reden: "onbekende-codes",
        melding: automatisch
          ? `er zijn onbekende codes of niet-gematchte chauffeurs (codes: ${summarizeTokens(summary.unknownCodes)}; chauffeurs: ${summarizeTokens(summary.unmatchedDrivers)}). Los dit op (planningscodes, dienstnummers of gebruikersnamen) en bouw de planning daarna opnieuw op in Beheer planning.`
          : "Opnieuw opbouwen geblokkeerd: er zijn onbekende codes of niet-gematchte chauffeurs. Los deze eerst op (planningscodes/gebruikersnamen) en probeer opnieuw.",
        unknownCodes: summary.unknownCodes,
        unmatchedDrivers: summary.unmatchedDrivers,
      };
      if (automatisch) await logNietBijgewerkt(req, uitkomst.melding);
      return uitkomst;
    }

    // Pas na de laatste overdracht. Een dubbel rooster kan ook exact dezelfde
    // houders hebben als het opgeslagen rooster en zo de toewijzingstoets passeren.
    const conflicten = dienstconflictenNaRuilen({
      voorRuilen, naRuilen: shifts, codeOpdrachten: generatedPlanning.codeStand.opdrachten,
    });
    if (conflicten.length > 0) {
      const namen = new Map((await getUsersData()).map(u => [String(u.id), u.name] as const));
      const details = (automatisch ? conflicten.slice(0, 1) : conflicten)
        .map(c =>
          `${namen.get(c.driverId) || "Onbekende chauffeur"} zou op ${DAG_DMJ(c.date)} ${dienstconflictTekst(c)} krijgen`)
        .join(". ");
      const meer = automatisch && conflicten.length > 1 ? ` In totaal zijn er ${conflicten.length} conflicten.` : "";
      const melding = `De roosters blijven ongewijzigd. ${details}.${meer} Controleer de matrix en de ruilen.`;
      if (automatisch) await logNietBijgewerkt(req, `dubbele diensten na de ruilen (${conflicten.length}). De roosters blijven ongewijzigd.`);
      return { status: "geblokkeerd", reden: "dubbele-diensten", melding, unknownCodes: [], unmatchedDrivers: [] };
    }

    // Droge run vóór de knop (09-10, keuze Jarno): dezelfde opbouw en replay,
    // maar niets schrijven, loggen of pushen. Het plan zegt per chauffeur welke
    // dagen veranderen en wat hij nu heeft, zodat handmatige wijzigingen die
    // verdwijnen zichtbaar zijn vóór de bevestiging.
    if (opties.droog && !automatisch) {
      const namen = new Map((await getUsersData()).map((u) => [String(u.id), String(u.name ?? "")] as const));
      const dagen = shifts.map((s) => tekst(s.date)).filter(Boolean).sort();
      const plan = bouwHeropbouwPlan({
        vorige: vorigePlanning as PlanningRij[],
        nieuw: shifts,
        namen,
        dagenInMatrix: summary.importedDays,
        periode: { van: dagen[0] ?? null, tot: dagen[dagen.length - 1] ?? null },
        ruilen: { toegepast: reapplied.applied, nietToepasbaar: reapplied.skipped, lijst: reapplied.nietToepasbaar ?? [] },
      });
      if (summary.controleMelding) plan.controleMelding = summary.controleMelding;
      return { status: "droog", plan };
    }

    if (automatisch) {
      if (vorigePlanning.length === 0) {
        const melding = `de actieve planning is leeg (gewist of nog niet opgebouwd), automatisch vullen doet het portaal niet. ${NAAR_DE_KNOP}`;
        await logNietBijgewerkt(req, melding);
        return { status: "overgeslagen", reden: "lege-planning", melding };
      }
      // Alleen bijwerken, nooit herverdelen: dezelfde chauffeur, dezelfde
      // dienst, dezelfde dag, vóór en na.
      const voor = toewijzingen(vorigePlanning as PlanningRij[]);
      const na = toewijzingen(shifts);
      const erbij = [...na].filter(([sleutel]) => !voor.has(sleutel)).map(([, rij]) => rij);
      const weg = [...voor].filter(([sleutel]) => !na.has(sleutel)).map(([, rij]) => rij);
      if (erbij.length > 0 || weg.length > 0) {
        const delen: string[] = [];
        if (erbij.length > 0) delen.push(`${erbij.length} dienst(en) erbij of bij iemand anders (${summarizeTokens(erbij.map(dienstLabel), 3)})`);
        if (weg.length > 0) delen.push(`${weg.length} dienst(en) weg bij de huidige chauffeur (${summarizeTokens(weg.map(dienstLabel), 3)})`);
        const melding = `de heropbouw zou niet alleen tijden bijwerken maar ook wijzigen wie welke dienst rijdt: ${delen.join(", ")}. ${NAAR_DE_KNOP}`;
        await logNietBijgewerkt(req, melding);
        return { status: "geblokkeerd", reden: "toewijzing", melding, unknownCodes: [], unmatchedDrivers: [] };
      }
      // Niets te doen (bv. een dienst gewijzigd die niemand rijdt): geen
      // schrijfactie, dus ook geen planning_version-tik en geen refetch bij
      // elke verbonden client.
      if (zelfdeRijen(vorigePlanning as PlanningRij[], shifts)) return { status: "ongewijzigd", summary };
    }

    // Diff vóór het vervangen: alleen chauffeurs van wie het rooster écht
    // wijzigt krijgen een push, en de melding noemt de dagen. Iedereen elke
    // keer pingen traint mensen om meldingen te negeren, en dan mist iemand de
    // wijziging die wél telt.
    const oud: Stand = { dagen: roosterDagAfdrukken(vorigePlanning as PlanningRij[]), rijen: vorigePlanning as PlanningRij[] };
    const nieuw: Stand = { dagen: roosterDagAfdrukken(shifts), rijen: shifts }; // ruilen zijn in-place toegepast
    const gewijzigdDagen = gewijzigdeDagenPerChauffeur(oud.dagen, nieuw.dagen);
    const gewijzigd = [...gewijzigdDagen.keys()];

    const versieNu = await getPlanningVersion();
    if (versieVoor !== null && versieNu !== null && versieVoor !== versieNu) continue;

    await replacePlanningData(shifts);

    if (automatisch) {
      // Vanaf hier IS de planning bijgewerkt. Wat nog volgt (log, wachtrij)
      // mag die uitkomst niet meer in een "mislukt" veranderen.
      try {
        await logActivity(
          req,
          "planning",
          "Planning automatisch bijgewerkt",
          `Na een wijziging in het dienstoverzicht: ${summary.generatedShifts} diensten opgebouwd vanuit de actuele matrix, ${replayTekst(reapplied)}. Het rooster van ${gewijzigd.length} chauffeur(s) wijzigde, zij krijgen één melding zodra het ${ROOSTER_MELDING_RUST_MINUTEN} minuten stil is in het dienstoverzicht.`,
        );
      } catch (err) {
        console.error("Automatische heropbouw loggen mislukt.", err);
      }
      // De wachtrij is een gemak, geen voorwaarde: lukt ze niet (app_settings
      // onbereikbaar), dan liever nu een melding dan geen melding. Op deze weg
      // valt nooit een dienst weg, daarom gaat ze niet langs zonderZiekte.
      let uitgesteld = gewijzigd.length > 0;
      if (gewijzigd.length > 0) {
        try {
          await zetInWachtrij(gewijzigd, oud, Date.now());
        } catch (err) {
          console.error("Meldingswachtrij bijwerken mislukt, de melding gaat nu meteen uit.", err);
          uitgesteld = false;
          try { await verstuurRoosterPushes(gewijzigdDagen, { rijen: shifts }); } catch (pushErr) { console.error("Rooster-melding versturen mislukt.", pushErr); }
        }
      }
      return {
        status: "bijgewerkt", summary, reapplied, gewijzigdeChauffeurs: gewijzigd.length,
        gemeld: uitgesteld ? 0 : gewijzigd.length, meldingUitgesteld: uitgesteld,
      };
    }

    await logActivity(
      req,
      "planning",
      "Planning opnieuw opgebouwd",
      `${summary.generatedShifts} diensten opgebouwd vanuit de actuele matrix, ${replayTekst(reapplied)}. Onbekende codes: ${summarizeTokens(summary.unknownCodes)}.`,
    );
    // "Staat mijn rooster er al op?" is dé vraag van personeel — beantwoord
    // hem proactief, maar alleen bij wie er iets veranderde. Wie nog in de
    // wachtrij van de automatische weg stond, wordt tegen zíjn basis
    // beoordeeld en gaat nu mee: daarna is de wachtrij leeg.
    let ontvangers = gewijzigdDagen;
    try {
      const wachtrij = await leesWachtrij();
      if (wachtrij) {
        ontvangers = new Map([
          ...[...gewijzigdDagen].filter(([id]) => !(id in wachtrij.basis)),
          ...teMeldenUitWachtrij(wachtrij, nieuw),
        ]);
        await setAppSetting(ROOSTER_MELDING_WACHTRIJ_KEY, LEGE_WACHTRIJ);
      }
    } catch (err) {
      console.error("Meldingswachtrij lezen mislukt, de knop meldt alleen zijn eigen wijzigingen.", err);
    }
    // De tekst noemt wat er nu staat: de planning die hierboven geschreven is,
    // ook voor wie uit de wachtrij meekomt (die is tegen `nieuw` vergeleken).
    const gemeld = await verstuurRoosterPushes(await zonderZiekte(ontvangers, nieuw, "zwijg"), { rijen: shifts });
    return { status: "bijgewerkt", summary, reapplied, gewijzigdeChauffeurs: gewijzigd.length, gemeld, meldingUitgesteld: false };
  }

  const melding = automatisch
    ? "de planning werd op hetzelfde moment door iemand anders gewijzigd (import of dienstruil). Bouw de planning zo meteen zelf opnieuw op in Beheer planning."
    : "De planning werd op hetzelfde moment door iemand anders gewijzigd (import of dienstruil). Probeer het zo meteen opnieuw.";
  if (automatisch) await logNietBijgewerkt(req, melding);
  return { status: "bezet", melding };
};

const logNietBijgewerkt = (req: AuthenticatedRequest, melding: string) =>
  logActivity(req, "planning", "Planning niet automatisch bijgewerkt", `Na een wijziging in het dienstoverzicht: ${melding}`);

/**
 * De automatische weg voor POST /api/services. Gooit NOOIT: het dienstoverzicht
 * is op dit punt al opgeslagen, en een heropbouw die struikelt mag die save
 * niet alsnog laten mislukken. Elke afloop komt terug als uitkomst, zodat de
 * planner leest wat er gebeurde.
 */
export const heropbouwNaDienstoverzicht = async (req: AuthenticatedRequest): Promise<AutoHeropbouwUitkomst> => {
  try {
    return await heropbouwPlanning(req, "dienstoverzicht");
  } catch (err) {
    console.error("Automatisch bijwerken van de planning na het dienstoverzicht is mislukt.", err);
    const melding = "er ging iets mis bij het opbouwen, de planning is niet gewijzigd. Bouw ze zelf opnieuw op in Beheer planning.";
    try { await logNietBijgewerkt(req, melding); } catch { /* het antwoord meldt het al */ }
    return { status: "mislukt", melding };
  }
};

/** Wat POST /api/services over de automatische heropbouw terugmeldt: genoeg
 *  voor een toast die zegt wat er gebeurde, zonder de volledige samenvatting. */
export const planningUitkomstVoorAntwoord = (uit: AutoHeropbouwUitkomst) => {
  if (uit.status === "bijgewerkt") {
    return {
      status: uit.status,
      controleMelding: uit.summary.controleMelding,
      generatedShifts: uit.summary.generatedShifts,
      gewijzigdeChauffeurs: uit.gewijzigdeChauffeurs,
      meldingUitgesteld: uit.meldingUitgesteld,
      meldingNaMinuten: ROOSTER_MELDING_RUST_MINUTEN,
    };
  }
  if (uit.status === "ongewijzigd") return { status: uit.status, controleMelding: uit.summary.controleMelding };
  if (uit.status === "geblokkeerd") {
    return { status: uit.status, reden: uit.reden, melding: uit.melding, unknownCodes: uit.unknownCodes, unmatchedDrivers: uit.unmatchedDrivers };
  }
  if (uit.status === "overgeslagen") return { status: uit.status, reden: uit.reden, melding: uit.melding };
  // De automatische weg draait nooit droog; de knop beantwoordt dat zelf.
  if (uit.status === "droog") return { status: uit.status };
  return { status: uit.status, melding: uit.melding };
};
