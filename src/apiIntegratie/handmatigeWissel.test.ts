// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, invalidateUsersCache, mem } from './harnas';
import { isVeiligeFouttekst } from '../lib/fouten';
import { ANNA, BERT, CELIA, DAG, NAMEN, importeer, opBord, overname, rijdt, rijen, stand, zetExcel, zetKlaar } from './ruilproef';

// Een admin zet een dienst rechtstreeks over (POST /api/admin/shift-swap). Vier schermen doen
// dat: Maandplanning, Openstaande diensten, Ziekte en de ziekmelding op het dashboard. Alleen
// Maandplanning stuurt een terugdienst mee (`returnLine`), en dan verhuizen er twee diensten.
type Haak = (gewoon: (...a: any[]) => Promise<any>) => (...a: any[]) => Promise<any>;
const spionnen: Array<{ mockRestore: () => void }> = [];
const vervang = async (stap: string, maak: Haak) => {
  const opslag: any = await import('../../api/_lib/storage.js');
  const gewoon = opslag[stap];
  const spion = vi.spyOn(opslag, stap).mockImplementation(maak(gewoon));
  spionnen.push(spion);
  return spion;
};
/** Net voor een dienst verhuist, doet iemand anders dit. `keer`: bij de hoeveelste verplaatsing. */
const voorVerplaatsing = (keer: number, wat: () => void) => {
  let n = 0;
  return vervang('applySwapToPlanning', (gewoon) => async (...a) => { n += 1; if (n === keer) wat(); return gewoon(...a); });
};
const stoort = () => { throw new Error('planning: connection failure'); };
/** Het bewaren van de wissel stoort. `toch`: de database bewaarde ze, alleen haar antwoord ging verloren. */
const bewarenStoort = (toch = false) => vervang('saveSwapsData', (gewoon) => async (...a) => { if (toch) await gewoon(...a); stoort(); });
const gewoneOpslag = () => { for (const s of spionnen.splice(0)) s.mockRestore(); };
const naar = (id: string, welke: (r: any) => boolean) => { mem.planning = mem.planning.map((r: any) => (welke(r) ? { ...r, driverId: id } : r)); };
const zetOver = (body: Record<string, unknown>) => api('POST', '/api/admin/shift-swap', { token: 'tok-admin', body: { date: DAG, line: '2101', fromDriverId: ANNA, toDriverId: CELIA, ...body } });
/** Wat een overzetting achterlaat: ruilen, Activiteit, meldingen en mails. */
const spoor = () => [mem.swaps, mem.activity, mem.pushesSent, mem.meldingen, mem.emailsSent];
const NIETS = [[], [], [], [], []];

let fouten: ReturnType<typeof vi.spyOn>;
beforeEach(() => { zetKlaar(); fouten = vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { fouten.mockRestore(); for (const s of spionnen.splice(0)) s.mockRestore(); });

const ziek = (userId: string) => ({ id: `l-${userId}`, userId, startDate: DAG, endDate: DAG, type: 'ziekte', status: 'approved', comment: '', createdAt: '2026-06-10T08:00:00Z', decidedAt: '2026-06-10T08:00:00Z' });

describe('één dienst overzetten, zoals elk scherm het verstuurt', () => {
  // De inhoud van elk verzoek ligt aan de kant van het scherm vast in de proeven van dat scherm.
  describe.each([
    // het scherm, de reden die het stuurt, wat de chauffeurs lezen, en of Anna die dag afwezig is
    ['Openstaande diensten', 'Afwezig', 'Afwezig', true],
    ['Ziekte', 'Ziekte', 'Afwezig', true],
    ['de ziekmelding op het dashboard', 'Klein verlet', 'Afwezig', true],
    ['Maandplanning, naar iemand die vrij is', 'Mondelinge dienstruil', 'Mondelinge dienstruil', false],
  ])('%s', (_scherm, reason, leest, afwezig) => {
    beforeEach(() => { if (afwezig) mem.leave = [ziek(ANNA)]; });

    it('de dienst verhuist in één keer, met één wissel, één regel in Activiteit en één melding', async () => {
      const verplaats = await vervang('applySwapToPlanning', (gewoon) => gewoon);
      const zetTerug = await vervang('revertSwapFromPlanning', (gewoon) => gewoon);
      const kijkNa = await vervang('getSwapsByIds', (gewoon) => gewoon);
      const leesRooster = await vervang('getShiftsOnDate', (gewoon) => gewoon);
      const res = await zetOver({ reason });
      expect([kijkNa.mock.calls.length, leesRooster.mock.calls.length]).toEqual([0, 1]);
      expect([res.status, res.json.error, res.json.carry]).toEqual([200, undefined, 'Planning doorgevoerd: dienst 2101 op 15/07/2026: 2 rij(en) doorgevoerd.']);
      expect([rijdt('2101'), verplaats.mock.calls.length, zetTerug.mock.calls.length]).toEqual([[CELIA, CELIA], 1, 0]);
      const { id, createdAt, decidedAt, ...wissel } = mem.swaps[0] as any;
      expect([mem.swaps.length, !!id, decidedAt === createdAt]).toEqual([1, true, true]);
      expect(wissel).toEqual({ shiftId: `${DAG}-2101-1`, requesterId: ANNA, targetDriverId: CELIA, status: 'approved', swapType: 'overname', shiftDate: DAG, shiftLine: '2101', reason: `Handmatige wissel door Annelies Admin, ${reason}` });
      expect(mem.activity.map((a: any) => [a.action, a.message])).toEqual([['Dienst handmatig overgezet', `Anna Voorbeeld → Celia Voorbeeld, dienst 2101 op 15/07/2026. Reden: ${reason}. Planning doorgevoerd: dienst 2101 op 15/07/2026: 2 rij(en) doorgevoerd.`]]);
      expect(mem.pushesSent.map((p: any) => [p.userIds, p.payload.body])).toEqual([[[ANNA, CELIA], `Dienst 2101 op 15/07/2026 is overgezet van Anna Voorbeeld naar Celia Voorbeeld. Reden: ${leest}.`]]);
    });

    it('is de dienst net weg, dan is er niets gebeurd en zegt het antwoord dat', async () => {
      await voorVerplaatsing(1, () => naar(BERT, (r) => r.line === '2101'));
      const res = await zetOver({ reason });
      expect([res.status, res.json.error]).toEqual([409, 'De dienst kon niet verplaatst worden, de planning is intussen gewijzigd. Vernieuw de pagina en probeer opnieuw.']);
      expect([rijdt('2101'), spoor()]).toEqual([[BERT, BERT], NIETS]);
    });

    it.each([
      ['en de dienst verhuisde niet', false],
      ['maar de dienst verhuisde toch', true],
    ])('valt de database weg bij het verhuizen, %s, dan staat hij daarna bij de gever', async (_wat, toch) => {
      await vervang('applySwapToPlanning', (gewoon) => async (...a) => { if (toch) await gewoon(...a); stoort(); });
      const res = await zetOver({ reason });
      expect([res.status, res.json.error]).toEqual([409, 'Dienst 2101 van Anna Voorbeeld kon niet verplaatst worden. Er is niets overgezet. Vernieuw de pagina en probeer opnieuw.']);
      expect([rijdt('2101'), spoor()]).toEqual([[ANNA, ANNA], NIETS]);
      gewoneOpslag();
      expect([(await zetOver({ reason })).status, rijdt('2101')]).toEqual([200, [CELIA, CELIA]]);
    });

    it('blijft de database weg, dan zegt het antwoord niet dat er iets verhuisd is', async () => {
      await vervang('applySwapToPlanning', () => async () => stoort());
      await vervang('revertSwapFromPlanning', () => async () => stoort());
      let lezingen = 0;
      await vervang('getShiftsOnDate', (gewoon) => async (...a) => { lezingen += 1; return lezingen > 1 ? stoort() : gewoon(...a); });
      const res = await zetOver({ reason });
      expect([res.status, res.json.error]).toEqual([409, 'De wissel is niet bewaard, en het is niet zeker of het rooster klopt. Kijk dienst 2101 na. Zet dat recht met een import van 15/07/2026.']);
      expect([rijdt('2101'), mem.swaps, mem.pushesSent]).toEqual([[ANNA, ANNA], [], []]);
    });

    it('raakt de wissel niet bewaard, dan gaat de dienst terug en lukt het daarna gewoon', async () => {
      await bewarenStoort();
      const res = await zetOver({ reason });
      expect([res.status, res.json.error]).toEqual([409, 'De wissel kon niet bewaard worden. Er is niets overgezet. Vernieuw de pagina en probeer opnieuw.']);
      expect([rijdt('2101'), spoor()]).toEqual([[ANNA, ANNA], NIETS]);
      gewoneOpslag();
      await importeer();
      expect(rijdt('2101')).toEqual([ANNA, ANNA]);
      expect([(await zetOver({ reason })).status, rijdt('2101'), mem.swaps.length]).toEqual([200, [CELIA, CELIA], 1]);
    });

    it('is de wissel toch bewaard en ging alleen het antwoord verloren, dan is het gelukt zoals altijd', async () => {
      const zetTerug = await vervang('revertSwapFromPlanning', (gewoon) => gewoon);
      await bewarenStoort(true);
      const res = await zetOver({ reason });
      expect([res.status, res.json.swap?.id, res.json.carry]).toEqual([200, mem.swaps[0]?.id, 'Planning doorgevoerd: dienst 2101 op 15/07/2026: 2 rij(en) doorgevoerd.']);
      expect([rijdt('2101'), mem.swaps.length, zetTerug.mock.calls.length]).toEqual([[CELIA, CELIA], 1, 0]);
      expect(mem.activity.map((a: any) => [a.action, a.entityId])).toEqual([['Dienst handmatig overgezet', mem.swaps[0].id]]);
      expect(mem.pushesSent.map((p: any) => p.payload.body)).toEqual([`Dienst 2101 op 15/07/2026 is overgezet van Anna Voorbeeld naar Celia Voorbeeld. Reden: ${leest}.`]);
      gewoneOpslag();
      await importeer();
      expect(rijdt('2101')).toEqual([CELIA, CELIA]);
    });
  });

  it('in Ziekte na elkaar: raakt er een niet bewaard, dan gaan de andere gewoon door en hoort de melding bij die ene', async () => {
    // Drie diensten van Anna, op drie dagen. De tweede raakt niet bewaard.
    const DAGEN = [DAG, '2026-07-16', '2026-07-17'];
    mem.leave = [{ ...ziek(ANNA), endDate: DAGEN[2] }];
    mem.planningMatrix = DAGEN.map((d) => ({ ...mem.planningMatrix[0], id: `m-${d}`, source_date: d }));
    mem.planning = DAGEN.flatMap((date) => rijen(ANNA, '2101').map((r) => ({ ...r, id: r.id.replace(DAG, date), date })));
    let n = 0;
    await vervang('saveSwapsData', (gewoon) => async (...a) => { n += 1; if (n === 2) stoort(); return gewoon(...a); });
    const antwoorden = [];
    for (const date of DAGEN) antwoorden.push(await zetOver({ date, reason: 'Ziekte' }));
    expect(antwoorden.map((r) => [r.status, r.json.error])).toEqual([
      [200, undefined],
      [409, 'De wissel kon niet bewaard worden. Er is niets overgezet. Vernieuw de pagina en probeer opnieuw.'],
      [200, undefined],
    ]);
    expect(DAGEN.map((d) => mem.planning.filter((r: any) => r.date === d).map((r: any) => r.driverId))).toEqual([[CELIA, CELIA], [ANNA, ANNA], [CELIA, CELIA]]);
    expect([mem.swaps.map((s: any) => s.shiftDate).sort(), mem.activity.length, mem.pushesSent.length]).toEqual([[DAGEN[0], DAGEN[2]], 2, 2]);
  });
});

describe('de wissel raakt niet bewaard, en er loopt nog iets mis', () => {
  const RAAD = 'Zet dat recht met een import van 15/07/2026.';
  const regel = () => mem.activity.map((a: any) => [a.action, a.message]);
  const terugStoort = () => vervang('revertSwapFromPlanning', () => async () => stoort());
  const tweedeLezingStoort = () => { let lezingen = 0; return vervang('getShiftsOnDate', (gewoon) => async (...a) => { lezingen += 1; return lezingen > 1 ? stoort() : gewoon(...a); }); };

  describe('één dienst', () => {
    it.each<[string, Haak]>([
      ['mislukt terugzetten ook', () => async () => stoort()],
      ['zet terugzetten niets terug zonder dat te zeggen', () => async () => ({ offeredMoved: 0, returnMoved: null })],
    ])('%s, dan zegt het antwoord bij wie de dienst staat, met een regel in Activiteit', async (_wat, terugzetten) => {
      await bewarenStoort();
      await vervang('revertSwapFromPlanning', terugzetten);
      const res = await zetOver({ reason: 'Afwezig' });
      expect([res.status, res.json.error]).toEqual([409, `De wissel is niet bewaard, maar dienst 2101 staat nu bij Celia Voorbeeld. ${RAAD}`]);
      expect([rijdt('2101'), mem.swaps, mem.pushesSent, regel()]).toEqual([[CELIA, CELIA], [], [], [['Planning niet rechtgezet na dienstruil', `LET OP: ${res.json.error}`]]]);
      gewoneOpslag();
      await importeer();
      expect(rijdt('2101')).toEqual([ANNA, ANNA]);
    });

    it('is het rooster dan ook niet te lezen, dan noemt het antwoord de dienst om na te kijken', async () => {
      await bewarenStoort();
      await terugStoort();
      await tweedeLezingStoort();
      const res = await zetOver({ reason: 'Afwezig' });
      expect([res.status, res.json.error]).toEqual([409, `De wissel is niet bewaard, en het is niet zeker of het rooster klopt. Kijk dienst 2101 na. ${RAAD}`]);
    });

    it('ging alleen het antwoord op terugzetten verloren, dan staat alles zoals ervoor en is er geen vals alarm', async () => {
      await bewarenStoort();
      await vervang('revertSwapFromPlanning', (gewoon) => async (...a) => { await gewoon(...a); stoort(); });
      const res = await zetOver({ reason: 'Afwezig' });
      expect([res.status, res.json.error]).toEqual([409, 'De wissel kon niet bewaard worden. Er is niets overgezet. Vernieuw de pagina en probeer opnieuw.']);
      expect([rijdt('2101'), spoor()]).toEqual([[ANNA, ANNA], NIETS]);
    });

    it('zette een import de dienst intussen al terug, dan blijft het bij "niets overgezet"', async () => {
      await vervang('saveSwapsData', () => async () => { naar(ANNA, (r) => r.line === '2101'); stoort(); });
      const res = await zetOver({ reason: 'Afwezig' });
      expect([res.status, res.json.error, rijdt('2101'), spoor()]).toEqual([409, 'De wissel kon niet bewaard worden. Er is niets overgezet. Vernieuw de pagina en probeer opnieuw.', [ANNA, ANNA], NIETS]);
    });
  });

  describe('of ze er staat is niet te lezen: er gaat niets terug en het antwoord belooft niets', () => {
    // Een import zet het in beide gevallen recht: met de wissel naar Celia, zonder terug naar Anna.
    it.each([
      ['de wissel staat er niet', false, [ANNA, ANNA]],
      ['de wissel staat er wel', true, [CELIA, CELIA]],
    ])('%s', async (_wat, toch, naImport) => {
      const zetTerug = await vervang('revertSwapFromPlanning', (gewoon) => gewoon);
      await bewarenStoort(toch);
      mem.swapHerlezingFaalt = true;
      const res = await zetOver({ reason: 'Afwezig' });
      expect([res.status, res.json.error]).toEqual([409, 'Het is niet zeker of de wissel bewaard is. Dienst 2101 staat nu bij Celia Voorbeeld. Toont Maandplanning iets anders, zet het dan recht met een import van 15/07/2026.']);
      expect([rijdt('2101'), zetTerug.mock.calls.length, mem.swaps.length, mem.pushesSent]).toEqual([[CELIA, CELIA], 0, toch ? 1 : 0, []]);
      expect(regel()).toEqual([['Wissel mogelijk niet bewaard', `LET OP: ${res.json.error} De chauffeurs kregen geen melding.`]]);
      // Wat het antwoord vraagt na te kijken, klopt: de Maandplanning toont of de wissel er staat.
      expect([(await opBord(ANNA)).code === '2101', (await opBord(CELIA)).code === '2101']).toEqual([!toch, toch]);
      mem.swapHerlezingFaalt = false;
      gewoneOpslag();
      await importeer();
      expect(rijdt('2101')).toEqual(naImport);
    });

    it('raakt ook de regel in Activiteit niet bewaard, dan leest de admin nog altijd hetzelfde', async () => {
      await bewarenStoort();
      mem.swapHerlezingFaalt = true;
      await vervang('logActivity', () => async () => stoort());
      expect((await zetOver({ reason: 'Afwezig' })).json.error).toContain('Het is niet zeker of de wissel bewaard is.');
    });
  });

  describe('een dienst die alleen op het bord staat: er is niets om terug te zetten', () => {
    beforeEach(() => { zetExcel('EEK6', 'vrij', 'vrij', 'vrij'); stand([]); });
    const naarCelia = () => zetOver({ line: 'EEK6', reason: 'Mondelinge dienstruil' });
    const codes = async () => [(await opBord(ANNA)).code, (await opBord(CELIA)).code];

    it.each<[string, () => Promise<unknown>, string]>([
      ['de wissel raakt niet bewaard', () => bewarenStoort(), 'De wissel kon niet bewaard worden.'],
      ['de storing zit ervoor, bij het verhuizen', () => vervang('applySwapToPlanning', () => async () => stoort()), 'Dienst EEK6 van Anna Voorbeeld kon niet verplaatst worden.'],
    ])('%s: er is niets veranderd en opnieuw proberen lukt', async (_wat, storing, waarom) => {
      const zetTerug = await vervang('revertSwapFromPlanning', (gewoon) => gewoon);
      await storing();
      const res = await naarCelia();
      expect([res.status, res.json.error]).toEqual([409, `${waarom} Er is niets overgezet. Vernieuw de pagina en probeer opnieuw.`]);
      expect([spoor(), zetTerug.mock.calls.length, await codes()]).toEqual([NIETS, 0, ['EEK6', 'vrij']]);
      gewoneOpslag();
      expect([(await naarCelia()).status, await codes()]).toEqual([200, ['vrij', 'EEK6']]);
    });

    it('is niet te lezen of ze er staat, dan zegt het antwoord waar je dat ziet', async () => {
      await bewarenStoort(true);
      mem.swapHerlezingFaalt = true;
      const res = await naarCelia();
      expect([res.status, res.json.error]).toEqual([409, 'Het is niet zeker of de wissel bewaard is. Kijk in Maandplanning bij wie dienst EEK6 staat voor je opnieuw probeert.']);
      expect([mem.pushesSent, await codes()]).toEqual([[], ['vrij', 'EEK6']]);
    });
  });
});

describe('twee diensten wisselen in de Maandplanning: de ene na de andere', () => {
  // Anna geeft dienst 2101 (twee delen) aan Bert, en krijgt er 2102 voor terug.
  const wissel = () => zetOver({ toDriverId: BERT, returnLine: '2102', reason: 'Mondelinge dienstruil' });
  const NIET_GEWISSELD = 'Er is niets gewisseld. Vernieuw de pagina en probeer opnieuw.';
  beforeEach(() => {
    zetExcel('2101', '2102', 'vrij', 'vrij');
    stand([], rijen(ANNA, '2101'), rijen(BERT, '2102'));
  });

  it('lukken ze allebei, dan is alles zoals het was: één wissel, één regel, één melding', async () => {
    const zetTerug = await vervang('revertSwapFromPlanning', (gewoon) => gewoon);
    const kijkNa = await vervang('getSwapsByIds', (gewoon) => gewoon);
    const leesRooster = await vervang('getShiftsOnDate', (gewoon) => gewoon);
    const res = await wissel();
    expect([kijkNa.mock.calls.length, leesRooster.mock.calls.length]).toEqual([0, 1]);
    const carry = 'Planning doorgevoerd: dienst 2101 op 15/07/2026: 2 rij(en) doorgevoerd; terugruil 2102 op 15/07/2026: 1 rij(en) doorgevoerd.';
    expect([res.status, res.json.carry, rijdt('2101'), rijdt('2102'), zetTerug.mock.calls.length]).toEqual([200, carry, [BERT, BERT], [ANNA], 0]);
    expect(mem.swaps).toMatchObject([{ status: 'approved', swapType: 'ruil', shiftLine: '2101', returnDate: DAG, returnCode: '2102' }]);
    expect(mem.activity.map((a: any) => a.message)).toEqual([`Anna Voorbeeld ⇄ Bert Voorbeeld op 15/07/2026: dienst 2101 naar Bert Voorbeeld, dienst 2102 naar Anna Voorbeeld. Reden: Mondelinge dienstruil. ${carry}`]);
    expect(mem.pushesSent.map((p: any) => p.payload.body)).toEqual(['Op 15/07/2026 zijn de diensten gewisseld: Bert Voorbeeld rijdt dienst 2101, Anna Voorbeeld rijdt dienst 2102. Reden: Mondelinge dienstruil.']);
    expect([(await opBord(ANNA)).code, (await opBord(BERT)).code]).toEqual(['2102', '2101']);
  });

  it('heeft een derde dezelfde dienstnummers, dan telt die niet mee en lukt de wissel', async () => {
    const vanCelia = [...rijen(CELIA, '2101'), ...rijen(CELIA, '2102')].map((r) => ({ ...r, id: `c-${r.id}` }));
    stand([], rijen(ANNA, '2101'), rijen(BERT, '2102'), vanCelia);
    expect((await wissel()).status).toBe(200);
    expect([rijdt('2101'), rijdt('2102')]).toEqual([[BERT, BERT, CELIA, CELIA], [ANNA, CELIA]]);
  });

  it('is de eerste dienst net weg, dan blijft de tweede staan waar hij stond', async () => {
    await voorVerplaatsing(1, () => naar(CELIA, (r) => r.line === '2101'));
    const res = await wissel();
    expect([res.status, res.json.error]).toEqual([409, 'De dienst kon niet verplaatst worden, de planning is intussen gewijzigd. Vernieuw de pagina en probeer opnieuw.']);
    expect([rijdt('2101'), rijdt('2102'), spoor()]).toEqual([[CELIA, CELIA], [BERT], NIETS]);
  });

  it('verhuist maar een deel van de eerste dienst, dan gaat dat terug en blijft de tweede staan', async () => {
    await voorVerplaatsing(1, () => naar(CELIA, (r) => r.id.endsWith('2101-2')));
    const res = await wissel();
    expect([res.status, res.json.error]).toEqual([409, `Dienst 2101 van Anna Voorbeeld kon niet volledig verplaatst worden, de planning is intussen gewijzigd. ${NIET_GEWISSELD}`]);
    expect([rijdt('2101'), rijdt('2102'), spoor()]).toEqual([[ANNA, CELIA], [BERT], NIETS]);
  });

  it('is de tweede dienst net weg, dan gaat de eerste terug', async () => {
    await vervang('applySwapToPlanning', (gewoon) => async (swap, benen) => {
      if (!benen || benen.terug) naar(CELIA, (r) => r.line === '2102');
      return gewoon(swap, benen);
    });
    const res = await wissel();
    expect([res.status, res.json.error]).toEqual([409, `Dienst 2102 van Bert Voorbeeld kon niet verplaatst worden, de planning is intussen gewijzigd. ${NIET_GEWISSELD}`]);
    expect([rijdt('2101'), rijdt('2102'), spoor()]).toEqual([[ANNA, ANNA], [CELIA], NIETS]);
  });

  it('verhuist maar een deel van de tweede dienst, dan gaan ze allebei terug', async () => {
    // Nu geeft Bert de dienst in twee delen.
    zetExcel('2102', '2101', 'vrij', 'vrij');
    stand([], rijen(ANNA, '2102'), rijen(BERT, '2101'));
    await vervang('applySwapToPlanning', (gewoon) => async (swap, benen) => {
      if (!benen || benen.terug) naar(CELIA, (r) => r.id.endsWith('2101-2'));
      return gewoon(swap, benen);
    });
    const res = await zetOver({ line: '2102', toDriverId: BERT, returnLine: '2101', reason: 'Mondelinge dienstruil' });
    expect([res.status, res.json.error]).toEqual([409, `Dienst 2101 van Bert Voorbeeld kon niet volledig verplaatst worden, de planning is intussen gewijzigd. ${NIET_GEWISSELD}`]);
    expect([rijdt('2101'), rijdt('2102'), spoor()]).toEqual([[BERT, CELIA], [ANNA], NIETS]);
  });

  it('valt de database weg tussen de twee diensten, dan gaat de eerste terug en is er niets gewisseld', async () => {
    await vervang('applySwapToPlanning', (gewoon) => async (swap, benen) => {
      // De oude weg deed allebei in één keer: dan viel ze weg nadat de eerste verhuisd was.
      if (!benen) { await gewoon(swap, { aangeboden: true, terug: false }); stoort(); }
      return benen.terug ? stoort() : gewoon(swap, benen);
    });
    const res = await wissel();
    expect([rijdt('2101'), rijdt('2102'), spoor()]).toEqual([[ANNA, ANNA], [BERT], NIETS]);
    expect([res.status, res.json.error]).toEqual([409, `Dienst 2102 van Bert Voorbeeld kon niet verplaatst worden. ${NIET_GEWISSELD}`]);
    // Opnieuw proberen lukt gewoon.
    for (const s of spionnen.splice(0)) s.mockRestore();
    expect((await wissel()).status).toBe(200);
    expect([rijdt('2101'), rijdt('2102')]).toEqual([[BERT, BERT], [ANNA]]);
  });

  it('verhuisde de tweede dienst toch, maar ging het antwoord van de database verloren, dan gaan ze allebei terug', async () => {
    await vervang('applySwapToPlanning', (gewoon) => async (swap, benen) => {
      const uit = await gewoon(swap, benen);
      return !benen || benen.terug ? stoort() : uit;
    });
    const res = await wissel();
    expect([res.status, res.json.error]).toEqual([409, `Dienst 2102 van Bert Voorbeeld kon niet verplaatst worden. ${NIET_GEWISSELD}`]);
    expect([rijdt('2101'), rijdt('2102'), spoor()]).toEqual([[ANNA, ANNA], [BERT], NIETS]);
  });

  it('duurt de storing nog even, maar staat alles daarna zoals ervoor, dan komt er geen vals alarm', async () => {
    await vervang('applySwapToPlanning', (gewoon) => async (swap, benen) => (benen.terug ? stoort() : gewoon(swap, benen)));
    await vervang('revertSwapFromPlanning', (gewoon) => async (swap, benen) => (benen.terug ? stoort() : gewoon(swap, benen)));
    const res = await wissel();
    expect([res.status, res.json.error]).toEqual([409, `Dienst 2102 van Bert Voorbeeld kon niet verplaatst worden. ${NIET_GEWISSELD}`]);
    expect([rijdt('2101'), rijdt('2102'), spoor()]).toEqual([[ANNA, ANNA], [BERT], NIETS]);
  });

  it('zet terugzetten na een storing niets terug zonder dat te zeggen, dan telt wat er echt staat', async () => {
    await vervang('applySwapToPlanning', (gewoon) => async (swap, benen) => {
      const uit = await gewoon(swap, benen);
      return benen.terug ? stoort() : uit;
    });
    await vervang('revertSwapFromPlanning', (gewoon) => async (swap, benen) => (benen.terug ? { offeredMoved: 0, returnMoved: 0 } : gewoon(swap, benen)));
    const res = await wissel();
    expect([res.status, res.json.error]).toEqual([409, 'De wissel is niet bewaard, maar dienst 2101 staat nu bij Anna Voorbeeld en dienst 2102 bij Anna Voorbeeld. Zet dat recht met een import van 15/07/2026.']);
  });

  describe('een storing bij de eerste dienst', () => {
    const EERSTE = `Dienst 2101 van Anna Voorbeeld kon niet verplaatst worden. ${NIET_GEWISSELD}`;
    /** De database voert de eerste verplaatsing uit, maar haar antwoord gaat verloren. */
    const antwoordWeg = () => vervang('applySwapToPlanning', (gewoon) => async (swap, benen) => {
      const uit = await gewoon(swap, benen);
      return benen.aangeboden ? stoort() : uit;
    });

    it('verhuisde hij toch, dan gaat hij terug en is er niets gewisseld', async () => {
      const verplaats = await antwoordWeg();
      const res = await wissel();
      expect([rijdt('2101'), rijdt('2102'), spoor()]).toEqual([[ANNA, ANNA], [BERT], NIETS]);
      expect([res.status, res.json.error]).toEqual([409, EERSTE]);
      // De tweede dienst wordt dan niet meer geprobeerd, en opnieuw proberen lukt gewoon.
      expect(verplaats.mock.calls.length).toBe(1);
      for (const s of spionnen.splice(0)) s.mockRestore();
      expect((await wissel()).status).toBe(200);
      expect([rijdt('2101'), rijdt('2102')]).toEqual([[BERT, BERT], [ANNA]]);
    });

    it('verhuisde hij niet, dan staat alles zoals ervoor en zegt het antwoord hetzelfde', async () => {
      await voorVerplaatsing(1, stoort);
      const res = await wissel();
      expect([res.status, res.json.error]).toEqual([409, EERSTE]);
      expect([rijdt('2101'), rijdt('2102'), spoor()]).toEqual([[ANNA, ANNA], [BERT], NIETS]);
    });

    it.each<[string, Haak]>([
      ['mislukt terugzetten ook', () => async () => stoort()],
      ['zet terugzetten niets terug zonder dat te zeggen', () => async () => ({ offeredMoved: 0, returnMoved: 0 })],
    ])('%s, dan zegt het antwoord wat er echt staat, met een regel in Activiteit', async (_wat, terugzetten) => {
      await antwoordWeg();
      await vervang('revertSwapFromPlanning', terugzetten);
      const res = await wissel();
      expect([res.status, res.json.error]).toEqual([409, 'De wissel is niet bewaard, maar dienst 2101 staat nu bij Bert Voorbeeld en dienst 2102 bij Bert Voorbeeld. Zet dat recht met een import van 15/07/2026.']);
      expect([rijdt('2101'), rijdt('2102')]).toEqual([[BERT, BERT], [BERT]]);
      expect([mem.swaps, mem.pushesSent]).toEqual([[], []]);
      expect(mem.activity.map((a: any) => [a.action, a.message])).toEqual([['Planning niet rechtgezet na dienstruil', `LET OP: ${res.json.error}`]]);
    });

    it('is het rooster daarna niet te lezen, dan zegt het antwoord alleen dat het rechtstaat als terugzetten lukte', async () => {
      let lezingen = 0;
      const tweedeLezingStoort = () => { lezingen = 0; return vervang('getShiftsOnDate', (gewoon) => async (...a) => { lezingen += 1; return lezingen > 1 ? stoort() : gewoon(...a); }); };
      await antwoordWeg();
      await tweedeLezingStoort();
      expect((await wissel()).json.error).toBe(EERSTE);
      expect([rijdt('2101'), rijdt('2102'), spoor()]).toEqual([[ANNA, ANNA], [BERT], NIETS]);
      lezingen = 0;
      await vervang('revertSwapFromPlanning', () => async () => stoort());
      expect((await wissel()).json.error).toBe('De wissel is niet bewaard, en het is niet zeker of het rooster klopt. Kijk dienst 2101 en dienst 2102 na. Zet dat recht met een import van 15/07/2026.');
    });
  });

  describe('lukt terugzetten ook niet', () => {
    const tweedeStoort = () => vervang('applySwapToPlanning', (gewoon) => async (swap, benen) => {
      if (!benen) { await gewoon(swap, { aangeboden: true, terug: false }); stoort(); }
      return benen.terug ? stoort() : gewoon(swap, benen);
    });
    const RAAD = 'Zet dat recht met een import van 15/07/2026.';

    it('dan zegt het antwoord bij wie elke dienst staat, komt er geen wissel, en zet opnieuw inlezen het recht', async () => {
      await tweedeStoort();
      await vervang('revertSwapFromPlanning', () => async () => stoort());
      const res = await wissel();
      expect([res.status, res.json.error]).toEqual([409, `De wissel is niet bewaard, maar dienst 2101 staat nu bij Bert Voorbeeld en dienst 2102 bij Bert Voorbeeld. ${RAAD}`]);
      expect([rijdt('2101'), rijdt('2102')]).toEqual([[BERT, BERT], [BERT]]);
      expect([mem.swaps, mem.pushesSent]).toEqual([[], []]);
      expect(mem.activity.map((a: any) => [a.action, a.message])).toEqual([['Planning niet rechtgezet na dienstruil', `LET OP: ${res.json.error}`]]);
      expect(fouten.mock.calls.some((c: unknown[]) => String(c[0]).startsWith('LET OP'))).toBe(true);
      for (const s of spionnen.splice(0)) s.mockRestore();
      await importeer();
      expect([rijdt('2101'), rijdt('2102')]).toEqual([[ANNA, ANNA], [BERT]]);
    });

    it('is het rooster ook niet te lezen, dan noemt het antwoord de twee diensten om na te kijken', async () => {
      await tweedeStoort();
      await vervang('revertSwapFromPlanning', () => async () => stoort());
      let lezingen = 0;
      await vervang('getShiftsOnDate', (gewoon) => async (...a) => { lezingen += 1; return lezingen > 1 ? stoort() : gewoon(...a); });
      const res = await wissel();
      expect([res.status, res.json.error]).toEqual([409, `De wissel is niet bewaard, en het is niet zeker of het rooster klopt. Kijk dienst 2101 en dienst 2102 na. ${RAAD}`]);
      expect(mem.swaps).toEqual([]);
    });

    it('elke melding past in de app, ook met lange namen en lange dienstcodes', async () => {
      const lang = (naam: string) => `${naam[0].repeat(20)} ${naam[0].repeat(39)}`;
      const [heen, terug] = ['2101-VROEG-EN-LAAT-MET-EEN-LANGE-NAAM', '2102-VROEG-EN-LAAT-MET-EEN-LANGE-NAAM'];
      mem.users = mem.users.map((u: any) => (NAMEN[u.id] ? { ...u, name: lang(u.name) } : u));
      invalidateUsersCache();
      mem.planningMatrix = [];
      // Gaat van elke dienst een deel naar iemand anders, dan noemt de melding vier namen.
      const twee = (id: string, line: string) => rijen(id, '2101').map((r) => ({ ...r, line, id: `${line}-${r.id}` }));
      const klaar = () => stand([], twee(ANNA, heen), twee(BERT, terug));
      const probeer = () => zetOver({ line: heen, toDriverId: BERT, returnLine: terug, reason: 'Mondelinge dienstruil' });
      let alles = false;
      klaar();
      await vervang('applySwapToPlanning', (gewoon) => async (swap, benen) => {
        if (benen.terug) naar(CELIA, (r) => r.id.endsWith('-2') && [terug, alles && heen].includes(r.line));
        return gewoon(swap, benen);
      });
      const gewoon = await probeer();
      alles = true;
      klaar();
      const half = await probeer();
      for (const res of [gewoon, half]) {
        expect(res.status).toBe(409);
        expect(res.json.error.length).toBeLessThanOrEqual(240);
      }
      expect(gewoon.json.error).toContain('Er is niets gewisseld');
      expect(half.json.error).toBe('De wissel is niet bewaard, maar dienst 2101-VROEG-EN-LAAT-… staat nu bij AAAAAAAAAAAAAAAAA… en CCCCCCCCCCCCCCCCC… en dienst 2102-VROEG-EN-LAAT-… bij BBBBBBBBBBBBBBBBB… en CCCCCCCCCCCCCCCCC…. Zet dat recht met een import van 15/07/2026.');
    });
  });

  describe('de wissel raakt niet bewaard', () => {
    const NIET_BEWAARD = `De wissel kon niet bewaard worden. ${NIET_GEWISSELD}`;

    it('dan gaan de twee diensten terug en lukt het daarna gewoon', async () => {
      await bewarenStoort();
      const res = await wissel();
      expect([res.status, res.json.error]).toEqual([409, NIET_BEWAARD]);
      expect([rijdt('2101'), rijdt('2102'), spoor()]).toEqual([[ANNA, ANNA], [BERT], NIETS]);
      gewoneOpslag();
      expect([(await wissel()).status, rijdt('2101'), rijdt('2102'), mem.swaps.length]).toEqual([200, [BERT, BERT], [ANNA], 1]);
    });

    it('staat ze er toch, dan is het gelukt zoals altijd', async () => {
      await bewarenStoort(true);
      const res = await wissel();
      expect([res.status, rijdt('2101'), rijdt('2102'), mem.swaps.length]).toEqual([200, [BERT, BERT], [ANNA], 1]);
      expect([mem.activity.map((a: any) => a.action), mem.pushesSent.length]).toEqual([['Diensten handmatig gewisseld'], 1]);
      gewoneOpslag();
      await importeer();
      expect([rijdt('2101'), rijdt('2102')]).toEqual([[BERT, BERT], [ANNA]]);
    });

    it.each([
      ['de eerste niet', 'aangeboden', 'Bert Voorbeeld', [BERT, BERT], [BERT]],
      ['de tweede niet', 'terug', 'Anna Voorbeeld', [ANNA, ANNA], [ANNA]],
    ] as const)('gaat er maar een van de twee terug, %s, dan zegt het antwoord bij wie elke dienst staat, met een regel in Activiteit', async (_wat, welk, bij, eerste, tweede) => {
      await bewarenStoort();
      await vervang('revertSwapFromPlanning', (gewoon) => async (swap, benen) => (benen[welk] ? stoort() : gewoon(swap, benen)));
      const res = await wissel();
      expect([res.status, res.json.error]).toEqual([409, `De wissel is niet bewaard, maar dienst 2101 staat nu bij ${bij} en dienst 2102 bij ${bij}. Zet dat recht met een import van 15/07/2026.`]);
      expect([rijdt('2101'), rijdt('2102'), mem.swaps, mem.pushesSent]).toEqual([eerste, tweede, [], []]);
      expect(mem.activity.map((a: any) => [a.action, a.message])).toEqual([['Planning niet rechtgezet na dienstruil', `LET OP: ${res.json.error}`]]);
    });

    it.each(['aangeboden', 'terug'])('gaat er maar een van de twee terug en is het rooster niet te lezen, dan belooft het antwoord niets (%s)', async (welk) => {
      await bewarenStoort();
      await vervang('revertSwapFromPlanning', (gewoon) => async (swap, benen) => (benen[welk] ? stoort() : gewoon(swap, benen)));
      let lezingen = 0;
      await vervang('getShiftsOnDate', (gewoon) => async (...a) => { lezingen += 1; return lezingen > 1 ? stoort() : gewoon(...a); });
      expect((await wissel()).json.error).toBe('De wissel is niet bewaard, en het is niet zeker of het rooster klopt. Kijk dienst 2101 en dienst 2102 na. Zet dat recht met een import van 15/07/2026.');
    });

    it('is niet te lezen of ze er staat, dan blijft alles staan en noemt het antwoord de twee diensten', async () => {
      await bewarenStoort();
      mem.swapHerlezingFaalt = true;
      const res = await wissel();
      expect([res.status, res.json.error]).toEqual([409, 'Het is niet zeker of de wissel bewaard is. Dienst 2101 staat nu bij Bert Voorbeeld en dienst 2102 bij Anna Voorbeeld. Toont Maandplanning iets anders, zet het dan recht met een import van 15/07/2026.']);
      expect([rijdt('2101'), rijdt('2102'), mem.swaps, mem.pushesSent]).toEqual([[BERT, BERT], [ANNA], [], []]);
      mem.swapHerlezingFaalt = false;
      gewoneOpslag();
      await importeer();
      expect([rijdt('2101'), rijdt('2102')]).toEqual([[ANNA, ANNA], [BERT]]);
    });

    it('elke melding past in de app, ook met lange namen en lange dienstcodes', async () => {
      const [heen, terug] = ['2101-VROEG-EN-LAAT-MET-EEN-LANGE-NAAM', '2102-VROEG-EN-LAAT-MET-EEN-LANGE-NAAM'];
      mem.users = mem.users.map((u: any) => (NAMEN[u.id] ? { ...u, name: `${u.name[0].repeat(20)} ${u.name[0].repeat(39)}` } : u));
      invalidateUsersCache();
      mem.planningMatrix = [];
      await bewarenStoort();
      const klaar = () => stand([], rijen(ANNA, '2101').map((r) => ({ ...r, line: heen })), rijen(BERT, '2102').map((r) => ({ ...r, line: terug })));
      const probeer = async (returnLine?: string) => {
        klaar();
        const res = await zetOver({ line: heen, toDriverId: returnLine ? BERT : CELIA, returnLine, reason: 'Mondelinge dienstruil' });
        expect([res.status, isVeiligeFouttekst(res.json.error)]).toEqual([409, true]);
        return res.json.error as string;
      };
      for (const returnLine of [undefined, terug]) {
        mem.swapHerlezingFaalt = true;
        expect(await probeer(returnLine)).toContain('niet zeker of de wissel bewaard is');
        mem.swapHerlezingFaalt = false;
        const niets = await vervang('revertSwapFromPlanning', () => async () => stoort());
        expect(await probeer(returnLine)).toContain('De wissel is niet bewaard, maar dienst');
        niets.mockRestore();
        expect(await probeer(returnLine)).toContain('De wissel kon niet bewaard worden');
        const verhuis = await vervang('applySwapToPlanning', () => async () => stoort());
        expect(await probeer(returnLine)).toContain('kon niet verplaatst worden');
        verhuis.mockRestore();
      }
    });
  });

  it('is een van de twee een schoolrit en raakt de wissel niet bewaard, dan gaat alleen de andere terug', async () => {
    zetExcel('EEK6', '2102', 'vrij', 'vrij');
    stand([], rijen(BERT, '2102'));
    await bewarenStoort();
    const naarSchoolrit = () => zetOver({ line: 'EEK6', toDriverId: BERT, returnLine: '2102', reason: 'Mondelinge dienstruil' });
    const res = await naarSchoolrit();
    expect([res.status, res.json.error]).toEqual([409, `De wissel kon niet bewaard worden. ${NIET_GEWISSELD}`]);
    expect([rijdt('2102'), (await opBord(ANNA)).code, spoor()]).toEqual([[BERT], 'EEK6', NIETS]);
    mem.swapHerlezingFaalt = true;
    expect((await naarSchoolrit()).json.error).toBe('Het is niet zeker of de wissel bewaard is. Dienst 2102 staat nu bij Anna Voorbeeld. Toont Maandplanning iets anders, zet het dan recht met een import van 15/07/2026.');
  });

  it('is een van de twee een schoolrit, dan verhuist alleen de andere, en gaat er ook niets half', async () => {
    zetExcel('EEK6', '2102', 'vrij', 'vrij');
    stand([], rijen(BERT, '2102'));
    const naarSchoolrit = () => zetOver({ line: 'EEK6', toDriverId: BERT, returnLine: '2102', reason: 'Mondelinge dienstruil' });
    await voorVerplaatsing(1, () => naar(CELIA, (r) => r.line === '2102'));
    const res = await naarSchoolrit();
    expect([res.status, res.json.error]).toEqual([409, `Dienst 2102 van Bert Voorbeeld kon niet verplaatst worden, de planning is intussen gewijzigd. ${NIET_GEWISSELD}`]);
    expect([rijdt('2102'), spoor()]).toEqual([[CELIA], NIETS]);
    for (const s of spionnen.splice(0)) s.mockRestore();
    stand([], rijen(BERT, '2102'));
    expect((await naarSchoolrit()).status).toBe(200);
    expect([rijdt('2102'), (await opBord(BERT)).code, (await opBord(ANNA)).code]).toEqual([[ANNA], 'EEK6', '2102']);
  });
});

describe('de reden van een wissel: de planning leest ze heel, een chauffeur leest niet waarom iemand afwezig is', () => {
  // Anna en Celia melden zich in deze proeven zelf aan.
  const CHAUFFEURS = { 'tok-a': ANNA, 'tok-b': CELIA } as const;
  beforeEach(() => {
    const email: Record<string, string> = { [ANNA]: 'a@vhb.be', [CELIA]: 'b@vhb.be' };
    mem.users = mem.users.map((u: any) => ({ ...u, email: email[u.id] ?? u.email }));
    mem.devices = Object.values(CHAUFFEURS).map((userId) => ({ ...mem.devices[0], userId }));
    invalidateUsersCache();
  });
  const lijst = async (token: string) => (await api('GET', '/api/swaps', { token })).json as any[];
  const DOOR = 'Handmatige wissel door';

  it.each([
    ['Ziekte', 'Afwezig'],
    ['Ziekte, griep sinds maandag', 'Afwezig'],
    ['Betaald verlof', 'Afwezig'],
    ['Klein verlet, begrafenis', 'Afwezig'],
    ['Moest naar het ZIEKENHUIS', 'Afwezig'],
    ['Afwezig', 'Afwezig'],
    ['Ruil op papier ondertekend', 'Ruil op papier ondertekend'],
    ['Mondelinge dienstruil, allebei akkoord', 'Mondelinge dienstruil, allebei akkoord'],
    ['Rijdt liever de vroege dienst', 'Rijdt liever de vroege dienst'],
  ])('%s', async (reason, leest) => {
    const res = await zetOver({ reason });
    expect(res.status).toBe(200);
    const { id } = mem.swaps[0] as any;
    // De chauffeurs: de melding op het toestel, dezelfde in het meldingencentrum, en de ruil zelf.
    const melding = `Dienst 2101 op 15/07/2026 is overgezet van Anna Voorbeeld naar Celia Voorbeeld. Reden: ${leest}.`;
    expect(mem.pushesSent.map((p: any) => p.payload.body)).toEqual([melding]);
    for (const token of Object.keys(CHAUFFEURS)) {
      expect((await api('GET', '/api/meldingen', { token })).json.meldingen.map((m: any) => m.tekst)).toEqual([melding]);
      const een = await api('GET', `/api/swaps/${id}`, { token });
      expect([(await lijst(token)).map((s) => s.reason), een.json.reason]).toEqual([[`${DOOR} de planner, ${leest}`], `${DOOR} de planner, ${leest}`]);
    }
    // De planning: het antwoord, de opslag, Activiteit en de lijst.
    const heel = `${DOOR} Annelies Admin, ${reason}`;
    expect([res.json.swap.reason, mem.swaps[0].reason]).toEqual([heel, heel]);
    expect(mem.activity.map((a: any) => a.message)).toEqual([expect.stringContaining(`dienst 2101 op 15/07/2026. Reden: ${reason}. `)]);
    for (const token of ['tok-planner', 'tok-admin']) expect((await lijst(token)).map((s) => s.reason)).toEqual([heel]);
  });

  it('ook als er twee diensten gewisseld worden', async () => {
    zetExcel('2101', 'vrij', '2102', 'vrij');
    stand([], rijen(ANNA, '2101'), rijen(CELIA, '2102'));
    expect((await zetOver({ returnLine: '2102', reason: 'Ziekte, griep' })).status).toBe(200);
    expect(mem.pushesSent.map((p: any) => p.payload.body)).toEqual(['Op 15/07/2026 zijn de diensten gewisseld: Celia Voorbeeld rijdt dienst 2101, Anna Voorbeeld rijdt dienst 2102. Reden: Afwezig.']);
    expect(mem.swaps.map((s: any) => s.reason)).toEqual([`${DOOR} Annelies Admin, Ziekte, griep`]);
    expect(mem.activity.map((a: any) => a.message)).toEqual([expect.stringContaining('dienst 2102 naar Anna Voorbeeld. Reden: Ziekte, griep. ')]);
  });

  it.each([
    ['zoals ze nu bewaard wordt', `${DOOR} Annelies Admin, Ziekte, griep`],
    ['uit de tijd van de streep', `${DOOR} Annelies Admin \u2014 Ziekte \u2014 griep, sinds maandag`],
  ])('ook een wissel van vroeger, %s', async (_wat, reason) => {
    const recent = overname('s-recent', ANNA, CELIA, '08', { reason });
    const oud = overname('s-oud', ANNA, CELIA, '08', { reason, status: 'completed', shiftDate: '2025-11-12', createdAt: '2025-11-10T08:00:00Z', decidedAt: '2025-11-10T08:00:00Z' });
    mem.swaps = [recent, oud];
    const leest = `${DOOR} de planner, Afwezig`;
    for (const token of Object.keys(CHAUFFEURS)) {
      expect((await lijst(token)).map((s) => [s.id, s.reason])).toEqual([['s-recent', leest]]);
      expect((await api('GET', '/api/swaps/s-oud', { token })).json.reason).toBe(leest);
    }
    expect((await api('GET', '/api/swaps/archief', { token: 'tok-a' })).json.ruilen.map((s: any) => [s.id, s.reason])).toEqual([['s-oud', leest]]);
    expect((await api('GET', '/api/swaps/archief', { token: 'tok-planner' })).json.ruilen.map((s: any) => [s.id, s.reason])).toEqual([['s-oud', reason]]);
    expect(mem.swaps).toEqual([recent, oud]);
  });

  describe('een chauffeur stuurt zijn lijst terug zoals hij ze kreeg', () => {
    const wissel = overname('s-wissel', ANNA, CELIA, '08', { reason: `${DOOR} Annelies Admin, Ziekte, griep` });
    const open = (extra: Record<string, unknown> = {}) => {
      const { decidedAt: _nog, ...rest } = overname('s-open', ANNA, CELIA, '08', { status: 'pending', shiftId: `${DAG}-2102-1`, shiftLine: '2102', reason: 'Mijn kind is ziek, wil je ruilen?', ...extra });
      return rest;
    };
    beforeEach(() => stand([wissel, open()], rijen(CELIA, '2101'), rijen(ANNA, '2102')));

    it.each(Object.keys(CHAUFFEURS))('ongewijzigd (%s): het bewaren lukt en er verandert niets', async (token) => {
      const terug = await lijst(token);
      expect(terug.map((s) => s.reason)).toEqual([`${DOOR} de planner, Afwezig`, 'Mijn kind is ziek, wil je ruilen?']);
      const res = await api('POST', '/api/swaps', { token, body: terug });
      expect([res.status, res.json.error]).toEqual([200, undefined]);
      expect(mem.swaps).toEqual([wissel, open()]);
    });

    it('trekt hij een aanvraag in, dan blijft de reden van de wissel heel', async () => {
      const res = await api('POST', '/api/swaps', { token: 'tok-a', body: (await lijst('tok-a')).filter((s) => s.id !== 's-open') });
      expect([res.status, res.json.error]).toEqual([200, undefined]);
      expect(mem.swaps).toEqual([wissel]);
    });

    it('dient hij een nieuwe aanvraag in, dan komt ze erbij en blijft de reden van de wissel heel', async () => {
      stand([wissel], rijen(CELIA, '2101'), rijen(ANNA, '2102'));
      const { status, createdAt, shiftDate, shiftLine, ...nieuw } = open({ id: 's-nieuw' });
      const res = await api('POST', '/api/swaps', { token: 'tok-a', body: [...await lijst('tok-a'), { ...nieuw, status: 'pending' }] });
      expect([res.status, res.json.error]).toEqual([409, expect.stringContaining('Celia Voorbeeld')]);
      // Celia rijdt die dag door de wissel al een dienst, Bert is vrij.
      const naarBert = await api('POST', '/api/swaps', { token: 'tok-a', body: [...await lijst('tok-a'), { ...nieuw, targetDriverId: BERT, status: 'pending' }] });
      expect([naarBert.status, naarBert.json.error]).toEqual([200, undefined]);
      expect(mem.swaps.map((s: any) => [s.id, s.reason])).toEqual([['s-wissel', wissel.reason], ['s-nieuw', 'Mijn kind is ziek, wil je ruilen?']]);
    });

    // De eigen woorden van wie een ruil vraagt blijven staan, en de collega antwoordt zoals altijd.
    it.each(['PATCH', 'POST'])('de collega aanvaardt een gewone aanvraag (%s)', async (weg) => {
      const res = weg === 'PATCH'
        ? await api('PATCH', '/api/swaps/s-open', { token: 'tok-b', body: { status: 'accepted', ifStatus: 'pending' } })
        : await api('POST', '/api/swaps', { token: 'tok-b', body: (await lijst('tok-b')).map((s) => (s.id === 's-open' ? { ...s, status: 'accepted' } : s)) });
      expect([res.status, res.json.error]).toEqual([200, undefined]);
      expect(mem.swaps).toEqual([wissel, expect.objectContaining({ id: 's-open', status: 'accepted', reason: 'Mijn kind is ziek, wil je ruilen?' })]);
    });
  });
});
