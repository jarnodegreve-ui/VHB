import { nummerSleutel } from "../../../shared/liveBussen.js";
import { tijdenOpDag, type MetVarianten } from "../../../shared/dagtype.js";
import { normaliseerTijd } from "../../../shared/tijdNotatie.js";

/**
 * Welke dienst hoort bij een bus die loop L en rit R rijdt? Zuiver: geen
 * database, geen klok. De regel is overal dezelfde: liever geen dienst dan een
 * foute. Spreken twee bronnen elkaar tegen, of blijven er twee diensten over,
 * dan komt er geen.
 *
 * Noemt de planning diensten voor die dag, dan beslist zij (`uitPlanning`). Op
 * een dag zonder geplande diensten geldt de voorzichtige regel van `koppel`.
 *
 * Een loopnummer alleen zegt niets: hetzelfde nummer hoort op een schooldag bij
 * een andere dienst dan in de vakantie, en rijdt in de voormiddag soms bij een
 * andere dienst dan in de namiddag. Daarom tellen het dagtype en het geplande
 * uur altijd mee. Geeft De Lijn geen uren, dan telt het uur van nu
 * (`dienstOpNu`).
 */

/** Eén dienst op één dag, met de delen (loop en uren) die op dat dagtype gelden. */
export type DagDienst = { nummer: string; delen: { loop: string; begin: number; einde: number }[] };
/** Een rit uit de dienstopbouw. `loop` is leeg als ze daar geen loopnummer draagt. */
export type DagRit = {
  dienst: string; loop: string; rit: string; begin: number; einde: number; van: string | null; naar: string | null;
  /** Alleen om te tonen: de lijn kiest nooit mee welke rit of dienst het is. */
  lijn?: string;
};

/** Alles wat de server over één dienstdag weet. */
export type DagStand = {
  diensten: DagDienst[];
  /** De diensten die de dekking die dag verwacht; null = de dekking zegt niets. */
  verwacht: ReadonlySet<string> | null;
  /** De ritten uit de dienstopbouw: eerst die van het dagtype zelf, dan die van
   *  het dagtype waarvan het afwijkt (een woensdag kan alleen haar afwijkende
   *  diensten bevatten). */
  ritten: DagRit[][];
  /** Wat er die dag gepland staat; ontbreekt als de planning geen dienst noemt. */
  gepland?: {
    /** De geplande diensten die het dienstoverzicht van die dag kent. */
    nummers: ReadonlySet<string>;
    /** De ritten van die diensten, uit welk dagtype van de dienstopbouw ook. */
    ritten: DagRit[];
    /** Niet-geplande diensten waarvan de dienstopbouw niet zegt of ze die dag
     *  horen te rijden, en die dus open kunnen staan. */
    onbekend: ReadonlySet<string>;
  };
};

/** Waarom een bus geen dienst kreeg. Staat alleen als aantal in de logs. */
export type Reden = "loop niet gekend" | "niet in de planning" | "bronnen spreken elkaar tegen" | "meer dan één dienst" | "te weinig bronnen" | "rit voorbij";

export type Koppeling = {
  dienst: string | null;
  rit: DagRit | null;
  /** De volgende rit van de loop, alleen als ze die dag zeker rijdt. */
  volgende: DagRit | null;
  /** Na deze rit komt er zeker geen meer. Niet hetzelfde als geen `volgende`. */
  laatste: boolean;
  /** Null als er een dienst is. */
  waarom: Reden | null;
};
const geen = (waarom: Reden): Koppeling => ({ dienst: null, rit: null, volgende: null, laatste: false, waarom });

/** Zoveel minuten mag het geplande uur buiten de rit vallen: de haltetijden van
 *  De Lijn en de uren van de dienstopbouw zijn elk apart afgerond. */
const RIT_SPELING_MIN = 3;

/** Zoveel minuten na het einde van een rit, en na het uur waarop de volgende
 *  had moeten vertrekken, zegt de rit waarop een bus aangemeld staat niets meer. */
export const RIT_OUD_MIN = 15;

const minuten = (tijd: string | null | undefined): number | null => {
  const t = normaliseerTijd(tijd);
  return t === null ? null : Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
};

/** De delen van een dienst op een dagtype. De klok loopt door na middernacht:
 *  een einde vóór het begin, of een deel vóór het vorige deel, is de nacht erna. */
export function dienstDelen(dienst: MetVarianten, dagtype: string): DagDienst["delen"] {
  const t = tijdenOpDag(dienst, dagtype);
  const uit: DagDienst["delen"] = [];
  let vorige = 0;
  for (const [van, tot, loopnr] of [[t.startTime, t.endTime, t.loopnr], [t.startTime2, t.endTime2, t.loopnr2], [t.startTime3, t.endTime3, t.loopnr3]] as const) {
    let begin = minuten(van);
    let einde = minuten(tot);
    if (begin === null || einde === null) continue;
    if (begin < vorige) begin += 1440;
    while (einde < begin) einde += 1440;
    vorige = begin;
    const loop = nummerSleutel(loopnr);
    if (loop) uit.push({ loop, begin, einde });
  }
  return uit;
}

/** Twee ritten met een ander uur of een ander doel zijn er twee. */
const ritAfdruk = (r: DagRit) => [r.begin, r.einde, r.van, r.naar].join("|");

/** De rit die overbleef. Noemen haar regels niet allemaal dezelfde lijn, dan staat er geen. */
const eneRit = (raak: readonly DagRit[]): DagRit => (raak.every((r) => r.lijn === raak[0]!.lijn) ? raak[0]! : { ...raak[0]!, lijn: undefined });

/** De rit in de dienstopbouw. `kent` = de dienstopbouw kent deze loop op dit
 *  dagtype; een gekende loop zonder deze rit is een tegenspraak. */
function zoekRit(ritten: readonly DagRit[][], loop: string, rit: string, minuut: number) {
  // Een loop die het dagtype zelf kent, wordt nooit elders gezocht: op het
  // andere dagtype hoort hetzelfde nummer bij een andere dienst.
  const lijst = ritten.find((l) => l.some((r) => r.loop === loop)) ?? null;
  const raak = (lijst ?? []).filter((r) => r.loop === loop && r.rit === rit && minuut >= r.begin - RIT_SPELING_MIN && minuut <= r.einde + RIT_SPELING_MIN);
  // Dezelfde rit kan onder meer dan één dienstnummer staan, maar twee ritten met
  // een ander uur of een ander doel zijn er twee: dan weten we niet welke.
  const enig = new Set(raak.map(ritAfdruk)).size === 1;
  return { kent: lijst !== null, raak: enig ? raak : [] };
}

/** Rijdt deze dienst vandaag, voor zover de dekking iets zegt? */
const verwachtHem = (dag: DagStand, dienst: string): boolean => dag.verwacht === null || dag.verwacht.has(nummerSleutel(dienst));

/** De eerste rit van de loop na de rit van nu (`raak`, onder elk dienstnummer dat
 *  ze draagt). Weten we niet zeker dat ze rijdt, of wijzen twee ritten op dat uur
 *  een andere kant uit, dan ook geen latere rit, want die is de volgende niet. */
function zoekVolgende(dag: DagStand, loop: string, raak: readonly DagRit[]): { rit: DagRit | null; begin: number | null } {
  const { einde } = raak[0]!;
  const nu = new Set(raak.map((r) => nummerSleutel(r.dienst)));
  // Een dienst die het dagtype zelf kent, rijdt niet ook nog zijn gewone ritten.
  const geldt = (r: DagRit, i: number) => !dag.ritten.slice(0, i).some((l) => l.some((x) => x.dienst === r.dienst));
  const later = dag.ritten.flatMap((l, i) => l.filter((r) =>
    // Een rit zonder loopnummer van dezelfde dienst kan bij deze loop horen.
    (r.loop === loop || (r.loop === "" && nu.has(nummerSleutel(r.dienst)))) && r.begin >= einde && geldt(r, i)));
  if (later.length === 0) return { rit: null, begin: null };
  const begin = Math.min(...later.map((r) => r.begin));
  const dan = later.filter((r) => r.begin === begin);
  // Rijdt een dienst van nu verder, dan moet elke dienst die de rit van nu kan
  // zijn dat doen. Een dienst die overneemt, moet de dekking verwachten.
  const blijft = [...nu].every((n) => dan.some((r) => nummerSleutel(r.dienst) === n));
  const rijdt = (dienst: string) => (nu.has(dienst) ? blijft : dag.verwacht !== null && dag.verwacht.has(dienst));
  const straks = dan.filter((r) => r.loop === loop && rijdt(nummerSleutel(r.dienst)) && dag.diensten.some((d) =>
    nummerSleutel(d.nummer) === nummerSleutel(r.dienst) && d.delen.some((p) => p.loop === loop && begin >= p.begin - RIT_SPELING_MIN && begin <= p.einde)));
  const enig = new Set(straks.map((r) => [r.einde, r.naar].join("|"))).size === 1;
  return { rit: enig ? straks[0]! : null, begin };
}

type Deel = DagDienst["delen"][number];
const deelOp = (d: DagDienst, loop: string, minuut: number): Deel | undefined => d.delen.find((p) => p.loop === loop && minuut >= p.begin && minuut <= p.einde);

/** Is er tussen twee uren een minuut die geen van deze delen dekt? */
const heeftGat = (delen: readonly Pick<Deel, "begin" | "einde">[], van: number, tot: number): boolean => {
  let minuut = van;
  for (const p of [...delen].sort((a, b) => a.begin - b.begin)) if (p.begin <= minuut) minuut = Math.max(minuut, p.einde + 1);
  return minuut <= tot;
};

/**
 * De dienst op een dag waarvan de planning zegt welke diensten er rijden: de ene
 * geplande dienst met een deel met deze loop waarin het uur valt. Geen (de dienst
 * staat open) of twee: geen dienst. Ook geen op de minuut waarop een geplande en
 * een niet-geplande dienst elkaar aflossen: dan kan het de open dienst zijn.
 *
 * De dienstopbouw vult alleen van, naar en de volgende rit aan en haalt een
 * dienst nooit weg: een bestand van een vorige dienstregeling mag geen enkele
 * dienst doen verdwijnen. Ze telt alleen waar ze in de uren van de dienst past.
 */
function uitPlanning(dag: DagStand, gepland: NonNullable<DagStand["gepland"]>, loop: string, rit: string, minuut: number, klaar: number | null): Koppeling {
  const inTijd = dag.diensten.filter((d) => deelOp(d, loop, minuut));
  const rijdt = (nummer: string) => gepland.nummers.has(nummerSleutel(nummer));
  const over = inTijd.filter((d) => rijdt(d.nummer));
  if (over.length !== 1) return geen(over.length > 1 ? "meer dan één dienst" : inTijd.length > 0 ? "niet in de planning" : "loop niet gekend");
  const dienst = over[0]!;
  const deel = deelOp(dienst, loop, minuut)!;
  if (inTijd.some((d) => { const p = deelOp(d, loop, minuut)!; return (p.einde === minuut && deel.begin === minuut) || (p.begin === minuut && deel.einde === minuut); })) return geen("meer dan één dienst");
  const voorbij = klaar !== null && klaar > deel.einde;
  const alleenDienst: Koppeling = { dienst: voorbij ? null : dienst.nummer.trim(), rit: null, volgende: null, laatste: false, waarom: voorbij ? "rit voorbij" : null };

  const van = (r: DagRit) => nummerSleutel(r.dienst) === nummerSleutel(dienst.nummer);
  const raak = gepland.ritten.filter((r) => van(r) && r.loop === loop && r.rit === rit && r.begin >= deel.begin && r.einde <= deel.einde
    && minuut >= r.begin - RIT_SPELING_MIN && minuut <= r.einde + RIT_SPELING_MIN);
  if (new Set(raak.map(ritAfdruk)).size !== 1) return alleenDienst;
  const deze = eneRit(raak);

  // Wat er na deze rit op de loop komt. Een rit van een dienst die niet gepland
  // staat telt mee als geen geplande dienst op dat uur op de loop rijdt: die
  // dienst staat dan open, en we weten niet hoe het verder gaat. Een rit zonder
  // loopnummer telt mee als haar dienst dan op deze loop rijdt.
  const delen = dag.diensten.filter((d) => rijdt(d.nummer)).flatMap((d) => d.delen.filter((p) => p.loop === loop).map((p) => ({ ...p, nummer: nummerSleutel(d.nummer) })));
  const gedekt = (m: number) => delen.some((p) => m >= p.begin && m <= p.einde);
  const opLoop = (r: DagRit) => r.loop === loop || (r.loop === "" && (van(r) || dag.diensten.some((d) => nummerSleutel(d.nummer) === nummerSleutel(r.dienst) && deelOp(d, loop, r.begin))));
  const later = [
    ...gepland.ritten.filter(opLoop),
    ...dag.ritten.flat().filter((r) => !rijdt(r.dienst) && opLoop(r) && !gedekt(r.begin)),
  ].filter((r) => r.begin >= deze.einde);
  const begin = later.length > 0 ? Math.min(...later.map((r) => r.begin)) : null;
  if (klaar !== null && klaar > Math.max(deze.einde, begin ?? 0) + RIT_OUD_MIN) return alleenDienst;
  // Kan er vóór die rit nog een open dienst op de loop rijden waarvan we de
  // ritten niet kennen, dan is er niets zeker.
  if (dag.diensten.some((d) => gepland.onbekend.has(nummerSleutel(d.nummer)) && d.delen.some((p) => p.loop === loop
    && heeftGat(delen, Math.max(p.begin, deze.einde), Math.min(p.einde, begin ?? p.einde))))) return { ...alleenDienst, rit: deze };
  const dan = later.filter((r) => r.begin === begin);
  const zeker = dan.every((r) => r.loop === loop && delen.some((p) => p.nummer === nummerSleutel(r.dienst) && r.begin >= p.begin && r.einde <= p.einde))
    && new Set(dan.map(ritAfdruk)).size === 1
    // Een geplande dienst ertussen waarvan de dienstopbouw geen rit kent.
    && !delen.some((p) => p.begin > deel.begin && p.einde <= begin!);
  return { ...alleenDienst, rit: deze, volgende: zeker ? dan[0]! : null, laatste: begin === null && !delen.some((p) => p.begin > deel.begin) };
}

/**
 * De koppeling van een loop en een rit op het geplande uur (`minuut`, geteld
 * vanaf 00:00 van de dienstdag). `klaar` is het uur van nu als de rit gedaan is,
 * en null zolang ze loopt: een bus kan lang na haar laatste rit aangemeld
 * blijven, en dan is haar dienst voorbij.
 *
 * Noemt de planning diensten voor die dag, dan geldt `uitPlanning`. Anders:
 *
 * 1. Kandidaten: de diensten met een deel met deze loop waarin het uur valt.
 * 2. Weet de dekking welke diensten die dag rijden, dan vallen de andere weg.
 *    Er moet er precies één overblijven.
 * 3. Kent de dienstopbouw deze loop, dan moet ze voor deze rit op dit uur
 *    dezelfde dienst noemen, en maar één. Kent ze de loop niet, dan telt een
 *    dienst alleen als hij de enige kandidaat is én de dekking hem verwacht.
 *    De dekking kiest dus nooit alleen tussen twee diensten: zij voorspelt de
 *    dag, en op een dag die anders loopt rijdt de zusterdienst (dezelfde ritten,
 *    een ander nummer). Noemt het dagtype zelf één dienst voor de rit, dan is
 *    dat een tweede bron, ook als het basisdagtype haar anders noemt.
 * 4. Van, naar en de volgende rit komen er alleen bij als de dienstopbouw en
 *    het dienstoverzicht het eens zijn over de dienst, de loop, de rit en het
 *    uur.
 */
export function koppel(dag: DagStand, loopnr: string, ritnr: string, minuut: number, klaar: number | null = null): Koppeling {
  const loop = nummerSleutel(loopnr);
  const rit = nummerSleutel(ritnr);
  if (dag.gepland) return uitPlanning(dag, dag.gepland, loop, rit, minuut, klaar);
  const deel = (d: DagDienst) => deelOp(d, loop, minuut);
  const inTijd = dag.diensten.filter((d) => deel(d));
  const over = inTijd.filter((d) => verwachtHem(dag, d.nummer));
  if (over.length === 0) return geen(inTijd.length === 0 ? "loop niet gekend" : "bronnen spreken elkaar tegen");

  const { kent, raak } = zoekRit(dag.ritten, loop, rit, minuut);
  const samen = over.filter((d) => raak.some((r) => nummerSleutel(r.dienst) === nummerSleutel(d.nummer)));
  if (kent && samen.length === 0) return geen("bronnen spreken elkaar tegen");

  const genoemd = kent ? new Set(raak.map((r) => nummerSleutel(r.dienst))).size : inTijd.length;
  const waarom: Reden | null = over.length > 1 || genoemd > 1 ? "meer dan één dienst"
    : !kent && dag.verwacht === null ? "te weinig bronnen"
    : klaar !== null && klaar > deel(over[0]!)!.einde ? "rit voorbij"
    : null;
  const enige = waarom === null ? over[0]!.nummer.trim() : null;
  if (samen.length === 0) return { dienst: enige, rit: null, volgende: null, laatste: false, waarom };

  const deze = eneRit(raak);
  const { rit: volgende, begin } = zoekVolgende(dag, loop, raak);
  if (klaar !== null && klaar > Math.max(deze.einde, begin ?? 0) + RIT_OUD_MIN) return geen("rit voorbij");
  return { dienst: enige, rit: deze, volgende, laatste: begin === null, waarom };
}

/**
 * De dienst van een bus waarvan De Lijn de rit geeft maar geen uren: zo staat ze
 * stil tussen twee ritten. Dan telt het uur van nu, met dezelfde regel als een
 * bus met uren. We weten niet of ze voor of na een rit staat, dus alleen de
 * dienst, en alleen op een dag waarop juist één geplande dienst deze loop heeft,
 * in welk deel ook.
 */
export function dienstOpNu(dag: DagStand, loopnr: string, nu: number): string | null {
  const loop = nummerSleutel(loopnr);
  const metLoop = dag.diensten.filter((d) => dag.gepland?.nummers.has(nummerSleutel(d.nummer)) && d.delen.some((p) => p.loop === loop));
  return metLoop.length === 1 ? koppel(dag, loop, "", nu).dienst : null;
}
