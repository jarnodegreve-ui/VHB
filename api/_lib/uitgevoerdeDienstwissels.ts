import type { RequestHandler } from "express";
import { regelsVanRuil } from "../../shared/ruilVerloop.js";
import { isHandmatigeWissel, SWAP_UITVOERING_ACTIES } from "./helpers.js";
import { laatsteUitvoeringPerRuil, uitvoeringPeriodeFout, uitvoeringenOpDagen, utcVensterVoor } from "./ruilUitvoeringen.js";
import { getSwapDoorvoerRegels, getSwapExecutions, getSwapHistories, getSwapsByIds, getSwapsOpDienstdag, getUsersData } from "./storage.js";

/**
 * Wekelijks ruiloverzicht voor het klassement (Jarno 18-09): alle wissels die
 * in dat venster écht zijn UITGEVOERD in het portaal, niet de wissels die die
 * week in de planning vielen. "Uitgevoerd" = het moment waarop de wissel in de
 * planning werd doorgevoerd: de goedkeuring door de planning, plus de wissels
 * die de planning zelf handmatig doorvoerde. Die momenten staan alleen in het
 * activiteitenlog, want `decidedAt` op de swap wordt door een latere
 * terugdraai overschreven (en tot 20-09 ook door afhandelen, 'completed').
 *
 * Een wissel die later teruggedraaid werd, staat er bewust wél in (met zijn
 * huidige status): hij ís die week doorgevoerd geweest, en het klassement is
 * een bewijsstuk van wat er gebeurd is.
 *
 * Met `op=dienst` (16-10) kiest de route op de datum van de dienst: elke ruil
 * van een dienst in [van, tot] die ooit doorgevoerd werd, één keer, met zijn
 * laatste doorvoer (ook een teruggedraaide, om dezelfde reden).
 */
export const uitgevoerdeDienstwissels: RequestHandler = async (req, res) => {
  try {
    const van = String(req.query.van ?? "");
    const tot = String(req.query.tot ?? "");
    // `op=dienst` (16-10, Jarno: ruiloverzicht met een vrije periode): kies
    // op de datum van de dienst in plaats van op het moment van doorvoeren.
    const opDienstdag = req.query.op === "dienst";
    // Zelfde grens als de rapporten (366 dagen; was 31, genoeg voor het
    // weekblad): ruil-logregels ruimt de nachtcron nooit op, dus een jaar
    // terugkijken kan. Periode, venster en dagfilter komen uit één kern
    // (api/_lib/ruilUitvoeringen.ts), gedeeld met het rapport Uitgevoerde wissels.
    const periodeFout = uitvoeringPeriodeFout(van, tot);
    if (periodeFout) return res.status(400).json({ error: periodeFout });

    let paren: Array<{ swap: any; regel: any }>;
    let users: any[];
    // Het verloop gaat alleen nog mee op het oude pad (tabbladen van vóór
    // 16-10 tonen het); het blad op dienstdatum toont het niet.
    let verloopPerSwap: Record<string, any[]> = Object.create(null);
    if (opDienstdag) {
      // Elke ruil van een dienst in [van, tot] die ooit doorgevoerd werd, één
      // keer, met zijn laatste doorvoer; wanneer dat was doet er niet toe.
      // Alleen de doorvoerregels gelezen, met een unieke sortering en zonder
      // limiet (tegenlezing 16-10): hier beslissen ze wie erop staat.
      const ruilen = await getSwapsOpDienstdag(van, tot);
      let doorvoer: Record<string, any[]>;
      [users, doorvoer] = await Promise.all([
        getUsersData(),
        getSwapDoorvoerRegels(ruilen.map((s: any) => String(s.id)), SWAP_UITVOERING_ACTIES),
      ]);
      paren = laatsteUitvoeringPerRuil(ruilen, doorvoer, SWAP_UITVOERING_ACTIES);
    } else {
      // Ruim in UTC ophalen en daarna filteren op de Brusselse kalenderdag: dat
      // klopt ook in de weken van de zomer-/wintertijdwissel, zonder offsetwerk.
      const venster = utcVensterVoor(van, tot);
      const logRegels = await getSwapExecutions(venster.vanIso, venster.totIso, SWAP_UITVOERING_ACTIES);
      const uitvoeringen = uitvoeringenOpDagen(logRegels, van, tot);

      const swapIds = [...new Set(uitvoeringen.map((regel) => String(regel.entityId ?? "")).filter(Boolean))];
      let betrokkenSwaps: any[];
      [betrokkenSwaps, users, verloopPerSwap] = await Promise.all([
        getSwapsByIds(swapIds),
        getUsersData(),
        getSwapHistories(swapIds),
      ]);
      // getSwapsByIds levert al publieke records (toPublicSwap), dus geen
      // tweede vertaalslag hier.
      const swapById = new Map(betrokkenSwaps.map((s: any) => [String(s.id), s]));
      // Eén regel per uitvoering, chronologisch: een wissel die deze week eerst
      // doorgevoerd en daarna opnieuw doorgevoerd werd, hoort er twee keer in.
      // Een verwijderde ruil valt weg: het logspoor blijft, het record niet.
      paren = uitvoeringen.flatMap((regel) => {
        const swap = swapById.get(String(regel.entityId ?? ""));
        return swap ? [{ swap, regel }] : [];
      });
    }

    const naamById = new Map(users.map((u: any) => [String(u.id), String(u.name)]));
    const naamVan = (id: unknown) => {
      const sleutel = String(id ?? "");
      if (!sleutel) return "";
      return naamById.get(sleutel) ?? "Onbekend";
    };
    // `regel: null` = doorgevoerde status zonder logregel (laatsteUitvoeringPerRuil):
    // het moment is dan het beslismoment, wie het deed is onbekend.
    const wissels = paren.map(({ swap, regel }) => ({
      swap,
      aanvragerNaam: naamVan(swap.requesterId),
      overnemerNaam: naamVan(swap.targetDriverId),
      uitgevoerdOp: regel ? regel.createdAt : String(swap.decidedAt ?? swap.createdAt ?? ""),
      uitgevoerdDoor: regel ? regel.actorName : "",
      uitgevoerdDoorRol: regel ? regel.actorRole : "",
      handmatig: regel ? regel.action !== "Dienstruil goedgekeurd" : isHandmatigeWissel(swap),
      verloop: regelsVanRuil(verloopPerSwap, String(swap.id)),
    }));

    res.json({ van, tot, wissels });
  } catch (err) {
    console.error("Uitgevoerde dienstwissels laden is mislukt.", err);
    res.status(500).json({ error: "Uitgevoerde dienstwissels laden is mislukt." });
  }
};
