/**
 * Overzicht van de twee-stapsverificatie van planners en admins (05-12).
 *
 * Een twee-stapsverificatie inschrijven loopt van de browser naar Supabase
 * Auth, niet langs de API. Deze stap leest daarom zelf, vanuit de cron: per
 * actief account van een planner of admin de bevestigde factoren, vergeleken
 * met de laatst gekende stand in app_settings. Komt er een factor bij, dan
 * krijgen de admins een mail en het account een regel in zijn logboek. De
 * eerste lezing legt alleen de stand vast.
 *
 * Afspraken:
 *  - de mailsoort staat altijd aan (shared/schemas/mail.ts) en gaat naar
 *    ALERT_EMAIL en naar elke actieve admin met een adres;
 *  - mislukt de verzending, dan schuift de stand niet op en probeert de
 *    volgende ronde opnieuw;
 *  - het weekoverzicht leest dezelfde stand: wie een twee-stapsverificatie
 *    heeft en wie niet.
 */
import { supabaseAdmin } from "./db.js";
import { sendEmail } from "./email.js";
import { isActieveStaf } from "./helpers.js";
import { bouwTweedeStapMail } from "./mailTeksten.js";
import { getAppSetting, getUsersData, logSysteemRegel, setAppSetting } from "./storage.js";
import type { AppUserIntern } from "./types.js";

export const TWEEDE_STAP_STAND_KEY = "tweede_stap_stand";
/** Zonder wijziging wordt de stand hoogstens zo vaak herschreven: het moment
 *  erin zegt het weekoverzicht alleen of de bewaking nog loopt. */
const STAND_VERVERS_MS = 60 * 60 * 1000;
/** Ouder dan dit leest het weekoverzicht de stand niet meer als waarheid. */
const STAND_GELDIG_MS = 24 * 60 * 60 * 1000;
/** Zoveel accounts leest één ronde tegelijk bij Supabase Auth. */
const TEGELIJK = 8;

/** Tussentijden van één ronde: de cron geeft ze door aan de `[traag]`-regel
 *  (api/_lib/serverTiming.ts), zodat een trage ronde zegt welke stap het was. */
export type TweedeStapOpties = { stap?: (naam: "gebruikers" | "factoren") => void };

export type TweedeStapStand = {
  versie: 1;
  /** Moment van de laatste geschreven lezing (ISO). */
  bijgewerkt: string;
  /** Per portaalaccount: de aanmelding erachter en haar bevestigde factoren.
   *  `factoren: null` = bij het vastleggen niet te lezen; de eerste lezing
   *  die wel slaagt vult ze in zonder melding. */
  accounts: Record<string, { authId: string; factoren: string[] | null }>;
};

/** Eén account zoals de cron het deze ronde las; `factoren: null` = de lezing
 *  mislukte, en dan zegt deze ronde niets over dat account. */
export type TweedeStapLezing = {
  id: string;
  naam: string;
  rol: string;
  authId: string;
  factoren: Array<{ id: string; bevestigdOp: string | null }> | null;
};

export type NieuweTweedeStap = {
  id: string;
  naam: string;
  rol: string;
  /** Moment van de jongste nieuwe factor (ISO), als Supabase het gaf. */
  bevestigdOp: string | null;
  /** Het account had in de vorige stand nog geen bevestigde factor. */
  eerste: boolean;
};

/** De stand uit app_settings, of null als er geen (leesbare) stand is. */
export const leesTweedeStapStand = (ruw: unknown): TweedeStapStand | null => {
  if (!ruw || typeof ruw !== "object") return null;
  const r = ruw as Partial<TweedeStapStand>;
  if (r.versie !== 1 || typeof r.bijgewerkt !== "string" || !r.accounts || typeof r.accounts !== "object" || Array.isArray(r.accounts)) return null;
  const accounts: TweedeStapStand["accounts"] = {};
  for (const [id, a] of Object.entries(r.accounts)) {
    if (!a || typeof a.authId !== "string" || !(a.factoren === null || Array.isArray(a.factoren))) return null;
    accounts[id] = { authId: a.authId, factoren: a.factoren === null ? null : a.factoren.map(String) };
  }
  return { versie: 1, bijgewerkt: r.bijgewerkt, accounts };
};

/**
 * Puur: de nieuwe stand en wat er sinds de vorige bij kwam.
 *  - geen vorige stand = eerste lezing: alles vastleggen, niets melden. Een
 *    account dat dan niet te lezen is, krijgt `factoren: null`; zijn eerste
 *    geslaagde lezing vult ze in, ook zonder melding (wat er al stond is
 *    geen nieuwe inschrijving);
 *  - daarna houdt een account zonder geslaagde lezing zijn vorige regel;
 *  - een account dat deze ronde niet gelezen is (gepauzeerd, geen planner of
 *    admin meer) houdt zijn regel zolang het bestaat: komt het terug met
 *    dezelfde factor, dan is dat geen nieuwe inschrijving;
 *  - een account dat de stand nog niet kent is er sinds de vorige lezing bij
 *    gekomen: elke factor erop is nieuw;
 *  - hangt er een andere aanmelding achter het account, dan is elke factor
 *    nieuw.
 */
export const vergelijkTweedeStap = (
  vorige: TweedeStapStand | null,
  lezingen: TweedeStapLezing[],
  bestaandeIds: ReadonlySet<string>,
  nuIso: string,
): { stand: TweedeStapStand; nieuw: NieuweTweedeStap[] } => {
  const accounts: TweedeStapStand["accounts"] = {};
  for (const [id, a] of Object.entries(vorige?.accounts ?? {})) {
    if (bestaandeIds.has(id)) accounts[id] = a;
  }
  const nieuw: NieuweTweedeStap[] = [];
  for (const l of lezingen) {
    if (!l.factoren) {
      if (!vorige) accounts[l.id] = { authId: l.authId, factoren: null };
      continue;
    }
    const oud = vorige?.accounts[l.id];
    const zelfdeAanmelding = Boolean(oud) && oud!.authId === l.authId;
    // Vastgelegd zonder lezing: nu invullen, niets melden.
    const nogNietGelezen = zelfdeAanmelding && oud!.factoren === null;
    if (vorige && !nogNietGelezen) {
      const bekend = new Set(zelfdeAanmelding ? oud!.factoren ?? [] : []);
      const erbij = l.factoren.filter((f) => !bekend.has(f.id));
      if (erbij.length > 0) {
        const momenten = erbij.map((f) => f.bevestigdOp).filter((m): m is string => Boolean(m)).sort();
        nieuw.push({ id: l.id, naam: l.naam, rol: l.rol, bevestigdOp: momenten.at(-1) ?? null, eerste: bekend.size === 0 });
      }
    }
    accounts[l.id] = { authId: l.authId, factoren: l.factoren.map((f) => f.id).sort() };
  }
  return { stand: { versie: 1, bijgewerkt: nuIso, accounts }, nieuw };
};

const zelfdeAccounts = (a: TweedeStapStand["accounts"], b: TweedeStapStand["accounts"]): boolean => {
  const sleutels = Object.keys(a).sort();
  if (sleutels.join("\n") !== Object.keys(b).sort().join("\n")) return false;
  const tekst = (f: string[] | null) => (f === null ? null : f.join("\n"));
  return sleutels.every((id) => a[id]!.authId === b[id]!.authId && tekst(a[id]!.factoren) === tekst(b[id]!.factoren));
};

const ROL_LABEL: Record<string, string> = { admin: "admin", planner: "planner" };

/** Ontvangers van de melding: ALERT_EMAIL en elke actieve admin met een
 *  adres. De vink "systeemmail" geldt hier niet: deze mail staat altijd aan.
 *  Ook de melding bij het verzoek zelf (tweedeStapZonderFactor.ts) gaat naar
 *  deze ontvangers. */
export const meldingOntvangers = (users: AppUserIntern[]): string[] => {
  const uitOmgeving = (process.env.ALERT_EMAIL || "").split(",").map((e) => e.trim()).filter(Boolean);
  const admins = users.filter((u) => u.role === "admin" && u.isActive !== false && u.email).map((u) => String(u.email).trim());
  const gezien = new Set<string>();
  return [...uitOmgeving, ...admins].filter((adres) => {
    const sleutel = adres.toLowerCase();
    if (!adres || gezien.has(sleutel)) return false;
    gezien.add(sleutel);
    return true;
  });
};

export type TweedeStapUitkomst = {
  status: "geen-service-role" | "eerste-stand" | "geen-wijziging" | "gemeld" | "melding-mislukt";
  /** Accounts van planners en admins die deze ronde gelezen zijn. */
  accounts: number;
  /** Accounts waarvan de lezing mislukte. */
  onleesbaar: number;
  /** Accounts met een nieuwe bevestigde factor. */
  nieuw: number;
};

/**
 * Eén ronde van de bewaking. Gooit alleen als de gebruikerslijst of de stand
 * niet te lezen is; een mislukte lezing van één account telt als `onleesbaar`.
 */
export const bewaakTweedeStap = async (opties: TweedeStapOpties = {}): Promise<TweedeStapUitkomst> => {
  const auth = supabaseAdmin;
  if (!auth) return { status: "geen-service-role", accounts: 0, onleesbaar: 0, nieuw: 0 };
  const users = (await getUsersData()) as AppUserIntern[];
  opties.stap?.("gebruikers");
  const staf = users.filter((u) => isActieveStaf(u) && Boolean(u.authId));

  const leesAccount = async (u: AppUserIntern): Promise<TweedeStapLezing> => {
    const basis = { id: String(u.id), naam: String(u.name ?? "Onbekend"), rol: ROL_LABEL[u.role] ?? String(u.role), authId: String(u.authId) };
    try {
      const { data, error } = await auth.auth.admin.mfa.listFactors({ userId: basis.authId });
      if (error) throw error;
      const bevestigd = ((data?.factors ?? []) as Array<{ id: string; status?: string; updated_at?: string; created_at?: string }>)
        .filter((f) => f.status === "verified")
        .map((f) => ({ id: String(f.id), bevestigdOp: f.updated_at ?? f.created_at ?? null }));
      return { ...basis, factoren: bevestigd };
    } catch (err: any) {
      console.error(`[tweede-stap] factoren van account ${basis.id} niet gelezen:`, err?.message ?? err);
      return { ...basis, factoren: null };
    }
  };
  // In groepjes tegelijk (07-12), niet één na één: elke lezing is een eigen
  // aanvraag bij Supabase Auth en deze stap loopt om de vijf minuten mee met
  // de roostermeldingen. De volgorde van de accounts blijft die van de lijst.
  const lezingen: TweedeStapLezing[] = [];
  for (let i = 0; i < staf.length; i += TEGELIJK) {
    lezingen.push(...(await Promise.all(staf.slice(i, i + TEGELIJK).map(leesAccount))));
  }
  const onleesbaar = lezingen.filter((l) => l.factoren === null).length;
  opties.stap?.("factoren");

  const ruw = await getAppSetting(TWEEDE_STAP_STAND_KEY);
  const vorige = leesTweedeStapStand(ruw);
  if (ruw && !vorige) console.warn("[tweede-stap] de bewaarde stand is onleesbaar; deze ronde legt ze opnieuw vast zonder melding.");
  const nu = new Date();
  const { stand, nieuw } = vergelijkTweedeStap(vorige, lezingen, new Set(users.map((u) => String(u.id))), nu.toISOString());
  const uitkomst = { accounts: staf.length, onleesbaar, nieuw: nieuw.length };

  if (!vorige) {
    await setAppSetting(TWEEDE_STAP_STAND_KEY, stand);
    return { status: "eerste-stand", ...uitkomst };
  }

  if (nieuw.length > 0) {
    const ontvangers = meldingOntvangers(users);
    if (ontvangers.length === 0) console.warn("[tweede-stap] nieuwe twee-stapsverificatie, maar geen enkele admin met een adres en geen ALERT_EMAIL: alleen de logregel.");
    const { onderwerp, html, text } = bouwTweedeStapMail({ inschrijvingen: nieuw });
    const verzonden = await sendEmail({ to: ontvangers, subject: onderwerp, text, html, context: "tweede-stap", soort: "tweede-stap" });
    if (!verzonden.ok) {
      // De stand blijft staan: de volgende ronde ziet dezelfde factoren als nieuw.
      console.error("[tweede-stap] melding niet verstuurd; de stand schuift niet op.");
      return { status: "melding-mislukt", ...uitkomst };
    }
    for (const n of nieuw) {
      await logSysteemRegel({
        category: "users",
        action: "Twee-stapsverificatie ingeschreven",
        details: `${n.naam} (${n.rol}): ${n.eerste ? "eerste" : "extra"} twee-stapsverificatie bevestigd.`,
        entity: { type: "user", id: n.id },
      });
    }
    await setAppSetting(TWEEDE_STAP_STAND_KEY, stand);
    return { status: "gemeld", ...uitkomst };
  }

  const verouderd = nu.getTime() - Date.parse(vorige.bijgewerkt) >= STAND_VERVERS_MS;
  // Mislukte elke lezing, dan zegt deze ronde niets: het moment blijft dan
  // staan, zodat het weekoverzicht een bewaking die niets meer leest niet
  // voor een verse stand houdt.
  const ietsGelezen = staf.length === 0 || onleesbaar < staf.length;
  if (!zelfdeAccounts(vorige.accounts, stand.accounts) || (verouderd && ietsGelezen)) {
    await setAppSetting(TWEEDE_STAP_STAND_KEY, ietsGelezen ? stand : { ...stand, bijgewerkt: vorige.bijgewerkt });
  }
  return { status: "geen-wijziging", ...uitkomst };
};

/** Dezelfde ronde als stap van een cron: gooit nooit. Of ze nog loopt, zegt
 *  het moment in de stand (zie tweedeStapCijfer), geen eigen hartslag. */
export const bewaakTweedeStapVeilig = async (opties: TweedeStapOpties = {}): Promise<TweedeStapUitkomst | null> => {
  try {
    return await bewaakTweedeStap(opties);
  } catch (err: any) {
    console.error("[tweede-stap] bewaking mislukt:", err?.message ?? err);
    return null;
  }
};

/**
 * De regel voor het weekoverzicht: hoeveel actieve planners en admins een
 * bevestigde twee-stapsverificatie hebben, en wie niet. Leest de stand van
 * de bewaking; is die er niet of ouder dan een dag, dan zegt de regel dat.
 * Een account zonder gekoppelde aanmelding (nog nooit aangemeld: de koppeling
 * komt er bij de eerste aanmelding, zie findAppUser in middleware.ts) is niet
 * te lezen en staat er bij naam bij.
 */
export const tweedeStapCijfer = (stand: TweedeStapStand | null, users: AppUserIntern[], nuMs: number): { label: string; waarde: string } => {
  const label = "Twee-stapsverificatie";
  if (!stand || !(nuMs - Date.parse(stand.bijgewerkt) < STAND_GELDIG_MS)) return { label, waarde: "niet nagekeken" };
  const staf = users.filter((u) => isActieveStaf(u));
  const zonder: string[] = [];
  const ongekoppeld: string[] = [];
  let onbekend = 0;
  for (const u of staf) {
    const naam = String(u.name ?? "Onbekend");
    const regel = stand.accounts[String(u.id)];
    if (!u.authId) ongekoppeld.push(naam);
    else if (!regel || regel.authId !== u.authId || regel.factoren === null) onbekend += 1;
    else if (regel.factoren.length === 0) zonder.push(naam);
  }
  const met = staf.length - zonder.length - ongekoppeld.length - onbekend;
  return {
    label,
    waarde: `${met} van ${staf.length} planners en admins${zonder.length ? `, niet: ${zonder.join(", ")}` : ""}${ongekoppeld.length ? `, geen gekoppelde aanmelding: ${ongekoppeld.join(", ")}` : ""}${onbekend ? `, ${onbekend} niet nagekeken` : ""}`,
  };
};

/** Zelfde regel, met de stand en de gebruikers zelf gelezen. */
export const leesTweedeStapCijfer = async (): Promise<{ label: string; waarde: string }> => {
  const [ruw, users] = await Promise.all([getAppSetting(TWEEDE_STAP_STAND_KEY), getUsersData()]);
  return tweedeStapCijfer(leesTweedeStapStand(ruw), users as AppUserIntern[], Date.now());
};
