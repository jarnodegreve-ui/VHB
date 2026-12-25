import type { RequestHandler } from "express";
import type { AuthenticatedRequest } from "./types.js";
import { isStafRol } from "./middleware.js";
import { berekenCelWaarheid } from "./celWaarheid.js";
import { dagenTotGrens, naGrens } from "./dagenTotGrens.js";
import { maandGrenzen } from "./helpers.js";
import { berekenMaandoverzicht, bouwMaandoverzichtAoa } from "./maandoverzicht.js";
// Excel-werk (xlsx lui geladen, daarom async): zie api/_lib/matrixXlsx.ts.
import { bouwMatrixXlsx } from "./matrixXlsx.js";
import { getLeaveData, getPlanningCodesData, getPlanningMatrixGrenzen, getPlanningMatrixRows, getServicesPerVersie, getSwapsData, getUsersData, laadDagtypeKalender } from "./storage.js";
import { dagtypeLabel, dagtypePeriode } from "../../shared/dagtype.js";
import { begrensMaandbord, eersteZichtbareDag } from "../../shared/maandplanningTerugblik.js";

// Read-only maandplanning voor iedereen — de geïmporteerde planning-matrix
// (chauffeur × datum met codes) zoals die in het chauffeurslokaal hangt.
// Server resolved per cel het type (dienst/verlof/afwezig/opleiding) via
// services + planningcodes, en geeft een compacte, render-klare payload.
export const maandbord: RequestHandler = async (req: AuthenticatedRequest, res) => {
  try {
    const month = typeof req.query.month === "string" && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : undefined;
    if (!month) return res.status(400).json({ error: "Geef een geldige maand (YYYY-MM)." });

    const [rows, users, perVersie, codes, leave, swaps, grenzen, kalender] = await Promise.all([
      // Alleen de matrixrijen van deze maand: berekenCelWaarheid gooit de rest
      // toch weg (monthRows), maar ze reisden wel eerst mee uit Supabase.
      getPlanningMatrixRows({ month }),
      getUsersData(),
      // Alle dienstregelingversies (13-10): per dag van de maand telt de
      // versie die op die dag geldt, dus na een wijziging op 09/11 toont het
      // bord vanaf die dag de nieuwe uren en ervoor de oude. Tot dan las
      // het bord de versie van vandaag voor de hele maand.
      getServicesPerVersie(),
      getPlanningCodesData(),
      // Alleen afwezigheid die deze maand nog raakt — de volledige historiek
      // groeit onbegrensd en is hier nooit nodig.
      getLeaveData({ endOnOrAfter: `${month}-01` }),
      getSwapsData(),
      // Grenzen van de geïmporteerde planning, zodat het bord niet verder
      // bladert dan er data is (Jarno 18-09).
      getPlanningMatrixGrenzen(),
      // Het dagtype per dag, voor diensten met een afwijking per dagtype (10-10).
      laadDagtypeKalender(),
    ]);

    // De cel-waarheid (matrix + goedgekeurde ruilen + afwezigheden) is sinds
    // fase B van de Access-migratie een pure functie in api/_lib/celWaarheid.ts,
    // gedeeld met de dagafsluiting. Gedrag ongewijzigd (karakterisatietest).
    //
    // BEWUSTE KEUZE (Jarno, 01-08-2026): afwezigheidscodes — ziekte incluis —
    // blijven voor iedereen zichtbaar, gelijk aan de fysieke planning in het
    // chauffeurslokaal. Er is kort een maskering voor chauffeurs actief geweest
    // (zie #290); die is er op verzoek weer uit gehaald omdat het digitale
    // scherm niet strenger hoeft te zijn dan het bord waar iedereen langsloopt.
    // Ziekte is wél een bijzondere categorie persoonsgegevens (AVG art. 9), dus
    // dit is een openstaande keuze en geen afgesloten dossier — Jarno bekijkt
    // het later opnieuw. Voer het tot die tijd NIET opnieuw op als bevinding.
    // De maskering terugzetten is klein werk: commit f2a9b33 (helpers:
    // HEALTH_CODES / isHealthCode, plus één ternary op de cel).
    const { services, versies } = perVersie;
    const { monthRows, dates, chauffeurs, cells, dagtypes } = berekenCelWaarheid(month, {
      rows: rows as any[], users: users as any[], services: services as any[], versies: versies as any[], codes: codes as any[], leave: leave as any[], swaps: swaps as any[], kalender,
    });

    // Excel-terugexport (planner/admin): de ACTUELE cel-waarheid — wissels,
    // toewijzingen en afwezigheids-overlay verwerkt — in het praktijk-tab-
    // formaat, direct her-importeerbaar. Zo start de volgende Excel-bewerking
    // op de werkelijke stand i.p.v. de verouderde upload.
    // Maandoverzicht als data voor het Overzicht-venster in de maandplanning
    // — exact dezelfde telling als het xlsx-tabblad (gedeelde berekening),
    // zodat scherm en export nooit kunnen verschillen. Staf-only: tellingen
    // per collega zijn planner-informatie.
    if (String(req.query.format ?? "") === "summary") {
      if (!isStafRol(req.appUser!.role)) {
        return res.status(403).json({ error: "Onvoldoende rechten." });
      }
      // Alleen de dagen tot en met de grens van de planning tellen
      // (dagenTotGrens, 24-11): niets op de dagen erna telt, ook geen codes
      // uit de Excel zelf (verlof, vrij, opleiding, ander werk dat geen
      // dienstcode is), zoals in het tweede Excel-tabblad en het rapport
      // Overzicht per chauffeur. `dagen` = het aantal getelde dagen.
      const geteld = dagenTotGrens(dates, grenzen.laatste);
      const overzicht = berekenMaandoverzicht(geteld, chauffeurs.map((c) => ({ id: c.id, name: c.name })), cells, services as any[], codes as any[], dagtypes, versies as any[]);
      return res.json({ month, dagen: geteld.length, ...overzicht });
    }

    if (String(req.query.format ?? "") === "xlsx") {
      if (!isStafRol(req.appUser!.role)) {
        return res.status(403).json({ error: "Onvoldoende rechten." });
      }
      const dayTypeByDate = new Map<string, string>(monthRows.map((r: any) => [String(r.source_date), String(r.day_type ?? "")]));
      // Tweede tabblad "maandoverzicht": per-chauffeur maandtelling (diensten,
      // uren, ziekte, verlof, vrij) op dezelfde cel-waarheid — opstap naar de
      // loonadministratie zonder aparte export. Telt tot en met de grens van
      // de planning, zoals format=summary (dagenTotGrens, 24-11); het eerste
      // tabblad (bouwMatrixXlsx) blijft de volledige cel-waarheid van de maand.
      // Loopt de maand voorbij de grens (haar laatste kalenderdag ligt erna),
      // dan noemt de kop de grens (26-11). Dat volgt de kalender, niet de
      // matrix: of er na de grens nog lege matrixrijen staan, ziet de
      // loonadministratie niet, dus dezelfde cijfers geven dezelfde kop. Een
      // rij na de grens ligt altijd vóór het einde van de maand en valt
      // eronder. Geen geldige kalendermaand (bv. 2027-13): dan telt alleen
      // of de grens een rij wegliet.
      const geteld = dagenTotGrens(dates, grenzen.laatste);
      const einde = maandGrenzen(month)?.tot;
      const gekapt = einde ? naGrens(einde, grenzen.laatste) : geteld.length < dates.length;
      const overzicht = bouwMaandoverzichtAoa(month, geteld, chauffeurs.map((c) => ({ id: c.id, name: c.name })), cells, services as any[], codes as any[], dagtypes, versies as any[], gekapt ? grenzen.laatste : null);
      const buffer = await bouwMatrixXlsx(dates, dayTypeByDate, chauffeurs.map((c) => ({ id: c.id, name: c.name })), cells, overzicht);
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="planning-${month}.xlsx"`);
      return res.send(buffer);
    }

    const bord = {
      month,
      dates,
      drivers: chauffeurs.map((c) => ({ id: c.id, name: c.name, section: c.section || null })),
      cells,
      // Het De Lijn-dagtype per dag (10-10), al met label en periode zodat
      // het celdetail geen eigen lijst hoeft mee te laden.
      dagtypes: Object.fromEntries(dates.map((d) => {
        const code = dagtypes[d];
        return [d, code ? { code, label: dagtypeLabel(code), periode: dagtypePeriode(code) } : null];
      })),
      geimporteerd: grenzen,
    };
    // Terugblik (Jarno 02-10): wie geen staf is ziet het bord vanaf de
    // maandag van de lopende week (Brusselse tijd), niet wat collega's
    // vroeger reden. Hier geknipt en niet alleen in het scherm: een kale
    // fetch op een oude maand geeft dezelfde lege vorm, geen fout. De maat
    // is de rol, zoals bij de twee staf-formaten hierboven: een technieker
    // en een chauffeur met "Ook technieker" zijn geen staf. Het eigen
    // rooster (/api/planning, eigen rijen) blijft terugkijken.
    res.json(isStafRol(req.appUser!.role) ? bord : begrensMaandbord(bord, eersteZichtbareDag()));
  } catch (err: any) {
    console.error("Error computing month planning:", err);
    res.status(500).json({ error: "Kon maandplanning niet berekenen." });
  }
};
