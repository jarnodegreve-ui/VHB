// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { dienstDelen, koppel, type DagRit, type DagStand } from '../../api/_lib/liveBussen/dienst';
import { ritDagtypes } from '../../api/_lib/liveBussen/bronnen';
import { klokMinuutOpDag } from '../../shared/uurwissel';

/** Alle diensten, loops en ritten in dit bestand zijn verzonnen. */
const u = (uur: number, min = 0) => uur * 60 + min;
const dienst = (nummer: string, ...delen: [string, number, number][]) => ({ nummer, delen: delen.map(([loop, begin, einde]) => ({ loop, begin, einde })) });
const rit = (d: string, loop: string, nr: string, begin: number, einde: number, van = 'Dorp A', naar = 'Dorp B'): DagRit => ({ dienst: d, loop, rit: nr, begin, einde, van, naar });
const dag = (o: Partial<DagStand>): DagStand => ({ diensten: [], verwacht: null, ritten: [], ...o });

describe('koppel: liever geen dienst dan een foute', () => {
  const D1 = dienst('901', ['9901', u(6), u(13)]);
  const D2 = dienst('902', ['9901', u(13), u(21)]);
  const D3 = dienst('931', ['9901', u(8), u(17)]);
  const ritten = [[rit('901', '9901', '12', u(10), u(10, 50)), rit('901', '9901', '14', u(11), u(11, 50), 'Dorp B', 'Dorp A'), rit('902', '9901', '20', u(14), u(14, 50))]];

  it('één kandidaat, de dekking verwacht hem en de dienstopbouw noemt dezelfde: dienst, van, naar en de volgende rit', () => {
    const uit = koppel(dag({ diensten: [D1, D2], verwacht: new Set(['901', '902']), ritten }), '9901', '12', u(10, 20));
    expect(uit.dienst).toBe('901');
    expect(uit.rit).toMatchObject({ van: 'Dorp A', naar: 'Dorp B', begin: u(10) });
    expect(uit.volgende).toMatchObject({ rit: '14', begin: u(11) });
  });
  it('dezelfde loop hoort in de namiddag bij de andere dienst', () => {
    expect(koppel(dag({ diensten: [D1, D2], verwacht: new Set(['901', '902']), ritten }), '9901', '20', u(14, 20)).dienst).toBe('902');
  });
  it('de enige kandidaat is geen dienst als de dekking hem die dag niet verwacht', () => {
    // De dienst van een schooldag op een vakantiedag waarop de echte dienst geen loop draagt.
    expect(koppel(dag({ diensten: [D1], verwacht: new Set(['931']) }), '9901', '12', u(10, 20)).dienst).toBeNull();
  });
  it('twee kandidaten: de dekking beslist', () => {
    const uit = koppel(dag({ diensten: [D1, D3], verwacht: new Set(['931']) }), '9901', '12', u(10, 20));
    expect(uit).toEqual({ dienst: '931', rit: null, volgende: null });
  });
  it('blijven er twee over, dan geen dienst, wel van en naar als de ritten gelijk zijn', () => {
    const dubbel = [[rit('901', '9901', '12', u(10), u(10, 50)), rit('971', '9901', '12', u(10), u(10, 50))]];
    const uit = koppel(dag({ diensten: [D1, dienst('971', ['9901', u(6), u(13)])], verwacht: new Set(['901', '971']), ritten: dubbel }), '9901', '12', u(10, 20));
    expect(uit.dienst).toBeNull();
    expect(uit.rit).toMatchObject({ naar: 'Dorp B' });
  });
  it('de dienstopbouw noemt een andere dienst: geen dienst, geen van en naar', () => {
    const anders = [[rit('955', '9901', '12', u(10), u(10, 50))]];
    expect(koppel(dag({ diensten: [D1], verwacht: new Set(['901']), ritten: anders }), '9901', '12', u(10, 20))).toEqual({ dienst: null, rit: null, volgende: null });
  });
  it('de dienstopbouw kent de loop maar niet deze rit op dit uur: geen dienst', () => {
    const stand = dag({ diensten: [D1], verwacht: new Set(['901']), ritten });
    expect(koppel(stand, '9901', '99', u(10, 20)).dienst).toBeNull();
    expect(koppel(stand, '9901', '12', u(9, 30)).dienst).toBeNull();
  });
  it('de dienstopbouw kent de loop niet: dan volstaat de dekking, zonder van en naar', () => {
    const uit = koppel(dag({ diensten: [D1], verwacht: new Set(['901']), ritten: [[rit('955', '9955', '12', u(10), u(10, 50))]] }), '9901', '12', u(10, 20));
    expect(uit).toEqual({ dienst: '901', rit: null, volgende: null });
  });
  it('de dekking zegt niets: alleen een dienst als de dienstopbouw ze bevestigt', () => {
    expect(koppel(dag({ diensten: [D1] }), '9901', '12', u(10, 20)).dienst).toBeNull();
    expect(koppel(dag({ diensten: [D1], ritten }), '9901', '12', u(10, 20)).dienst).toBe('901');
  });
  it('geen kandidaat: niets, ook geen van en naar uit een dienstopbouw die er alleen voor staat', () => {
    expect(koppel(dag({ diensten: [], ritten }), '9901', '12', u(10, 20))).toEqual({ dienst: null, rit: null, volgende: null });
  });

  it('een loop die het dagtype zelf kent, wordt nooit op het basisdagtype gezocht', () => {
    // De afwijkende dienst van de woensdag rijdt loop 9901 op andere uren dan de maandagdienst.
    const eigen = [rit('922', '9901', '40', u(16), u(16, 40))];
    const basis = [rit('901', '9901', '12', u(10), u(10, 50)), rit('903', '9903', '31', u(10), u(10, 50))];
    const stand = dag({ diensten: [D1, dienst('903', ['9903', u(6), u(13)])], verwacht: new Set(['901', '903', '922']), ritten: [eigen, basis] });
    expect(koppel(stand, '9901', '12', u(10, 20)).dienst).toBeNull();
    // Een loop die alleen het basisdagtype kent, komt daar wel vandaan.
    expect(koppel(stand, '9903', '31', u(10, 20))).toMatchObject({ dienst: '903', rit: { naar: 'Dorp B' } });
  });
  it('dezelfde rit twee keer op een ochtend: het uur beslist, en te ver van beide is geen van beide', () => {
    const twee = [[rit('901', '9901', '21', u(7), u(7, 30), 'Dorp A', 'Dorp C'), rit('901', '9901', '21', u(8, 8), u(8, 38), 'Dorp A', 'Dorp D')]];
    const stand = dag({ diensten: [D1], verwacht: new Set(['901']), ritten: twee });
    expect(koppel(stand, '9901', '21', u(7, 10)).rit).toMatchObject({ naar: 'Dorp C' });
    expect(koppel(stand, '9901', '21', u(8, 10)).rit).toMatchObject({ naar: 'Dorp D' });
    expect(koppel(stand, '9901', '21', u(7, 50))).toEqual({ dienst: null, rit: null, volgende: null });
  });
  it('drie minuten speling rond een rit, geen vier', () => {
    const stand = dag({ diensten: [D1], verwacht: new Set(['901']), ritten });
    expect(koppel(stand, '9901', '12', u(9, 57)).dienst).toBe('901');
    expect(koppel(stand, '9901', '12', u(9, 56)).dienst).toBeNull();
    expect(koppel(stand, '9901', '14', u(11, 53)).dienst).toBe('901');
    expect(koppel(stand, '9901', '14', u(11, 54)).dienst).toBeNull();
  });
});

describe('de delen van een dienst op een dag', () => {
  it('gebruikt de afwijking van het dagtype, en vouwt een feestdag op de zondag', () => {
    const d = { startTime: '06:00', endTime: '10:00', loopnr: '9901', varianten: [{ dagtypes: ['23'], startTime: '07:00', endTime: '09:00', loopnr: '9902' }, { dagtypes: ['27'], startTime: '08:00', endTime: '09:00', loopnr: '9903' }] };
    expect(dienstDelen(d, '21')).toEqual([{ loop: '9901', begin: u(6), einde: u(10) }]);
    expect(dienstDelen(d, '23')).toEqual([{ loop: '9902', begin: u(7), einde: u(9) }]);
    expect(dienstDelen(d, '28')).toEqual([{ loop: '9903', begin: u(8), einde: u(9) }]);
  });
  it('de klok loopt door na middernacht, hoe het uur ook genoteerd is', () => {
    const nacht = [{ loop: '9901', begin: u(17), einde: u(25, 30) }];
    expect(dienstDelen({ startTime: '17:00', endTime: '01:30', loopnr: '9901' }, '21')).toEqual(nacht);
    expect(dienstDelen({ startTime: '17:00', endTime: '25:30', loopnr: '9901' }, '21')).toEqual(nacht);
    expect(dienstDelen({ startTime: '16:00', endTime: '24:20', loopnr: '9901', startTime2: '00:40', endTime2: '02:00', loopnr2: '9902' }, '21')[1]).toEqual({ loop: '9902', begin: u(24, 40), einde: u(26) });
  });
  it('een deel zonder loop of zonder uren telt niet', () => {
    expect(dienstDelen({ startTime: '06:00', endTime: '10:00', startTime2: '12:00', loopnr2: '9902' }, '21')).toEqual([]);
  });
});

describe('waar de ritten van een dagtype staan', () => {
  it.each([['21', ['21']], ['23', ['23', '21']], ['34', ['34', '31']], ['44', ['44', '34', '31']], ['26', ['26']], ['28', ['28', '27']], ['53', ['53', '51']]])('%s', (code, lijst) => {
    expect(ritDagtypes(code)).toEqual(lijst);
  });
});

describe('het uur op de dienstdag', () => {
  it('loopt door na middernacht en kent zomer- en wintertijd', () => {
    expect(klokMinuutOpDag(Date.parse('2026-06-15T10:00:00Z'), '2026-06-15')).toBe(u(12));
    expect(klokMinuutOpDag(Date.parse('2026-06-15T23:10:00Z'), '2026-06-15')).toBe(u(25, 10));
    expect(klokMinuutOpDag(Date.parse('2026-12-31T23:20:00Z'), '2026-12-31')).toBe(u(24, 20));
    // De klok gaat vooruit: 01:30 UTC is 03:30 op de klok, dus 27:30 van de dag ervoor.
    expect(klokMinuutOpDag(Date.parse('2027-03-28T01:30:00Z'), '2027-03-27')).toBe(u(27, 30));
    expect(klokMinuutOpDag(Date.parse('2026-06-15T10:00:00Z'), 'gisteren')).toBeNull();
  });
});
