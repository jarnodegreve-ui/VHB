import type { Response } from "express";
import crypto from "node:crypto";
import type { AuthenticatedRequest } from "./types.js";
import { sendPushToUsers } from "./push.js";
import { DAG_DMJ, toLookupToken, HANDMATIGE_WISSEL_PREFIX, wisselRedenVoorChauffeur } from "./helpers.js";
import { applySwapToPlanning, revertSwapFromPlanning, getUsersData, logActivity, getShiftsOnDate, saveSwapsData, type SwapCarryResult } from "./storage.js";
import { COLLECTION_REVISION_HEADER, ISO_DAY_RE, viewUrl } from "./collectie.js";
import { describeSwapCarry, ruilAfwezigheidsFout } from "./ruilRegels.js";
import { bordOpDag, dienstOpCel } from "./codeDienst.js";
import { bijBeidenFout, dubbeleInplanningen, kort, onbekendeCodeFout, type DubbeleInplanning, type Ontvangst } from "./dubbeleInplanning.js";
import { naamVoorPlanning } from "./ruilBenen.js";

type Wissel = { requesterId: string; targetDriverId: string; shiftDate: string; shiftLine: string; returnCode?: string };
type Rooster = Awaited<ReturnType<typeof getShiftsOnDate>>;

/**
 * Twee diensten wisselen, de ene na de andere: eerst de aangeboden dienst, dan
 * pas de terugdienst. `voor` is het rooster van die dag zoals de controles het
 * net zagen; een dienst zonder rijen staat alleen op het bord. Verhuist een
 * dienst niet of maar voor een deel, dan gaat terug wat al verhuisde. Er komt
 * dan geen wissel, dus na een herlaad kan het gewoon opnieuw.
 *
 * Staat het rooster daarna niet zoals ervoor, dan is er niets waarmee iemand dit
 * later nog kan terugdraaien. Het antwoord zegt daarom bij wie elke dienst nu
 * staat, en er komt een regel in Activiteit.
 */
const wisselNaElkaar = async (swap: Wissel, voor: Rooster, users: any[], req: AuthenticatedRequest): Promise<SwapCarryResult | { fout: string }> => {
  const aantal = (line: unknown, id: string) => voor.filter((r) => String(r.line) === String(line) && String(r.driverId) === id).length;
  const moet = { aangeboden: aantal(swap.shiftLine, swap.requesterId), terug: aantal(swap.returnCode, swap.targetDriverId) };
  const diensten = [...(moet.aangeboden ? [swap.shiftLine] : []), ...(moet.terug ? [String(swap.returnCode)] : [])];
  const beeld = (rijen: Rooster) => rijen.filter((r) => diensten.includes(String(r.line))).map((r) => `${r.line} ${r.driverId} ${r.endTime}`).sort().join("|");
  const beeldVoor = beeld(voor);
  const been = { aangeboden: { aangeboden: true, terug: false }, terug: { aangeboden: false, terug: true } };
  const naam = (id: string) => naamVoorPlanning(users, id);

  // Hoeveel delen er verhuisden. `null` = een storing: de database kan de
  // verplaatsing uitgevoerd hebben terwijl haar antwoord verloren ging.
  const verplaats = async (welk: "aangeboden" | "terug"): Promise<number | null> => {
    if (!moet[welk]) return 0;
    try {
      const r = await applySwapToPlanning(swap, been[welk]);
      return (welk === "aangeboden" ? r?.offeredMoved : r?.returnMoved) ?? 0;
    } catch (err) {
      console.error(`Handmatige dienstwissel: een dienst verplaatsen (${welk}) mislukte, wat verhuisde gaat terug.`, err);
      return null;
    }
  };
  const heen = await verplaats("aangeboden");
  if (moet.aangeboden && heen === 0) return { fout: "De dienst kon niet verplaatst worden, de planning is intussen gewijzigd. Vernieuw de pagina en probeer opnieuw." };
  const eersteKlaar = heen !== null && heen >= moet.aangeboden;
  const terug = eersteKlaar ? await verplaats("terug") : 0;
  if (eersteKlaar && terug !== null && terug >= moet.terug) return { offeredMoved: heen, returnMoved: terug };

  const teruggezet = async (welk: "aangeboden" | "terug", verwacht: number | null) => {
    try {
      const r = await revertSwapFromPlanning(swap, been[welk]);
      return verwacht === null || (welk === "aangeboden" ? r?.offeredMoved : r?.returnMoved) === verwacht;
    } catch (err) {
      console.error(`Handmatige dienstwissel: de dienst terugzetten (${welk}) mislukte.`, err);
      return false;
    }
  };
  const terugKlaar = terug === 0 || await teruggezet("terug", terug);
  const heenKlaar = heen === 0 || await teruggezet("aangeboden", heen);
  const storing = heen === null || terug === null;
  const [dienst, van, deel] = eersteKlaar ? [swap.returnCode, swap.targetDriverId, terug] : [swap.shiftLine, swap.requesterId, heen];
  const nietGewisseld = { fout: `Dienst ${kort(String(dienst), 20)} van ${naam(van)} kon niet ${deel ? "volledig " : ""}verplaatst worden${storing ? "" : ", de planning is intussen gewijzigd"}. Er is niets gewisseld. Vernieuw de pagina en probeer opnieuw.` };
  // Na een storing zegt het aantal niets: dan beslist het rooster hieronder.
  if (terugKlaar && heenKlaar && !storing) return nietGewisseld;

  const dag = DAG_DMJ(swap.shiftDate);
  let staat: string;
  try {
    const rijen = await getShiftsOnDate(swap.shiftDate);
    // Staat alles zoals ervoor, dan is er niets aan de hand.
    if (beeld(rijen) === beeldVoor) return nietGewisseld;
    const bij = (line: string) => {
      const ids = [...new Set(rijen.filter((r) => String(r.line) === line).map((r) => String(r.driverId)))];
      return kort(ids.map((id) => naamVoorPlanning(users, id, ids.length > 1 ? 18 : 38)).join(" en ") || "niemand", 40);
    };
    staat = `, maar ${diensten.map((line, i) => `dienst ${kort(line, 20)} ${i ? "" : "staat nu "}bij ${bij(line)}`).join(" en ")}`;
  } catch {
    if (terugKlaar && heenKlaar) return nietGewisseld;
    staat = `, en het rooster kon niet rechtgezet worden. Kijk ${diensten.map((line) => `dienst ${kort(line, 20)}`).join(" en ")} na`;
  }
  const fout = `De wissel is niet bewaard${staat}. Zet dat recht met een import van ${dag}.`;
  console.error(`LET OP, handmatige dienstwissel op ${swap.shiftDate}: de planning is maar voor een deel gewisseld en kon niet teruggezet worden.`);
  try {
    await logActivity(req, "swaps", "Planning niet rechtgezet na dienstruil", `LET OP: ${fout}`);
  } catch (err) {
    console.error("Handmatige dienstwissel: ook de logregel over de niet rechtgezette planning mislukte.", err);
  }
  return { fout };
};

/**
 * Een beheerder zet een dienst rechtstreeks over of wisselt twee diensten.
 * De goedgekeurde ruil blijft beschikbaar voor heropbouw, het maandbord en
 * de historiek. De route bewaakt de toegang en levert dezelfde revisie als
 * de andere beslissingen over dienstruilen.
 */
export function handmatigeDienstwissel(vensterRevisie: () => Promise<string>) {
  return async (req: AuthenticatedRequest, res: Response) => {
    try {
      const date = String(req.body?.date ?? "").trim();
      const line = String(req.body?.line ?? "").trim();
      const fromDriverId = String(req.body?.fromDriverId ?? "").trim();
      const toDriverId = String(req.body?.toDriverId ?? "").trim();
      const reason = String(req.body?.reason ?? "").trim();
      // Optioneel (Jarno 14-09): de dienst die de nieuwe chauffeur diezelfde dag
      // al rijdt en die in ruil naar de huidige chauffeur gaat. Zonder
      // returnLine blijft het een overname naar iemand die die dag vrij is.
      const returnLine = String(req.body?.returnLine ?? "").trim();

      if (!ISO_DAY_RE.test(date)) return res.status(400).json({ error: "Ongeldige datum (JJJJ-MM-DD verwacht)." });
      if (!line) return res.status(400).json({ error: "Geen dienstnummer meegegeven." });
      if (!fromDriverId || !toDriverId) return res.status(400).json({ error: "Kies de huidige én de nieuwe chauffeur." });
      if (fromDriverId === toDriverId) return res.status(400).json({ error: "De nieuwe chauffeur is dezelfde als de huidige, er valt niets te wisselen." });
      if (!reason) return res.status(400).json({ error: "Geef een reden op voor de wissel." });
      if (reason.length > 280) return res.status(400).json({ error: "De reden is te lang (maximaal 280 tekens)." });

      const users = await getUsersData();
      const fromUser = users.find((u) => String(u.id) === fromDriverId);
      const toUser = users.find((u) => String(u.id) === toDriverId);
      if (!fromUser) return res.status(400).json({ error: "De huidige chauffeur bestaat niet (meer)." });
      if (!toUser || toUser.isActive === false) return res.status(400).json({ error: "De gekozen chauffeur bestaat niet (meer) of is inactief." });

      // Eigendom: de dienst moet op dit moment écht op naam van de huidige
      // chauffeur staan (zelfde principe als staleApprovalError — tussen openen
      // van het scherm en bevestigen kan de planning gewijzigd zijn).
      //
      // Het bord van die dag (matrixcel met de ruilen en afwezigheden erover)
      // wordt in dezelfde beweging gelezen als de rijen, voor élke wissel
      // (controle 29-09): de ontvanger wordt getoetst tegen wat hij volgens het
      // bord rijdt, ook als de aangeboden dienst een gewone dienst is. De
      // ruilen en het verlof die het bord toch leest, dienen verderop opnieuw.
      const [dayRows, bord] = await Promise.all([getShiftsOnDate(date), bordOpDag(date, users as any[])]);
      // Genormaliseerd vergelijken: de maandplanning-cel stuurt de rúwe
      // Excel-code mee ("R12"), planning.line bevat het canonieke
      // dienstnummer ("r12"). Exact vergelijken liet zulke diensten altijd
      // op 409 stranden.
      const lineToken = toLookupToken(line);
      const ownRows = dayRows.filter((r) => toLookupToken(r.line) === lineToken && String(r.driverId) === fromDriverId);
      // Code-dienst (schoolrit, bureau, garage): bestaat alleen als
      // planningscode, dus zonder rijen in de planning. Daar is het bord de
      // waarheid (api/_lib/codeDienst.ts).
      const aangebodenOpBord = ownRows.length === 0;
      // De schrijfwijze uit de planning (of van het bord) zelf: die gaat de swap
      // in en stuurt de doorvoer (movePlanningRows matcht exact op line).
      let dienstLine = aangebodenOpBord ? "" : String(ownRows[0].line);
      if (aangebodenOpBord) {
        const opCel = bord.isCodeDienst(line) ? dienstOpCel(bord.celVan(fromDriverId), line) : null;
        if (!opCel) {
          // Liggen de rijen van die dienst bij iemand anders, zeg dan bij wie.
          // Nr. 48 (05-11): een ruil naar een chauffeur die daarna uit dienst
          // ging; het bord toonde de gever nog en de planner kreeg alleen
          // "staat niet (meer) op naam van".
          const andere = dayRows.find((r) => toLookupToken(r.line) === lineToken && String(r.driverId) !== fromDriverId);
          if (andere) {
            const houder = users.find((u) => String(u.id) === String(andere.driverId));
            const uitDienst = !houder || houder.isActive === false;
            const naam = houder ? `${houder.name}${houder.isActive === false ? " (uit dienst)" : ""}` : "een verwijderd account";
            const vervolg = uitDienst ? `Draai de wissel in het celdetail van ${fromUser.name} terug, dan kan je opnieuw wisselen.` : "Vernieuw de pagina en probeer opnieuw.";
            return res.status(409).json({ error: `Dienst ${line} op ${DAG_DMJ(date)} staat op naam van ${naam}, niet van ${fromUser.name}. ${vervolg}` });
          }
          return res.status(409).json({ error: `Dienst ${line} op ${DAG_DMJ(date)} staat niet (meer) op naam van ${fromUser.name}, de planning is intussen gewijzigd. Vernieuw de pagina en probeer opnieuw.` });
        }
        dienstLine = opCel;
        if (!bord.staatOpBord(toDriverId)) {
          return res.status(400).json({ error: `${toUser.name} staat niet op het bord van de maandplanning. Dienst ${opCel} kan alleen naar een chauffeur op het bord.` });
        }
      }

      // Planningsconflict: de nieuwe chauffeur rijdt die dag al een dienst.
      // Zonder returnLine is dat een fout (dubbele inplanning); mét returnLine
      // is het juist de bedoeling: beide chauffeurs staan ingepland en wisselen
      // hun diensten 1-op-1 (Jarno 14-09).
      const returnToken = toLookupToken(returnLine);
      const toRows = dayRows.filter((r) => String(r.driverId) === toDriverId);
      let terugLine: string | null = null;
      let terugOpBord = false;
      if (returnLine) {
        if (returnToken === lineToken) return res.status(400).json({ error: "De terugdienst is dezelfde als de dienst die je overzet." });
        const terugRow = toRows.find((r) => toLookupToken(r.line) === returnToken);
        if (terugRow) {
          terugLine = String(terugRow.line);
        } else {
          // Ook de terugdienst kan een code-dienst zijn. Alleen wat de collega
          // die dag zelf rijdt: een dienst onder zijn afwezigheid ruilt hij niet.
          const naarCel = bord.celVan(toDriverId);
          const opCel = bord.isCodeDienst(returnLine) && naarCel?.kind === "service" ? dienstOpCel(naarCel, returnLine) : null;
          if (!opCel) {
            return res.status(409).json({ error: `${toUser.name} rijdt op ${DAG_DMJ(date)} geen dienst ${returnLine} (meer), de planning is intussen gewijzigd. Vernieuw de pagina en probeer opnieuw.` });
          }
          terugLine = opCel;
          terugOpBord = true;
        }
      }

      // DE regel (api/_lib/dubbeleInplanning.ts): wie door deze wissel een
      // dienst krijgt, mag die dag geen andere dienst hebben. Zonder terugdienst
      // is dat de ontvanger. Bij een 1-op-1 zijn het er twee: de ontvanger, die
      // zijn terugdienst in dezelfde beweging afgeeft, en de gever, die de
      // terugdienst krijgt en de aangeboden dienst afgeeft. De gever moet die
      // dag zelf kunnen rijden: op een afwezigheidscel (ziek, verlof) zet je een
      // dienst wég, je haalt er geen bij.
      const ontvangsten: Ontvangst[] = terugLine
        ? [
            { driverId: toDriverId, geverId: fromDriverId, date, krijgt: line, geeftAf: [terugLine, returnLine] },
            { driverId: fromDriverId, geverId: toDriverId, date, krijgt: terugLine, geeftAf: [line, returnLine] },
          ]
        : [{ driverId: toDriverId, geverId: fromDriverId, date, krijgt: line }];
      const conflicten = dubbeleInplanningen(() => ({ rijen: dayRows, bord }), ontvangsten);
      const conflictFout = (c: DubbeleInplanning) => {
        if (c.bijBeiden) return bijBeidenFout(c);
        const naam = c.driverId === fromDriverId ? fromUser.name : toUser.name;
        if (c.bron === "onbekend") return onbekendeCodeFout(naam, c);
        if (c.driverId === fromDriverId) return `${naam} rijdt op ${DAG_DMJ(date)} ook dienst ${c.dienst}, de terugdienst zou een dubbele inplanning geven. Zet die dienst eerst weg.`;
        return terugLine
          ? `${naam} rijdt op ${DAG_DMJ(date)} ook dienst ${c.dienst}, deze wissel zou een dubbele inplanning geven. Zet die dienst eerst weg.`
          : `${naam} rijdt op ${DAG_DMJ(date)} al dienst ${c.dienst}, deze wissel zou een dubbele inplanning geven. Zet die dienst eerst weg, kies iemand anders, of wissel de twee diensten 1-op-1.`;
      };
      // Een dienst in de planning-rijen gaat vóór de afwezigheid, zoals altijd.
      const inRijen = conflicten.find((c) => c.bron === "rijen");
      if (inRijen) return res.status(409).json({ error: conflictFout(inRijen) });

      // Afwezigheid: wie ziek of met verlof gemeld is, krijgt geen dienst
      // toegeschoven (zelfde check als bij het goedkeuren van een ruil). Bij
      // een 1-op-1-wissel geldt dat voor béíde chauffeurs.
      const afwFout = await ruilAfwezigheidsFout(terugLine
        ? { requesterId: fromDriverId, targetDriverId: toDriverId, swapType: "ruil", shiftDate: date, returnDate: date, returnCode: terugLine }
        : { requesterId: fromDriverId, targetDriverId: toDriverId, swapType: "overname", shiftDate: date },
        { leave: bord.leave, users });
      if (afwFout) return res.status(409).json({ error: afwFout });

      // Wat alleen het bord toont, ná de afwezigheid (controle 29-09): een
      // code-dienst (schoolrit, bureau, garage) heeft geen rijen in de planning,
      // en een code die het portaal niet kent evenmin. Zonder deze tweede blik
      // kreeg de ontvanger er stil een dienst bij en schoof het bord zijn
      // schoolrit door naar de gever. Bewust in deze volgorde, zoals bij
      // goedkeuren en toewijzen: wie ziek gemeld is met een schoolrit onder
      // zijn afwezigheid krijgt de melding over zijn afwezigheid.
      if (conflicten[0]) return res.status(409).json({ error: conflictFout(conflicten[0]) });

      // Een openstaande ruilaanvraag op dezelfde dienst zou door deze wissel
      // stale worden (en bij goedkeuring niets meer verplaatsen) — eerst
      // afhandelen. Beide kanten van een 1-op-1 ruil tellen: staat deze dienst
      // als TEGENPRESTATIE in een open ruil, dan verhuist bij goedkeuring wel de
      // aangeboden dienst maar niet de terugruil — de aanvrager levert dan in
      // zonder iets terug te krijgen, en de replay reproduceert die halve staat.
      const allSwaps = bord.swaps;
      const zelfdeDienst = (d?: unknown, l?: unknown) =>
        String(d ?? "") === date && !!String(l ?? "").trim() && toLookupToken(String(l ?? "")) === lineToken;
      const zelfdeTerugDienst = (d?: unknown, l?: unknown) =>
        !!terugLine && String(d ?? "") === date && !!String(l ?? "").trim() && toLookupToken(String(l ?? "")) === returnToken;
      const openSwap = allSwaps.find((s) =>
        (s.status === "pending" || s.status === "accepted") &&
        (zelfdeDienst(s.shiftDate, s.shiftLine) ||
          zelfdeDienst(s.returnDate, s.returnCode) ||
          zelfdeTerugDienst(s.shiftDate, s.shiftLine) ||
          zelfdeTerugDienst(s.returnDate, s.returnCode) ||
          ownRows.some((r) => String(r.id) === String(s.shiftId)) ||
          toRows.some((r) => String(r.id) === String(s.shiftId))));
      if (openSwap) {
        return res.status(409).json({ error: "Voor deze dienst loopt nog een ruilaanvraag. Handel die eerst af (goedkeuren, afwijzen of laten intrekken) en probeer daarna opnieuw." });
      }

      const nu = new Date().toISOString();
      const swap = {
        id: crypto.randomUUID(),
        // Een code-dienst heeft geen planning-rij om naar te verwijzen; de
        // kolom is verplicht, dus een sprekende sleutel in dezelfde vorm.
        shiftId: aangebodenOpBord ? `${date}-${fromDriverId}-${dienstLine}-bord` : String(ownRows[0].id),
        requesterId: fromDriverId,
        targetDriverId: toDriverId,
        status: "approved" as const,
        createdAt: nu,
        decidedAt: nu,
        // 1-op-1 op dezelfde dag = een gewone 'ruil' met de terugdienst op de
        // dienstdag; doorvoer, terugdraaien en replay kennen die vorm al.
        swapType: (terugLine ? "ruil" : "overname") as "ruil" | "overname",
        shiftDate: date,
        shiftLine: dienstLine,
        ...(terugLine ? { returnDate: date, returnCode: terugLine } : {}),
        reason: `${HANDMATIGE_WISSEL_PREFIX}${req.appUser?.name ?? "admin"}, ${reason}`,
      };

      // Doorvoer VÓÓR het opslaan (zelfde volgorde en motivatie als bij het
      // goedkeuren van een ruil): mislukt de verplaatsing, dan bestaat er ook
      // geen swap-record dat de replay later alsnog zou toepassen.
      //
      // Een been dat alleen op het bord leeft verplaatst hier niets: het
      // opgeslagen record is de wissel, het bord legt hem erover.
      let carryResult: SwapCarryResult | null;
      if (terugLine) {
        const uit = await wisselNaElkaar(swap, dayRows, users, req);
        if ("fout" in uit) return res.status(409).json({ error: uit.fout });
        carryResult = uit;
      } else {
        carryResult = await applySwapToPlanning(swap);
        if (!carryResult || (!aangebodenOpBord && carryResult.offeredMoved === 0)) {
          return res.status(409).json({ error: "De dienst kon niet verplaatst worden, de planning is intussen gewijzigd. Vernieuw de pagina en probeer opnieuw." });
        }
      }
      await saveSwapsData([swap], []);

      const carry = describeSwapCarry(swap, carryResult, "doorgevoerd", { aangeboden: aangebodenOpBord, terug: terugOpBord });
      await logActivity(
        req,
        "swaps",
        terugLine ? "Diensten handmatig gewisseld" : "Dienst handmatig overgezet",
        terugLine
          ? `${fromUser.name} ⇄ ${toUser.name} op ${DAG_DMJ(date)}: dienst ${dienstLine} naar ${toUser.name}, dienst ${terugLine} naar ${fromUser.name}. Reden: ${reason}. ${carry}`
          : `${fromUser.name} → ${toUser.name}, dienst ${dienstLine} op ${DAG_DMJ(date)}. Reden: ${reason}. ${carry}`,
        { type: "swap", id: swap.id },
      );

      // Hierboven staat de volledige reden, dit lezen de twee chauffeurs.
      const leest = wisselRedenVoorChauffeur(reason);
      await sendPushToUsers([fromDriverId, toDriverId], {
        title: "Planning aangepast",
        soort: "planning",
        body: terugLine
          ? `Op ${DAG_DMJ(date)} zijn de diensten gewisseld: ${toUser.name} rijdt dienst ${dienstLine}, ${fromUser.name} rijdt dienst ${terugLine}. Reden: ${leest}.`
          : `Dienst ${dienstLine} op ${DAG_DMJ(date)} is overgezet van ${fromUser.name} naar ${toUser.name}. Reden: ${leest}.`,
        url: viewUrl("rooster"),
      });

      // Verse collectie-revisie zodat een volgende array-save van dezelfde
      // client geen vals 409 krijgt (zelfde patroon als PATCH /api/swaps/:id).
      res.setHeader(COLLECTION_REVISION_HEADER, await vensterRevisie());
      res.json({ success: true, swap, carry });
    } catch (err) {
      console.error("Handmatige dienstwissel is mislukt.", err);
      res.status(500).json({ error: "Handmatige dienstwissel is mislukt." });
    }
  };
}
