/**
 * Nachtelijke opruiming van de foto's bij defecten (30-12).
 *
 * Een foto blijft 90 dagen staan na de laatste wijziging van een afgehandelde of
 * geannuleerde melding. Een open melding verliest haar foto nooit vanzelf, hoe
 * oud ze ook is. Per nacht gebeurt dit, in deze volgorde:
 *
 *  1. ALLE lezingen: de verlopen meldingen, de bestanden in de bucket, welke
 *     meldingen een foto dragen, en een gerichte lezing van de verdachte
 *     bestanden. Mislukt er één of past een antwoord niet bij de vraag, dan
 *     gebeurt er die nacht niets.
 *  2. Van de verlopen meldingen eerst de rij leegmaken, dan pas de bestanden
 *     wissen, en alleen van de rijen die echt leeggemaakt zijn. Zo belooft een
 *     melding nooit een foto die er niet meer is.
 *  3. Losse bestanden wissen: ouder dan een dag en van een melding die er geen
 *     foto meer bij heeft. Dat zijn de resten van een keer dat het wissen van
 *     een bestand niet lukte.
 *
 * Bestanden met een andere naam, en bestanden van een melding die niet (meer)
 * bestaat, blijven staan: het portaal gooit nooit een melding weg, dus daar is
 * iets anders aan de hand (een herstel dat bezig is, handwerk in de databank).
 *
 * Zolang de migratie niet gedraaid is doet dit niets en zegt het niets.
 */
import { WEES_MARGE_MS, TijdOp, binnenDeTijd, WEES_BUDGET_MS } from "./bijlagenOpruim.js";
import { isMissingColumnError, isMissingTableError } from "./deviceGate.js";
import { GERICHTE_LEZING_MAX, lijstBijlageBestanden, verwijderBijlageBestanden, type BijlageBestand } from "./storage.js";
import {
  DEFECT_FOTO_BUCKET, fotoPaden, fotosVanMeldingen, idsMetFoto, leesFotoPad, maakFotosLeeg, verlopenFotoIds, type DefectFoto,
} from "./defectFotoStorage.js";

/** Zo lang blijft een foto na de afhandeling staan (keuze 30-12). */
export const FOTO_BEWAAR_DAGEN = 90;
/** Rem per nacht: een fout in de telling mag nooit in één beurt alles wissen. */
export const FOTO_MAX_PER_BEURT = GERICHTE_LEZING_MAX;

export type DefectFotoOpruiming = {
  /** Meldingen waarvan de foto na 90 dagen gewist is. */
  verlopen: number;
  /** Losse bestanden die gewist zijn. */
  resten: number;
  /** Wat deze nacht niet lukte, met de reden. */
  overgeslagen: string[];
};

/** Puur: de bestanden die oud genoeg zijn en waarvan de melding volgens de
 *  brede lijst geen foto draagt. Nog geen beslissing om te wissen. */
export const kandidaatResten = (bestanden: BijlageBestand[], metFoto: ReadonlySet<string>, nu: number): Array<{ naam: string; id: string; slot: number }> =>
  bestanden.flatMap((b) => {
    const pad = leesFotoPad(b.naam);
    const gewijzigd = b.gewijzigdOp ? Date.parse(b.gewijzigdOp) : Number.NaN;
    if (!pad || metFoto.has(pad.id) || !Number.isFinite(gewijzigd) || nu - gewijzigd < WEES_MARGE_MS) return [];
    return [{ naam: b.naam, ...pad }];
  });

/** Puur: hoogstens zoveel meldingen per nacht, met al hun bestanden. */
const begrens = <T extends { id: string }>(kandidaten: T[], max: number): { kandidaten: T[]; ids: string[] } => {
  const ids = [...new Set(kandidaten.map((k) => k.id))].slice(0, max);
  const mee = new Set(ids);
  return { kandidaten: kandidaten.filter((k) => mee.has(k.id)), ids };
};

/** Puur: na de gerichte lezing. Een melding die niet terugkwam is geen bewijs. */
export const kiesResten = (kandidaten: Array<{ naam: string; id: string; slot: number }>, gelezen: ReadonlyMap<string, DefectFoto[]>): string[] =>
  kandidaten.filter((k) => gelezen.has(k.id) && !gelezen.get(k.id)!.some((f) => f.slot === k.slot)).map((k) => k.naam);

/** Gooit nooit en duurt nooit langer dan `budgetMs`. */
export const ruimDefectFotosOp = async (nu: number = Date.now(), opties: { budgetMs?: number } = {}): Promise<DefectFotoOpruiming> => {
  const uit: DefectFotoOpruiming = { verlopen: 0, resten: 0, overgeslagen: [] };
  const eindtijd = performance.now() + (opties.budgetMs ?? WEES_BUDGET_MS);
  const grens = new Date(nu - FOTO_BEWAAR_DAGEN * 24 * 60 * 60 * 1000).toISOString();
  let aanHetWissen = false;
  try {
    let verlopen: string[];
    try {
      verlopen = await binnenDeTijd(() => verlopenFotoIds(grens, FOTO_MAX_PER_BEURT), eindtijd);
    } catch (err) {
      // De kolom is er nog niet: er zijn geen foto's, dus ook niets op te ruimen.
      if (isMissingColumnError(err) || isMissingTableError(err)) return uit;
      throw err;
    }
    const [bestanden, metFoto] = await binnenDeTijd(() => Promise.all([lijstBijlageBestanden(DEFECT_FOTO_BUCKET), idsMetFoto()]), eindtijd);
    const beurt = begrens(kandidaatResten(bestanden, metFoto, nu), FOTO_MAX_PER_BEURT);
    const gelezen = await binnenDeTijd(() => fotosVanMeldingen(beurt.ids), eindtijd);
    const resten = kiesResten(beurt.kandidaten, gelezen);
    const onbekend = beurt.ids.filter((id) => !gelezen.has(id)).length;
    if (onbekend > 0) uit.overgeslagen.push(`bestanden van ${onbekend} onbekende melding${onbekend === 1 ? "" : "en"} blijven staan`);

    aanHetWissen = true;
    const leeg = verlopen.length > 0 ? await binnenDeTijd(() => maakFotosLeeg(verlopen, grens), eindtijd) : [];
    uit.verlopen = leeg.length;
    if (leeg.length > 0) await binnenDeTijd(() => verwijderBijlageBestanden(DEFECT_FOTO_BUCKET, leeg.flatMap((id) => fotoPaden(id))), eindtijd);
    if (resten.length > 0) {
      await binnenDeTijd(() => verwijderBijlageBestanden(DEFECT_FOTO_BUCKET, resten), eindtijd);
      uit.resten = resten.length;
    }
  } catch (err: any) {
    if (err instanceof TijdOp) {
      uit.overgeslagen.push(aanHetWissen ? "wissen liep uit, de rest volgt de volgende nacht" : "geen tijd meer");
    } else {
      console.warn("[defect-foto-opruim] mislukt:", err?.message ?? err);
      uit.overgeslagen.push(aanHetWissen ? "wissen mislukt, de rest volgt de volgende nacht" : "lezen mislukt");
    }
  }
  return uit;
};
