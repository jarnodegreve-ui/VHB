// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { eigenBussen, leesRitcode } from '../../api/_lib/liveBussen/feed';
import { busCijfers } from '../../shared/liveBussen';

/** Alle nummers, loops en ritten in dit bestand zijn verzonnen. */
const NU = Date.parse('2026-06-15T10:00:00Z');
const s = (min: number) => NU / 1000 + min * 60;
const RIT = '900_12_345_6--260001P_1-9901VHO1234_55_abc';
const plaats = (id: string, extra: Record<string, unknown> = {}, trip: Record<string, unknown> | null = { tripId: RIT, startDate: '20260615' }) => ({
  id: `vehicle:${id}`,
  vehicle: { ...(trip ? { trip } : {}), position: { latitude: 51.1, longitude: 3.5, bearing: 90 }, timestamp: s(-1), vehicle: { id }, ...extra },
});
const halte = (nr: number, min: number, delay: number, soort = 'departure') => ({ stopSequence: nr, [soort]: { time: s(min), delay } });
const uur = (haltes: unknown[], extra: Record<string, unknown> = {}, trip: Record<string, unknown> = { tripId: RIT, startDate: '20260615' }) => ({
  id: 'trip:x', tripUpdate: { trip, stopTimeUpdate: haltes, timestamp: s(-1), ...extra },
});
const lees = (entity: unknown[], nummers: string[] = []) => eigenBussen({ entity }, new Set(nummers.map(busCijfers)), NU);

describe('de ritcode lezen', () => {
  it('haalt rit, loop en vervoerder uit de code, ook in kleine letters', () => {
    expect(leesRitcode(RIT)).toEqual({ rit: '12', loop: '9901', code: 'VHO' });
    expect(leesRitcode(RIT.replace('VHO', 'vho'))).toEqual({ rit: '12', loop: '9901', code: 'VHO' });
    expect(leesRitcode('900_12_345_6--260001P_1-9901XYZ1234')).toEqual({ rit: '12', loop: '9901', code: 'XYZ' });
  });
  it.each([undefined, null, '', 'onzin', '900_12_345', '900_12_345-990VHO1234_1', '900_12_345-99011VHO1234_1', 'x-9901VHO1234_1', '900_a_345-9901VHO1234_1'])('geeft niets terug voor %s', (code) => {
    expect(leesRitcode(code)).toBeNull();
  });
});

describe('de eigen bussen uit de feed', () => {
  it('eigen = in de lijst van de voertuigen, hoe het nummer ook geschreven is', () => {
    const uit = lees([plaats('990 001', {}, null), plaats('0990002', {}, null), plaats('990003', {}, null)], ['990001', '990 002']);
    expect(uit.map((b) => b.bus)).toEqual(['990001', '990002']);
    expect(uit[0]).toMatchObject({ tripId: null, dag: null, code: null, gepland: null, vertragingS: null });
  });
  it('eigen = onze code in de rit, ook als het nummer in geen lijst staat', () => {
    expect(lees([plaats('880001'), plaats('880002', {}, { tripId: RIT.replace('VHO', 'ABC'), startDate: '20260615' })]).map((b) => b.bus)).toEqual(['880001']);
  });
  it('zonder leesbare plaats, nummer of tijd komt een bus er niet in', () => {
    expect(lees([
      plaats('1', { position: null }), plaats('2', { position: { latitude: 51 } }), plaats('3', { timestamp: null }), plaats('4', { vehicle: null }),
      plaats('5', { position: { latitude: 'x', longitude: 3 } }), null, 7, {}, { vehicle: null },
    ])).toEqual([]);
  });
  it('een plaats die niet kan (0,0 of ver buiten de streek) is geen plaats', () => {
    const op = (id: string, latitude: number, longitude: number) => plaats(id, { position: { latitude, longitude } });
    const uit = eigenBussen({ entity: [op('880001', 0, 0), op('880002', 3.5, 51.1), op('880003', 51.1, 3.5)] }, new Set(['880001', '880002', '880003']), NU);
    expect(uit.map((b) => b.bus)).toEqual(['880003']);
  });
  it('de nieuwste plaats wint, in elke volgorde', () => {
    const oud = plaats('880001', { timestamp: s(-5), position: { latitude: 50, longitude: 3 } });
    const nieuw = plaats('880001', { timestamp: String(s(-1)), position: { latitude: 52, longitude: 3 } });
    for (const e of [[oud, nieuw], [nieuw, oud]]) expect(lees(e)).toMatchObject([{ lat: 52, gemetenMs: s(-1) * 1000 }]);
  });
  it('een plaats van meer dan een kwartier oud valt weg, een klok die voorloopt wordt nu', () => {
    expect(lees([plaats('880001', { timestamp: s(-16) })])).toEqual([]);
    expect(lees([plaats('880001', { timestamp: s(4) })])).toMatchObject([{ gemetenMs: NU }]);
  });
  it('een antwoord zonder lijst is een storing, een lege lijst niet', () => {
    for (const fout of [null, {}, { entity: 'x' }, 'tekst']) expect(() => eigenBussen(fout, new Set(), NU)).toThrow('onleesbaar');
    expect(lees([])).toEqual([]);
  });
});

describe('het geplande uur en de vertraging', () => {
  it('telt de eerste halte die nog komt, en het geplande uur is het verwachte min de vertraging', () => {
    expect(lees([plaats('880001'), uur([halte(7, 9, 480), halte(5, -3, 60), halte(6, 2, 420)])])).toMatchObject([{ vertragingS: 420, gepland: s(2 - 7) * 1000, wachtTotMs: null }]);
  });
  it('zijn alle haltes voorbij, dan telt de laatste, ook als daar alleen een aankomst staat', () => {
    expect(lees([plaats('880001'), uur([halte(8, -6, 60), halte(9, -2, 120, 'arrival')])])).toMatchObject([{ vertragingS: 120, gepland: s(-4) * 1000 }]);
  });
  it('is de rit gedaan, dan zegt ze dat, en na een kwartier is haar vertraging er geen van nu', () => {
    expect(lees([plaats('880001'), uur([halte(8, -6, 60), halte(9, 1, 120)])])).toMatchObject([{ klaar: false, vertragingS: 120 }]);
    expect(lees([plaats('880001'), uur([halte(9, -15, 120)])])).toMatchObject([{ klaar: true, vertragingS: 120, gepland: s(-17) * 1000 }]);
    expect(lees([plaats('880001'), uur([halte(9, -16, 120)])])).toMatchObject([{ klaar: true, vertragingS: null, gepland: s(-18) * 1000 }]);
    expect(lees([plaats('880001')])).toMatchObject([{ klaar: false }]);
  });
  it('een vertraging die ontbreekt is onbekend, nooit nul', () => {
    expect(lees([plaats('880001'), uur([{ stopSequence: 4, departure: { time: s(3) } }])])).toMatchObject([{ vertragingS: null, gepland: null }]);
  });
  it('alleen de rit van dezelfde dag telt, en geen geschrapte rit', () => {
    const gisteren = { tripId: RIT, startDate: '20260614' };
    expect(lees([plaats('880001'), uur([halte(4, 3, 600)], {}, gisteren)])).toMatchObject([{ vertragingS: null }]);
    expect(lees([plaats('880001'), uur([halte(4, 3, 600)], {}, { tripId: RIT, startDate: '20260615', scheduleRelationship: 'CANCELED' })])).toMatchObject([{ vertragingS: null }]);
    expect(lees([plaats('880001'), uur([halte(4, 3, 600)], {}, { tripId: RIT, startDate: '20260615', scheduleRelationship: 3 })])).toMatchObject([{ vertragingS: null }]);
  });
  it('het uur van een andere bus op dezelfde rit zegt niets over deze', () => {
    expect(lees([plaats('880001'), uur([halte(4, 3, 600)], { vehicle: { id: '880009' } })])).toMatchObject([{ vertragingS: null, gepland: null }]);
    expect(lees([plaats('880001'), uur([halte(4, 3, 600)], { vehicle: { id: '0880001' } })])).toMatchObject([{ vertragingS: 600 }]);
  });
  it('van twee antwoorden voor dezelfde rit wint het nieuwste', () => {
    expect(lees([plaats('880001'), uur([halte(4, 3, 60)], { timestamp: s(-4) }), uur([halte(4, 3, 300)], { timestamp: s(-1) })])).toMatchObject([{ vertragingS: 300 }]);
  });
  it('een bus aan de eerste halte wacht tot het geplande vertrek; onderweg wacht ze nooit', () => {
    expect(lees([plaats('880001'), uur([halte(1, 12, 0), halte(2, 15, 0)])])).toMatchObject([{ wachtTotMs: s(12) * 1000 }]);
    expect(lees([plaats('880001'), uur([halte(1, 12, 120)])])).toMatchObject([{ wachtTotMs: s(10) * 1000 }]);
    expect(lees([plaats('880001'), uur([halte(3, 12, 0)])])).toMatchObject([{ wachtTotMs: null }]);
    expect(lees([plaats('880001'), uur([{ departure: { time: s(5), delay: 0 } }])])).toMatchObject([{ wachtTotMs: null }]);
  });
});
