import type express from "express";
import { createHash } from "node:crypto";

type Clock = () => number;

export type RateLimiter = {
  /** Registreer één hit voor `key`. allowed=false bij overschrijding. */
  check: (key: string) => { allowed: boolean; retryAfterSec: number };
  reset: () => void;
};

/**
 * Eenvoudige in-memory fixed-window rate limiter.
 *
 * BELANGRIJKE NUANCE: op Vercel draait dit PER WARME SERVERLESS-INSTANTIE,
 * niet globaal gedeeld. Het vangt daarmee vooral het meest waarschijnlijke
 * scenario af — één op hol geslagen of vastgelopen client (oneindige
 * fetch-lus) — en niet een gecoördineerde gedistribueerde overbelasting.
 * Voor écht globale limiting is een gedeelde store nodig: die is er nu
 * optioneel (zie createSharedLimiter, Upstash Redis REST). Zonder env-vars
 * blijft dit in-memory gedrag de fallback.
 */
export function createRateLimiter(opts: { windowMs: number; max: number; now?: Clock }): RateLimiter {
  const { windowMs, max } = opts;
  const now = opts.now ?? (() => Date.now());
  const buckets = new Map<string, { count: number; resetAt: number }>();
  let lastPrune = 0;

  const prune = (t: number) => {
    if (t - lastPrune < windowMs) return;
    lastPrune = t;
    for (const [k, b] of buckets) if (b.resetAt <= t) buckets.delete(k);
  };

  return {
    check(key: string) {
      const t = now();
      prune(t);
      const b = buckets.get(key);
      if (!b || b.resetAt <= t) {
        buckets.set(key, { count: 1, resetAt: t + windowMs });
        return { allowed: true, retryAfterSec: 0 };
      }
      if (b.count >= max) {
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((b.resetAt - t) / 1000)) };
      }
      b.count += 1;
      return { allowed: true, retryAfterSec: 0 };
    },
    reset() {
      buckets.clear();
      lastPrune = 0;
    },
  };
}

const num = (v: string | undefined, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
};


// --- Gedeelde (cross-instance) limiter via Upstash Redis REST ---
// Zonder deze store telt elke warme serverless-instantie apart, waardoor de
// effectieve limiet met het aantal instanties meeschaalt (controle-ronde #38).
// Werkt met platte fetch — geen extra dependency. Niet geconfigureerd of
// onbereikbaar? Dan valt de middleware terug op de in-memory limiter: liever
// een ruimere limiet dan een portaal dat plat gaat door een storing bij de
// store.
const SHARED_URL = (process.env.UPSTASH_REDIS_REST_URL || "").replace(/\/$/, "");
const SHARED_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || "";
export const hasSharedStore = () => Boolean(SHARED_URL && SHARED_TOKEN);

// Een geconfigureerde-maar-onbereikbare store is iets anders dan "geen store":
// het eerste is een storing waarbij de globale limiet stil wegvalt. Log dat
// (gethrottled, anders vult één storing de functielogs) en laat de aanroeper
// de fallback strenger zetten.
let lastStoreWarnAt = 0;
let storeDownUntil = 0;
const STORE_DOWN_GRACE_MS = 60_000;
function warnSharedStoreDown(reason: string) {
  storeDownUntil = Date.now() + STORE_DOWN_GRACE_MS;
  if (Date.now() - lastStoreWarnAt < 30_000) return;
  lastStoreWarnAt = Date.now();
  console.error(`[ratelimit] gedeelde store onbereikbaar (${reason}), teruggevallen op de per-instantie-limiter.`);
}
/** True zolang de gedeelde store recent faalde: dan gelden strengere lokale
 *  limieten, zodat het wegvallen van de globale limiet niet de facto een
 *  ruimere limiet oplevert. */
const sharedStoreDegraded = () => hasSharedStore() && Date.now() < storeDownUntil;

/**
 * Eén Upstash-pipeline-aanroep, best-effort: null als de store niet
 * geconfigureerd of onbereikbaar is (zelfde degradatie-logica als de
 * limiter). Gedeeld met de users-cache-epoch (api/_lib/userCache.ts).
 */
export async function sharedPipeline(commands: string[][], timeoutMs = 1500): Promise<Array<{ result?: unknown }> | null> {
  if (!hasSharedStore()) return null;
  try {
    const res = await fetch(`${SHARED_URL}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${SHARED_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      warnSharedStoreDown(`HTTP ${res.status}`);
      return null;
    }
    return (await res.json()) as Array<{ result?: unknown }>;
  } catch (err: any) {
    warnSharedStoreDown(String(err?.name === "TimeoutError" ? "timeout" : err?.message || err));
    return null;
  }
}

/**
 * Fixed-window teller in Redis: INCR + (bij de eerste hit) EXPIRE.
 * Geeft null terug wanneer de store niet geconfigureerd of onbereikbaar is,
 * zodat de aanroeper kan terugvallen.
 */
export async function sharedCheck(
  key: string,
  windowMs: number,
  max: number,
): Promise<{ allowed: boolean; retryAfterSec: number } | null> {
  if (!hasSharedStore()) return null;
  const windowSec = Math.max(1, Math.round(windowMs / 1000));
  // Vensters zijn deterministisch per tijdvak, zodat alle instanties dezelfde
  // sleutel gebruiken zonder onderlinge afstemming.
  const bucket = Math.floor(Date.now() / windowMs);
  const redisKey = `rl:${key}:${bucket}`;
  try {
    const res = await fetch(`${SHARED_URL}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${SHARED_TOKEN}`, "Content-Type": "application/json" },
      // EXPIRE zonder NX: NX vereist Redis ≥ 7 en faalde stil op oudere
      // servers — dan kreeg de sleutel nooit een TTL en groeide de store
      // onbegrensd. Per venster is een herhaalde EXPIRE idempotent.
      body: JSON.stringify([["INCR", redisKey], ["EXPIRE", redisKey, String(windowSec)]]),
      // Een trage store mag geen request ophouden.
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) {
      warnSharedStoreDown(`HTTP ${res.status}`);
      return null;
    }
    const data = (await res.json()) as Array<{ result?: unknown }>;
    const count = Number(data?.[0]?.result);
    if (!Number.isFinite(count)) return null;
    const resetAt = (bucket + 1) * windowMs;
    return {
      allowed: count <= max,
      retryAfterSec: Math.max(1, Math.ceil((resetAt - Date.now()) / 1000)),
    };
  } catch (err: any) {
    warnSharedStoreDown(String(err?.name === "TimeoutError" ? "timeout" : err?.message || err));
    return null; // netwerkfout/timeout → fallback
  }
}

// --- Eén Upstash-trip per request (ronde 3, 19-09) ---
// De globale middleware deed twee REST-calls na elkaar (token-sleutel, dan de
// IP-backstop) en de users-cache daarbovenop een derde voor de epoch. Elke
// trip is een volledige HTTPS-roundtrip naar de store; sinds de functie in
// dub1 draait en de store (vermoedelijk) in de VS staat, is dat de duurste
// post vóór de handler. Alles wat de middleware van de store nodig heeft gaat
// daarom in ÉÉN pipeline: INCR+EXPIRE per teller, plus een GET van de
// users-cache-epoch die userCache.ts daarna zonder eigen call kan overnemen.
export const USERS_EPOCH_KEY = "users-cache:epoch";
let epochWaarneming: { waarde: number; at: number } | null = null;
/** Laatste epoch-waarde die de limiter in zijn pipeline meekreeg (null =
 *  nog nooit gezien, bv. zonder store of buiten /api). `at` = Date.now() op
 *  het moment van ontvangst; de afnemer beslist zelf of dat vers genoeg is. */
export const laatsteEpochWaarneming = (): { waarde: number; at: number } | null => epochWaarneming;
/** Voor tests. */
export const resetEpochWaarneming = () => { epochWaarneming = null; };

type Uitslag = { allowed: boolean; retryAfterSec: number };
const redisSleutel = (key: string, bucket: number) => `rl:${key}:${bucket}`;

/**
 * Meerdere fixed-window tellers in één pipeline-aanroep (zelfde sleutel- en
 * venstervorm als sharedCheck). null = store niet geconfigureerd, onbereikbaar
 * of een onleesbaar antwoord, zodat de aanroeper net als vroeger terugvalt op
 * de in-memory limiters. Geeft de uitslagen in de volgorde van `tellers`.
 */
export async function sharedCheckSamen(
  tellers: Array<{ key: string; max: number }>,
  windowMs: number,
): Promise<Uitslag[] | null> {
  if (!hasSharedStore()) return null;
  const windowSec = String(Math.max(1, Math.round(windowMs / 1000)));
  const bucket = Math.floor(Date.now() / windowMs);
  const commands: string[][] = [];
  for (const t of tellers) {
    const k = redisSleutel(t.key, bucket);
    // EXPIRE zonder NX, zie sharedCheck.
    commands.push(["INCR", k], ["EXPIRE", k, windowSec]);
  }
  commands.push(["GET", USERS_EPOCH_KEY]);
  const data = await sharedPipeline(commands, 1500);
  if (!data) return null;
  const uitslagen: Uitslag[] = [];
  const resetAt = (bucket + 1) * windowMs;
  for (let i = 0; i < tellers.length; i++) {
    const count = Number(data[i * 2]?.result);
    if (!Number.isFinite(count)) return null;
    uitslagen.push({
      allowed: count <= tellers[i]!.max,
      retryAfterSec: Math.max(1, Math.ceil((resetAt - Date.now()) / 1000)),
    });
  }
  // Epoch: een ontbrekende sleutel (nog nooit verhoogd) telt als 0, net als
  // in userCache. Een foutregel van de store (geen `result`) slaan we over:
  // dan doet de users-cache gewoon zijn eigen check.
  const epochRegel = data[tellers.length * 2];
  if (epochRegel && "result" in epochRegel) {
    const v = Number(epochRegel.result ?? 0);
    if (Number.isFinite(v)) epochWaarneming = { waarde: v, at: Date.now() };
  }
  return uitslagen;
}

/** Eén hit terugdraaien (best-effort). Alleen gebruikt om de IP-backstop niet
 *  te laten meetellen voor een request dat al op zijn eigen limiet sneuvelde. */
async function sharedTelTerug(key: string, windowMs: number): Promise<void> {
  const windowSec = String(Math.max(1, Math.round(windowMs / 1000)));
  const k = redisSleutel(key, Math.floor(Date.now() / windowMs));
  // EXPIRE erbij: mocht het venster net omgeslagen zijn, dan maakt DECR een
  // nieuwe sleutel (-1) aan, en die mag nooit zonder TTL blijven staan.
  await sharedPipeline([["DECR", k], ["EXPIRE", k, windowSec]], 800).catch(() => null);
}

const WINDOW_MS = num(process.env.RATE_LIMIT_WINDOW_MS, 60_000);
// Ruim boven normaal gebruik (boot ~11 calls, realtime-refetches, bulk-acties)
// maar ver onder een tollende lus. Configureerbaar via env.
const AUTHED_MAX = num(process.env.RATE_LIMIT_MAX, 300);
const ANON_MAX = num(process.env.RATE_LIMIT_ANON_MAX, 60);
// Backstop per IP over álle verkeer heen: ruim genoeg voor een heel depot
// achter één NAT-IP, maar begrenst een aanvaller die verzonnen bearer-tokens
// roteert om telkens een vers per-token-budget te krijgen.
const IP_GUARD_MAX = num(process.env.RATE_LIMIT_IP_MAX, 900);
// Foutrapportage is ongeauthenticeerd bereikbaar — eigen, strakke limiet.
const ERRORS_MAX = num(process.env.RATE_LIMIT_ERRORS_MAX, 10);

const authedLimiter = createRateLimiter({ windowMs: WINDOW_MS, max: AUTHED_MAX });
const anonLimiter = createRateLimiter({ windowMs: WINDOW_MS, max: ANON_MAX });
const ipGuardLimiter = createRateLimiter({ windowMs: WINDOW_MS, max: IP_GUARD_MAX });
const clientErrorLimiter = createRateLimiter({ windowMs: WINDOW_MS, max: ERRORS_MAX });
// Degradatie-varianten: valt de gedeelde store weg, dan telt elke instantie
// weer apart en zou de effectieve limiet met het aantal instanties
// meeschalen. Deze strakkere buckets compenseren dat.
const DEGRADED_FACTOR = 3;
const anonLimiterDegraded = createRateLimiter({ windowMs: WINDOW_MS, max: Math.max(5, Math.floor(ANON_MAX / DEGRADED_FACTOR)) });
const clientErrorLimiterDegraded = createRateLimiter({ windowMs: WINDOW_MS, max: Math.max(2, Math.floor(ERRORS_MAX / DEGRADED_FACTOR)) });

const clientIp = (req: express.Request): string => {
  // x-real-ip wordt door Vercel/de proxy gezet en is niet client-beïnvloedbaar
  // — de voorkeur boven x-forwarded-for, waarvan het LINKSE token door de
  // client te spoofen is (waarmee de anon-/foutlimiet te omzeilen was door de
  // header te roteren). Valt die weg, neem dan het RECHTSE (proxy-toegevoegde)
  // xff-token i.p.v. het linkse.
  // x-vercel-forwarded-for zet Vercel zelf en overschrijft hij altijd; die
  // heeft dus de voorkeur boven x-real-ip (dat op een andere proxy/directe
  // hit wél te spoofen kan zijn — en dan waren álle anon-limieten te
  // omzeilen door de header te roteren).
  const vercel = req.headers["x-vercel-forwarded-for"];
  if (typeof vercel === "string" && vercel.trim().length > 0) {
    return vercel.split(",")[0]!.trim();
  }
  const real = req.headers["x-real-ip"];
  if (typeof real === "string" && real.trim().length > 0) return real.trim();
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.length > 0) {
    const parts = fwd.split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1]!;
  }
  return req.ip || (req.socket && req.socket.remoteAddress) || "unknown";
};

/** Precies dit pad onder /api; elke andere schrijfwijze gaat langs de store. */
const ALLEEN_GEHEUGEN = "/live-bussen";

/**
 * Globale limiter voor /api. Sleutel = het bearer-token wanneer aanwezig
 * (dus per ingelogde gebruiker — géén gedeelde limiet voor het hele
 * bedrijfsnetwerk achter één NAT-IP), anders het client-IP voor
 * niet-geauthenticeerde routes (bv. foutrapportage).
 */
export const rateLimitMiddleware = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
  const auth = req.headers.authorization;
  const ip = clientIp(req);
  const anoniem = !(typeof auth === "string" && auth.startsWith("Bearer "));
  let key: string;
  let sharedKey: string;
  let limiter: RateLimiter;
  if (!anoniem) {
    // Hash het token i.p.v. het ruw als sleutel te bewaren — geen rauwe
    // bearer-tokens in het geheugen, en de sleutel blijft uniek per token.
    const token = (auth as string).slice("Bearer ".length);
    key = `tok:${createHash("sha256").update(token).digest("base64url")}`;
    sharedKey = key;
    limiter = authedLimiter;
  } else {
    key = `ip:${ip}`;
    // In de gedeelde store een EIGEN sleutel voor de anon-limiet. Vroeger was
    // dat dezelfde Redis-sleutel als de IP-backstop hieronder (`ip:X`): een
    // anoniem request werd daardoor twee keer geteld (anon-limiet effectief
    // gehalveerd) en al het ingelogde verkeer achter hetzelfde NAT-IP at mee
    // van het anon-budget. In-memory waren het altijd al twee aparte tellers;
    // de store volgt dat nu.
    sharedKey = `anon:${ip}`;
    limiter = sharedStoreDegraded() ? anonLimiterDegraded : anonLimiter;
  }
  const max = limiter === authedLimiter ? AUTHED_MAX : ANON_MAX;
  // Het token wordt hier niet gevalideerd (dat doet `authenticate` later),
  // dus een verzonnen Bearer mag niet volstaan om aan elke IP-limiet te
  // ontsnappen: de ruime IP-backstop telt altijd mee.
  const guardKey = `ip:${ip}`;

  // Gedeelde store eerst, beide tellers (+ de users-epoch) in één trip;
  // null = niet geconfigureerd of storing → in-memory, exact zoals voorheen.
  // Live voertuigen vraagt drie keer per minuut zolang iemand kijkt: dat telt
  // alleen in het geheugen, anders gaat de store over haar gratis grens.
  const samen = req.path === ALLEEN_GEHEUGEN
    ? null
    : await sharedCheckSamen([{ key: sharedKey, max }, { key: guardKey, max: IP_GUARD_MAX }], WINDOW_MS);
  let eigen: Uitslag;
  let guard: Uitslag | null;
  if (samen) {
    eigen = samen[0]!;
    guard = samen[1]!;
    // Vroeger telde de backstop alleen mee voor requests die hun eigen limiet
    // haalden. Dat moet zo blijven: anders duwt één tollende client (al lang
    // geblokkeerd op zijn token) het hele depot achter hetzelfde NAT-IP over
    // de IP-limiet. De pipeline telt vooraf, dus hier terugdraaien. Alleen op
    // het 429-pad, waar een extra trip niemand hindert.
    if (!eigen.allowed) await sharedTelTerug(guardKey, WINDOW_MS);
  } else {
    eigen = limiter.check(key);
    guard = eigen.allowed ? ipGuardLimiter.check(guardKey) : null;
  }
  if (!eigen.allowed) {
    res.setHeader("Retry-After", String(eigen.retryAfterSec));
    return res.status(429).json({ error: "Te veel verzoeken in korte tijd. Probeer het zo dadelijk opnieuw." });
  }
  if (guard && !guard.allowed) {
    res.setHeader("Retry-After", String(guard.retryAfterSec));
    return res.status(429).json({ error: "Te veel verzoeken in korte tijd. Probeer het zo dadelijk opnieuw." });
  }
  next();
};

/**
 * Extra strakke limiet voor de ongeauthenticeerde foutrapportage-route:
 * één kapotte (of kwaadwillende) client mag de client_errors-tabel en de
 * digest-mail niet vol spammen.
 */
export const clientErrorRateLimit = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
  // Juist híer telt de gedeelde store het meest: deze route is
  // ongeauthenticeerd, dus de limiet moet over alle instanties heen gelden.
  const errKey = `err:${clientIp(req)}`;
  const { allowed, retryAfterSec } =
    (await sharedCheck(errKey, WINDOW_MS, ERRORS_MAX)) ??
    (sharedStoreDegraded() ? clientErrorLimiterDegraded : clientErrorLimiter).check(`ip:${clientIp(req)}`);
  if (!allowed) {
    res.setHeader("Retry-After", String(retryAfterSec));
    return res.status(429).json({ error: "Te veel foutmeldingen in korte tijd." });
  }
  next();
};

/**
 * Per-actie limiet voor gevoelige, laagfrequente endpoints (nieuw toestel
 * registreren, bedrijfsbreed noodbericht). Die horen een handvol keer per uur
 * voor te komen, niet honderden keren per minuut binnen de globale authed-
 * limiet. Sleutel = de ingelogde gebruiker (`req.appUser`, gezet door
 * `authenticate` — plaats de middleware dus ná authenticate), met het IP als
 * terugval. Registreert zijn in-memory teller voor resetAllRateLimiters.
 */
const ACTION_WINDOW_MS = num(process.env.RATE_LIMIT_ACTION_WINDOW_MS, 3_600_000); // 1 uur
const actionLimiters: RateLimiter[] = [];
const ACTIE_GEWEIGERD = "Te veel opeenvolgende verzoeken. Probeer het straks opnieuw.";
/** Het middleware, plus `toets(req)` voor een handler die de limiet pas na
 *  een eigen controle wil aanspreken (één Upstash-trip, alleen als het moet). */
export type ActieLimiet = ((req: express.Request, res: express.Response, next: express.NextFunction) => Promise<void>) & {
  toets: (req: express.Request) => Promise<{ allowed: boolean; retryAfterSec: number }>;
  weiger: (res: express.Response, retryAfterSec: number) => express.Response;
};
export function createActionRateLimit(name: string, max: number): ActieLimiet {
  const local = createRateLimiter({ windowMs: ACTION_WINDOW_MS, max });
  actionLimiters.push(local);
  const toets = async (req: express.Request) => {
    const appUser = (req as any).appUser;
    const who = appUser?.id ? `u:${appUser.id}` : `ip:${clientIp(req)}`;
    const key = `act:${name}:${who}`;
    return (await sharedCheck(key, ACTION_WINDOW_MS, max)) ?? local.check(key);
  };
  const weiger = (res: express.Response, retryAfterSec: number) => {
    res.setHeader("Retry-After", String(retryAfterSec));
    return res.status(429).json({ error: ACTIE_GEWEIGERD });
  };
  const middleware = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const { allowed, retryAfterSec } = await toets(req);
    if (!allowed) {
      weiger(res, retryAfterSec);
      return;
    }
    next();
  };
  return Object.assign(middleware, { toets, weiger });
}

// Nieuw toestel registreren: ruim voor een normale gebruiker (meerdere
// telefoons/tablets), streng genoeg tegen token-rotatie-flood. Niet als
// middleware op de route (dat kostte bij élke app-start een tweede
// Upstash-trip voor een bekend token), maar via `toets` in de handler,
// alleen op het pad van een nieuw token.
export const deviceRegisterRateLimit = createActionRateLimit("device-register", num(process.env.RATE_LIMIT_DEVICE_MAX, 12));
// Bedrijfsbreed noodbericht (mail + push naar de hele ploeg): een paar per uur.
export const urgentEmailRateLimit = createActionRateLimit("urgent-email", num(process.env.RATE_LIMIT_URGENT_MAX, 6));
// Zelf een mail sturen (admin, PR 5): een echte verzending gaat naar
// tientallen mailboxen; tien per venster is ruim voor een mens, te weinig
// voor een gekaapte sessie die de SMTP als relay wil gebruiken.
export const eigenMailRateLimit = createActionRateLimit("eigen-mail", num(process.env.RATE_LIMIT_EIGEN_MAIL_MAX, 10));
export const omleidingMailRateLimit = createActionRateLimit("omleiding-mail", num(process.env.RATE_LIMIT_EIGEN_MAIL_MAX, 10));
// Uitnodigen (admin, 30-09): voorbeeld en versturen tellen allebei, en een
// admin nodigt vaak één persoon tegelijk uit vanuit het rijmenu; de
// ontvangers zijn altijd eigen accounts, dus geen relay-risico zoals bij de
// eigen mail.
export const uitnodigenRateLimit = createActionRateLimit("uitnodigen", num(process.env.RATE_LIMIT_UITNODIGEN_MAX, 60));
// Een uitnodiging openen (publiek, sleutel = IP): raden heeft geen zin (een
// geheim van 24 bytes), dit remt alleen wie de Auth-API wil laten draaien.
// Ruim, want chauffeurs op de wifi van het depot delen één IP.
export const uitnodigingOpenenRateLimit = createActionRateLimit("uitnodiging-openen", num(process.env.RATE_LIMIT_UITNODIGING_OPENEN_MAX, 60));

// Een nieuwe ruilaanvraag van een chauffeur (04-12): elke aanvraag is een mail
// naar elke admin, een push naar de collega en een logregel die blijft staan.
// Geteld per nieuw record, via `toets` in de handler en pas na alle controles
// (een geweigerde aanvraag kost niets). Ruim voor wie een week vrij wil ruilen
// (vijf diensten, na een weigering een tweede en derde collega); antwoorden,
// intrekken en alles wat de planning doet tellen niet.
export const ruilAanvraagRateLimit = createActionRateLimit("ruil-aanvraag", num(process.env.RATE_LIMIT_RUIL_AANVRAAG_MAX, 15));
// Een defect melden als chauffeur (04-12): elke melding is een push naar alle
// techniekers, bij "voor De Lijn" ook naar de planning. Wie techniek mag
// (technieker, "Ook technieker", planner, admin) telt niet mee: de garage
// voert soms een hele ronde na elkaar in.
export const defectMeldenRateLimit = createActionRateLimit("defect-melden", num(process.env.RATE_LIMIT_DEFECT_MELDEN_MAX, 15));

// Een foto bij een defect bewaren (30-12): twee bestanden naar Storage per
// keer. Voor iedereen, ook techniek en staf, en opnieuw proberen telt mee; de
// route toetst pas nadat ze weet dat de melding van de vrager is.
export const defectFotoRateLimit = createActionRateLimit("defect-foto", num(process.env.RATE_LIMIT_DEFECT_FOTO_MAX, 30));

/** Voor tests: wis alle telstanden zodat testvolgorde geen 429 veroorzaakt. */
export const resetAllRateLimiters = () => {
  authedLimiter.reset();
  anonLimiter.reset();
  ipGuardLimiter.reset();
  clientErrorLimiter.reset();
  for (const l of actionLimiters) l.reset();
};
