/**
 * Het overzicht van de twee-stapsverificatie (api/_lib/tweedeStapBewaking.ts)
 * tegen een echte lokale Supabase: de echte factorlezing van Auth, de stand
 * in app_settings en de logregel in activity_log. De proeven in src/ bootsen
 * die drie na; hier lopen ze echt.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../api/_lib/db';
import { getAppSetting, getUsersData, logSysteemRegel, saveUsersData } from '../api/_lib/storage';
import { bewaakTweedeStap, leesTweedeStapStand, tweedeStapCijfer, TWEEDE_STAP_STAND_KEY } from '../api/_lib/tweedeStapBewaking';
import type { AppUserIntern } from '../api/_lib/types';
import { gebruiker, leegDatabase } from './hulp';

// app_settings hoort niet bij wat leegDatabase wist: de stand van een vorige
// proef mag hier niet blijven staan, en ook niet voor een volgend bestand.
const wisStand = async () => {
  const { error } = await db!.from('app_settings').delete().eq('key', TWEEDE_STAP_STAND_KEY);
  if (error) throw error;
};

beforeEach(async () => {
  await leegDatabase();
  await wisStand();
});
afterAll(wisStand);

describe('overzicht twee-stapsverificatie, echte opslag', () => {
  it('leest de factoren van elk account van een planner of admin en legt de stand vast', async () => {
    await saveUsersData([
      gebruiker('adm', 'admin', 'Ada Admin'),
      gebruiker('pl1', 'planner', 'Piet Planner'),
      gebruiker('c1', 'chauffeur', 'Carl Een'),
    ] as any);
    const users = (await getUsersData()) as AppUserIntern[];
    const staf = users.filter((u) => u.role !== 'chauffeur');
    expect(staf.map((u) => typeof u.authId)).toEqual(['string', 'string']);

    // Eerste ronde: alleen vastleggen. De echte Auth geeft voor een account
    // zonder twee-stapsverificatie een lege lijst, geen fout.
    expect(await bewaakTweedeStap()).toEqual({ status: 'eerste-stand', accounts: 2, onleesbaar: 0, nieuw: 0 });
    const stand = leesTweedeStapStand(await getAppSetting(TWEEDE_STAP_STAND_KEY));
    expect(stand).not.toBeNull();
    expect(stand!.accounts).toEqual(Object.fromEntries(staf.map((u) => [String(u.id), { authId: u.authId, factoren: [] }])));
    expect(tweedeStapCijfer(stand, users, Date.now()).waarde).toBe('0 van 2 planners en admins, niet: Ada Admin, Piet Planner');

    // Tweede ronde zonder wijziging: niets te melden, de stand blijft staan.
    expect(await bewaakTweedeStap()).toEqual({ status: 'geen-wijziging', accounts: 2, onleesbaar: 0, nieuw: 0 });
    expect(leesTweedeStapStand(await getAppSetting(TWEEDE_STAP_STAND_KEY))).toEqual(stand);
  });

  it('schrijft een logregel van het systeem op een account', async () => {
    await logSysteemRegel({
      category: 'users',
      action: 'Twee-stapsverificatie ingeschreven',
      details: 'Piet Planner (planner): eerste twee-stapsverificatie bevestigd.',
      entity: { type: 'user', id: 'pl1' },
    });
    const { data, error } = await db!.from('activity_log').select('actor_name, actor_role, category, action, details, entity_type, entity_id').eq('action', 'Twee-stapsverificatie ingeschreven');
    expect(error).toBeNull();
    expect(data).toEqual([{
      actor_name: 'Systeem',
      actor_role: 'admin',
      category: 'users',
      action: 'Twee-stapsverificatie ingeschreven',
      details: 'Piet Planner (planner): eerste twee-stapsverificatie bevestigd.',
      entity_type: 'user',
      entity_id: 'pl1',
    }]);
  });
});
