/**
 * Waar komt het nummer van elke bus op de kaart? Zuiver rekenwerk in pixels,
 * zonder kaart en zonder DOM. De pijl staat altijd waar de bus rijdt en wijkt
 * nooit; het nummer schuift.
 *
 * - Een nummer staat nooit over een ander nummer, een pijl of een knop.
 * - Eerst dichtbij: boven, onder, rechts, links, schuin, of een rij verder. Is
 *   dat allemaal bezet (een rij bussen in de stelplaats), dan verder weg, en
 *   dan hoort er een lijntje bij (`kant` is null).
 * - Een nummer blijft staan zolang zijn plaats goed is. Anders zou het bij elke
 *   verversing van boven naar onder kunnen springen.
 */
export type Vak = { l: number; t: number; r: number; o: number };
export type Merk = {
  id: string;
  /** Waar de pijl staat. */
  x: number;
  y: number;
  /** De maat van het nummer. */
  w: number;
  h: number;
  /** Wie het eerst kiest: 0 = de gekozen bus, 1 = te laat, 2 = de rest. */
  rang: number;
};
/** Het midden van het nummer tegenover de pijl. `kant` = de plaats in de rij van
 *  dichtbije plaatsen, null = verder weg. */
export type Plek = { dx: number; dy: number; kant: number | null };

/** De halve zijde van een pijl met een beetje lucht. */
const PIJL = 9;
/** Zoveel blijft er minstens vrij tussen twee nummers. */
const TUSSEN = 3;
/** Zo ver van de rand van de kaart. */
const RAND = 4;
/** Zo ver zoeken we binnen de kaart; daarna mag een nummer over de rand. */
const VERSTE_BINNEN = 220;

const vak = (x: number, y: number, w: number, h: number): Vak => ({ l: x - w / 2, t: y - h / 2, r: x + w / 2, o: y + h / 2 });
export const raakt = (a: Vak, b: Vak): boolean => a.l < b.r && a.r > b.l && a.t < b.o && a.o > b.t;
export const nummerVak = (m: Merk, p: Pick<Plek, 'dx' | 'dy'>): Vak => vak(m.x + p.dx, m.y + p.dy, m.w, m.h);
export const pijlVak = (m: Pick<Merk, 'x' | 'y'>): Vak => vak(m.x, m.y, PIJL * 2, PIJL * 2);

const dichtbij = ({ w, h }: Merk): Plek[] => {
  const zij = w / 2 + PIJL + 3;
  const op = h / 2 + PIJL + 1;
  const rij = op + h + TUSSEN;
  return ([[0, -op], [0, op], [zij, 0], [-zij, 0], [zij, -op], [-zij, -op], [zij, op], [-zij, op], [0, -rij], [0, rij]] as const)
    .map(([dx, dy], kant) => ({ dx, dy, kant }));
};

/** Kringen rond de pijl, steeds wijder. */
function* verderweg({ w, h }: Merk, tot: number): Generator<Plek> {
  for (let straal = Math.max(w, h); straal <= tot; straal += 12) {
    for (let i = 0; i < 16; i += 1) {
      const hoek = (i * Math.PI) / 8;
      yield { dx: Math.round(Math.sin(hoek) * straal), dy: Math.round(-Math.cos(hoek) * straal), kant: null };
    }
  }
}

export function plaatsNummers(
  merken: readonly Merk[],
  kaart: { w: number; h: number },
  /** Wat vrij moet blijven: de knoppen en de naam van de bron. */
  vrij: readonly Vak[] = [],
  vorige: ReadonlyMap<string, Plek> = new Map(),
): Map<string, Plek> {
  const binnen = (m: Merk) => m.x >= 0 && m.x <= kaart.w && m.y >= 0 && m.y <= kaart.h;
  // Wie in beeld is kiest eerst, dan op rang, dan van boven naar onder.
  const beurt = [...merken].sort((a, b) => Number(binnen(b)) - Number(binnen(a)) || a.rang - b.rang || a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1));
  const pijlen = merken.map(pijlVak);
  const bezet: Vak[] = [];
  const uit = new Map<string, Plek>();

  const past = (m: Merk, p: Plek, magOverDeRand: boolean): boolean => {
    const v = nummerVak(m, p);
    if (!magOverDeRand && (v.l < RAND || v.t < RAND || v.r > kaart.w - RAND || v.o > kaart.h - RAND)) return false;
    const ruim = { l: v.l - TUSSEN, t: v.t - TUSSEN, r: v.r + TUSSEN, o: v.o + TUSSEN };
    return !bezet.some((z) => raakt(ruim, z)) && !vrij.some((z) => raakt(v, z)) && !pijlen.some((z) => raakt(v, z));
  };
  const neem = (m: Merk, p: Plek) => { uit.set(m.id, p); bezet.push(nummerVak(m, p)); };

  // Eerst wie kan blijven staan, zodat niemand een goede plaats verliest aan
  // een bus die er nog geen heeft.
  for (const m of beurt) {
    const kant = vorige.get(m.id)?.kant;
    const p = kant === undefined || kant === null ? undefined : dichtbij(m)[kant];
    if (p && past(m, p, !binnen(m))) neem(m, p);
  }
  for (const m of beurt) {
    if (uit.has(m.id)) continue;
    const overDeRand = !binnen(m);
    const ver = vorige.get(m.id);
    let p = dichtbij(m).find((k) => past(m, k, overDeRand));
    if (!p && ver?.kant === null && past(m, ver, overDeRand)) p = ver;
    if (!p) for (const k of verderweg(m, VERSTE_BINNEN)) if (past(m, k, overDeRand)) { p = k; break; }
    // Buiten de kaart is er altijd plaats: liever een nummer over de rand dan
    // twee over elkaar.
    if (!p) for (const k of verderweg(m, Infinity)) if (past(m, k, true)) { p = k; break; }
    neem(m, p!);
  }
  return uit;
}

/** Zo ver van een pijl telt een tik nog als een tik op die bus (vak van 44 px). */
const TIK = 22;

/**
 * Welke bus bedoelt een tik? De raakvlakken van twee bussen naast elkaar liggen
 * over elkaar, dus niet zomaar de bovenste: eerst het nummer onder de vinger,
 * dan de dichtste pijl. `doel` = de bus die de browser aanwees; die wint als
 * twee bussen op dezelfde plaats staan.
 */
export function busOnderTik(punt: { x: number; y: number }, merken: readonly Merk[], plekken: ReadonlyMap<string, Plek>, doel: string | null = null): string | null {
  const nummer = merken.find((m) => {
    const p = plekken.get(m.id);
    return p && raakt(nummerVak(m, p), { l: punt.x, t: punt.y, r: punt.x + 0.01, o: punt.y + 0.01 });
  });
  if (nummer) return nummer.id;
  const ver = (m: Merk) => Math.hypot(m.x - punt.x, m.y - punt.y);
  return merken
    .filter((m) => ver(m) <= TIK * Math.SQRT2)
    .sort((a, b) => ver(a) - ver(b) || Number(b.id === doel) - Number(a.id === doel))[0]?.id ?? doel;
}
