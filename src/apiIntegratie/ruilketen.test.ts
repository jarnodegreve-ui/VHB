// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { api, invalidateUsersCache, mem } from './harnas';
import { DAG, ANNA, BERT, CELIA, DORA, EVI, VERWIJDERD, WEGEN, alles, beslis, importeer, NAMEN, opBord, overname, rijdt, rijen, stand, status, zetExcel, zetKlaar } from './ruilproef';

// Een dienst die na elkaar van hand tot hand gaat: Anna geeft hem aan Bert, Bert geeft hem
// door aan Celia. Wat er dan kan en niet kan als de planning een van die ruilen annuleert.
beforeEach(zetKlaar);

describe('de weg via de Excel als de laatste schakel niet meer te bereiken is', () => {
  it('een gewone dienst bij een verwijderd account: iemand anders dan Anna of Bert in de Excel zetten en die dag inlezen werkt', async () => {
    mem.swaps = [overname('r-1', ANNA, BERT, '08'), overname('r-2', BERT, VERWIJDERD, '09', { status: 'completed' })];
    mem.planning = rijen(VERWIJDERD, '2101');
    zetExcel('vrij', 'vrij', 'vrij', '2101');
    await importeer();
    expect(rijdt('2101')).toEqual([EVI, EVI]);
    expect((await opBord(EVI)).code).toBe('2101');
    expect((await opBord(ANNA)).code).toBe('vrij');
    expect((await opBord(BERT)).code).toBe('vrij');
  });

  it.each([['Anna', '2101', 'vrij'], ['Bert', 'vrij', '2101']])('zet de Excel hem bij %s, dan schuiven de ruilen hem weer door', async (_wie, anna, bert) => {
    mem.swaps = [overname('r-1', ANNA, BERT, '08'), overname('r-2', BERT, VERWIJDERD, '09', { status: 'completed' })];
    mem.planning = rijen(VERWIJDERD, '2101');
    zetExcel(anna, bert, 'vrij', 'vrij');
    await importeer();
    expect(rijdt('2101')).toEqual([VERWIJDERD, VERWIJDERD]);
  });

  it('een schoolrit bij iemand uit dienst: dezelfde weg werkt', async () => {
    mem.swaps = [overname('r-1', ANNA, BERT, '08', { shiftLine: 'EEK6' }), overname('r-2', BERT, DORA, '09', { shiftLine: 'EEK6', status: 'completed' })];
    mem.planning = [];
    zetExcel('vrij', 'vrij', 'vrij', 'EEK6');
    await importeer();
    expect((await opBord(EVI)).code).toBe('EEK6');
    expect((await opBord(ANNA)).code).toBe('vrij');
    expect((await opBord(BERT)).code).toBe('vrij');
  });
});

describe('een goedgekeurde ruil gaat niet weg zolang een latere ruil dezelfde dienst doorgeeft', () => {
  const R1 = () => overname('r-1', ANNA, BERT, '08');
  const R2 = (extra: Record<string, unknown> = {}) => overname('r-2', BERT, CELIA, '09', extra);
  const LATER = 'Bert Voorbeeld gaf dienst 2101 op 15/07/2026 door aan Celia Voorbeeld. Annuleer eerst die latere ruil. Er is niets gewijzigd.';
  const AFGEHANDELD = 'Bert Voorbeeld gaf dienst 2101 op 15/07/2026 door aan Celia Voorbeeld en die ruil is afgehandeld. Een admin kan de dienst overzetten in Maandplanning. Er is niets gewijzigd.';

  for (const weg of WEGEN) {
    it.each(['cancelled', 'rejected'])(`${weg}, %s: de melding noemt de latere ruil, en er verandert niets`, async (naar) => {
      stand([R1(), R2()], rijen(CELIA, '2101'));
      const voor = alles();
      const res = await beslis(weg, 'r-1', naar);
      expect([res.status, res.json.error]).toEqual([409, LATER]);
      expect(alles()).toBe(voor);
    });

    it(`${weg}: de eerste ruil nog eens goedkeuren verandert niets, en de dienst blijft bij wie hem het laatst kreeg`, async () => {
      stand([R1(), R2()], rijen(CELIA, '2101'));
      const voor = alles();
      expect((await beslis(weg, 'r-1', 'approved')).status).toBe(200);
      expect(alles()).toBe(voor);
      expect([(await opBord(CELIA)).code, (await opBord(BERT)).code, (await opBord(ANNA)).code]).toEqual(['2101', 'vrij', 'vrij']);
      await importeer();
      expect(rijdt('2101')).toEqual([CELIA, CELIA]);
    });

    it(`${weg}: van achter naar voor annuleren lukt, en de dienst eindigt met beide delen bij Anna`, async () => {
      stand([R1(), R2()], rijen(CELIA, '2101'));
      expect((await beslis(weg, 'r-2', 'cancelled')).status).toBe(200);
      expect(rijdt('2101')).toEqual([BERT, BERT]);
      expect((await beslis(weg, 'r-1', 'cancelled')).status).toBe(200);
      expect(rijdt('2101')).toEqual([ANNA, ANNA]);
      expect((await opBord(ANNA)).code).toBe('2101');
    });

    it(`${weg}: een 1-op-1 waarvan de terugdienst werd doorgegeven`, async () => {
      zetExcel('2101', '2102', 'vrij', 'vrij');
      stand(
        [overname('r-1', ANNA, BERT, '08', { swapType: 'ruil', returnDate: DAG, returnCode: '2102' }), overname('r-2', ANNA, CELIA, '09', { shiftId: 'x', shiftLine: '2102' })],
        rijen(BERT, '2101'), rijen(CELIA, '2102'),
      );
      const voor = alles();
      const res = await beslis(weg, 'r-1', 'cancelled');
      expect([res.status, res.json.error]).toEqual([409, 'Anna Voorbeeld gaf dienst 2102 op 15/07/2026 door aan Celia Voorbeeld. Annuleer eerst die latere ruil. Er is niets gewijzigd.']);
      expect(alles()).toBe(voor);
    });

    it(`${weg}: de latere ruil geeft hem door als terugdienst`, async () => {
      zetExcel('2101', 'vrij', '2102', 'vrij');
      stand([R1(), overname('r-2', CELIA, BERT, '09', { shiftId: 'x', shiftLine: '2102', swapType: 'ruil', returnDate: DAG, returnCode: '2101' })], rijen(CELIA, '2101'), rijen(BERT, '2102'));
      const res = await beslis(weg, 'r-1', 'cancelled');
      expect([res.status, res.json.error]).toEqual([409, LATER]);
    });

    it(`${weg}: een schoolrit, die alleen op het bord staat`, async () => {
      zetExcel('EEK6', 'vrij', 'vrij', 'vrij');
      stand([overname('r-1', ANNA, BERT, '08', { shiftLine: 'EEK6' }), overname('r-2', BERT, CELIA, '09', { shiftLine: 'eek6' })]);
      const voor = alles();
      const res = await beslis(weg, 'r-1', 'cancelled');
      expect([res.status, res.json.error]).toEqual([409, LATER.replace('2101', 'eek6')]);
      expect(alles()).toBe(voor);
      expect((await opBord(CELIA)).code).toBe('EEK6');
      expect((await beslis(weg, 'r-2', 'cancelled')).status).toBe(200);
      expect((await beslis(weg, 'r-1', 'cancelled')).status).toBe(200);
      expect((await opBord(ANNA)).code).toBe('EEK6');
    });

    it(`${weg}: is de latere ruil afgehandeld, dan verwijst de melding naar overzetten in Maandplanning`, async () => {
      stand([R1(), R2({ status: 'completed' })], rijen(CELIA, '2101'));
      const voor = alles();
      const res = await beslis(weg, 'r-1', 'cancelled');
      expect([res.status, res.json.error]).toEqual([409, AFGEHANDELD]);
      expect(alles()).toBe(voor);
      // En die weg werkt: de dienst gaat van Celia rechtstreeks terug naar Anna.
      const over = await api('POST', '/api/admin/shift-swap', { token: 'tok-admin', body: { date: DAG, line: '2101', fromDriverId: CELIA, toDriverId: ANNA, reason: 'Ziekte' } });
      expect(over.status).toBe(200);
      expect(rijdt('2101')).toEqual([ANNA, ANNA]);
      expect((await opBord(ANNA)).code).toBe('2101');
    });

    it(`${weg}: zette een admin hem daarna terug bij Anna, dan hoeft er niets meer en kan de ruil gewoon afgehandeld worden`, async () => {
      stand([R1(), R2({ status: 'completed' }), overname('r-3', CELIA, ANNA, '10', { reason: 'Handmatige wissel door Admin, ziekte' })], rijen(ANNA, '2101'));
      const voor = alles();
      const res = await beslis(weg, 'r-1', 'cancelled');
      expect([res.status, res.json.error]).toEqual([409, 'Dienst 2101 op 15/07/2026 staat al terug bij Anna Voorbeeld, er hoeft niets meer. Deze ruil annuleren kan niet, je kan ze gewoon afhandelen in Dienstruil.']);
      expect(alles()).toBe(voor);
      expect((await beslis(weg, 'r-1', 'completed')).status).toBe(200);
      expect([status('r-1'), rijdt('2101'), (await opBord(ANNA)).code]).toEqual(['completed', [ANNA, ANNA], '2101']);
      await importeer();
      expect(rijdt('2101')).toEqual([ANNA, ANNA]);
    });

    it(`${weg}: een schoolrit die weer bij Anna is, dan ook`, async () => {
      zetExcel('EEK6', 'vrij', 'vrij', 'vrij');
      stand([['r-1', ANNA, BERT, '08', {}], ['r-2', BERT, CELIA, '09', { status: 'completed' }], ['r-3', CELIA, ANNA, '10', {}]].map(([id, van, naar, uur, extra]: any) => overname(id, van, naar, uur, { shiftLine: 'EEK6', ...extra })));
      expect((await opBord(ANNA)).code).toBe('EEK6');
      const res = await beslis(weg, 'r-1', 'cancelled');
      expect([res.status, res.json.error]).toEqual([409, 'Dienst EEK6 op 15/07/2026 staat al terug bij Anna Voorbeeld, er hoeft niets meer. Deze ruil annuleren kan niet, je kan ze gewoon afhandelen in Dienstruil.']);
    });

    it(`${weg}: staat hij in het rooster bij Anna maar brengt de volgende import hem weer bij Celia, dan zegt de melding niet dat het klaar is`, async () => {
      stand([R1(), R2({ status: 'completed' })], rijen(ANNA, '2101'));
      const res = await beslis(weg, 'r-1', 'cancelled');
      expect([res.status, res.json.error]).toEqual([409, AFGEHANDELD]);
    });

    it(`${weg}: een 1-op-1 met een terugdienst op een andere dag, die nog bij Anna staat: de melding zegt welke dienst er nog over moet`, async () => {
      const terug = { swapType: 'ruil', returnDate: '2026-07-16', returnCode: '2102' };
      const dag2 = (id: string) => rijen(id, '2102').map((r) => ({ ...r, id: 'dag2', date: '2026-07-16' }));
      mem.planningMatrix.push({ ...mem.planningMatrix[0], id: 'm-dag2', source_date: '2026-07-16', assignments: { 'Anna Voorbeeld': 'vrij', 'Bert Voorbeeld': '2102', 'Celia Voorbeeld': 'vrij', 'Evi Voorbeeld': 'vrij' } });
      stand([R1(), R2({ status: 'completed' }), overname('r-3', CELIA, ANNA, '10')].map((s) => (s.id === 'r-1' ? { ...s, ...terug } : s)), rijen(ANNA, '2101'), dag2(ANNA));
      const res = await beslis(weg, 'r-1', 'cancelled');
      expect([res.status, res.json.error]).toEqual([409, 'Dienst 2101 op 15/07/2026 staat al terug bij Anna Voorbeeld. Een admin kan ook dienst 2102 op 16/07/2026 overzetten in Maandplanning. Er is niets gewijzigd.']);

      const over = await api('POST', '/api/admin/shift-swap', { token: 'tok-admin', body: { date: '2026-07-16', line: '2102', fromDriverId: ANNA, toDriverId: BERT, reason: 'Andere correctie' } });
      expect(over.status).toBe(200);
      const daarna = await beslis(weg, 'r-1', 'cancelled');
      expect([daarna.status, daarna.json.error]).toEqual([409, 'Beide diensten van deze ruil staan al terug, er hoeft niets meer. Deze ruil annuleren kan niet, je kan ze gewoon afhandelen in Dienstruil.']);
      expect((await beslis(weg, 'r-1', 'completed')).status).toBe(200);
      expect([rijdt('2101'), mem.planning.find((r: any) => r.id === 'dag2')?.driverId]).toEqual([[ANNA, ANNA], BERT]);
    });

    it(`${weg}: staat hij dan bij iemand uit dienst, dan verwijst de melding naar Openstaande diensten, en die weg werkt`, async () => {
      stand([R1(), R2({ status: 'completed', targetDriverId: DORA })], rijen(DORA, '2101'));
      const res = await beslis(weg, 'r-1', 'cancelled');
      expect([res.status, res.json.error]).toEqual([409, 'Bert Voorbeeld gaf dienst 2101 op 15/07/2026 door aan Dora Vertrokken (uit dienst) en die ruil is afgehandeld. Een admin kan de dienst overzetten in Openstaande diensten. Er is niets gewijzigd.']);
      // Wie uit dienst is heeft geen vak op het bord. Openstaande diensten kent de houder wel.
      mem.coverageExpectations = { week: ['2101'] } as any;
      const gaten = await api('GET', `/api/coverage-gaps?from=${DAG}&to=${DAG}`, { token: 'tok-admin' });
      expect(gaten.json.days.find((d: any) => d.date === DAG).uitval).toEqual({ '2101': { id: DORA, name: 'Dora Vertrokken', reason: 'uit dienst' } });
      const over = await api('POST', '/api/admin/shift-swap', { token: 'tok-admin', body: { date: DAG, line: '2101', fromDriverId: DORA, toDriverId: EVI, reason: 'Uit dienst' } });
      expect([over.status, rijdt('2101')]).toEqual([200, [EVI, EVI]]);
    });

    it(`${weg}: staat hij dan bij een verwijderd account, dan verwijst de melding naar de Excel`, async () => {
      stand([R1(), R2({ status: 'completed', targetDriverId: VERWIJDERD })], rijen(VERWIJDERD, '2101'));
      const res = await beslis(weg, 'r-1', 'cancelled');
      expect([res.status, res.json.error]).toEqual([409, 'Bert Voorbeeld gaf dienst 2101 op 15/07/2026 door aan een verwijderd account en die ruil is afgehandeld. Zet hem in de Excel bij iemand buiten deze ruilen en lees die dag opnieuw in.']);
    });

    it(`${weg}: rijdt iemand van de planning hem, dan ook, want die heeft geen vak in de Maandplanning`, async () => {
      stand([R1(), R2({ status: 'completed', targetDriverId: '2' })], rijen('2', '2101'));
      const res = await beslis(weg, 'r-1', 'cancelled');
      expect(res.status).toBe(409);
      expect(res.json.error).toContain('Zet hem in de Excel bij iemand buiten deze ruilen');
    });

    it(`${weg}: een schoolrit bij iemand uit dienst, dan ook`, async () => {
      zetExcel('EEK6', 'vrij', 'vrij', 'vrij');
      stand([overname('r-1', ANNA, BERT, '08', { shiftLine: 'EEK6' }), overname('r-2', BERT, DORA, '09', { shiftLine: 'EEK6', status: 'completed' })]);
      const res = await beslis(weg, 'r-1', 'cancelled');
      expect([res.status, res.json.error]).toEqual([409, 'Bert Voorbeeld gaf dienst EEK6 op 15/07/2026 door aan Dora Vertrokken (uit dienst) en die ruil is afgehandeld. Zet hem in de Excel bij iemand buiten deze ruilen en lees die dag opnieuw in.']);
    });

    it(`${weg}: ging hij daarna nog verder, dan telt wie hem nu heeft`, async () => {
      stand([R1(), R2({ status: 'completed' }), overname('r-3', CELIA, VERWIJDERD, '10', { status: 'completed' })], rijen(VERWIJDERD, '2101'));
      const res = await beslis(weg, 'r-1', 'cancelled');
      expect(res.status).toBe(409);
      expect(res.json.error).toContain('in de Excel');
    });

    it(`${weg}: een aanvraag die al half verwerkt is telt ook, want haar rijen staan al bij Celia`, async () => {
      stand([R1(), R2({ status: 'accepted', decidedAt: undefined })], rijen(CELIA, '2101'));
      const voor = alles();
      const res = await beslis(weg, 'r-1', 'cancelled');
      expect([res.status, res.json.error]).toEqual([409, 'Bert Voorbeeld vroeg om dienst 2101 op 15/07/2026 door te geven aan Celia Voorbeeld, en hij staat daar al. Keur die aanvraag eerst goed of wijs ze af.']);
      expect(alles()).toBe(voor);
      expect((await beslis(weg, 'r-2', 'rejected')).status).toBe(200);
      expect((await beslis(weg, 'r-1', 'cancelled')).status).toBe(200);
      expect(rijdt('2101')).toEqual([ANNA, ANNA]);
    });
  }

  it('Wissel terugdraaien in Maandplanning loopt langs dezelfde regel', async () => {
    const geef = (fromDriverId: string, toDriverId: string) => api('POST', '/api/admin/shift-swap', { token: 'tok-admin', body: { date: DAG, line: '2101', fromDriverId, toDriverId, reason: 'Ziekte' } });
    expect((await geef(ANNA, BERT)).status).toBe(200);
    expect((await geef(BERT, CELIA)).status).toBe(200);
    // Twee wissels in dezelfde milliseconde: de volgorde in de lijst beslist, zoals op het bord.
    mem.swaps = mem.swaps.map((s: any) => ({ ...s, decidedAt: '2026-06-02T08:00:00Z' }));
    const res = await api('PATCH', `/api/swaps/${mem.swaps[0].id}`, { token: 'tok-admin', body: { status: 'cancelled', ifStatus: 'approved' } });
    expect([res.status, res.json.error]).toEqual([409, LATER]);
    expect(rijdt('2101')).toEqual([CELIA, CELIA]);
  });

  it('een ruil die nog op goedkeuring wacht en niets verplaatste, houdt niets tegen', async () => {
    stand([R1(), R2({ status: 'accepted', decidedAt: undefined })], rijen(BERT, '2101'));
    expect((await beslis('PATCH', 'r-1', 'cancelled')).status).toBe(200);
    expect(rijdt('2101')).toEqual([ANNA, ANNA]);
  });

  it('een eerdere ruil die de dienst aan Anna gaf is geen latere ruil', async () => {
    zetExcel('vrij', 'vrij', '2101', 'vrij');
    stand([overname('r-0', CELIA, ANNA, '07'), R1()], rijen(BERT, '2101'));
    expect((await beslis('PATCH', 'r-1', 'cancelled')).status).toBe(200);
    expect(rijdt('2101')).toEqual([ANNA, ANNA]);
  });

  it('een andere dag, een andere dienst of een geannuleerde ruil houdt niets tegen', async () => {
    stand([R1(), R2({ shiftDate: '2026-07-16' }), R2({ id: 'r-3', shiftLine: '2102' }), R2({ id: 'r-4', status: 'cancelled' })], rijen(BERT, '2101'));
    expect((await beslis('PATCH', 'r-1', 'cancelled')).status).toBe(200);
    expect(rijdt('2101')).toEqual([ANNA, ANNA]);
  });

  it('heen en terug en weer heen: alleen de laatste kan weg, tot de dienst weer bij Anna staat', async () => {
    stand([R1(), overname('r-2', BERT, ANNA, '09'), overname('r-3', ANNA, BERT, '10')], rijen(BERT, '2101'));
    for (const [id, daarna] of [['r-3', ANNA], ['r-2', BERT], ['r-1', ANNA]] as const) {
      for (const eerder of ['r-1', 'r-2', 'r-3'].filter((x) => x < id)) expect((await beslis('PATCH', eerder, 'cancelled')).status).toBe(409);
      expect((await beslis('PATCH', id, 'cancelled')).status).toBe(200);
      expect(rijdt('2101')).toEqual([daarna, daarna]);
    }
  });

  it('kregen twee ruilen hun tijdstip in de verkeerde volgorde, dan telt wie de dienst nu rijdt', async () => {
    // Celia heeft hem via Bert, al staat de ruil van Anna met een later tijdstip in de lijst.
    stand([overname('r-1', ANNA, BERT, '10'), R2()], rijen(CELIA, '2101'));
    const res = await beslis('PATCH', 'r-1', 'cancelled');
    expect([res.status, res.json.error]).toEqual([409, LATER]);
    expect((await beslis('PATCH', 'r-2', 'cancelled')).status).toBe(200);
    expect((await beslis('PATCH', 'r-1', 'cancelled')).status).toBe(200);
    expect(rijdt('2101')).toEqual([ANNA, ANNA]);
  });

  it('werd de eerste ruil later opnieuw goedgekeurd en rijdt Bert hem weer zelf, dan kan annuleren wel', async () => {
    stand([overname('r-1', ANNA, BERT, '10'), R2()], rijen(BERT, '2101'));
    expect((await beslis('PATCH', 'r-1', 'cancelled')).status).toBe(200);
    expect(rijdt('2101')).toEqual([ANNA, ANNA]);
  });

  it('in elke keten is precies de laatste schakel vrij, dus er is altijd een weg terug', async () => {
    const keten = [R1(), R2(), overname('r-3', CELIA, EVI, '10')];
    for (const volgorde of [[0, 1, 2], [2, 0, 1], [1, 2, 0]]) {
      stand(volgorde.map((i) => ({ ...keten[i] })), rijen(EVI, '2101'));
      for (const id of ['r-1', 'r-2']) expect((await beslis('PATCH', id, 'cancelled')).status).toBe(409);
      for (const id of ['r-3', 'r-2', 'r-1']) expect((await beslis('PATCH', id, 'cancelled')).status).toBe(200);
      expect(rijdt('2101')).toEqual([ANNA, ANNA]);
    }
  });

  it('de lijst annuleert twee schakels in één keer: geweigerd vóór er iets verandert', async () => {
    stand([R1(), R2()], rijen(CELIA, '2101'));
    const voor = alles();
    const res = await api('POST', '/api/swaps', { token: 'tok-planner', body: mem.swaps.map((s: any) => ({ ...s, status: 'cancelled' })) });
    expect([res.status, res.json.error]).toEqual([409, LATER]);
    expect(alles()).toBe(voor);
  });

  it('elke melding past in de app, ook met lange namen en een lange dienstcode', async () => {
    const lang = (letter: string) => `${letter.repeat(20)} ${letter.repeat(39)}`;
    mem.users = mem.users.map((u: any) => (NAMEN[u.id] ? { ...u, name: lang(u.name[0]) } : u));
    invalidateUsersCache();
    const shiftLine = '2101-VROEG-EN-LAAT-MET-EEN-LANGE-NAAM-EN-NOG-WAT';
    for (const extra of [{}, { status: 'completed' }, { status: 'completed', targetDriverId: DORA, shiftLine: 'EEK6' }, { status: 'completed', targetDriverId: DORA }, { status: 'accepted' }]) {
      stand([overname('r-1', ANNA, BERT, '08', { shiftLine, ...extra, status: 'approved', targetDriverId: BERT }), R2({ shiftLine, ...extra })], rijen(CELIA, shiftLine));
      const res = await beslis('PATCH', 'r-1', 'cancelled');
      expect(res.status).toBe(409);
      expect(res.json.error.length).toBeLessThanOrEqual(240);
    }
    // Staat de dienst al terug bij wie hem gaf, dan noemt de melding soms twee diensten.
    const keten = [overname('r-1', ANNA, BERT, '08', { shiftLine }), R2({ shiftLine, status: 'completed' }), overname('r-3', CELIA, ANNA, '10', { shiftLine })];
    const terug = { swapType: 'ruil', returnDate: DAG, returnCode: `2102${shiftLine.slice(4)}` };
    for (const [extra, houder] of [[{}, ANNA], [terug, BERT], [terug, ANNA], [terug, DORA], [terug, VERWIJDERD]] as const) {
      stand(keten.map((s) => (s.id === 'r-1' ? { ...s, ...extra } : s)), rijen(ANNA, shiftLine), rijen(houder, terug.returnCode));
      const res = await beslis('PATCH', 'r-1', 'cancelled');
      expect(res.status).toBe(409);
      expect(res.json.error).toMatch(/staat al terug bij A/);
      expect(res.json.error.length).toBeLessThanOrEqual(240);
    }
  });
});
