/**
 * De vier controles op een nieuwe dienstruil, voor elke rol en in deze
 * volgorde: de vorm van de terugdag, of de tegenprestatie bestaat en van de
 * collega is, of de collega bij een overname die dag vrij staat, en of niemand
 * van de twee afwezig is. Het adres, POST /api/swaps, staat in ruilRoutes.ts.
 *
 * Elke controle loopt over alle nieuwe ruilen voor de volgende begint. Zijn er
 * twee redenen om te weigeren, dan geldt dus de eerste controle, niet de
 * eerste ruil. Een ruil die er al is, wordt hier niet opnieuw nagekeken. Dit
 * leest alleen.
 *
 * Wat alleen voor een chauffeur geldt, staat in ruilBewaarChauffeur.ts, de
 * status waarmee een nieuwe ruil begint in ruilBewaarRegels.ts, en de vorm van de
 * velden in het adres. Een beslissing over een ruil die er al is, volgt eigen
 * regels (ruilBeslissing.ts en ruilBewaarGoedkeuren.ts).
 */
import { laadBordVast } from "./codeDienst.js";
import { dubbeleInplanningen, laadDagStanden } from "./dubbeleInplanning.js";
import { DAG_DMJ, isTakeoverCode, normalizeSwapType, TAKEOVER_CODES } from "./helpers.js";
import type { RuilFout } from "./ruilDoorvoer.js";
import { ruilAfwezigheidsFout } from "./ruilRegels.js";
import { getPlanningData, getShiftById, getUsersData } from "./storage.js";

/** Waarom een nieuwe ruil in `recordsToWrite` niet kan, of null. De andere twee
 *  zijn alle ruilen zoals ze vóór dit verzoek waren, als lijst en op nummer. */
export const ruilAanvraagFout = async (
  recordsToWrite: any[],
  previousSwaps: any[],
  previousById: ReadonlyMap<string, unknown>,
): Promise<RuilFout | null> => {
  // Datum-shape afdwingen op nieuwe records — rol-onafhankelijk (de check
  // zat eerst alleen in de chauffeur-tak; de motivatie geldt voor élke rol:
  // een kapot formaat maakt de terugruil stil onzichtbaar in rooster/feed).
  for (const next of recordsToWrite) {
    if (previousById.has(String(next.id))) continue;
    if (next.returnDate && !/^\d{4}-\d{2}-\d{2}$/.test(String(next.returnDate))) {
      return { status: 400, error: "Ongeldige terugruil-datum: verwacht JJJJ-MM-DD." };
    }
  }

  // De tegenprestatie moet écht bestaan en van de aangezochte collega zijn.
  // Tot nu toe werd alleen het datumformaat gecontroleerd, terwijl de
  // planning-doorvoer die twee velden rechtstreeks vertaalt naar
  // `update planning set driverId`. Twee gaten die dat openliet:
  //
  //  1) een aanvrager kon een returnDate/returnCode meesturen die naar een
  //     ándere (aantrekkelijkere) dienst van de collega wijst dan de wizard
  //     toonde — twee mensen moeten akkoord gaan, maar de collega ziet in de
  //     UI wat er staat, niet wat er zou gebeuren;
  //  2) staat de collega die dag op twéé verschillende diensten, dan plakt
  //     /api/availability die samen tot "4101/4205". Als returnCode matcht
  //     dat geen enkele rij: de aangeboden dienst verhuisde wél, de
  //     tegenprestatie niet, en de 1-op-1 ruil werd stil een eenzijdige
  //     overname met alleen een waarschuwing in de log.
  //
  // 'vrij' blijft geldig zonder planning-rij: dan geeft de collega een vrije
  // dag en valt er niets te verplaatsen (zie swapHasReturnShift in storage).
  for (const next of recordsToWrite) {
    if (previousById.has(String(next.id))) continue;
    if (normalizeSwapType(next.swapType) === "overname") continue;
    const code = String(next.returnCode ?? "").trim();
    const date = String(next.returnDate ?? "").trim();
    if (!code || !date || code.toLowerCase() === "vrij") continue;
    const targetId = String(next.targetDriverId ?? "");
    const dagShifts = await getPlanningData({ driverId: targetId, monthIso: date.slice(0, 7) });
    const match = dagShifts.some((s: any) => String(s.date) === date && String(s.line).trim() === code);
    if (!match) {
      // Users pas hier ophalen: in het normale geval kost dit niets.
      const naam = (await getUsersData()).find((u: any) => String(u.id) === targetId)?.name ?? "De collega";
      return {
        status: 400,
        error: code.includes("/")
          ? `${naam} rijdt op ${DAG_DMJ(date)} meerdere diensten (${code}). Kies één dienst als tegenprestatie.`
          : `Dienst ${code} staat op ${DAG_DMJ(date)} niet op naam van ${naam}, de planning is intussen gewijzigd. Vernieuw en kies opnieuw.`,
      };
    }
  }

  // Ruil zonder tegenprestatie ('overname'): alleen toegestaan als de
  // collega die dag géén dienst rijdt én in de planning op vrij/bv/tk/ta
  // staat. Rol-onafhankelijk: een dienst doorschuiven naar iemand die rijdt
  // (of ziek is) is voor elke rol onzin, niet enkel voor een chauffeur.
  // Het type zelf is immutable (zie de accepteer-tak in ruilBewaarChauffeur.ts), dus deze
  // check hoeft alleen op nieuwe records.
  {
    const newTakeovers = recordsToWrite.filter(
      (n: any) => !previousById.has(String(n.id)) && normalizeSwapType(n.swapType) === "overname",
    );
    if (newTakeovers.length > 0) {
      // Eén keer vóór de lus: gebruikers, dienstoverzicht en planningscodes.
      const bordVast = await laadBordVast();
      const usersForTakeover = bordVast.users as any[];
      for (const next of newTakeovers) {
        const targetId = String(next.targetDriverId ?? "").trim();
        if (!targetId) {
          return { status: 400, error: "Selecteer een collega aan wie je de dienst wil doorgeven." };
        }
        const offeredShift = await getShiftById(String(next.shiftId ?? ""));
        if (!offeredShift) {
          return { status: 400, error: "De aangeboden dienst bestaat niet (meer)." };
        }
        const date = String(offeredShift.date);
        // Alleen actieve chauffeurs in de naam-index: een gepauzeerd oud
        // account met dezelfde naam liet de sleutel wegvallen, waardoor de
        // overname met "staat niets in de planning" werd geweigerd terwijl
        // /api/availability de collega wél aanbood (controle-ronde 27-08,
        // bevinding 23; zelfde regel als /api/planning-presence). Het bord
        // (berekenCelWaarheid) neemt dezelfde chauffeurs.
        //
        // De cel van het BORD, niet de rauwe matrixcel (controle 29-09): wie
        // via een wissel een schoolrit kreeg, staat in de matrix nog op
        // 'vrij' en kreeg er zo een tweede dienst bij; wie zijn dienst
        // afgaf, staat er nog met die dienst en werd onterecht geweigerd.
        // Zonder de afwezigheden: die toetst ruilAfwezigheidsFout hieronder.
        const { standOp } = await laadDagStanden([date], { swaps: previousSwaps, vast: bordVast });
        const code = standOp(date)?.bord.celVan(targetId)?.code;
        if (!isTakeoverCode(code)) {
          const naam = usersForTakeover.find((u: any) => String(u.id) === targetId)?.name ?? "De collega";
          return {
            status: 409,
            error: code
              ? `${naam} staat op ${DAG_DMJ(date)} ingepland als '${code}'. Ruilen zonder tegenprestatie kan alleen als de collega die dag ${TAKEOVER_CODES.join("/")} staat.`
              : `Voor ${naam} staat er op ${DAG_DMJ(date)} niets in de planning. Ruilen zonder tegenprestatie kan alleen als de collega die dag ${TAKEOVER_CODES.join("/")} staat.`,
          };
        }
        // Dubbelcheck op de planning zelf: de matrix is de bron van de
        // codes, maar een handmatig toegevoegde dienst staat er niet in.
        // Volgens DE regel (api/_lib/dubbeleInplanning.ts), op de stand
        // van die dag die hierboven al gelezen is. Bij het indienen telt
        // élke rij van de collega op die dag, ook een met het nummer van
        // de aangeboden dienst: de uitzondering voor een herhaalde
        // doorvoer hoort bij goedkeuren, niet hier.
        if (dubbeleInplanningen(standOp, [{ driverId: targetId, date, krijgt: offeredShift.line, aanvraag: true }]).length > 0) {
          const naam = usersForTakeover.find((u: any) => String(u.id) === targetId)?.name ?? "De collega";
          return { status: 409, error: `${naam} heeft op ${DAG_DMJ(date)} toch een dienst in de planning staan, ruilen zonder tegenprestatie kan dan niet.` };
        }
      }
    }
  }

  // Afwezigheids-check voor élke nieuwe ruil (1-op-1 én overname): de
  // verlofmodule is sinds de ziek-melden-knop een eigen bron naast de
  // matrix — wie dáár ziek of met verlof gemeld staat, staat in de Excel
  // vaak nog gewoon op 'vrij'. In beide richtingen (collega op de dienstdag,
  // aanvrager op de terugruil-dag) — zie ruilAfwezigheidsFout.
  {
    const nieuweRuilen = recordsToWrite.filter((n: any) => !previousById.has(String(n.id)));
    for (const next of nieuweRuilen) {
      // Een ontbrekende dienst of collega: bij een overname hierboven al
      // geweigerd, bij een chauffeur in ruilBewaarChauffeur.ts. Bij een ruil
      // van staf kan het voorkomen: wat ontbreekt, wordt dan niet nagekeken.
      const offeredShift = await getShiftById(String(next.shiftId ?? ""));
      const fout = await ruilAfwezigheidsFout({ ...next, shiftDate: offeredShift?.date });
      if (fout) return { status: 409, error: fout };
    }
  }

  return null;
};
