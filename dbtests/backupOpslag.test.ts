/**
 * De nachtelijke back-up in de bucket `backups`, sinds 2026-12-04 in twee
 * vormen: plat (`.json`) en versleuteld (`.json.enc`). Met een nagebootste
 * opslag is niet te bewijzen dat bytes ongeschonden terugkomen, of dat de
 * lijst van de bucket beide vormen kent. Hier tegen een echte Storage:
 *  - de bytes van een versleuteld bestand komen exact terug en gaan met de
 *    wachtzin weer open;
 *  - "de laatste back-up" kiest over beide vormen heen;
 *  - de retentie ruimt beide vormen op en blijft van al het andere af.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { supabaseAdmin } from '../api/_lib/db';
import { getLatestBackup, storeBackup } from '../api/_lib/storage';
import { leesBackupTekst, verpakBackup } from '../api/_lib/backupBestand';

// De bucket van storeBackup en getLatestBackup (api/_lib/opslag/backups.ts).
const BACKUPS_BUCKET = 'backups';
const ZIN = 'proefzin-alleen-voor-deze-test';
// Eén moment voor het hele bestand: een run over middernacht (UTC) heen
// krijgt zo geen twee verschillende "vandaag".
const NU = Date.now();
const dag = (dagenGeleden: number) => new Date(NU - dagenGeleden * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const backupJson = (merk: string) => JSON.stringify({ exportedAt: `${dag(0)}T01:30:00.000Z`, version: 2, merk, collections: { users: [{ id: '1', name: 'Zoë Proef', role: 'admin' }] } });

const namenInBucket = async (): Promise<string[]> => {
  const { data, error } = await supabaseAdmin!.storage.from(BACKUPS_BUCKET).list(undefined, { limit: 1000 });
  if (error) throw new Error(`lijst van de bucket: ${error.message}`);
  return (data ?? []).map((f) => f.name).sort();
};

/** Rechtstreeks in de bucket, voorbij storeBackup: de stand van eerdere nachten. */
const leg = async (naam: string, inhoud: string | Buffer) => {
  const { error } = await supabaseAdmin!.storage.from(BACKUPS_BUCKET).upload(naam, typeof inhoud === 'string' ? Buffer.from(inhoud, 'utf8') : inhoud, { upsert: true });
  if (error) throw new Error(`${naam} klaarleggen: ${error.message}`);
};

beforeAll(async () => {
  // Bestaat de bucket al, dan geeft Storage een fout terug: dat is hier goed.
  await supabaseAdmin!.storage.createBucket(BACKUPS_BUCKET, { public: false });
});

beforeEach(async () => {
  const namen = await namenInBucket();
  if (namen.length > 0) {
    const { error } = await supabaseAdmin!.storage.from(BACKUPS_BUCKET).remove(namen);
    if (error) throw new Error(`bucket leegmaken: ${error.message}`);
  }
});

describe('back-up in de bucket, plat en versleuteld', () => {
  it('een versleuteld bestand komt byte voor byte terug en gaat met de wachtzin weer open', async () => {
    const json = backupJson('versleuteld');
    const verpakt = verpakBackup(`vhb-backup-${dag(0)}.json`, json, ZIN);
    expect(verpakt.versleuteld).toBe(true);
    await storeBackup(verpakt.filename, verpakt.inhoud);

    const terug = await getLatestBackup();
    expect(terug?.filename).toBe(`vhb-backup-${dag(0)}.json.enc`);
    expect(Buffer.isBuffer(terug!.body)).toBe(true);
    expect(Buffer.compare(terug!.body as Buffer, verpakt.inhoud as Buffer)).toBe(0);
    expect(leesBackupTekst(terug!, ZIN)).toBe(json);
    // Zonder wachtzin blijft het dicht (een andere wachtzin: src/backupBestand.test.ts).
    expect(() => leesBackupTekst(terug!, undefined)).toThrow('BACKUP_PASSPHRASE ontbreekt');
  });

  it('een plat bestand komt als tekst terug, letterlijk, met of zonder wachtzin in de omgeving', async () => {
    const json = backupJson('plat');
    const verpakt = verpakBackup(`vhb-backup-${dag(0)}.json`, json, undefined);
    await storeBackup(verpakt.filename, verpakt.inhoud);
    const terug = await getLatestBackup();
    expect(terug).toEqual({ filename: `vhb-backup-${dag(0)}.json`, body: json });
    expect(leesBackupTekst(terug!, ZIN)).toBe(json);
  });

  it('de laatste back-up kiest de nieuwste dag over beide vormen; op één dag wint de versleutelde', async () => {
    await leg(`vhb-backup-${dag(2)}.json`, backupJson('plat, eergisteren'));
    await leg(`vhb-backup-${dag(1)}.json.enc`, verpakBackup('x.json', backupJson('versleuteld, gisteren'), ZIN).inhoud);
    // Een herstelpunt van een import staat in dezelfde bucket en telt nooit mee.
    await leg(`import-herstelpunt-${dag(0)}T10-00-00.json`, '{"geen":"back-up"}');

    let laatste = await getLatestBackup();
    expect(laatste?.filename).toBe(`vhb-backup-${dag(1)}.json.enc`);
    expect(JSON.parse(leesBackupTekst(laatste!, ZIN)).merk).toBe('versleuteld, gisteren');

    await leg(`vhb-backup-${dag(0)}.json`, backupJson('plat, vandaag'));
    laatste = await getLatestBackup();
    expect(laatste?.filename).toBe(`vhb-backup-${dag(0)}.json`);
    expect(JSON.parse(leesBackupTekst(laatste!, ZIN)).merk).toBe('plat, vandaag');

    await leg(`vhb-backup-${dag(0)}.json.enc`, verpakBackup('x.json', backupJson('versleuteld, vandaag'), ZIN).inhoud);
    laatste = await getLatestBackup();
    expect(laatste?.filename).toBe(`vhb-backup-${dag(0)}.json.enc`);
    expect(JSON.parse(leesBackupTekst(laatste!, ZIN)).merk).toBe('versleuteld, vandaag');
  });

  it('de retentie ruimt oude back-ups in beide vormen op en laat de rest staan', async () => {
    await leg(`vhb-backup-${dag(40)}.json`, backupJson('oud, plat'));
    await leg(`vhb-backup-${dag(40)}.json.enc`, verpakBackup('x.json', backupJson('oud, versleuteld'), ZIN).inhoud);
    await leg(`vhb-backup-${dag(10)}.json`, backupJson('recent, plat'));
    await leg(`import-herstelpunt-${dag(40)}T10-00-00.json`, '{"geen":"back-up"}');

    const verpakt = verpakBackup(`vhb-backup-${dag(0)}.json`, backupJson('vannacht'), ZIN);
    const uitkomst = await storeBackup(verpakt.filename, verpakt.inhoud);
    expect(uitkomst).toEqual({ removedOld: 2 });
    expect(await namenInBucket()).toEqual([
      `import-herstelpunt-${dag(40)}T10-00-00.json`,
      `vhb-backup-${dag(10)}.json`,
      `vhb-backup-${dag(0)}.json.enc`,
    ].sort());
  });
});
