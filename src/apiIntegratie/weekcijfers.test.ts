// @vitest-environment node
import { api, KLOK_ISO as NU, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendEmail } from '../../api/_lib/email.js';

// De cijfers van de afgelopen zeven dagen in het weekoverzicht: wie er actief was, en
// hoeveel verlof en dienstruilen er nieuw zijn, beslist of uitgevoerd, en nog openstaan.
// Gemeten aan de mail die de taak opstelt. De mail en de opslag zijn nagebootst, er
// vertrekt niets.
//
// De rest van het overzicht heeft eigen tests: de foutmeldingen, de weekdag, het
// tijdsbudget en de openstaande diensten in communicatie.test.ts, de attesten die
// vervallen in dekking.test.ts en de regel over de twee-stapsverificatie in
// tweedeStap.test.ts.
const CRON = { headers: { Authorization: 'Bearer test-cron-secret' } };
// De klok van het harnas staat op maandag 15 juni 2026 om 12.00 uur.
const GRENS = '2026-06-08T10:00:00.000Z';
const NET_TE_OUD = '2026-06-08T09:59:59.999Z';
const DEZE_WEEK = '2026-06-12T08:00:00.000Z';
const LANG_GELEDEN = '2026-04-01T08:00:00.000Z';
const UITGEVOERD = ['Dienstruil goedgekeurd', 'Diensten handmatig gewisseld', 'Dienst handmatig overgezet'];
const TWEEDE_STAP = 'Twee-stapsverificatie: niet nagekeken';
const LEZERS = ['getAanwezigheid', 'getLeaveData', 'getSwapsData', 'getSwapExecutions'] as const;

let nummer = 0;
const verlof = (velden: Record<string, unknown> = {}) => ({
  id: `v-${++nummer}`, userId: '3', startDate: '2026-07-06', endDate: '2026-07-07', type: 'betaald_verlof', status: 'approved', comment: '', createdAt: LANG_GELEDEN, ...velden,
});
const ruil = (velden: Record<string, unknown> = {}) => ({
  id: `r-${++nummer}`, shiftId: 'sh-a', requesterId: '3', targetDriverId: '4', status: 'rejected', reason: '', createdAt: LANG_GELEDEN, ...velden,
});
const logregel = (action: string, createdAt: string, entityId = 'r-0') => ({ id: `log-${++nummer}`, entityType: 'swap', entityId, action, createdAt });
const sessie = (user_id: string, last_seen_at: string, velden: Record<string, unknown> = {}) => ({ user_id, role: 'chauffeur', started_at: last_seen_at, last_seen_at, ...velden });
const keer = <T,>(aantal: number, maak: () => T) => Array.from({ length: aantal }, maak);

/** Eén keer de taak, met de mails die ze zou versturen, ook in opmaak. */
const overzicht = async () => {
  vi.mocked(sendEmail).mockClear();
  const res = await api('GET', '/api/cron/error-digest', CRON);
  expect(res.status).toBe(200);
  return { antwoord: res.json, mails: vi.mocked(sendEmail).mock.calls.map(([mail]) => mail) };
};
/** De regels onder de kop met het venster, zoals ze in de tekst van de mail staan. */
const blok = async (kop = 'Afgelopen 7 dagen') => {
  const { mails } = await overzicht();
  expect(mails).toHaveLength(1);
  const regels = String(mails[0].text).split('\n');
  const begin = regels.indexOf(kop);
  expect(begin, `de kop ${kop}`).toBeGreaterThan(-1);
  return regels.slice(begin + 1, regels.indexOf('', begin));
};
const regelVan = async (label: string, kop?: string) => (await blok(kop)).find((regel) => regel.startsWith(`${label}: `));

let spionnen: Array<{ mockRestore: () => void }> = [];
let meldingen: unknown[][] = [];
const opslag = async () => (await import('../../api/_lib/storage.js')) as any;
/** Laat één lezing mislukken. Verlof en ruilen worden vroeger in de taak ook gelezen,
 *  voor de openstaande diensten: bij verlof telt daarom alleen de vraag zonder grens. */
const laatMislukken = async (lezer: (typeof LEZERS)[number], fout: unknown) => {
  const laag = await opslag();
  const gewoon = laag[lezer];
  spionnen.push(vi.spyOn(laag, lezer).mockImplementation(async (...args: any[]) => {
    if (lezer === 'getLeaveData' && args.length > 0) return gewoon(...args);
    throw fout;
  }));
};
const weekmeldingen = () => meldingen.filter(([begin]) => String(begin).includes('weekcijfers'));
/** Zet de klok, en maakt van die dag de dag van het weekoverzicht. */
const zetKlok = (moment: string) => {
  vi.setSystemTime(new Date(moment));
  process.env.ERROR_DIGEST_WEEKDAG = String(new Date().getDay());
};

beforeEach(() => {
  zetKlok(NU);
  mem.leave = [];
  mem.swaps = [];
  mem.presence = [];
  mem.activity = [];
  mem.doorvoerUitActiviteit = true;
  meldingen = [];
  spionnen = [
    vi.spyOn(console, 'error').mockImplementation((...tekst) => { meldingen.push(tekst); }),
    vi.spyOn(console, 'log').mockImplementation(() => {}),
  ];
});
afterEach(() => {
  for (const spion of spionnen) spion.mockRestore();
  for (const naam of ['ERROR_DIGEST_WEEKDAG', 'ERROR_DIGEST_INTERVAL_MIN', 'ERROR_DIGEST_BUDGET_MS']) delete process.env[naam];
});

describe('de weekcijfers in het weekoverzicht', () => {
  it('staan met vaste woorden in een vaste volgorde, in de tekst en in de opmaak van de mail', async () => {
    // Elk getal is anders, en elk record telt maar in één getal mee.
    mem.presence = ['3', '4'].flatMap((wie) => keer(5, () => sessie(wie, DEZE_WEEK)));
    mem.leave = [...keer(3, () => verlof({ createdAt: DEZE_WEEK })), ...keer(4, () => verlof({ decidedAt: DEZE_WEEK })), ...keer(5, () => verlof({ status: 'pending' }))];
    mem.swaps = [...keer(6, () => ruil({ createdAt: DEZE_WEEK })), ...keer(8, () => ruil({ status: 'pending' }))];
    mem.activity = keer(7, () => logregel(UITGEVOERD[0], DEZE_WEEK));
    const { mails } = await overzicht();
    expect(mails).toHaveLength(1);
    const cijfers = ['Actieve gebruikers: 2', 'Verlof: 3 nieuw, 4 beslist, 5 open', 'Dienstruil: 6 nieuw, 7 uitgevoerd, 8 open', TWEEDE_STAP];
    expect(mails[0].subject).toBe('Weekoverzicht portaal: geen meldingen');
    expect(mails[0].text).toContain(`\n\nAfgelopen 7 dagen\n${cijfers.join('\n')}\n\n`);
    // De regel die een inbox naast het onderwerp toont, draagt dezelfde cijfers.
    expect(mails[0].html).toContain(cijfers.join(' · '));
  });

  it('staan er ook in een week waarin niets gebeurde', async () => {
    expect(await blok()).toEqual(['Actieve gebruikers: 0', 'Verlof: 0 nieuw, 0 beslist, 0 open', 'Dienstruil: 0 nieuw, 0 uitgevoerd, 0 open', TWEEDE_STAP]);
  });

  describe('actieve gebruikers', () => {
    it('telt personen, geen sessies, van elke rol en op hun laatste teken van leven', async () => {
      mem.presence = [
        // Twee sessies op één dag en nog een op een andere dag.
        sessie('3', DEZE_WEEK), sessie('3', '2026-06-12T15:00:00.000Z'), sessie('3', '2026-06-14T15:00:00.000Z'),
        sessie('2', GRENS, { role: 'planner' }),
        // Begonnen vóór de zeven dagen en daarna nog gezien: telt mee.
        sessie('4', DEZE_WEEK, { started_at: LANG_GELEDEN }),
        sessie('5', DEZE_WEEK, { role: 'technieker' }), sessie('6', DEZE_WEEK, { role: 'admin' }),
        sessie('1', NET_TE_OUD, { role: 'admin' }),
      ];
      expect(await regelVan('Actieve gebruikers')).toBe('Actieve gebruikers: 5');
    });

    it('is nul zolang de tabel nog niet bestaat, en de rest klopt', async () => {
      mem.presence = [sessie('3', DEZE_WEEK)];
      mem.presenceTabel = false;
      mem.leave = [verlof({ status: 'pending' })];
      expect(await blok()).toEqual(['Actieve gebruikers: 0', 'Verlof: 0 nieuw, 0 beslist, 1 open', 'Dienstruil: 0 nieuw, 0 uitgevoerd, 0 open', TWEEDE_STAP]);
      expect(weekmeldingen()).toEqual([]);
    });
  });

  describe('verlof', () => {
    it.each([
      ['nieuw: deze week ingediend', { createdAt: DEZE_WEEK }, '1 nieuw, 0 beslist, 0 open'],
      ['nieuw: precies zeven dagen geleden ingediend', { createdAt: GRENS }, '1 nieuw, 0 beslist, 0 open'],
      ['beslist: deze week goedgekeurd', { decidedAt: DEZE_WEEK }, '0 nieuw, 1 beslist, 0 open'],
      ['beslist: precies zeven dagen geleden geweigerd', { decidedAt: GRENS, status: 'rejected' }, '0 nieuw, 1 beslist, 0 open'],
      ['open: al langer dan een week', { status: 'pending' }, '0 nieuw, 0 beslist, 1 open'],
      ['geen van de drie: net te oud', { createdAt: NET_TE_OUD, decidedAt: NET_TE_OUD }, '0 nieuw, 0 beslist, 0 open'],
      ['geen van de drie: ingetrokken zonder beslissing', { status: 'cancelled' }, '0 nieuw, 0 beslist, 0 open'],
      ['nieuw en open', { createdAt: DEZE_WEEK, status: 'pending' }, '1 nieuw, 0 beslist, 1 open'],
      ['nieuw en beslist', { createdAt: DEZE_WEEK, decidedAt: DEZE_WEEK }, '1 nieuw, 1 beslist, 0 open'],
    ])('%s', async (_naam, velden, verwacht) => {
      mem.leave = [verlof(velden)];
      expect(await regelVan('Verlof')).toBe(`Verlof: ${verwacht}`);
    });

    it('is nieuw en beslist in elke stand, ook geweigerd of ingetrokken', async () => {
      mem.leave = ['pending', 'approved', 'rejected', 'cancelled'].map((status) => verlof({ status, createdAt: DEZE_WEEK, decidedAt: DEZE_WEEK }));
      expect(await regelVan('Verlof')).toBe('Verlof: 4 nieuw, 4 beslist, 1 open');
    });

    it('telt elk soort afwezigheid', async () => {
      mem.leave = ['betaald_verlof', 'klein_verlet', 'ziekte'].flatMap((type) => [verlof({ type, createdAt: DEZE_WEEK, decidedAt: DEZE_WEEK }), verlof({ type, status: 'pending' })]);
      expect(await regelVan('Verlof')).toBe('Verlof: 3 nieuw, 3 beslist, 3 open');
    });
  });

  describe('dienstruil', () => {
    it.each([
      ['nieuw: deze week aangevraagd', { createdAt: DEZE_WEEK }, '1 nieuw, 0 uitgevoerd, 0 open'],
      ['nieuw: precies zeven dagen geleden aangevraagd', { createdAt: GRENS }, '1 nieuw, 0 uitgevoerd, 0 open'],
      ['niet nieuw: net te oud', { createdAt: NET_TE_OUD }, '0 nieuw, 0 uitgevoerd, 0 open'],
      ['open: wacht al langer dan een week op de collega', { status: 'pending' }, '0 nieuw, 0 uitgevoerd, 1 open'],
      ['open: wacht al langer dan een week op de planner', { status: 'accepted' }, '0 nieuw, 0 uitgevoerd, 1 open'],
      ['niet open: goedgekeurd', { status: 'approved' }, '0 nieuw, 0 uitgevoerd, 0 open'],
      ['niet open: afgehandeld', { status: 'completed' }, '0 nieuw, 0 uitgevoerd, 0 open'],
      ['niet open: geannuleerd', { status: 'cancelled' }, '0 nieuw, 0 uitgevoerd, 0 open'],
      ['nieuw en open', { createdAt: DEZE_WEEK, status: 'pending' }, '1 nieuw, 0 uitgevoerd, 1 open'],
      // Deze week beslist, maar niets in het logboek: niet uitgevoerd.
      ['niet uitgevoerd: alleen een beslissing op de ruil', { status: 'approved', decidedAt: DEZE_WEEK }, '0 nieuw, 0 uitgevoerd, 0 open'],
    ])('%s', async (_naam, velden, verwacht) => {
      mem.swaps = [ruil(velden)];
      expect(await regelVan('Dienstruil')).toBe(`Dienstruil: ${verwacht}`);
    });

    it('is nieuw in elke stand, ook een overname en een wissel door de planning', async () => {
      mem.swaps = [
        ...['pending', 'accepted', 'approved', 'rejected', 'completed', 'cancelled'].map((status) => ruil({ status, createdAt: DEZE_WEEK })),
        ruil({ swapType: 'overname', createdAt: DEZE_WEEK }), ruil({ status: 'approved', reason: 'Handmatige wissel door de planning', createdAt: DEZE_WEEK }),
      ];
      expect(await regelVan('Dienstruil')).toBe('Dienstruil: 8 nieuw, 0 uitgevoerd, 2 open');
    });

    it('uitgevoerd komt uit het logboek: een goedkeuring en de twee wissels door de planning', async () => {
      mem.activity = [
        ...UITGEVOERD.map((actie) => logregel(actie, DEZE_WEEK)),
        ...['Dienstruil aangevraagd', 'Dienstruil geaccepteerd', 'Dienstruil afgewezen', 'Dienstruil voltooid'].map((actie) => logregel(actie, DEZE_WEEK)),
      ];
      expect(await regelVan('Dienstruil')).toBe('Dienstruil: 0 nieuw, 3 uitgevoerd, 0 open');
    });

    it('uitgevoerd blijft tellen als de ruil later teruggedraaid is, en telt niet mee in de week van het terugdraaien', async () => {
      // r-a: deze week goedgekeurd en weer geannuleerd. r-b: vroeger goedgekeurd, deze week geannuleerd.
      mem.swaps = ['r-a', 'r-b'].map((id) => ruil({ id, status: 'cancelled', decidedAt: DEZE_WEEK }));
      mem.activity = [
        logregel('Dienstruil goedgekeurd', '2026-06-10T08:00:00.000Z', 'r-a'), logregel('Dienstruil geannuleerd', DEZE_WEEK, 'r-a'),
        logregel('Dienstruil goedgekeurd', LANG_GELEDEN, 'r-b'), logregel('Dienstruil geannuleerd', DEZE_WEEK, 'r-b'),
      ];
      expect(await regelVan('Dienstruil')).toBe('Dienstruil: 0 nieuw, 1 uitgevoerd, 0 open');
    });

    it('uitgevoerd loopt van precies zeven dagen geleden tot nu', async () => {
      mem.activity = [NET_TE_OUD, GRENS, '2026-06-15T09:59:59.999Z', NU].map((moment) => logregel(UITGEVOERD[0], moment));
      expect(await regelVan('Dienstruil')).toBe('Dienstruil: 0 nieuw, 2 uitgevoerd, 0 open');
    });
  });

  describe('het venster', () => {
    it.each([['2880', 'Afgelopen 2 dagen'], ['20160', 'Afgelopen 14 dagen']])('blijft zeven dagen als de foutmeldingen over %s minuten gaan', async (minuten, kop) => {
      process.env.ERROR_DIGEST_INTERVAL_MIN = minuten;
      for (const moment of [GRENS, NET_TE_OUD]) {
        mem.presence.push(sessie(moment, moment));
        mem.leave.push(verlof({ createdAt: moment, decidedAt: moment }));
        mem.swaps.push(ruil({ createdAt: moment }));
        mem.activity.push(logregel(UITGEVOERD[0], moment));
      }
      expect(await blok(kop)).toEqual(['Actieve gebruikers: 1', 'Verlof: 1 nieuw, 1 beslist, 0 open', 'Dienstruil: 1 nieuw, 1 uitgevoerd, 0 open', TWEEDE_STAP]);
    });

    it.each([
      ['zomeruur', '2026-03-30T08:00:00.000Z', '2026-03-23T08:00:00.000Z', '2026-03-23T07:59:59.999Z'],
      ['winteruur', '2026-10-26T10:00:00.000Z', '2026-10-19T10:00:00.000Z', '2026-10-19T09:59:59.999Z'],
    ])('is zeven keer 24 uur, ook in de week van het %s', async (_naam, klok, juist, teOud) => {
      zetKlok(klok);
      mem.leave = [verlof({ createdAt: juist }), verlof({ createdAt: teOud })];
      expect(await regelVan('Verlof')).toBe('Verlof: 1 nieuw, 0 beslist, 0 open');
    });

    it('heeft voor verlof en ruilen geen einde: een datum later dan nu telt mee', async () => {
      const straks = '2026-06-15T10:00:01.000Z';
      mem.leave = [verlof({ createdAt: straks, decidedAt: straks })];
      mem.swaps = [ruil({ createdAt: straks })];
      expect(await blok()).toEqual(['Actieve gebruikers: 0', 'Verlof: 1 nieuw, 1 beslist, 0 open', 'Dienstruil: 1 nieuw, 0 uitgevoerd, 0 open', TWEEDE_STAP]);
    });

    it('vergelijkt de datum van verlof en ruilen als tekst, zoals ze bewaard is', async () => {
      // Allebei zijn ze van een half uur vóór de grens, anders geschreven dan het portaal zelf doet.
      const momenten = ['2026-06-08T11:30:00.000+02:00', '2026-06-08 09:30:00+00'];
      mem.leave = momenten.map((moment) => verlof({ createdAt: moment, decidedAt: moment }));
      mem.swaps = momenten.map((createdAt) => ruil({ createdAt }));
      expect(await blok()).toEqual(['Actieve gebruikers: 0', 'Verlof: 1 nieuw, 1 beslist, 0 open', 'Dienstruil: 1 nieuw, 0 uitgevoerd, 0 open', TWEEDE_STAP]);
    });

    it('schuift mee met elke keer dat de taak draait', async () => {
      mem.leave = [verlof({ createdAt: DEZE_WEEK })];
      expect(await regelVan('Verlof')).toBe('Verlof: 1 nieuw, 0 beslist, 0 open');
      zetKlok('2026-06-22T10:00:00.000Z');
      expect(await regelVan('Verlof')).toBe('Verlof: 0 nieuw, 0 beslist, 0 open');
    });
  });

  describe('wat er gelezen wordt', () => {
    it('alle verlof en ruilen, en van de twee andere alleen het venster, alle vier tegelijk', async () => {
      const laag = await opslag();
      const verloop: string[] = [];
      const vragen: Record<string, unknown[]> = {};
      for (const lezer of LEZERS) {
        const gewoon = laag[lezer];
        spionnen.push(vi.spyOn(laag, lezer).mockImplementation(async (...args: any[]) => {
          // Verlof en ruilen leest de taak vroeger ook al: hier telt de laatste vraag.
          vragen[lezer] = args;
          verloop.push(`${lezer} begint`);
          const uit = await gewoon(...args);
          await new Promise((klaar) => setTimeout(klaar, 5));
          verloop.push(`${lezer} klaar`);
          return uit;
        }));
      }
      await overzicht();
      expect(vragen).toEqual({ getAanwezigheid: [GRENS], getLeaveData: [], getSwapsData: [], getSwapExecutions: [GRENS, NU, UITGEVOERD] });
      // Alle vier beginnen ze voor er één klaar is.
      expect(verloop.slice(-8, -4)).toEqual(LEZERS.map((lezer) => `${lezer} begint`));
      // De twee lijsten die alleen de weekcijfers lezen, leest de taak één keer.
      expect(verloop.filter((stap) => /^get(Aanwezigheid|SwapExecutions) begint$/.test(stap))).toHaveLength(2);
    });

    it.each([
      ['in het dagoverzicht', 'ERROR_DIGEST_WEEKDAG', () => 'elke', 1],
      ['op een andere weekdag', 'ERROR_DIGEST_WEEKDAG', () => String((new Date().getDay() + 1) % 7), 0],
      ['als de tijd op is', 'ERROR_DIGEST_BUDGET_MS', () => '0.001', 1],
    ])('niets %s, en dan staan er geen cijfers', async (_naam, instelling, waarde, aantalMails) => {
      process.env[instelling] = waarde();
      mem.presence = [sessie('3', DEZE_WEEK)];
      const laag = await opslag();
      // De twee lijsten die alleen de weekcijfers lezen.
      const lezingen = (['getAanwezigheid', 'getSwapExecutions'] as const).map((lezer) => vi.spyOn(laag, lezer));
      spionnen.push(...lezingen);
      const { mails, antwoord } = await overzicht();
      for (const lezing of lezingen) expect(lezing).not.toHaveBeenCalled();
      expect(mails).toHaveLength(aantalMails);
      for (const mail of mails) expect(mail.text).not.toMatch(/Afgelopen|Actieve gebruikers|nieuw,/);
      if (instelling === 'ERROR_DIGEST_BUDGET_MS') {
        expect(antwoord.afgekapt).toContain('weekcijfers');
        expect(mails[0].text).toContain('weekcijfers: overgeslagen, het overzicht had geen tijd meer; de volgende keer opnieuw.');
      }
    });
  });

  describe('als een lezing mislukt', () => {
    const STORING = Object.assign(new Error('verbinding weg'), { code: '08006' });
    const GEEN_TABEL = Object.assign(new Error('relation "public.proef" does not exist'), { code: '42P01' });
    it.each([
      ...LEZERS.map((lezer) => [lezer, 'een storing', STORING] as const),
      // Alleen bij de aanwezigheid geeft een ontbrekende tabel nul.
      ...LEZERS.slice(1).map((lezer) => [lezer, 'een ontbrekende tabel', GEEN_TABEL] as const),
    ])('%s, door %s: de mail vertrekt zonder de drie cijfers, met een regel in het logboek', async (lezer, _naam, fout) => {
      mem.presence = [sessie('3', DEZE_WEEK)];
      mem.leave = [verlof({ status: 'pending' })];
      await laatMislukken(lezer, fout);
      expect(await blok()).toEqual([TWEEDE_STAP]);
      expect(weekmeldingen()).toEqual([['[error-digest] weekcijfers mislukt:', fout.message]]);
    });
  });
});
