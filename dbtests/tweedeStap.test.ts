/**
 * Het overzicht van de twee-stapsverificatie (api/_lib/tweedeStapBewaking.ts)
 * tegen een echte lokale Supabase: de echte factorlezing van Auth, de stand
 * in app_settings en de logregel in activity_log. De proeven in src/ bootsen
 * die drie na; hier lopen ze echt. Onderaan hetzelfde voor de melding bij een
 * sessie op aal2 zonder bevestigde factor (api/_lib/tweedeStapZonderFactor.ts),
 * met de regel in mail_log.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../api/_lib/db';
import { getAppSetting, getUsersData, logSysteemRegel, saveUsersData } from '../api/_lib/storage';
import { bewaakTweedeStap, leesTweedeStapStand, tweedeStapCijfer, TWEEDE_STAP_STAND_KEY } from '../api/_lib/tweedeStapBewaking';
import { ZONDER_FACTOR_ACTIE, controleerFactorBijAal2, wisTweedeStapGeheugen, zonderFactorSleutel } from '../api/_lib/tweedeStapZonderFactor';
import type { AppUserIntern } from '../api/_lib/types';
import { invalidateUsersCache } from '../api/_lib/userCache';
import { gebruiker, leegDatabase } from './hulp';

// app_settings hoort niet bij wat leegDatabase wist: de stand van een vorige
// proef mag hier niet blijven staan, en ook niet voor een volgend bestand.
const wisStand = async () => {
  const { error } = await db!.from('app_settings').delete().in('key', [TWEEDE_STAP_STAND_KEY, zonderFactorSleutel('pl1')]);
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

  it('melding bij een sessie op aal2 zonder bevestigde factor: stand per aanmelding, logregel en een regel in mail_log', async () => {
    const env = {
      ALERT_EMAIL: process.env.ALERT_EMAIL,
      SMTP_USER: process.env.SMTP_USER,
      SMTP_PASS: process.env.SMTP_PASS,
      TWEEDE_STAP_WACHT_MS: process.env.TWEEDE_STAP_WACHT_MS,
    };
    // Zonder SMTP schrijft sendEmail alleen de regel in mail_log; zonder
    // ALERT_EMAIL is de admin de enige ontvanger. De echte Auth mag op een
    // drukke runner trager zijn dan de gewone wachttijd van 1,5 s.
    delete process.env.ALERT_EMAIL;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    process.env.TWEEDE_STAP_WACHT_MS = '20000';
    try {
      await saveUsersData([gebruiker('adm', 'admin', 'Ada Admin'), gebruiker('pl1', 'planner', 'Piet Planner')] as any);
      invalidateUsersCache();
      wisTweedeStapGeheugen();
      const planner = ((await getUsersData()) as AppUserIntern[]).find((u) => String(u.id) === 'pl1')!;
      expect(typeof planner.authId).toBe('string');
      const mailRegels = async () => {
        const { data, error } = await db!.from('mail_log').select('gelukt, fout, door, aantal').eq('soort', 'tweede-stap').order('verzonden_op', { ascending: false });
        if (error) throw error;
        return data ?? [];
      };
      const voor = (await mailRegels()).length;

      // De echte Auth geeft voor dit account geen bevestigde factor.
      await controleerFactorBijAal2({ authId: String(planner.authId), account: planner, sessie: 'db-sessie-1' });

      expect(await getAppSetting(zonderFactorSleutel('pl1'))).toEqual({
        versie: 1,
        sessies: { 'db-sessie-1': { gemeldOp: expect.any(String), bezigSinds: null } },
      });
      const { data: logregels, error } = await db!.from('activity_log').select('actor_name, action, entity_type, entity_id').eq('action', ZONDER_FACTOR_ACTIE);
      expect(error).toBeNull();
      expect(logregels).toEqual([{ actor_name: 'Systeem', action: ZONDER_FACTOR_ACTIE, entity_type: 'user', entity_id: 'pl1' }]);
      const na = await mailRegels();
      expect(na).toHaveLength(voor + 1);
      expect(na[0]).toEqual({ gelukt: false, fout: 'SMTP niet geconfigureerd, mail alleen gelogd', door: 'Systeem', aantal: 1 });
    } finally {
      for (const [sleutel, waarde] of Object.entries(env)) {
        if (waarde === undefined) delete process.env[sleutel];
        else process.env[sleutel] = waarde;
      }
    }
  });
});
