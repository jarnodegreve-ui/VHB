import type express from "express";
import { db } from "./db.js";
import { authenticate, requireRole } from "./middleware.js";
import {
  brusselseDag, huidigeBrusselseDag, huidigeBrusselseMaand, isGeldigeDag, leesPeriode, maandTekst,
  periodeTekst, periodeVenster, vorigePeriode,
} from "./ocpiPeriode.js";
import type { AuthenticatedRequest } from "./types.js";
import { bouwDagen, bouwMaanden, bouwPuntMatrix, bouwPunten, bouwTotalen, dagVan, maandGrenzenVan } from "./ocpiOverzicht.js";
import { bouwHistoriekXlsx, bouwPeriodeXlsx } from "./ocpiExport.js";
import { busVoorLaadpunt } from "../../shared/laadplein.js";
import { nowIso } from "./ocpiVerbinding.js";
import { selectAlles } from "./ocpiMetingen.js";
import {
  queryTekst, verbruikPerLaadpunt, laadEvses, laadSessieDetails, laadDagpieken, laadEersteDag,
  laadAlleSessies, laadAlleDagpieken,
} from "./ocpiVerbruik.js";

export const mountOcpiRapporten = (app: express.Express) => {
  // Verbruik per laadpunt (verzoek Jarno 27-08). Periode = ?van=YYYY-MM-DD&
  // tot=YYYY-MM-DD (kalenderdagen, t/m) óf ?maand=YYYY-MM; zonder parameters
  // de lopende Brusselse maand. Geeft de vroegste dag met sessies mee zodat
  // de UI weet hoe ver ze terug kan. Eigen endpoint, los van /dashboard:
  // bladeren hoeft de hele pagina niet te herladen. Het oude pad
  // /maandverbruik blijft als alias werken voor een nog gecachete bundel.
  app.get(["/api/ocpi/verbruik", "/api/ocpi/maandverbruik"], authenticate, requireRole("admin"), async (req: AuthenticatedRequest, res) => {
    if (!db) return res.status(500).json({ error: "Database niet geconfigureerd." });
    const periode = leesPeriode(queryTekst(req));
    if (periode.ok === false) return res.status(400).json({ error: periode.fout });
    const { van, tot, maand } = periode;
    try {
      const venster = periodeVenster(van, tot);
      const [evsesR, eersteR, sessieRows] = await Promise.all([
        db.from("ocpi_evses").select("uid,evse_id,physical_reference"),
        db.from("ocpi_sessions").select("start_date_time").not("start_date_time", "is", null).order("start_date_time", { ascending: true }).limit(1).maybeSingle(),
        // Gepagineerd: een maand depotladen zit rond de 750 sessies, dicht
        // genoeg bij de 1.000-rijen-cap van PostgREST om er ooit overheen te gaan.
        selectAlles((v, t) => db!.from("ocpi_sessions").select("evse_uid,start_date_time,kwh,status").gte("start_date_time", venster.van).lt("start_date_time", venster.tot).order("start_date_time", { ascending: true }).range(v, t)),
      ]);
      if (evsesR.error) throw new Error(evsesR.error.message);
      if (eersteR.error) throw new Error(eersteR.error.message);
      const punten = verbruikPerLaadpunt({ van, tot }, sessieRows, (evsesR.data ?? []) as any[]);
      const eerste = (eersteR.data as { start_date_time?: string } | null)?.start_date_time;
      const eersteDag = eerste ? brusselseDag(eerste) || null : null;
      res.json({
        van,
        tot,
        maand,
        eersteDag,
        huidigeDag: huidigeBrusselseDag(),
        // Oude veldnamen (eerste versie van dezelfde dag) voor een nog
        // gecachete client-bundel.
        eersteMaand: eersteDag ? eersteDag.slice(0, 7) : null,
        huidigeMaand: huidigeBrusselseMaand(),
        totaalKwh: Math.round(punten.reduce((a, p) => a + p.kwh, 0) * 10) / 10,
        totaalSessies: punten.reduce((a, p) => a + p.sessies, 0),
        punten,
      });
    } catch (err: any) {
      console.error("[ocpi] verbruik per laadpunt mislukt:", err?.message ?? err);
      res.status(500).json({ error: "OCPI-verbruik per laadpunt mislukt" });
    }
  });

  // ==========================================================================
  // Laadpalen-herwerking (08-09-2026): maandoverzicht, historiek, sessielijst,
  // dagdetail en Excel-export. Rekenwerk in api/_lib/ocpiOverzicht.ts.
  // ==========================================================================

  // Maandoverzicht (of vrije periode): totalen, per dag, per laadpunt, de
  // classificaties van mislukte aankoppelingen en de vorige periode ter
  // vergelijking. ?maand=YYYY-MM of ?van&tot.
  app.get("/api/ocpi/maand", authenticate, requireRole("admin"), async (req: AuthenticatedRequest, res) => {
    if (!db) return res.status(500).json({ error: "Database niet geconfigureerd." });
    const periode = leesPeriode(queryTekst(req));
    if (periode.ok === false) return res.status(400).json({ error: periode.fout });
    const { van, tot, maand } = periode;
    try {
      const vorige = vorigePeriode(van, tot, maand);
      const [evses, sessies, pieken, sessiesVorige, piekenVorige, eersteDag] = await Promise.all([
        laadEvses(),
        laadSessieDetails(van, tot),
        laadDagpieken(van, tot),
        laadSessieDetails(vorige.van, vorige.tot),
        laadDagpieken(vorige.van, vorige.tot),
        laadEersteDag(),
      ]);
      const dagen = bouwDagen({ van, tot }, sessies, pieken);
      const totalen = bouwTotalen(dagen, sessies);
      const punten = bouwPunten({ van, tot }, sessies, evses);
      const klassen: Record<string, number> = {};
      for (const s of sessies) if (s.mislukt && s.klasse) klassen[s.klasse] = (klassen[s.klasse] ?? 0) + 1;
      const totVorige = bouwTotalen(bouwDagen(vorige, sessiesVorige, piekenVorige), sessiesVorige);
      // Per laadpunt de piek van de vorige periode is overkill; wél het
      // verbruik zodat de tabel een Δ per laadpunt kan tonen.
      const puntenVorige = new Map(bouwPunten(vorige, sessiesVorige, evses).map((p) => [p.evseUid, p.kwh]));
      res.json({
        van, tot, maand,
        eersteDag,
        huidigeDag: huidigeBrusselseDag(),
        totalen,
        vorige: { van: vorige.van, tot: vorige.tot, maand: vorige.maand, kwh: totVorige.kwh, laadbeurten: totVorige.laadbeurten, mislukt: totVorige.mislukt, piekKw: totVorige.piekKw, gemPerLaaddag: totVorige.gemPerLaaddag, laaddagen: totVorige.laaddagen },
        dagen,
        punten: punten.map((p) => ({ ...p, kwhVorige: puntenVorige.get(p.evseUid) ?? 0 })),
        klassen,
      });
    } catch (err: any) {
      console.error("[ocpi] maandoverzicht mislukt:", err?.message ?? err);
      res.status(500).json({ error: "OCPI-maandoverzicht mislukt" });
    }
  });

  // Historiek: één rij per kalendermaand sinds de eerste sessie, plus de
  // matrix laadpunt × maand. ?format=xlsx geeft het werkboek.
  app.get("/api/ocpi/historiek", authenticate, requireRole("admin"), async (req: AuthenticatedRequest, res) => {
    if (!db) return res.status(500).json({ error: "Database niet geconfigureerd." });
    try {
      const huidigeMaand = huidigeBrusselseMaand();
      const huidigeDag = huidigeBrusselseDag();
      const [evses, sessies, pieken] = await Promise.all([laadEvses(), laadAlleSessies(), laadAlleDagpieken()]);
      const maanden = bouwMaanden(sessies, pieken, huidigeMaand);
      const matrix = bouwPuntMatrix(sessies, maanden.map((m) => m.maand), evses);
      if (queryTekst(req)("format") === "xlsx") {
        const buffer = await bouwHistoriekXlsx({ maanden, matrix, busVan: busVoorLaadpunt, gemaaktOp: nowIso() });
        res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.setHeader("Content-Disposition", `attachment; filename="vhb-laadplein-historiek-${huidigeDag}.xlsx"`);
        return res.send(buffer);
      }
      // Eerlijke vergelijking voor de lopende maand: dezelfde dagen van de
      // vorige maand (1 t/m vandaag), zodat de Δ in de historiek niet
      // kunstmatig negatief oogt halverwege de maand.
      const grenzenHuidig = maandGrenzenVan(huidigeMaand);
      const vorigeDeel = vorigePeriode(grenzenHuidig.van, grenzenHuidig.tot, huidigeMaand, huidigeDag);
      const kwhVorigeDeel = sessies.reduce((a, s) => (!s.ongeldig && s.dag >= vorigeDeel.van && s.dag <= vorigeDeel.tot ? a + s.kwh : a), 0);
      res.json({
        huidigeMaand, huidigeDag, maanden, matrix,
        vergelijkLopend: { van: vorigeDeel.van, tot: vorigeDeel.tot, maand: vorigeDeel.maand, kwh: Math.round(kwhVorigeDeel * 10) / 10 },
      });
    } catch (err: any) {
      console.error("[ocpi] historiek mislukt:", err?.message ?? err);
      res.status(500).json({ error: "OCPI-historiek mislukt" });
    }
  });

  // Sessielijst met detail per sessie (duur, laadtijd, gem./max. vermogen,
  // batterij van → tot, classificatie, voertuig). ?van&tot of ?maand,
  // optioneel ?evse=<uid>. Nieuwste eerst; boven de 5.000 rijen wordt de
  // lijst afgekapt (afgekapt: true) — kies dan een kortere periode.
  app.get("/api/ocpi/sessies", authenticate, requireRole("admin"), async (req: AuthenticatedRequest, res) => {
    if (!db) return res.status(500).json({ error: "Database niet geconfigureerd." });
    const q = queryTekst(req);
    const periode = leesPeriode(q);
    if (periode.ok === false) return res.status(400).json({ error: periode.fout });
    const { van, tot, maand } = periode;
    const evse = q("evse").slice(0, 80);
    try {
      const [evses, alle] = await Promise.all([laadEvses(), laadSessieDetails(van, tot, evse || undefined)]);
      const MAX = 5000;
      const gesorteerd = [...alle].sort((a, b) => String(b.start ?? "").localeCompare(String(a.start ?? "")));
      res.json({
        van, tot, maand,
        huidigeDag: huidigeBrusselseDag(),
        totaal: gesorteerd.length,
        afgekapt: gesorteerd.length > MAX,
        sessies: gesorteerd.slice(0, MAX),
        laadpunten: evses.map((e) => ({ uid: e.uid, evseId: e.evse_id ?? null, physicalReference: e.physical_reference ?? null })),
      });
    } catch (err: any) {
      console.error("[ocpi] sessielijst mislukt:", err?.message ?? err);
      res.status(500).json({ error: "OCPI-sessielijst mislukt" });
    }
  });

  // Dagdetail: de kwartiercurve van één Brusselse dag (zolang de snapshots
  // bewaard zijn, 400 dagen) + de sessies die die dag startten.
  app.get("/api/ocpi/dag", authenticate, requireRole("admin"), async (req: AuthenticatedRequest, res) => {
    if (!db) return res.status(500).json({ error: "Database niet geconfigureerd." });
    const dag = queryTekst(req)("dag");
    if (!isGeldigeDag(dag)) return res.status(400).json({ error: "Ongeldige dag (verwacht dag=YYYY-MM-DD)." });
    try {
      const venster = periodeVenster(dag, dag);
      const [slotsRuw, sessies, evses, pieken] = await Promise.all([
        selectAlles((v, t) => db!.from("ocpi_power_snapshots").select("ts,total_power_kw,charging").gte("ts", venster.van).lt("ts", venster.tot).order("ts", { ascending: true }).range(v, t)),
        laadSessieDetails(dag, dag),
        laadEvses(),
        laadDagpieken(dag, dag),
      ]);
      const slots = slotsRuw
        .filter((r) => dagVan(r.ts) === dag)
        .map((r) => ({ ts: String(r.ts), kw: Math.round((Number(r.total_power_kw) || 0) * 10) / 10, charging: Number(r.charging) || 0 }));
      const piek = pieken.get(dag) ?? null;
      const [dagRij] = bouwDagen({ van: dag, tot: dag }, sessies, pieken);
      res.json({
        dag,
        slots,
        piekKw: piek?.kw ?? null,
        piekTs: piek?.ts ?? null,
        piekCharging: piek?.charging ?? null,
        kwh: dagRij?.kwh ?? 0,
        laadbeurten: dagRij?.laadbeurten ?? 0,
        mislukt: dagRij?.mislukt ?? 0,
        sessies: [...sessies].sort((a, b) => String(a.start ?? "").localeCompare(String(b.start ?? ""))),
        laadpunten: evses.map((e) => ({ uid: e.uid, evseId: e.evse_id ?? null, physicalReference: e.physical_reference ?? null })),
      });
    } catch (err: any) {
      console.error("[ocpi] dagdetail mislukt:", err?.message ?? err);
      res.status(500).json({ error: "OCPI-dagdetail mislukt" });
    }
  });

  // Excel-export van een maand of vrije periode: Overzicht · Per dag · Per
  // laadpunt · Sessies (api/_lib/ocpiExport.ts).
  app.get("/api/ocpi/export", authenticate, requireRole("admin"), async (req: AuthenticatedRequest, res) => {
    if (!db) return res.status(500).json({ error: "Database niet geconfigureerd." });
    const periode = leesPeriode(queryTekst(req));
    if (periode.ok === false) return res.status(400).json({ error: periode.fout });
    const { van, tot, maand } = periode;
    try {
      const vorige = vorigePeriode(van, tot, maand);
      const [evses, sessies, pieken, sessiesVorige, piekenVorige] = await Promise.all([
        laadEvses(), laadSessieDetails(van, tot), laadDagpieken(van, tot), laadSessieDetails(vorige.van, vorige.tot), laadDagpieken(vorige.van, vorige.tot),
      ]);
      const dagen = bouwDagen({ van, tot }, sessies, pieken);
      const totalen = bouwTotalen(dagen, sessies);
      const totVorige = bouwTotalen(bouwDagen(vorige, sessiesVorige, piekenVorige), sessiesVorige);
      const naamPerUid = new Map(evses.map((e) => [e.uid, e.evse_id ?? e.physical_reference ?? e.uid]));
      const label = maand ? maandTekst(maand) : `${van} t/m ${tot}`;
      const buffer = await bouwPeriodeXlsx({
        label, van, tot, totalen,
        vorige: { label: periodeTekst(vorige), kwh: totVorige.kwh, piekKw: totVorige.piekKw, laadbeurten: totVorige.laadbeurten },
        dagen,
        punten: bouwPunten({ van, tot }, sessies, evses),
        sessies: [...sessies].sort((a, b) => String(a.start ?? "").localeCompare(String(b.start ?? ""))),
        puntNaamVan: (uid) => naamPerUid.get(uid) ?? uid,
        busVan: busVoorLaadpunt,
        gemaaktOp: nowIso(),
      });
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="vhb-laadplein-${maand ?? `${van}_${tot}`}.xlsx"`);
      res.send(buffer);
    } catch (err: any) {
      console.error("[ocpi] export mislukt:", err?.message ?? err);
      res.status(500).json({ error: "OCPI-export mislukt" });
    }
  });
};
