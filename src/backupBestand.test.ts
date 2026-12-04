// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { createCipheriv, pbkdf2Sync } from 'node:crypto';
import { BACKUP_NAAM, isVersleuteldeBackup, leesBackupTekst, verpakBackup } from '../api/_lib/backupBestand';
import { encryptOpensslCompatible } from '../api/_lib/backupCrypto';

const JSON_TEKST = '{"exportedAt":"2026-12-04T01:30:00.000Z","collections":{"users":[{"id":"1"}]}}';
const ZIN = 'proefzin-alleen-voor-deze-test';

/**
 * Het bestandsformaat, hier los van backupCrypto.ts nagebouwd en met een vast
 * zout: "Salted__" + 8 bytes zout + AES-256-CBC, sleutel en IV uit
 * PBKDF2-SHA256 met 200.000 rondes (wat `openssl enc -pbkdf2 -iter 200000`
 * schrijft). Met een vast zout ligt elke uitkomst vast, ook die van een
 * verkeerde wachtzin: AES-CBC gooit daar meestal, maar niet altijd.
 */
const vastBestand = (tekst: string, zin: string): Buffer => {
  const zout = Buffer.from('vhbzout1', 'ascii');
  const sleutelIv = pbkdf2Sync(zin, zout, 200_000, 48, 'sha256');
  const cipher = createCipheriv('aes-256-cbc', sleutelIv.subarray(0, 32), sleutelIv.subarray(32, 48));
  return Buffer.concat([Buffer.from('Salted__', 'ascii'), zout, cipher.update(tekst, 'utf8'), cipher.final()]);
};

describe('de vorm van de back-up in de bucket', () => {
  it('met wachtzin: .json.enc en bytes in het OpenSSL-formaat; zonder: de platte JSON onder de oude naam', () => {
    const versleuteld = verpakBackup('vhb-backup-2026-12-04.json', JSON_TEKST, ZIN);
    expect(versleuteld).toMatchObject({ filename: 'vhb-backup-2026-12-04.json.enc', versleuteld: true });
    expect(Buffer.isBuffer(versleuteld.inhoud)).toBe(true);
    expect((versleuteld.inhoud as Buffer).subarray(0, 8).toString('ascii')).toBe('Salted__');
    expect((versleuteld.inhoud as Buffer).toString('latin1')).not.toContain('collections');

    expect(verpakBackup('vhb-backup-2026-12-04.json', JSON_TEKST, undefined)).toEqual({ filename: 'vhb-backup-2026-12-04.json', inhoud: JSON_TEKST, versleuteld: false });
    // Een lege wachtzin is geen wachtzin: niet "versleutelen" met niets.
    expect(verpakBackup('vhb-backup-2026-12-04.json', JSON_TEKST, '')).toMatchObject({ versleuteld: false });
  });

  it('rondgang: wat verpakt is, komt er met dezelfde wachtzin letterlijk weer uit', () => {
    const { filename, inhoud } = verpakBackup('vhb-backup-2026-12-04.json', JSON_TEKST, ZIN);
    expect(leesBackupTekst({ filename, body: inhoud }, ZIN)).toBe(JSON_TEKST);
    // Ook als de bytes als Uint8Array uit de opslag komen.
    expect(leesBackupTekst({ filename, body: new Uint8Array(inhoud as Buffer) }, ZIN)).toBe(JSON_TEKST);
  });

  it('een plat bestand heeft geen wachtzin nodig, en een aanwezige wachtzin stoort niet', () => {
    expect(leesBackupTekst({ filename: 'vhb-backup-2026-11-30.json', body: JSON_TEKST }, undefined)).toBe(JSON_TEKST);
    expect(leesBackupTekst({ filename: 'vhb-backup-2026-11-30.json', body: JSON_TEKST }, ZIN)).toBe(JSON_TEKST);
    expect(leesBackupTekst({ filename: 'vhb-backup-2026-11-30.json', body: Buffer.from(JSON_TEKST, 'utf8') }, undefined)).toBe(JSON_TEKST);
  });

  it('versleuteld zonder wachtzin, of als tekst gelezen: een fout die zegt wat er scheelt', () => {
    const { filename, inhoud } = verpakBackup('vhb-backup-2026-12-04.json', JSON_TEKST, ZIN);
    expect(() => leesBackupTekst({ filename, body: inhoud }, undefined)).toThrow('vhb-backup-2026-12-04.json.enc is versleuteld en BACKUP_PASSPHRASE ontbreekt in deze omgeving');
    expect(() => leesBackupTekst({ filename, body: (inhoud as Buffer).toString('utf8') }, ZIN)).toThrow('kwam als tekst binnen, niet als bytes');
  });

  it('een andere wachtzin of een beschadigd bestand: nooit de inhoud, altijd dezelfde fout zonder wachtzin erin', () => {
    const { filename, inhoud } = verpakBackup('vhb-backup-2026-12-04.json', JSON_TEKST, ZIN);
    const fout = 'vhb-backup-2026-12-04.json.enc ontsleutelen mislukt: de wachtzin past niet of het bestand is beschadigd';
    // Een bestand in het formaat van openssl, hier zelf gebouwd: de juiste
    // wachtzin opent het, een andere niet.
    expect(leesBackupTekst({ filename, body: vastBestand(JSON_TEKST, ZIN) }, ZIN)).toBe(JSON_TEKST);
    expect(() => leesBackupTekst({ filename, body: vastBestand(JSON_TEKST, ZIN) }, 'een-andere-zin')).toThrow(fout);
    // AES-CBC heeft geen echtheidscontrole: een verkeerde wachtzin geeft soms
    // ruis in plaats van een fout. Dat geval, zonder toeval nagespeeld: een
    // bestand dat netjes ontsleutelt maar geen JSON-object is.
    expect(() => leesBackupTekst({ filename, body: vastBestand('ruis, geen accolade vooraan', ZIN) }, ZIN)).toThrow(fout);
    expect(() => leesBackupTekst({ filename, body: encryptOpensslCompatible('[1,2,3]', ZIN) }, ZIN)).toThrow(fout);
    // Geen OpenSSL-kop, en een bestand dat halverwege is afgebroken.
    expect(() => leesBackupTekst({ filename, body: Buffer.from('dit is geen versleuteld bestand') }, ZIN)).toThrow(fout);
    expect(() => leesBackupTekst({ filename, body: (inhoud as Buffer).subarray(0, 40) }, ZIN)).toThrow(fout);
  });

  it('de naamregel herkent beide vormen en niets anders in de bucket', () => {
    expect('vhb-backup-2026-12-04.json'.match(BACKUP_NAAM)?.[1]).toBe('2026-12-04');
    expect('vhb-backup-2026-12-04.json.enc'.match(BACKUP_NAAM)?.[1]).toBe('2026-12-04');
    for (const naam of ['import-herstelpunt-2026-12-04T10-00-00.json', 'vhb-backup-2026-12-04.json.enc.bak', 'vhb-backup-2026-12-04.enc', 'x-vhb-backup-2026-12-04.json', 'vhb-backup-2026-12-04.json.encx']) {
      expect(BACKUP_NAAM.test(naam)).toBe(false);
    }
    expect(isVersleuteldeBackup('vhb-backup-2026-12-04.json.enc')).toBe(true);
    expect(isVersleuteldeBackup('vhb-backup-2026-12-04.json')).toBe(false);
    // Van één dag sorteert de versleutelde vorm achteraan: "de nieuwste" kiest die.
    expect(['vhb-backup-2026-12-04.json.enc', 'vhb-backup-2026-12-04.json', 'vhb-backup-2026-12-03.json.enc'].sort().at(-1)).toBe('vhb-backup-2026-12-04.json.enc');
  });
});
