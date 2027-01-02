/**
 * Wat er van elke tabel in de back-up komt. Eén regel per tabel, ook voor wat
 * bewust niet meegaat: zo kan een nieuwe tabel nooit stil ontbreken
 * (src/backupLijst.test.ts vergelijkt met de migraties en met productie).
 *
 * `in`: zat er al in, onder deze sleutel van het bestand.
 * `naslag`: staat in `naslag` onder de naam van de tabel, gesorteerd op haar
 *   hele sleutel. Voorlopig alleen om op te zoeken: een herstel zet deze delen
 *   niet terug. Zonder `kolommen` gaan alle kolommen mee.
 * `niet`: bewust niet, met de reden.
 */
export type NaslagDeel = { sorteer: string[]; kolommen?: string; houd?: (rij: Record<string, unknown>) => boolean };
export type BackupKeuze = { in: string } | { naslag: NaslagDeel } | { niet: string };

/** De instellingen in app_settings, op naam. Alleen wat hier op `true` staat gaat mee. */
export const INSTELLINGEN: Record<string, true | { niet: string }> = {
  device_gate: true,
  filmnummers: true,
  loon: true,
  mail_instellingen: true,
  onderhoud: true,
  ritblad_mededeling: true,
  verlof_feestdagen: true,
  verlof_limieten: true,
  verlof_toegang: true,
  verzendlijsten: true,
  rooster_melding_wachtrij: { niet: "wachtrij van enkele minuten" },
  tweede_stap_stand: { niet: "werkstand, bouwt zichzelf opnieuw op" },
};

// Van een laadbeurt gaat `raw` niet mee: dat weegt tot 13 kB per beurt. Wat
// het portaal er los uit toont wel. De meetpunten binnen een beurt vallen dus
// weg; de dagpieken blijven in ocpi_dagpieken.
const LAADBEURT = "country_code,party_id,id,status,start_date_time,end_date_time,kwh,currency,total_cost_excl_vat,total_cost_incl_vat,"
  + "location_id,evse_uid,connector_id,auth_method,last_updated,synced_at,"
  + "storingsklasse:raw->custom->>technicalFailClassification,voertuigmodel:raw->custom->vehicle->>model";

const op = (...sorteer: string[]): BackupKeuze => ({ naslag: { sorteer } });

export const BACKUP_TABELLEN: Record<string, BackupKeuze> = {
  // Zat er al in.
  users: { in: "users" },
  planning: { in: "planning" },
  services: { in: "services" },
  dienstregelingen: { in: "dienstregelingen" },
  diversions: { in: "diversions" },
  updates: { in: "updates" },
  leave: { in: "leave" },
  swaps: { in: "swaps" },
  planning_codes: { in: "planningCodes" },
  planning_matrix_rows: { in: "planningMatrixRows" },
  coverage_expectations: { in: "coverageExpectations" },
  activity_log: { in: "activityLog" },
  // In de back-up van de nacht wel, in de download niet (handmatigeBackup.ts).
  ocpi_registration: { in: "ocpiRegistration" },
  user_documents: { in: "userDocuments" },
  ritblaadje: { in: "ritbladen" },

  // Techniek en personeel.
  vehicles: op("id"),
  vehicle_defects: op("id"),
  vehicle_expiries: op("vehicle_id", "soort"),
  vehicle_work: op("id"),
  user_expiries: op("user_id", "soort"),
  // Planning en dienstopbouw.
  planning_notes: op("driver_id", "date"),
  dagtype_codes: op("code"),
  dagtype_kalender: op("datum"),
  service_segment_imports: op("id"),
  // Loon en dagafsluiting.
  loon_codes: op("code"),
  loon_medewerkers: op("user_id"),
  dag_afsluitingen: op("datum"),
  dag_prestaties: op("id"),
  // Instellingen, berichten en toestellen.
  app_settings: { naslag: { sorteer: ["key"], houd: (rij) => INSTELLINGEN[String(rij.key)] === true } },
  meldingen: op("id"),
  update_reads: op("update_id", "user_id"),
  user_devices: { naslag: { sorteer: ["user_id", "device_token"], kolommen: "user_id,name,status,created_at,last_seen_at,approved_at,approved_by" } },
  // Wat het snelst groeit het laatst: raakt de tijd op, dan staat de rest er al in.
  ocpi_dagpieken: op("dag"),
  service_segments: op("id"),
  ocpi_sessions: { naslag: { sorteer: ["country_code", "party_id", "id"], kolommen: LAADBEURT } },

  // Bewust niet.
  planning_matrix_import_history: { niet: "verwijst naar herstelpunten die zelf al een volledige stand zijn" },
  ocpi_locations: { niet: "toestand van nu, komt vanzelf terug bij het ophalen" },
  ocpi_evses: { niet: "toestand van nu, komt vanzelf terug bij het ophalen" },
  ocpi_connectors: { niet: "toestand van nu, komt vanzelf terug bij het ophalen" },
  ocpi_power_snapshots: { niet: "metingen per kwartier, de dagpieken gaan wel mee" },
  ocpi_cdrs: { niet: "wordt niet meer gevuld en door niets gelezen" },
  client_errors: { niet: "foutenlogboek, na een maand opgeruimd" },
  client_error_status: { niet: "hoort bij het foutenlogboek" },
  mail_log: { niet: "verzendlogboek, geen gegevens van het bedrijf" },
  planning_version: { niet: "teller van het portaal, loopt vanzelf verder" },
  schema_migraties: { niet: "volgt uit de migraties in de repo" },
  user_presence: { niet: "wie nu online is, zegt later niets meer" },
  push_subscriptions: { niet: "hoort bij een toestel, dat meldt zich vanzelf opnieuw aan" },
  // Alleen op productie, van vóór de migraties in de repo; het portaal leest ze niet.
  chauffeur_ids: { niet: "oude tabel, het portaal leest ze niet" },
  dienst_loops: { niet: "oude tabel, het portaal leest ze niet" },
  loop_vehicle_defaults: { niet: "oude tabel, het portaal leest ze niet" },
  service_loops: { niet: "oude tabel, het portaal leest ze niet" },
  vehicles_chargeye_oud: { niet: "vorige versie van vehicles" },
};

/** De nieuwe delen, in de volgorde van de lijst. */
export const naslagDelen = (): Array<NaslagDeel & { tabel: string }> =>
  Object.entries(BACKUP_TABELLEN).flatMap(([tabel, keuze]) => ("naslag" in keuze ? [{ tabel, ...keuze.naslag }] : []));

/**
 * Hoe een deel heet voor wie de back-up zelf downloadt, onder zijn sleutel in
 * `delen`. Een collectie staat er niet bij: ontbreekt die, dan komt er geen
 * bestand. De registratie van het laadplein ook niet: die blijft bewust uit de
 * download, en haar naam hoort niet in de kop of op het scherm.
 */
const DEELNAMEN: Record<string, string> = {
  authUsers: "e-mailadressen van de accounts",
  userDocuments: "lijst van de documenten",
  // De oude bundel en die per dienstregelingversie: voor wie dit leest hetzelfde.
  ritblaadje: "lijst van de ritbladen",
  ritbladen: "lijst van de ritbladen",
  vehicles: "voertuigen",
  vehicle_defects: "defecten",
  vehicle_expiries: "vervaldata van voertuigen",
  vehicle_work: "werkprestaties",
  user_expiries: "vervaldata van medewerkers",
  planning_notes: "dienstnotities",
  dagtype_codes: "dagtypes",
  dagtype_kalender: "dagtypekalender",
  service_segment_imports: "imports van de dienstopbouw",
  loon_codes: "looncodes",
  loon_medewerkers: "matricules",
  dag_afsluitingen: "dagafsluitingen",
  dag_prestaties: "dagadministratie",
  app_settings: "instellingen",
  meldingen: "meldingen",
  update_reads: "leesbevestigingen van updates",
  user_devices: "toestellen",
  ocpi_dagpieken: "dagpieken van het laden",
  service_segments: "dienstopbouw",
  ocpi_sessions: "laadsessies",
};

/** De delen die niet gelezen konden worden, in gewone woorden en elk één keer.
 *  Wat bewust wegblijft (`weggelaten`) is geen gat. */
export const ontbrekendeDelen = (delen: Record<string, object>): string[] =>
  [...new Set(Object.entries(delen).filter(([, deel]) => "ontbreekt" in deel).map(([naam]) => DEELNAMEN[naam] ?? "een ander deel"))];
