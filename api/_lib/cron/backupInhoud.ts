import { supabaseAdmin } from "../db.js";
import {
  getOcpiRegistration, getActivityLog, getCoverageExpectations, getDiversionsData, getLeaveData, getPlanningCodesData,
  getPlanningData, getPlanningMatrixRows, getServicesAlle, getDienstregelingen, getSwapsData,
  getUpdatesData, getUsersData, listUserDocuments, getRitblaadjeMeta, getRitbladRijen,
} from "../storage.js";

// --- Back-up: alle collecties als één JSON ---
export const buildBackupPayload = async () => {
  const [users, planning, services, dienstregelingen, diversions, updates, leave, swaps, planningCodes, planningMatrixRows, coverageExpectations, activityLog] = await Promise.all([
    getUsersData(),
    getPlanningData(),
    // Alle versies van het dienstoverzicht, elke rij met haar versie (08-10).
    getServicesAlle(),
    getDienstregelingen(),
    getDiversionsData(),
    getUpdatesData(),
    getLeaveData(),
    getSwapsData(),
    getPlanningCodesData(),
    getPlanningMatrixRows(),
    getCoverageExpectations(),
    // Volledig auditspoor (binnen retentie) — met de default-cap van 100
    // bevatte de "volledige" back-up stil maar 100 logregels.
    getActivityLog({ sinceIso: null, max: 50000, metRuilBekeken: true }),
  ]);
  // Auth-accounts (id+e-mail): een restore van een verwijderde gebruiker
  // maakt anders een account met random wachtwoord aan zonder dat je weet
  // welk e-mailadres erbij hoorde. Best-effort — Auth-uitval mag de backup
  // niet blokkeren.
  let authUsers: Array<{ id: string; email: string | null }> = [];
  try {
    if (supabaseAdmin) {
      const { data: authPage } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1000 });
      authUsers = ((authPage?.users ?? []) as Array<{ id: string; email?: string }>).map((u) => ({ id: u.id, email: u.email ?? null }));
    }
  } catch (err) {
    console.error("[backup] auth-export mislukt (backup gaat door):", err);
  }

  // OCPI-registratie (Token C + endpoints): zonder deze rij moet de hele
  // ChargEye-handshake opnieuw na een restore.
  let ocpiRegistration: unknown = null;
  try {
    ocpiRegistration = await getOcpiRegistration();
  } catch (err) {
    console.error("[backup] ocpi_registration-export mislukt (backup gaat door):", err);
  }

  // Documenten- + ritblad-metadata: de bestanden zelf staan in Storage-buckets
  // (niet in deze JSON), maar zonder deze rijen weet je na projectverlies niet
  // meer wélk document bij wie hoorde. Referentie-export (net als authUsers).
  let userDocuments: unknown[] = [];
  let ritblaadje: unknown = null;
  // Alle bundels (sinds 13-10 één per dienstregelingversie), als referentie naast de oude 'current'.
  let ritbladen: unknown[] = [];
  try {
    userDocuments = await listUserDocuments();
    ritblaadje = await getRitblaadjeMeta();
    ritbladen = await getRitbladRijen();
  } catch (err) {
    console.error("[backup] documenten/ritblad-export mislukt (backup gaat door):", err);
  }

  return {
    exportedAt: new Date().toISOString(),
    version: 2,
    collections: {
      users,
      planning,
      services,
      dienstregelingen,
      diversions,
      updates,
      leave,
      swaps,
      planningCodes,
      planningMatrixRows,
      coverageExpectations,
      activityLog,
    },
    // Referentie-exports (niet door /api/restore teruggeschreven; handmatig
    // te gebruiken bij disaster-recovery). userDocuments/ritblaadje = metadata;
    // de bijhorende bestanden wonen in de Storage-buckets.
    authUsers,
    ocpiRegistration,
    userDocuments,
    ritblaadje,
    ritbladen,
  };
};
