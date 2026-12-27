import type { ActivityLogRecord, ActivityLogRow, AuthenticatedRequest } from "../../types.js";
import { RUIL_BEKEKEN_ACTIE } from "../../../../shared/ruilVerloop.js";
import { paginatedFetch, requireDb } from "../basis.js";

// --- Activity log ---

const toPublicActivityLog = (row: ActivityLogRow | ActivityLogRecord): ActivityLogRecord => ({
  id: row.id,
  createdAt: "createdAt" in row ? row.createdAt : row.created_at,
  actorName: "actorName" in row ? row.actorName : row.actor_name,
  actorRole: "actorRole" in row ? row.actorRole : row.actor_role,
  category: row.category,
  action: row.action,
  details: row.details,
  entityType:
    "entityType" in row ? row.entityType ?? null : (row as ActivityLogRow).entity_type ?? null,
  entityId:
    "entityId" in row ? row.entityId ?? null : (row as ActivityLogRow).entity_id ?? null,
});

export const getActivityLog = async (
  opts?: { sinceIso?: string | null; max?: number; metRuilBekeken?: boolean },
): Promise<ActivityLogRecord[]> => {
  const client = requireDb();
  // Aanwezigheids-events ('auth' / 'Aangemeld' + 'Actief') worden bewust uit
  // het auditspoor gefilterd: ze zijn hoog-volume en zouden het venster
  // vullen, waardoor de echte beheeracties verdwijnen. Ze komen via
  // getLoginActivity() in een eigen overzicht.
  //
  // sinceIso/max i.p.v. een vaste .limit(100): de UI beloofde "30 dagen" en
  // "Alles" terwijl de server nooit meer dan 100 rijen gaf — filters en
  // CSV-export logen daarmee stil (en de back-up bevatte max 100 regels).
  //
  // Zelfde redenering voor "Dienstruil bekeken" (de collega kreeg een aanvraag
  // in beeld): een waarneming, geen beheeractie. Ze voedt het verloop van de
  // ruil (getSwapVerloopRegels) en hoort niet als ruis tussen de handelingen
  // op het scherm Activiteit. Alleen de back-up vraagt ze wél mee op.
  const sinceIso = opts?.sinceIso ?? null;
  const max = Math.max(1, opts?.max ?? 100);
  const rows = await paginatedFetch<ActivityLogRow>((from, to) => {
    let q = client
      .from("activity_log")
      .select("*")
      .or("category.neq.auth,and(action.neq.Aangemeld,action.neq.Actief)");
    if (!opts?.metRuilBekeken) q = q.neq("action", RUIL_BEKEKEN_ACTIE);
    q = q
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, Math.min(to, max - 1));
    if (sinceIso) q = q.gte("created_at", sinceIso);
    return q;
  }, max);
  return rows.map(toPublicActivityLog);
};

/** Aanwezigheids-events sinds een ISO-tijdstip — voor het overzicht "wie
 *  wanneer + per-dag actieve gebruikers". Omvat zowel echte aanmeldingen
 *  ('Aangemeld') als het dagelijkse sessie-herstel-event ('Actief'), zodat
 *  ook gebruikers met een lopende PWA-sessie meetellen als actief. */
export const getLoginActivity = async (sinceIso: string, limit = 3000): Promise<ActivityLogRecord[]> => {
  const client = requireDb();
  // Gepagineerd, net als getActivityLog: PostgREST kapt élke select op
  // 1.000 rijen, dus .limit(3000) leverde er nooit meer dan 1.000 — de
  // oudste dagen van het aanwezigheidsoverzicht vielen dan stil weg
  // (controle-ronde 27-08, bevinding 24). Fouten gooien i.p.v. [] — een lege
  // lijst is niet te onderscheiden van "niemand meldde zich aan".
  const rows = await paginatedFetch<ActivityLogRow>((from, to) =>
    client
      .from("activity_log")
      .select("*")
      .eq("category", "auth")
      .in("action", ["Aangemeld", "Actief"])
      .gte("created_at", sinceIso)
      .order("created_at", { ascending: false })
      .range(from, Math.min(to, limit - 1)),
  limit);
  return rows.map(toPublicActivityLog);
};

/** Tijdstip (ISO) van het meest recente auth-event ('Aangemeld' of 'Actief')
 *  van één gebruiker — voor de éénmaal-per-dag-dedup van het 'Actief'-event
 *  bij sessie-herstel. null = nog geen auth-event bekend. */
/** Laatste aanmeldingen van één gebruiker (Instellingen › Beveiliging). */
export const getRecentLogins = async (userId: string, max = 8): Promise<Array<{ at: string; action: string }>> => {
  const client = requireDb();
  const { data, error } = await client
    .from("activity_log")
    .select("created_at, action")
    .eq("category", "auth")
    .in("action", ["Aangemeld", "Actief"])
    .eq("entity_type", "user")
    .eq("entity_id", userId)
    .order("created_at", { ascending: false })
    .limit(max);
  if (error || !data) return [];
  return (data as Array<{ created_at: string; action: string }>).map((r) => ({ at: r.created_at, action: r.action }));
};

export const getLatestAuthEventAt = async (userId: string): Promise<string | null> => {
  const client = requireDb();
  const { data, error } = await client
    .from("activity_log")
    .select("created_at")
    .eq("category", "auth")
    .in("action", ["Aangemeld", "Actief"])
    .eq("entity_type", "user")
    .eq("entity_id", userId)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error || !data?.length) return null;
  return (data[0] as { created_at: string }).created_at;
};

/**
 * Per-entity geschiedenis: alle activity-log entries voor één specifieke
 * entity (bv. één service, één swap). Wordt gebruikt door de "Geschiedenis"-
 * modal vanuit admin-views.
 */
/** De logactie van een aanmelding (api/_lib/accountSessie.ts). */
const AANGEMELD_ACTIE = "Aangemeld";

export const getEntityHistory = async (
  entityType: NonNullable<ActivityLogRecord["entityType"]>,
  entityId: string,
): Promise<ActivityLogRecord[]> => {
  const client = requireDb();
  const { data, error } = await client
    .from("activity_log")
    .select("*")
    .eq("entity_type", entityType)
    .eq("entity_id", entityId)
    // Waarnemingen horen niet in een wijzigingsgeschiedenis (15-10): elke
    // aanmelding staat als logregel op de gebruiker en duwde de echte
    // wijzigingen uit deze 200 rijen (de aanmeldingen staan in Activiteit), en
    // "Dienstruil bekeken" filtert het scherm Activiteit ook al weg.
    .not("action", "in", `("${AANGEMELD_ACTIE}","${RUIL_BEKEKEN_ACTIE}")`)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw error;
  return ((data ?? []) as ActivityLogRow[]).map(toPublicActivityLog);
};

export const saveActivityLogEntry = async (entry: ActivityLogRecord) => {
  const client = requireDb();
  const row: ActivityLogRow = {
    id: entry.id,
    created_at: entry.createdAt,
    actor_name: entry.actorName,
    actor_role: entry.actorRole,
    category: entry.category,
    action: entry.action,
    details: entry.details,
    entity_type: entry.entityType ?? null,
    entity_id: entry.entityId ?? null,
  };
  const { error } = await client.from("activity_log").insert(row);
  if (error) console.error("Supabase error saving activity log:", error);
};

export const logActivity = async (
  req: AuthenticatedRequest,
  category: ActivityLogRecord["category"],
  action: string,
  details: string,
  entity?: { type: NonNullable<ActivityLogRecord["entityType"]>; id: string },
) => {
  if (!req.appUser) return;

  await saveActivityLogEntry({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
    actorName: req.appUser.name,
    actorRole: req.appUser.role,
    category,
    action,
    details,
    entityType: entity?.type ?? null,
    entityId: entity?.id ?? null,
  });
};

export { toPublicActivityLog };
