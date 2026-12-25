import { isMissingTableError } from "./deviceGate.js";
import { SWAP_UITVOERING_ACTIES } from "./helpers.js";
import { getAanwezigheid, getLeaveData, getSwapExecutions, getSwapsData } from "./storage.js";

/**
 * Cijfers van de afgelopen zeven dagen voor het weekoverzicht. Tot 25-09 een
 * aparte maandagmail (/api/cron/week-rapport, vercel.json); sinds de
 * mailtranche een sectie in de weekmail van de digest, zodat er op maandag
 * één mail komt in plaats van twee.
 */
export const weekcijfers = async (): Promise<Array<{ label: string; waarde: string }>> => {
  const sinceIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const nuIso = new Date().toISOString();
  const [sessies, leave, swaps, ruilUitvoeringen] = await Promise.all([
    // Actieve gebruikers uit de aanwezigheid, niet uit de auth-regels: die
    // telden alleen wie zich opnieuw aanmeldde plus één regel per dag per
    // persoon, en telden dus structureel te laag. Ontbreekt de migratie, dan
    // is de telling 0 in plaats van dat de mail uitblijft.
    getAanwezigheid(sinceIso).catch((err) => {
      if (!isMissingTableError(err)) throw err;
      return [];
    }),
    getLeaveData(),
    getSwapsData(),
    // Uitgevoerde wissels uit het activiteitenlog, niet uit `decidedAt`: dat
    // veld wordt door een latere terugdraai overschreven, waardoor een wissel
    // van vorige week deze week meegeteld werd (en omgekeerd).
    getSwapExecutions(sinceIso, nuIso, SWAP_UITVOERING_ACTIES),
  ]);
  const uniekeGebruikers = new Set(sessies.map((s) => s.userId)).size;
  const inWindow = (iso?: string) => Boolean(iso && iso >= sinceIso);
  const verlofBeslist = leave.filter((l) => inWindow(l.decidedAt)).length;
  const verlofNieuw = leave.filter((l) => inWindow(l.createdAt)).length;
  const ruilNieuw = swaps.filter((sw) => inWindow(sw.createdAt)).length;
  const openVerlof = leave.filter((l) => l.status === "pending").length;
  const openRuil = swaps.filter((sw) => sw.status === "pending" || sw.status === "accepted").length;
  return [
    { label: "Actieve gebruikers", waarde: String(uniekeGebruikers) },
    { label: "Verlof", waarde: `${verlofNieuw} nieuw, ${verlofBeslist} beslist, ${openVerlof} open` },
    { label: "Dienstruil", waarde: `${ruilNieuw} nieuw, ${ruilUitvoeringen.length} uitgevoerd, ${openRuil} open` },
  ];
};
