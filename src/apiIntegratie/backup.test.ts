// @vitest-environment node
import {
  api,
  mem,
} from './harnas';
import { describe, it, expect, vi } from 'vitest';
import { herstelVerzending } from '../lib/herstelBestand';
import { decryptOpensslCompatible } from '../../api/_lib/backupCrypto';

describe('restore vanuit back-up', () => {
  const backup = (collections: any) => ({ exportedAt: '2026-06-13T02:00:00Z', version: 1, collections });

  it('is alleen toegankelijk voor admins (403 voor planner)', async () => {
    const res = await api('POST', '/api/restore', { token: 'tok-planner', body: backup({ users: mem.users }) });
    expect(res.status).toBe(403);
  });

  it('weigert een payload zonder collections (400)', async () => {
    const res = await api('POST', '/api/restore', { token: 'tok-admin', body: { exportedAt: 'x', version: 1 } });
    expect(res.status).toBe(400);
  });

  it('weigert een back-up zonder admin-account (400)', async () => {
    const zonderAdmin = [{ id: '9', name: 'X', email: 'x@vhb.be', role: 'chauffeur', isActive: true }];
    const res = await api('POST', '/api/restore', { token: 'tok-admin', body: backup({ users: zonderAdmin }) });
    expect(res.status).toBe(400);
    expect(res.json.error).toMatch(/admin/i);
  });

  it('zet de collecties terug en geeft een samenvatting', async () => {
    const nieuweServices = mem.services.slice(0, 2);
    const res = await api('POST', '/api/restore', {
      token: 'tok-admin',
      body: backup({ users: mem.users, services: nieuweServices, leave: [] }),
    });
    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect(res.json.summary.services).toBe(2);
    expect(res.json.summary.leave).toBe(0);
    expect(mem.services).toHaveLength(2);
    expect(mem.leave).toHaveLength(0);
    // De restore-actie staat in de audit-log.
    expect(mem.activity.find((a) => a.action === 'Back-up hersteld')).toBeTruthy();
  });
});

// De vorm die getPlanningCodesData geeft: zes velden, geen id.
const PLANNINGSCODES_ZOALS_DE_EXPORT = [
  { code: 'bv', category: 'leave', description: 'Betaald verlof', countsAsShift: false, isPaidAbsence: true, isDayOff: false },
  { code: 'vrij', category: 'absence', description: 'Geen dienst', countsAsShift: false, isPaidAbsence: false, isDayOff: true },
];

describe('droge herstelrun (POST /api/restore?droog=1)', () => {
  const backup = (collections: any) => ({ exportedAt: new Date().toISOString(), version: 2, collections });

  it('zegt wat een herstel zou doen en schrijft niets', async () => {
    const voor = { services: mem.services.length, leave: mem.leave.length, log: mem.activity.length };
    const res = await api('POST', '/api/restore?droog=1', {
      token: 'tok-admin',
      body: backup({ users: mem.users, services: mem.services.slice(0, 1), leave: [] }),
    });
    expect(res.status).toBe(200);
    expect(res.json.droog).toBe(true);
    const services = res.json.plan.regels.find((r: any) => r.collectie === 'services');
    expect(services).toMatchObject({ backup: 1, live: voor.services, weg: voor.services - 1, blijft: 1 });
    expect(res.json.plan.blokkades).toEqual([]);
    // Niets geschreven, ook geen logregel.
    expect(mem.services).toHaveLength(voor.services);
    expect(mem.leave).toHaveLength(voor.leave);
    expect(mem.activity).toHaveLength(voor.log);
  });

  it('is alleen voor admins', async () => {
    const res = await api('POST', '/api/restore?droog=1', { token: 'tok-planner', body: backup({ users: mem.users }) });
    expect(res.status).toBe(403);
  });

  it('een back-up met dubbele id’s wordt ook bij een echt herstel geweigerd, vóór er iets geschreven is', async () => {
    const voor = mem.services.length;
    const dubbel = [mem.services[0], mem.services[0]];
    const droog = await api('POST', '/api/restore?droog=1', { token: 'tok-admin', body: backup({ users: mem.users, services: dubbel }) });
    expect(droog.json.plan.blokkades.join(' ')).toMatch(/dubbele id/);
    const echt = await api('POST', '/api/restore', { token: 'tok-admin', body: backup({ users: mem.users, services: dubbel }) });
    expect(echt.status).toBe(400);
    expect(echt.json.error).toMatch(/dubbele id/);
    expect(mem.services).toHaveLength(voor);
  });

  // Regressie 01-10: de planningscodes hebben geen id (de code is de sleutel),
  // de droge run eiste er een. Elke back-up van het portaal zelf was daardoor
  // geblokkeerd, in de restore-proef en bij een echt herstel.
  it('de back-up die het portaal zelf maakt is zonder blokkade terug te zetten, ook de planningscodes', async () => {
    mem.planningCodes = PLANNINGSCODES_ZOALS_DE_EXPORT;
    const eigen = await api('GET', '/api/backup', { token: 'tok-admin' });
    const droog = await api('POST', '/api/restore?droog=1', { token: 'tok-admin', body: eigen.json });
    expect(droog.json.plan.blokkades).toEqual([]);
    expect(droog.json.plan.regels.find((r: any) => r.collectie === 'planningCodes')).toMatchObject({ backup: 2, live: 2, erbij: 0, weg: 0, blijft: 2 });
    const echt = await api('POST', '/api/restore', { token: 'tok-admin', body: eigen.json });
    expect(echt.status).toBe(200);
    expect(echt.json.summary.planningCodes).toBe(2);
  });

  it('een herstel via het beheerscherm zet ook de dienstregelingversies terug (16-10)', async () => {
    const eigen = await api('GET', '/api/backup', { token: 'tok-admin' });
    expect(eigen.json.collections.dienstregelingen.map((v: any) => v.id)).toEqual(['dr-sep']);
    // Wat het scherm opstuurt (herstelVerzending), niet het hele bestand.
    const verzending = herstelVerzending(eigen.json);
    expect(verzending.collections.dienstregelingen).toEqual(eigen.json.collections.dienstregelingen);
    // Intussen is de versie weg; het herstel brengt ze terug.
    mem.dienstregelingen = [];
    const droog = await api('POST', '/api/restore?droog=1', { token: 'tok-admin', body: verzending });
    expect(droog.json.plan.blokkades).toEqual([]);
    expect(droog.json.plan.regels.find((r: any) => r.collectie === 'dienstregelingen')).toMatchObject({ inBackup: true, backup: 1, live: 0, erbij: 1, weg: 0 });
    const echt = await api('POST', '/api/restore', { token: 'tok-admin', body: verzending });
    expect(echt.status).toBe(200);
    expect(echt.json.summary.dienstregelingen).toBe(1);
    expect(mem.dienstregelingen.map((v: any) => v.id)).toEqual(['dr-sep']);
  });
});

describe('maandelijkse restore-proef (cron)', () => {
  const CRON = { headers: { Authorization: 'Bearer test-cron-secret' } };

  it('slaagt op de back-up van de nachtcron, met planningscodes erin, en mailt dan niets', async () => {
    mem.planningCodes = PLANNINGSCODES_ZOALS_DE_EXPORT;
    expect((await api('GET', '/api/cron/backup', CRON)).status).toBe(200);
    mem.emailsSent = [];
    const res = await api('GET', '/api/cron/restore-proef', CRON);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ success: true, filename: mem.laatsteBackup!.filename });
    expect(mem.emailsSent).toHaveLength(0);
    expect(mem.hartslagen.at(-1)).toMatchObject({ naam: 'restore-proef' });
    expect(mem.hartslagen.at(-1)!.details).toContain('droge herstelrun geslaagd');
  });

  it('alarmeert per mail als de laatste back-up niet te herstellen is', async () => {
    await api('GET', '/api/cron/backup', CRON);
    const payload = JSON.parse(mem.laatsteBackup!.body as string);
    payload.collections.services = [payload.collections.services[0], payload.collections.services[0]];
    mem.laatsteBackup = { filename: mem.laatsteBackup!.filename, body: JSON.stringify(payload) };
    mem.emailsSent = [];
    const res = await api('GET', '/api/cron/restore-proef', CRON);
    expect(res.json.success).toBe(false);
    expect(res.json.issues).toEqual(["droge herstelrun: 'services': 1 dubbele id (d1)"]);
    expect(mem.emailsSent.filter((e) => e.context === 'restore-proef')).toHaveLength(1);
    expect(mem.hartslagen.at(-1)!.details).toMatch(/^GEFAALD: /);
  });

  it('een bestand met geldige JSON die geen back-up is (null) is een alarm, geen geslaagde proef', async () => {
    await api('GET', '/api/cron/backup', CRON);
    mem.laatsteBackup = { filename: mem.laatsteBackup!.filename, body: 'null' };
    mem.emailsSent = [];
    const res = await api('GET', '/api/cron/restore-proef', CRON);
    expect(res.json.success).toBe(false);
    expect(res.json.issues).toEqual([`${mem.laatsteBackup!.filename} bevat geen back-up (de JSON is geen object)`]);
    expect(mem.emailsSent.filter((e) => e.context === 'restore-proef')).toHaveLength(1);
  });

  it('is alleen voor de cron (401 zonder secret)', async () => {
    expect((await api('GET', '/api/cron/restore-proef')).status).toBe(401);
  });
});

// De nachtelijke back-up in de bucket: met BACKUP_PASSPHRASE versleuteld
// (.json.enc), zonder blijft het platte JSON. De opslag is hier nagebootst,
// het verpakken en ontsleutelen (api/_lib/backupBestand.ts) draait echt.
describe('nachtelijke back-up, versleuteld in de bucket', () => {
  const CRON = { headers: { Authorization: 'Bearer test-cron-secret' } };
  const ZIN = 'proefzin-alleen-voor-deze-test';
  const metOmgeving = async (waarden: Record<string, string | undefined>, fn: () => Promise<void>) => {
    const vorig = Object.fromEntries(Object.keys(waarden).map((k) => [k, process.env[k]]));
    const zet = (bron: Record<string, string | undefined>) => {
      for (const [k, v] of Object.entries(bron)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    };
    zet(waarden);
    try {
      await fn();
    } finally {
      zet(vorig);
    }
  };
  const bytes = () => mem.laatsteBackup!.body as Buffer;
  // De hartslagen lopen door over de proeven heen: de laatste is die van deze run.
  const laatsteHartslag = () => mem.hartslagen.filter((h) => h.naam === 'backup').at(-1)!.details;

  it('met wachtzin: het bestand heet .json.enc, is niet leesbaar en gaat met de wachtzin weer open', async () => {
    await metOmgeving({ BACKUP_PASSPHRASE: ZIN }, async () => {
      const res = await api('GET', '/api/cron/backup', CRON);
      expect(res.status).toBe(200);
      expect(res.json).toMatchObject({ success: true, versleuteld: true });
      expect(res.json.filename).toMatch(/^vhb-backup-\d{4}-\d{2}-\d{2}\.json\.enc$/);
      expect(mem.storedBackups).toEqual([{ filename: res.json.filename, size: expect.any(Number) }]);
      expect(Buffer.isBuffer(mem.laatsteBackup!.body)).toBe(true);
      expect(bytes().subarray(0, 8).toString('ascii')).toBe('Salted__');
      // Niets van de inhoud staat leesbaar in de bytes.
      const ruw = bytes().toString('latin1');
      expect(ruw).not.toContain('collections');
      for (const u of mem.users) expect(ruw).not.toContain(u.email);
      const terug = JSON.parse(decryptOpensslCompatible(bytes(), ZIN));
      expect(terug.collections.users).toHaveLength(mem.users.length);
      expect(laatsteHartslag()).not.toContain('onversleuteld');
    });
  });

  it('zonder wachtzin: de back-up komt er toch, als platte JSON, en de hartslag zegt het', async () => {
    await metOmgeving({ BACKUP_PASSPHRASE: undefined }, async () => {
      const res = await api('GET', '/api/cron/backup', CRON);
      expect(res.status).toBe(200);
      expect(res.json).toMatchObject({ success: true, versleuteld: false });
      expect(res.json.filename).toMatch(/^vhb-backup-\d{4}-\d{2}-\d{2}\.json$/);
      expect(typeof mem.laatsteBackup!.body).toBe('string');
      expect(laatsteHartslag()).toContain('onversleuteld: BACKUP_PASSPHRASE ontbreekt');
    });
  });

  it('de restore-proef leest een versleutelde back-up terug en draait de droge herstelrun', async () => {
    await metOmgeving({ BACKUP_PASSPHRASE: ZIN }, async () => {
      mem.planningCodes = PLANNINGSCODES_ZOALS_DE_EXPORT;
      await api('GET', '/api/cron/backup', CRON);
      mem.emailsSent = [];
      const res = await api('GET', '/api/cron/restore-proef', CRON);
      expect(res.json).toMatchObject({ success: true, filename: mem.laatsteBackup!.filename });
      expect(res.json.filename).toMatch(/\.json\.enc$/);
      expect(res.json.drogeRun).toMatch(/records over \d+ collecties herstelbaar/);
      expect(mem.emailsSent).toHaveLength(0);
    });
  });

  it('versleuteld bestand en de wachtzin is weg: de proef alarmeert en zegt waarom', async () => {
    await metOmgeving({ BACKUP_PASSPHRASE: ZIN }, async () => {
      await api('GET', '/api/cron/backup', CRON);
    });
    await metOmgeving({ BACKUP_PASSPHRASE: undefined }, async () => {
      mem.emailsSent = [];
      const res = await api('GET', '/api/cron/restore-proef', CRON);
      expect(res.json.success).toBe(false);
      expect(res.json.issues).toEqual([`${mem.laatsteBackup!.filename} is versleuteld en BACKUP_PASSPHRASE ontbreekt in deze omgeving`]);
      expect(mem.emailsSent.filter((e) => e.context === 'restore-proef')).toHaveLength(1);
      expect(mem.hartslagen.at(-1)!.details).toMatch(/^GEFAALD: /);
    });
  });

  it('versleuteld bestand en een andere wachtzin: de proef alarmeert, zonder een wachtzin te noemen', async () => {
    await metOmgeving({ BACKUP_PASSPHRASE: ZIN }, async () => {
      await api('GET', '/api/cron/backup', CRON);
    });
    await metOmgeving({ BACKUP_PASSPHRASE: 'een-andere-zin' }, async () => {
      mem.emailsSent = [];
      const res = await api('GET', '/api/cron/restore-proef', CRON);
      expect(res.json.success).toBe(false);
      // Eén melding die het bestand noemt. Bijna altijd "ontsleutelen
      // mislukt"; AES-CBC geeft bij een verkeerde wachtzin heel af en toe ruis
      // die toevallig met een accolade begint, en dan is het "geen geldige JSON".
      expect(res.json.issues).toHaveLength(1);
      expect(res.json.issues[0]).toMatch(new RegExp(`^${mem.laatsteBackup!.filename.replaceAll('.', '\\.')} (ontsleutelen mislukt: de wachtzin past niet of het bestand is beschadigd|is geen geldige JSON)$`));
      const mail = mem.emailsSent.filter((e) => e.context === 'restore-proef');
      expect(mail).toHaveLength(1);
      expect(`${res.json.issues.join(' ')} ${mail[0].text}`).not.toMatch(/proefzin-alleen|een-andere-zin/);
    });
  });

  it('een platte back-up van vóór de omschakeling blijft leesbaar, ook met een wachtzin in de omgeving', async () => {
    await metOmgeving({ BACKUP_PASSPHRASE: undefined }, async () => {
      mem.planningCodes = PLANNINGSCODES_ZOALS_DE_EXPORT;
      await api('GET', '/api/cron/backup', CRON);
    });
    await metOmgeving({ BACKUP_PASSPHRASE: ZIN }, async () => {
      mem.emailsSent = [];
      const res = await api('GET', '/api/cron/restore-proef', CRON);
      expect(res.json).toMatchObject({ success: true });
      expect(res.json.filename).toMatch(/\.json$/);
      expect(mem.emailsSent).toHaveLength(0);
    });
  });

  it('zondag: de mailbijlage is byte voor byte het bestand uit de bucket, onder dezelfde naam', async () => {
    vi.setSystemTime(new Date('2026-06-14T02:00:00Z'));
    await metOmgeving({ BACKUP_PASSPHRASE: ZIN, ALERT_EMAIL: 'alerts@vhb.be' }, async () => {
      mem.emailsSent = [];
      const res = await api('GET', '/api/cron/backup', CRON);
      expect(res.json).toMatchObject({ success: true, filename: 'vhb-backup-2026-06-14.json.enc' });
      const mail = mem.emailsSent.filter((e) => e.context === 'weekly-backup');
      expect(mail).toHaveLength(1);
      expect(mail[0].attachments).toHaveLength(1);
      expect(mail[0].attachments![0].filename).toBe('vhb-backup-2026-06-14.json.enc');
      expect(Buffer.compare(mail[0].attachments![0].content as Buffer, bytes())).toBe(0);
      // De uitleg in de mail noemt het bestand één keer met .enc, niet twee keer.
      expect(mail[0].text).toContain('-in vhb-backup-2026-06-14.json.enc -out vhb-backup-2026-06-14.json');
      expect(mail[0].text).not.toContain('.enc.enc');
    });
  });

  it('zondag zonder wachtzin: geen mail, de platte back-up staat er wel', async () => {
    vi.setSystemTime(new Date('2026-06-14T02:00:00Z'));
    await metOmgeving({ BACKUP_PASSPHRASE: undefined, ALERT_EMAIL: 'alerts@vhb.be' }, async () => {
      mem.emailsSent = [];
      const res = await api('GET', '/api/cron/backup', CRON);
      expect(res.json).toMatchObject({ success: true, versleuteld: false, mailedOffsite: false, filename: 'vhb-backup-2026-06-14.json' });
      expect(mem.emailsSent.filter((e) => e.context === 'weekly-backup')).toHaveLength(0);
    });
  });
});

describe('back-up export', () => {
  it('is alleen toegankelijk voor admins (403 voor planner/chauffeur)', async () => {
    const planner = await api('GET', '/api/backup', { token: 'tok-planner' });
    expect(planner.status).toBe(403);
    const chauffeur = await api('GET', '/api/backup', { token: 'tok-a' });
    expect(chauffeur.status).toBe(403);
  });

  it('cron-route weigert zonder of met fout secret (401), draait met juist secret', async () => {
    const zonder = await api('GET', '/api/cron/backup');
    expect(zonder.status).toBe(401);
    const fout = await api('GET', '/api/cron/backup', { headers: { Authorization: 'Bearer verkeerd' } });
    expect(fout.status).toBe(401);

    const goed = await api('GET', '/api/cron/backup', { headers: { Authorization: 'Bearer test-cron-secret' } });
    expect(goed.status).toBe(200);
    expect(goed.json.success).toBe(true);
    expect(mem.storedBackups).toHaveLength(1);
    expect(mem.storedBackups[0].filename).toMatch(/^vhb-backup-\d{4}-\d{2}-\d{2}\.json$/);
    expect(mem.storedBackups[0].size).toBeGreaterThan(100);
    // Integriteitscheck: seed heeft een admin + alle collecties → ok.
    expect(goed.json.integrity.ok).toBe(true);
  });

  // Tegenlezing 29-09, punt 3: de opruiming van de bijlagen praat met
  // Storage en het log. Blijft daar iets hangen, dan mag dat nooit lezen als
  // een mislukte back-up.
  it('schrijft de heartbeat van de back-up vóór de opruiming van de bijlagen begint', async () => {
    const res = await api('GET', '/api/cron/backup', { headers: { Authorization: 'Bearer test-cron-secret' } });
    expect(res.status).toBe(200);
    expect(mem.cronVolgorde[0]).toBe('heartbeat: backup');
    // Ook vóór de retentie (05-11): die praat met de database en mag bij een
    // hapering evenmin als een mislukte back-up lezen.
    expect(mem.cronVolgorde.indexOf('heartbeat: backup')).toBeLessThan(mem.cronVolgorde.indexOf('opruiming: retentie'));
    expect(mem.cronVolgorde.indexOf('heartbeat: backup')).toBeLessThan(mem.cronVolgorde.indexOf('opruiming: diversions'));
    // Niets opgeruimd en niets overgeslagen: geen aparte regel over de bijlagen.
    expect(mem.cronVolgorde).not.toContain('heartbeat: bijlagen-opruim');
    // En niets opgeruimd door de retentie: ook geen eigen regel daarvoor.
    expect(mem.cronVolgorde).not.toContain('heartbeat: retentie');
  });

  it('ruimt de retentie iets op: eigen heartbeat "retentie" ná die van de back-up en vóór de bijlagen', async () => {
    mem.retentieUitkomst = { clientErrors: 2, meldingen: 3 };
    const res = await api('GET', '/api/cron/backup', { headers: { Authorization: 'Bearer test-cron-secret' } });
    expect(res.status).toBe(200);
    const v = mem.cronVolgorde;
    expect(v.indexOf('heartbeat: backup')).toBeLessThan(v.indexOf('opruiming: retentie'));
    expect(v.indexOf('opruiming: retentie')).toBeLessThan(v.indexOf('heartbeat: retentie'));
    expect(v.indexOf('heartbeat: retentie')).toBeLessThan(v.indexOf('opruiming: diversions'));
    const regel = mem.hartslagen.find((h) => h.naam === 'retentie');
    expect(regel?.details).toContain('2 client-fouten');
    expect(regel?.details).toContain('3 meldingen');
  });

  it('Storage hangt tijdens de opruiming: de cron antwoordt binnen het budget, met heartbeat en een eigen regel over de bijlagen', async () => {
    const vorig = process.env.BIJLAGEN_OPRUIM_BUDGET_MS;
    process.env.BIJLAGEN_OPRUIM_BUDGET_MS = '150';
    mem.opslagHangt = true;
    try {
      const start = performance.now();
      const res = await api('GET', '/api/cron/backup', { headers: { Authorization: 'Bearer test-cron-secret' } });
      expect(performance.now() - start).toBeLessThan(5_000);
      expect(res.status).toBe(200);
      expect(res.json.success).toBe(true);
      expect(mem.storedBackups).toHaveLength(1);
      expect(res.json.bijlagen).toEqual({ omleidingen: 0, updates: 0, overgeslagen: ['omleidingen: geen tijd meer', 'updates: geen tijd meer'] });
      expect(mem.cronVolgorde).toEqual(['heartbeat: backup', 'opruiming: retentie', 'opruiming: diversions', 'heartbeat: bijlagen-opruim']);
      const regel = mem.activity.find((a) => a.action === 'Cron geslaagd: bijlagen-opruim');
      expect(regel.message).toBe('Verweesde bijlagen: 0 van omleidingen en 0 van updates opgeruimd, overgeslagen: omleidingen: geen tijd meer; updates: geen tijd meer.');
    } finally {
      if (vorig === undefined) delete process.env.BIJLAGEN_OPRUIM_BUDGET_MS;
      else process.env.BIJLAGEN_OPRUIM_BUDGET_MS = vorig;
    }
  });

  it('integriteitscheck flagt een back-up zonder admin en mailt een alert', async () => {
    const prevAlert = process.env.ALERT_EMAIL;
    process.env.ALERT_EMAIL = 'alerts@vhb.be';
    try {
      mem.users = mem.users.filter((u) => u.role !== 'admin'); // geen admin meer
      mem.emailsSent = [];
      const res = await api('GET', '/api/cron/backup', { headers: { Authorization: 'Bearer test-cron-secret' } });
      expect(res.status).toBe(200); // back-up wordt wél opgeslagen
      expect(res.json.integrity.ok).toBe(false);
      expect(res.json.integrity.issues.some((i: string) => /admin/i.test(i))).toBe(true);
      expect(mem.emailsSent.some((e) => e.context === 'backup-integrity')).toBe(true);
    } finally {
      if (prevAlert === undefined) delete process.env.ALERT_EMAIL;
      else process.env.ALERT_EMAIL = prevAlert;
    }
  });

  it('levert alle collecties in één JSON met export-metadata', async () => {
    const res = await api('GET', '/api/backup', { token: 'tok-admin' });
    expect(res.status).toBe(200);
    // v2: + authUsers en ocpiRegistration als referentie-exports (DR).
    expect(res.json.version).toBe(2);
    expect(Array.isArray(res.json.authUsers)).toBe(true);
    expect(typeof res.json.exportedAt).toBe('string');
    const c = res.json.collections;
    expect(c.users).toHaveLength(4);
    expect(c.leave).toHaveLength(3);
    expect(c.swaps).toHaveLength(2);
    expect(c.services).toHaveLength(6);
    expect(c.updates).toHaveLength(6);
    expect(c.planning).toHaveLength(3);
    expect(Array.isArray(c.diversions)).toBe(true);
    expect(Array.isArray(c.planningCodes)).toBe(true);
    expect(Array.isArray(c.activityLog)).toBe(true);
  });

  it('back-up bevat documenten- en ritblad-metadata als referentie-export', async () => {
    mem.documents = [{ id: 'd1', userId: '3', filename: 'attest.pdf', storagePath: '3/x', uploadedAt: '2026-07-01T00:00:00Z' }];
    mem.ritblaadje = { id: 'current', filename: 'ritblad.pdf', storage_path: 'r/y' };
    const res = await api('GET', '/api/backup', { token: 'tok-admin' });
    expect(res.status).toBe(200);
    expect(res.json.userDocuments).toHaveLength(1);
    expect(res.json.userDocuments[0].filename).toBe('attest.pdf');
    expect(res.json.ritblaadje?.filename).toBe('ritblad.pdf');
  });
});

describe('planning-import, herstelpunt en terugzetten (controle-ronde 27-08, nr. 56 + 25)', () => {
  const buildXlsx = async (dag: string, codeA: string, codeB = '') => {
    const XLSX = await import('xlsx');
    const serial = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse('1899-12-30T00:00:00Z')) / 86400000);
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['datum', 'dagtype', 'Chauffeur A', 'Chauffeur B', 'aantal'],
      [serial(dag), 'W', codeA, codeB, [codeA, codeB].filter(Boolean).length],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'praktijk');
    return (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
  };
  const oudeStand = () => {
    mem.leave = [];
    mem.swaps = [];
    mem.planningMatrix = [{ id: 'm-oud', source_date: '2030-08-02', day_type: 'W', assignments: { '3': '12' }, raw_row: {} }];
    mem.planning = [{ id: 'sh-oud', driverId: '3', date: '2030-08-02', line: '12' }];
  };

  it('een import legt een herstelpunt vast en een admin zet de vorige stand terug', async () => {
    oudeStand();
    const res = await api('POST', '/api/planning-matrix/import', { token: 'tok-planner', body: { xlsxBase64: await buildXlsx('2030-08-03', '14'), filename: 'aug.xlsx' } });
    expect(res.status).toBe(200);
    expect(mem.importHistory).toHaveLength(1);
    expect(mem.importHistory[0]).toMatchObject({ filename: 'aug.xlsx', importedBy: 'Pieter Planner' });
    expect(mem.importHistory[0].snapshotPath).toBeTruthy();
    expect(mem.planningMatrix.map((r: any) => r.source_date)).toEqual(['2030-08-03']);

    const terug = await api('POST', '/api/planning-matrix/restore', { token: 'tok-admin', body: { historyId: mem.importHistory[0].id } });
    expect(terug.status).toBe(200);
    expect(terug.json).toMatchObject({ success: true, matrixDagen: 1, roosterregels: 1 });
    expect(mem.planningMatrix.map((r: any) => r.source_date)).toEqual(['2030-08-02']);
    expect(mem.planning.map((r: any) => r.id)).toEqual(['sh-oud']);
  });

  it('terugzetten is admin-only en faalt netjes op een onbekende of snapshot-loze import', async () => {
    oudeStand();
    expect((await api('POST', '/api/planning-matrix/restore', { token: 'tok-planner', body: { historyId: 'x' } })).status).toBe(403);
    expect((await api('POST', '/api/planning-matrix/restore', { token: 'tok-admin', body: {} })).status).toBe(400);
    expect((await api('POST', '/api/planning-matrix/restore', { token: 'tok-admin', body: { historyId: 'bestaat-niet' } })).status).toBe(404);
    mem.importHistory = [{ id: 'oud-zonder', createdAt: '2026-08-01T08:00:00Z', snapshotPath: null }];
    const zonder = await api('POST', '/api/planning-matrix/restore', { token: 'tok-admin', body: { historyId: 'oud-zonder' } });
    expect(zonder.status).toBe(400);
    expect(String(zonder.json.error)).toContain('geen herstelpunt');
  });

  it('weigert een leeg herstelpunt (stand van vóór de allereerste import)', async () => {
    mem.leave = []; mem.swaps = []; mem.planningMatrix = []; mem.planning = [];
    const res = await api('POST', '/api/planning-matrix/import', { token: 'tok-planner', body: { xlsxBase64: await buildXlsx('2030-08-03', '14') } });
    expect(res.status).toBe(200);
    const terug = await api('POST', '/api/planning-matrix/restore', { token: 'tok-admin', body: { historyId: mem.importHistory[0].id } });
    expect(terug.status).toBe(400);
    expect(String(terug.json.error)).toContain('leeg');
    expect(mem.planningMatrix).toHaveLength(1); // niets teruggezet
  });

  it('een mislukte historiek-insert komt als waarschuwing terug (import zelf slaagt)', async () => {
    oudeStand();
    mem.historiekFaalt = true;
    const res = await api('POST', '/api/planning-matrix/import', { token: 'tok-planner', body: { xlsxBase64: await buildXlsx('2030-08-03', '14') } });
    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect(mem.planningMatrix.map((r: any) => r.source_date)).toEqual(['2030-08-03']);
    expect((res.json.parserWaarschuwingen as string[]).some((w) => w.includes('Herstelpunt niet vastgelegd'))).toBe(true);
    expect(mem.importHistory).toHaveLength(0);
  });
});
