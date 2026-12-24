import { tijdenOpDag, type DienstVariant } from "../../shared/dagtype.js";
import { dienstenOpDag, type VersieMetDiensten } from "../../shared/dienstregeling.js";
import { DAG_DMJ, toLookupToken, veilig } from "./helpers.js";

/**
 * Het maandoverzicht: per chauffeur de diensten met hun uren, ander werk,
 * ziekte, betaalde afwezigheid, vrije dagen en overige codes, geteld op de
 * cel-waarheid van het bord (celWaarheid.ts). Eén telling voor het venster
 * Maandoverzicht en het tweede Excel-tabblad van de Maandplanning (GET
 * /api/month-planning) en voor het rapport Overzicht per chauffeur. De duur in
 * het rapport Diensten per dag komt van `dienstMinuten`.
 */

/** 'HH:MM' → minuten; busvak-uren ≥ 24 ("26:16") geldig tot 47:59 — zelfde
 *  regels als parseBusvakMin in api/_lib/advisor.ts. */
const parseBusvakMinuten = (t: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t ?? "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 47 || min > 59) return null;
  return h * 60 + min;
};

/** Som van de segmentduren van één dienst in minuten (einde ≤ start = nacht,
 *  +24u); null zonder bruikbare tijden. */
export const dienstMinuten = (s: {
  startTime?: string | null; endTime?: string | null;
  startTime2?: string | null; endTime2?: string | null;
  startTime3?: string | null; endTime3?: string | null;
}): number | null => {
  const paren: Array<[unknown, unknown]> = [
    [s.startTime, s.endTime],
    [s.startTime2, s.endTime2],
    [s.startTime3, s.endTime3],
  ];
  let som: number | null = null;
  for (const [a, b] of paren) {
    const start = parseBusvakMinuten(String(a ?? ""));
    const eind = parseBusvakMinuten(String(b ?? ""));
    if (start === null || eind === null) continue;
    som = (som ?? 0) + (eind <= start ? eind + 24 * 60 : eind) - start;
  }
  return som;
};

export const formatMinutenAlsUren = (minuten: number): string =>
  `${Math.floor(minuten / 60)}:${String(Math.round(minuten) % 60).padStart(2, "0")}`;

/**
 * Per-chauffeur maandtelling als AOA voor het xlsx-tabblad "maandoverzicht" —
 * voorbereiding op de loonadministratie. Rekent op de ACTUELE cel-waarheid
 * (zelfde `cells` als de praktijk-terugexport: wissels, toewijzingen en
 * afwezigheids-overlay verwerkt). Categorieën: dienst (dienstoverzicht-nummer,
 * mét uren-som), ander werk (planningscode met counts_as_shift: EEK/bureau/
 * garage), ziek, betaalde afwezigheid (bv/f/kv), vrij, en overig per code.
 */
export type MaandoverzichtRij = {
  driverId: string;
  naam: string;
  diensten: number;
  minuten: number;
  anderWerk: number;
  ziek: number;
  betaald: number;
  vrij: number;
  overig: Array<{ code: string; keren: number }>;
  dagen: number;
};

/** De maandtelling zelf, als data — gedeeld door het xlsx-tabblad én het
 *  Overzicht-venster in de maandplanning (verbeterronde 22-08, nr. 3), zodat
 *  scherm en export nooit verschillend kunnen tellen. */
/** Een dienst zoals het maandoverzicht ze leest: nummer, tijden per deel en de afwijkingen per dagtype. */
export type MaandoverzichtDienst = { serviceNumber?: unknown; startTime?: string | null; endTime?: string | null; startTime2?: string | null; endTime2?: string | null; startTime3?: string | null; endTime3?: string | null; varianten?: DienstVariant[] | null };

export const berekenMaandoverzicht = (
  dates: string[],
  chauffeurs: Array<{ id: string; name: string }>,
  cells: Record<string, Record<string, { code: string; kind: string }>>,
  services: MaandoverzichtDienst[],
  planningCodes: Array<{ code: string; countsAsShift?: boolean; isPaidAbsence?: boolean; isDayOff?: boolean }>,
  /** Per dag de De Lijn-dagtypecode (berekenCelWaarheid.dagtypes): de uren
   *  volgen de afwijking van dat dagtype. Zonder: overal de gewone tijden. */
  dagtypes?: Record<string, string | null>,
  /** Dienstregelingversies (13-10): de uren van een dag komen uit de versie
   *  die op die dag geldt. Zonder: overal `services`. */
  versies?: ReadonlyArray<VersieMetDiensten<MaandoverzichtDienst>> | null,
): { rijen: MaandoverzichtRij[]; totaal: Omit<MaandoverzichtRij, "driverId" | "naam" | "overig"> & { overig: number } } => {
  const diensten = dienstenOpDag(versies, services, (s) => toLookupToken(String(s.serviceNumber ?? "")));
  const codeByNorm = new Map(planningCodes.map((c) => [toLookupToken(c.code), c]));
  const rijen: MaandoverzichtRij[] = [];
  const totaal = { diensten: 0, minuten: 0, anderWerk: 0, ziek: 0, betaald: 0, vrij: 0, overig: 0, dagen: 0 };
  for (const c of chauffeurs) {
    const rij: MaandoverzichtRij = { driverId: c.id, naam: c.name, diensten: 0, minuten: 0, anderWerk: 0, ziek: 0, betaald: 0, vrij: 0, overig: [], dagen: 0 };
    const overigPerCode = new Map<string, number>();
    for (const iso of dates) {
      const cel = cells[c.id]?.[iso];
      if (!cel || !String(cel.code ?? "").trim()) continue;
      rij.dagen += 1;
      const n = toLookupToken(cel.code);
      const svc = diensten.index(iso).get(n);
      if (svc) {
        rij.diensten += 1;
        rij.minuten += dienstMinuten(tijdenOpDag(svc, dagtypes?.[iso] ?? null)) ?? 0;
        continue;
      }
      if (n === "ziek") {
        rij.ziek += 1;
        continue;
      }
      const pc = codeByNorm.get(n);
      if (pc?.countsAsShift) rij.anderWerk += 1;
      else if (pc?.isPaidAbsence) rij.betaald += 1;
      else if (pc?.isDayOff) rij.vrij += 1;
      else overigPerCode.set(cel.code, (overigPerCode.get(cel.code) ?? 0) + 1);
    }
    rij.overig = [...overigPerCode.entries()].map(([code, keren]) => ({ code, keren }));
    rijen.push(rij);
    totaal.diensten += rij.diensten;
    totaal.minuten += rij.minuten;
    totaal.anderWerk += rij.anderWerk;
    totaal.ziek += rij.ziek;
    totaal.betaald += rij.betaald;
    totaal.vrij += rij.vrij;
    totaal.overig += rij.overig.reduce((a, b) => a + b.keren, 0);
    totaal.dagen += rij.dagen;
  }
  return { rijen, totaal };
};

export type Maandoverzicht = ReturnType<typeof berekenMaandoverzicht>;

/**
 * Meerdere maandoverzichten opgeteld tot één overzicht (rapport "Overzicht per
 * chauffeur": een kwartaal of een jaar). Het bord telt per kalendermaand
 * (`berekenCelWaarheid` legt ruilen en afwezigheden per maand over de matrix),
 * dus een periode is de som van haar maanden, niet een tweede telling: met
 * één maand komt er precies dat maandoverzicht uit. Een chauffeur staat op de
 * plaats waar hij het eerst voorkomt (de bordvolgorde van de eerste maand).
 */
export const telMaandoverzichtenOp = (overzichten: readonly Maandoverzicht[]): Maandoverzicht => {
  const perChauffeur = new Map<string, MaandoverzichtRij>();
  const totaal = { diensten: 0, minuten: 0, anderWerk: 0, ziek: 0, betaald: 0, vrij: 0, overig: 0, dagen: 0 };
  for (const overzicht of overzichten) {
    for (const r of overzicht.rijen) {
      const som = perChauffeur.get(r.driverId);
      if (!som) {
        perChauffeur.set(r.driverId, { ...r, overig: r.overig.map((o) => ({ ...o })) });
        continue;
      }
      som.diensten += r.diensten;
      som.minuten += r.minuten;
      som.anderWerk += r.anderWerk;
      som.ziek += r.ziek;
      som.betaald += r.betaald;
      som.vrij += r.vrij;
      som.dagen += r.dagen;
      for (const o of r.overig) {
        const bestaand = som.overig.find((x) => x.code === o.code);
        if (bestaand) bestaand.keren += o.keren;
        else som.overig.push({ ...o });
      }
    }
    totaal.diensten += overzicht.totaal.diensten;
    totaal.minuten += overzicht.totaal.minuten;
    totaal.anderWerk += overzicht.totaal.anderWerk;
    totaal.ziek += overzicht.totaal.ziek;
    totaal.betaald += overzicht.totaal.betaald;
    totaal.vrij += overzicht.totaal.vrij;
    totaal.overig += overzicht.totaal.overig;
    totaal.dagen += overzicht.totaal.dagen;
  }
  return { rijen: [...perChauffeur.values()], totaal };
};

export const bouwMaandoverzichtAoa = (
  month: string,
  dates: string[],
  chauffeurs: Array<{ id: string; name: string }>,
  cells: Record<string, Record<string, { code: string; kind: string }>>,
  services: MaandoverzichtDienst[],
  planningCodes: Array<{ code: string; countsAsShift?: boolean; isPaidAbsence?: boolean; isDayOff?: boolean }>,
  dagtypes?: Record<string, string | null>,
  versies?: ReadonlyArray<VersieMetDiensten<MaandoverzichtDienst>> | null,
  /** De grens van de planning, alleen als de maand erop gekapt is (de route
   *  beslist: haar laatste kalenderdag ligt na de grens, ook als de matrix
   *  zelf op de grens stopt). De kop zegt dan tot wanneer er geteld is,
   *  "(17 dagen, t/m 17/01/2027)" (26-11). Zonder: de kop van vroeger. */
  gekaptOp?: string | null,
): unknown[][] => {
  const { rijen, totaal } = berekenMaandoverzicht(dates, chauffeurs, cells, services, planningCodes, dagtypes, versies);
  // Ook bij één dag "dagen": api/ en shared/ hebben geen helper voor enkelvoud en meervoud.
  const telling = gekaptOp ? `${dates.length} dagen, t/m ${DAG_DMJ(gekaptOp)}` : `${dates.length} dagen`;
  const aoa: unknown[][] = [
    [`Maandoverzicht ${month}`],
    [`Stand ná dienstruilen, toewijzingen en geregistreerde afwezigheden (${telling}). Uren = som van de dienstsegmenten uit het Dienstoverzicht; diensten zonder tijden tellen alleen in de dagtelling.`],
    [],
    ["chauffeur", "diensten", "uren diensten", "ander werk", "ziek", "betaalde afwezigheid", "vrij", "overig", "dagen ingepland"],
  ];
  for (const r of rijen) {
    // veilig(): naam en overig-codes zijn vrije tekst — zelfde neutralisatie
    // als de praktijk-tab (controle-ronde 20-08, security-lens).
    aoa.push([
      veilig(r.naam),
      r.diensten,
      formatMinutenAlsUren(r.minuten),
      r.anderWerk,
      r.ziek,
      r.betaald,
      r.vrij,
      veilig(r.overig.map(({ code, keren }) => `${code}×${keren}`).join(", ")),
      r.dagen,
    ]);
  }
  aoa.push([]);
  aoa.push(["totaal", totaal.diensten, formatMinutenAlsUren(totaal.minuten), totaal.anderWerk, totaal.ziek, totaal.betaald, totaal.vrij, totaal.overig, totaal.dagen]);
  return aoa;
};
