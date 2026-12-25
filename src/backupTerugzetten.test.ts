// @vitest-environment node
/**
 * Een back-up terugzetten: welke lijst naar welke functie gaat, wat er intussen
 * bij kwam en dus weg moet, en wat de fout meldt als het stopt. De
 * bewaarfuncties zijn nagebootst en de database staat dicht, zodat hier nooit
 * iets echts leeg kan raken. dbtests/herstel.test.ts doet de rondreis met een
 * echte database.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mem = vi.hoisted(() => ({ stappen: [] as unknown[][], mis: '' }));
const { bewaar, lees, deels } = vi.hoisted(() => ({
  bewaar: (naam: string, terug?: unknown) => async (...wat: unknown[]) => {
    if (naam === mem.mis) throw new Error('storing');
    mem.stappen.push([naam, ...wat]);
    return terug;
  },
  lees: (...ids: string[]) => async () => ids.map((id) => ({ id })),
  deels: (functies: Record<string, unknown>) => async (echt: () => Promise<object>) => ({ ...(await echt()), ...functies }),
}));
vi.mock('../api/_lib/db.js', () => ({ db: null, supabase: null, supabaseAdmin: null }));
vi.mock('../api/_lib/opslag/gebruikers.js', deels({ saveUsersData: bewaar('gebruikers') }));
vi.mock('../api/_lib/opslag/planning.js', deels({
  savePlanningData: bewaar('planning'), clearPlanningData: bewaar('planning leegmaken'),
  savePlanningCodesData: bewaar('codes'), savePlanningMatrixRows: bewaar('matrix'),
}));
vi.mock('../api/_lib/opslag/diensten.js', deels({ herstelDienstregelingen: bewaar('versies', 4), saveServicesData: bewaar('diensten'), saveCoverageExpectations: bewaar('dekking') }));
vi.mock('../api/_lib/opslag/omleidingen.js', deels({ saveDiversionsData: bewaar('omleidingen') }));
vi.mock('../api/_lib/opslag/updates.js', deels({ saveUpdatesData: bewaar('updates') }));
vi.mock('../api/_lib/opslag/verlof.js', deels({ getLeaveData: lees('v1', 'later'), saveLeaveData: bewaar('verlof') }));
vi.mock('../api/_lib/opslag/ruilen.js', deels({ getSwapsData: lees('r1', 'later'), saveSwapsData: bewaar('ruilen') }));
const { restoreFromBackup } = await import('../api/_lib/storage.js');

// Elke lijst heeft een ander aantal rijen, van twee tot elf: zo valt een verwisseld aantal op.
const [u, p, d, s, o, b, c, v, r, m] = [...'updsobcvrm'].map((letter, nr) => Array.from({ length: nr + 2 }, (_, rij) => ({ id: `${letter}${rij + 1}` })));
const volledig = {
  users: u, planning: p, dienstregelingen: d, services: s, diversions: o, updates: b, planningCodes: c,
  leave: v, swaps: r, planningMatrixRows: m, coverageExpectations: { weekdag: ['2101'] },
};

const terug = {
  users: 2, planning: 3, dienstregelingen: 4, services: 5, diversions: 6, updates: 7, planningCodes: 8,
  leave: 9, swaps: 10, planningMatrixRows: 11, coverageExpectations: 1,
};
const volgorde = ['gebruikers', 'planning', 'versies', 'diensten', 'omleidingen', 'updates', 'codes', 'verlof', 'ruilen', 'matrix', 'dekking'];

beforeEach(() => { mem.stappen = []; mem.mis = ''; });

describe('een back-up terugzetten', () => {
  it('geeft elke lijst door in een vaste volgorde, telt wat terug staat, en haalt bij verlof en ruilen weg wat er intussen bij kwam', async () => {
    expect(await restoreFromBackup(volledig)).toEqual(terug);
    expect(mem.stappen).toEqual([
      ['gebruikers', u], ['planning', p], ['versies', d], ['diensten', s, { alleVersies: true }], ['omleidingen', o], ['updates', b],
      ['codes', c], ['verlof', v, ['later']], ['ruilen', r, ['later']], ['matrix', m], ['dekking', { weekdag: ['2101'] }],
    ]);
  });

  it('maakt de planning leeg als ze dat in de back-up ook was, en laat de matrix staan als die er leeg in zit', async () => {
    expect(await restoreFromBackup({ planning: [], planningMatrixRows: [] })).toEqual({ planning: 0 });
    expect(mem.stappen).toEqual([['planning leegmaken']]);
  });

  it('raakt niets aan wat niet in het bestand staat', async () => {
    expect(await restoreFromBackup({})).toEqual({});
    expect(mem.stappen).toEqual([]);
  });

  it.each(volgorde)('stopt als het misloopt bij %s, en zegt wat er dan al terug staat', async (stap) => {
    mem.mis = stap;
    const al = volgorde.indexOf(stap);
    const fout = await restoreFromBackup(volledig).then(() => null, (e) => e);
    expect(fout).toMatchObject({ message: 'storing' });
    expect(fout.appliedSoFar).toEqual(Object.fromEntries(Object.entries(terug).slice(0, al)));
    expect(mem.stappen.map(([naam]) => naam)).toEqual(volgorde.slice(0, al));
  });
});
