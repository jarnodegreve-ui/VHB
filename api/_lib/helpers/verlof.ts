import type { AppUser, LeaveRecord, PlanningMatrixRow } from "../types.js";
import { nameIdIndexMetBotsingen, toLookupToken, sortedNameToken } from "./namen.js";
import { addDagenIso } from "./datums.js";

/**
 * "ziek"-cellen in de planning-matrix waarvoor géén goedgekeurde ziekteperiode
 * in het portaal bestaat. De Excel en het Ziekte-blad lopen dan uiteen: digest,
 * advisor en het blad zelf kennen die afwezigheid niet. Aaneengesloten dagen
 * worden één reeks. `userId` is null als de Excel-naam niet aan een account te
 * koppelen is; `ambigu` onderscheidt daarbij "matcht méérdere accounts" van
 * "matcht er geen" (de remedie is tegengesteld: namen uniek maken vs. account
 * aanmaken). `actief` laat de UI een gepauzeerd account herkennen — sick-report
 * weigert die, dus een registreer-knop zou een dood einde zijn.
 */
export const vindOngeregistreerdeZiekte = (
  rows: Array<Pick<PlanningMatrixRow, "source_date" | "assignments">>,
  users: Array<Pick<AppUser, "id" | "name"> & { isActive?: boolean | null }>,
  leave: Array<{ userId?: unknown; startDate?: unknown; endDate?: unknown; status?: unknown; type?: unknown }>,
  vanafDatum?: string,
): Array<{ userId: string | null; naam: string; van: string; tot: string; dagen: number; actief: boolean; ambigu: boolean }> => {
  const { map: idByName, botsingen } = nameIdIndexMetBotsingen(users);
  const naamById = new Map(users.map((u) => [String(u.id), String(u.name ?? "")]));
  const actiefById = new Map(users.map((u) => [String(u.id), u.isActive !== false]));
  const ziekteLeave = leave.filter((l) => l?.status === "approved" && String(l?.type) === "ziekte");
  const gedekt = (userId: string, date: string) =>
    ziekteLeave.some((l) => {
      if (String(l.userId) !== userId) return false;
      const start = String(l.startDate ?? "");
      const eind = String(l.endDate ?? "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(eind) || start > eind) return false;
      return start <= date && date <= eind;
    });
  const perPersoon = new Map<string, { userId: string | null; naam: string; actief: boolean; ambigu: boolean; dagen: string[] }>();
  const gesorteerd = [...rows].sort((a, b) => String(a.source_date).localeCompare(String(b.source_date)));
  for (const row of gesorteerd) {
    const date = String(row.source_date ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (vanafDatum && date < vanafDatum) continue;
    const assignments = row.assignments && typeof row.assignments === "object" && !Array.isArray(row.assignments)
      ? row.assignments
      : {};
    for (const [naam, v] of Object.entries(assignments)) {
      if (String(v ?? "").trim().toLowerCase() !== "ziek") continue;
      const id = idByName.get(toLookupToken(naam)) ?? idByName.get(sortedNameToken(naam)) ?? null;
      if (id && gedekt(id, date)) continue;
      const sleutel = id ?? `naam:${sortedNameToken(naam)}`;
      let entry = perPersoon.get(sleutel);
      if (!entry) {
        entry = {
          userId: id,
          naam: (id && naamById.get(id)) || naam,
          actief: id ? actiefById.get(id) !== false : false,
          ambigu: !id && (botsingen.has(toLookupToken(naam)) || botsingen.has(sortedNameToken(naam))),
          dagen: [],
        };
        perPersoon.set(sleutel, entry);
      }
      entry.dagen.push(date);
    }
  }
  // Losse dagen → aaneengesloten reeksen. Een niet-zieke dag ertussen (bv.
  // "vrij" op zaterdag) breekt de reeks bewust: liever twee korte periodes
  // registreren dan stilzwijgend een langere ziekte aannemen.
  const out: Array<{ userId: string | null; naam: string; van: string; tot: string; dagen: number; actief: boolean; ambigu: boolean }> = [];
  for (const p of perPersoon.values()) {
    let van = "";
    let vorige = "";
    let telling = 0;
    const sluit = () => {
      if (van) out.push({ userId: p.userId, naam: p.naam, van, tot: vorige, dagen: telling, actief: p.actief, ambigu: p.ambigu });
    };
    for (const date of p.dagen) {
      if (van && date === addDagenIso(vorige, 1)) {
        vorige = date;
        telling += 1;
        continue;
      }
      sluit();
      van = date;
      vorige = date;
      telling = 1;
    }
    sluit();
  }
  return out.sort((a, b) => a.van.localeCompare(b.van) || a.naam.localeCompare(b.naam));
};

export const toPublicLeave = (leave: any): LeaveRecord => ({
  id: String(leave.id),
  userId: String(leave.userId ?? leave.userid),
  startDate: String(leave.startDate ?? leave.startdate),
  endDate: String(leave.endDate ?? leave.enddate),
  type: leave.type,
  status: leave.status,
  comment: leave.comment ?? undefined,
  createdAt: String(leave.createdAt ?? leave.createdat),
  decidedAt: leave.decidedAt ?? leave.decidedat ?? undefined,
  beslisReden: leave.beslisReden ?? leave.beslisreden ?? undefined,
});

export const toDatabaseLeave = (leave: LeaveRecord) => ({
  id: String(leave.id),
  userid: String(leave.userId),
  startdate: String(leave.startDate),
  enddate: String(leave.endDate),
  type: leave.type,
  status: leave.status,
  comment: leave.comment || null,
  createdat: String(leave.createdAt),
  decidedat: leave.decidedAt || null,
  // Alleen meegeven als er een reden is: zo blijft elke andere verlof-save
  // werken zolang de migratie van 22-09 (kolom beslisreden) nog niet is
  // gedraaid. saveLeaveData lijnt de sleutels per batch uit.
  ...(leave.beslisReden ? { beslisreden: String(leave.beslisReden) } : {}),
});

/** Nette verloftype-labels (server-kant). Bewust gedupliceerd in
 *  src/lib/format.ts (LEAVE_TYPE_LABELS) — de repo-conventie verbiedt
 *  cross-imports tussen api/ en src/; de drift-test in sharedTypes.test.ts
 *  bewaakt dat de twee gelijk blijven. */
export const LEAVE_TYPE_LABEL: Record<string, string> = {
  betaald_verlof: "Betaald verlof",
  klein_verlet: "Klein verlet",
  ziekte: "Ziekte",
};

/**
 * Is deze gebruiker op deze dag goedgekeurd afwezig? Geeft het type terug;
 * ziekte wint bij overlappende records (dát is het signaal waar actie op moet
 * volgen — verlof mag een ziekmelding nooit maskeren). Records met kapotte of
 * omgekeerde datums tellen niet mee.
 */
export const afwezigOp = (
  leave: Array<{ userId?: unknown; startDate?: unknown; endDate?: unknown; status?: unknown; type?: unknown }>,
  userId: string,
  date: string,
): { type: string } | null => {
  let gevonden: { type: string } | null = null;
  for (const l of leave) {
    if (l?.status !== "approved" || String(l.userId) !== userId) continue;
    const start = String(l.startDate ?? "");
    const eind = String(l.endDate ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(eind) || start > eind) continue;
    if (start <= date && date <= eind) {
      if (String(l.type) === "ziekte") return { type: "ziekte" };
      gevonden = { type: String(l.type) };
    }
  }
  return gevonden;
};
