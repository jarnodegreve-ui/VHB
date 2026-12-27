// @vitest-environment node
import { api, invalidateUsersCache, KLOK_ISO, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Een beslissing over een dienstruil verplaatst eerst de rijen in de planning en bewaart
// daarna pas de stand van de ruil. Deze tests leggen vast wat er gebeurt als die twee uit
// elkaar lopen: iemand anders besliste net ervoor, de rijen stonden al zoals na de ruil, of
// het verplaatsen of het rechtzetten zelf mislukt. Ook de volgorde van de twee diensten, en
// wat één beslissing met de rest van een lijst doet, staan hier. Wie wat mag beslissen, en
// wat een gewone goedkeuring doet, staat in dienstruil.test.ts.
//
// Dienst 12 van 8 juli is van A (3), dienst 14 van 2 juli is van B (4). In een ruil geeft A
// dienst 12 en neemt A dienst 14. Bij een overname komt er niets terug.
const DAG = '2026-07-08';
const TERUGDAG = '2026-07-02';
/** Een beslissing over die ene ruil, of de hele lijst bewaren met die ene ruil erin gewijzigd. */
const WEGEN = ['PATCH', 'POST'] as const;
type Weg = (typeof WEGEN)[number];
/** Wie dienst 12 rijdt, en wie dienst 14. */
type Rijders = [string, string];
const VOOR: Rijders = ['3', '4'];
const NA: Rijders = ['4', '3'];

const ruil = (velden: Record<string, unknown> = {}): Record<string, any> => ({
  id: 's-d', shiftId: 'sh-c', requesterId: '3', targetDriverId: '4', status: 'accepted', reason: '', createdAt: '2026-06-12T08:00:00Z',
  swapType: 'ruil', shiftDate: DAG, shiftLine: '12', returnDate: TERUGDAG, returnCode: '14', ...velden,
});
const overname = (velden: Record<string, unknown> = {}) => {
  const { returnDate: _dag, returnCode: _dienst, ...zonderTerug } = ruil({ swapType: 'overname' });
  return { ...zonderTerug, ...velden };
};
/** Een aanvraag van vroeger, toen een ruil haar dienst en dag nog niet onthield. */
const zonderDienst = () => ruil({ shiftDate: undefined, shiftLine: undefined });
const zetPlanning = ([dienst12, dienst14]: Rijders) => {
  mem.planning = [{ id: 'sh-c', driverId: dienst12, date: DAG, line: '12' }, { id: 'sh-b', driverId: dienst14, date: TERUGDAG, line: '14' }];
};
const wieRijdt = () => mem.planning.map((rij) => rij.driverId);
/** Bij wie de Excel de twee diensten toont. De andere chauffeur staat die dag op vrij. */
const zetExcel = ([dienst12, dienst14]: Rijders) => {
  const cellen = (rijder: string, dienst: string) => ({ 'Chauffeur A': rijder === '3' ? dienst : 'vrij', 'Chauffeur B': rijder === '4' ? dienst : 'vrij' });
  mem.planningMatrix = [
    { id: 'm-1', source_date: DAG, day_type: 'week', assignments: cellen(dienst12, '12'), raw_row: '' },
    { id: 'm-2', source_date: TERUGDAG, day_type: 'week', assignments: cellen(dienst14, '14'), raw_row: '' },
  ];
};
/** De planning beslist: de statuscode en het antwoord. Via de lijst kunnen er `velden` mee wijzigen. */
const beslis = async (weg: Weg, status: string, velden: Record<string, unknown> = {}, token = 'tok-planner') => {
  const res = weg === 'PATCH'
    ? await api('PATCH', '/api/swaps/s-d', { token, body: { status, ifStatus: mem.swaps[0].status } })
    : await api('POST', '/api/swaps', { token, body: mem.swaps.map((s) => ({ ...s, ...velden, status })) });
  return [res.status, res.json];
};
/** Net voor de stand bewaard wordt, blijkt iemand anders al beslist te hebben. Die beslissing
 *  verplaatst zelf niets. Geeft terug hoe de planning op dat ogenblik stond. */
const anderWasEerst = (status: string | null, ookNog: () => void = () => {}) => {
  const ogenblik: { planning?: unknown[] } = {};
  mem.voorSwapStatusWissel = () => {
    ogenblik.planning = wieRijdt();
    mem.swaps = status === null ? [] : mem.swaps.map((s) => ({ ...s, status }));
    ookNog();
  };
  return ogenblik;
};
const INTUSSEN = (status: string) => [409, { error: `Deze ruil is intussen al '${status}', de lijst is ververst.`, currentStatus: status }];
/** Een weigering met uitleg. Bij de knop zegt de server ook hoe lang de melding blijft staan;
 *  de lijst toont een weigering als fout en kent die duur niet. */
const WEIGERING = (weg: Weg, error: string) => [409, { error, ...(weg === 'PATCH' ? { duurMs: 10_000 } : {}) }];
const AFGESTEMD = (status: string) => `Dienstruil s-d: de statuswissel verloor van een gelijktijdige beslissing (nu '${status}'), de planning is daarop afgestemd.`;
const logregel = (action: string, message: string) => ({ domain: 'swaps', action, message, entityType: 'swap', entityId: 's-d', actorName: 'Pieter Planner', actorRole: 'planner', gelogdOp: KLOK_ISO });

let spionnen: Array<{ mockRestore: () => void }> = [];
/** Noteert waarmee een functie van de opslag aangeroepen wordt. Net ervoor loopt `eerst`. Mislukt dat,
 *  dan merkt alleen wie op de functie wacht het, zoals bij de echte. */
const volgOpslag = async (functie: string, eerst: () => void = () => {}) => {
  const laag = (await import('../../api/_lib/storage.js')) as any;
  const gewoon = laag[functie];
  const aanroepen: any[][] = [];
  spionnen.push(vi.spyOn(laag, functie).mockImplementation(async (...args: any[]) => {
    aanroepen.push(args);
    eerst();
    return gewoon(...args);
  }));
  return aanroepen;
};
/** Wat er in het logboek van de server komt, met de soort ervoor. Een trage computer geeft voor elk adres een regel [traag], dat is niet van hier. */
const volgLogboek = () => {
  const soorten = ['log', 'info', 'warn', 'error'] as const;
  const logs = soorten.map((soort) => vi.spyOn(console, soort).mockImplementation(() => {}));
  spionnen.push(...logs);
  return () => logs.flatMap((log, i) => log.mock.calls.map((regel) => [soorten[i], ...regel])).filter(([, tekst]) => !String(tekst).startsWith('[traag]'));
};

beforeEach(() => {
  mem.users.push({ id: '5', name: 'Chauffeur C', email: 'c@vhb.be', role: 'chauffeur', isActive: true });
  invalidateUsersCache();
  zetExcel(VOOR);
  zetPlanning(VOOR);
  mem.activity = [];
});
afterEach(() => {
  for (const s of spionnen) s.mockRestore();
  spionnen = [];
});

describe.each(WEGEN)('%s: een beslissing die te laat komt', (weg) => {
  it.each<[string, Record<string, any>, string, string, Rijders, Rijders, Rijders]>([
    // wat er gebeurt, de ruil, de beslissing, wat een ander net besliste, de Excel, de planning ervoor, en op dat ogenblik
    ['annuleren na een afhandeling, allebei de diensten gingen terug', ruil({ status: 'approved' }), 'cancelled', 'completed', VOOR, NA, VOOR],
    ['annuleren na een afhandeling, dienst 12 was al terug bij A', ruil({ status: 'approved' }), 'cancelled', 'completed', VOOR, ['3', '3'], VOOR],
    ['annuleren na een afhandeling, dienst 14 was al terug bij B', ruil({ status: 'approved' }), 'cancelled', 'completed', VOOR, ['4', '4'], VOOR],
    ['goedkeuren na een annulering, allebei de diensten verhuisden', ruil(), 'approved', 'cancelled', VOOR, VOOR, NA],
    ['goedkeuren na een annulering, dienst 14 stond al bij A', ruil(), 'approved', 'cancelled', VOOR, ['3', '3'], NA],
    ['een overname afwijzen die al in de planning stond, na een goedkeuring', overname(), 'rejected', 'approved', VOOR, ['4', '4'], VOOR],
    ['een ruil afwijzen die al in de planning stond, na een goedkeuring', ruil(), 'rejected', 'approved', VOOR, NA, VOOR],
    ['dezelfde afwijzing, maar de Excel toont dienst 12 zelf bij B', ruil(), 'rejected', 'approved', ['4', '4'], NA, ['4', '4']],
    ['dezelfde afwijzing, maar de Excel toont dienst 14 zelf bij A', ruil(), 'rejected', 'approved', ['3', '3'], NA, ['3', '3']],
  ])('%s: wat ze zelf verplaatste gaat weer terug, de rest niet', async (_wat, swap, naar, ander, excel, voor, tussen) => {
    mem.swaps = [swap];
    zetExcel(excel);
    zetPlanning(voor);
    const logboek = volgLogboek();
    const ogenblik = anderWasEerst(ander);
    expect(await beslis(weg, naar)).toEqual(INTUSSEN(ander));
    expect(ogenblik.planning).toEqual(tussen);
    expect(wieRijdt()).toEqual(voor);
    expect(mem.swaps).toEqual([{ ...swap, status: ander }]);
    expect(logboek()).toEqual([['warn', AFGESTEMD(ander)]]);
    expect([mem.activity, mem.pushesSent, mem.emailsSent]).toEqual([[], [], []]);
  });

  it.each<[string, Record<string, any>, string, string, Rijders, Rijders]>([
    ['goedkeuren na een goedkeuring', ruil(), 'approved', 'approved', VOOR, NA],
    ['goedkeuren na een afhandeling', ruil(), 'approved', 'completed', VOOR, NA],
    ['annuleren na een afwijzing', ruil({ status: 'approved' }), 'cancelled', 'rejected', NA, VOOR],
  ])('%s: wat ze verplaatste hoort zo, dus dat blijft', async (_wat, swap, naar, ander, voor, na) => {
    mem.swaps = [swap];
    zetPlanning(voor);
    const logboek = volgLogboek();
    anderWasEerst(ander);
    expect(await beslis(weg, naar)).toEqual(INTUSSEN(ander));
    expect(wieRijdt()).toEqual(na);
    expect(logboek()).toEqual([['warn', AFGESTEMD(ander)]]);
  });

  it.each<[string, Record<string, any>, string, string, Rijders]>([
    ['afhandelen na een annulering', ruil({ status: 'approved' }), 'completed', 'cancelled', NA],
    ['goedkeuren na een annulering, de ruil stond al in de planning', ruil(), 'approved', 'cancelled', NA],
    ['annuleren na een afhandeling, allebei de diensten zijn al van een derde', ruil({ status: 'approved' }), 'cancelled', 'completed', ['5', '5']],
    ['een aanvraag zonder dienst goedkeuren na een annulering', zonderDienst(), 'approved', 'cancelled', VOOR],
  ])('%s: ze verplaatste niets, dus de planning en de logboeken blijven zoals ze zijn', async (_wat, swap, naar, ander, planning) => {
    mem.swaps = [swap];
    zetPlanning(planning);
    const logboek = volgLogboek();
    anderWasEerst(ander);
    expect(await beslis(weg, naar)).toEqual(INTUSSEN(ander));
    expect(wieRijdt()).toEqual(planning);
    expect([logboek(), mem.activity]).toEqual([[], []]);
  });

  it.each<[string, Record<string, any>, string, string, Rijders, Rijders]>([
    ['goedkeuren na een annulering', ruil(), 'approved', 'cancelled', VOOR, NA],
    ['annuleren na een afhandeling', ruil({ status: 'approved' }), 'cancelled', 'completed', NA, VOOR],
  ])('%s, met diensten in twee delen: van elke dienst gaan de twee delen weer terug', async (_wat, swap, naar, ander, voor, tussen) => {
    mem.swaps = [swap];
    zetPlanning(voor);
    mem.planning = mem.planning.flatMap((rij) => [rij, { ...rij, id: `${rij.id}-2` }]);
    const inTweeDelen = ([dienst12, dienst14]: Rijders) => [dienst12, dienst12, dienst14, dienst14];
    const ogenblik = anderWasEerst(ander);
    expect(await beslis(weg, naar)).toEqual(INTUSSEN(ander));
    expect([ogenblik.planning, wieRijdt()]).toEqual([inTweeDelen(tussen), inTweeDelen(voor)]);
  });

  it('met twee echte verzoeken: goedkeuren las de ruil al in de planning, en afwijzen draaide hem net daarna terug', async () => {
    mem.swaps = [ruil()];
    zetPlanning(NA);
    let afwijzing: ReturnType<typeof beslis> | undefined;
    let teruggedraaid: unknown[] = [];
    let isGoedgekeurd = () => {};
    const goedgekeurd = new Promise<void>((klaar) => { isGoedgekeurd = klaar; });
    // De goedkeuring wacht tot de afwijzing alles teruggedraaid heeft, en de afwijzing wacht
    // daarna tot de goedkeuring bewaard is.
    mem.voorSwapStatusWissel = () => new Promise<void>((gaVerder) => {
      mem.voorSwapStatusWissel = () => {
        teruggedraaid = wieRijdt();
        gaVerder();
        return goedgekeurd;
      };
      afwijzing = beslis(weg, 'rejected');
      void afwijzing.then(() => gaVerder());
    });
    expect((await beslis(weg, 'approved', {}, 'tok-admin'))[0]).toBe(200);
    isGoedgekeurd();
    expect(await afwijzing).toEqual(INTUSSEN('approved'));
    expect([teruggedraaid, wieRijdt(), mem.swaps[0].status]).toEqual([VOOR, NA, 'approved']);
    expect(mem.activity.map((a) => a.action)).toEqual(['Dienstruil goedgekeurd']);
  });

  it('is de aanvraag intussen weg, dan staat de planning weer zoals ervoor en is het antwoord 404', async () => {
    mem.swaps = [ruil()];
    const logboek = volgLogboek();
    const ogenblik = anderWasEerst(null);
    expect(await beslis(weg, 'approved')).toEqual([404, { error: 'Deze dienstruil bestaat niet (meer), mogelijk net ingetrokken.' }]);
    expect([ogenblik.planning, wieRijdt()]).toEqual([NA, VOOR]);
    expect([mem.swaps, logboek(), mem.activity]).toEqual([[], [], []]);
  });
});

describe.each(WEGEN)('%s: na een beslissing die te laat kwam lukt het rechtzetten niet', (weg) => {
  const ANTWOORD = (dienst = '12') => WEIGERING(weg, `Deze ruil is intussen door iemand anders beslist, en de planning kon daarna niet rechtgezet worden. Controleer dienst ${dienst} op 08/07/2026 in de planning en zet ze zo nodig handmatig recht.`);
  const LET_OP = (wat: string) => `LET OP, dienstruil s-d: de statuswissel verloor van een gelijktijdige beslissing en de planning (${wat}) kon niet rechtgezet worden. Planning en status kunnen elkaar tegenspreken.`;
  const REGEL = (wat: string, dienst = '12') => logregel('Planning niet rechtgezet na dienstruil', `LET OP: een beslissing over dienst ${dienst} op 08/07/2026 verloor van een gelijktijdige beslissing, en wat ze in de planning al had ${wat} kon niet rechtgezet worden. Controleer de planning van die dag handmatig.`);
  const PLANNING_WEG = new Error('planning: connection failure');
  const RUILEN_WEG = new Error('swaps: connection failure');
  const terugzettenMislukt = () => { mem.planningVerplaatsenFaalt = 'terugdraaien'; };
  const doorvoerenMislukt = () => { mem.planningVerplaatsenFaalt = 'doorvoeren'; };
  const lezenMislukt = () => { mem.swapHerlezingFaalt = true; };

  it.each<[string, Record<string, any>, string, string, Rijders, Rijders, () => void, string, string, Error, Rijders?]>([
    // wat er gebeurt, de ruil, de beslissing, wat een ander net besliste, de planning ervoor en erna, wat er mislukt, wat er verplaatst was, de fout, en de Excel
    ['goedkeuren, en terugzetten mislukt', ruil(), 'approved', 'cancelled', VOOR, NA, terugzettenMislukt, 'doorgevoerd', '{"aangeboden":true,"terug":true}', PLANNING_WEG],
    ['een overname goedkeuren, en terugzetten mislukt', overname(), 'approved', 'cancelled', VOOR, ['4', '4'], terugzettenMislukt, 'doorgevoerd', '{"aangeboden":true,"terug":false}', PLANNING_WEG],
    ['annuleren, en opnieuw doorvoeren mislukt', ruil({ status: 'approved' }), 'cancelled', 'completed', NA, VOOR, doorvoerenMislukt, 'teruggedraaid', '{"aangeboden":true,"terug":true}', PLANNING_WEG],
    ['annuleren met dienst 12 al terug, en opnieuw doorvoeren mislukt', ruil({ status: 'approved' }), 'cancelled', 'completed', ['3', '3'], VOOR, doorvoerenMislukt, 'teruggedraaid', '{"aangeboden":false,"terug":true}', PLANNING_WEG],
    ['een ruil afwijzen die al in de planning stond, maar de Excel toont dienst 12 zelf bij B, en opnieuw doorvoeren mislukt', ruil(), 'rejected', 'approved', NA, ['4', '4'], doorvoerenMislukt, 'teruggedraaid', '{"aangeboden":false,"terug":true}', PLANNING_WEG, ['4', '4']],
    ['goedkeuren, en de echte stand is niet te lezen', ruil(), 'approved', 'cancelled', VOOR, NA, lezenMislukt, 'doorgevoerd', '{"aangeboden":true,"terug":true}', RUILEN_WEG],
  ])('%s: dat staat in het antwoord en in de twee logboeken', async (_wat, swap, naar, ander, voor, na, mislukt, richting, benen, fout, excel = VOOR) => {
    mem.swaps = [swap];
    zetExcel(excel);
    zetPlanning(voor);
    const logboek = volgLogboek();
    anderWasEerst(ander, mislukt);
    expect(await beslis(weg, naar)).toEqual(ANTWOORD());
    expect(wieRijdt()).toEqual(na);
    expect(mem.swaps).toEqual([{ ...swap, status: ander }]);
    expect(logboek()).toEqual([['error', LET_OP(`${richting}: ${benen}`), fout]]);
    expect(mem.activity).toEqual([REGEL(richting)]);
    expect([mem.pushesSent, mem.emailsSent]).toEqual([[], []]);
  });

  it('mislukt ook de regel in het activiteitenlog, dan blijft het antwoord hetzelfde', async () => {
    mem.swaps = [ruil()];
    const logboek = volgLogboek();
    const logWeg = new Error('activity_log: connection failure');
    await volgOpslag('logActivity', () => { throw logWeg; });
    anderWasEerst('cancelled', terugzettenMislukt);
    expect(await beslis(weg, 'approved')).toEqual(ANTWOORD());
    expect(logboek()).toEqual([
      ['error', LET_OP('doorgevoerd: {"aangeboden":true,"terug":true}'), PLANNING_WEG],
      ['error', 'Dienstruil s-d: ook de logregel over de niet rechtgezette planning mislukte.', logWeg],
    ]);
  });

  it('een erg lang dienstnummer staat er met zijn eerste dertig tekens', async () => {
    const lang = '1234567890-1234567890-1234567890';
    mem.swaps = [overname({ shiftLine: lang })];
    mem.planning = [{ id: 'sh-c', driverId: '3', date: DAG, line: lang }];
    const logboek = volgLogboek();
    anderWasEerst('cancelled', terugzettenMislukt);
    expect(await beslis(weg, 'approved')).toEqual(ANTWOORD('1234567890-1234567890-12345678'));
    expect(mem.activity).toEqual([REGEL('doorgevoerd', '1234567890-1234567890-12345678')]);
    expect(logboek()).toHaveLength(1);
  });

  it('was er niets verplaatst en is de echte stand niet te lezen, dan gaat het antwoord niet over de planning', async () => {
    mem.swaps = [ruil({ status: 'approved' })];
    zetPlanning(NA);
    const logboek = volgLogboek();
    anderWasEerst('cancelled', lezenMislukt);
    expect(await beslis(weg, 'completed')).toEqual(WEIGERING(weg, 'Deze ruil is intussen door iemand anders gewijzigd, de lijst is ververst.'));
    expect(wieRijdt()).toEqual(NA);
    expect(logboek()).toEqual([['error', 'Dienstruil s-d: de status na een gelijktijdige beslissing was niet te lezen.', RUILEN_WEG]]);
    expect(mem.activity).toEqual([]);
  });
});

describe.each(WEGEN)('%s: de planning wijst een ruil af die al in de planning staat', (weg) => {
  const D12 = 'dienst 12 op 08/07/2026';
  const D14 = 'terugruil 14 op 02/07/2026';
  const TERUG = '1 rij(en) teruggedraaid';
  const TOONT = 'de maandplanning (de Excel of een andere doorgevoerde ruil) toont';

  it.each<[string, Record<string, any>, Rijders, Rijders, string]>([
    // wat de Excel toont, de ruil, de Excel, de planning erna, de logregel
    ['een overname, in de Excel is dienst 12 nog van A', overname(), VOOR, ['3', '3'], `Planning teruggedraaid: ${D12}: ${TERUG}.`],
    ['een overname, in de Excel is dienst 12 zelf al van B', overname(), NA, NA, `Planning niet teruggedraaid: ${TOONT} ${D12} zelf al zo.`],
    ['een ruil, in de Excel staan de twee diensten nog zoals ervoor', ruil(), VOOR, VOOR, `Planning teruggedraaid: ${D12}: ${TERUG}; ${D14}: ${TERUG}.`],
    ['een ruil, in de Excel is dienst 12 zelf al van B', ruil(), ['4', '4'], ['4', '4'], `Planning teruggedraaid: ${D14}: ${TERUG}. Niet teruggedraaid: ${D12}, ${TOONT} dat zelf al zo.`],
    ['een ruil, in de Excel is dienst 14 zelf al van A', ruil(), ['3', '3'], ['3', '3'], `Planning teruggedraaid: ${D12}: ${TERUG}. Niet teruggedraaid: ${D14}, ${TOONT} dat zelf al zo.`],
    ['een ruil, in de Excel zijn de twee diensten zelf al gewisseld', ruil(), NA, NA, `Planning niet teruggedraaid: ${TOONT} ${D12} en ${D14} zelf al zo.`],
  ])('%s', async (_wat, swap, excel, na, regel) => {
    mem.swaps = [swap];
    zetExcel(excel);
    zetPlanning(NA);
    const logboek = volgLogboek();
    expect((await beslis(weg, 'rejected'))[0]).toBe(200);
    expect(wieRijdt()).toEqual(na);
    expect(mem.activity).toEqual([logregel('Dienstruil afgewezen', `Chauffeur A, dienstruil (accepted → rejected). ${regel}`)]);
    expect(logboek()).toEqual([]);
  });

  it.each<[string, Rijders, string]>([
    ['zoals ervoor', VOOR, `Planning teruggedraaid: LET OP: ${D12} niet gevonden in de planning, controleer handmatig; LET OP: ${D14} niet gevonden, controleer handmatig.`],
    ['met dienst 12 zelf al bij B', ['4', '4'], `Planning teruggedraaid: ${D14}: 0 rij(en) teruggedraaid. Niet teruggedraaid: ${D12}, ${TOONT} dat zelf al zo.`],
    ['met dienst 14 zelf al bij A', ['3', '3'], `Planning teruggedraaid: ${D12}: 0 rij(en) teruggedraaid. Niet teruggedraaid: ${D14}, ${TOONT} dat zelf al zo.`],
  ])('gingen de twee diensten net naar een derde, dan gaat er niets terug (de Excel %s)', async (_wat, excel, regel) => {
    mem.swaps = [ruil()];
    zetExcel(excel);
    zetPlanning(NA);
    await volgOpslag('revertSwapFromPlanning', () => zetPlanning(['5', '5']));
    expect((await beslis(weg, 'rejected'))[0]).toBe(200);
    expect(wieRijdt()).toEqual(['5', '5']);
    expect(mem.activity).toEqual([logregel('Dienstruil afgewezen', `Chauffeur A, dienstruil (accepted → rejected). ${regel}`)]);
  });

  it('werden de twee diensten net planningscodes, zonder rijen in de planning, dan zegt het log dat zonder waarschuwing', async () => {
    mem.swaps = [ruil()];
    mem.services = mem.services.filter((d) => !['12', '14'].includes(d.serviceNumber));
    mem.planningCodes = [{ code: '12', category: 'service' }, { code: '14', category: 'service' }];
    zetPlanning(NA);
    await volgOpslag('revertSwapFromPlanning', () => { mem.planning = []; });
    expect((await beslis(weg, 'rejected'))[0]).toBe(200);
    const OP_HET_BORD = 'code-dienst zonder rijen in de planning, op het bord teruggedraaid';
    expect(mem.activity).toEqual([logregel('Dienstruil afgewezen', `Chauffeur A, dienstruil (accepted → rejected). Planning teruggedraaid: ${D12}: ${OP_HET_BORD}; ${D14}: ${OP_HET_BORD}.`)]);
  });
});

describe.each(WEGEN)('%s: de planning beslist, en aan de diensten verandert er niets', (weg) => {
  it.each<[string, string, Rijders, string, string]>([
    ['een ruil afwijzen die niet in de planning staat', 'rejected', VOOR, 'Dienstruil afgewezen', '(accepted → rejected).'],
    // Zo werkt het vandaag: alleen wie afwijst, laat nakijken of de ruil al in de planning staat.
    ['een ruil annuleren die nog niet goedgekeurd is, maar al in de planning staat', 'cancelled', NA, 'Dienstruil geannuleerd', '(accepted → cancelled).'],
  ])('%s: het log zegt ook niets over de planning', async (_wat, naar, planning, actie, regel) => {
    mem.swaps = [ruil()];
    zetPlanning(planning);
    expect((await beslis(weg, naar))[0]).toBe(200);
    expect(wieRijdt()).toEqual(planning);
    expect(mem.activity).toEqual([logregel(actie, `Chauffeur A, dienstruil ${regel}`)]);
  });
});

describe.each(WEGEN)('%s: goedkeuren verplaatst dienst na dienst', (weg) => {
  const ALLEEN_12 = { aangeboden: true, terug: false };
  const ALLEEN_14 = { aangeboden: false, terug: true };
  const stappen = (aanroepen: any[][]) => aanroepen.map(([swap, benen]) => [swap.id, benen]);

  it('eerst dienst 12, daarna pas dienst 14', async () => {
    mem.swaps = [ruil()];
    const aanroepen = await volgOpslag('applySwapToPlanning');
    expect((await beslis(weg, 'approved'))[0]).toBe(200);
    expect(stappen(aanroepen)).toEqual([['s-d', ALLEEN_12], ['s-d', ALLEEN_14]]);
    expect(wieRijdt()).toEqual(NA);
  });

  it.each<[string, Record<string, any>]>([
    ['een overname', overname()],
    ['een ruil tegen een vrije dag', ruil({ returnCode: 'vrij' })],
  ])('%s: na dienst 12 is het klaar', async (_wat, swap) => {
    mem.swaps = [swap];
    const aanroepen = await volgOpslag('applySwapToPlanning');
    expect((await beslis(weg, 'approved'))[0]).toBe(200);
    expect(stappen(aanroepen)).toEqual([['s-d', ALLEEN_12]]);
    expect(wieRijdt()).toEqual(['4', '4']);
  });

  it('een aanvraag zonder dienst verplaatst niets, en dat staat in het log', async () => {
    mem.swaps = [zonderDienst()];
    const aanroepen = await volgOpslag('applySwapToPlanning');
    expect((await beslis(weg, 'approved'))[0]).toBe(200);
    expect(stappen(aanroepen)).toEqual([['s-d', ALLEEN_12]]);
    expect(wieRijdt()).toEqual(VOOR);
    expect(mem.activity).toEqual([logregel('Dienstruil goedgekeurd', 'Chauffeur A, dienstruil (accepted → approved). Planning NIET automatisch bijgewerkt (aanvraag zonder dienst-info), pas de planning handmatig aan.')]);
  });

  it('is dienst 14 een planningscode, zonder rijen in de planning, dan zegt het log dat zonder waarschuwing', async () => {
    mem.swaps = [ruil()];
    mem.services = mem.services.filter((d) => d.serviceNumber !== '14');
    mem.planningCodes = [{ code: '14', category: 'service' }];
    mem.planning = mem.planning.filter((rij) => rij.line !== '14');
    expect((await beslis(weg, 'approved'))[0]).toBe(200);
    expect(wieRijdt()).toEqual(['4']);
    expect(mem.activity).toEqual([logregel('Dienstruil goedgekeurd', 'Chauffeur A, dienstruil (accepted → approved). Planning doorgevoerd: dienst 12 op 08/07/2026: 1 rij(en) doorgevoerd; terugruil 14 op 02/07/2026: code-dienst zonder rijen in de planning, op het bord doorgevoerd.')]);
  });

  it('ging dienst 12 net naar een derde, dan blijft dienst 14 staan en gaat de goedkeuring niet door', async () => {
    mem.swaps = [ruil()];
    const aanroepen = await volgOpslag('applySwapToPlanning', () => zetPlanning(['5', '4']));
    expect(await beslis(weg, 'approved')).toEqual(WEIGERING(weg, 'De planning is intussen gewijzigd, de dienst staat niet meer op naam van de aanvrager. Vernieuw de pagina en beoordeel opnieuw.'));
    expect(stappen(aanroepen)).toEqual([['s-d', ALLEEN_12]]);
    expect(wieRijdt()).toEqual(['5', '4']);
    expect([mem.swaps, mem.activity]).toEqual([[ruil()], []]);
  });
});

describe.each(WEGEN)('%s: de planning keurt een ruil goed die al in de planning staat', (weg) => {
  it('er verhuist niets, het log zegt dat de ruil er al stond, en melding en mail zeggen wie er rijdt', async () => {
    mem.swaps = [ruil()];
    zetPlanning(NA);
    const aanroepen = await volgOpslag('applySwapToPlanning');
    expect((await beslis(weg, 'approved'))[0]).toBe(200);
    expect([aanroepen, wieRijdt()]).toEqual([[], NA]);
    expect(mem.activity).toEqual([logregel('Dienstruil goedgekeurd', 'Chauffeur A, dienstruil (accepted → approved). wissel stond al in de planning (herstel na een eerdere halve doorvoer)')]);
    for (const [id, adres, zin] of [
      ['3', 'a@vhb.be', 'Goedgekeurd: je rijdt dienst 14 op do 02/07, Chauffeur B rijdt dienst 12 op wo 08/07.'],
      ['4', 'b@vhb.be', 'Goedgekeurd: je rijdt dienst 12 op wo 08/07, Chauffeur A rijdt dienst 14 op do 02/07.'],
    ]) {
      expect(mem.pushesSent.filter((p) => p.userIds.includes(id)).map((p) => p.payload.body)).toEqual([zin]);
      expect(mem.emailsSent.filter((m) => m.to.includes(adres)).map((m) => m.text?.includes(zin))).toEqual([true]);
    }
  });
});

describe.each(WEGEN)('%s: de planning annuleert een goedgekeurde ruil', (weg) => {
  it('is dienst 14 een planningscode, zonder rijen in de planning, dan gaat dienst 12 terug en zegt het log dat zonder waarschuwing', async () => {
    mem.swaps = [ruil({ status: 'approved' })];
    mem.services = mem.services.filter((d) => d.serviceNumber !== '14');
    mem.planningCodes = [{ code: '14', category: 'service' }];
    zetPlanning(NA);
    mem.planning = mem.planning.filter((rij) => rij.line !== '14');
    expect((await beslis(weg, 'cancelled'))[0]).toBe(200);
    expect(wieRijdt()).toEqual(['3']);
    expect(mem.activity).toEqual([logregel('Dienstruil geannuleerd', 'Chauffeur A, dienstruil (approved → cancelled). Planning teruggedraaid: dienst 12 op 08/07/2026: 1 rij(en) teruggedraaid; terugruil 14 op 02/07/2026: code-dienst zonder rijen in de planning, op het bord teruggedraaid.')]);
  });
});

describe.each(WEGEN)('%s: valt de database weg tijdens het verplaatsen, dan is er niets beslist', (weg) => {
  const FOUT = weg === 'PATCH' ? 'Beslissing opslaan is mislukt' : 'Dienstruil opslaan is mislukt.';
  const DATABASE_WEG = new Error('connection failure');

  it.each<[string, Record<string, any>, string, Rijders, Rijders, string, number, Rijders]>([
    // wat er mislukt, de ruil, de beslissing, de Excel, de planning ervoor, de functie en de hoeveelste keer, en de planning erna
    ['goedkeuren, dienst 12 verplaatsen', ruil(), 'approved', VOOR, VOOR, 'applySwapToPlanning', 1, VOOR],
    ['goedkeuren, dienst 14 verplaatsen, en dienst 12 is dan al verhuisd', ruil(), 'approved', VOOR, VOOR, 'applySwapToPlanning', 2, ['4', '4']],
    ['annuleren, allebei de diensten terugzetten', ruil({ status: 'approved' }), 'cancelled', VOOR, NA, 'revertSwapFromPlanning', 1, NA],
    ['een ruil afwijzen die al in de planning staat, de tweede dag in de Excel lezen', ruil(), 'rejected', VOOR, NA, 'getPlanningMatrixRows', 2, NA],
    ['een ruil afwijzen die al in de planning staat, allebei de diensten terugzetten', ruil(), 'rejected', VOOR, NA, 'revertSwapFromPlanning', 1, NA],
    ['een ruil afwijzen die al in de planning staat, alleen dienst 14 terugzetten', ruil(), 'rejected', ['4', '4'], NA, 'revertSwapFromPlanning', 1, NA],
  ])('%s', async (_wat, swap, naar, excel, voor, functie, welke, na) => {
    mem.swaps = [swap];
    zetExcel(excel);
    zetPlanning(voor);
    const logboek = volgLogboek();
    const aanroepen: any[][] = await volgOpslag(functie, () => { if (aanroepen.length === welke) throw DATABASE_WEG; });
    expect(await beslis(weg, naar)).toEqual([500, { error: FOUT }]);
    expect([aanroepen.length, wieRijdt(), mem.swaps]).toEqual([welke, na, [swap]]);
    expect(logboek()).toEqual([['error', FOUT, DATABASE_WEG]]);
    expect([mem.activity, mem.pushesSent, mem.emailsSent]).toEqual([[], [], []]);
  });
});

describe('POST: een beheerder keurt een open aanvraag goed die al in de planning staat', () => {
  /** Wat elke chauffeur te lezen krijgt. */
  const berichten = () => Object.fromEntries(mem.pushesSent.flatMap((p) => p.userIds.map((id) => [id, p.payload.body])));
  const NEUTRAAL = 'De planning keurde de ruil van wo 08/07 (dienst 12) goed. Bekijk je rooster.';

  it.each<[string, Record<string, any>, Record<string, unknown>, Record<string, string>]>([
    ['zonder iets te wijzigen', ruil(), {}, {
      3: 'Goedgekeurd: je rijdt dienst 14 op do 02/07, Chauffeur B rijdt dienst 12 op wo 08/07.',
      4: 'Goedgekeurd: je rijdt dienst 12 op wo 08/07, Chauffeur A rijdt dienst 14 op do 02/07.',
    }],
    ['een overname, met een lege in plaats van een ontbrekende terugdienst', overname(), { returnDate: '', returnCode: null }, {
      3: 'Goedgekeurd: Chauffeur B rijdt dienst 12 op wo 08/07.',
      4: 'Goedgekeurd: je rijdt dienst 12 op wo 08/07.',
    }],
    ['met een andere aanvrager', ruil(), { requesterId: '5' }, { 3: NEUTRAAL, 4: NEUTRAAL }],
    ['met een andere collega', ruil(), { targetDriverId: '5' }, { 3: NEUTRAAL, 4: NEUTRAAL }],
    ['met een andere terugdag', ruil(), { returnDate: '2026-07-03' }, { 3: NEUTRAAL, 4: NEUTRAAL }],
    ['met een andere terugdienst', ruil(), { returnCode: '15' }, { 3: NEUTRAAL, 4: NEUTRAAL }],
  ])('%s: de melding zegt alleen wie er rijdt als de planning dat toont', async (_wat, swap, velden, verwacht) => {
    mem.swaps = [{ ...swap, status: 'pending' }];
    zetPlanning(NA);
    expect((await beslis('POST', 'approved', velden, 'tok-admin'))[0]).toBe(200);
    expect(berichten()).toEqual(verwacht);
    expect(wieRijdt()).toEqual(NA);
    expect(mem.swaps).toEqual([expect.objectContaining({ ...velden, status: 'approved' })]);
  });
});

describe('POST: een beheerder wijzigt een open aanvraag in dezelfde beslissing', () => {
  it('afwijzen met een andere terugdienst, de ruil staat al in de planning: terug gaat wat de nieuwe versie zegt', async () => {
    mem.swaps = [ruil({ status: 'pending' })];
    zetPlanning(NA);
    expect((await beslis('POST', 'rejected', { returnCode: '15' }, 'tok-admin'))[0]).toBe(200);
    expect(wieRijdt()).toEqual(['3', '3']);
    expect(mem.activity.map((a) => a.message)).toEqual(['Chauffeur A, dienstruil (pending → rejected). Planning teruggedraaid: dienst 12 op 08/07/2026: 1 rij(en) teruggedraaid; LET OP: terugruil 15 op 02/07/2026 niet gevonden, controleer handmatig.']);
  });

  it('goedkeuren met een andere collega, en iemand anders was eerst: de dienst gaat bij die collega weer weg', async () => {
    mem.swaps = [overname({ status: 'pending' })];
    const ogenblik = anderWasEerst('cancelled');
    expect(await beslis('POST', 'approved', { targetDriverId: '5' }, 'tok-admin')).toEqual(INTUSSEN('cancelled'));
    expect([ogenblik.planning, wieRijdt()]).toEqual([['5', '4'], VOOR]);
  });
});

describe('POST: twee beslissingen in dezelfde lijst', () => {
  /** Nog een ruil: A geeft ook dienst 15 van 10 juli aan B, en daar komt niets voor terug. */
  const tweede = (velden: Record<string, unknown> = {}) => overname({ id: 's-e', shiftId: 'sh-e', shiftDate: '2026-07-10', shiftLine: '15', ...velden });
  const zetBeide = (velden: Record<string, unknown>, dienst15: string) => {
    mem.swaps = [ruil(), tweede(velden)];
    mem.planning.push({ id: 'sh-e', driverId: dienst15, date: '2026-07-10', line: '15' });
  };
  const beslisBeide = async (eerst: string, dan: string) => {
    const res = await api('POST', '/api/swaps', { token: 'tok-planner', body: mem.swaps.map((s, i) => ({ ...s, status: [eerst, dan][i] })) });
    return [res.status, res.json];
  };
  const standen = () => mem.swaps.map((s) => s.status);

  it('komt de eerste te laat, dan gebeurt er met de tweede niets', async () => {
    zetBeide({}, '3');
    mem.voorSwapStatusWissel = () => { mem.swaps[0].status = 'cancelled'; };
    expect(await beslisBeide('approved', 'approved')).toEqual(INTUSSEN('cancelled'));
    expect([wieRijdt(), standen(), mem.activity]).toEqual([['3', '4', '3'], ['cancelled', 'accepted'], []]);
  });

  it('gaat de eerste niet door omdat dienst 12 net naar een derde ging, dan gebeurt er met de tweede niets', async () => {
    zetBeide({}, '3');
    await volgOpslag('applySwapToPlanning', () => { mem.planning[0].driverId = '5'; });
    expect((await beslisBeide('approved', 'approved'))[0]).toBe(409);
    expect([wieRijdt(), standen(), mem.activity]).toEqual([['5', '4', '3'], ['accepted', 'accepted'], []]);
  });

  it('komt alleen de tweede te laat, dan gaat er niets terug van wat de eerste verplaatste', async () => {
    zetBeide({ status: 'approved' }, '4');
    const logboek = volgLogboek();
    mem.voorSwapStatusWissel = () => { mem.voorSwapStatusWissel = () => { mem.swaps[1].status = 'cancelled'; }; };
    expect(await beslisBeide('approved', 'completed')).toEqual(INTUSSEN('cancelled'));
    expect([wieRijdt(), standen()]).toEqual([['4', '3', '4'], ['approved', 'cancelled']]);
    expect(mem.activity.map((a) => [a.entityId, a.action])).toEqual([['s-d', 'Dienstruil goedgekeurd']]);
    expect(logboek()).toEqual([]);
  });

  it('komt een beslissing te laat, dan komt er in dezelfde lijst ook geen aanvraag bij en gaat er geen weg', async () => {
    zetBeide({ status: 'pending' }, '3');
    mem.planning.push({ id: 'sh-f', driverId: '3', date: '2026-07-13', line: '11' });
    mem.planningMatrix.push({ id: 'm-3', source_date: '2026-07-13', day_type: 'week', assignments: { 'Chauffeur A': '11', 'Chauffeur B': 'vrij' }, raw_row: '' });
    mem.voorSwapStatusWissel = () => { mem.swaps[0].status = 'cancelled'; };
    const erbij = tweede({ id: 's-f', shiftId: 'sh-f', status: 'pending', shiftDate: '2026-07-13', shiftLine: '11' });
    const res = await api('POST', '/api/swaps', { token: 'tok-planner', body: [{ ...mem.swaps[0], status: 'approved' }, erbij] });
    expect([res.status, res.json]).toEqual(INTUSSEN('cancelled'));
    expect(mem.swaps.map((s) => [s.id, s.status])).toEqual([['s-d', 'cancelled'], ['s-e', 'pending']]);
    expect([mem.activity, mem.pushesSent, mem.emailsSent]).toEqual([[], [], []]);
  });

  it('een goedkeuring, en een afwijzing van een ruil die al in de planning staat: het dienstoverzicht wordt maar één keer gelezen', async () => {
    zetBeide({}, '4');
    expect((await beslisBeide('approved', 'rejected'))[0]).toBe(200);
    expect([wieRijdt(), standen()]).toEqual([['4', '3', '3'], ['approved', 'rejected']]);
    expect(mem.servicesLezingen).toBe(1);
  });

  it('het bord toont de ruilen zoals ze bewaard stonden, ook als de tweede ruil in dezelfde lijst geannuleerd wordt', async () => {
    // Dienst 12 staat bij B door die tweede, goedgekeurde ruil. De Excel toont nog hoe het ervoor was.
    mem.swaps = [ruil(), tweede({ status: 'approved', shiftId: 'sh-c', shiftDate: DAG, shiftLine: '12' })];
    zetPlanning(NA);
    expect((await beslisBeide('rejected', 'cancelled'))[0]).toBe(200);
    expect(wieRijdt()).toEqual(VOOR);
    expect(mem.activity.map((a) => a.message)).toEqual([
      'Chauffeur A, dienstruil (accepted → rejected). Planning teruggedraaid: terugruil 14 op 02/07/2026: 1 rij(en) teruggedraaid. Niet teruggedraaid: dienst 12 op 08/07/2026, de maandplanning (de Excel of een andere doorgevoerde ruil) toont dat zelf al zo.',
      'Chauffeur A, dienstruil (approved → cancelled). Planning teruggedraaid: dienst 12 op 08/07/2026: 1 rij(en) teruggedraaid.',
    ]);
  });
});
