// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { leegToegang, toegang } from './apiIntegratie/toegangDatabase';
import {
  deletePlanningNote, deleteUserExpiry, getPlanningBordRijen, getPlanningData, getPlanningHorizon,
  getPlanningMatrixHistory, getPlanningMatrixRows, getPlanningNotes, getPlanningVersion,
  getShiftById, getShiftsOnDate, getUserExpiries, insertPlanningRows,
  saveMatrixRowAssignments, savePlanningMatrixHistoryEntry, saveUserExpiry, upsertPlanningNote,
} from '../api/_lib/storage';

// De opslag gebruikt hier ook limit en een voorvoegsel op een ISO-datum.
vi.mock('../api/_lib/db.js', async () => {
  const { toegangDb } = await import('./apiIntegratie/toegangDatabase');
  return { db: { from(tabel: string) {
    const vraag = toegangDb.from(tabel);
    return Object.assign(vraag, {
      limit: (aantal: number) => vraag.range(0, aantal - 1),
      like: (kolom: string, patroon: string) => {
        const begin = patroon.replace(/%$/, '');
        return vraag.gte(kolom, begin).lte(kolom, begin + '\uffff');
      },
    });
  } } };
});

const nu = '2026-12-29T23:30:00.000Z';
const van = '2026-12-31';
const tot = '2027-01-02';
const dagen = { fromIso: van, toIso: tot };
const fout = { code: '42501', message: 'Geweigerd' };
beforeEach(() => {
  leegToegang();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(nu) });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const invoer = {
  id: 'nieuw', createdAt: nu, importedDays: 3, detectedDrivers: 5, generatedShifts: 9,
  matchedServices: 7, skippedAbsences: 2, unknownCodes: ['X9', 'Y8'], unmatchedDrivers: ['Voorbeeld'],
  filename: 'proef.xlsx', importedBy: 'Planner Proef', periodStart: van, periodEnd: tot,
  fileStart: '2026-12-01', fileEnd: '2027-01-31', snapshotPath: 'proef/herstel.json',
};

it('bewaart de aantallen, uitzonderingen, beide periodes en het herstelpunt bij de juiste import', async () => {
  expect(await savePlanningMatrixHistoryEntry(invoer)).toBe(true);
  expect(toegang.rijen.planning_matrix_import_history).toStrictEqual([{
    id: 'nieuw', created_at: nu, imported_days: 3, detected_drivers: 5, generated_shifts: 9,
    matched_services: 7, skipped_absences: 2, unknown_codes: ['X9', 'Y8'], unmatched_drivers: ['Voorbeeld'],
    filename: 'proef.xlsx', imported_by: 'Planner Proef', period_start: van, period_end: tot,
    file_start: '2026-12-01', file_end: '2027-01-31', snapshot_path: 'proef/herstel.json',
  }]);
  expect(await getPlanningMatrixHistory()).toStrictEqual([invoer]);
});

it('toont de laatste twintig imports, ook oude rijen zonder bestandsgegevens', async () => {
  const oud = Array.from({ length: 21 }, (_, i) => ({
    id: String(i), created_at: new Date(Date.UTC(2026, 10, i + 1)).toISOString(),
    imported_days: 1, detected_drivers: 2, generated_shifts: 3, matched_services: 4,
    skipped_absences: 0, unknown_codes: [], unmatched_drivers: [],
  }));
  toegang.rijen.planning_matrix_import_history = oud;
  const lijst = await getPlanningMatrixHistory();
  expect(lijst.map(r => r.id)).toEqual(oud.slice(1).reverse().map(r => r.id));
  expect(lijst[0]).toStrictEqual({
    id: '20', createdAt: oud[20].created_at, importedDays: 1, detectedDrivers: 2, generatedShifts: 3,
    matchedServices: 4, skippedAbsences: 0, unknownCodes: [], unmatchedDrivers: [],
    filename: null, importedBy: null, periodStart: null, periodEnd: null,
    fileStart: null, fileEnd: null, snapshotPath: null,
  });
});

it('een mislukte historiek geeft nee terug na een geslaagde import', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  toegang.faalt = () => fout;
  expect(await savePlanningMatrixHistoryEntry(invoer)).toBe(false);
});

it('houdt de notities van twee chauffeurs uiteen, ook op beide grensdagen en bij het wissen', async () => {
  await upsertPlanningNote('a', van, 'Start', 'planner');
  const rijen = toegang.rijen.planning_notes;
  expect(rijen).toStrictEqual([{ driver_id: 'a', date: van, note: 'Start', updated_by: 'planner', updated_at: nu }]);
  rijen.push(
    { driver_id: 'a', date: '2026-12-30', note: 'Vroeger' },
    { driver_id: 'b', date: van, note: 'Andere' },
    { driver_id: 'a', date: tot, note: 'Einde' },
    { driver_id: 'a', date: '2027-01-03', note: 'Later' },
  );
  const eerste = { driverId: 'a', date: van, note: 'Start' };
  const laatste = { driverId: 'a', date: tot, note: 'Einde' };
  const andere = { driverId: 'b', date: van, note: 'Andere' };
  expect(new Set(await getPlanningNotes({ ...dagen, driverId: 'a' }))).toEqual(new Set([eerste, laatste]));
  expect(new Set(await getPlanningNotes(dagen))).toEqual(new Set([eerste, laatste, andere]));
  await deletePlanningNote('a', van);
  expect(new Set(await getPlanningNotes(dagen))).toEqual(new Set([laatste, andere]));
});

const verval = { userId: 'a', soort: 'code95', validUntil: tot, updatedBy: 'planner' };
it('houdt vervaldata per persoon en soort bij, ook zonder gegevens over de laatste wijziging', async () => {
  await saveUserExpiry(verval);
  const rijen = toegang.rijen.user_expiries;
  expect(rijen).toStrictEqual([{ user_id: 'a', soort: 'code95', valid_until: tot, updated_by: 'planner', updated_at: nu }]);
  rijen.push({ user_id: 'a', soort: 'medisch', valid_until: van }, { user_id: 'b', soort: 'code95', valid_until: van });
  const oud = [
    { userId: 'a', soort: 'medisch', validUntil: van, updatedAt: null, updatedBy: null },
    { userId: 'b', soort: 'code95', validUntil: van, updatedAt: null, updatedBy: null },
  ];
  expect(new Set(await getUserExpiries())).toEqual(new Set([...oud, { ...verval, updatedAt: nu }]));
  await deleteUserExpiry('a', 'code95');
  expect(new Set(await getUserExpiries())).toEqual(new Set(oud));
});

const dienst = { id: '1', driverId: 'a', date: van, line: '72', endTime: '26:05' };
const blok = { ...dienst, startTime: '22:40', busNumber: '88', loopnr: 'L1' };

it('leest per maand en chauffeur, en geeft voor een ruil alleen de dienstgegevens van de gevraagde dag', async () => {
  const ander = { ...dienst, id: '2', driverId: 'b', line: '73', endTime: '20:00' };
  const later = { ...dienst, id: '3', date: tot };
  toegang.rijen.planning = [later, ander, blok];
  expect(await getPlanningData({ driverId: 'a', monthIso: '2026-12' })).toEqual([blok]);
  expect(await getPlanningData({ monthIso: '2026-1' })).toEqual([blok, ander, later]);
  expect(await getShiftById('1')).toStrictEqual(dienst);
  expect(await getShiftById('onbekend')).toBeNull();
  expect(await getShiftsOnDate(van)).toStrictEqual([dienst, ander]);
});

it('slaat een lege aanvraag over en voegt een enkel dienstblok toe naast de oude planning', async () => {
  toegang.rijen.planning = [{ id: 'oud' }];
  await insertPlanningRows([]);
  expect(await getShiftById('')).toBeNull();
  expect(toegang.vragen).toEqual([]);
  await insertPlanningRows([blok]);
  expect(toegang.rijen.planning).toEqual([{ id: 'oud' }, blok]);
});

it('leest de matrix in dagvolgorde en wijzigt alleen de toewijzingen van de gekozen rij', async () => {
  const rijen = [van, '2027-01-01', tot].map(source_date => ({
    id: source_date, source_date, day_type: 'WD', assignments: { Proef: '72' }, raw_row: 'bron',
  }));
  toegang.rijen.planning_matrix_rows = [...rijen].reverse();
  expect(await getPlanningMatrixRows({ month: '2027-01' })).toEqual(rijen.slice(1));
  expect(await getPlanningMatrixRows({ van, tot: '2027-01-01' })).toEqual(rijen.slice(0, 2));
  expect(await getPlanningMatrixRows({ van: tot, tot: '2027-02-30' })).toEqual(rijen);
  await saveMatrixRowAssignments(tot, { Andere: '75' });
  expect(await getPlanningBordRijen()).toStrictEqual([
    { source_date: van, day_type: 'WD', assignments: { Proef: '72' } },
    { source_date: '2027-01-01', day_type: 'WD', assignments: { Proef: '72' } },
    { source_date: tot, day_type: 'WD', assignments: { Andere: '75' } },
  ]);
});

it('geeft bij een onleesbare matrix alleen de dag uit de laatste ISO-tijdstempel terug', async () => {
  toegang.rijen.planning = [{ ...blok, date: nu }, { ...blok, id: '2', date: '2026-12-17' }];
  toegang.faalt = (_, tabel) => tabel === 'planning_matrix_rows' ? fout : null;
  expect(await getPlanningHorizon()).toBe('2026-12-29');
});

it('leest de versie als getal en herkent een onleesbare versie', async () => {
  toegang.rijen.planning_version = [{ version: '17' }];
  expect(await getPlanningVersion()).toBe(17);
  toegang.rijen.planning_version = [{ version: 'onbekend' }];
  expect(await getPlanningVersion()).toBeNull();
  toegang.faalt = () => fout;
  expect(await getPlanningVersion()).toBeNull();
});

it.each([
  ['historiek lezen', getPlanningMatrixHistory],
  ['notities lezen', () => getPlanningNotes(dagen)],
  ['notitie bewaren', () => upsertPlanningNote('a', tot, 'Einde', null)],
  ['notitie wissen', () => deletePlanningNote('a', tot)],
  ['vervaldata lezen', getUserExpiries],
  ['vervaldatum bewaren', () => saveUserExpiry(verval)],
  ['vervaldatum wissen', () => deleteUserExpiry('a', 'code95')],
  ['dienst lezen', () => getShiftById('1')],
  ['dienst toevoegen', () => insertPlanningRows([blok])],
  ['dienst toewijzen', () => saveMatrixRowAssignments(tot, { Proef: '72' })],
] as const)('geeft de databasefout door bij %s', async (_naam, vraag) => {
  toegang.faalt = () => fout;
  await expect(vraag()).rejects.toBe(fout);
});
