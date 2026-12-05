// Alleen het type hier; de bibliotheek zelf wordt lui geladen in
// haalKaart (ronde 3): alleen wie een stack herleidt, betaalt ervoor.
import type { SourceMapConsumer } from "source-map-js";

/**
 * Vertaalt geminifieerde client-stacks ("assets/index-Ab12Cd.js:1:23456")
 * terug naar bronposities ("src/views/DashboardView.tsx:142") voor de
 * foutendigest. De sourcemaps staan naast de bundels op de deploy zelf
 * (vite build.sourcemap) — we fetchen ze on demand en cachen per
 * lambda-instantie. Alles is best-effort: lukt het niet, dan valt de digest
 * gewoon terug op de rauwe melding.
 *
 * Grenzen (04-12). De stack komt van de client, dus wat hij hier in gang zet
 * heeft een vast plafond:
 *  - een bundel heeft één schrijfwijze (zie `canoniekeBundel`), en die is
 *    de sleutel van de cache;
 *  - een kaart telt mee met haar uitgepakte grootte, geteld tijdens het lezen;
 *  - de cache houdt samen hoogstens MAX_CACHE_BYTES aan kaarten vast en
 *    gooit de langst ongebruikte eerst weg;
 *  - kaarten worden één voor één opgehaald, met een korte wachtrij.
 * Gemeten op de kaarten van een eigen build: een ontlede kaart houdt 15 tot
 * 18 keer haar grootte vast (de grootste, 1,3 MB, houdt 24 MB vast), dus het
 * plafond van 8 MB komt neer op ongeveer 145 MB. Alle kaarten van één build
 * zijn samen 5,4 MB: die passen er dus in, en wie alleen naar bestaande
 * bundels van de eigen site verwijst, laat geen kaart twee keer ophalen.
 */

const FRAME_RE = /(https?:\/\/[^\s)]+\/assets\/[^\s):]+\.js):(\d+):(\d+)/g;
/** Per kaart. De grootste kaart van een eigen build is 1,3 MB. */
const MAX_MAP_BYTES = 4 * 1024 * 1024;
/** Voor alle kaarten samen. Niet kleiner dan MAX_MAP_BYTES: een kaart die
 *  gelezen mag worden, past er dan altijd alleen in. */
const MAX_CACHE_BYTES = 8 * 1024 * 1024;
/** Bundels zonder (bruikbare) kaart: alleen de sleutel, dus klein. */
const MAX_MISSERS = 256;
/** Zoveel kaarten mogen op hun beurt wachten; daarboven slaat een frame over. */
const MAX_WACHTENDEN = 4;
/** Na zoveel tijd begint één stack niet meer aan een volgend frame. */
const MAX_DUUR_MS = 10_000;
const FETCH_TIMEOUT_MS = 4000;

/** SSRF-slot: de stack komt van een ongeauthenticeerde client (POST
 *  /api/client-errors) en werd hier server-side gefetcht — zonder deze check
 *  was elke `https://<wat-dan-ook>/assets/x.js:1:1` in een stack een blinde
 *  outbound-fetch-primitive (incl. interne hosts) vanuit de digest-cron.
 *  Alleen onze eigen deploy-hosts, alleen https, en géén redirects volgen
 *  (zelfde regel als api/_lib/ocpi.ts). */
const eigenDeployHost = (jsUrl: string): boolean => {
  try {
    const u = new URL(jsUrl);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (host === "vhbportaal.com" || host === "www.vhbportaal.com") return true;
    // Eigen Vercel-previews; VERCEL_URL dekt de actuele deployment exact.
    const vercelUrl = String(process.env.VERCEL_URL ?? "").toLowerCase();
    if (vercelUrl && host === vercelUrl) return true;
    // Anker op de team-slug (zelfde vorm als de CORS-allowlist): een los
    // `startsWith("vhb-portaal")` liet ook een door een aanvaller zelf
    // gedeployde `vhb-portaal-xyz.vercel.app` passeren — die mist het
    // `-jarnodegreve-uis-projects`-segment en wordt nu geweigerd.
    return /^vhb-[a-z0-9-]+-jarnodegreve-uis-projects\.vercel\.app$/.test(host);
  } catch {
    return false;
  }
};

/** Een bundel van vite: één bestandsnaam recht onder /assets/. */
const BUNDEL_PAD_RE = /^\/assets\/[A-Za-z0-9._-]+\.js$/;

/**
 * De bundel-URL in haar ene schrijfwijze, of null. Een browser schrijft de
 * URL van een script altijd zo in een stack: https, host in kleine letters,
 * geen poort, geen omweg in het pad. Al de rest (`/assets/x/../index.js`,
 * `:443`, een dubbele schuine streep, een query) wijst voor een server
 * hetzelfde bestand aan maar is een andere tekst, en hoort dus niet in een
 * cache die op tekst zoekt: zo'n frame wordt overgeslagen.
 */
const canoniekeBundel = (jsUrl: string): string | null => {
  if (!eigenDeployHost(jsUrl)) return null;
  try {
    const u = new URL(jsUrl);
    if (u.username || u.password || u.port || u.search || u.hash) return null;
    if (!BUNDEL_PAD_RE.test(u.pathname)) return null;
    const canoniek = `https://${u.hostname}${u.pathname}`;
    return canoniek === jsUrl ? canoniek : null;
  } catch {
    return null;
  }
};

// Cache per warme lambda: dezelfde digest-run raakt vaak dezelfde bundel.
// Een Map onthoudt de volgorde van invoegen; een treffer wordt achteraan
// gezet, dus vooraan staat altijd de langst ongebruikte kaart.
const kaarten = new Map<string, { consumer: SourceMapConsumer; bytes: number }>();
let kaartBytes = 0;
const missers = new Set<string>();
const onderweg = new Map<string, Promise<SourceMapConsumer | null>>();

const bewaarKaart = (sleutel: string, consumer: SourceMapConsumer, bytes: number) => {
  const vorige = kaarten.get(sleutel);
  if (vorige) {
    kaarten.delete(sleutel);
    kaartBytes -= vorige.bytes;
  }
  kaarten.set(sleutel, { consumer, bytes });
  kaartBytes += bytes;
  for (const [oud, ingang] of kaarten) {
    if (kaartBytes <= MAX_CACHE_BYTES || oud === sleutel) break;
    kaarten.delete(oud);
    kaartBytes -= ingang.bytes;
  }
};

const onthoudMisser = (sleutel: string) => {
  missers.add(sleutel);
  if (missers.size > MAX_MISSERS) missers.delete(missers.values().next().value as string);
};

// Eén kaart tegelijk: ophalen en ontleden kost tijdelijk een veelvoud van
// de kaart zelf, en dat mag zich niet opstapelen.
let bezig = false;
const wachtrij: Array<() => void> = [];
const opBeurt = async <T>(werk: () => Promise<T>): Promise<T | null> => {
  if (bezig) {
    if (wachtrij.length >= MAX_WACHTENDEN) return null;
    await new Promise<void>((beurt) => wachtrij.push(beurt));
  } else {
    bezig = true;
  }
  try {
    return await werk();
  } finally {
    // De beurt gaat rechtstreeks naar de volgende wachtende; `bezig` valt
    // pas weg als er niemand meer wacht.
    const volgende = wachtrij.shift();
    if (volgende) volgende();
    else bezig = false;
  }
};

/** Leest het antwoord en telt de uitgepakte bytes; boven `max` stopt het
 *  lezen. `Content-Length` telt wat over de lijn gaat (meestal gecomprimeerd)
 *  en dient dus alleen om vroeg te stoppen, nooit als bewijs dat het past. */
const leesBegrensd = async (res: Response, max: number): Promise<{ tekst: string; bytes: number } | null> => {
  const aangekondigd = Number(res.headers.get("content-length") ?? "");
  if (!res.body || (Number.isFinite(aangekondigd) && aangekondigd > max)) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  const lezer = res.body.getReader();
  const stukken: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await lezer.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > max) {
      await lezer.cancel().catch(() => {});
      return null;
    }
    stukken.push(value);
  }
  return { tekst: Buffer.concat(stukken).toString("utf8"), bytes };
};

const haalKaart = async (sleutel: string): Promise<SourceMapConsumer | null> => {
  let consumer: SourceMapConsumer | null = null;
  let bytes = 0;
  try {
    const res = await fetch(`${sleutel}.map`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: "manual" });
    if (res.ok) {
      const gelezen = await leesBegrensd(res, MAX_MAP_BYTES);
      if (gelezen) {
        const mod = await import("source-map-js");
        // CJS-pakket: benoemde export, met `default` als terugval.
        const Consumer = mod.SourceMapConsumer ?? (mod as unknown as { default: typeof mod }).default.SourceMapConsumer;
        consumer = new Consumer(JSON.parse(gelezen.tekst));
        bytes = gelezen.bytes;
      } else {
        console.warn(`[symbolicate] kaart overgeslagen (leeg of groter dan ${MAX_MAP_BYTES} bytes): ${sleutel}.map`);
      }
    } else {
      await res.body?.cancel().catch(() => {});
    }
  } catch {
    // map ontbreekt (oude deploy) of timeout — cache de miss, niet blijven proberen
  }
  if (consumer) bewaarKaart(sleutel, consumer, bytes);
  else onthoudMisser(sleutel);
  return consumer;
};

const loadConsumer = async (sleutel: string): Promise<SourceMapConsumer | null> => {
  const treffer = kaarten.get(sleutel);
  if (treffer) {
    kaarten.delete(sleutel);
    kaarten.set(sleutel, treffer);
    return treffer.consumer;
  }
  if (missers.has(sleutel)) return null;
  // Twee stacks die tegelijk dezelfde kaart nodig hebben, delen één ophaling.
  const lopend = onderweg.get(sleutel);
  if (lopend) return lopend;
  // Een volle wachtrij geeft null zonder iets te onthouden: de volgende
  // stack probeert het gewoon opnieuw.
  const belofte = opBeurt(() => haalKaart(sleutel)).finally(() => onderweg.delete(sleutel));
  onderweg.set(sleutel, belofte);
  return belofte;
};

/** "vite:///src/views/X.tsx" of "../../src/views/X.tsx" → "src/views/X.tsx". */
const cleanSource = (source: string): string => {
  const idx = source.lastIndexOf("src/");
  return idx >= 0 ? source.slice(idx) : source.replace(/^.*:\/\//, "").replace(/^\.\.?\//, "");
};

/**
 * Eerste herleidbare frame uit een stack → "src/bestand.tsx:regel" (+ eventueel
 * functienaam). null als er niets te herleiden valt.
 */
export const symbolicateTopFrame = async (stack: string | undefined | null): Promise<string | null> => {
  if (!stack) return null;
  const frames = [...stack.matchAll(FRAME_RE)].slice(0, 6);
  const uiterlijk = Date.now() + MAX_DUUR_MS;
  for (const m of frames) {
    const [, jsUrl, line, column] = m;
    const sleutel = canoniekeBundel(jsUrl);
    if (!sleutel) continue;
    if (Date.now() > uiterlijk) break;
    const consumer = await loadConsumer(sleutel);
    if (!consumer) continue;
    try {
      const pos = consumer.originalPositionFor({ line: Number(line), column: Number(column) });
      if (pos.source && pos.line) {
        const fn = pos.name ? ` (${pos.name})` : "";
        return `${cleanSource(pos.source)}:${pos.line}${fn}`;
      }
    } catch {
      // corrupte map — probeer het volgende frame
    }
  }
  return null;
};

/** Alleen voor tests: cache leegmaken zodat elke test verse fetches ziet. */
export const clearSymbolicateCache = () => {
  kaarten.clear();
  kaartBytes = 0;
  missers.clear();
  onderweg.clear();
  wachtrij.length = 0;
  bezig = false;
};

/** Alleen voor tests: wat de cache op dit moment vasthoudt. */
export const symbolicateCacheStand = () => ({ kaarten: kaarten.size, bytes: kaartBytes, missers: missers.size, plafond: MAX_CACHE_BYTES });
