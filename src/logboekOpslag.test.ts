// @vitest-environment node
/**
 * Wat het logboek aan de database vraagt en erin schrijft (32B), met de echte
 * opslag en alleen de database vervangen. Elke vraag staat er volledig: een
 * filter of een volgorde die wegvalt geeft geen fout, er staan dan gewoon
 * andere regels op het scherm. De cijfers van het weekoverzicht en de namen
 * die een object al kent, staan in weekcijfersOpslag en storageRuilVerloop.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  getActivityLog, getEntityHistory, getLatestAuthEventAt, getLoginActivity, getRecentLogins,
  getSwapDoorvoerRegels, getSwapHistories, getSwapVerloopRegels, logActivity,
} = await import('../api/_lib/storage.js');

const VANAF = '2026-06-08T10:00:00.000Z';
const WEG = { code: '08006', message: 'verbinding weg' };
const rij = (id: string, extra: Record<string, unknown> = {}) => ({
  id, created_at: '2026-06-09T08:00:00+00:00', actor_name: 'Pieter Planner', actor_role: 'planner', category: 'swaps', action: 'Dienstruil goedgekeurd',
  details: 'Ruil doorgevoerd', entity_type: 'swap', entity_id: 'r-1', ...extra,
});
const omgezet = (id: string, extra: Record<string, unknown> = {}) => ({
  id, createdAt: '2026-06-09T08:00:00+00:00', actorName: 'Pieter Planner', actorRole: 'planner', category: 'swaps', action: 'Dienstruil goedgekeurd',
  details: 'Ruil doorgevoerd', entityType: 'swap', entityId: 'r-1', ...extra,
});
const geeft = (...rijen: unknown[]) => { db.antwoord = () => ({ data: rijen, error: null, count: null }); };
const faalt = () => { db.antwoord = () => ({ data: null, error: WEG, count: null }); };
const ids = (n: number) => Array.from({ length: n }, (_, i) => `r-${i}`);
/** De stukken waarin een lijst id's gevraagd werd. */
const stukken = () => db.vragen.map((vraag) => (vraag.find(([naam, kolom]) => naam === 'in' && kolom === 'entity_id')?.[2] as string[]).length);

beforeEach(() => { db.vragen = []; db.antwoord = null; });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('het logboek van het scherm Activiteit', () => {
  it('vraagt de jongste honderd, zonder aanmeldingen en zonder bekeken ruilen, en zet elke kolom om', async () => {
    geeft(rij('l-1'), rij('l-2', { entity_type: null, entity_id: null }));
    expect(await getActivityLog()).toStrictEqual([omgezet('l-1'), omgezet('l-2', { entityType: null, entityId: null })]);
    expect(db.vragen).toEqual([[
      ['from', 'activity_log'], ['select', '*'], ['or', 'category.neq.auth,and(action.neq.Aangemeld,action.neq.Actief)'], ['neq', 'action', 'Dienstruil bekeken'],
      ['order', 'created_at', { ascending: false }], ['order', 'id', { ascending: false }], ['range', 0, 99],
    ]]);
  });

  it('leest met een begin en een grens verder per duizend, en de back-up krijgt ook de bekeken ruilen', async () => {
    db.antwoord = (vraag) => ({ data: vraag.some(([naam, van]) => naam === 'range' && van === 0) ? Array.from({ length: 1000 }, (_, i) => rij(`a-${i}`)) : [rij('b-0')], error: null, count: null });
    expect((await getActivityLog({ sinceIso: VANAF, max: 1500, metRuilBekeken: true })).map((r) => r.id).slice(998)).toEqual(['a-998', 'a-999', 'b-0']);
    const vraag = (van: number, tot: number) => [
      ['from', 'activity_log'], ['select', '*'], ['or', 'category.neq.auth,and(action.neq.Aangemeld,action.neq.Actief)'],
      ['order', 'created_at', { ascending: false }], ['order', 'id', { ascending: false }], ['range', van, tot], ['gte', 'created_at', VANAF],
    ];
    expect(db.vragen).toEqual([vraag(0, 999), vraag(1000, 1499)]);
  });

  it('geeft een fout door', async () => {
    faalt();
    await expect(getActivityLog()).rejects.toMatchObject(WEG);
  });
});

describe('de aanmeldingen', () => {
  const AANMELDING = [['eq', 'category', 'auth'], ['in', 'action', ['Aangemeld', 'Actief']]];

  it('sinds een moment: elke aanmelding en elk sessieherstel, de jongste eerst, en een fout gaat door', async () => {
    geeft(rij('l-1', { category: 'auth', action: 'Actief', entity_type: 'user', entity_id: '3' }));
    expect(await getLoginActivity(VANAF, 50)).toStrictEqual([omgezet('l-1', { category: 'auth', action: 'Actief', entityType: 'user', entityId: '3' })]);
    expect(db.vragen).toEqual([[
      ['from', 'activity_log'], ['select', '*'], ...AANMELDING, ['gte', 'created_at', VANAF], ['order', 'created_at', { ascending: false }], ['range', 0, 49],
    ]]);
    faalt();
    await expect(getLoginActivity(VANAF)).rejects.toMatchObject(WEG);
  });

  it('van één gebruiker: de laatste acht, en een storing geeft een lege lijst', async () => {
    geeft({ created_at: '2026-06-09T08:00:00+00:00', action: 'Aangemeld' }, { created_at: '2026-06-08T08:00:00+00:00', action: 'Actief' });
    expect(await getRecentLogins('3')).toEqual([{ at: '2026-06-09T08:00:00+00:00', action: 'Aangemeld' }, { at: '2026-06-08T08:00:00+00:00', action: 'Actief' }]);
    expect(db.vragen).toEqual([[
      ['from', 'activity_log'], ['select', 'created_at, action'], ...AANMELDING, ['eq', 'entity_type', 'user'], ['eq', 'entity_id', '3'],
      ['order', 'created_at', { ascending: false }], ['limit', 8],
    ]]);
    faalt();
    expect(await getRecentLogins('3')).toEqual([]);
  });

  it('de allerlaatste van één gebruiker, en niets zonder aanmelding of bij een storing', async () => {
    geeft({ created_at: '2026-06-09T08:00:00+00:00' });
    expect(await getLatestAuthEventAt('3')).toBe('2026-06-09T08:00:00+00:00');
    expect(db.vragen).toEqual([[
      ['from', 'activity_log'], ['select', 'created_at'], ...AANMELDING, ['eq', 'entity_type', 'user'], ['eq', 'entity_id', '3'],
      ['order', 'created_at', { ascending: false }], ['limit', 1],
    ]]);
    geeft();
    expect(await getLatestAuthEventAt('3')).toBeNull();
    faalt();
    expect(await getLatestAuthEventAt('3')).toBeNull();
  });
});

describe('de geschiedenis van één onderwerp', () => {
  it('laatste tweehonderd wijzigingen, zonder aanmeldingen en zonder bekeken ruilen, en een fout gaat door', async () => {
    geeft(rij('l-1', { entity_type: 'user', entity_id: '3' }));
    expect(await getEntityHistory('user', '3')).toStrictEqual([omgezet('l-1', { entityType: 'user', entityId: '3' })]);
    expect(db.vragen).toEqual([[
      ['from', 'activity_log'], ['select', '*'], ['eq', 'entity_type', 'user'], ['eq', 'entity_id', '3'], ['not', 'action', 'in', '("Aangemeld","Dienstruil bekeken")'],
      ['order', 'created_at', { ascending: false }], ['limit', 200],
    ]]);
    faalt();
    await expect(getEntityHistory('user', '3')).rejects.toMatchObject(WEG);
  });
});

describe('een regel in het logboek schrijven', () => {
  const verzoek = (appUser: unknown) => ({ appUser }) as any;

  it('met wie het deed, wat, wanneer en waarover', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(VANAF));
    await logActivity(verzoek({ id: '1', name: 'Pieter Planner', role: 'planner' }), 'swaps', 'Dienstruil goedgekeurd', 'Ruil doorgevoerd', { type: 'swap', id: 'r-1' });
    await logActivity(verzoek({ id: '1', name: 'Pieter Planner', role: 'planner' }), 'planning', 'Planning geïmporteerd', '12 rijen');
    const id = expect.stringMatching(new RegExp(`^${Date.parse(VANAF)}-[a-z0-9]{1,6}$`));
    expect(db.vragen).toEqual([
      [['from', 'activity_log'], ['insert', rij('', { id, created_at: VANAF })]],
      [['from', 'activity_log'], ['insert', rij('', { id, created_at: VANAF, category: 'planning', action: 'Planning geïmporteerd', details: '12 rijen', entity_type: null, entity_id: null })]],
    ]);
  });

  it('niets zonder aangemelde gebruiker, en een storing houdt de handeling zelf niet tegen', async () => {
    await logActivity(verzoek(undefined), 'swaps', 'Dienstruil goedgekeurd', '');
    expect(db.vragen).toEqual([]);
    const melding = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    faalt();
    await expect(logActivity(verzoek({ name: 'Pieter Planner', role: 'planner' }), 'swaps', 'Dienstruil goedgekeurd', '')).resolves.toBeUndefined();
    expect(melding).toHaveBeenCalledWith('Supabase error saving activity log:', WEG);
  });
});

describe('de regels van een reeks ruilen', () => {
  it('het weekblad: per honderd ruilen, de oudste eerst, zonder wie wanneer keek', async () => {
    geeft(rij('l-1', { entity_id: 'r-7' }), rij('l-2', { entity_id: 'r-7' }), rij('l-3', { entity_id: 'niet gevraagd' }));
    const perRuil = await getSwapHistories(['r-7', 'r-8', 'r-7', '']);
    expect(Object.entries(perRuil)).toEqual([['r-7', [omgezet('l-1', { entityId: 'r-7' }), omgezet('l-2', { entityId: 'r-7' })]], ['r-8', []]]);
    expect(db.vragen).toEqual([[
      ['from', 'activity_log'], ['select', '*'], ['eq', 'entity_type', 'swap'], ['in', 'entity_id', ['r-7', 'r-8']], ['neq', 'action', 'Dienstruil bekeken'],
      ['order', 'created_at', { ascending: true }], ['range', 0, 999],
    ]]);
    db.vragen = [];
    await getSwapHistories(ids(250));
    expect(stukken()).toEqual([100, 100, 50]);
  });

  it('het ruiloverzicht: alleen de gevraagde acties, in een vaste volgorde, en zonder ruil of actie geen vraag', async () => {
    geeft(rij('l-1', { entity_id: 'r-7' }), rij('l-2', { entity_id: 'niet gevraagd' }));
    const perRuil = await getSwapDoorvoerRegels(['r-7', 'r-8'], ['Dienstruil goedgekeurd', 'Diensten handmatig gewisseld']);
    expect(Object.entries(perRuil)).toEqual([['r-7', [omgezet('l-1', { entityId: 'r-7' })]], ['r-8', []]]);
    expect(db.vragen).toEqual([[
      ['from', 'activity_log'], ['select', '*'], ['eq', 'entity_type', 'swap'], ['in', 'entity_id', ['r-7', 'r-8']], ['in', 'action', ['Dienstruil goedgekeurd', 'Diensten handmatig gewisseld']],
      ['order', 'created_at', { ascending: true }], ['order', 'id', { ascending: true }], ['range', 0, 999],
    ]]);
    db.vragen = [];
    await getSwapDoorvoerRegels(ids(150), ['Dienstruil goedgekeurd']);
    expect(stukken()).toEqual([100, 50]);
    db.vragen = [];
    expect(Object.keys(await getSwapDoorvoerRegels([], ['Dienstruil goedgekeurd']))).toEqual([]);
    expect(Object.keys(await getSwapDoorvoerRegels(['r-7'], []))).toEqual([]);
    expect(db.vragen).toEqual([]);
  });

  it('het verloop per persoon: vijf velden, in een vaste volgorde, en zonder lijst alle ruilen in één vraag', async () => {
    const LEZEN = [['from', 'activity_log'], ['select', 'id, created_at, action, actor_role, actor_name, details, entity_id'], ['eq', 'entity_type', 'swap']];
    const VOLGORDE = [['order', 'created_at', { ascending: true }], ['order', 'id', { ascending: true }], ['range', 0, 999]];
    geeft(rij('l-1'), rij('l-2', { entity_id: null }));
    expect(Object.entries(await getSwapVerloopRegels())).toEqual([['r-1', [
      { createdAt: '2026-06-09T08:00:00+00:00', action: 'Dienstruil goedgekeurd', actorRole: 'planner', actorName: 'Pieter Planner', details: 'Ruil doorgevoerd' },
    ]]]);
    expect(db.vragen).toEqual([[...LEZEN, ...VOLGORDE]]);
    db.vragen = [];
    geeft(rij('l-1'), rij('l-2', { entity_id: 'niet gevraagd' }));
    expect(Object.keys(await getSwapVerloopRegels(['r-1']))).toEqual(['r-1']);
    expect(db.vragen).toEqual([[...LEZEN, ['in', 'entity_id', ['r-1']], ...VOLGORDE]]);
    db.vragen = [];
    await getSwapVerloopRegels(ids(250));
    expect(stukken()).toEqual([100, 100, 50]);
  });
});
