import { db } from "../db.js";

/**
 * De dagtypecodes van De Lijn met hun dagtype in het portaal (Dienstopbouw,
 * tabblad Dagtypes): public.dagtype_codes, uit de migratie
 * supabase/2026-09-13_service_segments.sql. API-only via de service role.
 * Ze staan apart van dienstStorage.ts omdat de dekking ze ook leest: zo wijst
 * de opslag van de diensten niet meer terug naar storage.ts. De melding zonder
 * database blijft die van dienstStorage.ts, basis.ts heeft een andere.
 */
const requireDb = () => {
  if (!db) throw new Error("Supabase is niet geconfigureerd. Stel SUPABASE_URL en SUPABASE_SERVICE_ROLE_KEY in als env vars.");
  return db;
};

const str = (v: unknown) => String(v ?? "");
const strOfNull = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));
const numOfNull = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));

export type DagtypeCode = { code: string; omschrijving: string; periode: string | null; aantalPerJaar: number | null; portaalDagtype: string | null };

export const toDagtypeCode = (r: any): DagtypeCode => ({
  code: str(r.code),
  omschrijving: str(r.omschrijving),
  periode: strOfNull(r.periode),
  aantalPerJaar: numOfNull(r.aantal_per_jaar),
  portaalDagtype: strOfNull(r.portaal_dagtype),
});

export const toDatabaseDagtypeCodePatch = (b: { portaalDagtype: string | null }) => ({ portaal_dagtype: b.portaalDagtype, updated_at: new Date().toISOString() });

export const getDagtypeCodes = async (): Promise<DagtypeCode[]> => {
  const { data, error } = await requireDb().from("dagtype_codes").select("*").order("code");
  if (error) throw error;
  return (data ?? []).map(toDagtypeCode);
};

export const patchDagtypeCode = async (code: string, b: { portaalDagtype: string | null }): Promise<DagtypeCode | null> => {
  const { data, error } = await requireDb().from("dagtype_codes").update(toDatabaseDagtypeCodePatch(b)).eq("code", code).select("*").maybeSingle();
  if (error) throw error;
  return data ? toDagtypeCode(data) : null;
};
