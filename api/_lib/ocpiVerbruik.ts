import type express from "express";
import { db } from "./db.js";
import { brusselseDag, periodeVenster } from "./ocpiPeriode.js";
import {
  dagVan, dagpiekenUitSnapshots, dagpiekenUitTabel, sessieDetail, voegPiekenSamen, type DagPiek,
  type SessieDetail,
} from "./ocpiOverzicht.js";
import { selectAlles } from "./ocpiMetingen.js";

// ============================================================================
// Verbruik per laadpunt (verzoek Jarno 27-08; vrije periode erbij diezelfde
// avond): hoeveel kWh elk laadpunt in een periode van kalenderdagen — of een
// hele maand — geleverd heeft. Bron = ocpi_sessions.kwh; de CDR's van de CPO
// blijven bij depotladen zonder tarieven leeg en worden niet meer opgehaald
// (zie de sync). Een sessie telt mee op de dag waarop hij STARTTE, Brusselse
// tijd: depotladen begint 's avonds laat,
// dus op UTC bucketen zou een deel van de avond naar de volgende dag
// schuiven — én het is dezelfde regel als de dag-grafiek, zodat "vandaag
// geladen" en deze tabel op elkaar aansluiten. INVALID-sessies (door ChargEye
// ongeldig verklaard) tellen niet mee. Zuivere functies, geëxporteerd voor de
// unit-tests.
// ============================================================================

export type VerbruikRij = {
  evseUid: string;
  evseId: string | null;
  physicalReference: string | null;
  kwh: number;
  sessies: number;
};

/** Som van de kWh per laadpunt over de sessies die op een Brusselse
 *  kalenderdag binnen `periode` (van t/m tot) startten. Elk bekend laadpunt
 *  krijgt een rij (0 kWh als er niets geladen is) zodat de lijst compleet en
 *  stabiel blijft; sessies op een onbekende uid (laadpunt intussen
 *  verwijderd) krijgen een eigen rij zolang er kWh op staat. */
export const verbruikPerLaadpunt = (
  periode: { van: string; tot: string },
  sessies: Array<{ evse_uid?: unknown; start_date_time?: unknown; kwh?: unknown; status?: unknown }>,
  evses: Array<{ uid: string; evse_id?: string | null; physical_reference?: string | null }>,
): VerbruikRij[] => {
  const per = new Map<string, { kwh: number; sessies: number }>();
  for (const s of sessies) {
    if (String(s.status ?? "").toUpperCase() === "INVALID") continue;
    const dag = brusselseDag(s.start_date_time);
    if (!dag || dag < periode.van || dag > periode.tot) continue;
    const uid = String(s.evse_uid ?? "");
    if (!uid) continue;
    const cur = per.get(uid) ?? { kwh: 0, sessies: 0 };
    cur.kwh += Number(s.kwh) || 0;
    cur.sessies += 1;
    per.set(uid, cur);
  }
  const rond = (n: number) => Math.round(n * 10) / 10;
  const rijen: VerbruikRij[] = evses.map((e) => {
    const v = per.get(e.uid);
    per.delete(e.uid);
    return { evseUid: e.uid, evseId: e.evse_id ?? null, physicalReference: e.physical_reference ?? null, kwh: rond(v?.kwh ?? 0), sessies: v?.sessies ?? 0 };
  });
  for (const [uid, v] of per) {
    if (v.kwh > 0) rijen.push({ evseUid: uid, evseId: null, physicalReference: null, kwh: rond(v.kwh), sessies: v.sessies });
  }
  return rijen;
};

// ============================================================================
// Laadpalen-herwerking (08-09-2026): dataloaders voor maandoverzicht,
// historiek, sessielijst, dagdetail en export. De rekenregels zelf staan in
// api/_lib/ocpiOverzicht.ts (zuiver, getest).
// ============================================================================

const queryTekst = (req: express.Request) => (k: string) => (typeof req.query[k] === "string" ? (req.query[k] as string).trim() : "");

type EvseKort = { uid: string; evse_id: string | null; physical_reference: string | null; max_electric_power: number | null };

/** Alle laadpunten met het maximale vermogen van hun (eerste) connector. */
const laadEvses = async (): Promise<EvseKort[]> => {
  const [evsesR, connsR] = await Promise.all([
    db!.from("ocpi_evses").select("uid,evse_id,physical_reference"),
    db!.from("ocpi_connectors").select("evse_uid,max_electric_power"),
  ]);
  if (evsesR.error) throw new Error(evsesR.error.message);
  const maxPerEvse = new Map<string, number>();
  for (const c of (connsR.data ?? []) as any[]) {
    const w = Number(c.max_electric_power);
    if (Number.isFinite(w)) maxPerEvse.set(String(c.evse_uid), Math.max(maxPerEvse.get(String(c.evse_uid)) ?? 0, w));
  }
  return ((evsesR.data ?? []) as any[]).map((e) => ({
    uid: String(e.uid), evse_id: e.evse_id ?? null, physical_reference: e.physical_reference ?? null, max_electric_power: maxPerEvse.get(String(e.uid)) ?? null,
  }));
};

// Alleen de JSON-paden die de detailberekening nodig heeft: de volledige raw
// (cdr_token, custom.*) hoeft niet over de lijn. PostgREST-aliassen.
const SESSIE_DETAIL_SELECT = "id,evse_uid,start_date_time,end_date_time,kwh,status,periodes:raw->charging_periods,klasse:raw->custom->>technicalFailClassification,voertuig:raw->custom->vehicle->>model";

/** Sessies die op een Brusselse dag in [van, tot] startten, met detail. */
const laadSessieDetails = async (van: string, tot: string, evseUid?: string): Promise<SessieDetail[]> => {
  const venster = periodeVenster(van, tot);
  const rijen = await selectAlles((v, t) => {
    let q = db!.from("ocpi_sessions").select(SESSIE_DETAIL_SELECT).gte("start_date_time", venster.van).lt("start_date_time", venster.tot);
    if (evseUid) q = q.eq("evse_uid", evseUid);
    return q.order("start_date_time", { ascending: true }).range(v, t);
  });
  return rijen.map(sessieDetail).filter((s) => s.dag && s.dag >= van && s.dag <= tot);
};

/** Alle sessies ooit (historiek: ±10.000 rijen/jaar), mét de charging_periods
 *  zodat ook de laadtijd (laadMin) gevuld is. Elke pagina wordt meteen naar
 *  SessieDetail platgeslagen: de zware periodes-kolom staat zo nooit voor
 *  álle rijen tegelijk in het geheugen. */
const laadAlleSessies = async (): Promise<SessieDetail[]> => {
  const rijen = await selectAlles(
    (v, t) => db!.from("ocpi_sessions").select(SESSIE_DETAIL_SELECT).order("start_date_time", { ascending: true }).range(v, t),
    (pagina) => pagina.map(sessieDetail),
  );
  return (rijen as SessieDetail[]).filter((s) => s.dag);
};

/** ocpi_dagpieken kan nog ontbreken (migratie niet gedraaid): dan stil leeg. */
const leesDagpiekenTabel = async (van?: string, tot?: string): Promise<Map<string, DagPiek>> => {
  try {
    // Builder per pagina opnieuw opbouwen: supabase-js-builders zijn muteerbaar.
    const rijen = await selectAlles((v, t) => {
      let q = db!.from("ocpi_dagpieken").select("dag,piek_kw,piek_ts,charging");
      if (van) q = q.gte("dag", van);
      if (tot) q = q.lte("dag", tot);
      return q.order("dag", { ascending: true }).range(v, t);
    });
    return dagpiekenUitTabel(rijen);
  } catch (e: any) {
    if (!/does not exist|42P01|schema cache/i.test(String(e?.message ?? e))) console.error("[ocpi] dagpieken lezen mislukt:", e?.message ?? e);
    return new Map();
  }
};

/** Dagpieken voor een periode: permanente tabel + rollende snapshots, hoogste wint. */
const laadDagpieken = async (van: string, tot: string): Promise<Map<string, DagPiek>> => {
  const venster = periodeVenster(van, tot);
  const [tabel, snaps] = await Promise.all([
    leesDagpiekenTabel(van, tot),
    selectAlles((v, t) => db!.from("ocpi_power_snapshots").select("ts,total_power_kw,charging").gte("ts", venster.van).lt("ts", venster.tot).order("ts", { ascending: true }).range(v, t)).catch((e) => { console.error("[ocpi] snapshots lezen mislukt:", e?.message ?? e); return [] as any[]; }),
  ]);
  const samen = voegPiekenSamen(tabel, dagpiekenUitSnapshots(snaps));
  for (const dag of [...samen.keys()]) if (dag < van || dag > tot) samen.delete(dag);
  return samen;
};

/** Dagpieken voor de hele historiek: de tabel + de snapshots van de laatste
 *  45 dagen (dekt de periode vóór de migratie als die nog moet draaien). */
const laadAlleDagpieken = async (): Promise<Map<string, DagPiek>> => {
  const sinds = new Date(Date.now() - 45 * 24 * 3600 * 1000).toISOString();
  const [tabel, snaps] = await Promise.all([
    leesDagpiekenTabel(),
    selectAlles((v, t) => db!.from("ocpi_power_snapshots").select("ts,total_power_kw,charging").gte("ts", sinds).order("ts", { ascending: true }).range(v, t)).catch(() => [] as any[]),
  ]);
  return voegPiekenSamen(tabel, dagpiekenUitSnapshots(snaps));
};

/** Eerste Brusselse dag met een sessie (hoe ver terug kan de UI bladeren). */
const laadEersteDag = async (): Promise<string | null> => {
  const { data, error } = await db!.from("ocpi_sessions").select("start_date_time").not("start_date_time", "is", null).order("start_date_time", { ascending: true }).limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  const eerste = (data as { start_date_time?: string } | null)?.start_date_time;
  return eerste ? dagVan(eerste) || null : null;
};

export {
  queryTekst, laadEvses, laadSessieDetails, laadDagpieken, laadEersteDag, laadAlleSessies, laadAlleDagpieken,
};
