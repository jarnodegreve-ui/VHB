import { decryptOpensslCompatible, encryptOpensslCompatible } from "./backupCrypto.js";

/**
 * De vorm van de nachtelijke back-up in de bucket (04-12). Met
 * `BACKUP_PASSPHRASE` schrijft de cron het bestand versleuteld weg
 * (`vhb-backup-<datum>.json.enc`, hetzelfde OpenSSL-formaat als de wekelijkse
 * mailbijlage, zie backupCrypto.ts en docs/RESTORE.md); zonder wachtzin blijft
 * het platte JSON, want een back-up die er niet is, is erger dan een leesbare
 * in een privé bucket. De cron zegt in zijn hartslag welke van de twee het
 * werd.
 *
 * Lezen kan beide vormen, zodat de back-ups van vóór de omschakeling en die
 * van een omgeving zonder wachtzin leesbaar blijven. Ontsleutelen gebeurt
 * hier en niet in de opslaglaag: de opslag geeft terug wat er staat.
 */
/** De naam van een nachtelijke back-up in de bucket, in beide vormen: plat
 *  (`.json`) en versleuteld (`.json.enc`). Groep 1 is de datum. Elke lezer
 *  van de bucket (de retentie in `storeBackup`, `getLatestBackup`) gebruikt
 *  deze ene regel, zodat geen van beide vormen ooit "geen back-up" wordt. */
export const BACKUP_NAAM = /^vhb-backup-(\d{4}-\d{2}-\d{2})\.json(\.enc)?$/;

export type VerpakteBackup =
  | { filename: string; inhoud: Buffer; versleuteld: true }
  | { filename: string; inhoud: string; versleuteld: false };

/** `basisnaam` is de naam van de platte JSON (`vhb-backup-<datum>.json`). */
export const verpakBackup = (basisnaam: string, json: string, wachtzin: string | undefined): VerpakteBackup =>
  wachtzin
    ? { filename: `${basisnaam}.enc`, inhoud: encryptOpensslCompatible(json, wachtzin), versleuteld: true }
    : { filename: basisnaam, inhoud: json, versleuteld: false };

export const isVersleuteldeBackup = (filename: string): boolean => filename.endsWith(".enc");

/**
 * De JSON-tekst van een back-up uit de bucket, in beide vormen. Gooit met een
 * reden die in de alarmmail van de restore-proef kan staan: een versleuteld
 * bestand zonder wachtzin, of een wachtzin die niet past. De wachtzin zelf
 * komt nooit in een melding.
 */
export const leesBackupTekst = (backup: { filename: string; body: string | Uint8Array }, wachtzin: string | undefined): string => {
  if (!isVersleuteldeBackup(backup.filename)) {
    return typeof backup.body === "string" ? backup.body : Buffer.from(backup.body).toString("utf8");
  }
  if (!wachtzin) {
    throw new Error(`${backup.filename} is versleuteld en BACKUP_PASSPHRASE ontbreekt in deze omgeving`);
  }
  // Een versleuteld bestand is bytes; komt het toch als tekst binnen, dan is
  // het onderweg als tekst gelezen en zijn de bytes verloren.
  if (typeof backup.body === "string") {
    throw new Error(`${backup.filename} is versleuteld maar kwam als tekst binnen, niet als bytes`);
  }
  const mislukt = () => new Error(`${backup.filename} ontsleutelen mislukt: de wachtzin past niet of het bestand is beschadigd`);
  let tekst: string;
  try {
    tekst = decryptOpensslCompatible(Buffer.from(backup.body), wachtzin);
  } catch {
    throw mislukt();
  }
  // AES-CBC heeft geen echtheidscontrole: een verkeerde wachtzin gooit meestal
  // (ongeldige opvulling), maar levert ongeveer één keer op 256 gewoon ruis op.
  // Een back-up is altijd één JSON-object, dus ruis valt hier door de mand.
  if (!tekst.startsWith("{")) throw mislukt();
  return tekst;
};
