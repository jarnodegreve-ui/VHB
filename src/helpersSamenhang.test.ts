// @vitest-environment node
import { expect, it } from 'vitest';
import {
  addDagenIso, afwezigOp, isTakeoverCode, matrixCodesForDate, normalizePlanningMatrixDate,
  PERIODE_DMJ, toPublicLeave, vindOngeregistreerdeZiekte,
} from '../api/_lib/helpers';

it('koppelt de codes en de ziekmelding aan dezelfde persoon op de juiste Belgische dagen', () => {
  const gebruikers = [{ id: 'a', name: 'Zulu Proef' }, { id: 'b', name: 'Bravo Test' }];
  const van = normalizePlanningMatrixDate('30/06/26');
  const tot = addDagenIso(van, 1);
  expect(PERIODE_DMJ(van, tot)).toBe('30/06/2026 t/m 01/07/2026');
  const matrix = [
    { source_date: van, assignments: { 'Próef Zulu': 'ziek', 'Bravo Test': ' BV ' } },
    { source_date: tot, assignments: { 'Próef Zulu': 'ziek', 'Bravo Test': '5102' } },
  ];
  const codes = matrixCodesForDate(matrix, gebruikers, van);
  expect([...codes]).toEqual([['a', 'ziek'], ['b', 'BV']]);
  expect(isTakeoverCode(codes.get('a'))).toBe(false);
  expect(isTakeoverCode(codes.get('b'))).toBe(true);
  const verlof = [toPublicLeave({
    id: 'proef', userid: 'a', startdate: van, enddate: van, status: 'approved', type: 'ziekte', createdat: van,
  })];
  expect(afwezigOp(verlof, 'a', van)).toEqual({ type: 'ziekte' });
  expect(afwezigOp(verlof, 'a', tot)).toBeNull();
  expect(vindOngeregistreerdeZiekte(matrix, gebruikers, verlof)).toMatchObject([
    { userId: 'a', van: tot, tot, dagen: 1, ambigu: false },
  ]);
});
