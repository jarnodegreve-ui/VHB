import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '../api/_lib/db';
import { pruneOldRecords } from '../api/_lib/storage';
import { leegDatabase } from './hulp';

// Deze tabellen leegt de gedeelde hulp niet. De aanwezigheid verdwijnt
// met de gebruikers. De tellingen hieronder gelden voor de hele tabel.
async function leegOokLogboeken() {
  await leegDatabase();
  for (const [tabel, sleutel] of [
    ['mail_log', 'id'], ['client_errors', 'id'], ['client_error_status', 'fingerprint'],
    ['planning_notes', 'driver_id'], ['meldingen', 'id'], ['push_subscriptions', 'endpoint'],
  ]) {
    await db!.from(tabel).delete().not(sleutel, 'is', null).throwOnError();
  }
}

beforeEach(leegOokLogboeken);
afterEach(leegOokLogboeken);

it('wist alleen oudere gegevens en behoudt dienstwissels, genegeerde fouten en actieve abonnementen', async () => {
  // 31 oktober in UTC, al 1 november in België. Notities volgen de UTC-dag.
  const nu = Date.parse('2026-10-31T23:30:00Z');
  const termijnen = { errorDays: 10, logDays: 20, noteDays: 30, meldingDays: 40, aanwezigheidDays: 50 };
  const labels = ['ouder', 'grens', 'jonger'];
  const rond = (dagen: number) => labels.map((label, i) => ({
    label, tijd: new Date(nu - dagen * 86_400_000 + i - 1).toISOString(),
  }));

  await db!.from('users').insert(labels.map(id => ({
    id, name: 'Proef ' + id, role: 'chauffeur', employeeid: id,
  }))).throwOnError();
  await db!.from('mail_log').insert(rond(20).map(({ label, tijd }) => ({
    soort: label, verzonden_op: tijd,
  }))).throwOnError();
  await db!.from('user_presence').insert(rond(50).map(({ label, tijd }) => ({
    user_id: label, started_at: '2026-09-01T10:00:00Z', last_seen_at: tijd,
  }))).throwOnError();
  await db!.from('client_errors').insert(rond(10).map(({ label, tijd }) => ({
    message: label, created_at: tijd,
  }))).throwOnError();
  await db!.from('client_error_status').insert([
    ...rond(10).map(({ label, tijd }) => ({ fingerprint: label, status: 'opgelost', bijgewerkt_op: tijd })),
    { fingerprint: 'stil', status: 'genegeerd', bijgewerkt_op: '2025-01-01T00:00:00Z' },
  ]).throwOnError();

  const log = { actor_name: 'Proef', actor_role: 'planner', category: 'planning', action: 'Proef', details: '' };
  await db!.from('activity_log').insert([
    ...rond(20).map(({ label, tijd }) => ({ ...log, id: label, created_at: tijd, entity_type: 'service' })),
    { ...log, id: 'zonder', created_at: '2025-01-01T00:00:00Z', entity_type: null },
    { ...log, id: 'wissel', created_at: '2025-01-01T00:00:00Z', category: 'swaps', entity_type: 'swap' },
  ]).throwOnError();
  await db!.from('planning_notes').insert(['2026-09-30', '2026-10-01', '2026-10-02'].map(date => ({
    driver_id: 'grens', date, note: 'Proef',
  }))).throwOnError();
  await db!.from('meldingen').insert(rond(40).map(({ label, tijd }) => ({
    user_id: 'grens', titel: label, soort: 'planning', created_at: tijd,
  }))).throwOnError();
  // Een oud abonnement van een bestaande gebruiker blijft, een nieuw zonder gebruiker verdwijnt.
  await db!.from('push_subscriptions').insert([
    { user_id: 'grens', endpoint: 'https://push.invalid/oud', created_at: '2025-01-01T00:00:00Z', p256dh: 'x', auth: 'y' },
    { user_id: 'weg', endpoint: 'https://push.invalid/nieuw', created_at: '2026-10-31T23:00:00Z', p256dh: 'x', auth: 'y' },
  ]).throwOnError();

  const klok = vi.spyOn(Date, 'now').mockReturnValue(nu);
  try {
    expect(await pruneOldRecords(termijnen)).toEqual({
      clientErrors: 1, activityLog: 2, planningNotes: 1, pushSubscriptions: 1, meldingen: 1, aanwezigheid: 1, mailLog: 1,
    });
  } finally {
    klok.mockRestore();
  }

  // Gelijke aantallen volstaan niet als de verkeerde rij weg is.
  async function bewaard(tabel: string, veld: string, verwacht = ['grens', 'jonger']) {
    const { data } = await db!.from(tabel).select(veld).order(veld).throwOnError();
    expect(data, tabel).toEqual(verwacht.map(waarde => ({ [veld]: waarde })));
  }
  await bewaard('mail_log', 'soort');
  await bewaard('user_presence', 'user_id');
  await bewaard('client_errors', 'message');
  await bewaard('client_error_status', 'fingerprint', ['grens', 'jonger', 'stil']);
  await bewaard('activity_log', 'id', ['grens', 'jonger', 'wissel']);
  await bewaard('planning_notes', 'date', ['2026-10-01', '2026-10-02']);
  await bewaard('meldingen', 'titel');
  await bewaard('push_subscriptions', 'user_id', ['grens']);
});
