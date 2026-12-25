import { db } from "../db.js";

/**
 * De registratie van het laadplein (OCPI): public.ocpi_registration, één rij met
 * id 'default', uit de migratie supabase/ocpi_registration.sql. API-only via de
 * service role: RLS staat aan zonder policies, want de rij draagt de sleutels
 * waarmee het portaal en het laadplein met elkaar praten. Die sleutels horen in
 * geen enkel scherm en in geen enkel logboek.
 * Het lezen staat apart van ocpi.ts omdat de back-up de rij ook leest: zo haalt
 * cronRoutes.ts niets meer uit een routebestand. Het bewaren hoort bij de
 * aanmelding en blijft daarom in ocpi.ts.
 */
export type OcpiRegistration = {
  our_token_b: string | null;
  cpo_token_c: string | null;
  cpo_party_id: string | null;
  cpo_country_code: string | null;
  cpo_endpoints: Array<{ identifier: string; role?: string; url: string }> | null;
  ocpi_version: string | null;
  registered_at: string | null;
};

export const getOcpiRegistration = async (): Promise<OcpiRegistration | null> => {
  if (!db) return null;
  try {
    const { data, error } = await db.from("ocpi_registration").select("*").eq("id", "default").maybeSingle();
    if (error) return null;
    return (data as OcpiRegistration) ?? null;
  } catch {
    return null;
  }
};
