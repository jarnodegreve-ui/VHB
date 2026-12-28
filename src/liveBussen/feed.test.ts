// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { eigenBussen, geschrapteRitten, leesRitcode } from '../../api/_lib/liveBussen/feed';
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
  it('staat een bus op hetzelfde moment op twee ritten, dan weten we de rit niet, in elke volgorde', () => {
    const een = plaats('880001');
    const twee = plaats('880001', {}, { tripId: RIT.replace('_12_', '_14_'), startDate: '20260615' });
    for (const lijst of [[een, twee], [twee, een], [een, twee, een]]) expect(lees(lijst)).toMatchObject([{ bus: '880001', code: null, dag: null, tripId: null }]);
    expect(lees([een, een])).toMatchObject([{ code: { rit: '12' }, dag: '2026-06-15' }]);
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
  it('getallen mogen als tekst komen', () => {
    const tekst = uur([{ stopSequence: '5', departure: { time: String(s(2)), delay: '420' } }]);
    expect(lees([plaats('880001', { timestamp: String(s(-1)), position: { latitude: '51.1', longitude: '3.5', bearing: '90' } }), tekst]))
      .toMatchObject([{ lat: 51.1, lon: 3.5, richting: 90, gemetenMs: s(-1) * 1000, vertragingS: 420, gepland: s(-5) * 1000 }]);
  });
  it.each([1e20, -1e20, NU, 0, { low: 1, high: 0 }, true, 'straks', []])('een uur dat niet kan (%s) is geen uur, en raakt de andere bussen niet', (time) => {
    const uit = lees([plaats('880001'), plaats('880002', {}, { tripId: RIT.replace('_12_', '_14_'), startDate: '20260615' }), uur([{ stopSequence: 1, departure: { time, delay: 60 } }]), uur([halte(5, 2, 60)], {}, { tripId: RIT.replace('_12_', '_14_'), startDate: '20260615' })]);
    expect(uit).toMatchObject([{ bus: '880001', gepland: null, vertragingS: null, wachtTotMs: null, klaar: false }, { bus: '880002', vertragingS: 60 }]);
  });
  it.each([1e18, -1e18, 90_000])('een vertraging die niet kan (%s) is onbekend', (delay) => {
    expect(lees([plaats('880001'), uur([halte(5, 2, delay)])])).toMatchObject([{ gepland: null, vertragingS: null }]);
  });
  it.each(['20269999', '00000000', '2026-06-15', 20260615.5, {}, null])('een dienstdag die niet bestaat (%s) is geen dag', (startDate) => {
    expect(lees([plaats('880001', {}, { tripId: RIT, startDate })])).toMatchObject([{ bus: '880001', dag: null }]);
  });
  it('rommel tussen de bussen telt niet mee, en een ritcode van een ander soort is geen ritcode', () => {
    const rommel = [null, 1, 'x', [], { vehicle: 'x' }, { tripUpdate: 4 }, { vehicle: { vehicle: 'x', position: [] } }, { tripUpdate: { trip: { tripId: RIT, startDate: '20260615' }, stopTimeUpdate: { a: 1 } } }];
    expect(lees([...rommel, plaats('880001'), plaats('880002', {}, { tripId: 12345, startDate: 20260615 }), plaats('880003', {}, { tripId: ['x'], startDate: '20260615' })], ['880002', '880003']))
      .toMatchObject([{ bus: '880001', gepland: null }, { bus: '880002', code: null }, { bus: '880003', code: null }]);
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
  it('kent de geschrapte ritten van onze eigen loops, als woord en als cijfer', () => {
    const weg = (nr: string, soort: unknown, code = 'VHO') => ({ tripUpdate: { trip: { tripId: RIT.replace('_12_', `_${nr}_`).replace('VHO', code), startDate: '20260615', scheduleRelationship: soort } } });
    expect([...geschrapteRitten({ entity: [null, weg('14', 'CANCELED'), weg('15', 3), weg('16', 'SCHEDULED'), weg('17', 'CANCELED', 'ABC'), { tripUpdate: { trip: { tripId: 5, scheduleRelationship: 3 } } }] })])
      .toEqual(['2026-06-15|9901|14', '2026-06-15|9901|15']);
    expect(geschrapteRitten({}).size).toBe(0);
  });
  it('het uur van een andere bus op dezelfde rit zegt niets over deze', () => {
    expect(lees([plaats('880001'), uur([halte(4, 3, 600)], { vehicle: { id: '880009' } })])).toMatchObject([{ vertragingS: null, gepland: null }]);
    expect(lees([plaats('880001'), uur([halte(4, 3, 600)], { vehicle: { id: '0880001' } })])).toMatchObject([{ vertragingS: 600 }]);
  });
  it('zegt van een bus of de uren van haar rit alleen op naam van een andere staan', () => {
    const ander = uur([halte(4, 3, 600)], { vehicle: { id: '880009' } });
    const leeg = (extra: Record<string, unknown> = {}) => uur([], extra);
    const vanAndere = (...uren: unknown[]) => lees([plaats('880001'), ...uren]).map((b) => b.vanAndere);
    expect(vanAndere(ander)).toEqual([true]);
    // Geen uren, zonder busnummer, of van haar zelf: dan weten we dat niet.
    expect(vanAndere()).toEqual([false]);
    expect(vanAndere(leeg())).toEqual([false]);
    expect(vanAndere(leeg({ vehicle: { id: '0880001' } }))).toEqual([false]);
    expect(vanAndere(ander, leeg({ vehicle: { id: '880001' } }))).toEqual([false]);
    expect(vanAndere(leeg(), ander)).toEqual([false]);
    // De uren van een andere rit of een andere dag zeggen niets.
    expect(vanAndere(uur([halte(4, 3, 600)], { vehicle: { id: '880009' } }, { tripId: RIT.replace('_12_', '_14_'), startDate: '20260615' }))).toEqual([false]);
    expect(vanAndere(uur([halte(4, 3, 600)], { vehicle: { id: '880009' } }, { tripId: RIT, startDate: '20260614' }))).toEqual([false]);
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
