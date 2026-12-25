import type { AppUser, IncomingUser } from "./types.js";
import { userRecordRevisionOf, withRecordRevision } from "./recordWrites.js";
import { sanitizeIncomingUser, countAdmins } from "./helpers.js";
import { getUsersData } from "./storage.js";
import { revisionOf } from "./collectie.js";

/** Revisie van de gebruikerslijst ZONDER de sessie-velden. lastLogin en
 *  activeSessions muteren bij elke login/logout — server-side, buiten
 *  gebruikersbeheer om — en zaten mee in de hash: vrijwel elke admin-save
 *  overdag kreeg zo een valse 409 "gewijzigd door iemand anders"
 *  (controle-ronde 27-08). De velden zelf zijn ook geen beheer-invoer meer:
 *  saveUsersData houdt de DB-waarde aan. */
const usersRevisionOf = (users: AppUser[]): string =>
  revisionOf(users.map((user) => ({ ...user, lastLogin: undefined, activeSessions: undefined })));

// Veldvalidatie (naam, e-mail, wachtwoordminimum, …) zit in het gedeelde
// contract: userBodySchema via valideerRecord → 400 met veldfouten.
/** Zelfde vangrail als saveUsersData, maar als nette 400 i.p.v. een 500. */
const laatsteAdminVerdwijnt = (users: IncomingUser[]) => countAdmins(users.map(sanitizeIncomingUser)) === 0;

const userResponseRecord = async (id: string) => {
  const user = (await getUsersData()).find((u) => String(u.id) === id);
  return user ? withRecordRevision(user, userRecordRevisionOf(user)) : null;
};

export { usersRevisionOf, laatsteAdminVerdwijnt, userResponseRecord };
