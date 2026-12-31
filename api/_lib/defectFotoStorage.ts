import { randomInt } from "node:crypto";
import { binnenDeTijd } from "./bijlagenOpruim.js";
import { db, supabaseAdmin } from "./db.js";
import { isMissingColumnError } from "./deviceGate.js";
import { paginatedFetch } from "./storage.js";
import { DEFECT_SELECT, toDefect } from "./techniekStorage.js";
import type { Defect } from "../../shared/schemas/techniek.js";

/**
 * Opslag van de foto bij een melding in het gele boek (30-12).
 *
 * De kolom `vehicle_defects.fotos` zegt alleen wát er hangt; de bestanden staan
 * in de privé bucket `defect-fotos` op een vaste plaats. Die plaats leiden we
 * altijd af uit het id van de melding: nooit uit de kolom en nooit uit iets wat
 * de client stuurt. Alleen de fotoroutes en de nachtelijke opruiming kennen de
 * kolom; de lijst, het rapport en de back-up lezen de hele rij zoals vroeger.
 */
export const DEFECT_FOTO_MIGRATIE = "supabase/2026-12-30_defect_fotos.sql";
export const DEFECT_FOTO_BUCKET = "defect-fotos";
/** Eén foto per melding (keuze 30-12). De databank laat er drie toe. */
export const FOTO_SLOT = 1;

export const FOTO_MATEN = ["klein", "groot"] as const;
export type FotoMaat = (typeof FOTO_MATEN)[number];
/** Per maat: hoeveel bytes en hoeveel beeldpunten langs de langste zijde. De
 *  app stuurt 1600 en 320 punten; wat hierboven zit komt niet van de app. */
export const FOTO_GRENS: Record<FotoMaat, { bytes: number; zijde: number; tekst: string }> = {
  groot: { bytes: 1_572_864, zijde: 4096, tekst: "1,5 MB" },
  klein: { bytes: 150 * 1024, zijde: 640, tekst: "150 kB" },
};

export type DefectFoto = { slot: number; sizeBytes: number; uploadedAt: string };

/** Wat er in de rij komt voor dit ene verzoek. Achter de milliseconden staan zes
 *  toevallige cijfers: twee verzoeken op hetzelfde moment zijn zo toch te
 *  onderscheiden, en `zetFotosTerug` raakt alleen wat het zelf schreef. */
export const nieuweFoto = (sizeBytes: number): DefectFoto => ({
  slot: FOTO_SLOT,
  sizeBytes,
  uploadedAt: new Date().toISOString().replace("Z", `${String(randomInt(1_000_000)).padStart(6, "0")}Z`),
});
export type DefectMetFotos = {
  defect: Defect;
  /** null = de kolom bestaat nog niet (migratie niet gedraaid). */
  fotos: DefectFoto[] | null;
};

const requireDb = () => {
  if (!db) throw new Error("Supabase is niet geconfigureerd. Stel SUPABASE_URL en SUPABASE_SERVICE_ROLE_KEY in als env vars.");
  return db;
};
const requireOpslag = () => {
  if (!supabaseAdmin) throw new Error("SUPABASE_SERVICE_ROLE_KEY ontbreekt.");
  return supabaseAdmin.storage.from(DEFECT_FOTO_BUCKET);
};

export const fotoPad = (defectId: string, maat: FotoMaat, slot: number = FOTO_SLOT) => `${defectId}-${slot}-${maat}.jpg`;
export const fotoPaden = (defectId: string, slot: number = FOTO_SLOT) => FOTO_MATEN.map((maat) => fotoPad(defectId, maat, slot));

const PAD = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})-([1-3])-(groot|klein)\.jpg$/;
/** Van welke melding is dit bestand? null = geen naam van ons, dus afblijven.
 *  Het id is een uuid in kleine letters, zoals de databank het teruggeeft. Eén
 *  andere tekst in de gerichte lezing en Postgres weigert de hele vraag
 *  (22P02): dan ruimde één vreemd bestand elke nacht alles stil. */
export const leesFotoPad = (naam: string): { id: string; slot: number } | null => {
  const m = PAD.exec(naam);
  return m ? { id: m[1], slot: Number(m[2]) } : null;
};

/** Het id is in de databank een uuid; op een andere tekst antwoordt Postgres
 *  met 22P02. Voor wie vraagt is dat gewoon een melding die niet bestaat. */
const ongeldigId = (err: unknown) => String((err as { code?: unknown })?.code ?? "") === "22P02";

export const getDefectMetFotos = async (id: string): Promise<DefectMetFotos | null> => {
  const { data, error } = await requireDb().from("vehicle_defects").select(DEFECT_SELECT).eq("id", id).maybeSingle();
  if (error) {
    if (ongeldigId(error)) return null;
    throw error;
  }
  if (!data) return null;
  const rij = data as { fotos?: unknown };
  return { defect: toDefect(data), fotos: Array.isArray(rij.fotos) ? (rij.fotos as DefectFoto[]) : null };
};

/**
 * De lijst van één melding zetten. `als` is de voorwaarde waaronder dat mag, in
 * dezelfde query (zoals `patchDefect`): een chauffeur raakt alleen de eigen en
 * nog open melding, ook als de garage ze op dat moment afhandelt. Null = geen
 * rij geraakt.
 */
export const zetDefectFotos = async (
  id: string,
  fotos: DefectFoto[],
  als?: { status: Defect["status"]; gemeldDoor: string },
): Promise<Defect | null> => {
  let q = requireDb().from("vehicle_defects").update({ fotos }).eq("id", id);
  if (als) q = q.eq("status", als.status).eq("gemeld_door", als.gemeldDoor);
  const { data, error } = await q.select(DEFECT_SELECT).maybeSingle();
  if (error) throw error;
  return data ? toDefect(data) : null;
};

/**
 * Een mislukte poging ongedaan maken: de lijst gaat van `van` (wat dit verzoek
 * schreef) terug naar `naar`. Dat ze nog op `van` staat is de voorwaarde in
 * dezelfde opdracht: schreef een latere poging er intussen haar eigen foto in,
 * dan blijft die staan. Geeft terug of er een rij geraakt is; alleen dan mogen
 * ook de bestanden weg.
 */
export const zetFotosTerug = async (id: string, van: DefectFoto[], naar: DefectFoto[]): Promise<boolean> => {
  const { data, error } = await requireDb().from("vehicle_defects").update({ fotos: naar })
    .eq("id", id).eq("fotos", JSON.stringify(van)).select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
};

/** Zo lang wachten we op één bestand. Vercel stopt de functie na 60 seconden:
 *  twee keer dit laat nog tijd om de rij terug te zetten. */
export const OPSLAG_WACHT_MS = 20_000;

export const bewaarFotoBestanden = async (defectId: string, beelden: Record<FotoMaat, Buffer>): Promise<void> => {
  const opslag = requireOpslag();
  for (const maat of FOTO_MATEN) {
    // cacheControl 0: een nieuwe foto komt op dezelfde plaats, en Storage geeft
    // anders tot een uur lang nog de vorige uit zijn cache.
    const pad = fotoPad(defectId, maat);
    const bewaring = opslag.upload(pad, beelden[maat], { contentType: "image/jpeg", upsert: true, cacheControl: "0" });
    const { error } = await binnenDeTijd(() => bewaring, performance.now() + OPSLAG_WACHT_MS).catch((err) => {
      // Een bewaring is niet af te breken en kan dus later toch nog aankomen.
      // De app stuurt bij *Opnieuw sturen* dezelfde foto, dus dat bederft niets;
      // zonder nieuwe poging ruimt de opruiming het bestand op.
      void bewaring.then((later) => { if (!later.error) console.warn(`[defect-foto] ${pad} kwam na de tijdslimiet toch nog aan`); }, () => {});
      throw err;
    });
    if (error) throw error;
  }
};

const nietGevonden = (err: { message?: unknown; status?: unknown; statusCode?: unknown }) =>
  /not.?found/i.test(String(err.message ?? "")) || [err.status, err.statusCode].some((s) => String(s) === "404");

/** Null = het bestand is er niet; een storing gooit. */
export const leesFotoBestand = async (defectId: string, maat: FotoMaat): Promise<Buffer | null> => {
  const { data, error } = await requireOpslag().download(fotoPad(defectId, maat));
  if (error) {
    if (nietGevonden(error as { message?: unknown })) return null;
    throw error;
  }
  return data ? Buffer.from(await data.arrayBuffer()) : null;
};

/** Zo lang na een "nee" vragen we het niet opnieuw: na de migratie weet elke
 *  instantie het dus binnen de minuut. Een "ja" blijft een "ja". */
const OPNIEUW_NA_MS = 60_000;
let kolom: { kan: boolean; op: number } | null = null;
export const vergeetFotoKolom = () => { kolom = null; };

/**
 * Kan deze server al foto's bewaren? De app toont het fotoveld alleen dan. Gooit
 * nooit: wie het niet weet zegt nee, en dan is alles zoals vroeger.
 */
export const defectFotosKunnen = async (): Promise<boolean> => {
  if (kolom && (kolom.kan || Date.now() - kolom.op < OPNIEUW_NA_MS)) return kolom.kan;
  let kan = false;
  try {
    const { error } = await requireDb().from("vehicle_defects").select("fotos").range(0, 0);
    if (error && !isMissingColumnError(error)) console.warn("[defect-foto] kolom niet na te kijken:", error.message);
    kan = !error;
  } catch (err: any) {
    console.warn("[defect-foto] kolom niet na te kijken:", err?.message ?? err);
  }
  kolom = { kan, op: Date.now() };
  return kan;
};

// --- Voor de nachtelijke opruiming (api/_lib/defectFotoOpruim.ts) ---

/** Afgehandelde en geannuleerde meldingen met een foto die sinds `grens` niet
 *  meer gewijzigd zijn, de oudste eerst. */
export const verlopenFotoIds = async (grens: string, max: number): Promise<string[]> => {
  const { data, error } = await requireDb().from("vehicle_defects").select("id")
    .neq("fotos", "[]").neq("status", "open").lt("updated_at", grens)
    .order("updated_at", { ascending: true }).range(0, max - 1);
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("Verlopen foto's: onverwacht antwoord.");
  return data.map((r) => String((r as { id: unknown }).id));
};

/** Alle meldingen die volgens de databank een foto dragen. */
export const idsMetFoto = async (): Promise<Set<string>> => {
  const rijen = await paginatedFetch((from, to) =>
    requireDb().from("vehicle_defects").select("id").neq("fotos", "[]").order("id", { ascending: true }).range(from, to));
  return new Set(rijen.map((r: { id: unknown }) => String(r.id)));
};

/**
 * Gericht nakijken: welke foto's draagt elk van deze meldingen? Een id dat niet
 * terugkomt zit niet in het antwoord, en de opruiming blijft er dan af: het
 * portaal gooit nooit een melding weg, dus een melding die er niet is, is een
 * leesprobleem of een herstel dat nog bezig is.
 */
export const fotosVanMeldingen = async (ids: string[]): Promise<Map<string, DefectFoto[]>> => {
  if (ids.length === 0) return new Map();
  const { data, error } = await requireDb().from("vehicle_defects").select("id, fotos").in("id", ids);
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("Gerichte lezing: onverwacht antwoord.");
  const uit = new Map<string, DefectFoto[]>();
  for (const r of data as Array<{ id?: unknown; fotos?: unknown }>) {
    const id = String(r.id ?? "");
    if (!ids.includes(id) || !Array.isArray(r.fotos)) throw new Error("Gerichte lezing: onverwacht antwoord.");
    uit.set(id, r.fotos as DefectFoto[]);
  }
  return uit;
};

/**
 * De lijst leegmaken van deze meldingen. De voorwaarden staan nog eens in de
 * opdracht zelf: wie een melding intussen heropende houdt de foto. Geeft terug
 * welke rijen echt leeg zijn; alleen daarvan mogen de bestanden weg.
 */
export const maakFotosLeeg = async (ids: string[], grens: string): Promise<string[]> => {
  if (ids.length === 0) return [];
  const { data, error } = await requireDb().from("vehicle_defects").update({ fotos: [] })
    .in("id", ids).neq("status", "open").lt("updated_at", grens).select("id");
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("Foto's leegmaken: onverwacht antwoord.");
  return data.map((r) => String((r as { id: unknown }).id)).filter((id) => ids.includes(id));
};
