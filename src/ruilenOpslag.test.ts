// @vitest-environment node
/**
 * Wat er van de dienstruilen gelezen en bewaard wordt (32C), met de echte
 * opslag en alleen de database vervangen. Elke vraag staat er volledig: een
 * filter, een volgorde of een kolom die wegvalt geeft geen fout, er staan dan
 * gewoon andere ruilen op het scherm. De statuswissel en de doorvoer per been
 * staan in storageRuilBeslissing, het opnieuw toepassen bij een import in
 * swapCarry, en het venster en het archief ook op een echte database in
 * dbtests/ruil.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Stap = [string, ...unknown[]];
const db = vi.hoisted(() => ({
  vragen: [] as Array<Array<[string, ...unknown[]]>>,
  /** Per vraag een eigen antwoord; zonder is het antwoord een lege lijst. */
  antwoord: null as null | ((vraag: Array<[string, ...unknown[]]>) => unknown),
}));

vi.mock('../api/_lib/db.js', () => {
  const keten = (vraag: Stap[]): any => new Proxy({}, {
    get: (_t, naam: string) => {
      if (naam === 'then') return (ok: (v: unknown) => void) => ok(db.antwoord?.(vraag) ?? { data: [], error: null, count: null });
      return (...args: unknown[]) => { vraag.push([naam, ...args]); return keten(vraag); };
    },
  });
  const from = (tabel: string) => { const vraag: Stap[] = [['from', tabel]]; db.vragen.push(vraag); return keten(vraag); };
  return { db: { from }, supabase: null, supabaseAdmin: null };
});

const {
  applySwapToPlanning, getSwapsArchief, getSwapsByIds, getSwapsOpDienstdag, getSwapsVenster, markSwapTargetSeen,
  revertSwapFromPlanning, saveSwapsData, swapHasReturnShift, swapToestandInPlanning,
} = await import('../api/_lib/storage.js');

const GRENS = '2026-03-01';
const WEG = { code: '08006', message: 'verbinding weg' };
const rij = (id: string) => ({
  id, shiftid: 'sh-1', requesterid: '3', targetdriverid: '4', status: 'approved', createdat: '2026-06-01T08:00:00.000Z', reason: 'Tandarts',
  decidedat: '2026-06-02T09:00:00.000Z', return_date: '2026-07-09', return_code: '2502', swap_type: 'ruil', shift_date: '2026-07-08', shift_line: '2501',
  target_seen_at: '2026-06-03T07:15:00.000Z',
});
const ruil = (id: string) => ({
  id, shiftId: 'sh-1', requesterId: '3', targetDriverId: '4', status: 'approved', createdAt: '2026-06-01T08:00:00.000Z', reason: 'Tandarts',
  decidedAt: '2026-06-02T09:00:00.000Z', returnDate: '2026-07-09', returnCode: '2502', swapType: 'ruil' as const, shiftDate: '2026-07-08', shiftLine: '2501',
  targetSeenAt: '2026-06-03T07:15:00.000Z',
});
const RUIL = ruil('r-1');
const OVERNAME = { ...RUIL, swapType: 'overname' as const };
const geeft = (...rijen: unknown[]) => { db.antwoord = () => ({ data: rijen, error: null, count: null }); };
const faalt = () => { db.antwoord = () => ({ data: null, error: WEG, count: null }); };
const heeft = (vraag: Stap[], naam: string) => vraag.some(([stap]) => stap === naam);

beforeEach(() => { db.vragen = []; db.antwoord = null; });

describe('het venster en het archief', () => {
  const VOORBIJ = [
    'or(status.is.null,status.not.in.(pending,accepted,approved))',
    ...['createdat', 'decidedat', 'shift_date', 'return_date'].map((kolom) => `or(${kolom}.is.null,${kolom}.lt."${GRENS}")`),
  ];
  const archief = (...extra: string[]) => ['or', `and(${[...VOORBIJ, ...extra].join(',')})`];
  const JONGSTE_EERST = [['order', 'decidedat', { ascending: false, nullsFirst: false }], ['order', 'createdat', { ascending: false }], ['order', 'id', { ascending: false }]];

  it('het venster: wat open staat of vanaf de grens iets raakt, op nummer, en een fout gaat door', async () => {
    geeft(rij('r-1'), rij('r-2'));
    expect(await getSwapsVenster(GRENS)).toStrictEqual([ruil('r-1'), ruil('r-2')]);
    expect(db.vragen).toEqual([[
      ['from', 'swaps'], ['select', '*', { count: 'exact' }],
      ['or', `status.in.(pending,accepted,approved),createdat.gte."${GRENS}",decidedat.gte."${GRENS}",shift_date.gte."${GRENS}",return_date.gte."${GRENS}"`],
      ['order', 'id', { ascending: true }], ['range', 0, 999],
    ]]);
    faalt();
    await expect(getSwapsVenster(GRENS)).rejects.toMatchObject(WEG);
  });

  it('het archief: precies de rest, het jongste beslismoment eerst, met het totaal erbij', async () => {
    db.antwoord = () => ({ data: [rij('r-1')], error: null, count: 37 });
    expect(await getSwapsArchief({ grens: GRENS, vanaf: 20, aantal: 10 })).toStrictEqual({ ruilen: [ruil('r-1')], totaal: 37 });
    expect(db.vragen).toEqual([[['from', 'swaps'], ['select', '*', { count: 'exact' }], archief(), ...JONGSTE_EERST, ['range', 20, 29]]]);
  });

  it('het archief van één persoon, en dat van één aanvrager vanaf een dag', async () => {
    await getSwapsArchief({ grens: GRENS, vanaf: 0, aantal: 10, persoonId: '3' });
    await getSwapsArchief({ grens: GRENS, vanaf: 0, aantal: 10, aanvragerId: '3', sinds: '2026-01-01' });
    expect(db.vragen.map((vraag) => vraag.filter(([naam]) => ['or', 'eq', 'gte'].includes(naam)))).toEqual([
      [archief('or(requesterid.eq."3",targetdriverid.eq."3")')],
      [archief(), ['eq', 'requesterid', '3'], ['gte', 'createdat', '2026-01-01']],
    ]);
  });

  it('een pagina voorbij het einde is leeg met het echte totaal, elke andere fout gaat door', async () => {
    const pagina = { grens: GRENS, vanaf: 50, aantal: 10, aanvragerId: '3' };
    const voorbij = (telling: unknown) => { db.antwoord = (vraag) => (heeft(vraag, 'range') ? { data: null, error: { code: 'PGRST103' }, count: null } : telling); };
    voorbij({ data: null, error: null, count: 3 });
    expect(await getSwapsArchief(pagina)).toEqual({ ruilen: [], totaal: 3 });
    expect(db.vragen[1]).toEqual([['from', 'swaps'], ['select', 'id', { count: 'exact', head: true }], archief(), ['eq', 'requesterid', '3']]);
    voorbij({ data: null, error: WEG, count: null });
    await expect(getSwapsArchief(pagina)).rejects.toMatchObject(WEG);
    faalt();
    await expect(getSwapsArchief(pagina)).rejects.toMatchObject(WEG);
  });
});

describe('ruilen op dienstdatum en op nummer', () => {
  it('op dienstdatum: van en tot zijn allebei inbegrepen, per dag en dan op nummer', async () => {
    geeft(rij('r-1'));
    expect(await getSwapsOpDienstdag('2026-07-01', '2026-07-31')).toStrictEqual([ruil('r-1')]);
    expect(db.vragen).toEqual([[
      ['from', 'swaps'], ['select', '*'], ['gte', 'shift_date', '2026-07-01'], ['lte', 'shift_date', '2026-07-31'],
      ['order', 'shift_date', { ascending: true }], ['order', 'id', { ascending: true }], ['range', 0, 999],
    ]]);
  });

  it('op nummer: elk nummer één keer, per honderd, en zonder nummers geen vraag', async () => {
    geeft(rij('r-7'));
    expect(await getSwapsByIds(['r-7', 'r-8', 'r-7', ''])).toStrictEqual([ruil('r-7')]);
    expect(db.vragen).toEqual([[['from', 'swaps'], ['select', '*'], ['in', 'id', ['r-7', 'r-8']], ['range', 0, 999]]]);
    db.vragen = [];
    await getSwapsByIds(Array.from({ length: 250 }, (_, i) => `r-${i}`));
    expect(db.vragen.map((vraag) => (vraag.find(([naam]) => naam === 'in')?.[2] as string[]).length)).toEqual([100, 100, 50]);
    db.vragen = [];
    expect(await getSwapsByIds([''])).toEqual([]);
    expect(db.vragen).toEqual([]);
  });
});

describe('ruilen bewaren', () => {
  it('schrijft elke kolom en verwijdert daarna wat gevraagd is, bij een chauffeur alleen wat nog wacht', async () => {
    await saveSwapsData([ruil('r-1')], ['r-2', 'r-3']);
    expect(db.vragen).toEqual([
      [['from', 'swaps'], ['upsert', [rij('r-1')]]],
      [['from', 'swaps'], ['delete'], ['in', 'id', ['r-2', 'r-3']]],
    ]);
    db.vragen = [];
    await saveSwapsData([], ['r-2'], { alleenPending: true });
    expect(db.vragen).toEqual([[['from', 'swaps'], ['delete'], ['in', 'id', ['r-2']], ['eq', 'status', 'pending']]]);
  });

  it('verwijdert niets als het schrijven mislukt', async () => {
    faalt();
    await expect(saveSwapsData([ruil('r-1')], ['r-2'])).rejects.toMatchObject(WEG);
    expect(db.vragen).toEqual([[['from', 'swaps'], ['upsert', [rij('r-1')]]]]);
  });

  it('gezien door de nieuwe rijder: één kolom van één ruil, en een fout gaat door', async () => {
    await markSwapTargetSeen('r-1', '2026-06-03T07:15:00.000Z');
    expect(db.vragen).toEqual([[['from', 'swaps'], ['update', { target_seen_at: '2026-06-03T07:15:00.000Z' }], ['eq', 'id', 'r-1']]]);
    faalt();
    await expect(markSwapTargetSeen('r-1', '2026-06-03T07:15:00.000Z')).rejects.toMatchObject(WEG);
  });
});

describe('staat de wissel al in de planning', () => {
  const VRAAG_AANGEBODEN = [['from', 'planning'], ['select', 'driverId'], ['eq', 'date', '2026-07-08'], ['eq', 'line', '2501']];
  const VRAAG_TERUG = [['from', 'planning'], ['select', 'driverId'], ['eq', 'date', '2026-07-09'], ['eq', 'line', '2502']];
  /** Bij wie de aangeboden dienst staat, en bij wie de terugdienst. */
  const staat = (aangeboden: string[], terug: string[]) => {
    db.antwoord = (vraag) => ({ data: (JSON.stringify(vraag) === JSON.stringify(VRAAG_AANGEBODEN) ? aangeboden : terug).map((driverId) => ({ driverId })), error: null });
  };

  it.each([
    ['nog bij de aanvrager', ['3'], ['4'], 'niet_doorgevoerd'],
    ['een deel bij de aanvrager en een deel bij de collega', ['3', '4'], ['3'], 'deels'],
    ['een deel bij de aanvrager en een deel bij iemand anders', ['3', '5'], ['3'], 'niet_doorgevoerd'],
    ['beide verhuisd', ['4'], ['3'], 'doorgevoerd'],
    ['alleen de aangeboden dienst verhuisd', ['4'], ['4'], 'onbekend'],
    ['de aangeboden dienst bij iemand anders', ['5'], ['3'], 'onbekend'],
    ['de aangeboden dienst bij niemand', [], ['3'], 'onbekend'],
  ])('een ruil van twee diensten, %s', async (_naam, aangeboden, terug, stand) => {
    staat(aangeboden, terug);
    expect(await swapToestandInPlanning(RUIL)).toBe(stand);
    expect(db.vragen).toEqual(aangeboden.join() === '4' ? [VRAAG_AANGEBODEN, VRAAG_TERUG] : [VRAAG_AANGEBODEN]);
  });

  it('zonder terugdienst telt alleen de aangeboden dienst', async () => {
    for (const zonder of [OVERNAME, { ...RUIL, returnCode: 'Vrij' }, { ...RUIL, returnDate: undefined }, { ...RUIL, returnCode: undefined }]) {
      db.vragen = [];
      staat(['4'], []);
      expect(swapHasReturnShift(zonder)).toBe(false);
      expect(await swapToestandInPlanning(zonder)).toBe('doorgevoerd');
      expect(db.vragen).toEqual([VRAAG_AANGEBODEN]);
    }
    expect(swapHasReturnShift(RUIL)).toBe(true);
  });

  it('een ruil zonder dag, dienst of collega raakt de planning niet', async () => {
    for (const onvolledig of [{ ...RUIL, shiftDate: undefined }, { ...RUIL, shiftLine: undefined }, { ...RUIL, targetDriverId: undefined }]) {
      expect(await swapToestandInPlanning(onvolledig)).toBe('onbekend');
      expect(await applySwapToPlanning(onvolledig)).toBeNull();
      expect(await revertSwapFromPlanning(onvolledig)).toBeNull();
    }
    expect(db.vragen).toEqual([]);
  });

  it('een fout gaat door, bij de aangeboden dienst en bij de terugdienst', async () => {
    faalt();
    await expect(swapToestandInPlanning(RUIL)).rejects.toMatchObject(WEG);
    db.antwoord = (vraag) => (JSON.stringify(vraag) === JSON.stringify(VRAAG_TERUG) ? { data: null, error: WEG } : { data: [{ driverId: '4' }], error: null });
    await expect(swapToestandInPlanning(RUIL)).rejects.toMatchObject(WEG);
  });
});
