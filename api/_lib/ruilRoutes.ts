/**
 * Dienstruil: aanvragen, accepteren, beslissen, doorvoeren en terugdraaien.
 * De handmatige wissel staat in handmatigeDienstwissel.ts, het overzicht van
 * uitgevoerde wissels in uitgevoerdeDienstwissels.ts, de controles op een
 * nieuwe aanvraag in ruilAanvraag.ts, de beslissing over één ruil in
 * ruilBeslissing.ts, wat een beslissing in de planning verplaatst in
 * ruilDoorvoer.ts, en wat de collega laat weten (gezien, bekeken) in
 * ruilOntvangst.ts.
 *
 * POST /api/swaps bewaart een hele lijst. Het adres hieronder zegt in welke
 * volgorde dat gaat. Deze stappen staan apart:
 *  - ruilLopend.ts: loopt er voor een dienst al een verzoek;
 *  - ruilBewaarChauffeur.ts: wat een chauffeur in zijn lijst mag wijzigen;
 *  - ruilBewaarRegels.ts: welke status een lijst mag dragen;
 *  - ruilBewaarRecords.ts: het record zoals het opgeslagen wordt;
 *  - ruilBewaarBerichten.ts: het logboek, de melding en de mail erna.
 *
 * Verhuisd uit api/index.ts (21-09, verbeterronde 4, G1): dat bestand was
 * 6.344 regels en elke wijziging raakte dezelfde importkop. De code is
 * verplaatst, niet herschreven; api/index.ts bouwt de app op en mount de
 * domeinen in dezelfde volgorde als voorheen.
 */

import express from "express";
import { handmatigeDienstwissel } from "./handmatigeDienstwissel.js";
import type { AuthenticatedRequest } from "./types.js";
import { isStafRol, authenticate, requireRole } from "./middleware.js";
import { uitgevoerdeDienstwissels } from "./uitgevoerdeDienstwissels.js";
import { ruilArchief, ruilDetail, ruilLijst } from "./ruilLezen.js";
import { ruilBekeken, ruilGezien } from "./ruilOntvangst.js";
import { ruilAanvraagFout } from "./ruilAanvraag.js";
import { logStatusWissel, logVerwijderdeRuilen, meldNieuweAanvragen } from "./ruilBewaarBerichten.js";
import { chauffeurWijzigingen } from "./ruilBewaarChauffeur.js";
import { ruilRecordsVoorOpslag } from "./ruilBewaarRecords.js";
import { ruilStatusFout } from "./ruilBewaarRegels.js";
import { LOOPT_AL_FOUT, lopendeRuilen } from "./ruilLopend.js";
import { beslisRuilIntern } from "./ruilBeslissing.js";
import { bewegingVan, draaiHalveDoorvoerTerug, naVerlorenStatuswissel, planningVoorMelding, voerRuilDoor, zelfdeWisselInPlanning, type PlanningBeweging, type RuilFout } from "./ruilDoorvoer.js";
import { metRuilRust, metRuilVerloop } from "./ruilWeergave.js";
import { brusselsDay } from "./helpers.js";
// Excel-werk (xlsx lui geladen, daarom async): zie api/_lib/matrixXlsx.ts.
import { revertSwapFromPlanning, swapToestandInPlanning, getSwapsVenster, getSwapsData, getUsersData, getShiftById, saveSwapsData, schrijfSwapAlsStatus, voegSwapsToe } from "./storage.js";
import { ruilAanvraagRateLimit } from "./rateLimit.js";
import { COLLECTION_REVISION_HEADER, type VeldGrenzen, detectMassDelete, massDeleteResponse, recordLengteFout, recordVormFout, revisionCheck, revisionOf, revisionProbleemResponse } from "./collectie.js";
import { TERMINAL_SWAP_STATES, describeSwapCarry, dubbeleDienstInRijen, dubbeleInplanningFout, ruilAfwezigheidsFout, staleApprovalError } from "./ruilRegels.js";
import { ruilInVenster, ruilVensterGrens } from "../../shared/ruilVenster.js";
import { ruilVoertDoor } from "../../shared/ruilOvergangen.js";
import { bordBenenVan, laadBordVast, type BordVast } from "./codeDienst.js";

/** Elk veld van een ruil in de lijst-save: vorm altijd, lengte voor wat nieuw
 *  is of wijzigt. De reden heeft verderop haar eigen grens en melding
 *  (MAX_REDEN, in ruilBewaarRecords.ts). De onderste zes zet of leest de server zelf en staan er alleen
 *  voor de vorm: zo krijgt elk veld van het record dezelfde toets, ook wat
 *  geen invoer is. `verloop` en `rust` horen er nooit bij: die leidt de server
 *  af en ze komen als lijst en object met de echo terug. */
const RUIL_VELD_GRENZEN: VeldGrenzen = {
  id: 64,
  shiftId: 200,
  requesterId: 200,
  targetDriverId: 200,
  status: 32,
  reason: Infinity,
  returnDate: 32,
  returnCode: 64,
  createdAt: Infinity,
  decidedAt: Infinity,
  swapType: Infinity,
  shiftDate: Infinity,
  shiftLine: Infinity,
  targetSeenAt: Infinity,
};

/** Het venster van de dienstruilen (shared/ruilVenster.ts): de grens van
 *  vandaag, op de Brusselse kalenderdag. Het archief telt het scherm zelf,
 *  met de eerste pagina van GET /api/swaps/archief, pas als Dienstruil
 *  opengaat: zo kost het niet bij elke opstart een extra vraag. */
const vensterGrens = () => ruilVensterGrens(brusselsDay(new Date().toISOString()));

/** De collectie-revisie gaat over het venster: exact de set die GET
 *  /api/swaps aan staf geeft (dezelfde query, niets erover in JS), anders
 *  botst elke lijst-save op een vals 409. */
const vensterRevisie = async () => revisionOf(await getSwapsVenster(vensterGrens()));

export function mountRuilRoutes(app: express.Express) {
  app.get("/api/swaps", authenticate, ruilLijst(vensterGrens));

  app.get("/api/swaps/uitgevoerd", authenticate, requireRole("planner", "admin"), uitgevoerdeDienstwissels);

  app.get("/api/swaps/archief", authenticate, ruilArchief(vensterGrens));

  app.get("/api/swaps/:id", authenticate, ruilDetail);

  app.post("/api/swaps", authenticate, async (req: AuthenticatedRequest, res) => {
    try {
      const newData = req.body;
      if (!Array.isArray(newData)) {
        return res.status(400).json({ error: "Ongeldig formaat: lijst verwacht." });
      }
      // Vorm vóór alles (04-12): elke controle hieronder vergelijkt met
      // String(…) en gaat ervan uit dat een veld tekst is.
      const vormFout = recordVormFout(newData, RUIL_VELD_GRENZEN);
      if (vormFout) return res.status(400).json({ error: vormFout });

      // Elke ruil, voor de regels die over het bord en de exclusiviteit gaan
      // (een oude, doorgevoerde ruil telt daar nog mee). Daarnaast wat de
      // client kreeg (15-10): het venster. "Ontbreekt = verwijderen" geldt
      // alleen daarbinnen: het archief stuurt de client nooit mee, dus een
      // ruil die er ontbreekt is geen verwijdering. Voor staf bepaalt de query
      // van GET /api/swaps WELKE ruilen in het venster zitten, maar de inhoud
      // komt uit dezelfde lezing als de rest van deze handler (previousSwaps):
      // de revisie-check moet gaan over wat hieronder vergeleken en geschreven
      // wordt. Twee losse lezingen lieten een ruil die tussen beide van status
      // wisselde (een collega accepteert, een andere planner keurt goed) door
      // de check glippen en zette hem terug op de oude status (tegenlezing
      // 15-10, ronde 2); nu geeft dat een 409. Voor een chauffeur de regel in
      // JS over zijn eigen ruilen, zoals zijn GET.
      const grens = vensterGrens();
      const stafSave = isStafRol(req.appUser!.role);
      const [previousSwaps, vensterRijen] = await Promise.all([getSwapsData(), stafSave ? getSwapsVenster(grens) : Promise.resolve(null)]);
      const vensterIds = vensterRijen ? new Set(vensterRijen.map((s) => String(s.id))) : null;
      const vensterSwaps = vensterIds
        ? previousSwaps.filter((s) => vensterIds.has(String(s.id)))
        : previousSwaps.filter((s) => ruilInVenster(s, grens));
      // Planner/admin schrijven de hele payload ("ontbreekt = verwijderen"):
      // zonder revisie-check verwijderde een stale save stilletjes een verse
      // aanvraag die intussen binnenkwam. Chauffeur-payloads worden hieronder
      // delta-gereconstrueerd en hebben de check niet nodig.
      if (isStafRol(req.appUser!.role)) {
        { const rp = revisionCheck(req, vensterSwaps); if (rp) return revisionProbleemResponse(res, "De dienstruilen", rp); }
        const swapsRemoved = detectMassDelete(vensterSwaps, newData);
        if (swapsRemoved !== null) return massDeleteResponse(res, swapsRemoved, vensterSwaps.length, "dienstruilen");
      }
      const previousById = new Map(previousSwaps.map((s) => [String(s.id), s]));
      const vensterById = new Map(vensterSwaps.map((s) => [String(s.id), s]));
      const newById = new Map(newData.map((s: any) => [String(s.id), s]));
      const lengteFout = recordLengteFout(newData, previousById, RUIL_VELD_GRENZEN);
      if (lengteFout) return res.status(400).json({ error: lengteFout });
      const swapIdsToDelete: string[] = [];
      const looptAlEenVerzoek = lopendeRuilen(previousSwaps);

      // Wat er werkelijk weggeschreven wordt. Planner/admin schrijven de hele
      // payload (vertrouwde rol); voor een chauffeur bouwen we de set op uit
      // enkel de records die hij/zij legitiem toevoegt of beantwoordt — zo
      // overschrijft een echo van ongewijzigde records nooit een gelijktijdige
      // wijziging van een ander (geen vals 403, geen clobber).
      let recordsToWrite: any[] = newData;

      // Exclusiviteit per dienst geldt ook voor planner/admin-aanvragen —
      // de check zat eerst alleen in de chauffeur-tak.
      if (isStafRol(req.appUser!.role)) {
        for (const next of newData) {
          if (previousById.has(String(next.id))) continue;
          // Alleen echte nieuwe aanvragen ('pending'); andere creatie-statussen
          // worden verderop al met een strengere 403 geweigerd.
          if (String(next.status) !== "pending") continue;
          if (looptAlEenVerzoek(next.shiftId, await getShiftById(String(next.shiftId ?? "")))) {
            return res.status(409).json({ error: LOOPT_AL_FOUT });
          }
        }
      }

      if (!isStafRol(req.appUser!.role)) {
        const selfId = String(req.appUser!.id);
        const wijzigingen = await chauffeurWijzigingen({ selfId, newData, newById, previousById, vensterById, looptAlEenVerzoek });
        if ("fout" in wijzigingen) return res.status(wijzigingen.fout.status).json({ error: wijzigingen.fout.error });
        swapIdsToDelete.push(...wijzigingen.swapIdsToDelete);
        recordsToWrite = wijzigingen.writes;
      }

      // Welke status mag: vier regels, voor elke rol in dezelfde volgorde.
      const statusFout = ruilStatusFout({ req, newData, previousById });
      if (statusFout) return res.status(statusFout.status).json({ error: statusFout.error });

      if (isStafRol(req.appUser!.role)) {
        for (const [id, prev] of vensterById) {
          if (newById.has(String(id))) continue;
          // Doorgevoerde ruilen (approved/completed) zitten in de heropbouw-
          // replay: verwijderen draait níéts terug in de planning, maar laat de
          // wissel bij de eerstvolgende Excel-import wél stil verdwijnen — het
          // rooster springt dan onaangekondigd terug. Alleen een admin mag dat
          // (bewust); een planner draait een ruil terug via status 'cancelled',
          // dan wordt de planning netjes mee teruggedraaid.
          if (req.appUser?.role !== "admin" && (prev.status === "approved" || prev.status === "completed")) {
            return res.status(403).json({ error: "Een doorgevoerde ruil kan niet verwijderd worden. Annuleer hem in plaats daarvan, dan wordt de planning mee teruggedraaid." });
          }
          swapIdsToDelete.push(String(id));
        }
      }

      // Exclusiviteit bij goedkeuren: de aanvrager moet de dienst op dat moment
      // nog écht hebben (zie staleApprovalError). Over recordsToWrite (niet
      // newData): een stale echo die niet weggeschreven wordt mag geen vals 409
      // op een ongerelateerde nieuwe aanvraag veroorzaken.
      // Halve doorvoer herkennen (zie beslisRuilIntern): staat de wissel al in
      // de planning, controleer dan nog of de dienst bij beiden staat.
      // Bij een geldige herhaling wordt alleen de status alsnog opgeslagen.
      //
      // "Goedgekeurd" is hier elke overgang die de wissel in de planning zet
      // (ruilVoertDoor): goedkeuren, en het rechtstreeks afhandelen van een
      // open ruil door een admin. Die tweede weg loopt dezelfde controles af.
      const alDoorgevoerdIds = new Set<string>();
      const wordtGoedgekeurd = (next: any) => ruilVoertDoor(previousById.get(String(next.id))?.status, next.status);
      // Gebruikers, dienstoverzicht en planningscodes voor de bordcontrole:
      // één keer vóór de lus, en alleen als er iets goed te keuren valt. Per
      // ruil blijft dan alleen de matrixrij van zijn dag te lezen.
      const bordVast = recordsToWrite.some(wordtGoedgekeurd) ? await laadBordVast() : undefined;
      for (const next of recordsToWrite) {
        const prev = previousById.get(String(next.id));
        if (!wordtGoedgekeurd(next)) continue;
        if (prev && (await swapToestandInPlanning(prev)) === "doorgevoerd") {
          const dubbelFout = await dubbeleDienstInRijen(prev);
          if (dubbelFout) return res.status(409).json({ error: dubbelFout });
          alDoorgevoerdIds.add(String(next.id));
          continue;
        }
        const stale = await staleApprovalError(next, previousSwaps);
        if (stale) return res.status(409).json({ error: stale });
        // Tussen indienen en goedkeuren kan iemand ziek gemeld zijn — bij het
        // goedkeuren opnieuw toetsen, op de ópgeslagen voorwaarden.
        const afwFout = await ruilAfwezigheidsFout(prev ?? next);
        if (afwFout) return res.status(409).json({ error: afwFout });
        // …en de collega kan intussen een dienst gekregen hebben.
        const dubbelFout = await dubbeleInplanningFout(prev ?? next, { swaps: previousSwaps, vast: bordVast });
        if (dubbelFout) return res.status(409).json({ error: dubbelFout });
      }

      // State-machine: een afgehandelde ruil (geweigerd/geannuleerd/voltooid) kan
      // niet meer van status veranderen — ook niet door een planner via een
      // directe API-call (rejected → approved was zo mogelijk).
      for (const next of recordsToWrite) {
        const prev = previousById.get(String(next.id));
        if (prev && String(next.status) !== String(prev.status) && TERMINAL_SWAP_STATES.has(String(prev.status))) {
          return res.status(409).json({ error: "Deze dienstruil is al afgehandeld en kan niet meer van status veranderen." });
        }
      }

      // De vier controles op een nieuwe aanvraag, voor elke rol.
      const aanvraagFout = await ruilAanvraagFout(recordsToWrite, previousSwaps, previousById);
      if (aanvraagFout) return res.status(aanvraagFout.status).json({ error: aanvraagFout.error });

      // Het record zoals het opgeslagen wordt, met wat de server zelf bepaalt.
      const opslag = await ruilRecordsVoorOpslag({ recordsToWrite, previousById });
      if ("fout" in opslag) return res.status(opslag.fout.status).json({ error: opslag.fout.error });
      const { finalRecords } = opslag;

      // De controles hierboven gebruiken de opgeslagen aanvraag. Alleen bij
      // een nog open aanvraag kan de beheerder in dezelfde beslissing een
      // andere wissel opslaan. Toets dan ook de uiteindelijke chauffeurs en
      // diensten vóór de eerste schrijfactie, zelfs bij "al doorgevoerd".
      for (const next of finalRecords) {
        const prev = previousById.get(String(next.id));
        if (prev?.status !== "pending" || !ruilVoertDoor(prev.status, next.status) || zelfdeWisselInPlanning(prev, next)) continue;
        const dubbelFout = await dubbeleDienstInRijen(next);
        if (dubbelFout) return res.status(409).json({ error: dubbelFout });
      }

      // Rem per aanvrager (04-12): een chauffeur dient per uur een begrensd
      // aantal nieuwe aanvragen in, geteld per record. Elke aanvraag is een
      // mail naar elke admin, een push naar de collega en een logregel die
      // blijft. Hier, na alle controles en vóór de eerste schrijfactie: een
      // aanvraag die om een andere reden geweigerd wordt kost niets, en een
      // weigering hier laat niets half geschreven achter. Antwoorden,
      // intrekken en alles wat de planning doet tellen niet.
      if (!stafSave) {
        for (const n of finalRecords) {
          if (previousById.has(String(n.id))) continue;
          const limiet = await ruilAanvraagRateLimit.toets(req);
          if (!limiet.allowed) return ruilAanvraagRateLimit.weiger(res, limiet.retryAfterSec);
        }
      }

      // --- Schrijven (01-10): niets gaat nog als hele lijst naar de database ---
      //
      // Tot 01-10 ging elk record uit de payload in één onvoorwaardelijke
      // upsert mee, ook wat niet wijzigde: een echo van een verouderde lijst
      // overschreef zo een beslissing die er net tussen kwam, en twee
      // beslissingen die elkaar kruisten eindigden met een status die de
      // planning tegensprak. Nu:
      //  - een bestaand record wordt alleen geschreven als zijn STATUS wisselt,
      //    als compare-and-set op de status die deze handler las;
      //  - een nieuw record is een insert;
      //  - al het andere (ongewijzigde status) wordt niet geschreven.
      //
      // Per statuswissel: eerst de planning, dan de status, dan het log. De
      // planning vóór de status om dezelfde reden als bij PATCH /api/swaps/:id:
      // movePlanningRows filtert op de huidige eigenaar en is dus idempotent,
      // en faalt de doorvoer halverwege, dan is de status nog niet gewijzigd en
      // kan de planner het gewoon opnieuw proberen. Het log meteen erna, zodat
      // een latere fout in dezelfde aanvraag geen geschreven beslissing zonder
      // spoor achterlaat.
      //
      // Een chauffeur raakt de planning hier nooit (01-10): de weigering van de
      // aangezochte collega is ook 'rejected', en las vroeger de planning.
      // Terugdraaien is voor de planning: bij annuleren en afwijzen van een
      // goedgekeurde ruil, en bij afwijzen van een halve doorvoer.
      // 'completed' laat de wissel staan.
      const staf = isStafRol(req.appUser!.role);
      const actorId = String(req.appUser?.id ?? "");
      const usersForLog = await getUsersData();
      const userName = (id: string) => usersForLog.find((u) => String(u.id) === String(id))?.name || `Onbekende gebruiker (${id})`;

      // Gebruikers, dienstoverzicht en planningscodes voor het bord: hoogstens
      // één keer, ook als meer dan één afwijzing het bord nodig heeft.
      let vastLui: Promise<BordVast> | undefined = bordVast ? Promise.resolve(bordVast) : undefined;
      const laadVast = () => (vastLui ??= laadBordVast());

      // Eén statuswissel die niet doorgaat stopt de rest: wat ervóór kwam is
      // volledig geschreven en gelogd, wat erna komt is niet aangeraakt, en
      // het antwoord is nooit "gelukt".
      let afgebroken: RuilFout | null = null;
      for (const next of finalRecords) {
        const prev = previousById.get(String(next.id));
        if (!prev || prev.status === next.status) continue;
        let carry: string | undefined;
        let beweging: PlanningBeweging | null = null;
        if (staf && ruilVoertDoor(prev.status, next.status)) {
          if (alDoorgevoerdIds.has(String(next.id))) {
            carry = "wissel stond al in de planning (herstel na een eerdere halve doorvoer)";
          } else {
            const { r, aangebodenNietGevonden } = await voerRuilDoor(next);
            // Concurrency-vangnet: 0 verplaatste rijen mét dienst-info betekent
            // dat de planning tussen de hercheck en de doorvoer nog wijzigde
            // (bv. een gelijktijdige admin-wissel). Dan NIET half goedkeuren met
            // enkel een logwaarschuwing: weigeren, zodat de planner met verse
            // data opnieuw beoordeelt. De terugdienst is dan niet aangeraakt
            // (voerRuilDoor). r === null (legacy zonder dienst-info) houdt het
            // oude waarschuw-gedrag.
            if (aangebodenNietGevonden) {
              afgebroken = { status: 409, error: "De planning is intussen gewijzigd, de dienst staat niet meer op naam van de aanvrager. Vernieuw de pagina en beoordeel opnieuw." };
              break;
            }
            carry = describeSwapCarry(next, r, "doorgevoerd", await bordBenenVan(next, r));
            beweging = bewegingVan("doorgevoerd", r);
          }
        } else if (staf && (next.status === "cancelled" || next.status === "rejected")) {
          if (prev.status === "approved") {
            const r = await revertSwapFromPlanning(next);
            carry = describeSwapCarry(next, r, "teruggedraaid", await bordBenenVan(next, r));
            beweging = bewegingVan("teruggedraaid", r);
          } else if (next.status === "rejected" && (await swapToestandInPlanning(prev)) === "doorgevoerd") {
            // Afwijzen van een ruil die nooit goedgekeurd raakte maar al in de
            // rijen staat: alleen wat het bord niet zelf zo toont gaat terug.
            ({ carry, beweging } = await draaiHalveDoorvoerTerug(next, { swaps: previousSwaps, vast: await laadVast() }));
          }
        }
        if (!(await schrijfSwapAlsStatus(next, String(prev.status)))) {
          afgebroken = await naVerlorenStatuswissel({ swap: next, beweging, logReq: req });
          break;
        }
        // "Stond al in de planning" is vastgesteld op `prev`; de tekst mag dat
        // alleen overnemen als `next` dezelfde wissel beschrijft.
        await logStatusWissel({ req, prev, next, carry, planning: planningVoorMelding(alDoorgevoerdIds.has(String(next.id)) && zelfdeWisselInPlanning(prev, next), beweging), staf, actorId, usersForLog, userName });
      }
      if (afgebroken) {
        return res.status(afgebroken.status).json({ error: afgebroken.error, ...(afgebroken.currentStatus ? { currentStatus: afgebroken.currentStatus } : {}) });
      }

      // Nieuwe aanvragen: een insert. Bestaat het id intussen al (dezelfde
      // aanvraag twee keer tegelijk verstuurd), dan wordt de bestaande rij
      // niet overschreven.
      const nieuweRecords = finalRecords.filter((n) => !previousById.has(String(n.id)));
      try {
        await voegSwapsToe(nieuweRecords);
      } catch (err: any) {
        if (String(err?.code ?? "") === "23505") {
          return res.status(409).json({ error: "Deze aanvraag bestaat intussen al, de lijst is ververst." });
        }
        throw err;
      }

      // Intrekkingen en verwijderingen: gevalideerd hierboven. alleenPending
      // (chauffeur-pad): de rij gaat alleen weg als ze nog 'pending' is.
      await saveSwapsData([], swapIdsToDelete, { alleenPending: !staf });

      await logVerwijderdeRuilen({ req, swapIdsToDelete, previousById, userName });
      await meldNieuweAanvragen({ req, nieuweRecords, usersForLog, userName });

      // Verse revisie zodat een direct volgende save van dezelfde sessie geen
      // vals 409 krijgt ("gewijzigd door iemand anders" = je eigen save).
      res.setHeader(COLLECTION_REVISION_HEADER, await vensterRevisie());
      res.json({ success: true });
    } catch (err: any) {
      console.error("Dienstruil opslaan is mislukt.", err);
      res.status(500).json({ error: "Dienstruil opslaan is mislukt." });
    }
  });

  // Delta-endpoint voor beslissingen: één record, met optimistic-concurrency
  // via ifStatus. Twee planners die tegelijk beoordelen kunnen elkaars
  // beslissing zo niet meer stilletjes overschrijven (de whole-array-POST kon
  // dat wel): de tweede krijgt een 409 en een verse lijst.
  app.patch("/api/swaps/:id", authenticate, async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id);
      const status = String(req.body?.status ?? "");
      // Verplicht: zonder ifStatus is er géén concurrency-guard en geldt stil
      // last-write-wins — precies het gat dat deze route moest dichten.
      const ifStatus = req.body?.ifStatus ? String(req.body.ifStatus) : null;
      if (!ifStatus) {
        return res.status(400).json({ error: "ifStatus ontbreekt: stuur de status waarop je beslissing gebaseerd is mee." });
      }
      const uit = await beslisRuilIntern({
        id,
        status,
        ifStatus,
        actor: { id: String(req.appUser!.id), name: req.appUser!.name || "Planning", role: req.appUser!.role as "chauffeur" | "planner" | "admin" },
      });
      if ("fout" in uit) {
        return res.status(uit.fout.status).json({ error: uit.fout.error, ...(uit.fout.currentStatus ? { currentStatus: uit.fout.currentStatus } : {}) });
      }

      // Verse collectie-revisie meegeven zodat een volgende array-save van
      // dezelfde client geen vals 409 krijgt na deze delta-wijziging. Alleen
      // voor staf: alleen hun lijst-save kent de revisie-check, en de vraag
      // over het venster hoeft er voor een chauffeur niet bij.
      const stafKijker = isStafRol(req.appUser!.role);
      if (stafKijker) res.setHeader(COLLECTION_REVISION_HEADER, await vensterRevisie());
      // De client voegt dit record lokaal in zonder de lijst opnieuw te halen:
      // het verloop moet dus mee, anders toont het blok per persoon de nieuwe
      // status zonder moment en zonder wie besliste.
      const [metVerloop] = await metRuilRust(await metRuilVerloop([uit.swap], stafKijker), stafKijker, String(req.appUser!.id));
      res.json({ success: true, swap: metVerloop });
    } catch (err: any) {
      console.error("Beslissing opslaan is mislukt", err);
      res.status(500).json({ error: "Beslissing opslaan is mislukt" });
    }
  });

  app.post("/api/admin/shift-swap", authenticate, requireRole("admin"), handmatigeDienstwissel(vensterRevisie));

  app.post("/api/swaps/:id/gezien", authenticate, ruilGezien);

  app.post("/api/swaps/:id/bekeken", authenticate, ruilBekeken);
}
