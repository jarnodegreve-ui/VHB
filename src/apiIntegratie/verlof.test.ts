// @vitest-environment node
import {
  api,
  KLOK_ISO,
  mem,
} from './harnas';
import { describe, it, expect, beforeEach, vi } from 'vitest';

describe('verlof: scoped diff-autorisatie (regressie hotfix #66)', () => {
  it('accepteert een gescopede payload zonder verlof van collega\'s te verwijderen', async () => {
    // Chauffeur A stuurt exact wat de gescopede GET teruggaf — vroeger gaf
    // dit 403 ("intrekking van andermans verlof") of erger: verwijdering.
    const own = mem.leave.filter((l) => l.userId === '3');
    const res = await api('POST', '/api/leave', { token: 'tok-a', body: own });
    expect(res.status).toBe(200);
    expect(mem.leave.find((l) => l.id === 'l-b1')).toBeTruthy();
  });

  it('laat een chauffeur een eigen pending-aanvraag toevoegen', async () => {
    const own = mem.leave.filter((l) => l.userId === '3');
    const nieuw = { id: 'l-a3', userId: '3', startDate: '2027-09-01', endDate: '2027-09-02', type: 'betaald_verlof', status: 'pending', comment: '', createdAt: '2026-06-12T08:00:00Z' };
    const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...own, nieuw] });
    expect(res.status).toBe(200);
    expect(mem.leave.find((l) => l.id === 'l-a3')).toBeTruthy();
  });

  it('meldt een nieuwe aanvraag alleen aan actieve planners/admins, niet aan een gepauzeerd staf-account (controle-ronde 27-08)', async () => {
    mem.users = [...mem.users, { id: '9', name: 'Paula Gepauzeerd', email: 'paula@vhb.be', role: 'planner', isActive: false }];
    const own = mem.leave.filter((l) => l.userId === '3');
    const nieuw = { id: 'l-a4', userId: '3', startDate: '2027-09-08', endDate: '2027-09-09', type: 'betaald_verlof', status: 'pending', comment: '', createdAt: '2026-08-28T08:00:00Z' };
    const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...own, nieuw] });
    expect(res.status).toBe(200);
    const naarStaf = mem.pushesSent.filter((p) => p.userIds.includes('2'));
    expect(naarStaf.length).toBeGreaterThan(0); // de actieve planner krijgt het seintje…
    expect(mem.pushesSent.some((p) => p.userIds.includes('9'))).toBe(false); // …het gepauzeerde account niet
  });

  it('weigert een nieuwe aanvraag met een id dat een scheidingsteken bevat (400, audit 07-09, #9)', async () => {
    const own = mem.leave.filter((l) => l.userId === '3');
    const gevormd = { id: 'l-echt|approved', userId: '3', startDate: '2026-09-01', endDate: '2026-09-01', type: 'betaald_verlof', status: 'pending', createdAt: '2026-06-12T08:00:00Z' };
    const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...own, gevormd] });
    expect(res.status).toBe(400);
    expect(mem.leave.find((l) => l.id === 'l-echt|approved')).toBeFalsy();
  });

  describe('verlof in het verleden (Jarno 23-09: ook op de server)', () => {
    const gisteren = () => { const d = new Date(Date.now() - 864e5); return d.toLocaleDateString('en-CA', { timeZone: 'Europe/Brussels' }); };
    const vandaag = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Brussels' });

    it('een chauffeur kan geen eigen verlof in het verleden aanvragen (400, niets bewaard)', async () => {
      const own = mem.leave.filter((l) => l.userId === '3');
      const nieuw = { id: 'l-verleden', userId: '3', startDate: gisteren(), endDate: vandaag(), type: 'betaald_verlof', status: 'pending', comment: '', createdAt: new Date().toISOString() };
      const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...own, nieuw] });
      expect(res.status).toBe(400);
      expect(res.json.error).toBe('Je kan geen verlof aanvragen in het verleden.');
      expect(mem.leave.find((l) => l.id === 'l-verleden')).toBeFalsy();
    });

    it('vandaag mag wel', async () => {
      const own = mem.leave.filter((l) => l.userId === '3');
      const nieuw = { id: 'l-vandaag', userId: '3', startDate: vandaag(), endDate: vandaag(), type: 'betaald_verlof', status: 'pending', comment: '', createdAt: new Date().toISOString() };
      const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...own, nieuw] });
      expect(res.status).toBe(200);
    });

    it('ook een admin of planner kan geen eigen verlof in het verleden aanvragen (geen uitzondering)', async () => {
      for (const [token, id] of [['tok-admin', '1'], ['tok-planner', '2']] as const) {
        const nieuw = { id: `l-eigen-${id}`, userId: id, startDate: gisteren(), endDate: gisteren(), type: 'betaald_verlof', status: 'pending', comment: '', createdAt: new Date().toISOString() };
        const res = await api('POST', '/api/leave', { token, body: [...mem.leave, nieuw] });
        expect(res.status).toBe(400);
        expect(mem.leave.find((l) => l.id === `l-eigen-${id}`)).toBeFalsy();
      }
    });

    it('de bestaande registratie door staf namens een chauffeur blijft kunnen (hij belde het door)', async () => {
      const nieuw = { id: 'l-registratie', userId: '3', startDate: gisteren(), endDate: gisteren(), type: 'betaald_verlof', status: 'approved', comment: '', createdAt: new Date().toISOString(), decidedAt: new Date().toISOString() };
      const res = await api('POST', '/api/leave', { token: 'tok-planner', body: [...mem.leave, nieuw] });
      expect(res.status).toBe(200);
      expect(mem.leave.find((l) => l.id === 'l-registratie')).toBeTruthy();
      // Actor en chauffeur blijven onderscheiden in het activiteitenlog.
      const log = mem.activity.find((a: any) => a.entityId === 'l-registratie');
      expect(log?.action).toBe('Verlof geregistreerd');
      expect(log?.actorName).toBe('Pieter Planner');
      expect(log?.message).toMatch(/vastgelegd door Pieter Planner/);
      expect(log?.message).not.toMatch(/^Pieter Planner/);
    });

    it('een chauffeur kan die registratie niet nabootsen met een handmatige request (403, niets bewaard)', async () => {
      const own = mem.leave.filter((l) => l.userId === '3');
      // Voor een collega, meteen goedgekeurd, in het verleden: zoals een registratie door staf.
      const nagebootst = { id: 'l-nagebootst', userId: '4', startDate: gisteren(), endDate: gisteren(), type: 'betaald_verlof', status: 'approved', comment: '', createdAt: new Date().toISOString(), decidedAt: new Date().toISOString() };
      const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...own, nagebootst] });
      expect(res.status).toBe(403);
      expect(mem.leave.find((l) => l.id === 'l-nagebootst')).toBeFalsy();
      // Ook voor zichzelf goedgekeurd in het verleden: geweigerd.
      const zelf = { ...nagebootst, id: 'l-nagebootst-zelf', userId: '3' };
      const res2 = await api('POST', '/api/leave', { token: 'tok-a', body: [...own, zelf] });
      expect(res2.status).toBe(403);
      expect(mem.leave.find((l) => l.id === 'l-nagebootst-zelf')).toBeFalsy();
    });
  });

  it('weigert verlof aanvragen voor een ander (403)', async () => {
    const own = mem.leave.filter((l) => l.userId === '3');
    const voorAnder = { id: 'l-x', userId: '4', startDate: '2026-09-01', endDate: '2026-09-01', type: 'betaald_verlof', status: 'pending', createdAt: '2026-06-12T08:00:00Z' };
    const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...own, voorAnder] });
    expect(res.status).toBe(403);
    expect(mem.leave.find((l) => l.id === 'l-x')).toBeFalsy();
  });

  it('weigert een nieuwe aanvraag die niet als pending start (403)', async () => {
    const own = mem.leave.filter((l) => l.userId === '3');
    const zelfGoedgekeurd = { id: 'l-x', userId: '3', startDate: '2026-09-01', endDate: '2026-09-01', type: 'betaald_verlof', status: 'approved', createdAt: '2026-06-12T08:00:00Z' };
    const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...own, zelfGoedgekeurd] });
    expect(res.status).toBe(403);
  });

  it('laat intrekken van eigen pending toe; een weggelaten eigen approved wordt genegeerd (blijft staan)', async () => {
    const zonderPending = mem.leave.filter((l) => l.userId === '3' && l.id !== 'l-a1');
    const ok = await api('POST', '/api/leave', { token: 'tok-a', body: zonderPending });
    expect(ok.status).toBe(200);
    expect(mem.leave.find((l) => l.id === 'l-a1')).toBeFalsy();

    // Eigen approved weglaten is géén intrekking (stale sessie): genegeerd,
    // niet verwijderd — en geen storende 403 op de rest van de save.
    const zonderApproved = mem.leave.filter((l) => l.userId === '3' && l.id !== 'l-a2');
    const res = await api('POST', '/api/leave', { token: 'tok-a', body: zonderApproved });
    expect(res.status).toBe(200);
    expect(mem.leave.find((l) => l.id === 'l-a2')).toBeTruthy();
  });

  it('negeert een inhoudelijke wijziging van een bestaande aanvraag door een chauffeur (blijft ongewijzigd, geen clobber)', async () => {
    const own = mem.leave.filter((l) => l.userId === '3').map((l) =>
      l.id === 'l-a1' ? { ...l, endDate: '2026-07-10' } : l,
    );
    const res = await api('POST', '/api/leave', { token: 'tok-a', body: own });
    expect(res.status).toBe(200);
    // Echo van een bestaand record wordt niet weggeschreven → origineel behouden.
    expect(mem.leave.find((l) => l.id === 'l-a1')?.endDate).toBe('2026-07-03');
  });

  it('laat de planner een aanvraag goedkeuren en verwijderingen doorvoeren', async () => {
    const payload = mem.leave
      .filter((l) => l.id !== 'l-b1') // bewuste verwijdering door planner
      .map((l) => (l.id === 'l-a1' ? { ...l, status: 'approved', decidedAt: '2026-06-12T09:00:00Z' } : l));
    const res = await api('POST', '/api/leave', { token: 'tok-planner', body: payload });
    expect(res.status).toBe(200);
    expect(mem.leave.find((l) => l.id === 'l-a1')?.status).toBe('approved');
    expect(mem.leave.find((l) => l.id === 'l-b1')).toBeFalsy();
  });
});

// Beveiligingsscan 01-10 + regel Jarno 02-10. De einddatum werd alleen op het
// patroon getoetst: 9999-12-31 en 9999-99-99 werden bewaard, en elk rapport of
// paneel dat de dagen van zo'n periode telt liep daarna duizenden jaren af.
// De klok van deze tests staat op 15/06/2026, de grens dus op 31/12/2027.
describe('verlof: invoergrenzen (einde uiterlijk 31/12 van volgend jaar, echte kalenderdagen, hoogstens vijf nieuwe)', () => {
  const GRENS_2027 = 'Verlof aanvragen kan tot en met 31/12/2027.';
  const eigen = () => mem.leave.filter((l: any) => l.userId === '3');
  const aanvraag = (over: Record<string, unknown> = {}) => ({ id: 'l-nieuw', userId: '3', startDate: '2027-12-20', endDate: '2027-12-31', type: 'betaald_verlof', status: 'pending', comment: '', createdAt: '2026-06-15T08:00:00Z', ...over });
  const registratie = (over: Record<string, unknown> = {}) => aanvraag({ status: 'approved', decidedAt: '2026-06-15T08:00:00Z', ...over });

  describe('de uiterste einddatum', () => {
    it('een chauffeur kan tot en met 31 december van volgend jaar aanvragen', async () => {
      const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...eigen(), aanvraag()] });
      expect(res.status).toBe(200);
      expect(mem.leave.find((l: any) => l.id === 'l-nieuw')).toMatchObject({ endDate: '2027-12-31', status: 'pending' });
    });

    it.each(['2028-01-01', '2030-07-15', '9999-12-31'])('een einde op %s wordt geweigerd met de tekst van het formulier, er wordt niets bewaard of gemeld', async (endDate) => {
      const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...eigen(), aanvraag({ endDate })] });
      expect(res.status).toBe(400);
      expect(res.json).toEqual({ error: GRENS_2027 });
      expect(mem.leave.find((l: any) => l.id === 'l-nieuw')).toBeFalsy();
      expect(mem.pushesSent).toEqual([]);
      expect(mem.activity).toEqual([]);
    });

    it('geldt voor iedereen: ook een planner of admin die verlof voor een chauffeur vastlegt, of voor zichzelf aanvraagt', async () => {
      for (const token of ['tok-planner', 'tok-admin']) {
        const namens = await api('POST', '/api/leave', { token, body: [...mem.leave, registratie({ endDate: '2028-01-01' })] });
        expect(namens.status, token).toBe(400);
        expect(namens.json.error, token).toBe(GRENS_2027);
      }
      const zelf = await api('POST', '/api/leave', { token: 'tok-admin', body: [...mem.leave, aanvraag({ userId: '1', endDate: '2028-01-01' })] });
      expect(zelf.status).toBe(400);
      expect(mem.leave.find((l: any) => l.id === 'l-nieuw')).toBeFalsy();
      // Binnen de grens blijft de registratie werken.
      const goed = await api('POST', '/api/leave', { token: 'tok-planner', body: [...mem.leave, registratie()] });
      expect(goed.status).toBe(200);
      expect(mem.leave.find((l: any) => l.id === 'l-nieuw')).toMatchObject({ status: 'approved', endDate: '2027-12-31' });
    });

    it('het lopende jaar is het Brusselse: op 31/12 om 23:30 nog 2026, een uur later 2027', async () => {
      // 22:30 UTC = 23:30 in Brussel, nog 2026: de grens is 31/12/2027.
      vi.setSystemTime(new Date('2026-12-31T22:30:00Z'));
      const voor = await api('POST', '/api/leave', { token: 'tok-a', body: [...eigen(), aanvraag({ startDate: '2027-12-20', endDate: '2028-01-01' })] });
      expect(voor.status).toBe(400);
      expect(voor.json.error).toBe(GRENS_2027);
      // 23:30 UTC = 00:30 in Brussel op 01/01/2027, terwijl UTC nog 2026 zegt: de grens is 31/12/2028.
      vi.setSystemTime(new Date('2026-12-31T23:30:00Z'));
      const na = await api('POST', '/api/leave', { token: 'tok-a', body: [...eigen(), aanvraag({ startDate: '2028-12-20', endDate: '2028-12-31' })] });
      expect(na.status).toBe(200);
      const teLaat = await api('POST', '/api/leave', { token: 'tok-a', body: [...mem.leave.filter((l: any) => l.userId === '3'), aanvraag({ id: 'l-nieuw-2', startDate: '2028-12-20', endDate: '2029-01-01' })] });
      expect(teLaat.status).toBe(400);
      expect(teLaat.json.error).toBe('Verlof aanvragen kan tot en met 31/12/2028.');
    });
  });

  describe('echte kalenderdagen', () => {
    it.each([
      ['endDate', '9999-99-99'],
      ['endDate', '2027-02-30'],
      ['endDate', '2027-13-01'],
      ['startDate', '2027-02-29'],
      ['startDate', '2027-00-10'],
    ])('%s = %s past in het patroon maar bestaat niet: geweigerd', async (veld, datum) => {
      const body = [...eigen(), aanvraag({ startDate: '2027-02-01', endDate: '2027-03-15', [veld]: datum })];
      const res = await api('POST', '/api/leave', { token: 'tok-a', body });
      expect(res.status).toBe(400);
      expect(res.json.error).toBe('Ongeldige datum in de aanvraag.');
      expect(mem.leave.find((l: any) => l.id === 'l-nieuw')).toBeFalsy();
      const staf = await api('POST', '/api/leave', { token: 'tok-planner', body: [...mem.leave, registratie({ startDate: '2027-02-01', endDate: '2027-03-15', [veld]: datum })] });
      expect(staf.status).toBe(400);
    });

    it('29 februari in een schrikkeljaar bestaat wel', async () => {
      vi.setSystemTime(new Date('2027-06-15T10:00:00Z'));
      const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...eigen(), aanvraag({ startDate: '2028-02-29', endDate: '2028-02-29' })] });
      expect(res.status).toBe(200);
    });
  });

  describe('bestaande records waarvan de datums niet wijzigen blijven passeren', () => {
    beforeEach(() => {
      mem.leave = [
        ...mem.leave,
        // Wat er vóór deze grens al in kon staan.
        { id: 'l-eeuwig', userId: '4', startDate: '2026-09-01', endDate: '9999-12-31', type: 'ziekte', status: 'approved', comment: '', createdAt: '2026-05-01T08:00:00Z', decidedAt: '2026-05-01T08:00:00Z' },
        { id: 'l-onbestaand', userId: '4', startDate: '2026-02-30', endDate: '9999-99-99', type: 'betaald_verlof', status: 'pending', comment: '', createdAt: '2026-05-01T08:00:00Z' },
      ];
    });

    it('een save van de planner die iets anders beslist gaat door', async () => {
      const payload = mem.leave.map((l: any) => (l.id === 'l-a1' ? { ...l, status: 'approved', decidedAt: '2026-06-15T09:00:00Z' } : l));
      const res = await api('POST', '/api/leave', { token: 'tok-planner', body: payload });
      expect(res.status).toBe(200);
      expect(mem.leave.find((l: any) => l.id === 'l-a1')?.status).toBe('approved');
      expect(mem.leave.find((l: any) => l.id === 'l-eeuwig')?.endDate).toBe('9999-12-31');
    });

    it('zo\'n record zelf afwijzen, annuleren of van type wijzigen kan (zo ruim je het op)', async () => {
      const afwijzen = mem.leave.map((l: any) => (l.id === 'l-onbestaand' ? { ...l, status: 'rejected', decidedAt: '2026-06-15T09:00:00Z' } : l));
      expect((await api('POST', '/api/leave', { token: 'tok-planner', body: afwijzen })).status).toBe(200);
      const annuleren = mem.leave.map((l: any) => (l.id === 'l-eeuwig' ? { ...l, status: 'cancelled' } : l));
      expect((await api('POST', '/api/leave', { token: 'tok-planner', body: annuleren })).status).toBe(200);
      expect(mem.leave.find((l: any) => l.id === 'l-eeuwig')?.status).toBe('cancelled');
      const anderType = mem.leave.map((l: any) => (l.id === 'l-eeuwig' ? { ...l, type: 'betaald_verlof' } : l));
      expect((await api('POST', '/api/leave', { token: 'tok-planner', body: anderType })).status).toBe(200);
    });

    it('het einde inkorten tot binnen de grens kan, verzetten naar een andere te late dag niet', async () => {
      const teLaat = mem.leave.map((l: any) => (l.id === 'l-eeuwig' ? { ...l, endDate: '2099-12-31' } : l));
      const fout = await api('POST', '/api/leave', { token: 'tok-planner', body: teLaat });
      expect(fout.status).toBe(400);
      expect(fout.json.error).toBe(GRENS_2027);
      expect(mem.leave.find((l: any) => l.id === 'l-eeuwig')?.endDate).toBe('9999-12-31');
      const ingekort = mem.leave.map((l: any) => (l.id === 'l-eeuwig' ? { ...l, endDate: '2026-09-30' } : l));
      expect((await api('POST', '/api/leave', { token: 'tok-planner', body: ingekort })).status).toBe(200);
      expect(mem.leave.find((l: any) => l.id === 'l-eeuwig')?.endDate).toBe('2026-09-30');
    });

    it('alleen de start verzetten van een record met een te laat einde toetst de start, niet het oude einde', async () => {
      const start = mem.leave.map((l: any) => (l.id === 'l-eeuwig' ? { ...l, startDate: '2026-09-02' } : l));
      expect((await api('POST', '/api/leave', { token: 'tok-planner', body: start })).status).toBe(200);
      const kapot = mem.leave.map((l: any) => (l.id === 'l-eeuwig' ? { ...l, startDate: '2026-09-31' } : l));
      expect((await api('POST', '/api/leave', { token: 'tok-planner', body: kapot })).status).toBe(400);
    });
  });

  describe('hoogstens vijf nieuwe aanvragen per verzoek voor wie geen staf is', () => {
    const reeks = (aantal: number) => Array.from({ length: aantal }, (_, i) => aanvraag({ id: `l-reeks-${i}`, startDate: `2027-0${i + 1}-10`, endDate: `2027-0${i + 1}-11` }));

    it('vijf tegelijk gaat door (het formulier stuurt er één)', async () => {
      const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...eigen(), ...reeks(5)] });
      expect(res.status).toBe(200);
      expect(mem.leave.filter((l: any) => String(l.id).startsWith('l-reeks-'))).toHaveLength(5);
    });

    it('zes tegelijk wordt geweigerd: niets bewaard, geen enkele melding naar de planners', async () => {
      const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...eigen(), ...reeks(6)] });
      expect(res.status).toBe(400);
      expect(res.json.error).toBe('Je kan hoogstens 5 verlofaanvragen tegelijk indienen.');
      expect(mem.leave.filter((l: any) => String(l.id).startsWith('l-reeks-'))).toHaveLength(0);
      expect(mem.pushesSent).toEqual([]);
      // De echo van de eigen bestaande records telt niet mee.
      const metEcho = await api('POST', '/api/leave', { token: 'tok-a', body: [...eigen(), ...eigen(), ...reeks(5)] });
      expect(metEcho.status).toBe(200);
    });

    it('een planner die de papieren lijst overzet is niet begrensd', async () => {
      const res = await api('POST', '/api/leave', { token: 'tok-planner', body: [...mem.leave, ...reeks(8).map((r) => ({ ...r, status: 'approved', decidedAt: '2026-06-15T08:00:00Z' }))] });
      expect(res.status).toBe(200);
      expect(mem.leave.filter((l: any) => String(l.id).startsWith('l-reeks-'))).toHaveLength(8);
    });
  });

  it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty', 'onbekend', ''])('een verloftype "%s" is geen bekend type, ook niet als elk object die naam kent', async (type) => {
    const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...eigen(), aanvraag({ type })] });
    expect(res.status).toBe(400);
    expect(res.json.error).toBe('Ongeldig verloftype.');
    expect(mem.leave.find((l: any) => l.id === 'l-nieuw')).toBeFalsy();
  });

  describe('de ziekmelding volgt dezelfde uiterste einddatum', () => {
    it('een einde na 31/12 van volgend jaar wordt geweigerd, ook als de periode zelf korter dan een jaar is', async () => {
      const res = await api('POST', '/api/leave/sick-report', { token: 'tok-planner', body: { userId: '4', startDate: '2027-12-30', endDate: '2028-01-02' } });
      expect(res.status).toBe(400);
      expect(res.json.error).toBe('Een ziekmelding kan tot en met 31/12/2027 lopen.');
      const ver = await api('POST', '/api/leave/sick-report', { token: 'tok-planner', body: { userId: '4', startDate: '9999-01-01', endDate: '9999-01-05' } });
      expect(ver.status).toBe(400);
      expect(mem.leave.some((l: any) => l.type === 'ziekte')).toBe(false);
    });

    it('tot en met die dag blijft een lange ziekte kunnen', async () => {
      const res = await api('POST', '/api/leave/sick-report', { token: 'tok-planner', body: { userId: '4', startDate: '2027-01-10', endDate: '2027-12-31' } });
      expect(res.status).toBe(200);
      expect(res.json.leave).toMatchObject({ type: 'ziekte', endDate: '2027-12-31' });
    });
  });
});

describe('ziekte werkt door in maandplanning en dekking', () => {
  // De Excel-import is een momentopname: wie dáárna ziek gemeld wordt, stond
  // in het maandrooster nog op zijn dienst en zijn dienst telde in de dekking
  // als ingevuld — terwijl de ziekmeldings-mail het omgekeerde beloofde.
  beforeEach(() => {
    mem.planningCodes = [
      { id: 'pc-ziek', code: 'ziek', description: 'Ziek', category: 'absence' },
      { id: 'pc-bv', code: 'bv', description: 'Betaald Verlof', category: 'leave' },
    ];
    mem.planningMatrix = [
      { id: 'm-1', source_date: '2026-07-15', day_type: 'week', assignments: { 'Chauffeur A': '12', 'Chauffeur B': '11' }, raw_row: '' },
      { id: 'm-2', source_date: '2026-07-16', day_type: 'week', assignments: { 'Chauffeur A': '12' }, raw_row: '' },
    ];
    // Alleen een matrix, geen opgebouwde planning: de grens van de planning
    // is dan de laatste matrixrij (planningGrens.ts). De vaste planning van
    // het harnas (tot 08/07/2026) hoort bij zijn eigen matrix en legde de
    // grens vóór de dagen van deze proeven.
    mem.planning = [];
    mem.leave = [
      { id: 'l-ziek', userId: '3', startDate: '2026-07-15', endDate: '2026-07-15', type: 'ziekte', status: 'approved', comment: '', createdAt: '2026-07-15T06:00:00Z', decidedAt: '2026-07-15T06:00:00Z' },
    ];
  });

  it('een ziekmelding overschrijft de dienst in het maandrooster, alleen op de ziektedagen', async () => {
    const res = await api('GET', '/api/month-planning?month=2026-07', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    // 15/07: ziek — de matrix-code 12 is overschreven met de ziekte-code.
    expect(res.json.cells['3']['2026-07-15']).toMatchObject({ code: 'ziek', kind: 'absence', label: 'Ziek' });
    // 16/07 (buiten de ziekteperiode): de dienst staat er nog gewoon.
    expect(res.json.cells['3']['2026-07-16']).toMatchObject({ kind: 'service' });
    // De collega is onaangeroerd.
    expect(res.json.cells['4']['2026-07-15']).toMatchObject({ kind: 'service' });
  });

  it('de overdekte dienst blijft meegestuurd, zodat een admin hem kan overzetten', async () => {
    // Ziek melden haalt de dienst niet uit de planning: de zieke chauffeur
    // stáát er nog op. Zonder hiddenService was juist het hoofdscenario
    // (ziekte) onbereikbaar in de maandplanning — de cel toont "ziek" en de
    // wissel-actie hangt aan een dienst.
    const res = await api('GET', '/api/month-planning?month=2026-07', { token: 'tok-planner' });
    expect(res.json.cells['3']['2026-07-15']).toMatchObject({ code: 'ziek', hiddenService: '12' });
    // Een afwezigheidsdag zónder dienst eronder krijgt het veld niet.
    mem.leave.push({ id: 'l-bv2', userId: '4', startDate: '2026-07-16', endDate: '2026-07-16', type: 'betaald_verlof', status: 'approved', comment: '', createdAt: '2026-07-10T06:00:00Z', decidedAt: '2026-07-11T06:00:00Z' });
    const res2 = await api('GET', '/api/month-planning?month=2026-07', { token: 'tok-planner' });
    expect(res2.json.cells['4']['2026-07-16'].hiddenService).toBeUndefined();
  });

  it('markeert gewisselde cellen met de swap-herkomst', async () => {
    // Een doorgevoerde wissel verplaatst de cel; de maandplanning moet erbij
    // zeggen dat die afwijkt van de Excel (merkteken + terugdraai-knop).
    mem.leave = [];
    mem.swaps = [{
      id: 's-merk', shiftId: 'sh-a', requesterId: '3', targetDriverId: '4', status: 'approved',
      reason: 'Handmatige wissel door Admin E2E, Ziekte', createdAt: '2026-07-14T08:00:00Z',
      decidedAt: '2026-07-14T09:00:00Z', shiftDate: '2026-07-15', shiftLine: '12', swapType: 'overname',
    }];
    const res = await api('GET', '/api/month-planning?month=2026-07', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    // De dienst staat nu bij chauffeur 4, mét herkomst.
    expect(res.json.cells['4']['2026-07-15']).toMatchObject({
      code: '12', swapId: 's-merk', swapManual: true, swapFrom: 'Chauffeur A',
    });
    // Een gewone ruil (geen handmatige wissel) is wél gemerkt maar niet 'manual'.
    mem.swaps = [{ ...mem.swaps[0], id: 's-ruil', reason: 'Ik heb een afspraak' }];
    const res2 = await api('GET', '/api/month-planning?month=2026-07', { token: 'tok-planner' });
    expect(res2.json.cells['4']['2026-07-15']).toMatchObject({ swapId: 's-ruil', swapManual: false });
  });

  it('ook een naderhand goedgekeurd verlof overschrijft de cel', async () => {
    mem.leave.push({ id: 'l-bv', userId: '4', startDate: '2026-07-15', endDate: '2026-07-16', type: 'betaald_verlof', status: 'approved', comment: '', createdAt: '2026-07-10T06:00:00Z', decidedAt: '2026-07-11T06:00:00Z' });
    const res = await api('GET', '/api/month-planning?month=2026-07', { token: 'tok-planner' });
    expect(res.json.cells['4']['2026-07-15']).toMatchObject({ code: 'bv', kind: 'leave' });
  });

  it('pending of afgewezen leave verandert niets aan het rooster', async () => {
    mem.leave = [
      { id: 'l-p', userId: '3', startDate: '2026-07-15', endDate: '2026-07-15', type: 'ziekte', status: 'pending', comment: '', createdAt: '2026-07-15T06:00:00Z' },
      { id: 'l-r', userId: '4', startDate: '2026-07-15', endDate: '2026-07-15', type: 'betaald_verlof', status: 'rejected', comment: '', createdAt: '2026-07-15T06:00:00Z', decidedAt: '2026-07-15T07:00:00Z' },
    ];
    const res = await api('GET', '/api/month-planning?month=2026-07', { token: 'tok-planner' });
    expect(res.json.cells['3']['2026-07-15']).toMatchObject({ kind: 'service' });
    expect(res.json.cells['4']['2026-07-15']).toMatchObject({ kind: 'service' });
  });

  it('de dienst van een zieke chauffeur telt als gat in de dekking (vandaag/toekomst)', async () => {
    // Toekomstige datums: de dekking past afwezigheid bewust alleen toe op
    // vandaag en later — een gereden dag is geen gat meer (zie test hieronder).
    mem.planningMatrix = [
      { id: 'm-t1', source_date: '2030-07-15', day_type: 'week', assignments: { 'Chauffeur A': '12', 'Chauffeur B': '11' }, raw_row: '' },
      { id: 'm-t2', source_date: '2030-07-16', day_type: 'week', assignments: { 'Chauffeur A': '12' }, raw_row: '' },
    ];
    mem.leave = [
      { id: 'l-t', userId: '3', startDate: '2030-07-15', endDate: '2030-07-15', type: 'ziekte', status: 'approved', comment: '', createdAt: '2030-07-15T06:00:00Z', decidedAt: '2030-07-15T06:00:00Z' },
    ];
    mem.coverageExpectations = { week: ['12', '11'] };
    const res = await api('GET', '/api/coverage-gaps?from=2030-07-15&to=2030-07-16', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    // 15/07: Chauffeur A (dienst 12) is ziek → 12 valt open; 11 blijft gedekt.
    const dag15 = res.json.days.find((d: any) => d.date === '2030-07-15');
    expect(dag15.missing).toEqual(['12']);
    expect(dag15.covered).toBe(1);
    // De tegel weet wie er uitviel en waarom.
    expect(dag15.uitval).toEqual({ '12': { name: 'Chauffeur A', reason: 'ziek' } });
    // 16/07: niemand ziek → geen gat voor 12 (11 staat die dag niet in de matrix).
    const dag16 = res.json.days.find((d: any) => d.date === '2030-07-16');
    expect(dag16.missing).toEqual(['11']);
    // 11 was nooit toegewezen → géén uitval-info (kale chip in de UI).
    expect(dag16.uitval).toBeUndefined();
    // De matrix is alleen voor het gevraagde venster gelezen, niet volledig.
    expect(mem.matrixMaandFilters).toEqual(['2030-07-15..2030-07-16']);
  });

  it('coverage-gaps: een dienst die een collega overnam van een zieke is geen gat meer, maar staat bij `opgevangen` (rapport Openstaande diensten)', async () => {
    mem.planningMatrix = [
      { id: 'm-o1', source_date: '2030-07-15', day_type: 'week', assignments: { 'Chauffeur A': '12' }, raw_row: '' },
    ];
    mem.leave = [
      { id: 'l-o', userId: '3', startDate: '2030-07-15', endDate: '2030-07-15', type: 'ziekte', status: 'approved', comment: '', createdAt: '2030-07-15T06:00:00Z', decidedAt: '2030-07-15T06:00:00Z' },
    ];
    mem.coverageExpectations = { week: ['12'] };
    // Nog niet herverdeeld: een gat, met wie uitviel.
    const voor = await api('GET', '/api/coverage-gaps?from=2030-07-15&to=2030-07-15', { token: 'tok-planner' });
    expect(voor.json.days[0]).toMatchObject({ missing: ['12'], uitval: { '12': { name: 'Chauffeur A', reason: 'ziek' } } });
    expect(voor.json.days[0].opgevangen).toBeUndefined();
    // De planning zet de dienst over naar Chauffeur B: gedekt, en het rapport weet door wie.
    mem.swaps = [{
      id: 's-o', shiftId: 'sh-o', requesterId: '3', targetDriverId: '4', status: 'approved', reason: 'Handmatige wissel door Planner, ziekte',
      createdAt: '2030-07-14T08:00:00Z', decidedAt: '2030-07-14T08:00:00Z', shiftDate: '2030-07-15', shiftLine: '12', swapType: 'overname',
    }];
    const na = await api('GET', '/api/coverage-gaps?from=2030-07-15&to=2030-07-15', { token: 'tok-planner' });
    expect(na.json.days[0]).toMatchObject({ missing: [], covered: 1, opgevangen: { '12': { name: 'Chauffeur A', reason: 'ziek', door: 'Chauffeur B' } } });
    expect(na.json.days[0].uitval).toBeUndefined();
    mem.swaps = [];
  });

  it('coverage-gaps: het venster in de query geeft hetzelfde als de volledige matrix (rijen buiten het venster tellen niet mee)', async () => {
    const buiten = [
      { id: 'm-voor', source_date: '2030-07-14', day_type: 'week', assignments: { 'Chauffeur B': '11' }, raw_row: '' },
      { id: 'm-na', source_date: '2030-07-17', day_type: 'week', assignments: { 'Chauffeur B': '11' }, raw_row: '' },
    ];
    mem.planningMatrix = [
      { id: 'm-t1', source_date: '2030-07-15', day_type: 'week', assignments: { 'Chauffeur A': '12', 'Chauffeur B': '11' }, raw_row: '' },
      { id: 'm-t2', source_date: '2030-07-16', day_type: 'week', assignments: { 'Chauffeur A': '12' }, raw_row: '' },
    ];
    mem.coverageExpectations = { week: ['12', '11'] };
    const zonder = await api('GET', '/api/coverage-gaps?from=2030-07-15&to=2030-07-16', { token: 'tok-planner' });
    mem.planningMatrix = [...mem.planningMatrix, ...buiten];
    const met = await api('GET', '/api/coverage-gaps?from=2030-07-15&to=2030-07-16', { token: 'tok-planner' });
    // De dagen zijn dezelfde; alleen de grens van de planning (`planningTot`,
    // sinds 24-11) schuift mee met de matrixrij erna, want die gaat over de
    // hele matrix en niet over het venster.
    const { planningTot: totMet, ...restMet } = met.json;
    const { planningTot: totZonder, ...restZonder } = zonder.json;
    expect(restMet).toEqual(restZonder);
    expect([totZonder, totMet]).toEqual(['2030-07-16', '2030-07-17']);
    expect(met.json.days.map((d: any) => d.date)).toEqual(['2030-07-15', '2030-07-16']);
  });

  it('weekdag-periode: vanaf de ingangsdatum geldt een ander regime (dienstregelingswissel)', async () => {
    // Basis-toewijzing = 'zomer' (dienst 41); vanaf 01-09 geldt 'school'
    // (dienst 21). Matrixrijen zonder eigen dagtype vallen terug op de
    // toewijzing — en die moet per datum de juiste periode pakken.
    mem.planningMatrix = [
      { id: 'm-p1', source_date: '2030-08-26', day_type: '', assignments: {}, raw_row: '' },
      { id: 'm-p2', source_date: '2030-09-02', day_type: '', assignments: {}, raw_row: '' },
    ];
    mem.leave = [];
    mem.coverageExpectations = {
      zomer: ['41'],
      school: ['21'],
      __weekdagen__: ['zomer', 'zomer', 'zomer', 'zomer', 'zomer', 'zomer', 'zomer'],
      '__weekdagen_2030-09-01__': ['school', 'school', 'school', 'school', 'school', 'school', 'school'],
    };
    const res = await api('GET', '/api/coverage-gaps?from=2030-08-26&to=2030-09-02', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    const aug = res.json.days.find((d: any) => d.date === '2030-08-26');
    const sep = res.json.days.find((d: any) => d.date === '2030-09-02');
    expect([aug.dayType, aug.missing]).toEqual(['zomer', ['41']]);
    expect([sep.dayType, sep.missing]).toEqual(['school', ['21']]);
  });

  it('weekdag-periodes overleven een GET/PUT-rondje van de instellingen', async () => {
    mem.coverageExpectations = {};
    const put = await api('PUT', '/api/coverage-expectations', {
      token: 'tok-planner',
      body: {
        dayTypes: [{ name: 'zomer', services: ['41'] }, { name: 'school', services: ['21'] }],
        weekdays: ['zomer', 'zomer', 'zomer', 'zomer', 'zomer', 'zomer', 'zomer'],
        weekdayPeriods: [
          { vanaf: '2030-09-01', weekdays: ['school', 'school', 'school', 'school', 'school', 'school', 'school'] },
          // Ongeldige ingangsdatum → genegeerd, mag de rest niet blokkeren.
          { vanaf: 'kapot', weekdays: ['school'] },
        ],
        overrides: [],
      },
    });
    expect(put.status).toBe(200);
    const get = await api('GET', '/api/coverage-expectations', { token: 'tok-planner' });
    expect(get.status).toBe(200);
    expect(get.json.weekdayPeriods).toEqual([
      { vanaf: '2030-09-01', weekdays: ['school', 'school', 'school', 'school', 'school', 'school', 'school'] },
    ]);
    // De periode-sleutel is reserved en lekt niet als dag-type de lijst in.
    expect(get.json.dayTypes.map((d: any) => d.name)).toEqual(['school', 'zomer']);
  });

  it('een herverdeelde dienst verdwijnt uit de dekking (melding Jarno 14-08)', async () => {
    // De matrix blijft de zieke chauffeur tonen — dat is een momentopname van
    // de Excel. Is de dienst intussen overgenomen, dan is hij gewoon gedekt;
    // zonder deze overlay bleef hij als gat staan mét de naam van de zieke,
    // ook nadat de admin hem had overgezet.
    mem.planningMatrix = [
      { id: 'm-w1', source_date: '2030-07-15', day_type: 'week', assignments: { 'Chauffeur A': '12', 'Chauffeur B': '11' }, raw_row: '' },
    ];
    mem.leave = [
      { id: 'l-w', userId: '3', startDate: '2030-07-15', endDate: '2030-07-15', type: 'ziekte', status: 'approved', comment: '', createdAt: '2030-07-15T06:00:00Z', decidedAt: '2030-07-15T06:00:00Z' },
    ];
    mem.coverageExpectations = { week: ['12', '11'] };

    // Vóór de wissel: dienst 12 is een gat.
    const voor = await api('GET', '/api/coverage-gaps?from=2030-07-15&to=2030-07-15', { token: 'tok-planner' });
    expect(voor.json.days[0].missing).toEqual(['12']);

    // Admin zet dienst 12 over naar chauffeur 4 (niet afwezig).
    mem.swaps = [{
      id: 's-dekking', shiftId: 'sh-x', requesterId: '3', targetDriverId: '4', status: 'approved',
      reason: 'Handmatige wissel door Admin E2E, Ziekte', createdAt: '2030-07-14T08:00:00Z',
      decidedAt: '2030-07-14T09:00:00Z', shiftDate: '2030-07-15', shiftLine: '12', swapType: 'overname',
    }];
    const na = await api('GET', '/api/coverage-gaps?from=2030-07-15&to=2030-07-15', { token: 'tok-planner' });
    expect(na.json.days[0].missing).toEqual([]);
    expect(na.json.days[0].covered).toBe(2);
    expect(na.json.days[0].uitval).toBeUndefined();
  });

  it('een dienst die is overgezet naar iemand die zélf afwezig is, blijft een gat', async () => {
    mem.planningMatrix = [
      { id: 'm-w2', source_date: '2030-07-15', day_type: 'week', assignments: { 'Chauffeur A': '12' }, raw_row: '' },
    ];
    // Beide chauffeurs afwezig: de oorspronkelijke én de overnemer.
    mem.leave = [
      { id: 'l-w1', userId: '3', startDate: '2030-07-15', endDate: '2030-07-15', type: 'ziekte', status: 'approved', comment: '', createdAt: '2030-07-15T06:00:00Z', decidedAt: '2030-07-15T06:00:00Z' },
      { id: 'l-w2', userId: '4', startDate: '2030-07-15', endDate: '2030-07-15', type: 'betaald_verlof', status: 'approved', comment: '', createdAt: '2030-07-10T06:00:00Z', decidedAt: '2030-07-11T06:00:00Z' },
    ];
    mem.coverageExpectations = { week: ['12'] };
    mem.swaps = [{
      id: 's-dekking2', shiftId: 'sh-x', requesterId: '3', targetDriverId: '4', status: 'approved',
      reason: '', createdAt: '2030-07-14T08:00:00Z', decidedAt: '2030-07-14T09:00:00Z',
      shiftDate: '2030-07-15', shiftLine: '12', swapType: 'overname',
    }];
    const res = await api('GET', '/api/coverage-gaps?from=2030-07-15&to=2030-07-15', { token: 'tok-planner' });
    expect(res.json.days[0].missing).toEqual(['12']);
    // …en de tegel noemt de nieuwe eigenaar, niet de oorspronkelijke zieke.
    expect(res.json.days[0].uitval['12']).toMatchObject({ name: 'Chauffeur B', reason: 'verlof' });
  });

  it('een gereden (historische) dag wordt niet met terugwerkende kracht een gat', async () => {
    // Deze test redeneert over de echte kalender (vandaag/gisteren), niet over de vaste juni-klok.
    vi.useRealTimers();
    // Een achteraf ingevoerd ziektebriefje voor 15 juli (verleden): die dag ís
    // gereden — door een invaller die nooit in de matrix is bijgewerkt. De
    // dekking blijft hem als gedekt tonen; alleen vandaag/toekomst filtert.
    mem.coverageExpectations = { week: ['12', '11'] };
    const res = await api('GET', '/api/coverage-gaps?from=2026-07-15&to=2026-07-15', { token: 'tok-planner' });
    const dag = res.json.days[0];
    expect(dag.missing).toEqual([]);
    expect(dag.covered).toBe(2);
    expect(dag.uitval).toBeUndefined();
  });

  it('de dekking matcht de zieke ook op omgekeerde naamvolgorde', async () => {
    // De matrix schrijft "A Chauffeur" (achternaam eerst) — zelfde
    // volgorde-onafhankelijke resolutie als /api/month-planning.
    mem.planningMatrix = [
      { id: 'm-3', source_date: '2030-07-15', day_type: 'week', assignments: { 'A Chauffeur': '12' }, raw_row: '' },
    ];
    mem.leave = [
      { id: 'l-t', userId: '3', startDate: '2030-07-15', endDate: '2030-07-15', type: 'ziekte', status: 'approved', comment: '', createdAt: '2030-07-15T06:00:00Z', decidedAt: '2030-07-15T06:00:00Z' },
    ];
    mem.coverageExpectations = { week: ['12'] };
    const res = await api('GET', '/api/coverage-gaps?from=2030-07-15&to=2030-07-15', { token: 'tok-planner' });
    expect(res.json.days[0].missing).toEqual(['12']);
  });

  it('ziekte wint van overlappend verlof in het maandrooster', async () => {
    mem.leave = [
      { id: 'l-bv', userId: '3', startDate: '2026-07-14', endDate: '2026-07-16', type: 'betaald_verlof', status: 'approved', comment: '', createdAt: '2026-07-01T06:00:00Z', decidedAt: '2026-07-02T06:00:00Z' },
      { id: 'l-zk', userId: '3', startDate: '2026-07-15', endDate: '2026-07-15', type: 'ziekte', status: 'approved', comment: '', createdAt: '2026-07-15T06:00:00Z', decidedAt: '2026-07-15T06:00:00Z' },
    ];
    const res = await api('GET', '/api/month-planning?month=2026-07', { token: 'tok-planner' });
    // Op de ziektedag wint ziek; de dag ervoor/erna blijft verlof.
    expect(res.json.cells['3']['2026-07-15']).toMatchObject({ code: 'ziek' });
    expect(res.json.cells['3']['2026-07-16']).toMatchObject({ code: 'bv' });
  });

  it('een leave-record met kapotte datums overschrijft niets', async () => {
    mem.leave = [
      { id: 'l-kapot', userId: '3', startDate: '', endDate: '2026-07-31', type: 'ziekte', status: 'approved', comment: '', createdAt: '2026-07-01T06:00:00Z' },
    ];
    const res = await api('GET', '/api/month-planning?month=2026-07', { token: 'tok-planner' });
    // Lege startdatum vergeleek vroeger als "altijd waar" en zette de hele
    // maand op ziek; nu wordt zo'n record genegeerd.
    expect(res.json.cells['3']['2026-07-15']).toMatchObject({ kind: 'service' });
  });
});

describe('planning-import, ziekte blokkeert niet, gepland verlof wel', () => {
  // Melding Jarno 15-08: een upload werd geblokkeerd door een "verlofconflict"
  // dat in werkelijkheid een ziekteperiode was. Ziekte is onvoorzien (de Excel
  // wordt vooraf gemaakt) en heeft een eigen herverdeel-flow — alleen gepland
  // verlof (betaald/klein verlet) hoort de import tegen te houden.
  const buildXlsxBase64 = async () => {
    const XLSX = await import('xlsx');
    const serial = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse('1899-12-30T00:00:00Z')) / 86400000);
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['datum', 'dagtype', 'Chauffeur A', 'Chauffeur B', 'aantal'],
      [serial('2030-08-03'), 'W', '12', '14', 2],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'praktijk');
    return (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
  };

  it('preview scheidt ziekte (informatief) van verlof (blokkerend)', async () => {
    mem.leave = [
      { id: 'l-z', userId: '3', startDate: '2030-08-01', endDate: '2030-08-10', type: 'ziekte', status: 'approved', comment: '', createdAt: '2030-07-30T06:00:00Z', decidedAt: '2030-07-30T06:00:00Z' },
    ];
    const res = await api('POST', '/api/planning-matrix/preview', { token: 'tok-planner', body: { xlsxBase64: await buildXlsxBase64() } });
    expect(res.status).toBe(200);
    // Chauffeur A is ziek op 03/08 en staat op dienst 12 → informatief…
    expect(res.json.ziekteDiensten).toHaveLength(1);
    expect(res.json.ziekteDiensten[0]).toMatchObject({ driverName: 'Chauffeur A', serviceNumber: '12' });
    // …maar géén blokkerend verlofconflict.
    expect(res.json.verlofConflicts).toHaveLength(0);
  });

  it('import gaat dóór bij ziekte, en blokkeert nog steeds op betaald verlof', async () => {
    mem.leave = [
      { id: 'l-z', userId: '3', startDate: '2030-08-01', endDate: '2030-08-10', type: 'ziekte', status: 'approved', comment: '', createdAt: '2030-07-30T06:00:00Z', decidedAt: '2030-07-30T06:00:00Z' },
    ];
    const base64 = await buildXlsxBase64();
    const ok = await api('POST', '/api/planning-matrix/import', { token: 'tok-planner', body: { xlsxBase64: base64, periode: { van: '2030-08-03', tot: '2030-08-03' } } });
    expect(ok.status).toBe(200);
    expect(ok.json.success).toBe(true);
    expect(ok.json.ziekteDiensten).toHaveLength(1);

    // Zelfde Excel, maar nu met goedgekeurd betaald verlof: wél blokkeren.
    mem.leave = [
      { id: 'l-bv', userId: '3', startDate: '2030-08-01', endDate: '2030-08-10', type: 'betaald_verlof', status: 'approved', comment: '', createdAt: '2030-07-01T06:00:00Z', decidedAt: '2030-07-02T06:00:00Z' },
    ];
    const geblokkeerd = await api('POST', '/api/planning-matrix/import', { token: 'tok-planner', body: { xlsxBase64: base64, periode: { van: '2030-08-03', tot: '2030-08-03' } } });
    expect(geblokkeerd.status).toBe(400);
    expect(geblokkeerd.json.blocked).toBe(true);
    expect(geblokkeerd.json.verlofConflicts).toHaveLength(1);
  });
});

describe('verloflimieten en verlof registreren (09-09)', () => {
  const ZOMER = { id: 'zomer', naam: 'Zomervakantie', van: '2026-07-01', tot: '2026-08-31', max: 4 };
  const KROKUS = { id: 'krokus', naam: 'Krokus', van: '2026-02-16', tot: '2026-02-22', max: 1 };

  it('GET geeft iedereen de standaard zolang er niets ingesteld is', async () => {
    for (const token of ['tok-a', 'tok-planner', 'tok-admin']) {
      const res = await api('GET', '/api/verlof/limieten', { token });
      expect(res.status).toBe(200);
      expect(res.json).toEqual({ standaard: 2, periodes: [] });
    }
  });

  it('admin stelt limieten in: gesorteerd opgeslagen, gelogd, en daarna voor elke rol leesbaar', async () => {
    const res = await api('PUT', '/api/verlof/limieten', { token: 'tok-admin', body: { standaard: 2, periodes: [ZOMER, KROKUS] } });
    expect(res.status).toBe(200);
    expect(res.json.periodes.map((p: any) => p.id)).toEqual(['krokus', 'zomer']);
    expect(mem.appSettings.verlof_limieten).toEqual({ standaard: 2, periodes: [KROKUS, ZOMER] });
    const log = mem.activity.find((a: any) => a.action === 'Verloflimieten aangepast');
    expect(log?.message).toContain('Zomervakantie (4)');
    const chauffeur = await api('GET', '/api/verlof/limieten', { token: 'tok-a' });
    expect(chauffeur.json.periodes).toHaveLength(2);
  });

  it('planner en chauffeur mogen de limieten niet wijzigen (403)', async () => {
    expect((await api('PUT', '/api/verlof/limieten', { token: 'tok-planner', body: { standaard: 3, periodes: [] } })).status).toBe(403);
    expect((await api('PUT', '/api/verlof/limieten', { token: 'tok-a', body: { standaard: 3, periodes: [] } })).status).toBe(403);
    expect(mem.appSettings.verlof_limieten).toBeUndefined();
  });

  it('weigert ongeldige limieten met een leesbare fout (400)', async () => {
    const omgekeerd = await api('PUT', '/api/verlof/limieten', { token: 'tok-admin', body: { standaard: 2, periodes: [{ ...ZOMER, tot: '2026-06-01' }] } });
    expect(omgekeerd.status).toBe(400);
    expect(String(omgekeerd.json.details)).toMatch(/einddatum/i);
    const teVeel = await api('PUT', '/api/verlof/limieten', { token: 'tok-admin', body: { standaard: 999, periodes: [] } });
    expect(teVeel.status).toBe(400);
    expect(mem.appSettings.verlof_limieten).toBeUndefined();
  });

  it('een planner die verlof namens een chauffeur vastlegt: meteen goedgekeurd, gelogd als registratie, geen mail of push', async () => {
    const nieuw = { id: 'l-papier', userId: '4', startDate: '2026-03-02', endDate: '2026-03-06', type: 'betaald_verlof', status: 'approved', comment: 'Van papier overgezet', createdAt: '2026-09-09T08:00:00Z', decidedAt: '2026-09-09T08:00:00Z' };
    const res = await api('POST', '/api/leave', { token: 'tok-planner', body: [...mem.leave, nieuw] });
    expect(res.status).toBe(200);
    expect(mem.leave.find((l: any) => l.id === 'l-papier')?.status).toBe('approved');
    const log = mem.activity.find((a: any) => a.entityId === 'l-papier');
    expect(log?.action).toBe('Verlof geregistreerd');
    expect(log?.message).toContain('Pieter Planner');
    // Geen "je verlof is goedgekeurd"-mail en geen push: de chauffeur wist het al.
    expect(mem.emailsSent.filter((m) => (m.context ?? '').startsWith('leave:'))).toHaveLength(0);
    expect(mem.pushesSent.filter((p) => p.payload.soort === 'verlof')).toHaveLength(0);
  });

  it('een aanvraag van een chauffeur zelf heet nog steeds "Verlof aangevraagd"', async () => {
    const nieuw = { id: 'l-eigen', userId: '3', startDate: '2026-11-02', endDate: '2026-11-03', type: 'betaald_verlof', status: 'pending', comment: '', createdAt: '2026-09-09T08:00:00Z' };
    const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...mem.leave.filter((l: any) => String(l.userId) === '3'), nieuw] });
    expect(res.status).toBe(200);
    expect(mem.activity.find((a: any) => a.entityId === 'l-eigen')?.action).toBe('Verlof aangevraagd');
  });
});

describe('extra vrije dagen (feestdagen) (10-09)', () => {
  const BRUG = { id: 'brug', naam: 'Brugdag', datum: '2026-05-15' };
  const SLUIT = { id: 'sluit', naam: 'Bedrijfssluiting', datum: '2026-12-24' };

  it('GET geeft iedereen een lege lijst zolang er niets ingesteld is', async () => {
    for (const token of ['tok-a', 'tok-planner', 'tok-admin']) {
      const res = await api('GET', '/api/verlof/feestdagen', { token });
      expect(res.status).toBe(200);
      expect(res.json).toEqual({ extra: [] });
    }
  });

  it('admin bewaart extra dagen: gesorteerd, ontdubbeld per datum, gelogd', async () => {
    const res = await api('PUT', '/api/verlof/feestdagen', { token: 'tok-admin', body: { extra: [SLUIT, BRUG, { ...BRUG, id: 'dubbel', naam: 'Nog eens' }] } });
    expect(res.status).toBe(200);
    expect(res.json.extra.map((d: any) => d.id)).toEqual(['brug', 'sluit']);
    expect(mem.appSettings.verlof_feestdagen).toEqual({ extra: [BRUG, SLUIT] });
    expect(mem.activity.find((a: any) => a.action === 'Extra vrije dagen aangepast')?.message).toContain('Brugdag (2026-05-15)');
    expect((await api('GET', '/api/verlof/feestdagen', { token: 'tok-a' })).json.extra).toHaveLength(2);
  });

  it('planner en chauffeur mogen niet schrijven (403); een kapotte datum geeft 400', async () => {
    expect((await api('PUT', '/api/verlof/feestdagen', { token: 'tok-planner', body: { extra: [BRUG] } })).status).toBe(403);
    expect((await api('PUT', '/api/verlof/feestdagen', { token: 'tok-a', body: { extra: [BRUG] } })).status).toBe(403);
    const kapot = await api('PUT', '/api/verlof/feestdagen', { token: 'tok-admin', body: { extra: [{ ...BRUG, datum: '15/05/2026' }] } });
    expect(kapot.status).toBe(400);
    expect(mem.appSettings.verlof_feestdagen).toBeUndefined();
  });
});

describe('rapporten ziekte en verlof (GET /api/rapporten/:id)', () => {
  const FEB = 'van=2026-02-01&tot=2026-02-28';
  const RAPPORTEN_STAP2 = [
    `ziekte-kalenderdagen?${FEB}`, `ziekte-details?${FEB}`, `ziekte-per-maand?${FEB}`,
    `verlofaanvragen?${FEB}`, `verlofbezetting?${FEB}`, 'verlof-per-type?jaar=2026',
  ];

  it('ziekte is gevoelig: zonder sessie 401, chauffeur en technieker 403, planner en admin 200', async () => {
    mem.users.push({ id: '5', name: 'Tom Technieker', email: 'tech@vhb.be', role: 'technieker', isActive: true });
    for (const pad of RAPPORTEN_STAP2) {
      expect((await api('GET', `/api/rapporten/${pad}`)).status, pad).toBe(401);
      expect((await api('GET', `/api/rapporten/${pad}`, { token: 'tok-a' })).status, pad).toBe(403);
      expect((await api('GET', `/api/rapporten/${pad}`, { token: 'tok-tech' })).status, pad).toBe(403);
      expect((await api('GET', `/api/rapporten/${pad}`, { token: 'tok-planner' })).status, pad).toBe(200);
      expect((await api('GET', `/api/rapporten/${pad}`, { token: 'tok-admin' })).status, pad).toBe(200);
    }
  });

  it('een onbekend type, een onbekende status of een kapot vinkje is 400 met de fout bij het veld', async () => {
    const type = await api('GET', `/api/rapporten/verlofaanvragen?${FEB}&type=ziekte`, { token: 'tok-planner' });
    expect(type.status).toBe(400);
    expect(type.json.veldfouten).toEqual({ type: 'Ongeldige keuze' });
    const status = await api('GET', `/api/rapporten/verlofaanvragen?${FEB}&status=completed`, { token: 'tok-planner' });
    expect(status.status).toBe(400);
    expect(status.json.veldfouten).toEqual({ status: 'Ongeldige keuze' });
    const vinkje = await api('GET', `/api/rapporten/verlofbezetting?${FEB}&bovenLimiet=ja`, { token: 'tok-planner' });
    expect(vinkje.status).toBe(400);
    expect(vinkje.json.veldfouten).toEqual({ bovenLimiet: 'Ongeldige keuze' });
    // Zonder periode kan geen enkel van deze rapporten.
    expect((await api('GET', '/api/rapporten/ziekte-details', { token: 'tok-planner' })).json.veldfouten).toEqual({ van: 'Kies een begindatum', tot: 'Kies een einddatum' });
  });

  it('ziekte: alleen goedgekeurde meldingen, met de totalen die geen som zijn', async () => {
    mem.leave.push(
      { id: 'z-1', userId: '3', startDate: '2026-01-30', endDate: '2026-02-03', type: 'ziekte', status: 'approved', comment: 'Griep', createdAt: '2026-01-30T06:00:00Z' },
      { id: 'z-2', userId: '4', startDate: '2026-02-10', endDate: '2026-02-10', type: 'ziekte', status: 'cancelled', createdAt: '2026-02-10T06:00:00Z' },
    );
    const perChauffeur = await api('GET', `/api/rapporten/ziekte-kalenderdagen?${FEB}`, { token: 'tok-planner' });
    expect(perChauffeur.json.rijen).toEqual([
      { id: '3', naam: 'Chauffeur A', personeelsnr: null, meldingen: 1, kalenderdagen: 3, langstePeriode: 3, laatsteMelding: '2026-01-30' },
    ]);
    expect(perChauffeur.json.totalen).toEqual({ meldingen: 1, kalenderdagen: 3 });
    expect(perChauffeur.json.bereik).toEqual({ van: '2026-01-30', tot: '2026-02-03' });

    const details = await api('GET', `/api/rapporten/ziekte-details?${FEB}&chauffeur=3`, { token: 'tok-planner' });
    expect(details.json.rijen).toEqual([
      { id: 'z-1', naam: 'Chauffeur A', personeelsnr: null, van: '2026-01-30', tot: '2026-02-03', kalenderdagen: 3, opmerking: 'Griep' },
    ]);

    const perMaand = await api('GET', '/api/rapporten/ziekte-per-maand?van=2026-01-01&tot=2026-02-28', { token: 'tok-planner' });
    expect(perMaand.json.rijen.map((r: any) => [r.maand, r.meldingen, r.kalenderdagen, r.chauffeurs])).toEqual([['Januari 2026', 1, 2, 1], ['Februari 2026', 1, 3, 1]]);
    // Kalenderdagen is een som; de melding en de chauffeur tellen één keer, niet per maand.
    expect(perMaand.json.totalen).toEqual({ kalenderdagen: 5, meldingen: 1, chauffeurs: 1 });
  });

  it('verlof: aanvragen met filters, bezetting met het vinkje en de limiet uit de instellingen, kolommen per type', async () => {
    const aanvragen = await api('GET', '/api/rapporten/verlofaanvragen?van=2026-07-01&tot=2026-08-31&status=pending', { token: 'tok-planner' });
    expect(aanvragen.json.rijen.map((r: any) => [r.id, r.naam, r.type, r.dagen, r.status, r.aangevraagdOp, r.beslistOp, r.opmerking])).toEqual([
      ['l-a1', 'Chauffeur A', 'Betaald verlof', 3, 'In behandeling', '2026-06-01', null, 'rust'],
      // zo 05/07 telt niet, ma 06/07 wel.
      ['l-b1', 'Chauffeur B', 'Klein verlet', 1, 'In behandeling', '2026-06-02', null, 'privé'],
    ]);
    expect(aanvragen.json.totalen).toEqual({ dagen: 4 });

    mem.appSettings.verlof_limieten = { standaard: 0, periodes: [] };
    const week = 'van=2026-08-09&tot=2026-08-13';
    const bezetting = await api('GET', `/api/rapporten/verlofbezetting?${week}`, { token: 'tok-planner' });
    expect(bezetting.json.rijen.map((r: any) => [r.datum, r.dag, r.afwezig, r.limiet, r.bovenLimiet, r.namen])).toEqual([
      ['2026-08-09', 'zo', 0, 0, false, null],
      ['2026-08-10', 'ma', 1, 0, true, 'Chauffeur A'],
      ['2026-08-11', 'di', 1, 0, true, 'Chauffeur A'],
      ['2026-08-12', 'wo', 1, 0, true, 'Chauffeur A'],
      ['2026-08-13', 'do', 0, 0, false, null],
    ]);
    const boven = await api('GET', `/api/rapporten/verlofbezetting?${week}&bovenLimiet=1`, { token: 'tok-planner' });
    expect(boven.json.rijen.map((r: any) => r.datum)).toEqual(['2026-08-10', '2026-08-11', '2026-08-12']);
    // Dezelfde telling als het endpoint van de verlofkalender, dat geen namen geeft.
    const kalender = await api('GET', `/api/leave/bezetting?${week}`, { token: 'tok-a' });
    expect(kalender.json.dagen).toEqual(bezetting.json.rijen.map((r: any) => ({ datum: r.datum, aantal: r.afwezig, limiet: r.limiet })));

    const perType = await api('GET', '/api/rapporten/verlof-per-type?jaar=2026', { token: 'tok-planner' });
    expect(perType.json.kolommen.map((k: any) => k.id)).toEqual(['maand', 'type_betaald_verlof', 'totaal']);
    expect(perType.json.rijen).toHaveLength(12);
    expect(perType.json.totalen).toEqual({ type_betaald_verlof: 3, totaal: 3 });
  });
});

describe('ziekte is geen verlof (Jarno 06-10): geen mail of push naar de chauffeur, eigen logregels', () => {
  const ziek = { id: 'z-b1', userId: '4', startDate: '2026-08-25', endDate: '2026-09-30', type: 'ziekte', status: 'approved', comment: 'griep', createdAt: '2026-08-25T08:00:00Z', decidedAt: '2026-08-25T08:00:00Z' };
  const verlofMails = () => mem.emailsSent.filter((m) => (m.context ?? '').startsWith('leave:'));
  const pushesNaarChauffeurB = () => mem.pushesSent.filter((p) => p.userIds.includes('4'));
  const beslisMails = async () => vi.mocked((await import('../../api/_lib/email.js')).sendLeaveDecisionEmail).mock.calls.length;

  beforeEach(async () => {
    mem.leave = [...mem.leave, ziek];
    vi.mocked((await import('../../api/_lib/email.js')).sendLeaveDecisionEmail).mockClear();
  });

  it('intrekken in Beheer › Ziekte (POST, status cancelled): "Ziekmelding ingetrokken", geen "Verlof geannuleerd", geen mail, geen push', async () => {
    const res = await api('POST', '/api/leave', { token: 'tok-admin', body: mem.leave.map((l: any) => (l.id === 'z-b1' ? { ...l, status: 'cancelled' } : l)) });
    expect(res.status).toBe(200);
    expect(mem.leave.find((l: any) => l.id === 'z-b1')?.status).toBe('cancelled');
    const log = mem.activity.find((a: any) => a.entityId === 'z-b1');
    expect(log?.action).toBe('Ziekmelding ingetrokken');
    expect(log?.message).toContain('Chauffeur B');
    expect(mem.activity.some((a: any) => a.action === 'Verlof geannuleerd')).toBe(false);
    expect(await beslisMails()).toBe(0);
    expect(verlofMails()).toHaveLength(0);
    expect(pushesNaarChauffeurB()).toHaveLength(0);
  });

  it('einddatum bijstellen: "Ziekmelding aangepast" met de oude en de nieuwe periode, geen mail of push', async () => {
    const res = await api('POST', '/api/leave', { token: 'tok-planner', body: mem.leave.map((l: any) => (l.id === 'z-b1' ? { ...l, endDate: '2026-09-15' } : l)) });
    expect(res.status).toBe(200);
    expect(mem.leave.find((l: any) => l.id === 'z-b1')?.endDate).toBe('2026-09-15');
    const log = mem.activity.find((a: any) => a.entityId === 'z-b1');
    expect(log?.action).toBe('Ziekmelding aangepast');
    expect(log?.message).toContain('25/08/2026 t/m 30/09/2026');
    expect(log?.message).toContain('25/08/2026 t/m 15/09/2026');
    expect(await beslisMails()).toBe(0);
    expect(verlofMails()).toHaveLength(0);
    expect(pushesNaarChauffeurB()).toHaveLength(0);
  });

  it('een ongewijzigde echo van een ziekmelding geeft geen logregel', async () => {
    const res = await api('POST', '/api/leave', { token: 'tok-planner', body: [...mem.leave] });
    expect(res.status).toBe(200);
    expect(mem.activity.find((a: any) => a.entityId === 'z-b1')).toBeUndefined();
  });

  it('een planner die een ziekte via de verloflijst vastlegt: "Ziekmelding geregistreerd", niet "Verlof geregistreerd", geen mail of push', async () => {
    const nieuw = { id: 'z-b2', userId: '4', startDate: '2026-10-01', endDate: '2026-10-02', type: 'ziekte', status: 'approved', comment: '', createdAt: '2026-10-06T08:00:00Z', decidedAt: '2026-10-06T08:00:00Z' };
    const res = await api('POST', '/api/leave', { token: 'tok-planner', body: [...mem.leave, nieuw] });
    expect(res.status).toBe(200);
    const log = mem.activity.find((a: any) => a.entityId === 'z-b2');
    expect(log?.action).toBe('Ziekmelding geregistreerd');
    expect(log?.message).toContain('Pieter Planner');
    expect(await beslisMails()).toBe(0);
    expect(verlofMails()).toHaveLength(0);
    expect(pushesNaarChauffeurB()).toHaveLength(0);
  });

  it('een verwijderde ziekmelding heet in het log "Ziekmelding verwijderd", niet "Verlof ingetrokken"', async () => {
    const res = await api('POST', '/api/leave', { token: 'tok-admin', body: mem.leave.filter((l: any) => l.id !== 'z-b1') });
    expect(res.status).toBe(200);
    expect(mem.leave.find((l: any) => l.id === 'z-b1')).toBeUndefined();
    expect(mem.activity.find((a: any) => a.action === 'Ziekmelding verwijderd')?.message).toBe('1 ziekmelding verwijderd.');
    expect(mem.activity.some((a: any) => a.action === 'Verlof ingetrokken')).toBe(false);
  });

  it('een chauffeur kan zichzelf niet ziek melden via een verlofaanvraag (403)', async () => {
    const own = mem.leave.filter((l: any) => l.userId === '3');
    const poging = { id: 'z-a1', userId: '3', startDate: '2026-11-02', endDate: '2026-11-03', type: 'ziekte', status: 'pending', comment: '', createdAt: '2026-10-06T08:00:00Z' };
    const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...own, poging] });
    expect(res.status).toBe(403);
    expect(res.json.error).toContain('via de planning');
    expect(mem.leave.find((l: any) => l.id === 'z-a1')).toBeUndefined();
  });

  it('PATCH op een ziekmelding: goedkeuren of afwijzen is 400, intrekken kan en stuurt niets naar de chauffeur', async () => {
    expect((await api('PATCH', '/api/leave/z-b1', { token: 'tok-planner', body: { status: 'approved', ifStatus: 'approved' } })).status).toBe(400);
    const afwijzen = await api('PATCH', '/api/leave/z-b1', { token: 'tok-planner', body: { status: 'rejected', ifStatus: 'approved', reden: 'nee' } });
    expect(afwijzen.status).toBe(400);
    expect(afwijzen.json.error).toContain('Beheer › Ziekte');
    expect(mem.leave.find((l: any) => l.id === 'z-b1')?.status).toBe('approved');

    const res = await api('PATCH', '/api/leave/z-b1', { token: 'tok-planner', body: { status: 'cancelled', ifStatus: 'approved' } });
    expect(res.status).toBe(200);
    expect(mem.leave.find((l: any) => l.id === 'z-b1')?.status).toBe('cancelled');
    expect(mem.activity.find((a: any) => a.entityId === 'z-b1')?.action).toBe('Ziekmelding ingetrokken');
    expect(await beslisMails()).toBe(0);
    expect(verlofMails()).toHaveLength(0);
    expect(pushesNaarChauffeurB()).toHaveLength(0);
  });

  it('gewoon verlof blijft gewoon verlof: een goedkeuring stuurt nog altijd mail en push naar de aanvrager', async () => {
    const res = await api('PATCH', '/api/leave/l-b1', { token: 'tok-planner', body: { status: 'approved', ifStatus: 'pending' } });
    expect(res.status).toBe(200);
    expect(await beslisMails()).toBe(1);
    expect(mem.pushesSent.find((p) => p.payload.title === 'Verlof goedgekeurd')?.userIds).toEqual(['4']);
  });
});

// Scan 04-11, punt 12. De beslissing toetste de status op een momentopname en
// schreef daarna de hele rij onvoorwaardelijk: van twee beslissers in hetzelfde
// venster won de laatste stil en vertrokken beide mails. Nu is de schrijfactie
// voorwaardelijk op de gelezen status (schrijfLeaveAlsStatus). Het tweede
// verzoek landt hier echt in het venster van het eerste, via de haak
// `mem.voorLeaveStatusWissel`, en gaat zelf ook door de echte route.
describe('verlof: twee beslissers op hetzelfde moment (05-11)', () => {
  const beslisMails = async () => vi.mocked((await import('../../api/_lib/email.js')).sendLeaveDecisionEmail).mock.calls.length;
  const patch = (token: string, body: Record<string, unknown>) => api('PATCH', '/api/leave/l-b1', { token, body });

  beforeEach(async () => {
    vi.mocked((await import('../../api/_lib/email.js')).sendLeaveDecisionEmail).mockClear();
    mem.pushesSent = [];
    mem.activity = [];
  });

  it('de afwijzing landt eerst: de goedkeuring krijgt 409 met de verse status, en er vertrekt één mail en één push', async () => {
    let tweede: { status: number; json: any } | undefined;
    mem.voorLeaveStatusWissel = async () => { tweede = await patch('tok-admin', { status: 'rejected', ifStatus: 'pending', reden: 'te druk' }); };
    const eerste = await patch('tok-planner', { status: 'approved', ifStatus: 'pending' });
    expect(tweede?.status).toBe(200);
    expect(eerste.status).toBe(409);
    expect(eerste.json).toEqual({ error: "Deze aanvraag is intussen al 'rejected', de lijst is ververst.", currentStatus: 'rejected' });
    expect(mem.leave.find((l) => l.id === 'l-b1')).toMatchObject({ status: 'rejected', beslisReden: 'te druk' });
    expect(await beslisMails()).toBe(1);
    expect(mem.pushesSent.filter((p) => p.payload.soort === 'verlof')).toEqual([expect.objectContaining({ userIds: ['4'], payload: expect.objectContaining({ title: 'Verlof afgewezen' }) })]);
    expect(mem.activity.filter((a) => a.entityId === 'l-b1').map((a) => a.action)).toEqual(['Verlof afgewezen']);
  });

  it('de aanvraag is intussen ingetrokken: 404, niets gemaild', async () => {
    mem.voorLeaveStatusWissel = () => { mem.leave = mem.leave.filter((l) => l.id !== 'l-b1'); };
    const res = await patch('tok-planner', { status: 'approved', ifStatus: 'pending' });
    expect(res.status).toBe(404);
    expect(await beslisMails()).toBe(0);
  });
});

// Alleen het versienummer verraadt een oude lijst (23-12), zoals bij het wissen van
// dienstruilen. Daarom haalt de app voor planner en admin de lijst en haar nummer
// uit één antwoord: `saveLeave` met een opdracht (src/lib/verlofOpdracht.ts), met de
// helft van de app in src/app/data/verlofLijst.test.tsx.
describe('verlof: de hele lijst van staf (23-12)', () => {
  const stand = () => mem.leave.map((l: any) => `${l.id}:${l.status}`);
  const nummer = (antwoord: { headers: Headers }) => ({ 'x-collection-revision': antwoord.headers.get('x-collection-revision')! });
  const lees = () => api('GET', '/api/leave', { token: 'tok-planner' });
  /** Verlof vastleggen: de lijst met één aanvraag erbij. */
  const legVast = (lijst: any[], opties: { headers?: Record<string, string>; revisie?: null }) => api('POST', '/api/leave', {
    token: 'tok-planner', body: [...lijst, { id: 'l-plan', userId: '3', startDate: '2027-11-08', endDate: '2027-11-09', type: 'betaald_verlof', status: 'approved', comment: '' }], ...opties,
  });
  const INTUSSEN = ['l-a1:pending', 'l-a2:approved', 'l-b1:approved', 'l-nieuw:pending', 'l-ziek:approved'];
  let scherm: Awaited<ReturnType<typeof lees>>;
  beforeEach(async () => {
    scherm = await lees();
    // Terwijl het scherm openstaat keurt een collega goed, komt er een aanvraag bij en meldt een collega iemand ziek.
    mem.leave.find((l: any) => l.id === 'l-b1')!.status = 'approved';
    mem.leave.push(
      { id: 'l-nieuw', userId: '4', startDate: '2026-09-01', endDate: '2026-09-02', type: 'betaald_verlof', status: 'pending', createdAt: '2026-06-12T07:59:00Z' },
      { id: 'l-ziek', userId: '4', startDate: '2026-06-12', endDate: '2026-06-14', type: 'ziekte', status: 'approved', createdAt: '2026-06-12T08:00:00Z' },
    );
    expect(stand()).toEqual(INTUSSEN);
  });

  it('lijst en nummer uit één antwoord: alleen de eigen wijziging', async () => {
    const vers = await lees();
    expect((await legVast(vers.json, { headers: nummer(vers) })).status).toBe(200);
    expect(stand()).toEqual([...INTUSSEN, 'l-plan:approved']);
  });

  it.each([
    ['met haar eigen nummer', () => ({ headers: nummer(scherm) }), [409, 'revision']],
    ['zonder nummer', () => ({ revisie: null }), [428, 'revision-missing']],
  ] as const)('de oude lijst %s: geweigerd, en er verandert niets', async (_hoe, opties, uitkomst) => {
    const res = await legVast(scherm.json, opties());
    expect([res.status, res.json.conflict]).toEqual(uitkomst);
    expect(stand()).toEqual(INTUSSEN);
  });

  // Deze twee wil niemand: ze leggen vast waarom de app een oude lijst nooit met
  // een jonger nummer mag versturen. De server kan het niet zien.
  it('de oude lijst met het nummer van een verversing: een aanvraag en een ziekmelding weg, een goedkeuring terug naar af', async () => {
    expect((await legVast(scherm.json, { headers: nummer(await lees()) })).status).toBe(200);
    expect(stand()).toEqual(['l-a1:pending', 'l-a2:approved', 'l-b1:pending', 'l-plan:approved']);
  });

  it('ook met het nummer van een eigen beslissing: dat gaat over de volle lijst, het scherm werkt alleen die ene aanvraag bij', async () => {
    const af = await api('PATCH', '/api/leave/l-a1', { token: 'tok-planner', body: { status: 'approved', ifStatus: 'pending' } });
    expect(af.status).toBe(200);
    const bijgewerkt = scherm.json.map((l: any) => (l.id === 'l-a1' ? { ...l, ...af.json.leave } : l));
    expect((await legVast(bijgewerkt, { headers: nummer(af) })).status).toBe(200);
    expect(stand()).toEqual(['l-a1:approved', 'l-a2:approved', 'l-b1:pending', 'l-plan:approved']);
  });
});

describe('verlof: toelichting begrensd en createdAt van de server (05-11)', () => {
  const eigen = () => mem.leave.filter((l: any) => l.userId === '3');
  const aanvraag = (over: Record<string, unknown> = {}) => ({ id: 'l-nieuw', userId: '3', startDate: '2027-12-20', endDate: '2027-12-21', type: 'betaald_verlof', status: 'pending', comment: '', createdAt: '2000-01-01T00:00:00Z', ...over });

  it('een toelichting van meer dan 1000 tekens wordt geweigerd, 1000 mag', async () => {
    const teLang = await api('POST', '/api/leave', { token: 'tok-a', body: [...eigen(), aanvraag({ comment: 'x'.repeat(1001) })] });
    expect(teLang.status).toBe(400);
    expect(teLang.json.error).toBe('De toelichting is te lang (maximaal 1000 tekens).');
    expect(mem.leave.find((l: any) => l.id === 'l-nieuw')).toBeUndefined();
    expect((await api('POST', '/api/leave', { token: 'tok-a', body: [...eigen(), aanvraag({ comment: 'x'.repeat(1000) })] })).status).toBe(200);
  });

  it('createdAt van een nieuwe aanvraag is het servertijdstip; een bestaande rij houdt haar opgeslagen waarde, ook via staf', async () => {
    expect((await api('POST', '/api/leave', { token: 'tok-a', body: [...eigen(), aanvraag()] })).status).toBe(200);
    expect(mem.leave.find((l: any) => l.id === 'l-nieuw')?.createdAt).toBe(KLOK_ISO);
    // Staf schrijft de hele lijst: een gemanipuleerd createdAt op l-a1 blijft wat het was.
    const lijst = mem.leave.map((l: any) => (l.id === 'l-a1' ? { ...l, comment: 'aangepast', createdAt: '1999-01-01T00:00:00Z' } : l));
    expect((await api('POST', '/api/leave', { token: 'tok-planner', body: lijst })).status).toBe(200);
    expect(mem.leave.find((l: any) => l.id === 'l-a1')?.createdAt).toBe('2026-06-01T08:00:00Z');
  });
});

describe('verlof: elk veld van een aanvraag is tekst (04-12)', () => {
  const eigen = () => mem.leave.filter((l: any) => l.userId === '3');
  const aanvraag = (over: Record<string, unknown> = {}) => ({ id: 'l-nieuw', userId: '3', startDate: '2027-12-20', endDate: '2027-12-21', type: 'betaald_verlof', status: 'pending', comment: '', createdAt: '2026-06-12T08:00:00Z', ...over });
  const KOLOMNAMEN = ['beslisreden', 'decidedat', 'createdat', 'userid', 'startdate', 'enddate'];

  it.each([
    ['comment', { tekst: 'x'.repeat(5000) }],
    ['comment', ['rust']],
    ['type', ['betaald_verlof']],
    ['startDate', ['2027-12-20']],
    ['endDate', ['2027-12-21']],
    ['userId', ['3']],
    ['id', ['l-nieuw']],
    ['decidedAt', { op: 'nu' }],
    ['beslisReden', ['druk']],
    // Wat de server zelf zet, krijgt dezelfde toets.
    ['createdAt', ['2026-06-12T08:00:00Z']],
  ])('een aanvraag met %s in een andere vorm dan tekst wordt geweigerd, voor chauffeur en planner', async (veld, waarde) => {
    const voor = structuredClone(mem.leave);
    for (const [token, lijst] of [['tok-a', eigen()], ['tok-planner', mem.leave]] as const) {
      const res = await api('POST', '/api/leave', { token, body: [...lijst, aanvraag({ [veld]: waarde })] });
      expect(res.status).toBe(400);
      expect(res.json.error).toBe(`Ongeldige waarde voor ${veld}: tekst verwacht.`);
    }
    expect(mem.leave).toEqual(voor);
  });

  it.each([[['pending']], [3], [null]])('de status is altijd tekst: %j wordt geweigerd', async (status) => {
    const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...eigen(), aanvraag({ status })] });
    expect(res.status).toBe(400);
    expect(res.json.error).toBe('Ongeldige waarde voor status: tekst verwacht.');
    expect(mem.leave.find((l: any) => l.id === 'l-nieuw')).toBeUndefined();
  });

  it.each([[null], ['l-a1'], [['l-a1']]])('een item dat geen record is (%j) wordt geweigerd', async (item) => {
    const res = await api('POST', '/api/leave', { token: 'tok-planner', body: [...mem.leave, item] });
    expect(res.status).toBe(400);
    expect(res.json.error).toBe('Ongeldig formaat: elk item in de lijst hoort een record te zijn.');
  });

  it('de kolomnamen van de database zijn geen invoer: een nieuwe aanvraag draagt geen weigerreden en geen beslismoment', async () => {
    const res = await api('POST', '/api/leave', {
      token: 'tok-a',
      body: [...eigen(), aanvraag({ beslisreden: 'x'.repeat(5000), decidedat: '2020-01-01T00:00:00Z', createdat: '2020-01-01T00:00:00Z', userid: '4', startdate: '2020-01-01', enddate: '2020-01-02' })],
    });
    expect(res.status).toBe(200);
    const bewaard = mem.leave.find((l: any) => l.id === 'l-nieuw');
    expect(bewaard).toMatchObject({ userId: '3', startDate: '2027-12-20', endDate: '2027-12-21', status: 'pending', createdAt: KLOK_ISO });
    for (const sleutel of KOLOMNAMEN) expect(bewaard).not.toHaveProperty(sleutel);
    expect(bewaard.beslisReden).toBeUndefined();
    expect(bewaard.decidedAt).toBeUndefined();
  });

  it('ook van de planning: wat onder een kolomnaam meekomt, wordt niet bewaard', async () => {
    const res = await api('POST', '/api/leave', {
      token: 'tok-planner',
      body: [...mem.leave, aanvraag({ id: 'l-staf', status: 'approved', userid: '4', startdate: '2020-01-01', enddate: '2020-01-02', beslisreden: 'x'.repeat(5000), decidedat: '2020-01-01T00:00:00Z', createdat: '2020-01-01T00:00:00Z' })],
    });
    expect(res.status).toBe(200);
    const bewaard = mem.leave.find((l: any) => l.id === 'l-staf');
    expect(bewaard).toMatchObject({ userId: '3', startDate: '2027-12-20', endDate: '2027-12-21', status: 'approved', createdAt: KLOK_ISO });
    for (const sleutel of KOLOMNAMEN) expect(bewaard).not.toHaveProperty(sleutel);
    expect(bewaard.beslisReden).toBeUndefined();
  });

  it.each([
    ['id', 'a'.repeat(65), 64],
    ['userId', '3'.repeat(201), 200],
    ['startDate', '2'.repeat(33), 32],
    ['endDate', '2'.repeat(33), 32],
    ['type', 't'.repeat(33), 32],
    ['status', 'p'.repeat(33), 32],
    ['decidedAt', '2'.repeat(65), 64],
  ])('een nieuwe waarde voor %s boven de grens wordt geweigerd, voor chauffeur en planner', async (veld, waarde, max) => {
    const voor = structuredClone(mem.leave);
    for (const [token, lijst] of [['tok-a', eigen()], ['tok-planner', mem.leave]] as const) {
      const res = await api('POST', '/api/leave', { token, body: [...lijst, aanvraag({ [veld]: waarde })] });
      expect(res.status, token).toBe(400);
      expect(res.json.error, token).toBe(`Ongeldige waarde voor ${veld}: te lang (maximaal ${max} tekens).`);
    }
    expect(mem.leave).toEqual(voor);
  });

  it('precies op de grens gaat door: een id van 64 tekens', async () => {
    const id = 'a'.repeat(64);
    const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...eigen(), aanvraag({ id })] });
    expect(res.status).toBe(200);
    expect(mem.leave.map((l: any) => l.id)).toContain(id);
  });

  it('een gewijzigde waarde boven de grens op een bestaande aanvraag wordt geweigerd', async () => {
    const voor = structuredClone(mem.leave);
    const res = await api('POST', '/api/leave', { token: 'tok-planner', body: mem.leave.map((l: any) => (l.id === 'l-a1' ? { ...l, type: 't'.repeat(33) } : l)) });
    expect(res.status).toBe(400);
    expect(res.json.error).toBe('Ongeldige waarde voor type: te lang (maximaal 32 tekens).');
    expect(mem.leave).toEqual(voor);
  });

  it('een bestaande aanvraag die met haar id als getal terugkomt is dezelfde aanvraag: de beslissing wordt gelogd en gemeld', async () => {
    const { sendLeaveDecisionEmail } = await import('../../api/_lib/email.js');
    vi.mocked(sendLeaveDecisionEmail).mockClear();
    mem.leave = [...mem.leave, { id: '77', userId: '3', startDate: '2026-08-03', endDate: '2026-08-04', type: 'betaald_verlof', status: 'pending', comment: '', createdAt: '2026-06-01T08:00:00Z' }];
    const lijst = mem.leave.map((l: any) => (l.id === '77' ? { ...l, id: 77, status: 'approved', decidedAt: '2026-06-15T09:00:00Z' } : l));
    const res = await api('POST', '/api/leave', { token: 'tok-planner', body: lijst });
    expect(res.status).toBe(200);
    expect(mem.leave.filter((l: any) => String(l.id) === '77')).toHaveLength(1);
    expect(mem.leave.find((l: any) => String(l.id) === '77')).toMatchObject({ status: 'approved', createdAt: '2026-06-01T08:00:00Z' });
    // Een beslissing over een bestaande aanvraag, geen nieuwe registratie.
    expect(mem.activity.filter((a: any) => String(a.entityId) === '77').map((a: any) => a.action)).toEqual(['Verlof goedgekeurd']);
    expect(vi.mocked(sendLeaveDecisionEmail)).toHaveBeenCalledTimes(1);
    expect(mem.pushesSent.filter((p: any) => p.payload.title === 'Verlof goedgekeurd').map((p: any) => p.userIds)).toEqual([['3']]);
  });

  it.each([[undefined], [''], ['a,b"c'], ['met spatie'], ['../x']])('een nieuw record met id %j wordt ook van de planning geweigerd', async (id) => {
    const voor = structuredClone(mem.leave);
    for (const token of ['tok-planner', 'tok-admin']) {
      const res = await api('POST', '/api/leave', { token, body: [...mem.leave, aanvraag({ id, status: 'approved' })] });
      expect(res.status, token).toBe(400);
      expect(res.json.error, token).toBe('Ongeldig aanvraag-id.');
    }
    expect(mem.leave).toEqual(voor);
  });

  it('een bestaand record houdt het id dat het heeft en blijft te bewerken', async () => {
    mem.leave = [...mem.leave, { id: 'oud.1', userId: '4', startDate: '2026-08-03', endDate: '2026-08-04', type: 'betaald_verlof', status: 'pending', comment: '', createdAt: '2026-06-01T08:00:00Z' }];
    const res = await api('POST', '/api/leave', { token: 'tok-planner', body: mem.leave.map((l: any) => (l.id === 'oud.1' ? { ...l, comment: 'aangepast' } : l)) });
    expect(res.status).toBe(200);
    expect(mem.leave.find((l: any) => l.id === 'oud.1')?.comment).toBe('aangepast');
  });

  it('een nieuwe waarde boven de grens wordt geweigerd, een oud record met een lange waarde houdt niets tegen', async () => {
    const teLang = await api('POST', '/api/leave', { token: 'tok-planner', body: [...mem.leave, aanvraag({ userId: '3'.repeat(201) })] });
    expect(teLang.status).toBe(400);
    expect(teLang.json.error).toBe('Ongeldige waarde voor userId: te lang (maximaal 200 tekens).');
    // Een record van vroeger met een lange waarde: de planner past er iets anders aan.
    mem.leave = mem.leave.map((l: any) => (l.id === 'l-a2' ? { ...l, decidedAt: '2026-05-02T08:00:00Z' + ' '.repeat(80) } : l));
    const lijst = mem.leave.map((l: any) => (l.id === 'l-a1' ? { ...l, comment: 'aangepast' } : l));
    expect((await api('POST', '/api/leave', { token: 'tok-planner', body: lijst })).status).toBe(200);
    expect(mem.leave.find((l: any) => l.id === 'l-a1')?.comment).toBe('aangepast');
  });
});
