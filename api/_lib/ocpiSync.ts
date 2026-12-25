import { db } from "./db.js";
import { getOcpiRegistration } from "./storage.js";
import { dagVan } from "./ocpiOverzicht.js";
import { fetchLocations, fetchSessions } from "./ocpiClient.js";
import { nowIso } from "./ocpiVerbinding.js";
import { dimensiesUitRaw, perEvseNieuwste } from "./ocpiMetingen.js";

// ============================================================================
// Stap 4 — sync-laag: client → upsert naar Supabase. Per-module foutafhandeling
// zodat één fout de rest niet meesleurt; idempotent via upsert op de PK's.
// ============================================================================

type OcpiSyncSummary = {
  locations: number;
  evses: number;
  connectors: number;
  sessions: number;
  errors: string[];
};

const toTs = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const toNum = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

// Upsert in brokken (PostgREST/payload-veilig); idempotent op de opgegeven PK.
const upsertChunked = async (table: string, rows: any[], onConflict: string): Promise<number> => {
  if (!db || rows.length === 0) return 0;
  let written = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const { error } = await db.from(table).upsert(chunk, { onConflict });
    if (error) throw new Error(`${table}: ${error.message}`);
    written += chunk.length;
  }
  return written;
};

const syncLocations = async (summary: OcpiSyncSummary): Promise<void> => {
  const locations = await fetchLocations();
  const locRows: any[] = [];
  const evseRows: any[] = [];
  const connRows: any[] = [];
  for (const loc of locations) {
    try {
      locRows.push({
        country_code: loc.country_code, party_id: loc.party_id, id: loc.id,
        name: loc.name ?? null, address: loc.address ?? null, city: loc.city ?? null,
        postal_code: loc.postal_code ?? null, country: loc.country ?? null,
        latitude: loc.coordinates?.latitude ?? null, longitude: loc.coordinates?.longitude ?? null,
        time_zone: loc.time_zone ?? null, publish: typeof loc.publish === "boolean" ? loc.publish : null,
        last_updated: toTs(loc.last_updated), raw: loc, synced_at: nowIso(),
      });
      for (const evse of loc.evses ?? []) {
        evseRows.push({
          uid: evse.uid, evse_id: evse.evse_id ?? null,
          location_country_code: loc.country_code, location_party_id: loc.party_id, location_id: loc.id,
          status: evse.status ?? null, physical_reference: evse.physical_reference ?? null,
          last_updated: toTs(evse.last_updated), raw: evse, synced_at: nowIso(),
        });
        for (const conn of evse.connectors ?? []) {
          connRows.push({
            evse_uid: evse.uid, id: conn.id, standard: conn.standard ?? null, format: conn.format ?? null,
            power_type: conn.power_type ?? null, max_voltage: toNum(conn.max_voltage), max_amperage: toNum(conn.max_amperage),
            max_electric_power: toNum(conn.max_electric_power), last_updated: toTs(conn.last_updated), raw: conn, synced_at: nowIso(),
          });
        }
      }
    } catch (e: any) {
      summary.errors.push(`location ${loc?.id}: ${e?.message ?? e}`);
    }
  }
  summary.locations += await upsertChunked("ocpi_locations", locRows, "country_code,party_id,id");
  summary.evses += await upsertChunked("ocpi_evses", evseRows, "uid");
  summary.connectors += await upsertChunked("ocpi_connectors", connRows, "evse_uid,id");
};

const syncSessions = async (summary: OcpiSyncSummary, opts: { dateFrom?: string } = {}): Promise<void> => {
  const dateFrom = opts.dateFrom ?? new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString();
  const sessions = await fetchSessions({ dateFrom });
  const rows = sessions.map((s) => ({
    country_code: s.country_code, party_id: s.party_id, id: s.id, status: s.status ?? null,
    start_date_time: toTs(s.start_date_time), end_date_time: toTs(s.end_date_time),
    kwh: toNum(s.kwh), currency: s.currency ?? null,
    total_cost_excl_vat: toNum(s.total_cost?.excl_vat), total_cost_incl_vat: toNum(s.total_cost?.incl_vat),
    location_id: s.location_id ?? null, evse_uid: s.evse_uid ?? null, connector_id: s.connector_id ?? null,
    auth_method: s.auth_method ?? null, last_updated: toTs(s.last_updated), raw: s, synced_at: nowIso(),
  }));
  summary.sessions += await upsertChunked("ocpi_sessions", rows, "country_code,party_id,id");
};

/**
 * Vermogens-snapshot voor de piekbewaking: som van het actuele vermogen over
 * alle ACTIVE-sessies, weggeschreven op de KWARTIER-slotgrens (afgerond —
 * vereiste van de SQL-review: zonder afronding vuurt ON CONFLICT nooit en
 * stapelen dubbele syncs binnen één slot als losse rijen). 15 min i.p.v. 30
 * (verzoek Jarno 09-08): het Belgische capaciteitstarief rekent op de
 * kwartierpiek, dus dit is de maat die er echt toe doet — de cron in
 * vercel.json draait daarom óók per kwartier. Oude 30-min-rijen blijven
 * gewoon staan (elke :00/:30 is ook een kwartiergrens). Binnen één slot
 * wint de hoogste meting: een handmatige sync mocht de cron-piek niet
 * overschrijven. Retentie: 35 dagen. Best-effort — een falende snapshot mag
 * de sync zelf nooit breken.
 */
const schrijfVermogensSnapshot = async (): Promise<void> => {
  if (!db) return;
  const { data } = await db.from("ocpi_sessions").select("raw,evse_uid,start_date_time").eq("status", "ACTIVE");
  const sessies = perEvseNieuwste((data ?? []) as any[]);
  const totaal = Math.round(sessies.reduce((a, r) => a + (dimensiesUitRaw(r.raw).powerKw ?? 0), 0) * 10) / 10;
  const slotMs = 15 * 60 * 1000;
  const slot = new Date(Math.floor(Date.now() / slotMs) * slotMs).toISOString();
  const { data: bestaand } = await db.from("ocpi_power_snapshots").select("total_power_kw").eq("ts", slot).maybeSingle();
  if (!bestaand || Number(bestaand.total_power_kw) < totaal) {
    await db.from("ocpi_power_snapshots").upsert({ ts: slot, total_power_kw: totaal, charging: sessies.length }, { onConflict: "ts" });
  }
  // Permanente dagpiek (herwerking 08-09): per Brusselse dag de hoogste
  // kwartierwaarde, in ocpi_dagpieken (supabase/2026-09-08_ocpi_dagpieken.sql).
  // Hoger = overschrijven, anders niets; zonder de migratie faalt dit stil
  // (de historiek valt dan terug op de snapshots zolang die er zijn).
  try {
    const dag = dagVan(slot);
    if (dag && totaal > 0) {
      const { data: piek } = await db.from("ocpi_dagpieken").select("piek_kw").eq("dag", dag).maybeSingle();
      if (!piek || Number(piek.piek_kw) < totaal) {
        await db.from("ocpi_dagpieken").upsert({ dag, piek_kw: totaal, piek_ts: slot, charging: sessies.length, updated_at: nowIso() }, { onConflict: "dag" });
      }
    }
  } catch (e: any) {
    console.error("[ocpi] dagpiek bijwerken mislukt:", e?.message ?? e);
  }
  // Retentie 400 dagen (was 35): de dagcurve van elke dag van het afgelopen
  // jaar blijft opvraagbaar (≈ 38.000 rijen, verwaarloosbaar).
  const grens = new Date(Date.now() - 400 * 24 * 3600 * 1000).toISOString();
  await db.from("ocpi_power_snapshots").delete().lt("ts", grens);
};

/**
 * Draai de OCPI-sync. Elke module heeft eigen foutafhandeling: een fout (bv. een
 * onbereikbare pal of een DB-hapering) wordt in `errors` gezet maar laat de
 * andere modules gewoon doorlopen. Niet-geregistreerd → vroege, nette return.
 *
 * Twee modules: locations en sessions. De CDR's (factuurrecords) haalt de sync
 * sinds 10-2026 niet meer op: bij depotladen zonder tarieven bleven ze altijd
 * leeg, en niets in het portaal las ze. De tabel ocpi_cdrs staat nog in de
 * database; of ze weg mag is een keuze over data, niet over code.
 */
const runOcpiSync = async (
  parts: { locations?: boolean; sessions?: boolean } = { locations: true, sessions: true },
): Promise<OcpiSyncSummary> => {
  const summary: OcpiSyncSummary = { locations: 0, evses: 0, connectors: 0, sessions: 0, errors: [] };
  const reg = await getOcpiRegistration();
  if (!reg?.cpo_token_c) {
    summary.errors.push("OCPI nog niet geregistreerd (geen Token C).");
    return summary;
  }
  if (parts.locations) {
    try { await syncLocations(summary); } catch (e: any) { summary.errors.push(`locations: ${e?.message ?? e}`); }
  }
  if (parts.sessions) {
    try { await syncSessions(summary); } catch (e: any) { summary.errors.push(`sessions: ${e?.message ?? e}`); }
    try { await schrijfVermogensSnapshot(); } catch (e: any) { console.error("[ocpi] vermogens-snapshot mislukt:", e?.message ?? e); }
  }
  return summary;
};

export { runOcpiSync };
