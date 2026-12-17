import { describe, expect, it } from 'vitest';
import { toDatabasePlanningCode, toPublicPlanningCode } from '../api/_lib/helpers';
import type { PlanningCodeRecord } from '../api/_lib/types';

// Twee onafhankelijke voorbeelden voorkomen dat een leesfout en een
// schrijffout elkaar in de test opheffen.
const portaal: PlanningCodeRecord = {
  code: 'bv', category: 'leave', description: 'Betaald verlof',
  countsAsShift: false, isPaidAbsence: false, isDayOff: false,
};
const rij = {
  code: 'bv', category: 'leave', description: 'Betaald verlof',
  counts_as_shift: false, is_paid_absence: false, is_day_off: false,
};
const vlaggen = [
  ['countsAsShift', 'counts_as_shift'],
  ['isPaidAbsence', 'is_paid_absence'],
  ['isDayOff', 'is_day_off'],
] as const;

describe('toPublicPlanningCode', () => {
  it('normaliseert de code, behoudt de spaties in de omschrijving en geeft alleen de zes portaalvelden terug', () => {
    expect(toPublicPlanningCode({ ...rij, code: ' BV ', description: ' Verlof ', extra: 1 }))
      .toStrictEqual({ ...portaal, description: ' Verlof ' });
  });

  it('vult ontbrekende velden aan', () => {
    expect(toPublicPlanningCode({})).toStrictEqual({
      code: '', category: 'unknown', description: '',
      countsAsShift: false, isPaidAbsence: false, isDayOff: false,
    });
  });

  it('zet bij het lezen een numerieke code om naar tekst en de vlaggen naar booleans', () => {
    expect(toPublicPlanningCode({ code: 2102, category: 'service', counts_as_shift: 1, is_paid_absence: 0, is_day_off: 0 }))
      .toStrictEqual({
        code: '2102', category: 'service', description: '',
        countsAsShift: true, isPaidAbsence: false, isDayOff: false,
      });
  });

  it.each(vlaggen)('leest %s uit %s als het portaalveld ontbreekt of null is', (veld, kolom) => {
    const invoer = { ...rij, [kolom]: true };
    const verwacht = { ...portaal, [veld]: true };
    expect(toPublicPlanningCode(invoer)).toStrictEqual(verwacht);
    expect(toPublicPlanningCode({ ...invoer, [veld]: null })).toStrictEqual(verwacht);
  });

  it.each(vlaggen)('geeft %s voorrang op %s, ook bij expliciet false', (veld, kolom) => {
    expect(toPublicPlanningCode({ ...rij, [veld]: true })).toStrictEqual({ ...portaal, [veld]: true });
    expect(toPublicPlanningCode({ ...rij, [veld]: false, [kolom]: true })).toStrictEqual(portaal);
  });
});

describe('toDatabasePlanningCode', () => {
  it('normaliseert de code, knipt randspaties weg en schrijft alleen de zes kolommen', () => {
    const invoer = { ...portaal, code: ' BV ', description: ' Betaald verlof ', extra: 1 };
    expect(toDatabasePlanningCode(invoer)).toStrictEqual(rij);
  });

  it('schrijft een lege omschrijving als er alleen spaties staan', () => {
    expect(toDatabasePlanningCode({ ...portaal, description: '   ' })).toStrictEqual({ ...rij, description: '' });
  });

  it.each(vlaggen)('schrijft %s naar %s', (veld, kolom) => {
    expect(toDatabasePlanningCode({ ...portaal, [veld]: true })).toStrictEqual({ ...rij, [kolom]: true });
  });

  it('schrijft alleen letterlijk true als waar', () => {
    // Bewust buiten het type om de strikte vergelijking bij het schrijven te testen.
    const invoer = { ...portaal, countsAsShift: 1, isPaidAbsence: 'true', isDayOff: 'false' };
    expect(toDatabasePlanningCode(invoer as unknown as PlanningCodeRecord)).toStrictEqual(rij);
  });
});
