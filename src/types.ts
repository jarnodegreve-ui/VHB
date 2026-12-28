import type { DashboardVoorkeuren } from '../shared/schemas/dashboardVoorkeuren';
import type { Melding, MeldingSoort } from '../shared/schemas/meldingen';
import type { RuilVerloopStap } from '../shared/ruilVerloop';
import type { RuilRustRegel } from '../shared/ruilRust';
import type { DienstVariant } from '../shared/dagtype';

export type Role = 'chauffeur' | 'technieker' | 'planner' | 'admin';

/** Staf: planner en admin. Zij zien en schrijven andermans gegevens.
 *  Bewust een functie i.p.v. `role !== 'chauffeur'`: sinds er een derde
 *  niet-stafrol bestaat (technieker) zou die omkering stilzwijgend
 *  plannerrechten geven (Jarno 09-09). */
export const isStaf = (role: Role | string): boolean => role === 'planner' || role === 'admin';

/** Rollen in gewone taal. `Record<Role, …>`: een nieuwe rol zonder label is
 *  een typefout, geen stille terugval op de ruwe rolnaam. Dat gebeurde met
 *  'technieker': die rol kwam er op 13-09 bij en Instellingen toonde er
 *  sindsdien "technieker" in kleine letters (gevonden door `strict`, 21-09). */
export const ROL_LABEL: Record<Role, string> = {
  chauffeur: 'Chauffeur',
  technieker: 'Technieker',
  planner: 'Planner',
  admin: 'Beheerder',
};

// De telregels van de verlofbezetting (isRijdend, isFlexi,
// teltInVerlofbezetting) verhuisden naar shared/verlofbezetting.ts: de
// server telt sinds GET /api/leave/bezetting per dag mee en moet exact
// dezelfde regels gebruiken. Her-export zodat bestaande imports blijven werken.
export { isRijdend, isFlexi, teltInVerlofbezetting } from '../shared/verlofbezetting';

// Meldingencentrum: het record en de soorten komen uit het gedeelde contract.
export type { Melding, MeldingSoort, DashboardVoorkeuren };

export interface User {
  id: string;
  name: string;
  role: Role;
  employeeId: string;
  lastLogin?: string;
  activeSessions?: number;
  isActive?: boolean;
  phone?: string;
  email?: string;
  verlofBudget?: number;
  /** Afwijkend verlofbudget per jaar ({ "2027": 22 }); zie shared/verlofSaldo.ts, verlofBudgetVoorJaar. */
  verlofBudgetten?: Record<string, number>;
  showInContacts?: boolean;
  /** Admins: ontvangt systeemmails (foutendigest, back-ups). Default true. */
  wantsSystemMail?: boolean;
  /** Ploeg/sectie voor de Maandplanning-groepering (Reguliere/Nacht/Flexi/Schoolvervoer). */
  section?: string;
  /** In dienst sinds (YYYY-MM-DD) — anciënniteit-sortering binnen een sectie. */
  startDate?: string;
  /** Chauffeur die ook technieker is (schakelaar in Gebruikers, 28-09): krijgt
   *  het techniekgedeelte erbij. Zie shared/toegang.ts. */
  ookTechnieker?: boolean;
  /** Eigen dashboardindeling (verborgen tegels + volgorde); alleen in het
   *  eigen profiel (/api/me), opgeslagen via PATCH /api/me/voorkeuren. */
  dashboardVoorkeuren?: DashboardVoorkeuren;
}

export interface Diversion {
  id: string;
  line: string;
  /** Plaats/locatie (bv. "Eeklo, Markt"); vet vóór de titel in de chauffeurslijst. */
  location?: string;
  title: string;
  description: string;
  startDate: string;
  endDate?: string;
  /** Hoogstens vijf PDF's; de lijst komt van de server (Storage is de bron). */
  bijlagen?: OmleidingBijlage[];
}

/**
 * 'ruil' = klassieke 1-op-1 ruil (returnDate + returnCode gevuld).
 * 'overname' = zonder tegenprestatie: de collega neemt de dienst over en de
 * aanvrager geeft er niets voor terug. Kan alleen als de collega die dag
 * vrij/bv/tk/ta staat — de server dwingt dat af (POST /api/swaps).
 * Spiegel van SwapType in api/_lib/types.ts.
 */
export type SwapType = 'ruil' | 'overname';

export interface SwapRequest {
  id: string;
  shiftId: string;
  requesterId: string;
  targetDriverId?: string;
  // 'accepted' = de collega ging akkoord; wacht nog op validatie (rij-/
  // rusttijden) door planner/admin → daarna 'approved'.
  status: 'pending' | 'accepted' | 'approved' | 'rejected' | 'completed' | 'cancelled';
  createdAt: string;
  reason?: string;
  decidedAt?: string;
  // 1-op-1 ruil: wat de aanvrager in ruil neemt van de collega.
  // returnCode = dienstnummer of 'vrij'; returnDate = de dag ervan.
  returnDate?: string;
  returnCode?: string;
  /** Ontbreekt op oude records → 'ruil'. */
  swapType?: SwapType;
  /** Dag + dienstnummer van de aangeboden dienst — door de server ingevuld. */
  shiftDate?: string;
  shiftLine?: string;
  /** Moment waarop de ontvangende chauffeur de wissel bevestigde ("gezien"). */
  targetSeenAt?: string;
  /** Verloop per persoon, door de server afgeleid uit het activiteitenlog
   *  (alleen-lezen; ontbreekt als het log niet te lezen was). */
  verloop?: RuilVerloopStap[];
  /** Rust van wie door deze ruil een dienst krijgt (shared/ruilRust.ts), door
   *  de server nagerekend zolang de ruil nog beslist moet worden. Staf ziet
   *  beide regels, een chauffeur alleen die over zichzelf. */
  rust?: RuilRustRegel[];
}

export interface LeaveRequest {
  id: string;
  userId: string;
  startDate: string;
  endDate: string;
  type: 'betaald_verlof' | 'klein_verlet' | 'ziekte';
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  comment?: string;
  createdAt: string;
  decidedAt?: string;
  /** Reden van de planner bij een afwijzing; alleen bij status 'rejected'. */
  beslisReden?: string;
}

export interface Shift {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  line: string;
  busNumber: string;
  loopnr: string;
  driverId: string;
}

/** Eén PDF-bijlage zoals de server ze teruggeeft (updates en omleidingen). */
export interface PdfBijlage {
  /** De plek in de bucket (`<record-id>-<slot>.pdf`): 1 of 2 bij een update, 1 tot 5 bij een omleiding. */
  slot: number;
  filename: string;
  sizeBytes?: number;
  /** Uploadmoment (ISO), sinds 29-09 van de server; oudere bijlagen hebben het
   *  niet. Maakt een vervanging met dezelfde naam en grootte herkenbaar voor
   *  de cache op het toestel (bijlageVersie in src/lib/bijlageCache.ts). */
  uploadedAt?: string;
  /** Ondertekend en tijdelijk; komt van de server, wordt nooit bewaard. */
  url?: string;
}
export type UpdateBijlage = PdfBijlage;
export type OmleidingBijlage = PdfBijlage;

export interface Update {
  id: string;
  date: string;
  title: string;
  content: string;
  /** Historisch veld — de UI kent geen categorieën meer (#241); bestaande
   *  rijen behouden hun waarde, nieuwe krijgen 'algemeen'. */
  category?: 'algemeen' | 'veiligheid' | 'technisch';
  isUrgent?: boolean;
  /** Hoogstens twee PDF's; de lijst komt van de server (Storage is de bron). */
  bijlagen?: UpdateBijlage[];
  /** Bijlage meteen ingebed tonen bij het openklappen. */
  bijlagenTonen?: boolean;
}

export interface Service {
  id: string;
  serviceNumber: string;
  startTime: string;
  endTime: string;
  startTime2?: string;
  endTime2?: string;
  startTime3?: string;
  endTime3?: string;
  /** Loopnummer per tijdsblok: een loop is het deel van de dienst waar
   *  bepaalde ritten onder vallen. Blok 1 = loopnr, blok 2 = loopnr2, enz. */
  loopnr?: string;
  loopnr2?: string;
  loopnr3?: string;
  /** Versie van de dienstregeling waar de dienst bij hoort (08-10); leeg = de oudste. */
  dienstregelingId?: string;
  /** Afwijkende tijden per De Lijn-dagtype (10-10, shared/dagtype.ts); leeg = overal de gewone tijden. */
  varianten?: DienstVariant[];
}

/** Een versie van het dienstoverzicht met haar geldig-vanaf-datum (GET /api/dienstregelingen). */
export interface Dienstregeling {
  id: string;
  naam: string | null;
  geldigVanaf: string;
  opmerking: string | null;
  createdAt: string;
  createdBy: string | null;
  aantalDiensten: number;
  status: 'verlopen' | 'huidig' | 'toekomstig';
  /** De dag vóór de volgende versie; null als dit de laatste is. */
  geldigTot: string | null;
}

export interface PlanningMatrixRow {
  id: string;
  source_date: string;
  day_type: string;
  assignments: Record<string, string>;
  raw_row: string;
}

export interface PlanningCode {
  code: string;
  category: 'service' | 'absence' | 'leave' | 'training' | 'unknown';
  description: string;
  countsAsShift: boolean;
  isPaidAbsence: boolean;
  isDayOff: boolean;
}

export interface PlanningMatrixImportHistory {
  id: string;
  createdAt: string;
  importedDays: number;
  detectedDrivers: number;
  generatedShifts: number;
  matchedServices: number;
  skippedAbsences: number;
  unknownCodes: string[];
  unmatchedDrivers: string[];
  /** Sinds 27-08: bestand, periode, wie — en het herstelpunt-pad waarmee de
   *  terugzet-knop verschijnt. Nullable: oudere imports hebben ze niet. */
  filename?: string | null;
  importedBy?: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  fileStart?: string | null;
  fileEnd?: string | null;
  snapshotPath?: string | null;
  /** Wat *Zet terug* bij deze import doet, van de server: welke dagen teruggaan en wat er verdwijnt. */
  terugzetUitleg?: string;
}

export type ActivityCategory =
  | 'users'
  | 'planning'
  | 'planning_codes'
  | 'services'
  | 'diversions'
  | 'updates'
  | 'auth'
  | 'leave'
  | 'swaps'
  // Systeem-acties (bv. backup-restore) — bestond al server-side (api/_lib/types.ts)
  // maar ontbrak hier, waardoor restore-events een lege badge kregen.
  | 'system';

export type ActivityEntityType =
  | 'user'
  | 'service'
  | 'diversion'
  | 'update'
  | 'swap'
  | 'leave'
  | 'planning_code'
  | 'shift';

export interface ActivityLogEntry {
  id: string;
  createdAt: string;
  actorName: string;
  actorRole: Role;
  category: ActivityCategory;
  action: string;
  details: string;
  /** Type van de entity die gewijzigd is (voor per-entity geschiedenis). Optional voor legacy. */
  entityType?: ActivityEntityType | null;
  /** ID van de entity (bv. shift-id, service-id). Optional voor legacy. */
  entityId?: string | null;
}

/** Verzendlijst (Beheer › Mails), spiegel van shared/schemas/mail.ts. */
export interface Verzendlijst { id: string; naam: string; adressen: string[]; }

export type View = 'dashboard' | 'mijn-dag' | 'omleidingen' | 'rooster' | 'updates' | 'beheer-roosters' | 'beheer-updates' | 'gebruikers' | 'toestellen' | 'beheer-omleidingen' | 'contacten' | 'dienstoverzicht' | 'ruil-verzoeken' | 'verlof-kalender' | 'verlof' | 'planning-matrix' | 'planning-codes' | 'activiteit' | 'beheer-debug' | 'ritblaadjes' | 'filmnummers' | 'documenten' | 'bezetting' | 'dekking' | 'ocpi-monitoring' | 'vervaldata' | 'ziekte' | 'instellingen' | 'designsysteem' | 'meldingen' | 'defecten' | 'werkprestaties' | 'voertuig-werken' | 'voertuigen' | 'dagafsluiting' | 'looncontrole' | 'dienstopbouw' | 'werkvoorraad' | 'vandaag' | 'rapporten' | 'beheer-mails' | 'dagtypekalender' | 'live-bussen';
