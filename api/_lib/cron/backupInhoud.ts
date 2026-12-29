import {
  getActivityLog, getDiversionsData, getLeaveData, getPlanningData, getServicesAlle, getSwapsData, getUpdatesData, getUsersData,
  leesBackupAuthAccounts, leesBackupDekking, leesBackupDienstregelingen, leesBackupMatrix,
  leesBackupPlanningscodes, leesBackupRegistratie, leesBackupRitblaadje, leesBackupRitbladen, leesBackupTabel, leesGeteld, listUserDocuments,
} from "../storage.js";
import { naslagDelen } from "./backupLijst.js";

// --- Back-up: alle gegevens als één JSON ---
// Welke tabel waar terechtkomt staat in backupLijst.ts.

/** Het logboek zonder de aanwezigheid: het filter van getActivityLog. */
const LOGBOEK = "category.neq.auth,and(action.neq.Aangemeld,action.neq.Actief)";

/** Wat een herstel terugzet, plus het activiteitenlog. */
const COLLECTIES = {
  users: () => leesGeteld("users", () => getUsersData()),
  planning: () => leesGeteld("planning", () => getPlanningData()),
  // Alle versies van het dienstoverzicht, elke rij met haar versie (08-10).
  services: () => leesGeteld("services", () => getServicesAlle()),
  dienstregelingen: () => leesBackupDienstregelingen(),
  diversions: () => leesGeteld("diversions", () => getDiversionsData()),
  updates: () => leesGeteld("updates", () => getUpdatesData()),
  leave: () => leesGeteld("leave", () => getLeaveData()),
  swaps: () => leesGeteld("swaps", () => getSwapsData()),
  planningCodes: () => leesBackupPlanningscodes(),
  planningMatrixRows: () => leesBackupMatrix(),
  coverageExpectations: () => leesBackupDekking(),
  // Het volledige auditspoor binnen de retentie. Zonder `max` geeft de lezer er 100.
  activityLog: () => leesGeteld("activity_log", () => getActivityLog({ sinceIso: null, max: Number.MAX_SAFE_INTEGER, metRuilBekeken: true }), LOGBOEK),
};
type Collecties = { [K in keyof typeof COLLECTIES]: Awaited<ReturnType<(typeof COLLECTIES)[K]>> };

// Referentie-exports: een herstel schrijft ze niet terug, ze dienen om met de
// hand op te zoeken. authUsers = id en e-mail (anders weet je na een herstel
// niet welk adres bij een verwijderd account hoorde), ocpiRegistration =
// zonder deze rij moet de hele handshake van het laadplein opnieuw (in de
// back-up van de nacht wel, in de download niet), userDocuments/ritblaadje/
// ritbladen = wat er in de Storage-buckets hoort te staan.
const REFERENTIES = {
  authUsers: () => leesBackupAuthAccounts(),
  ocpiRegistration: () => leesBackupRegistratie(),
  userDocuments: () => leesGeteld("user_documents", () => listUserDocuments()),
  ritblaadje: () => leesBackupRitblaadje(),
  // Alle bundels (sinds 13-10 één per dienstregelingversie), naast de oude 'current'.
  ritbladen: () => leesBackupRitbladen(),
};

/** De stand van nu, om een herstel tegen af te zetten. Gooit als er iets niet
 *  te lezen is: een deel dat ontbreekt leest daar als "er staat niets". */
export const leesCollecties = async (): Promise<Collecties> =>
  Object.fromEntries(await Promise.all(Object.entries(COLLECTIES).map(async ([naam, lees]) => [naam, await lees()]))) as Collecties;

/** Ontbreekt er een collectie? Dan is het bestand er wel, maar de back-up niet geslaagd. */
export const mistCollectie = (delen: Record<string, BackupDeel>): boolean => Object.keys(COLLECTIES).some((naam) => "ontbreekt" in delen[naam]);

/** Wat het bestand over elk deel zegt. `weggelaten` = rijen die bewust niet
 *  meegingen. Bij een deel uit `zonder` is het altijd 1, een vaste waarde: het
 *  wordt niet gelezen, dus ook als er geen rij is staat er 1. */
export type BackupDeel = { rijen: number; weggelaten?: number } | { ontbreekt: string };
type Uitkomst = { naam: string; inhoud?: unknown; deel: BackupDeel; fout?: unknown };

/** Tijd voor alles naast de collecties. Hangt daar iets, dan blijft er van de
 *  60 s van de functie genoeg over om te bewaren, te mailen en op te ruimen. */
const NASLAG_BUDGET_MS = 20_000;
const TEGELIJK = 4;
const TE_LAAT = "niet op tijd gelezen";

/** Een herstel van het ene zonder het andere wist diensten of strandt halverwege:
 *  de diensten hangen in de database aan hun versie. */
const SAMEN = ["services", "dienstregelingen"];

const binnen = <T>(werk: Promise<T>, ms: number): Promise<T> => {
  let wekker: ReturnType<typeof setTimeout>;
  const teLaat = new Promise<never>((_, weiger) => { wekker = setTimeout(() => weiger(new Error(TE_LAAT)), ms); });
  return Promise.race([werk, teLaat]).finally(() => clearTimeout(wekker));
};

const leesDeel = async (naam: string, lees: () => Promise<{ inhoud: unknown; deel: BackupDeel }>): Promise<Uitkomst> => {
  try {
    return { naam, ...(await lees()) };
  } catch (fout) {
    console.error(`[backup] deel '${naam}' ontbreekt:`, fout);
    return { naam, fout, deel: { ontbreekt: fout instanceof Error && fout.message === TE_LAAT ? TE_LAAT : "kon niet gelezen worden" } };
  }
};

/** Een lijst telt haar rijen, de dekkingsverwachting haar dagtypes, een losse rij is er één. */
const telRijen = (naam: string, inhoud: unknown): number => {
  if (Array.isArray(inhoud)) return inhoud.length;
  if (!inhoud) return 0;
  return naam === "coverageExpectations" ? Object.keys(inhoud).length : 1;
};
const gewoon = (naam: string, lees: () => Promise<unknown>) => async () => {
  const inhoud = await lees();
  return { inhoud, deel: { rijen: telRijen(naam, inhoud) } };
};

/** Een nieuw deel als tabel: één keer de kolomnamen, dan de rijen. Weegt de
 *  helft van een lijst objecten, en het bestand moet in de weekmail passen. */
const alsTabel = ({ tabel, sorteer, kolommen, houd }: ReturnType<typeof naslagDelen>[number]) => async () => {
  const gelezen = await leesBackupTabel(tabel, { sorteer, kolommen });
  const rijen = houd ? gelezen.filter(houd) : gelezen;
  const namen = Object.keys(rijen[0] ?? {});
  const weggelaten = gelezen.length - rijen.length;
  return {
    inhoud: { kolommen: namen, rijen: rijen.map((rij) => namen.map((naam) => rij[naam])) },
    deel: { rijen: rijen.length, ...(weggelaten ? { weggelaten } : {}) },
  };
};

/**
 * Het bestand. Lukt een deel niet, dan gaat de rest door en staat in `delen`
 * wat ontbreekt; checkBackupIntegrity meldt dat. Een collectie die ontbreekt
 * staat er niet in (een herstel laat ze dan ongemoeid), een ander deel is null.
 * Nooit een lege lijst. Met `strikt` gooit een ontbrekende collectie wel.
 * Wat in `zonder` staat wordt niet gelezen: de sleutel ontbreekt, want null
 * betekent "kon niet gelezen worden", en `delen` zegt dat het bewust is.
 */
export const buildBackupPayload = async (
  { strikt = false, naslagBudgetMs = NASLAG_BUDGET_MS, zonder = [] }: { strikt?: boolean; naslagBudgetMs?: number; zonder?: ReadonlyArray<keyof typeof REFERENTIES> } = {},
) => {
  const collecties = await Promise.all(Object.entries(COLLECTIES).map(([naam, lees]) => leesDeel(naam, gewoon(naam, lees))));
  const mislukt = collecties.filter(({ deel }) => "ontbreekt" in deel);
  if (mislukt.length > 0 && (strikt || mislukt.length === collecties.length)) throw mislukt[0].fout;
  if (mislukt.some(({ naam }) => SAMEN.includes(naam))) {
    for (const c of collecties.filter((c) => SAMEN.includes(c.naam) && !mislukt.includes(c))) {
      c.deel = { ontbreekt: "hoort bij een deel dat niet gelezen kon worden" };
      mislukt.push(c);
    }
  }

  const eindtijd = performance.now() + naslagBudgetMs;
  const nieuw = naslagDelen();
  const werk = [
    ...Object.entries(REFERENTIES).filter(([naam]) => !(zonder as readonly string[]).includes(naam)).map(([naam, lees]) => ({ naam, lees: gewoon(naam, lees) })),
    ...nieuw.map((deel) => ({ naam: deel.tabel, lees: alsTabel(deel) })),
  ];
  const overige: Uitkomst[] = [];
  let volgende = 0;
  await Promise.all(Array.from({ length: TEGELIJK }, async () => {
    while (volgende < werk.length) {
      const plaats = volgende++;
      const { naam, lees } = werk[plaats];
      overige[plaats] = await leesDeel(naam, async () => {
        const rest = eindtijd - performance.now();
        if (rest <= 0) throw new Error(TE_LAAT);
        return binnen(lees(), rest);
      });
    }
  }));

  const inhoudVan = (delen: Uitkomst[]) => Object.fromEntries(delen.map(({ naam, inhoud }) => [naam, inhoud ?? null]));
  const referenties = overige.slice(0, -nieuw.length);
  const bewustNiet = zonder.map((naam): Uitkomst => ({ naam, deel: { rijen: 0, weggelaten: 1 } }));
  return {
    exportedAt: new Date().toISOString(),
    version: 2,
    delen: Object.fromEntries([...collecties, ...overige, ...bewustNiet].map(({ naam, deel }) => [naam, deel])) as Record<string, BackupDeel>,
    collections: inhoudVan(collecties.filter((c) => !mislukt.includes(c))) as Collecties,
    ...(inhoudVan(referenties) as { [K in keyof typeof REFERENTIES]?: Awaited<ReturnType<(typeof REFERENTIES)[K]>> | null }),
    naslag: inhoudVan(overige.slice(-nieuw.length)) as Record<string, { kolommen: string[]; rijen: unknown[][] } | null>,
  };
};
