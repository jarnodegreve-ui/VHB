// @vitest-environment node
/**
 * Een herstelpunt terugzetten: de hele planningsmatrix en de hele planning
 * worden vervangen. De echte opslaglaag draait, de database erachter is
 * nagebootst en houdt alleen bij wat haar gevraagd wordt.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mem = vi.hoisted(() => ({ stappen: [] as unknown[][], mis: '' }));
vi.mock('../api/_lib/db.js', () => {
  const stap = async (...wat: unknown[]) => { mem.stappen.push(wat); return { error: wat[0] === mem.mis ? { message: 'storing' } : null }; };
  const db = {
    rpc: (functie: string, { rows }: { rows: unknown[] }) => stap(functie, rows),
    from: (tabel: string) => ({ delete: () => ({ neq: () => stap(`${tabel} leegmaken`) }) }),
  };
  return { supabase: null, supabaseAdmin: null, db };
});
const { restorePlanningAndMatrixSnapshot } = await import('../api/_lib/storage.js');

const rij = { id: 'm1', source_date: '2026-12-28', assignments: { c1: '2101' } };
const dienst = { id: 'p1', date: '2026-12-28', line: '2101', driverId: 'c1' };
const zetTerug = (planning: unknown[]) =>
  restorePlanningAndMatrixSnapshot({ createdAt: '2026-12-24T08:00:00.000Z', matrixRows: [rij], planning } as any);

beforeEach(() => { mem.stappen = []; mem.mis = ''; });

describe('een herstelpunt terugzetten', () => {
  it('vervangt eerst de hele planningsmatrix en dan de hele planning', async () => {
    await zetTerug([dienst]);
    expect(mem.stappen).toEqual([['replace_planning_matrix_rows', [rij]], ['replace_planning', [dienst]]]);
  });

  it('maakt de planning leeg als ze dat in het herstelpunt ook was', async () => {
    await zetTerug([]);
    expect(mem.stappen).toEqual([['replace_planning_matrix_rows', [rij]], ['planning leegmaken']]);
  });

  it.each([
    ['replace_planning_matrix_rows', [dienst], ['replace_planning_matrix_rows']],
    ['replace_planning', [dienst], ['replace_planning_matrix_rows', 'replace_planning']],
    ['planning leegmaken', [], ['replace_planning_matrix_rows', 'planning leegmaken']],
  ])('zegt het als de database weigert, en doet dan niets meer: %s', async (stap, planning, gevraagd) => {
    mem.mis = stap;
    await expect(zetTerug(planning)).rejects.toMatchObject({ message: 'storing' });
    expect(mem.stappen.map(([naam]) => naam)).toEqual(gevraagd);
  });
});
