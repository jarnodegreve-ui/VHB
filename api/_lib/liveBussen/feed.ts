import { busCijfers, nummerSleutel, PLAATS_WEG_MS } from "../../../shared/liveBussen.js";
import { isIsoDag } from "../../../shared/rapporten/periode.js";
import { RIT_OUD_MIN } from "./dienst.js";

/**
 * Uit het antwoord van De Lijn (alle bussen van Vlaanderen, ±5 MB) alleen onze
 * eigen bussen halen. Zuiver: geen netwerk, geen klok, geen database. Wat hier
 * niet uitkomt, houdt de server niet bij.
 *
 * De opbouw van de ritcode staat niet in de documentatie van De Lijn. Is ze
 * niet te lezen, dan komt de bus er zonder loop en zonder dienst uit.
 */

/** De letters van onze ritten in de ritcode van De Lijn. */
export const EIGEN_CODE = "VHO";

export type Ritcode = { rit: string; loop: string; code: string };

/** Rit, loop en vervoerder uit een ritcode (`…_<rit>_…-<loop><code><nummer>_…`), of null. */
export const leesRitcode = (tripId: unknown): Ritcode | null => {
  const t = String(tripId ?? "");
  const loop = /-(\d{4})([A-Za-z]{3})\d{4}(?:_|$)/.exec(t);
  const rit = /^[^_]*_(\d+)_/.exec(t);
  return loop && rit ? { rit: rit[1]!, loop: loop[1]!, code: loop[2]!.toUpperCase() } : null;
};

export type FeedBus = {
  bus: string;
  tripId: string | null;
  /** Dienstdag van de rit, 'JJJJ-MM-DD'. */
  dag: string | null;
  code: Ritcode | null;
  lat: number;
  lon: number;
  richting: number | null;
  gemetenMs: number;
  /** Het geplande uur (epoch-ms) en de vertraging aan de halte die nu telt. */
  gepland: number | null;
  vertragingS: number | null;
  /** De rit is nog niet vertrokken: het geplande vertrek aan de eerste halte. */
  wachtTotMs: number | null;
  /** Ook de laatste halte van de rit is voorbij. */
  klaar: boolean;
  /** De Lijn geeft de uren van deze rit alleen op naam van een andere bus: dan
   *  rijdt die de rit, ook als ze zelf geen plaats doorgeeft. */
  vanAndere: boolean;
};

// De feed is van een ander: elk veld kan ontbreken of van een ander soort zijn.
type Los = Record<string, unknown> | null | undefined;
const los = (v: unknown): Los => (v && typeof v === "object" ? (v as Record<string, unknown>) : undefined);
const getal = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const isoDag = (startDate: unknown): string | null => {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(startDate ?? ""));
  const dag = m ? `${m[1]}-${m[2]}-${m[3]}` : null;
  return isIsoDag(dag) ? dag : null;
};
const ritSleutel = (tripId: unknown, startDate: unknown) => `${String(tripId)}|${String(startDate ?? "")}`;

/** Een geschrapte rit, als woord of als het cijfer uit de GTFS-norm. */
const GESCHRAPT = new Set<unknown>(["CANCELED", 3]);

/** Een uur van een ander jaar of een vertraging van dagen is een fout in de
 *  gegevens. Zo'n waarde telt als ontbrekend: ze mag de andere bussen niet raken. */
const DAG_S = 86_400;
const binnen = (n: number | null, rond: number, marge: number): number | null => (n !== null && Math.abs(n - rond) <= marge ? n : null);

type Halte = { nr: number | null; tijd: number; gepland: number | null; vertraging: number | null };

/** De haltes van een rit in volgorde. Bij een halte telt het vertrek; waar de
 *  rit eindigt is er alleen een aankomst. */
const leesHaltes = (update: Los, nuMs: number): Halte[] =>
  (Array.isArray(update?.stopTimeUpdate) ? (update.stopTimeUpdate as unknown[]) : [])
    .flatMap((ruw, i) => {
      const s = los(ruw);
      const moment = [los(s?.departure), los(s?.arrival)].find((m) => binnen(getal(m?.time), nuMs / 1000, 2 * DAG_S) !== null);
      const tijd = getal(moment?.time);
      if (tijd === null) return [];
      const vertraging = binnen(getal(moment?.delay), 0, DAG_S);
      const nr = getal(s?.stopSequence);
      return [{ nr, plek: nr ?? i, tijd: tijd * 1000, vertraging, gepland: vertraging === null ? null : (tijd - vertraging) * 1000 }];
    })
    .sort((a, b) => a.plek - b.plek);

const leesRitstand = (update: Los, nuMs: number): Pick<FeedBus, "gepland" | "vertragingS" | "wachtTotMs" | "klaar"> => {
  const haltes = leesHaltes(update, nuMs);
  // De eerste halte die nog komt, anders de laatste van de rit.
  const nu = haltes.find((h) => h.tijd >= nuMs) ?? haltes.at(-1);
  const eerste = haltes[0];
  const sindsEinde = nu ? nuMs - nu.tijd : 0;
  const wacht = eerste !== undefined && eerste.nr !== null && eerste.nr <= 1 && eerste.tijd > nuMs;
  return {
    gepland: nu?.gepland ?? null,
    // De vertraging van een rit die al een tijd gedaan is, is er geen van nu.
    vertragingS: sindsEinde > RIT_OUD_MIN * 60_000 ? null : nu?.vertraging ?? null,
    wachtTotMs: wacht ? eerste.gepland : null,
    klaar: sindsEinde > 0,
  };
};

export const ritVanDag = (dag: string, loop: string, rit: string): string => `${dag}|${nummerSleutel(loop)}|${nummerSleutel(rit)}`;

/** Onze eigen ritten die De Lijn schrapt, als `ritVanDag`. */
export function geschrapteRitten(antwoord: unknown): Set<string> {
  const entiteiten = los(antwoord)?.entity;
  return new Set((Array.isArray(entiteiten) ? entiteiten : []).flatMap((e) => {
    const trip = los(los(los(e)?.tripUpdate)?.trip);
    if (!GESCHRAPT.has(trip?.scheduleRelationship)) return [];
    const code = leesRitcode(trip?.tripId);
    const dag = isoDag(trip?.startDate);
    return code?.code === EIGEN_CODE && dag ? [ritVanDag(dag, code.loop, code.rit)] : [];
  }));
}

/** Een toestel zonder ontvangst geeft soms 0,0 door. Zo'n plaats is er geen: ze
 *  zou de kaart naar de oceaan laten uitzoomen. Ruim genomen, van Parijs tot
 *  Amsterdam. */
const inDeStreek = (lat: number, lon: number): boolean => lat > 48 && lat < 53 && lon > 1 && lon < 8;

/**
 * De eigen bussen uit de feed. Eigen = het nummer staat in `eigenNummers`
 * (alleen de cijfers tellen), of de rit draagt onze code. Staat een bus er meer
 * dan één keer in, dan wint de nieuwste plaats, en op hetzelfde moment op twee
 * ritten is ze op geen van beide. Een plaats ouder dan `hoogstensMs` telt niet.
 * Gooit als het antwoord de vorm van een feed niet heeft: dat is een storing,
 * geen lege weg.
 */
export function eigenBussen(antwoord: unknown, eigenNummers: ReadonlySet<string>, nuMs: number, hoogstensMs = PLAATS_WEG_MS): FeedBus[] {
  const entiteiten = los(antwoord)?.entity;
  if (!Array.isArray(entiteiten)) throw new Error("onleesbaar antwoord");

  const perBus = new Map<string, FeedBus & { startDate: unknown }>();
  for (const e of entiteiten) {
    const v = los(los(e)?.vehicle);
    const plaats = los(v?.position);
    const bus = busCijfers(los(v?.vehicle)?.id);
    const lat = getal(plaats?.latitude);
    const lon = getal(plaats?.longitude);
    const gemeten = getal(v?.timestamp);
    if (!bus || lat === null || lon === null || gemeten === null || !inDeStreek(lat, lon)) continue;
    const trip = los(v?.trip);
    const code = leesRitcode(trip?.tripId);
    if (!eigenNummers.has(bus) && code?.code !== EIGEN_CODE) continue;
    const gemetenMs = Math.min(gemeten * 1000, nuMs);
    if (nuMs - gemetenMs > hoogstensMs) continue;
    const vorige = perBus.get(bus);
    if (vorige && vorige.gemetenMs === gemetenMs && ritSleutel(vorige.tripId ?? "", vorige.startDate) !== ritSleutel(trip?.tripId ?? "", trip?.startDate)) {
      perBus.set(bus, { ...vorige, tripId: null, startDate: undefined, dag: null, code: null });
      continue;
    }
    if (vorige && vorige.gemetenMs >= gemetenMs) continue;
    const richting = getal(plaats?.bearing);
    perBus.set(bus, {
      bus, lat, lon, gemetenMs, code,
      tripId: trip?.tripId ? String(trip.tripId) : null,
      startDate: trip?.startDate,
      dag: isoDag(trip?.startDate),
      richting: richting === null ? null : ((richting % 360) + 360) % 360,
      gepland: null, vertragingS: null, wachtTotMs: null, klaar: false, vanAndere: false,
    });
  }

  // De tweede ronde kijkt alleen naar de ritten van die bussen: het uur bij de
  // haltes staat in een ander stuk van het antwoord dan de plaats.
  const gezocht = new Set([...perBus.values()].filter((b) => b.tripId).map((b) => ritSleutel(b.tripId, b.startDate)));
  const updates = new Map<string, { update: Los; op: number; bus: string }[]>();
  for (const e of entiteiten) {
    const update = los(los(e)?.tripUpdate);
    const trip = los(update?.trip);
    if (!update || !trip?.tripId || GESCHRAPT.has(trip.scheduleRelationship)) continue;
    const sleutel = ritSleutel(trip.tripId, trip.startDate);
    if (!gezocht.has(sleutel)) continue;
    updates.set(sleutel, [...(updates.get(sleutel) ?? []), { update, op: getal(update.timestamp) ?? 0, bus: busCijfers(los(update.vehicle)?.id) }]);
  }

  return [...perBus.values()].map(({ startDate, ...bus }) => {
    // Hoort het uur bij een ándere bus op dezelfde rit, dan zegt het niets over deze.
    const alle = bus.tripId ? updates.get(ritSleutel(bus.tripId, startDate)) ?? [] : [];
    const eigen = alle.filter((u) => !u.bus || u.bus === bus.bus);
    const nieuwste = eigen.sort((a, b) => b.op - a.op)[0];
    return nieuwste ? { ...bus, ...leesRitstand(nieuwste.update, nuMs) } : { ...bus, vanAndere: alle.length > 0 };
  });
}

/** Een toestel zonder klok zegt 1970 of 1980. Ouder dan een jaar is dus geen uur. */
const GEEN_UUR_MS = 366 * DAG_S * 1000;

/** Van wanneer de jongste plaats van onze bussen is, hoe oud ook, of null als er
 *  geen bus van ons in de feed staat. */
export function jongstePlaats(antwoord: unknown, eigenNummers: ReadonlySet<string>, nuMs: number): number | null {
  const momenten = eigenBussen(antwoord, eigenNummers, nuMs, GEEN_UUR_MS).map((b) => b.gemetenMs);
  return momenten.length > 0 ? Math.max(...momenten) : null;
}
