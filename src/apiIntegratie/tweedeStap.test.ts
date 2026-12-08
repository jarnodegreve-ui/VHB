// @vitest-environment node
/**
 * Het overzicht van de twee-stapsverificatie als stap van de cron
 * (api/_lib/tweedeStapBewaking.ts, aangeroepen in /api/cron/rooster-meldingen)
 * en de regel in het weekoverzicht. De rekenkern zelf staat in
 * src/tweedeStapBewaking.test.ts.
 */
import {
  api,
  mem,
  tik,
} from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendEmail } from '../../api/_lib/email.js';
import { TWEEDE_STAP_STAND_KEY } from '../../api/_lib/tweedeStapBewaking.js';

const CRON = { headers: { Authorization: 'Bearer test-cron-secret' } };
type Factor = { id: string; status: 'verified' | 'unverified'; updated_at?: string; created_at?: string };

describe('twee-stapsverificatie van planners en admins', () => {
  let factoren: Record<string, Factor[]>;
  let leesFout: Set<string>;
  let gelezen: string[];
  let stil: ReturnType<typeof vi.spyOn>;

  const admin = () => mem.users.find((u: any) => u.role === 'admin');
  const planner = () => mem.users.find((u: any) => u.role === 'planner');
  const stand = () => mem.appSettings[TWEEDE_STAP_STAND_KEY] as { bijgewerkt: string; accounts: Record<string, { authId: string; factoren: string[] | null }> } | undefined;
  const meldingen = () => mem.emailsSent.filter((m) => m.soort === 'tweede-stap');
  const logregels = () => mem.activity.filter((a: any) => a.action === 'Twee-stapsverificatie ingeschreven');
  const ronde = async () => (await api('GET', '/api/cron/rooster-meldingen', CRON)).json;

  beforeEach(() => {
    factoren = {};
    leesFout = new Set();
    gelezen = [];
    mem.users = mem.users.map((u: any) => ({ ...u, authId: `auth-${u.id}` }));
    mem.supabaseAdmin = {
      auth: {
        admin: {
          mfa: {
            listFactors: async ({ userId }: { userId: string }) => {
              gelezen.push(userId);
              if (leesFout.has(userId)) return { data: null, error: { message: 'tijdelijk onbereikbaar' } };
              return { data: { factors: factoren[userId] ?? [] }, error: null };
            },
          },
        },
      },
    };
    stil = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => { stil.mockRestore(); });

  it('zonder service-role doet de stap niets, en het antwoord van de cron blijft wat het was', async () => {
    mem.supabaseAdmin = null;
    expect(await ronde()).toMatchObject({ success: true, status: 'leeg', tweedeStap: 'geen-service-role' });
    expect(stand()).toBeUndefined();
  });

  it('de eerste ronde legt de stand vast en meldt niets, ook niet wat er al stond', async () => {
    factoren[admin().authId] = [{ id: 'f-admin', status: 'verified' }];
    expect(await ronde()).toMatchObject({ success: true, status: 'leeg', tweedeStap: 'eerste-stand' });
    // Alleen actieve planners en admins worden gelezen.
    expect(gelezen.sort()).toEqual([admin().authId, planner().authId].sort());
    expect(stand()!.accounts).toEqual({
      [admin().id]: { authId: admin().authId, factoren: ['f-admin'] },
      [planner().id]: { authId: planner().authId, factoren: [] },
    });
    expect(meldingen()).toHaveLength(0);
    expect(logregels()).toHaveLength(0);
  });

  it('een nieuwe bevestigde twee-stapsverificatie geeft één mail naar elke actieve admin en een regel in het logboek van dat account', async () => {
    mem.users.push(
      { id: '90', name: 'Tweede Admin', email: 'tweede.admin@vhb.be', role: 'admin', isActive: true, wantsSystemMail: false },
      { id: '91', name: 'Admin op pauze', email: 'pauze@vhb.be', role: 'admin', isActive: false },
      { id: '92', name: 'Admin zonder adres', email: '', role: 'admin', isActive: true },
    );
    await ronde();
    factoren[planner().authId] = [{ id: 'f-nieuw', status: 'verified', updated_at: '2026-06-15T09:58:00.000Z' }];

    expect(await ronde()).toMatchObject({ success: true, status: 'leeg', tweedeStap: 'gemeld' });
    expect(meldingen()).toHaveLength(1);
    const mail = meldingen()[0]!;
    // Ook de admin die de systeemmail uitzette: deze mail staat altijd aan.
    expect(mail.to).toEqual([admin().email, 'tweede.admin@vhb.be']);
    expect(mail.subject).toBe(`Twee-stapsverificatie ingeschreven, ${planner().name}`);
    expect(mail.text).toContain(planner().name);
    expect(mail.text).toContain('Open Gebruikers');
    expect(mail.text).not.toContain(' — ');
    expect(logregels()).toHaveLength(1);
    expect(logregels()[0]).toMatchObject({ domain: 'users', entityType: 'user', entityId: planner().id, actorName: 'Systeem' });
    expect(stand()!.accounts[planner().id]).toEqual({ authId: planner().authId, factoren: ['f-nieuw'] });

    // Daarna is het geen nieuws meer.
    expect(await ronde()).toMatchObject({ tweedeStap: 'geen-wijziging' });
    expect(meldingen()).toHaveLength(1);
    expect(logregels()).toHaveLength(1);
  });

  it('ALERT_EMAIL krijgt de mail ook, zonder dubbele adressen', async () => {
    process.env.ALERT_EMAIL = `alarm@voorbeeld.be, ${String(admin().email).toUpperCase()}`;
    try {
      await ronde();
      factoren[planner().authId] = [{ id: 'f-nieuw', status: 'verified' }];
      await ronde();
      expect(meldingen()).toHaveLength(1);
      expect(meldingen()[0]!.to).toEqual(['alarm@voorbeeld.be', String(admin().email).toUpperCase()]);
    } finally {
      delete process.env.ALERT_EMAIL;
    }
  });

  it('een inschrijving die nog niet bevestigd is telt pas mee als ze bevestigd is', async () => {
    await ronde();
    factoren[planner().authId] = [{ id: 'f-half', status: 'unverified' }];
    expect(await ronde()).toMatchObject({ tweedeStap: 'geen-wijziging' });
    expect(meldingen()).toHaveLength(0);
    factoren[planner().authId] = [{ id: 'f-half', status: 'verified' }];
    expect(await ronde()).toMatchObject({ tweedeStap: 'gemeld' });
    expect(meldingen()).toHaveLength(1);
  });

  it('is een account even niet te lezen, dan blijft zijn stand staan en volgt de melding bij de volgende geslaagde lezing', async () => {
    factoren[admin().authId] = [{ id: 'f-admin', status: 'verified' }];
    await ronde();
    factoren[planner().authId] = [{ id: 'f-nieuw', status: 'verified' }];
    leesFout.add(planner().authId);
    leesFout.add(admin().authId);
    expect(await ronde()).toMatchObject({ tweedeStap: 'geen-wijziging' });
    expect(meldingen()).toHaveLength(0);
    expect(stand()!.accounts[admin().id]!.factoren).toEqual(['f-admin']);
    expect(stand()!.accounts[planner().id]!.factoren).toEqual([]);

    leesFout.clear();
    expect(await ronde()).toMatchObject({ tweedeStap: 'gemeld' });
    // Alleen de planner: de factor van de admin stond er al.
    expect(meldingen()).toHaveLength(1);
    expect(logregels().map((a: any) => a.entityId)).toEqual([planner().id]);
  });

  it('wat bij de eerste ronde niet te lezen was, wordt later ingevuld zonder melding', async () => {
    factoren[admin().authId] = [{ id: 'f-admin', status: 'verified' }];
    factoren[planner().authId] = [{ id: 'f-planner', status: 'verified' }];
    leesFout.add(admin().authId);
    leesFout.add(planner().authId);
    expect(await ronde()).toMatchObject({ tweedeStap: 'eerste-stand' });
    expect(stand()!.accounts[admin().id]).toEqual({ authId: admin().authId, factoren: null });

    leesFout.clear();
    expect(await ronde()).toMatchObject({ tweedeStap: 'geen-wijziging' });
    expect(meldingen()).toHaveLength(0);
    expect(logregels()).toHaveLength(0);
    expect(stand()!.accounts[admin().id]!.factoren).toEqual(['f-admin']);
    expect(stand()!.accounts[planner().id]!.factoren).toEqual(['f-planner']);
  });

  it('mislukt de verzending, dan schuift de stand niet op en meldt de volgende ronde opnieuw', async () => {
    await ronde();
    const voor = JSON.parse(JSON.stringify(stand()));
    factoren[planner().authId] = [{ id: 'f-nieuw', status: 'verified' }];
    vi.mocked(sendEmail).mockResolvedValueOnce({ ok: false, mocked: false, error: 'ECONNREFUSED' });
    expect(await ronde()).toMatchObject({ success: true, tweedeStap: 'melding-mislukt' });
    expect(meldingen()).toHaveLength(0);
    expect(logregels()).toHaveLength(0);
    expect(stand()).toEqual(voor);

    expect(await ronde()).toMatchObject({ tweedeStap: 'gemeld' });
    expect(meldingen()).toHaveLength(1);
    expect(logregels()).toHaveLength(1);
  });

  it('twee accounts in dezelfde ronde geven één mail met beide namen', async () => {
    await ronde();
    factoren[admin().authId] = [{ id: 'f-a', status: 'verified' }];
    factoren[planner().authId] = [{ id: 'f-p', status: 'verified' }];
    expect(await ronde()).toMatchObject({ tweedeStap: 'gemeld' });
    expect(meldingen()).toHaveLength(1);
    expect(meldingen()[0]!.subject).toBe('Twee-stapsverificatie ingeschreven op 2 accounts');
    expect(meldingen()[0]!.text).toContain(admin().name);
    expect(meldingen()[0]!.text).toContain(planner().name);
    expect(logregels().map((a: any) => a.entityId).sort()).toEqual([admin().id, planner().id].sort());
  });

  it('zonder wijziging wordt de stand hoogstens één keer per uur herschreven', async () => {
    await ronde();
    const eerste = stand()!.bijgewerkt;
    tik(10 * 60 * 1000);
    await ronde();
    expect(stand()!.bijgewerkt).toBe(eerste);
    tik(51 * 60 * 1000);
    await ronde();
    expect(Date.parse(stand()!.bijgewerkt)).toBeGreaterThan(Date.parse(eerste));
  });

  it('leest een ronde geen enkel account, dan blijft het moment van de stand staan', async () => {
    await ronde();
    const eerste = stand()!.bijgewerkt;
    tik(2 * 60 * 60 * 1000);
    leesFout.add(admin().authId);
    leesFout.add(planner().authId);
    expect(await ronde()).toMatchObject({ tweedeStap: 'geen-wijziging' });
    expect(stand()!.bijgewerkt).toBe(eerste);
  });

  it('leest de accounts in groepjes van acht tegelijk, elk account één keer', async () => {
    for (let i = 0; i < 9; i += 1) {
      mem.users.push({ id: `8${i}`, name: `Planner ${i}`, email: `planner${i}@vhb.be`, role: 'planner', isActive: true, authId: `auth-8${i}` });
    }
    let bezig = 0;
    let piek = 0;
    const mfa = (mem.supabaseAdmin as any).auth.admin.mfa;
    const lees = mfa.listFactors;
    mfa.listFactors = async (vraag: { userId: string }) => {
      bezig += 1;
      piek = Math.max(piek, bezig);
      // Twee beurten wachten: één na één gelezen blijft de piek dan op 1.
      await Promise.resolve();
      await Promise.resolve();
      bezig -= 1;
      return lees(vraag);
    };
    factoren['auth-88'] = [{ id: 'f-88', status: 'verified' }];
    leesFout.add('auth-83');

    expect(await ronde()).toMatchObject({ success: true, tweedeStap: 'eerste-stand' });
    // Elf accounts: een groep van acht en een van drie.
    expect(piek).toBe(8);
    expect(gelezen).toHaveLength(11);
    expect(new Set(gelezen).size).toBe(11);
    expect(Object.keys(stand()!.accounts)).toHaveLength(11);
    // Elk antwoord hoort bij zijn eigen account, ook dat van de tweede groep.
    expect(stand()!.accounts['88']).toEqual({ authId: 'auth-88', factoren: ['f-88'] });
    expect(stand()!.accounts['83']).toEqual({ authId: 'auth-83', factoren: null });
    expect(stand()!.accounts[planner().id]).toEqual({ authId: planner().authId, factoren: [] });
  });

  it('de cron noteert zijn tussentijden, zodat een trage ronde zegt welke stap het was', async () => {
    const stappen = (kop: string | null) => (kop ?? '').split(',').map((deel) => deel.trim().split(';')[0]);
    const metBewaking = await api('GET', '/api/cron/rooster-meldingen', CRON);
    expect(stappen(metBewaking.headers.get('server-timing'))).toEqual(['app', 'meldingen', 'gebruikers', 'factoren', 'stand', 'route']);

    // Zonder service-role leest de stap niets: alleen de twee van de cron zelf.
    mem.supabaseAdmin = null;
    const zonder = await api('GET', '/api/cron/rooster-meldingen', CRON);
    expect(stappen(zonder.headers.get('server-timing'))).toEqual(['app', 'meldingen', 'stand', 'route']);
  });

  it('strandt de roostermelding zelf, dan loopt deze stap toch', async () => {
    mem.appSettings.rooster_melding_wachtrij = { laatsteWijziging: new Date(Date.now() - 11 * 60 * 1000).toISOString(), basis: { '3': 'afdruk-van-vroeger' } };
    const push = await import('../../api/_lib/push.js');
    const spion = vi.spyOn(push, 'sendPushToUsers').mockImplementation(async () => { throw new Error('pushdienst onbereikbaar'); });
    try {
      expect((await api('GET', '/api/cron/rooster-meldingen', CRON)).status).toBe(500);
    } finally {
      spion.mockRestore();
    }
    expect(Object.keys(stand()!.accounts).sort()).toEqual([admin().id, planner().id].sort());
  });

  it('kan de gebruikerslijst niet gelezen worden, dan antwoordt de cron toch en staat de stap als mislukt', async () => {
    mem.usersFaalt = true;
    expect(await ronde()).toMatchObject({ success: true, status: 'leeg', tweedeStap: 'mislukt' });
    expect(stand()).toBeUndefined();
  });

  describe('in het weekoverzicht', () => {
    const DIGEST = '/api/cron/error-digest';
    beforeEach(() => { process.env.ERROR_DIGEST_WEEKDAG = String(new Date().getDay()); });
    afterEach(() => { delete process.env.ERROR_DIGEST_WEEKDAG; });
    const overzicht = async () => {
      mem.emailsSent.length = 0;
      expect((await api('GET', DIGEST, CRON)).status).toBe(200);
      expect(mem.emailsSent).toHaveLength(1);
      return String(mem.emailsSent[0]!.text);
    };

    it('staat wie een twee-stapsverificatie heeft en wie niet', async () => {
      factoren[admin().authId] = [{ id: 'f-admin', status: 'verified' }];
      await ronde();
      expect(await overzicht()).toContain(`Twee-stapsverificatie: 1 van 2 planners en admins, niet: ${planner().name}`);
    });

    it('staat "niet nagekeken" als er geen stand is of als ze ouder is dan een dag', async () => {
      expect(await overzicht()).toContain('Twee-stapsverificatie: niet nagekeken');
      await ronde();
      expect(await overzicht()).toContain('Twee-stapsverificatie: 0 van 2 planners en admins');
      tik(25 * 60 * 60 * 1000);
      process.env.ERROR_DIGEST_WEEKDAG = String(new Date().getDay());
      expect(await overzicht()).toContain('Twee-stapsverificatie: niet nagekeken');
    });

    it('het dagoverzicht draagt de regel niet', async () => {
      process.env.ERROR_DIGEST_WEEKDAG = 'elke';
      await ronde();
      mem.clientErrors = [{ id: 1, createdAt: new Date().toISOString(), message: 'Kon planning niet laden', source: 'error-toast', url: '/' }];
      mem.emailsSent.length = 0;
      expect((await api('GET', DIGEST, CRON)).status).toBe(200);
      expect(mem.emailsSent).toHaveLength(1);
      expect(String(mem.emailsSent[0]!.text)).not.toContain('Twee-stapsverificatie');
    });
  });
});
