/**
 * *Zet terug* vervangt alleen de dagen van één import. Dat steunt op twee dingen die een nagebootste opslaglaag
 * niet bewijst: het vervangen van een periode neemt alles van de vroegste tot de laatste dag die het krijgt (een
 * lege rij houdt de rand vast), en die lege rijen gaan daarna weg zonder iets anders te raken.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../api/_lib/db';
import { getPlanningMatrixRows, replacePlanningAndMatrix, wisLegeMatrixRijen } from '../api/_lib/storage';
import { dienst, leegDatabase, matrixRij, planningKort, planningVersie } from './hulp';

beforeEach(leegDatabase);

const dagen = async () => (await getPlanningMatrixRows()).map((r) => r.source_date).sort();
const leeg = (dag: string, id = `leeg-${dag}`) => ({ ...matrixRij(dag, {}), id, day_type: '' });

/** Oktober en december staan vast, november kwam van de import die teruggaat. */
const drieMaanden = async () => {
  await replacePlanningAndMatrix(
    [matrixRij('2026-10-31', { c1: '2501' }), matrixRij('2026-11-01', { c2: '2502' }), matrixRij('2026-11-15', { c2: '2502' }), matrixRij('2026-11-30', { c2: '2502' }), matrixRij('2026-12-01', { c3: '2503' })],
    [
      dienst({ id: 'okt', date: '2026-10-31', line: '2501', driverId: 'c1' }), dienst({ id: 'nov-1', date: '2026-11-01', line: '2502', driverId: 'c2' }),
      dienst({ id: 'nov-15', date: '2026-11-15', line: '2502', driverId: 'c2' }), dienst({ id: 'nov-30', date: '2026-11-30', line: '2502', driverId: 'c2' }),
      dienst({ id: 'dec', date: '2026-12-01', line: '2503', driverId: 'c3' }),
    ],
  );
};
const RAND = ['2026-10-31 2501 c1', '2026-12-01 2503 c3'];

describe('alleen de dagen van die import', () => {
  it('stond er op de randen niets, dan houden twee lege rijen de periode vast en gaan ze daarna weg', async () => {
    await drieMaanden();
    const randen = [leeg('2026-11-01'), leeg('2026-11-30')];
    await replacePlanningAndMatrix([matrixRij('2026-11-15', { c4: '2504' }), ...randen], [dienst({ id: 'oud', date: '2026-11-15', line: '2504', driverId: 'c4' })]);
    // Alles van november is vervangen, ook de twee randen.
    expect(await planningKort()).toEqual([RAND[0], '2026-11-15 2504 c4', RAND[1]]);
    expect(await dagen()).toEqual(['2026-10-31', '2026-11-01', '2026-11-15', '2026-11-30', '2026-12-01']);
    await wisLegeMatrixRijen(randen.map((r) => r.id));
    expect(await dagen()).toEqual(['2026-10-31', '2026-11-15', '2026-12-01']);
    expect(await planningKort()).toEqual([RAND[0], '2026-11-15 2504 c4', RAND[1]]);
  });

  it('was de hele periode leeg, dan wordt ze weer leeg, ook met alleen lege rijen en zonder diensten', async () => {
    await drieMaanden();
    const randen = [leeg('2026-11-01'), leeg('2026-11-30')];
    await replacePlanningAndMatrix(randen, []);
    await wisLegeMatrixRijen(randen.map((r) => r.id));
    expect(await planningKort()).toEqual(RAND);
    expect(await dagen()).toEqual(['2026-10-31', '2026-12-01']);
  });
});

describe('wisLegeMatrixRijen', () => {
  it('wist alleen de gevraagde rijen, en alleen zolang er niemand op staat', async () => {
    await replacePlanningAndMatrix([leeg('2026-11-01', 'a'), leeg('2026-11-02', 'b'), leeg('2026-11-03', 'c')], []);
    // Intussen kreeg iemand op 1 november toch een dienst.
    const { error } = await db!.from('planning_matrix_rows').update({ assignments: { c1: '2501' } }).eq('id', 'a');
    expect(error).toBeNull();
    const voor = await planningVersie();
    await wisLegeMatrixRijen(['a', 'b']);
    expect(await dagen()).toEqual(['2026-11-01', '2026-11-03']);
    // Wie intussen rekent, merkt dat het bord veranderde.
    expect(await planningVersie()).toBeGreaterThan(voor);
  });

  it('zonder rijen gebeurt er niets', async () => {
    await replacePlanningAndMatrix([leeg('2026-11-01', 'a')], []);
    await wisLegeMatrixRijen([]);
    expect(await dagen()).toEqual(['2026-11-01']);
  });
});
