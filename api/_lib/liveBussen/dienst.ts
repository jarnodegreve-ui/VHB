import { nummerSleutel } from "../../../shared/liveBussen.js";
import { tijdenOpDag, type MetVarianten } from "../../../shared/dagtype.js";
import { normaliseerTijd } from "../../../shared/tijdNotatie.js";

/**
 * Welke dienst hoort bij een bus die loop L en rit R rijdt? Zuiver: geen
 * database, geen klok. De regel is overal dezelfde: liever geen dienst dan een
 * foute. Spreken twee bronnen elkaar tegen, of blijven er twee diensten over,
 * dan komt er geen.
 *
 * Een loopnummer alleen zegt niets: hetzelfde nummer hoort op een schooldag bij
 * een andere dienst dan in de vakantie, en rijdt in de voormiddag soms bij een
 * andere dienst dan in de namiddag. Daarom tellen het dagtype en het geplande
 * uur altijd mee.
 */

/** Eén dienst op één dag, met de delen (loop en uren) die op dat dagtype gelden. */
export type DagDienst = { nummer: string; delen: { loop: string; begin: number; einde: number }[] };
export type DagRit = { dienst: string; loop: string; rit: string; begin: number; einde: number; van: string | null; naar: string | null };

/** Alles wat de server over één dienstdag weet. */
export type DagStand = {
  diensten: DagDienst[];
  /** De diensten die de dekking die dag verwacht; null = de dekking zegt niets. */
  verwacht: ReadonlySet<string> | null;
  /** De ritten uit de dienstopbouw: eerst die van het dagtype zelf, dan die van
   *  het dagtype waarvan het afwijkt (een woensdag kan alleen haar afwijkende
   *  diensten bevatten). */
  ritten: DagRit[][];
};

export type Koppeling = { dienst: string | null; rit: DagRit | null; volgende: DagRit | null };
const GEEN: Koppeling = { dienst: null, rit: null, volgende: null };

/** Zoveel minuten mag het geplande uur buiten de rit vallen: de haltetijden van
 *  De Lijn en de uren van de dienstopbouw zijn elk apart afgerond. */
const RIT_SPELING_MIN = 3;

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

/** De rit in de dienstopbouw. `kent` = de dienstopbouw kent deze loop op dit
 *  dagtype; een gekende loop zonder deze rit is een tegenspraak. */
function zoekRit(ritten: readonly DagRit[][], loop: string, rit: string, minuut: number) {
  // Een loop die het dagtype zelf kent, wordt nooit elders gezocht: op het
  // andere dagtype hoort hetzelfde nummer bij een andere dienst.
  const lijst = ritten.find((l) => l.some((r) => r.loop === loop)) ?? null;
  const raak = (lijst ?? []).filter((r) => r.loop === loop && r.rit === rit && minuut >= r.begin - RIT_SPELING_MIN && minuut <= r.einde + RIT_SPELING_MIN);
  // Dezelfde rit kan onder meer dan één dienstnummer staan, maar twee ritten met
  // een ander uur of een ander doel zijn er twee: dan weten we niet welke.
  const enig = new Set(raak.map((r) => [r.begin, r.einde, r.van, r.naar].join("|"))).size === 1;
  return { kent: lijst !== null, lijst: lijst ?? [], raak: enig ? raak : [] };
}

/**
 * De koppeling van een loop en een rit op het geplande uur (`minuut`, geteld
 * vanaf 00:00 van de dienstdag).
 *
 * 1. Kandidaten: de diensten met een deel met deze loop waarin het uur valt.
 * 2. Weet de dekking welke diensten die dag rijden, dan vallen de andere weg.
 *    Er moet er precies één overblijven.
 * 3. Kent de dienstopbouw deze loop, dan moet ze dezelfde dienst noemen voor
 *    deze rit op dit uur. Kent ze de loop niet, dan volstaat de dekking. Zegt
 *    de dekking ook niets, dan is er geen tweede bron en dus geen dienst.
 * 4. Van, naar en de volgende rit komen er alleen bij als de dienstopbouw en
 *    het dienstoverzicht het eens zijn. Zo toont een oude dienstopbouw na een
 *    nieuwe dienstregeling nooit een verkeerde bestemming.
 */
export function koppel(dag: DagStand, loopnr: string, ritnr: string, minuut: number): Koppeling {
  const loop = nummerSleutel(loopnr);
  const rit = nummerSleutel(ritnr);
  const inTijd = dag.diensten.filter((d) => d.delen.some((p) => p.loop === loop && minuut >= p.begin && minuut <= p.einde));
  const over = dag.verwacht ? inTijd.filter((d) => dag.verwacht!.has(nummerSleutel(d.nummer))) : inTijd;
  if (over.length === 0) return GEEN;

  const { kent, lijst, raak } = zoekRit(dag.ritten, loop, rit, minuut);
  const samen = over.filter((d) => raak.some((r) => nummerSleutel(r.dienst) === nummerSleutel(d.nummer)));
  if (kent && samen.length === 0) return GEEN;

  const bevestigd = kent ? samen.length > 0 : dag.verwacht !== null;
  const enige = over.length === 1 && bevestigd ? over[0]!.nummer.trim() : null;
  if (samen.length === 0) return { ...GEEN, dienst: enige };

  const deze = raak[0]!;
  const volgende = lijst.filter((r) => r.loop === loop && r.begin >= deze.einde).sort((a, b) => a.begin - b.begin)[0] ?? null;
  return { dienst: enige, rit: deze, volgende };
}
