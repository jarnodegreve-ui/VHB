/**
 * Twee-stapsverificatie bij het verzoek zelf (controle-ronde 09-12, nr. 2).
 *
 * Met MFA_STAF=aan laat authenticate (middleware.ts) een planner of admin
 * door op de aal-claim van het token. Deze stap legt bij een verzoek van staf
 * op aal2 de bevestigde factoren van het account ernaast. Heeft het account
 * er op dat moment geen, dan krijgen dezelfde ontvangers als de bewaking in
 * de cron (tweedeStapBewaking.ts: ALERT_EMAIL en de actieve admins) een mail
 * van de soort `tweede-stap`, en krijgt het account een regel in zijn
 * logboek. Het verzoek zelf gaat altijd door: deze stap meldt, ze weigert
 * niets.
 *
 * Afspraken:
 *  - een aanmelding is de sessie uit het token (de claim `session_id`);
 *    zonder die claim tellen de verzoeken van het account als één aanmelding;
 *  - in het geheugen van de instantie staat telkens hoogstens een minuut:
 *    "heeft een bevestigde factor" per account (elke lezing met een factor
 *    begint die minuut opnieuw), "net nagekeken, geen factor" per aanmelding,
 *    en een pauze per account na een fout of een lezing die niet op tijd kwam;
 *  - verzoeken van dezelfde aanmelding die tegelijk binnenkomen delen één
 *    lezing, en alleen het verzoek dat de lezing startte wacht erop, hoogstens
 *    `wachtMs()` (1,5 s). Wat daarna nog loopt (de mail), loopt verder zonder
 *    dat het verzoek erop wacht. Een lezing die na twee minuten nog loopt,
 *    houdt een nieuwe niet meer tegen;
 *  - komt de lezing niet op tijd of geeft ze een fout, dan een waarschuwing in
 *    het log, geen melding, en voor dat account een minuut geen nieuwe
 *    lezing: zo wacht niet elk verzoek van staf de volle tijd zolang Supabase
 *    Auth traag of onbereikbaar is. Een antwoord dat pas na de wachttijd
 *    komt, telt niet voor een melding;
 *  - hoogstens één mail per aanmelding per 24 u, en hoogstens vijf per
 *    account, bijgehouden in app_settings (één sleutel per account). Vóór de
 *    mail schrijft de stap een korte claim (5 min), zodat een andere instantie
 *    die op hetzelfde moment kijkt niet ook mailt. Pas na een geslaagde
 *    verzending telt de mail als verstuurd; mislukt ze, dan volgt de volgende
 *    poging na de claim. Is de stand niet te lezen of de claim niet te
 *    schrijven, dan geen mail.
 *
 * Bekende grenzen: een zeldzame dubbele mail van twee instanties blijft
 * mogelijk; lukt het bijwerken van de stand na de mail niet, dan kan na de
 * claim nog een mail volgen; werk dat na het antwoord nog loopt kan Vercel
 * bevriezen, en dan volgt de volgende poging na de claim; en vlak na een reset
 * door een admin krijgt elke aanmelding die toen openstond één melding (de
 * mail zegt dat het dan zo kan gaan).
 */
import { supabaseAdmin } from "./db.js";
import { maakMailTransport, sendEmail } from "./email.js";
import { bouwTweedeStapZonderFactorMail } from "./mailTeksten.js";
import { getAppSetting, logSysteemRegel, setAppSetting } from "./storage.js";
import { meldingOntvangers } from "./tweedeStapBewaking.js";
import type { AppUserIntern } from "./types.js";
import { getUsersCached } from "./userCache.js";

/** Sleutel in app_settings per portaalaccount. */
export const zonderFactorSleutel = (accountId: string): string => `tweede_stap_zonder_factor:${accountId}`;
/** Zo lang staat "heeft een bevestigde factor" in het geheugen. */
export const FACTOR_GEHEUGEN_MS = 60 * 1000;
/** Zo lang leest een aanmelding die net zonder factor nagekeken is niet opnieuw. */
export const GEEN_FACTOR_GEHEUGEN_MS = 60 * 1000;
/** Na een fout of time-out van de lezing zo lang geen nieuwe lezing. */
export const PAUZE_NA_FOUT_MS = 60 * 1000;
/** Een lezing die langer loopt, houdt een nieuwe voor dezelfde aanmelding niet meer tegen. */
export const BEZIG_MAX_MS = 2 * 60 * 1000;
/** Hoogstens één mail per aanmelding binnen dit venster. */
export const MELD_VENSTER_MS = 24 * 60 * 60 * 1000;
/** Hoogstens zoveel mails per account binnen hetzelfde venster. */
export const MELDINGEN_PER_ACCOUNT = 5;
/** Zo lang geldt de claim van een instantie die de mail verstuurt. */
export const CLAIM_MS = 5 * 60 * 1000;
/** De actie van de logregel op het account. */
export const ZONDER_FACTOR_ACTIE = "Twee-stapsverificatie ontbreekt";
/** De aanmelding van een token zonder bruikbare `session_id`. */
export const ZONDER_SESSIE = "zonder-sessie";

/** Hoe lang een verzoek hoogstens wacht. Instelbaar voor de proeven (zoals
 *  IMPORT_PLAN_BUDGET_MS): het testharnas bootst alleen Date na. */
const wachtMs = (): number => {
  const ingesteld = Number(process.env.TWEEDE_STAP_WACHT_MS);
  return Number.isFinite(ingesteld) && ingesteld > 0 ? ingesteld : 1500;
};

/** De sleutel van een aanmelding in de stand: de sessie zelf als ze er als
 *  een sessie uitziet (letters, cijfers en koppeltekens, hoogstens 100), en
 *  anders één vaste sleutel. Geen liggend streepje, dus nooit `__proto__`. */
export const sessieSleutel = (sessie: unknown): string =>
  typeof sessie === "string" && /^[A-Za-z0-9-]{1,100}$/.test(sessie) ? sessie : ZONDER_SESSIE;

/** Per aanmelding: `gemeldOp` = de verstuurde mail, `bezigSinds` = de claim
 *  van een verzending die loopt (ISO). */
export type SessieMelding = { gemeldOp: string | null; bezigSinds: string | null };
/** Wat app_settings per account bewaart. */
export type ZonderFactorRegel = { versie: 1; sessies: Record<string, SessieMelding> };

const moment = (v: unknown): string | null => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : null);

/** De regel uit app_settings, of null als er geen (leesbare) regel is. Een
 *  aanmelding met een onbruikbare sleutel valt weg, een onleesbaar moment
 *  wordt null. */
export const leesZonderFactorRegel = (ruw: unknown): ZonderFactorRegel | null => {
  if (!ruw || typeof ruw !== "object") return null;
  const r = ruw as { versie?: unknown; sessies?: unknown };
  if (r.versie !== 1) return null;
  const bron = r.sessies && typeof r.sessies === "object" && !Array.isArray(r.sessies) ? (r.sessies as Record<string, unknown>) : {};
  const sessies: Array<[string, SessieMelding]> = [];
  for (const sleutel of Object.keys(bron)) {
    if (sessieSleutel(sleutel) !== sleutel) continue;
    const m = bron[sleutel];
    const v = m && typeof m === "object" ? (m as { gemeldOp?: unknown; bezigSinds?: unknown }) : {};
    sessies.push([sleutel, { gemeldOp: moment(v.gemeldOp), bezigSinds: moment(v.bezigSinds) }]);
  }
  return { versie: 1, sessies: Object.fromEntries(sessies) };
};

/** Ligt het moment binnen het venster rond nu? Een paar seconden in de
 *  toekomst telt (klokverschil tussen instanties), ver in de toekomst niet
 *  (dan klopt het niet). */
const binnenVenster = (iso: string | null, venster: number, nuMs: number): boolean =>
  iso !== null && Math.abs(nuMs - Date.parse(iso)) < venster;
/** Telt de melding van een aanmelding nog: verstuurd binnen 24 u, of een
 *  claim van minder dan 5 min. */
const telt = (m: SessieMelding, nuMs: number): boolean =>
  binnenVenster(m.gemeldOp, MELD_VENSTER_MS, nuMs) || binnenVenster(m.bezigSinds, CLAIM_MS, nuMs);
const meldingVan = (regel: ZonderFactorRegel | null, sessie: string): SessieMelding | null =>
  regel && Object.hasOwn(regel.sessies, sessie) ? regel.sessies[sessie]! : null;

/** Puur: kreeg deze aanmelding al een mail binnen 24 u, of loopt er een? */
export const sessieAlGemeld = (regel: ZonderFactorRegel | null, sessie: string, nuMs: number): boolean => {
  const m = meldingVan(regel, sessie);
  return m !== null && telt(m, nuMs);
};

/** Puur: kreeg het account binnen 24 u al het maximum aan mails? */
export const plafondBereikt = (regel: ZonderFactorRegel | null, nuMs: number): boolean =>
  regel !== null && Object.values(regel.sessies).filter((m) => telt(m, nuMs)).length >= MELDINGEN_PER_ACCOUNT;

/** Puur: mag er nu een mail uit voor deze aanmelding? */
export const magMelden = (regel: ZonderFactorRegel | null, sessie: string, nuMs: number): boolean =>
  !sessieAlGemeld(regel, sessie, nuMs) && !plafondBereikt(regel, nuMs);

/** Puur: alleen de aanmeldingen die nog tellen, zodat de stand klein blijft. */
export const snoei = (regel: ZonderFactorRegel | null, nuMs: number): Record<string, SessieMelding> =>
  Object.fromEntries(Object.entries(regel?.sessies ?? {}).filter(([, m]) => telt(m, nuMs)));

/** Puur: de regel met de melding van deze aanmelding, zonder wat niet meer telt. */
export const metSessie = (regel: ZonderFactorRegel | null, sessie: string, melding: SessieMelding, nuMs: number): ZonderFactorRegel =>
  ({ versie: 1, sessies: { ...snoei(regel, nuMs), [sessie]: melding } });

const metFactorTot = new Map<string, number>();
const zonderFactorTot = new Map<string, number>();
const pauzeTot = new Map<string, number>();
const bezig = new Map<string, { sinds: number; merk: symbol }>();

/** Alleen voor de proeven: het geheugen leeg, zoals bij een nieuwe instantie. */
export const wisTweedeStapGeheugen = (): void => {
  metFactorTot.clear();
  zonderFactorTot.clear();
  pauzeTot.clear();
  bezig.clear();
};

const TE_LAAT = Symbol("te laat");
/** De belofte, of TE_LAAT als ze niet binnen `ms` klaar is. */
const binnen = async <T,>(p: Promise<T>, ms: number): Promise<T | typeof TE_LAAT> => {
  let klok: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<typeof TE_LAAT>((klaar) => { klok = setTimeout(() => klaar(TE_LAAT), ms); })]);
  } finally {
    clearTimeout(klok);
  }
};

type Beheer = NonNullable<typeof supabaseAdmin>;

/** Aantal bevestigde factoren van het account. Ook een antwoord dat pas na de
 *  wachttijd binnenkomt vult het geheugen; voor een melding telt het dan niet
 *  meer. */
const leesBevestigd = async (beheer: Beheer, authId: string): Promise<number> => {
  const { data, error } = await beheer.auth.admin.mfa.listFactors({ userId: authId });
  if (error) throw error;
  const aantal = ((data?.factors ?? []) as Array<{ status?: string }>).filter((f) => f.status === "verified").length;
  if (aantal > 0) metFactorTot.set(authId, Date.now() + FACTOR_GEHEUGEN_MS);
  return aantal;
};

const fouttekst = (err: unknown): unknown => (err as { message?: unknown })?.message ?? err;

/** De mail en de logregel, hoogstens één keer per aanmelding per 24 u en vijf
 *  keer per account. Elke stap vangt zijn eigen fout: een mislukte stap laat
 *  de vorige staan. Gooit nooit. */
const meld = async (account: AppUserIntern, sessie: string): Promise<void> => {
  const id = String(account.id);
  const sleutel = zonderFactorSleutel(id);

  let vorige: ZonderFactorRegel | null;
  try {
    vorige = leesZonderFactorRegel(await getAppSetting(sleutel));
  } catch (err) {
    console.error(`[tweede-stap] stand van account ${id} niet gelezen; geen mail:`, fouttekst(err));
    return;
  }
  const nu = Date.now();
  if (sessieAlGemeld(vorige, sessie, nu)) return;
  if (plafondBereikt(vorige, nu)) {
    console.warn(`[tweede-stap] account ${id} kreeg al ${MELDINGEN_PER_ACCOUNT} meldingen binnen een dag; geen mail voor deze aanmelding.`);
    return;
  }

  const nuIso = new Date(nu).toISOString();
  const claim = metSessie(vorige, sessie, { gemeldOp: null, bezigSinds: nuIso }, nu);
  try {
    await setAppSetting(sleutel, claim);
  } catch (err) {
    console.error(`[tweede-stap] claim voor account ${id} niet geschreven; geen mail:`, fouttekst(err));
    return;
  }

  const naam = String(account.name ?? "Onbekend");
  const rol = String(account.role);
  let ontvangers: string[];
  try {
    ontvangers = meldingOntvangers((await getUsersCached()) as AppUserIntern[]);
    if (ontvangers.length === 0) console.warn("[tweede-stap] sessie op aal2 zonder bevestigde factor, maar geen enkele admin met een adres en geen ALERT_EMAIL: alleen de logregel.");
    const { onderwerp, html, text } = bouwTweedeStapZonderFactorMail({ naam, rol, moment: nuIso });
    // Eigen verbinding met korte time-outs: hangt de mailserver, dan blijft
    // deze verzending niet minutenlang open.
    const transport = ontvangers.length > 0 ? await maakMailTransport({ gelijktijdig: 1, perSeconde: 1 }) : null;
    let verzonden: Awaited<ReturnType<typeof sendEmail>>;
    try {
      verzonden = await sendEmail({ to: ontvangers, subject: onderwerp, text, html, context: "tweede-stap:zonder-factor", soort: "tweede-stap", ...(transport ? { transport } : {}) });
    } finally {
      transport?.close?.();
    }
    if (!verzonden.ok) {
      // De claim blijft staan: de volgende poging komt na CLAIM_MS.
      console.error(`[tweede-stap] melding voor account ${id} niet verstuurd; nieuwe poging na de claim.`);
      return;
    }
  } catch (err) {
    console.error(`[tweede-stap] melding voor account ${id} niet verstuurd; nieuwe poging na de claim:`, fouttekst(err));
    return;
  }

  // De stand opnieuw lezen: een andere instantie kan intussen een andere
  // aanmelding van dit account bijgeschreven hebben.
  try {
    let basis: ZonderFactorRegel = claim;
    try {
      basis = leesZonderFactorRegel(await getAppSetting(sleutel)) ?? claim;
    } catch {
      basis = claim;
    }
    await setAppSetting(sleutel, metSessie(basis, sessie, { gemeldOp: nuIso, bezigSinds: null }, Date.now()));
  } catch (err) {
    console.error(`[tweede-stap] stand na de melding voor account ${id} niet bijgewerkt; na de claim kan nog een mail volgen:`, fouttekst(err));
  }

  try {
    await logSysteemRegel({
      category: "users",
      action: ZONDER_FACTOR_ACTIE,
      details: `${naam} (${rol}): verzoek met een sessie die met de code bevestigd is, terwijl het account geen bevestigde twee-stapsverificatie heeft. ${ontvangers.length > 0 ? "De admins kregen een mail." : "Geen ontvanger met een adres, niet gemaild."}`,
      entity: { type: "user", id },
    });
  } catch (err) {
    console.error(`[tweede-stap] logregel voor account ${id} niet geschreven:`, fouttekst(err));
  }
};

/** Eén lezing voor een aanmelding, met de melding als het account geen
 *  bevestigde factor heeft. Gooit nooit. */
const controle = async (authId: string, account: AppUserIntern, sessie: string, sleutel: string): Promise<void> => {
  const beheer = supabaseAdmin;
  if (!beheer) return;
  const ms = wachtMs();
  try {
    const bevestigd = await binnen(leesBevestigd(beheer, authId), ms);
    if (bevestigd === TE_LAAT) {
      pauzeTot.set(authId, Date.now() + PAUZE_NA_FOUT_MS);
      console.warn(`[tweede-stap] factoren van account ${account.id} niet binnen ${ms} ms gelezen; geen melding, het verzoek gaat door.`);
      return;
    }
    if (bevestigd > 0) return;
    zonderFactorTot.set(sleutel, Date.now() + GEEN_FACTOR_GEHEUGEN_MS);
  } catch (err) {
    pauzeTot.set(authId, Date.now() + PAUZE_NA_FOUT_MS);
    console.warn(`[tweede-stap] factoren van account ${account.id} niet gelezen; geen melding, het verzoek gaat door:`, fouttekst(err));
    return;
  }
  await meld(account, sessie);
};

/**
 * Voor authenticate, bij een verzoek van staf op aal2 met MFA_STAF=aan.
 * `sessie` = de claim `session_id` van het token. Gooit nooit en weigert
 * nooit. null = niets om op te wachten: geen service-role, de factor van het
 * account staat in het geheugen, de lezing pauzeert na een fout, deze
 * aanmelding is net nagekeken, of een ander verzoek van dezelfde aanmelding
 * startte de lezing al. Anders een belofte die hoogstens `wachtMs()` duurt
 * en nooit afwijst.
 */
export const controleerFactorBijAal2 = (o: { authId: string; account: AppUserIntern; sessie?: string | null }): Promise<void> | null => {
  try {
    if (!supabaseAdmin || !o.authId) return null;
    const sessie = sessieSleutel(o.sessie);
    const sleutel = `${o.authId}:${sessie}`;
    const nu = Date.now();
    if ((metFactorTot.get(o.authId) ?? 0) > nu || (pauzeTot.get(o.authId) ?? 0) > nu || (zonderFactorTot.get(sleutel) ?? 0) > nu) return null;
    const loopt = bezig.get(sleutel);
    if (loopt && nu - loopt.sinds < BEZIG_MAX_MS) return null;
    const merk = Symbol(sleutel);
    bezig.set(sleutel, { sinds: nu, merk });
    const lezing = controle(o.authId, o.account, sessie, sleutel).finally(() => {
      if (bezig.get(sleutel)?.merk === merk) bezig.delete(sleutel);
    });
    return binnen(lezing, wachtMs()).then(() => undefined, () => undefined);
  } catch (err) {
    console.warn("[tweede-stap] controle bij aal2 overgeslagen:", fouttekst(err));
    return null;
  }
};
