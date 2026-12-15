// @vitest-environment node
/**
 * Het overzicht van de twee-stapsverificatie als stap van de cron
 * (api/_lib/tweedeStapBewaking.ts, aangeroepen in /api/cron/rooster-meldingen)
 * en de regel in het weekoverzicht. De rekenkern zelf staat in
 * src/tweedeStapBewaking.test.ts. Onderaan: de melding bij een verzoek van
 * staf op aal2 zonder bevestigde factor (api/_lib/tweedeStapZonderFactor.ts),
 * met de pure delen in src/tweedeStapZonderFactor.test.ts.
 */
import {
  api,
  mem,
  tik,
} from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendEmail } from '../../api/_lib/email.js';
import { TWEEDE_STAP_STAND_KEY } from '../../api/_lib/tweedeStapBewaking.js';
import {
  BEZIG_MAX_MS,
  CLAIM_MS,
  FACTOR_GEHEUGEN_MS,
  GEEN_FACTOR_GEHEUGEN_MS,
  MELD_VENSTER_MS,
  PAUZE_NA_FOUT_MS,
  ZONDER_FACTOR_ACTIE,
  type ZonderFactorRegel,
  wisTweedeStapGeheugen,
  zonderFactorSleutel,
} from '../../api/_lib/tweedeStapZonderFactor.js';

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

describe('melding bij een verzoek van staf op aal2 zonder bevestigde factor (controle-ronde 09-12, nr. 2)', () => {
  const vorigeMfa = process.env.MFA_STAF;
  let factoren: Record<string, Factor[]>;
  let gelezen: string[];
  let lezing: 'gewoon' | 'fout' | 'hangt';
  let waarschuwingen: ReturnType<typeof vi.spyOn>;
  let fouten: ReturnType<typeof vi.spyOn>;

  const planner = () => mem.users.find((u: any) => u.role === 'planner');
  const meldingen = () => mem.emailsSent.filter((m) => m.soort === 'tweede-stap');
  const logregels = () => mem.activity.filter((a: any) => a.action === ZONDER_FACTOR_ACTIE);
  const regel = () => mem.appSettings[zonderFactorSleutel(String(planner().id))] as ZonderFactorRegel | undefined;
  const verzoek = (token = 'tok-planner-2fa', pad = '/api/users') => api('GET', pad, { token });
  // Een token van de planner op aal2 met een eigen aanmelding (de claim
  // `session_id`), zoals Supabase het uitgeeft; het harnas leest de claims
  // uit de payload.
  const sessieToken = (sessie: string) =>
    `h.${Buffer.from(JSON.stringify({ sub: 'auth-tok-planner', email: 'planner@vhb.be', aal: 'aal2', session_id: sessie })).toString('base64')}.s`;
  const verzoekVan = (sessie: string) => verzoek(sessieToken(sessie));
  const gewaarschuwd = (stuk: string) => waarschuwingen.mock.calls.some((c: unknown[]) => String(c[0]).includes(stuk));
  const pogingen = () => vi.mocked(sendEmail).mock.calls.filter(([o]) => o.soort === 'tweede-stap').length;

  beforeEach(() => {
    process.env.MFA_STAF = 'aan';
    // Het geheugen van de stap hoort bij de instantie: elke proef begint leeg.
    wisTweedeStapGeheugen();
    factoren = {};
    gelezen = [];
    lezing = 'gewoon';
    // De aanmelding achter elk stafaccount, zoals de koppeling bij het
    // inloggen ze zet: de tokens van het harnas dragen deze sub.
    mem.users = mem.users.map((u: any) => (u.id === '1' ? { ...u, authId: 'auth-tok-admin' } : u.id === '2' ? { ...u, authId: 'auth-tok-planner' } : u));
    mem.supabaseAdmin = {
      auth: {
        admin: {
          mfa: {
            listFactors: async ({ userId }: { userId: string }) => {
              gelezen.push(userId);
              if (lezing === 'fout') return { data: null, error: { message: 'tijdelijk onbereikbaar' } };
              if (lezing === 'hangt') return new Promise(() => undefined);
              return { data: { factors: factoren[userId] ?? [] }, error: null };
            },
          },
        },
      },
    };
    waarschuwingen = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    fouten = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    if (vorigeMfa === undefined) delete process.env.MFA_STAF; else process.env.MFA_STAF = vorigeMfa;
    delete process.env.TWEEDE_STAP_WACHT_MS;
    waarschuwingen.mockRestore();
    fouten.mockRestore();
  });

  it('aal2 zonder bevestigde factor: één mail naar de admins, één regel in het logboek van het account, en het verzoek slaagt', async () => {
    const res = await verzoek();
    expect(res.status).toBe(200);
    expect(Array.isArray(res.json)).toBe(true);
    expect(gelezen).toEqual(['auth-tok-planner']);
    expect(meldingen()).toHaveLength(1);
    expect(meldingen()[0]).toMatchObject({ to: ['admin@vhb.be'], subject: 'Twee-stapsverificatie ontbreekt, Pieter Planner' });
    expect(String(meldingen()[0]!.text)).toContain('vlak nadat een admin de twee-stapsverificatie van dit account resette');
    expect(logregels()).toHaveLength(1);
    expect(logregels()[0]).toMatchObject({ domain: 'users', entityType: 'user', entityId: '2', actorName: 'Systeem' });
    // Een token zonder `session_id` telt als één aanmelding.
    expect(regel()).toEqual({ versie: 1, sessies: { 'zonder-sessie': { gemeldOp: new Date().toISOString(), bezigSinds: null } } });
    // Het verzoek dat de lezing startte, noteert de tussentijd van de stap.
    expect(res.headers.get('server-timing')).toMatch(/, tweedestap;dur=\d+/);
  });

  it('een tweede verzoek geeft geen tweede mail, ook niet een uur later; na een dag mag er weer een', async () => {
    await verzoek();
    expect((await verzoek()).status).toBe(200);
    // Deze aanmelding is net nagekeken: een minuut leest ze niet opnieuw.
    expect(gelezen).toHaveLength(1);
    expect(meldingen()).toHaveLength(1);
    tik(60 * 60 * 1000);
    await verzoek();
    expect(meldingen()).toHaveLength(1);
    expect(logregels()).toHaveLength(1);
    tik(MELD_VENSTER_MS);
    await verzoek();
    expect(meldingen()).toHaveLength(2);
    expect(logregels()).toHaveLength(2);
  });

  it('een andere instantie mailt niet opnieuw: de ontdubbeling staat in app_settings, niet in het geheugen', async () => {
    await verzoek();
    wisTweedeStapGeheugen();
    expect((await verzoek()).status).toBe(200);
    expect(gelezen).toHaveLength(2);
    expect(meldingen()).toHaveLength(1);
  });

  it('verzoeken die tegelijk binnenkomen delen één lezing, alleen het eerste wacht erop, en er gaat één mail uit', async () => {
    process.env.TWEEDE_STAP_WACHT_MS = '5000';
    let laatLos!: () => void;
    const poort = new Promise<void>((klaar) => { laatLos = klaar; });
    (mem.supabaseAdmin as any).auth.admin.mfa.listFactors = async ({ userId }: { userId: string }) => {
      gelezen.push(userId);
      await poort;
      return { data: { factors: [] }, error: null };
    };
    const eerste = verzoek();
    await vi.waitFor(() => expect(gelezen).toHaveLength(1));
    // Vijf verzoeken terwijl de lezing loopt: ze lezen niet opnieuw en
    // wachten er niet op, dus ze zijn klaar voor de lezing terugkomt.
    const anderen = await Promise.all(Array.from({ length: 5 }, () => verzoek()));
    expect(anderen.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(anderen.some((r) => /tweedestap/.test(r.headers.get('server-timing') ?? ''))).toBe(false);
    expect(gelezen).toHaveLength(1);
    expect(meldingen()).toHaveLength(0);
    laatLos();
    expect((await eerste).status).toBe(200);
    expect(meldingen()).toHaveLength(1);
    expect(logregels()).toHaveLength(1);
  });

  it('aal2 met een bevestigde factor: geen mail, en de factor staat hoogstens een minuut in het geheugen', async () => {
    factoren['auth-tok-planner'] = [{ id: 'f-1', status: 'verified' }];
    expect((await verzoek()).status).toBe(200);
    const tweede = await verzoek();
    expect(tweede.status).toBe(200);
    // Uit het geheugen: geen lezing en geen tussentijd van de stap.
    expect(tweede.headers.get('server-timing')).not.toMatch(/tweedestap/);
    expect(gelezen).toEqual(['auth-tok-planner']);
    expect(meldingen()).toHaveLength(0);
    expect(logregels()).toHaveLength(0);
    // Is de factor intussen weg, dan ziet het eerste verzoek na de minuut dat.
    factoren['auth-tok-planner'] = [];
    tik(FACTOR_GEHEUGEN_MS - 1000);
    await verzoek();
    expect(gelezen).toHaveLength(1);
    tik(1000);
    await verzoek();
    expect(gelezen).toHaveLength(2);
    expect(meldingen()).toHaveLength(1);
  });

  it('een inschrijving die nog niet bevestigd is, telt niet als factor', async () => {
    factoren['auth-tok-planner'] = [{ id: 'f-half', status: 'unverified' }];
    expect((await verzoek()).status).toBe(200);
    expect(meldingen()).toHaveLength(1);
  });

  it('aal1: niets gelezen en geen mail, en de weigering van de poort blijft zoals ze was', async () => {
    const geweigerd = await verzoek('tok-planner');
    expect(geweigerd.status).toBe(403);
    expect(geweigerd.json.code).toBe('mfa_required');
    expect((await verzoek('tok-planner', '/api/me')).status).toBe(200);
    expect((await verzoek('tok-admin', '/api/me')).status).toBe(200);
    expect(gelezen).toEqual([]);
    expect(meldingen()).toHaveLength(0);
    expect(logregels()).toHaveLength(0);
  });

  it('een chauffeur met een sessie op aal2: niets gelezen en geen mail, alleen staf wordt nagekeken', async () => {
    // Hetzelfde token op aal2 als in de andere proeven, maar het account is
    // nu een chauffeur, met een goedgekeurd toestel zoals de chauffeurs van
    // het harnas.
    mem.users = mem.users.map((u: any) => (u.id === '2' ? { ...u, role: 'chauffeur' } : u));
    mem.devices.push({ ...mem.devices.find((d: any) => d.userId === '3'), userId: '2' });
    expect((await api('GET', '/api/leave', { token: 'tok-planner-2fa' })).status).toBe(200);
    expect(gelezen).toEqual([]);
    expect(meldingen()).toHaveLength(0);
    expect(logregels()).toHaveLength(0);
  });

  it('MFA_STAF uit of geen service-role: niets gelezen en geen mail', async () => {
    process.env.MFA_STAF = 'uit';
    expect((await verzoek()).status).toBe(200);
    process.env.MFA_STAF = 'aan';
    mem.supabaseAdmin = null;
    expect((await verzoek()).status).toBe(200);
    expect(gelezen).toEqual([]);
    expect(meldingen()).toHaveLength(0);
    expect(logregels()).toHaveLength(0);
  });

  it('een fout van listFactors: het verzoek slaagt zonder mail, met een waarschuwing, en een minuut geen nieuwe lezing', async () => {
    lezing = 'fout';
    expect((await verzoek()).status).toBe(200);
    expect(meldingen()).toHaveLength(0);
    expect(logregels()).toHaveLength(0);
    expect(gewaarschuwd('factoren van account 2 niet gelezen')).toBe(true);
    expect((await verzoek()).status).toBe(200);
    expect(gelezen).toHaveLength(1);
    // Na de pauze leest het volgende verzoek weer, en dan volgt de melding.
    lezing = 'gewoon';
    tik(PAUZE_NA_FOUT_MS);
    await verzoek();
    expect(gelezen).toHaveLength(2);
    expect(meldingen()).toHaveLength(1);
  });

  it('een lezing die niet op tijd komt: het verzoek gaat na de wachttijd door, zonder mail', async () => {
    process.env.TWEEDE_STAP_WACHT_MS = '50';
    lezing = 'hangt';
    const start = performance.now();
    const res = await verzoek();
    expect(res.status).toBe(200);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(meldingen()).toHaveLength(0);
    expect(logregels()).toHaveLength(0);
    expect(gewaarschuwd('factoren van account 2 niet binnen 50 ms gelezen')).toBe(true);
    // In de pauze daarna wacht een volgend verzoek niet opnieuw.
    expect((await verzoek()).status).toBe(200);
    expect(gelezen).toHaveLength(1);
  });

  it('mislukt de mail, dan geen logregel en een nieuwe poging pas na de claim', async () => {
    vi.mocked(sendEmail).mockResolvedValueOnce({ ok: false, mocked: false, error: 'ECONNREFUSED' });
    expect((await verzoek()).status).toBe(200);
    expect(meldingen()).toHaveLength(0);
    expect(logregels()).toHaveLength(0);
    expect(regel()).toEqual({ versie: 1, sessies: { 'zonder-sessie': { gemeldOp: null, bezigSinds: new Date().toISOString() } } });
    const voor = pogingen();
    tik(CLAIM_MS - 1000);
    await verzoek();
    expect(pogingen()).toBe(voor);
    // Dat verzoek las de factoren: een minuut later loopt de claim af.
    tik(GEEN_FACTOR_GEHEUGEN_MS);
    await verzoek();
    expect(pogingen()).toBe(voor + 1);
    expect(meldingen()).toHaveLength(1);
    expect(logregels()).toHaveLength(1);
    expect(regel()?.sessies['zonder-sessie']).toEqual({ gemeldOp: new Date().toISOString(), bezigSinds: null });
  });

  it('elke aanmelding van het account krijgt haar eigen melding', async () => {
    expect((await verzoekVan('s-1')).status).toBe(200);
    expect(meldingen()).toHaveLength(1);
    tik(GEEN_FACTOR_GEHEUGEN_MS);
    expect((await verzoekVan('s-1')).status).toBe(200);
    expect(gelezen).toHaveLength(2);
    expect(meldingen()).toHaveLength(1);
    expect((await verzoekVan('s-2')).status).toBe(200);
    expect(meldingen()).toHaveLength(2);
    expect(logregels()).toHaveLength(2);
    expect(Object.keys(regel()!.sessies).sort()).toEqual(['s-1', 's-2']);
  });

  it('hoogstens vijf mails per account per dag; daarna alleen een waarschuwing in het log', async () => {
    for (const sessie of ['s-1', 's-2', 's-3', 's-4', 's-5', 's-6']) expect((await verzoekVan(sessie)).status).toBe(200);
    expect(meldingen()).toHaveLength(5);
    expect(logregels()).toHaveLength(5);
    expect(gewaarschuwd('kreeg al 5 meldingen binnen een dag')).toBe(true);
    tik(MELD_VENSTER_MS);
    await verzoekVan('s-6');
    expect(meldingen()).toHaveLength(6);
  });

  it('"net nagekeken" geldt per aanmelding: een andere aanmelding leest meteen', async () => {
    await verzoekVan('s-1');
    await verzoekVan('s-1');
    expect(gelezen).toHaveLength(1);
    await verzoekVan('s-2');
    expect(gelezen).toHaveLength(2);
    tik(GEEN_FACTOR_GEHEUGEN_MS);
    await verzoekVan('s-1');
    expect(gelezen).toHaveLength(3);
  });

  it('met een bevestigde factor begint elke lezing de minuut in het geheugen opnieuw', async () => {
    factoren['auth-tok-planner'] = [{ id: 'f-1', status: 'verified' }];
    await verzoek();
    tik(FACTOR_GEHEUGEN_MS);
    await verzoek();
    expect(gelezen).toHaveLength(2);
    tik(FACTOR_GEHEUGEN_MS - 1000);
    await verzoek();
    expect(gelezen).toHaveLength(2);
    tik(1000);
    await verzoek();
    expect(gelezen).toHaveLength(3);
    expect(meldingen()).toHaveLength(0);
  });

  it('een trage mail houdt het verzoek niet op: het antwoord komt na de wachttijd, de mail loopt verder', async () => {
    process.env.TWEEDE_STAP_WACHT_MS = '50';
    let laatLos!: () => void;
    const poort = new Promise<void>((klaar) => { laatLos = klaar; });
    vi.mocked(sendEmail).mockImplementationOnce(async () => { await poort; return { ok: true, mocked: true }; });
    const start = performance.now();
    expect((await verzoek()).status).toBe(200);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(logregels()).toHaveLength(0);
    // Intussen leest dezelfde aanmelding niet opnieuw.
    expect((await verzoek()).status).toBe(200);
    expect(gelezen).toHaveLength(1);
    laatLos();
    await vi.waitFor(() => expect(logregels()).toHaveLength(1));
    expect(regel()?.sessies['zonder-sessie']).toEqual({ gemeldOp: expect.any(String), bezigSinds: null });
  });

  it('is de stand niet te lezen, dan geen mail en geen logregel', async () => {
    mem.appSettingFout = (soort, sleutel) => soort === 'lees' && sleutel === zonderFactorSleutel('2');
    const voor = pogingen();
    expect((await verzoek()).status).toBe(200);
    expect(pogingen()).toBe(voor);
    expect(logregels()).toHaveLength(0);
    expect(fouten.mock.calls.some((c: unknown[]) => String(c[0]).includes('stand van account 2 niet gelezen'))).toBe(true);
  });

  it('lukt de claim niet, dan geen mail en geen logregel', async () => {
    mem.appSettingFout = (soort, sleutel) => soort === 'schrijf' && sleutel === zonderFactorSleutel('2');
    const voor = pogingen();
    expect((await verzoek()).status).toBe(200);
    expect(pogingen()).toBe(voor);
    expect(regel()).toBeUndefined();
    expect(logregels()).toHaveLength(0);
  });

  it('lukt het bijwerken na de mail niet, dan blijft de claim staan en volgt pas na de claim nog één mail', async () => {
    let schrijfbeurt = 0;
    mem.appSettingFout = (soort, sleutel) => soort === 'schrijf' && sleutel === zonderFactorSleutel('2') && ++schrijfbeurt === 2;
    expect((await verzoek()).status).toBe(200);
    expect(meldingen()).toHaveLength(1);
    expect(logregels()).toHaveLength(1);
    expect(regel()).toEqual({ versie: 1, sessies: { 'zonder-sessie': { gemeldOp: null, bezigSinds: new Date().toISOString() } } });
    tik(GEEN_FACTOR_GEHEUGEN_MS);
    await verzoek();
    expect(gelezen).toHaveLength(2);
    expect(meldingen()).toHaveLength(1);
    tik(CLAIM_MS);
    await verzoek();
    expect(meldingen()).toHaveLength(2);
    expect(regel()?.sessies['zonder-sessie']).toEqual({ gemeldOp: new Date().toISOString(), bezigSinds: null });
  });

  it('wat een andere instantie tijdens de mail bijschreef, blijft na de mail in de stand staan', async () => {
    const sleutel = zonderFactorSleutel('2');
    const ander = { gemeldOp: new Date().toISOString(), bezigSinds: null };
    vi.mocked(sendEmail).mockImplementationOnce(async () => {
      const stand = mem.appSettings[sleutel] as ZonderFactorRegel;
      mem.appSettings[sleutel] = { ...stand, sessies: { ...stand.sessies, 's-9': ander } };
      return { ok: true, mocked: true };
    });
    expect((await verzoek()).status).toBe(200);
    expect(regel()?.sessies).toEqual({ 's-9': ander, 'zonder-sessie': { gemeldOp: new Date().toISOString(), bezigSinds: null } });
  });

  it('een verzending die blijft hangen, houdt een nieuwe lezing hoogstens twee minuten tegen', async () => {
    process.env.TWEEDE_STAP_WACHT_MS = '50';
    vi.mocked(sendEmail).mockImplementationOnce(() => new Promise<never>(() => undefined));
    const voor = pogingen();
    expect((await verzoek()).status).toBe(200);
    await vi.waitFor(() => expect(pogingen()).toBe(voor + 1));
    await verzoek();
    tik(GEEN_FACTOR_GEHEUGEN_MS);
    await verzoek();
    expect(gelezen).toHaveLength(1);
    tik(BEZIG_MAX_MS - GEEN_FACTOR_GEHEUGEN_MS);
    await verzoek();
    expect(gelezen).toHaveLength(2);
    // De claim van de hangende verzending telt nog: geen tweede poging.
    expect(pogingen()).toBe(voor + 1);
  });
});
