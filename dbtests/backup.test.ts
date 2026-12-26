/**
 * De back-up tegen een echte database (27-12): elke tabel heeft een keuze in
 * de lijst, elk deel is echt te lezen (kolommen, sortering, rechten), en
 * voorbij de grens van 1000 rijen per antwoord ontbreekt er niets.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../api/_lib/db';
import { buildBackupPayload } from '../api/_lib/cron/backupInhoud';
import { BACKUP_TABELLEN, naslagDelen } from '../api/_lib/cron/backupLijst';
import { checkBackupIntegrity, leesBackupTabel, saveUsersData } from '../api/_lib/storage';
import { gebruiker, leegDatabase } from './hulp';

const GEVULD: Array<[tabel: string, kolom: string]> = [
  ['vehicle_work', 'id'], ['vehicle_defects', 'id'], ['vehicle_expiries', 'vehicle_id'], ['vehicles', 'id'], ['update_reads', 'update_id'],
  ['ocpi_dagpieken', 'dag'], ['ocpi_sessions', 'id'], ['user_devices', 'user_id'],
];
const leeg = async () => {
  for (const [tabel, kolom] of GEVULD) {
    const { error } = await db!.from(tabel).delete().not(kolom, 'is', null);
    if (error) throw new Error(`${tabel} leegmaken: ${error.message}`);
  }
  await leegDatabase();
};
const vul = async (tabel: string, rijen: Record<string, unknown>[]) => {
  for (let i = 0; i < rijen.length; i += 500) {
    const { error } = await db!.from(tabel).insert(rijen.slice(i, i + 500));
    if (error) throw new Error(`${tabel} vullen: ${error.message}`);
  }
};
const reeks = <T>(n: number, maak: (i: number) => T) => Array.from({ length: n }, (_, i) => maak(i));
const nr = (i: number) => String(i).padStart(12, '0');
const deel = (tabel: string) => naslagDelen().find((d) => d.tabel === tabel)!;

/** Wat PostgREST zelf over de tabellen zegt: de kolommen, en welke de sleutel vormen. */
const beschrijving = async (): Promise<Record<string, { kolommen: string[]; sleutel: string[] }>> => {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const res = await fetch(`${process.env.SUPABASE_URL}/rest/v1/`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  const { definitions } = (await res.json()) as { definitions: Record<string, { properties: Record<string, { description?: string }> }> };
  return Object.fromEntries(Object.entries(definitions).map(([tabel, { properties }]) => [tabel, {
    kolommen: Object.keys(properties).sort(),
    sleutel: Object.keys(properties).filter((k) => properties[k].description?.includes('<pk/>')).sort(),
  }]));
};

beforeEach(leeg);
afterAll(leeg);

describe('de lijst van de back-up tegenover de echte tabellen', () => {
  it('kent elke tabel van de opgebouwde database', async () => {
    const { data, error } = await db!.rpc('security_snapshot');
    if (error) throw error;
    const tabellen = (data as { tabellen: Array<{ tabel: string }> }).tabellen.map((t) => t.tabel);
    expect(tabellen.length).toBeGreaterThanOrEqual(40);
    expect(tabellen.filter((t) => !(t in BACKUP_TABELLEN))).toEqual([]);
  });

  it('sorteert elk nieuw deel op de hele sleutel van zijn tabel', async () => {
    const echt = await beschrijving();
    expect(naslagDelen().map((d) => [d.tabel, [...d.sorteer].sort()])).toEqual(naslagDelen().map((d) => [d.tabel, echt[d.tabel].sleutel]));
  });

  it('laat van een toestel en van een laadbeurt alleen weg wat bewust wegblijft', async () => {
    const echt = await beschrijving();
    const weg = (tabel: string) => echt[tabel].kolommen.filter((k) => !deel(tabel).kolommen!.split(',').includes(k));
    expect(weg('user_devices')).toEqual(['device_token', 'session_id']);
    expect(weg('ocpi_sessions')).toEqual(['raw']);
  });
});

describe('de back-up van de echte database', () => {
  it('leest elk deel, ook op een lege database', async () => {
    await saveUsersData([gebruiker('adm', 'admin', 'An Beheer')]);
    const payload = await buildBackupPayload();
    expect(Object.entries(payload.delen).filter(([, d]) => 'ontbreekt' in d)).toEqual([]);
    expect(checkBackupIntegrity(payload)).toEqual({ ok: true, issues: [] });
  });

  it('bevat alle rijen voorbij de duizend, op een id, een datum en een dubbele sleutel', async () => {
    const bussen = reeks(1201, (i) => ({ id: `00000000-0000-4000-8000-${nr(i)}`, busnr: `T ${nr(i)}`, type: 'lijnbus' }));
    await vul('vehicles', bussen);
    await vul('vehicle_expiries', bussen.flatMap(({ id }) => ['keuring', 'tachograaf'].map((soort) => ({ vehicle_id: id, soort, valid_until: '2027-01-01' }))));
    await vul('ocpi_dagpieken', reeks(1001, (i) => ({ dag: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10), piek_kw: i })));
    await vul('updates', reeks(3, (i) => ({ id: `u${i}`, date: '2026-06-01', title: `Bericht ${i}`, content: 'Verzonnen.', category: 'algemeen' })));
    await vul('update_reads', reeks(2001, (i) => ({ update_id: `u${i % 3}`, user_id: `c${nr(i)}` })));
    const { delen, naslag } = await buildBackupPayload();
    for (const [tabel, aantal] of [['vehicles', 1201], ['vehicle_expiries', 2402], ['ocpi_dagpieken', 1001], ['update_reads', 2001]] as const) {
      expect(delen[tabel], tabel).toEqual({ rijen: aantal });
      const { kolommen, rijen } = naslag[tabel]!;
      const plaats = deel(tabel).sorteer.map((k) => kolommen.indexOf(k));
      expect(new Set(rijen.map((r) => plaats.map((p) => r[p]).join('|'))).size, tabel).toBe(aantal);
    }
  });

  it('bevat elke logregel precies één keer, ook met duizenden op hetzelfde tijdstip', async () => {
    await vul('activity_log', reeks(2300, (i) => ({
      id: `log-${nr(i)}`, created_at: '2026-06-01T03:00:00.000Z', actor_name: 'An Beheer', actor_role: 'admin', category: 'planning', action: 'Verzonnen', details: `regel ${i}`,
    })));
    const { collections, delen } = await buildBackupPayload();
    expect(delen.activityLog).toEqual({ rijen: 2300 });
    expect(new Set(collections.activityLog.map((r) => r.id)).size).toBe(2300);
  });

  it('bewaart een toestel zonder wat het herkent, en van een laadbeurt wat het portaal toont', async () => {
    await saveUsersData([gebruiker('adm', 'admin', 'An Beheer'), gebruiker('c1', 'chauffeur', 'Ko Baan')]);
    await vul('user_devices', [{ user_id: 'c1', device_token: 'verzonnen-b', name: 'Tablet', status: 'pending' }, { user_id: 'c1', device_token: 'verzonnen-a', name: 'Telefoon', status: 'approved' }]);
    await vul('ocpi_sessions', [{
      country_code: 'NL', party_id: 'XYZ', id: 's1', kwh: 120.5, evse_uid: 'paal-1',
      raw: { custom: { technicalFailClassification: 'KABEL', vehicle: { model: 'Bus X' } }, charging_periods: ['niet-mee'] },
    }]);
    const { naslag } = await buildBackupPayload();
    expect(JSON.stringify(naslag)).not.toMatch(/verzonnen-|niet-mee/);
    expect(naslag.user_devices!.rijen.map((r) => r[naslag.user_devices!.kolommen.indexOf('name')])).toEqual(['Telefoon', 'Tablet']);
    const [beurt] = await leesBackupTabel('ocpi_sessions', deel('ocpi_sessions'));
    expect(beurt).toMatchObject({ id: 's1', kwh: 120.5, evse_uid: 'paal-1', storingsklasse: 'KABEL', voertuigmodel: 'Bus X' });
  });
});
