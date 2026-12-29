// @vitest-environment node
import type express from 'express';
import { expect, it } from 'vitest';
import { api, mem } from './harnas';

const cron = { headers: { Authorization: 'Bearer test-cron-secret' } };
const beheer = { token: 'tok-admin' };

it('registreert de zes taken eenmaal in volgorde, met dezelfde tussenstappen', async () => {
  const { mountCronRoutes } = await import('../../api/_lib/cronRoutes');
  const lijst: [string, string, number][] = [];
  const noteer = (methode: string) => (pad: string, ...stappen: unknown[]) => {
    lijst.push([methode, pad, stappen.length]);
  };
  mountCronRoutes({ get: noteer('GET'), post: noteer('POST') } as unknown as express.Express);
  expect(lijst).toEqual([
    ['GET', '/api/backup', 3],
    ['GET', '/api/cron/backup', 1],
    ['GET', '/api/cron/restore-proef', 1],
    ['GET', '/api/cron/rooster-meldingen', 1],
    ['GET', '/api/cron/error-digest', 1],
    ['POST', '/api/restore', 3],
  ]);
});

it('bewaart in de nacht het volledige bestand, geeft het als download zonder de registratie van het laadplein, en leest het terug in de herstelproef', async () => {
  const { buildBackupPayload } = await import('../../api/_lib/cronRoutes');
  const bron = await buildBackupPayload();
  const handmatig = await api('GET', '/api/backup', beheer);
  expect(handmatig.status).toBe(200);
  const volledig = JSON.parse(JSON.stringify(bron));
  const { ocpiRegistration, ...rest } = volledig;
  expect(ocpiRegistration).toBeNull(); // hier is er geen rij, met een rij: laadpleinRegistratie.test.ts
  expect(handmatig.json).toEqual({ ...rest, delen: { ...rest.delen, ocpiRegistration: { rijen: 0, weggelaten: 1 } } });
  expect(mem.storedBackups).toHaveLength(0);

  const nacht = await api('GET', '/api/cron/backup', cron);
  expect(nacht.json).toMatchObject({ success: true, filename: 'vhb-backup-2026-06-15.json', integrity: { ok: true } });
  expect(mem.storedBackups).toHaveLength(1);
  const inhoud = JSON.parse(mem.laatsteBackup!.body);
  expect(inhoud).toEqual(volledig);

  const proef = await api('GET', '/api/cron/restore-proef', cron);
  expect(proef.json).toMatchObject({ success: true, filename: nacht.json.filename });
  const plan = await api('POST', '/api/restore?droog=1', { ...beheer, body: inhoud });
  expect(plan.json.droog).toBe(true);
  expect(plan.json.plan.blokkades).toEqual([]);
  expect(proef.json.drogeRun).toContain(plan.json.plan.totaalBackup + ' records');
  expect(mem.storedBackups).toHaveLength(1);
  expect(mem.activity.some(r => r.action === 'Back-up hersteld')).toBe(false);
});

it('onderscheidt een overgeslagen, gesimuleerde, mislukte en verzonden overzichtsmail', async () => {
  const { overzichtVerzending } = await import('../../api/_lib/cronRoutes');
  expect(overzichtVerzending({ ok: true, mocked: true, overgeslagen: true })).toEqual({
    woord: 'niet verstuurd (mail staat uit in Beheer › Mails)', alerted: false, reden: 'mail uit',
  });
  expect(overzichtVerzending({ ok: true, mocked: true })).toEqual({
    woord: 'alleen gelogd (geen SMTP ingesteld)', alerted: true,
  });
  expect(overzichtVerzending({ ok: false, mocked: false })).toEqual({
    woord: 'NIET verstuurd (verzending mislukt)', alerted: false, reden: 'verzending mislukt',
  });
  expect(overzichtVerzending({ ok: true, mocked: false })).toEqual({ woord: 'verstuurd', alerted: true });
});
