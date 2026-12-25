/**
 * De map in de bestandsopslag met de nachtelijke back-ups en de herstelpunten
 * van een import. Ze staat apart en haalt zelf niets op: backups.ts gebruikt
 * haar voor de back-ups, planning.ts voor de herstelpunten. Zo wijst
 * planning.ts niet meer terug naar backups.ts, dat zelf uit planning.ts leest.
 */
export const BACKUPS_BUCKET = "backups";
