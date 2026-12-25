import { randomBytes } from "node:crypto";
import { parseDashboardVoorkeuren } from "../../../shared/schemas/dashboardVoorkeuren.js";
import { verlofBudgettenSchoon } from "../../../shared/verlofSaldo.js";
import type { AppUser, IncomingUser, Role, AppUserIntern } from "../types.js";

export const normalizeEmail = (email?: string | null) => email?.trim().toLowerCase() || undefined;

export const toPublicUser = (user: any): AppUserIntern => ({
  id: String(user.id),
  name: user.name,
  role: user.role,
  employeeId: user.employeeId ?? user.employeeid,
  lastLogin: user.lastLogin ?? user.lastlogin,
  activeSessions: user.activeSessions ?? user.activesessions,
  isActive: user.isActive ?? user.isactive,
  phone: user.phone,
  email: user.email,
  authId: typeof (user.authId ?? user.authid) === 'string' ? (user.authId ?? user.authid) : undefined,
  verlofBudget: typeof (user.verlofBudget ?? user.verlofbudget) === 'number'
    ? (user.verlofBudget ?? user.verlofbudget)
    : undefined,
  verlofBudgetten: verlofBudgettenSchoon(user.verlofBudgetten ?? user.verlofbudgetten),
  showInContacts: (user.showInContacts ?? user.showincontacts) !== false,
  // Alleen relevant voor admins: ontvangt deze persoon de systeemmails
  // (foutendigest, back-ups)? Default true; opt-out per account.
  wantsSystemMail: (user.wantsSystemMail ?? user.wantssystemmail) !== false,
  section: (user.section ?? undefined) || undefined,
  startDate: (user.startDate ?? user.startdate) || undefined,
  // Schakelaar "Ook technieker" (2026-09-28_users_ook_technieker.sql). Alleen
  // `true` reist mee, zodat de andere records en hun revisie niet wijzigen;
  // vóór de migratie ontbreekt de kolom en heeft niemand hem.
  ...((user.ookTechnieker ?? user.ooktechnieker) === true ? { ookTechnieker: true } : {}),
  // jsonb-kolom (2026-09-06_meldingen.sql); ongeldige inhoud = geen voorkeur.
  dashboardVoorkeuren: parseDashboardVoorkeuren(user.dashboardVoorkeuren ?? user.dashboardvoorkeuren) ?? undefined,
});

/** Planner of admin die nog actief is — de enigen die meldingen (push/mail)
 *  over aanvragen, ruilen en ziekmeldingen mogen krijgen. Een gepauzeerd
 *  staf-account kreeg ze nog wél, inclusief de vrije medische toelichting
 *  van een ziekmelding (controle-ronde 27-08, bevinding 9). */
export const isActieveStaf = (user: Pick<AppUser, "role" | "isActive">): boolean =>
  user.isActive !== false && (user.role === "planner" || user.role === "admin");

const scopeUser = (user: AppUser, role: Role, viewerId?: string): AppUser => {
  if (role === "admin") {
    return user;
  }

  if (role === "planner") {
    return {
      ...user,
      lastLogin: undefined,
      activeSessions: undefined,
    };
  }

  // Chauffeurs: contactgegevens van collega's die zich uit de contactlijst
  // hebben laten halen (showInContacts=false) NIET meesturen — het filteren
  // gebeurde eerst enkel client-side, waardoor phone/email alsnog in de
  // API-respons zaten. Eigen gegevens blijven altijd zichtbaar.
  const hideContact = user.showInContacts === false && String(user.id) !== String(viewerId ?? "");
  return {
    id: user.id,
    name: user.name,
    role: user.role,
    employeeId: "",
    phone: hideContact ? undefined : user.phone,
    email: hideContact ? undefined : user.email,
    showInContacts: user.showInContacts,
    section: user.section,
  };
};

export const sanitizeIncomingUser = (user: IncomingUser): AppUser => ({
  id: String(user.id),
  name: user.name?.trim() || "Onbekende gebruiker",
  role: user.role || "chauffeur",
  employeeId: user.employeeId?.trim() || `VHB-${String(user.id).slice(-6)}`,
  lastLogin: user.lastLogin,
  activeSessions: user.activeSessions ?? 0,
  isActive: user.isActive !== false,
  phone: user.phone?.trim() || undefined,
  email: normalizeEmail(user.email),
  verlofBudget: typeof user.verlofBudget === 'number' && user.verlofBudget >= 0 ? user.verlofBudget : undefined,
  verlofBudgetten: verlofBudgettenSchoon(user.verlofBudgetten),
  showInContacts: user.showInContacts !== false,
  wantsSystemMail: user.wantsSystemMail !== false,
  section: user.section?.trim() || undefined,
  startDate: user.startDate?.trim() || undefined,
  // Alleen bij een chauffeur: bij een andere rol valt de schakelaar weg, zodat
  // hij niet stil terugkomt als iemand later weer chauffeur wordt.
  ...((user.role || "chauffeur") === "chauffeur" && user.ookTechnieker === true ? { ookTechnieker: true } : {}),
});

export const toDatabaseUser = (user: AppUser) => ({
  id: String(user.id),
  name: user.name,
  role: user.role,
  employeeid: user.employeeId,
  lastlogin: user.lastLogin,
  activesessions: user.activeSessions ?? 0,
  isactive: user.isActive !== false,
  phone: user.phone,
  email: normalizeEmail(user.email),
  verlofbudget: typeof user.verlofBudget === 'number' && user.verlofBudget >= 0 ? user.verlofBudget : null,
  // Elke rij draagt de kolom (zie ooktechnieker hieronder); saveUsersData valt
  // terug op een upsert zonder, zolang de migratie van 2026-10-09 ontbreekt.
  verlofbudgetten: verlofBudgettenSchoon(user.verlofBudgetten) ?? null,
  showincontacts: user.showInContacts !== false,
  wantssystemmail: user.wantsSystemMail !== false,
  section: user.section?.trim() || null,
  startdate: user.startDate?.trim() || null,
  // Elke rij draagt de kolom (PostgREST eist per batch dezelfde sleutels);
  // saveUsersData valt terug op een upsert zonder, zolang de migratie ontbreekt.
  ooktechnieker: user.ookTechnieker === true,
});

/** Vervaldata-soorten (Code 95 / medische schifting). Bewust gedupliceerd in
 *  src/lib/format.ts (EXPIRY_SOORT_LABELS) — zelfde drift-test-afspraak als
 *  LEAVE_TYPE_LABEL. Rijbewijs is er op verzoek van Jarno (07-08) uit: de PUT
 *  weigert die soort daardoor met een 400 en de GET filtert oude rijen weg
 *  (zie /api/user-expiries), zodat achtergebleven data nergens meer opduikt. */
export const EXPIRY_SOORT_LABEL: Record<string, string> = {
  code95: "Code 95",
  medische_schifting: "Medische schifting",
};

export const ensureUniqueUserEmails = (users: IncomingUser[]) => {
  const seen = new Set<string>();

  for (const user of users) {
    const email = normalizeEmail(user.email);
    if (!email) continue;

    if (seen.has(email)) {
      throw new Error(`E-mailadres ${email} komt meerdere keren voor.`);
    }

    seen.add(email);
  }
};

export const countAdmins = (users: Array<Pick<AppUser, "role" | "isActive">>) =>
  users.filter((user) => user.role === "admin" && user.isActive !== false).length;

// crypto i.p.v. Math.random: dit wordt het wérkende wachtwoord van nieuw
// aangemaakte auth-accounts zonder opgegeven wachtwoord.
export const randomPassword = () => randomBytes(12).toString("base64url") + "A1!";

/** Rol-afhankelijke weergave van een gebruiker, zónder de Auth-koppeling:
 *  `authId` is server-intern (sessie-identiteit) en gaat nooit naar de client.
 *  De dashboardvoorkeuren zijn persoonlijke UI-staat: die reizen alleen mee
 *  in het eigen profiel (/api/me), niet in de gebruikerslijst. */
export const toRoleScopedUser = (user: AppUser, role: Role, viewerId?: string): AppUser => {
  const { authId: _weg, dashboardVoorkeuren: _prive, ...schoon } = scopeUser(user, role, viewerId) as AppUserIntern;
  void _weg;
  void _prive;
  return schoon;
};
