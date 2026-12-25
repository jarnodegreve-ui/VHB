import type { RequestHandler } from "express";
import { berekenCodeWijzigingen } from "./importCodeWijzigingen.js";
import type { ImportCodeWijziging } from "../../shared/importCodeWijziging.js";
import { controleerImport } from "./importControle.js";
import { berekenVerwachtingsCheck } from "./dekkingsControle.js";
import { addDagenIso, brusselsDay, sortedNameToken, vindOngeregistreerdeZiekte } from "./helpers.js";
import { invoerStatus, parseMatrixInputMetPeriode } from "./matrixPeriode.js";
import { bouwPlanningUitMatrix, laadOpbouwBron, getPlanningMatrixGrenzen, getPlanningData, getPlanningMatrixRows } from "./storage.js";
import { type HeropbouwPlan, bouwHeropbouwPlan } from "../../shared/heropbouwPlan.js";

/** Hoe lang het voorbeeld hoogstens wacht op de planning van nu om het
 *  verschil per chauffeur te rekenen. Daarna gaat het voorbeeld zonder plan
 *  de deur uit: de tellingen zijn dan al klaar en de import mag er nooit op
 *  wachten. Instelbaar voor de tests (zoals BIJLAGEN_OPRUIM_BUDGET_MS). */
const importPlanBudgetMs = () => {
  const ingesteld = Number(process.env.IMPORT_PLAN_BUDGET_MS);
  return Number.isFinite(ingesteld) && ingesteld > 0 ? ingesteld : 8000;
};

/** De lezing, of null als ze niet binnen het budget terugkomt. Een fout van
 *  de lezing zelf gooit door. */
const binnenBudget = async <T,>(lezing: Promise<T>, ms: number): Promise<T | null> => {
  let klok: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([lezing, new Promise<null>((klaar) => { klok = setTimeout(() => klaar(null), ms); })]);
  } finally {
    clearTimeout(klok);
  }
};

// Wat de planner ziet voor een Excel ingelezen wordt. Het voorbeeld schrijft niets,
// en de import (planningImport.ts) rekent bij het bevestigen alles opnieuw uit.
export const importVoorbeeld: RequestHandler = async (req, res) => {
  try {
    let rows, fileStartDate, fileEndDate, parserWaarschuwingen;
    try {
      ({ rows, fileStartDate, fileEndDate, parserWaarschuwingen } = await parseMatrixInputMetPeriode(req.body));
    } catch (parseErr: any) {
      return res.status(invoerStatus(parseErr)).json({ error: parseErr.message });
    }
    const importedDates = rows.map((row) => row.source_date).filter(Boolean);
    const startDate = importedDates[0] || null;
    const endDate = importedDates[importedDates.length - 1] || null;
    const bron = await laadOpbouwBron();
    const generatedPlanning = bouwPlanningUitMatrix({ rows, ...bron });

    // Een import vervangt alléén zijn eigen datumbereik. Leg de bestaande
    // matrix ernaast zodat de preview kan tonen wat vervangen wordt, wat
    // blijft staan en of er een gat tussen beide periodes valt.
    //
    // `existingEnd` is sinds 24-11 de grens van de planning: de laatste
    // matrixdag met minstens één dienst (`getPlanningMatrixGrenzen().laatste`,
    // dezelfde dag als het Rooster en de Maandplanning; regel in
    // api/_lib/planningGrens.ts), niet de laatste matrixrij. Lege rijen en
    // dagen zonder dienst (alleen afwezigheid of andere codes) op het einde
    // zijn geen planning: met rijen tot 31/01 en diensten tot 03/01
    // zegt het scherm "Actief: … t/m 03/01" en geeft een bestand vanaf 01/02
    // het gat van 04/01 tot 31/01. `existingStart` blijft de eerste matrixrij.
    // `replacedExistingDays` en `retainedDays` blijven matrixrijen tellen: de
    // import vervangt of houdt ook een lege rij. Kost naast de matrix de
    // lezing van de grens plus de eerste matrixrij (getPlanningMatrixGrenzen
    // leest `eerste` mee, hier ongebruikt), geen tweede matrixlezing. Lukt
    // die lezing niet, of valt de grens buiten de matrix die hier gelezen is,
    // dan de laatste matrixrij zoals vroeger: het voorbeeld mag hier niet op
    // stranden, zonder voorbeeld geen import. Buiten de matrix is na de
    // laatste rij (een import ertussen) of vóór de eerste rij: de planning
    // loopt achter op de matrix (korter maar niet leeg, bv. een heropbouw
    // die dagen miste of alleen diensten zonder uren; een lege planning
    // geeft de laatste matrixrij als grens), en dan zou de badge een einde
    // vóór het begin tonen. In dat randgeval zegt
    // het voorbeeld de laatste matrixrij, terwijl Rooster, Maandplanning en
    // het Maandoverzicht de grens gebruiken.
    const [bestaandeMatrix, grens] = await Promise.all([
      getPlanningMatrixRows(),
      getPlanningMatrixGrenzen().then(
        (g) => g.laatste,
        (err) => {
          console.warn("Import-voorbeeld: de grens van de planning is niet gelezen, het voorbeeld rekent met de laatste matrixrij.", err);
          return null;
        },
      ),
    ]);
    const bestaandeMatrixDates = bestaandeMatrix
      .map((r) => String(r.source_date))
      .filter(Boolean)
      .sort();
    const existingStart = bestaandeMatrixDates[0] || null;
    const laatsteMatrixRij = bestaandeMatrixDates[bestaandeMatrixDates.length - 1] || null;
    const grensInMatrix = Boolean(grens && existingStart && laatsteMatrixRij && grens >= existingStart && grens <= laatsteMatrixRij);
    if (grens && !grensInMatrix) {
      console.warn(`Import-voorbeeld: de grens van de planning (${grens}) valt buiten de gelezen matrix (${existingStart ?? "leeg"} t/m ${laatsteMatrixRij ?? "leeg"}), het voorbeeld rekent met de laatste matrixrij.`);
    }
    const existingEnd = grensInMatrix ? grens : laatsteMatrixRij;
    const replacedExistingDays = startDate && endDate
      ? bestaandeMatrixDates.filter((d) => d >= startDate && d <= endDate).length
      : 0;
    const retainedDays = bestaandeMatrixDates.length - replacedExistingDays;

    const { users } = bron;
    const {
      reapplied, dienstConflicten, matrixConflicts, replayConflicts, verlofConflicts,
      verlofBijCodediensten, gedeeldeCodediensten, ziekteDiensten, bordBron, straks, leave,
    } = await controleerImport(bron, rows, generatedPlanning);

    // Het verschil per chauffeur per dag (ronde 6, punt 18): wat de import
    // voor wie verandert, vóór het schrijven. Geen tweede afleiding: `nieuw`
    // is de set die de import zou wegschrijven (dezelfde opbouw en dezelfde
    // replay als hierboven, ná de replay want die verlegt de rijen ter
    // plaatse), `vorige` is de planning van nu binnen het bereik dat de
    // import vervangt (zelfde uitsnede als zijn push-diff; alles daarbuiten
    // blijft staan en kan dus niet veranderen). Zelfde vorm als de droge run
    // van de heropbouw (bouwHeropbouwPlan). Bij een blokkade schrijft de
    // import niets: dan is er geen plan. Lukt het rekenen niet (fout, of de
    // planning komt niet binnen het budget), dan gaat het voorbeeld door met
    // de tellingen en `plan: null`; het voorbeeld mag hier nooit op stranden.
    // Ook geen plan als de dagen in het bestand niet oplopen: `startDate` en
    // `endDate` zijn de eerste en de laatste rij, niet de vroegste en de
    // laatste dag, en het scherm stuurt die twee als periode mee met de
    // import. Het plan zou dan dagen tonen die de import niet meeneemt (of
    // die hij weigert); liever geen plan dan een plan dat niet klopt.
    let plan: HeropbouwPlan | null = null;
    const importGeblokkeerd = generatedPlanning.summary.unknownCodes.length > 0
      || generatedPlanning.summary.unmatchedDrivers.length > 0
      || verlofConflicts.length > 0
      || dienstConflicten.length > 0;
    const dagenLopenOp = importedDates.every((dag, i) => i === 0 || String(importedDates[i - 1]) < String(dag));
    let codeWijzigingen: ImportCodeWijziging[] | null = null;
    if (!importGeblokkeerd && dagenLopenOp) {
      if (startDate && endDate) {
        try {
          codeWijzigingen = berekenCodeWijzigingen({
            ...bordBron, matrix: bestaandeMatrix, van: startDate, tot: endDate, straks,
          });
        } catch (err) {
          console.error("Import-voorbeeld: de verdeling van de codediensten kon niet worden vergeleken.", err);
        }
      }
      try {
        const planningVoor = await binnenBudget(getPlanningData(), importPlanBudgetMs());
        if (planningVoor) {
          const inPeriode = (planningVoor as any[]).filter((p) => startDate && endDate && String(p.date) >= startDate && String(p.date) <= endDate);
          plan = bouwHeropbouwPlan({
            vorige: inPeriode,
            nieuw: generatedPlanning.shifts,
            namen: new Map(users.map((u) => [String(u.id), String(u.name ?? "")] as const)),
            dagenInMatrix: rows.length,
            periode: { van: startDate, tot: endDate },
            ruilen: { toegepast: reapplied.applied, nietToepasbaar: reapplied.skipped, lijst: reapplied.nietToepasbaar ?? [] },
          });
        } else {
          console.warn("Import-voorbeeld: de planning kwam niet binnen het budget, het voorbeeld gaat door zonder het verschil per chauffeur.");
        }
      } catch (planErr) {
        console.error("Import-voorbeeld: het verschil per chauffeur berekenen is mislukt, het voorbeeld gaat door met de tellingen.", planErr);
        plan = null;
      }
    }

    // perDriver komt uit bouwPlanningUitMatrix en is dus van vóór de replay:
    // de chauffeur die een dienst wegruilde stond er nog mét, de ontvanger
    // zonder. Het aantal rijen hertellen op het eindbeeld, zodat de preview
    // niet half pre- en half post-ruil is (verlofConflicts hierboven was dat
    // wél al).
    const rijenPerDriver = new Map<string, number>();
    for (const s of generatedPlanning.shifts) {
      rijenPerDriver.set(String(s.driverId), (rijenPerDriver.get(String(s.driverId)) ?? 0) + 1);
    }
    const perDriverNaRuilen = generatedPlanning.summary.perDriver.map((d: any) => ({
      ...d,
      shiftsGenerated: rijenPerDriver.get(String(d.driverId)) ?? 0,
    }));

    // Chauffeurs vergeleken met de planning vlak vóór deze periode: wie
    // verdween uit de Excel, wie kwam erbij? Zo valt een per ongeluk
    // weggevallen kolom (geval van 20-08) meteen op — de import zelf
    // blokkeert hier bewust niet op, want een vertrokken of nieuwe collega is
    // ook gewoon zo. Het venster is begrensd (onbegrensd terugkijken liet elke
    // ooit-vertrokken chauffeur eeuwig als "verdwenen" terugkeren); dekt het
    // bestand de hele bewaarde periode, dan vergelijken we met de oude versie
    // van de vervangen periode zelf (controle-ronde 20-08).
    const VERGELIJK_VENSTER_DAGEN = 60;
    const vergelijkGrens = startDate ? addDagenIso(startDate, -VERGELIJK_VENSTER_DAGEN) : null;
    let vergelijkRows = (bestaandeMatrix as any[]).filter((r) => {
      const d = String(r?.source_date ?? "");
      return Boolean(startDate && vergelijkGrens) && d >= vergelijkGrens! && d < startDate!;
    });
    if (vergelijkRows.length === 0 && startDate && endDate) {
      vergelijkRows = (bestaandeMatrix as any[]).filter((r) => {
        const d = String(r?.source_date ?? "");
        return d >= startDate && d <= endDate;
      });
    }
    const namenIn = (rs: any[]) => {
      const m = new Map<string, { naam: string; laatste: string }>();
      for (const r of rs) {
        const date = String(r?.source_date ?? "");
        const assignments = r?.assignments && typeof r.assignments === "object" && !Array.isArray(r.assignments) ? r.assignments : {};
        for (const naam of Object.keys(assignments)) {
          const key = sortedNameToken(String(naam));
          const cur = m.get(key);
          if (!cur || date > cur.laatste) m.set(key, { naam: String(naam), laatste: date });
        }
      }
      return m;
    };
    let chauffeursNieuw: string[] = [];
    let chauffeursVerdwenen: Array<{ naam: string; laatste: string }> = [];
    if (vergelijkRows.length > 0) {
      const oud = namenIn(vergelijkRows);
      const nieuw = namenIn(rows as any[]);
      chauffeursVerdwenen = [...oud.entries()].filter(([k]) => !nieuw.has(k)).map(([, v]) => v).sort((a, b) => a.naam.localeCompare(b.naam));
      chauffeursNieuw = [...nieuw.entries()].filter(([k]) => !oud.has(k)).map(([, v]) => v.naam).sort();
    }

    // "ziek" in de Excel zonder geregistreerde ziekteperiode: het Ziekte-blad,
    // de digest en de advisor kennen die afwezigheid dan niet. Alleen vandaag
    // en later — historiek is geen actiepunt meer.
    const ziekTeRegistreren = vindOngeregistreerdeZiekte(rows as any[], users as any[], leave as any[], brusselsDay(new Date().toISOString()));

    // Verwachtingen-vs-praktijk over dit bestand: een dienstregelingswissel
    // waarvan de dag-type-lijsten nog niet bijgewerkt zijn, valt zo al in de
    // preview op i.p.v. pas als fantoomgaten op de dekking (20-08).
    const verwachtingsCheck = await berekenVerwachtingsCheck(rows as any[]);

    res.json({
      success: true,
      importedDays: rows.length,
      detectedDrivers: rows[0] ? Object.keys(rows[0].assignments).length : 0,
      generatedShifts: generatedPlanning.summary.generatedShifts,
      matchedServices: generatedPlanning.summary.matchedServices,
      skippedAbsences: generatedPlanning.summary.skippedAbsences,
      startDate,
      endDate,
      fileStartDate,
      fileEndDate,
      importedDates,
      existingStart,
      existingEnd,
      replacedExistingDays,
      retainedDays,
      verlofConflicts,
      dienstConflicten,
      matrixVerlofConflicts: matrixConflicts,
      ruilVerlofConflicts: replayConflicts,
      verlofBijCodediensten, gedeeldeCodediensten,
      ziekteDiensten,
      unknownCodes: generatedPlanning.summary.unknownCodes,
      unmatchedDrivers: generatedPlanning.summary.unmatchedDrivers,
      controleMelding: generatedPlanning.summary.controleMelding,
      servicesWithoutSegments: generatedPlanning.summary.servicesWithoutSegments,
      perDriver: perDriverNaRuilen,
      // De import meldde de replay wél in de log, het voorbeeld verzweeg hem —
      // terwijl de cijfers hierboven er al door beïnvloed zijn.
      reappliedSwaps: reapplied,
      // De gemiste ruilen bij naam, met bij wie de dienst in de Excel wél
      // staat: de waarschuwing vóór het bevestigen (06-11, dienst 2101).
      ruilenNietToepasbaar: reapplied.nietToepasbaar ?? [],
      // Per chauffeur de dagen die deze import verandert (alleen die dagen),
      // of null: geblokkeerd, de dagen lopen niet op, of niet te berekenen.
      plan,
      codeWijzigingen,
      parserWaarschuwingen,
      chauffeursNieuw,
      chauffeursVerdwenen,
      ziekTeRegistreren,
      verwachtingsCheck,
    });
  } catch (err: any) {
    console.error("Import-voorbeeld maken is mislukt.", err);
    res.status(500).json({ error: "Import-voorbeeld maken is mislukt." });
  }
};
