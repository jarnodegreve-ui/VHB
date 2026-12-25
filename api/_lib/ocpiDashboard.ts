import type express from "express";
import { db } from "./db.js";
import { authenticate, requireRole } from "./middleware.js";
import { brusselseDag } from "./ocpiPeriode.js";
import type { AuthenticatedRequest } from "./types.js";
import { selectAlles, perEvseNieuwste, dimensiesUitRaw } from "./ocpiMetingen.js";

export const mountOcpiDashboard = (app: express.Express) => {
  // Dashboard-data (stap 5): leest de gesynchroniseerde OCPI-tabellen (service-role)
  // en levert een kant-en-klare payload voor de monitoring-view.
  app.get("/api/ocpi/dashboard", authenticate, requireRole("admin"), async (_req: AuthenticatedRequest, res) => {
    if (!db) return res.status(500).json({ error: "Database niet geconfigureerd." });
    try {
      const since30 = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
      const [locsR, evsesR, connsR, sessR, sess30Rows, powerRows, sess7R] = await Promise.all([
        db.from("ocpi_locations").select("country_code,party_id,id,name,city").order("name", { ascending: true }),
        db.from("ocpi_evses").select("uid,evse_id,status,location_id,physical_reference"),
        db.from("ocpi_connectors").select("evse_uid,id,standard,power_type,max_electric_power"),
        // raw meelezen: daar zitten de charging_periods met de POWER- en
        // STATE_OF_CHARGE-dimensies in (actueel vermogen + batterij% van de bus).
        db.from("ocpi_sessions").select("id,evse_uid,location_id,status,start_date_time,kwh,raw").eq("status", "ACTIVE").order("start_date_time", { ascending: false }),
        // Verbruik per dag uit de sessies zelf: de CDR's van de CPO zijn
        // factuurrecords die bij depotladen zonder tarieven leeg blijven, en
        // de sync haalt ze niet meer op. Gepagineerd: een maand kan
        // over de 1.000-rijen-cap van PostgREST heen. Status mee: INVALID
        // moet er hieronder uit, net als in de dagdetails.
        selectAlles((van, tot) => db!.from("ocpi_sessions").select("start_date_time,kwh,status").gte("start_date_time", since30).order("start_date_time", { ascending: true }).range(van, tot)),
        // Vermogens-snapshots van de laatste 31 dagen, gepagineerd (96
        // kwartier-slots per dag ≈ 3.000 rijen — ruim boven de 1.000-rijen-cap,
        // die anders stil de nieuwste rijen liet vallen). Rollend venster; de
        // server splitst ze hieronder in 24u-slots + dágpieken zodat de client
        // geen ruwe slots hoeft te slikken.
        selectAlles((van, tot) => db!.from("ocpi_power_snapshots").select("ts,total_power_kw,charging").gte("ts", new Date(Date.now() - 31 * 24 * 3600 * 1000).toISOString()).order("ts", { ascending: true }).range(van, tot)),
        // Sessies van de laatste 7 dagen mét raw: ChargEye stuurt per sessie
        // een technicalFailClassification mee ("OK" of bv. HANDSHAKE_FAIL) —
        // dé bron voor mislukte laadbeurten die verder nergens zichtbaar zijn.
        db.from("ocpi_sessions").select("id,evse_uid,start_date_time,end_date_time,raw").gte("start_date_time", new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString()).order("start_date_time", { ascending: false }),
      ]);

      const locRows = (locsR.data ?? []) as any[];
      const evseRows = (evsesR.data ?? []) as any[];
      const connRows = (connsR.data ?? []) as any[];
      // Storingen (verzoek Jarno 06-08): (a) laadpunten met een defect-status,
      // (b) sessies van de afgelopen week met een technicalFailClassification
      // anders dan OK — het "stekker in maar laadt niet"-scenario. Een EVSE
      // zonder status telt als UNKNOWN, net als in de statustelling.
      const DEFECT_STATUSSEN = new Set(["INOPERATIVE", "OUTOFORDER", "BLOCKED", "UNKNOWN"]);
      const laadpuntStoringen: Array<{ soort: "laadpunt"; evseUid: string | null; status?: string; classificatie?: string; wanneer: string | null }> = [];
      const sessieStoringen: Array<{ soort: "sessie"; evseUid: string | null; status?: string; classificatie?: string; wanneer: string | null }> = [];
      for (const e of evseRows) {
        const st = String(e.status ?? "") || "UNKNOWN";
        if (DEFECT_STATUSSEN.has(st)) {
          laadpuntStoringen.push({ soort: "laadpunt", evseUid: String(e.uid), status: st, wanneer: null });
        }
      }
      for (const r of (sess7R.data ?? []) as any[]) {
        // Cap op de string zelf: dit veld komt letterlijk van een externe
        // partij en gaat ongefilterd de UI in.
        const klasse = String(r?.raw?.custom?.technicalFailClassification ?? "").slice(0, 80);
        if (klasse && klasse !== "OK") {
          sessieStoringen.push({
            soort: "sessie",
            evseUid: r.evse_uid ? String(r.evse_uid) : null,
            classificatie: klasse,
            wanneer: String(r.end_date_time ?? r.start_date_time ?? "") || null,
          });
        }
      }
      // Doorlopende defecten eerst (die zijn nú aan de hand), daarna de
      // mislukte laadbeurten op recentheid — de UI toont er standaard vijf en
      // beloofde "recentste", maar kreeg ze voorheen in sync-volgorde. Cap als
      // vangnet: de lijst is voor mensen, niet voor bulk-export.
      sessieStoringen.sort((a, b) => String(b.wanneer ?? "").localeCompare(String(a.wanneer ?? "")));
      const storingen = [...laadpuntStoringen, ...sessieStoringen].slice(0, 100);

      // 24u aan ruwe kwartier-slots voor de fijne grafiek…
      const sinds24u = Date.now() - 24 * 3600 * 1000;
      const powerCurve = powerRows
        .filter((r) => new Date(String(r.ts)).getTime() >= sinds24u)
        .map((r) => ({
          ts: String(r.ts),
          kw: Math.round((Number(r.total_power_kw) || 0) * 10) / 10,
          charging: Number(r.charging) || 0,
        }));
      // …en per Brusselse kalenderdag de piek voor de 7d/maand-termijnen.
      // De piek per dag is het capaciteitstarief-getal; door hem hier te
      // bepalen kan de dag-grens niet meer verschuiven tussen server (UTC)
      // en client (lokaal).
      const piekPerDag = new Map<string, { date: string; kw: number; ts: string; charging: number }>();
      for (const r of powerRows) {
        const dag = brusselseDag(r.ts);
        if (!dag) continue;
        const kw = Math.round((Number(r.total_power_kw) || 0) * 10) / 10;
        const huidige = piekPerDag.get(dag);
        if (!huidige || kw > huidige.kw) {
          piekPerDag.set(dag, { date: dag, kw, ts: String(r.ts), charging: Number(r.charging) || 0 });
        }
      }
      const powerDays = [...piekPerDag.values()].sort((a, b) => a.date.localeCompare(b.date));

      // raw niet naar de client sturen — alleen de twee afgeleide velden.
      // Eén sessie per laadpunt (jongste wint): een spooksessie uit stale
      // sync-data telde anders dubbel mee in het totaalvermogen én won in de
      // UI van de echte sessie.
      const activeSessions = perEvseNieuwste((sessR.data ?? []) as any[]).map(({ raw, ...rest }: any) => ({ ...rest, ...dimensiesUitRaw(raw) }));
      const totalPowerKw = Math.round(activeSessions.reduce((a, sSes) => a + (sSes.powerKw ?? 0), 0) * 10) / 10;

      // Connectors groeperen per EVSE.
      const connByEvse = new Map<string, any[]>();
      for (const c of connRows) {
        const list = connByEvse.get(c.evse_uid) ?? [];
        list.push({ id: c.id, standard: c.standard, power_type: c.power_type, max_electric_power: c.max_electric_power });
        connByEvse.set(c.evse_uid, list);
      }
      // EVSEs groeperen per locatie + statustelling.
      const evsesByLoc = new Map<string, any[]>();
      const statusCounts: Record<string, number> = {};
      for (const e of evseRows) {
        const st = e.status ?? "UNKNOWN";
        statusCounts[st] = (statusCounts[st] ?? 0) + 1;
        const list = evsesByLoc.get(e.location_id) ?? [];
        list.push({ uid: e.uid, evse_id: e.evse_id, status: e.status, physical_reference: e.physical_reference ?? null, connectors: connByEvse.get(e.uid) ?? [] });
        evsesByLoc.set(e.location_id, list);
      }
      const locations = locRows.map((l) => ({
        id: l.id, name: l.name, city: l.city, evses: evsesByLoc.get(l.id) ?? [],
      }));

      // kWh per dag uit de sessies van de laatste 30 dagen, gebucket op de
      // Brusselse kalenderdag (niet de UTC-datum — zie brusselseDag). Zelfde
      // regels als de dagdetails (bouwDagen): INVALID telt nergens mee en
      // "sessies" zijn laadbeurten met energie (kWh > 0), geen lege
      // aankoppelingen.
      const perDay = new Map<string, { kwh: number; sessions: number }>();
      let laadbeurten30 = 0;
      for (const c of sess30Rows) {
        if (String(c.status ?? "").toUpperCase() === "INVALID") continue;
        const d = brusselseDag(c.start_date_time);
        if (!d) continue;
        const kwh = Math.max(0, Number(c.kwh) || 0);
        const cur = perDay.get(d) ?? { kwh: 0, sessions: 0 };
        cur.kwh += kwh;
        if (kwh > 0) { cur.sessions += 1; laadbeurten30 += 1; }
        perDay.set(d, cur);
      }
      const kwhPerDay = [...perDay.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, v]) => ({ date, kwh: Math.round(v.kwh * 10) / 10, sessions: v.sessions }));

      res.json({
        // Alleen de velden die de view echt leest — locations/connectors/
        // kwh30d gingen mee over de lijn maar werden nergens getoond.
        totals: {
          evses: evseRows.length,
          sessions30d: laadbeurten30,
          totalPowerKw,
        },
        statusCounts,
        locations,
        activeSessions,
        kwhPerDay,
        powerCurve,
        powerDays,
        storingen,
      });
    } catch (err: any) {
      console.error("[ocpi] dashboard mislukt:", err?.message ?? err);
      res.status(500).json({ error: "Het laadpalendashboard kon niet geladen worden. Kijk de serverlog na." });
    }
  });
};
