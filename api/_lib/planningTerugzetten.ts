import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import type { AuthenticatedRequest, PlanningMatrixImportHistoryRecord, PlanningMatrixRow } from "./types.js";
import { controleerImport } from "./importControle.js";
import { replayTekst } from "./planningHeropbouw.js";
import { DAG_DMJ, PERIODE_DMJ } from "./helpers.js";
import { bouwPlanningUitMatrix, getImportSnapshot, getPlanningMatrixHistory, getPlanningVersion, laadOpbouwBron, logActivity, replacePlanningAndMatrix, wisLegeMatrixRijen } from "./storage.js";
import { dienstconflictTekst } from "../../shared/importDienstconflict.js";
import { beschrijfRuilNietToepasbaar } from "../../shared/ruilNietToepasbaar.js";
import { dagPlus, isIsoDag } from "../../shared/rapporten/periode.js";

// Zet terug: alleen de dagen die een import verving gaan terug naar de stand van
// ervoor. Elke andere dag blijft staan, in de matrix en in de planning.
//
// De matrix van die dagen komt uit het herstelpunt. De planning wordt daaruit opnieuw
// opgebouwd met de ruilen van NU, met dezelfde bouwstenen als de import. De oude
// planningsrijen letterlijk terugzetten kan niet: een ruil die intussen goedgekeurd of
// geannuleerd is, stond dan maar half in de planning als één van zijn dagen ergens anders valt.
//
// De volgorde is de bescherming: eerst alles nakijken en rekenen, dan weigeren, en pas daarna
// schrijven. Vervangen gebeurt in één keer (matrix en planning samen).

/** De dagen die een import verving, als dat bruikbaar bewaard is. Zonder die dagen is er geen grens. Vroeger
 *  waren het de eerste en de laatste rij van het bestand: kreeg de import meer dagen dan ertussen passen, dan
 *  stonden de dagen door elkaar en klopt de periode niet. */
const periodeVan = ({ periodStart: van, periodEnd: tot, importedDays }: PlanningMatrixImportHistoryRecord) =>
  isIsoDag(van) && isIsoDag(tot) && van <= tot && !(importedDays > (Date.parse(tot) - Date.parse(van)) / 86_400_000 + 1) ? { van, tot } : null;

/** De importgeschiedenis (nieuwste eerst), met bij elke import met een herstelpunt wat Zet terug doet. Het
 *  venster dat om bevestiging vraagt toont die zinnen. */
export const metTerugzetUitleg = (history: PlanningMatrixImportHistoryRecord[]): Array<PlanningMatrixImportHistoryRecord & { terugzetUitleg?: string }> => history.map((entry, i) => {
  if (!entry.snapshotPath) return entry;
  const periode = periodeVan(entry);
  if (!periode) return { ...entry, terugzetUitleg: "Van deze import is niet goed bewaard welke dagen ze verving. Terugzetten lukt daarom niet." };
  const later = history.slice(0, i).map(periodeVan).filter((p) => p && p.van <= periode.tot && p.tot >= periode.van).length;
  return {
    ...entry,
    terugzetUitleg: `Alleen ${PERIODE_DMJ(periode.van, periode.tot)} gaat terug naar de stand van voor die import, alle andere dagen blijven zoals ze zijn. Wat er daarna op die dagen wijzigde verdwijnt${
      later ? `, ook ${later === 1 ? "de latere import" : `de ${later} latere imports`} over dezelfde dagen` : ""
    }. Goedgekeurde ruilen blijven gelden. Stond er toen niets, dan worden die dagen weer leeg.`,
  };
});

type Dag = { driverName: string; date: string; serviceNumber: string };
type Uitkomst = { status: number; error: string };

/** Zoveel gevallen voluit in de melding, en zoveel in het logboek. */
const IN_MELDING = 3;
const IN_LOGBOEK = 20;
/** De app toont een langere reden niet (src/lib/fouten.ts). */
const MAX_REDEN = 240;

const lijst = (zinnen: string[], hoogstens: number, slot = "") =>
  zinnen.slice(0, hoogstens).join("; ") + (zinnen.length > hoogstens ? `; en nog ${zinnen.length - hoogstens}${slot}` : "");

/** Een weigering noemt het eerste geval, hoeveel er nog zijn, en wat de beheerder doet. */
const weiger = (eerste: string, kort: string, aantal: number, stap: string): Uitkomst => {
  const rest = aantal === 2 ? " Er is nog 1 ander geval." : aantal > 2 ? ` Er zijn nog ${aantal - 1} andere gevallen.` : "";
  const zin = (kern: string) => `${kern}${rest} Er is niets gewijzigd. ${stap} en probeer opnieuw.`;
  return { status: 400, error: zin(eerste).length <= MAX_REDEN ? zin(eerste) : zin(kort) };
};

/** Wie en wanneer bij een code of naam die niet meer herkend wordt. De opbouw noemt alleen de code of
 *  de naam, en een code kan op de ene dag wel en op de andere niet bestaan. Daarom dag per dag. */
function nietHerkend(rows: PlanningMatrixRow[], bron: Awaited<ReturnType<typeof laadOpbouwBron>>): Uitkomst | null {
  const namen: Dag[] = [];
  const codes: Dag[] = [];
  for (const row of rows) {
    const { unmatchedDrivers, unknownCodes } = bouwPlanningUitMatrix({ rows: [row], ...bron }).summary;
    for (const [driverName, serviceNumber] of Object.entries(row.assignments ?? {})) {
      const geval = { driverName, date: DAG_DMJ(row.source_date), serviceNumber };
      if (unmatchedDrivers.some((n) => n === driverName || n.startsWith(`${driverName} (ambigu`))) namen.push(geval);
      else if (unknownCodes.includes(serviceNumber)) codes.push(geval);
    }
  }
  const [naam, code] = [namen[0], codes[0]];
  if (naam) {
    return weiger(
      `${naam.driverName} stond op ${naam.date} in de planning (${naam.serviceNumber}), maar die naam staat niet of twee keer bij Gebruikers.`,
      `${naam.driverName} (${naam.date}) staat niet of twee keer bij Gebruikers.`, namen.length, "Pas dat aan");
  }
  if (code) {
    return weiger(
      `${code.driverName} had op ${code.date} code ${code.serviceNumber}, en die staat niet meer in het dienstoverzicht of bij de planningscodes.`,
      `Code ${code.serviceNumber} van ${code.driverName} (${code.date}) bestaat niet meer.`, codes.length, "Voeg de code toe");
  }
  return null;
}

export const planningTerugzetten: RequestHandler = async (req: AuthenticatedRequest, res) => {
  try {
    const historyId = String(req.body?.historyId ?? "").trim();
    if (!historyId) {
      return res.status(400).json({ error: "Geef de import mee waarvan je het herstelpunt wilt terugzetten (historyId)." });
    }
    const history = await getPlanningMatrixHistory();
    const entry = history.find((h) => String(h.id) === historyId);
    if (!entry) {
      return res.status(404).json({ error: "Deze import staat niet (meer) in de historiek." });
    }
    if (!entry.snapshotPath) {
      return res.status(400).json({ error: "Voor deze import bestaat geen herstelpunt, die worden pas sinds eind augustus aangemaakt." });
    }
    // Zonder de dagen van die import gaat er niets terug. Nooit terugvallen op de volledige planning.
    const periode = periodeVan(entry);
    if (!periode) {
      return res.status(409).json({ error: "Van deze import is niet goed bewaard welke dagen ze verving. Terugzetten kan daarom niet, er is niets gewijzigd." });
    }
    // De app stuurt mee wat het venster zei. Kwam er intussen een import bij, dan zou die ongezien mee verdwijnen.
    const gelezen = req.body?.uitleg;
    if (typeof gelezen === "string" && gelezen !== metTerugzetUitleg(history).find((h) => h.id === entry.id)?.terugzetUitleg) {
      return res.status(409).json({ error: "De lijst met imports is intussen gewijzigd, de uitleg die je las klopt niet meer. Er is niets gewijzigd. Vernieuw de pagina en probeer opnieuw." });
    }
    const snapshot = await getImportSnapshot(entry.snapshotPath);
    if (!snapshot) {
      return res.status(404).json({ error: "Het herstelpunt is niet meer beschikbaar (alleen de laatste vijf blijven bewaard)." });
    }
    if (snapshot.matrixRows.length === 0) {
      return res.status(400).json({ error: "Dit herstelpunt is leeg (stand van vóór de allereerste import), er valt niets terug te zetten." });
    }

    const { van, tot } = periode;
    const binnen = (dag: string) => dag >= van && dag <= tot;
    const rows = snapshot.matrixRows.filter((row) => binnen(row.source_date));
    const metRij = new Set(rows.map((row) => row.source_date));
    // Lege rij voor een dag waarop vóór die import niets stond.
    const legeDag = (dag: string): PlanningMatrixRow => ({ id: `terugzetten-${dag}-${randomUUID()}`, source_date: dag, day_type: "", assignments: {}, raw_row: "" });
    // De ruilen horen elke dag van de periode te kennen, ook een dag die weer leeg wordt.
    const alleDagen = [...rows];
    for (let dag = van; dag <= tot; dag = dagPlus(dag, 1)) if (!metRij.has(dag)) alleDagen.push(legeDag(dag));
    // Stond er toen op een dag niets in de planning (Actieve planning wissen), dan blijft die dag leeg.
    const metPlanning = new Set(snapshot.planning.map((rij) => rij.date));

    // Hoogstens twee keer, zoals bij het opnieuw opbouwen: schreef iemand anders tijdens
    // het rekenen in de planning of de matrix, dan klopt de berekening niet meer.
    for (let poging = 1; poging <= 2; poging++) {
      const versieVoor = await getPlanningVersion();
      const bron = await laadOpbouwBron();
      const opbouw = bouwPlanningUitMatrix({ rows: alleDagen, ...bron });
      opbouw.shifts = opbouw.shifts.filter((dienst) => metPlanning.has(dienst.date));
      const { reapplied, dienstConflicten, verlofConflicts, verlofBijCodediensten, ziekteDiensten, gedeeldeCodediensten } = await controleerImport(bron, alleDagen, opbouw, true);

      const reden = nietHerkend(rows, bron) ?? (dienstConflicten.length ? weiger(
        `${dienstConflicten[0].driverName} krijgt op ${DAG_DMJ(dienstConflicten[0].date)} ${dienstconflictTekst(dienstConflicten[0])}.`,
        `${dienstConflicten[0].driverName} krijgt op ${DAG_DMJ(dienstConflicten[0].date)} een dubbele dienst.`,
        dienstConflicten.length, "Kijk de ruilen van die dag na") : null);
      if (reden) return res.status(reden.status).json({ error: reden.error });

      const versieNu = await getPlanningVersion();
      if (versieVoor !== null && versieNu !== null && versieVoor !== versieNu) continue;

      // Het vervangen neemt alles van de vroegste tot de laatste dag die het krijgt. Stond er op
      // de rand niets, dan houdt een lege rij die rand vast. Daarna gaat ze weer weg.
      const randen = [...new Set([van, tot])].filter((dag) => !metRij.has(dag)).map(legeDag);
      await replacePlanningAndMatrix([...rows, ...randen], opbouw.shifts);
      let blijftLeeg = "";
      if (randen.length) {
        try {
          await wisLegeMatrixRijen(randen.map((rij) => rij.id));
        } catch (err) {
          console.error("Lege dagen na het terugzetten niet gewist:", err);
          blijftLeeg = `${randen.map((rij) => DAG_DMJ(rij.source_date)).join(" en ")} ${randen.length > 1 ? "bleven als lege dagen" : "bleef als lege dag"} op het bord staan.`;
        }
      }

      // Dit houdt niets tegen, maar de beheerder hoort wat na te kijken is.
      const opDag = (c: { driverName: string; date: string; serviceNumber: string }) => `${c.driverName} op ${DAG_DMJ(c.date)} (dienst ${c.serviceNumber})`;
      const naTeKijken = [
        { kop: "Dienst op een dag met goedgekeurd verlof", gevallen: [...verlofConflicts, ...verlofBijCodediensten].map(opDag) },
        { kop: "Dezelfde code twee keer bij één chauffeur door een ruil", gevallen: gedeeldeCodediensten.map((c) => `${c.dienst} op ${DAG_DMJ(c.date)} (${c.kolommen.join(" en ")})`) },
      ];
      const zinnen = (groepen: typeof naTeKijken, hoogstens: number, slot?: string) =>
        groepen.filter((g) => g.gevallen.length).map((g) => `${g.kop}: ${lijst(g.gevallen, hoogstens, slot)}.`);
      // In het logboek noemt replayTekst de ruilen al.
      const gemist = { kop: "Ruil die niet meer past", gevallen: reapplied.nietToepasbaar.map((r) => beschrijfRuilNietToepasbaar(r, DAG_DMJ)) };
      // Wie ziek is staat niet in dit logboek, wel op het scherm Ziekte.
      const ziek = { kop: "Dienst op een dag met een ziekmelding", gevallen: ziekteDiensten.map(opDag) };
      const letOp = [...zinnen([...naTeKijken, gemist], IN_MELDING, ", zie het logboek"), ...zinnen([ziek], IN_MELDING, ", zie Ziekte"), opbouw.summary.controleMelding].filter(Boolean).join(" ");

      const importMoment = new Date(entry.createdAt).toLocaleString("nl-BE", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Brussels" });
      await logActivity(
        req,
        "planning",
        "Planning teruggezet naar herstelpunt",
        `Stand van vóór de import van ${importMoment}${entry.filename ? ` (${entry.filename})` : ""} teruggezet voor ${PERIODE_DMJ(van, tot)}, de andere dagen zijn niet gewijzigd: ${rows.length} matrixdagen, ${opbouw.shifts.length} roosterregels, ${replayTekst(reapplied)}.`
          + zinnen(naTeKijken, IN_LOGBOEK).map((zin) => ` ${zin}`).join("")
          + (blijftLeeg ? ` Let op, ${blijftLeeg}` : ""),
      );
      if (blijftLeeg) {
        return res.status(409).json({ error: `Dat geldt alleen voor het laatste stuk: ${blijftLeeg} De rest is teruggezet. Druk nog eens op Zet terug, dan is dat ook in orde.` });
      }
      return res.json({ success: true, matrixDagen: rows.length, roosterregels: opbouw.shifts.length, ...(letOp ? { letOp: `Let op. ${letOp}` } : {}) });
    }
    res.status(409).json({ error: "Iemand anders wijzigde de planning op hetzelfde moment. Er is niets gewijzigd, probeer zo opnieuw." });
  } catch (err: any) {
    console.error("Herstelpunt terugzetten mislukt:", err);
    res.status(500).json({ error: "Terugzetten is mislukt. Controleer de maandplanning en probeer opnieuw." });
  }
};
