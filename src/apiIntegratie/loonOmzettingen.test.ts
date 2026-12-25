// @vitest-environment node
import { KLOK_ISO } from './harnas';
import { beforeAll, describe, expect, it } from 'vitest';

let opslag: typeof import('../../api/_lib/loonStorage.js');
beforeAll(async () => { opslag = await import('../../api/_lib/loonStorage.js'); });

describe('Waarden van een looncode', () => {
  const invoer = {
    codeWeergave: 'Proef X', omschrijving: 'Testdienst', dienstType: 'lijn', inExport: true,
    easypayActiviteit: 'TST', easypayTypePrest: 73,
    tik1: '01:12', tik2: '04:23', tik3: '08:34', tik4: '11:45', tik5: '22:56', tik6: '25:07',
    lbRijtijd: 154, lbStat100At: 10, lbStat100Nat: 11, lbStat50Nat: 12, lbOnd: 13, lbAndWrk: 14, lbNacht: 15,
  } as const;
  const kolommen = {
    code: 'x7', code_weergave: 'Proef X', omschrijving: 'Testdienst', dienst_type: 'lijn', in_export: true,
    easypay_activiteit: 'TST', easypay_type_prest: 73,
    tik1: '01:12', tik2: '04:23', tik3: '08:34', tik4: '11:45', tik5: '22:56', tik6: '25:07',
    lb_rijtijd: 154, lb_stat100_at: 10, lb_stat100_nat: 11, lb_stat50_nat: 12, lb_ond: 13, lb_and_wrk: 14, lb_nacht: 15,
    bron: 'segments', updated_by: '88',
  };

  it('schrijft de zes tijden en zeven minutensoorten elk naar de eigen kolom', () => {
    expect(opslag.toDatabaseLoonCode(' X7 ', invoer, '88', 'segments')).toStrictEqual(kolommen);
  });

  it('leest ook getallen uit tekst en houdt weergave, bron en tijdstip apart', () => {
    expect(opslag.toLoonCode({
      ...kolommen, updated_at: KLOK_ISO, easypay_type_prest: '73', lb_rijtijd: '154', lb_stat100_at: '10',
      lb_stat100_nat: '11', lb_stat50_nat: '12', lb_ond: '13', lb_and_wrk: '14', lb_nacht: '15',
    })).toStrictEqual({ ...invoer, code: 'x7', bron: 'segments', updatedAt: KLOK_ISO });
  });

  it('schrijft ontbrekende tijden en minuten als null, met behoud van nul en nee', () => {
    expect(opslag.toDatabaseLoonCode('T', {
      codeWeergave: 'T', dienstType: 'ander', inExport: false, easypayActiviteit: 'A', easypayTypePrest: 0,
    }, null)).toStrictEqual({
      code: 't', code_weergave: 'T', omschrijving: null, dienst_type: 'ander', in_export: false,
      easypay_activiteit: 'A', easypay_type_prest: 0, bron: 'handmatig', updated_by: null,
      tik1: null, tik2: null, tik3: null, tik4: null, tik5: null, tik6: null,
      lb_rijtijd: null, lb_stat100_at: null, lb_stat100_nat: null, lb_stat50_nat: null, lb_ond: null, lb_and_wrk: null, lb_nacht: null,
    });
    const nul = {
      lbRijtijd: 0, lbStat100At: 0, lbStat100Nat: 0, lbStat50Nat: 0, lbOnd: 0, lbAndWrk: 0, lbNacht: 0,
    };
    const db = opslag.toDatabaseLoonCode('x7', { ...invoer, ...nul }, '88', 'segments');
    expect(db).toStrictEqual({
      ...kolommen, lb_rijtijd: 0, lb_stat100_at: 0, lb_stat100_nat: 0, lb_stat50_nat: 0, lb_ond: 0, lb_and_wrk: 0, lb_nacht: 0,
    });
    expect(opslag.toLoonCode(db)).toMatchObject(nul);
  });

  it('gebruikt de huidige terugvalwaarden bij ontbrekende, lege en null-kolommen', () => {
    const leeg = {
      code: '', codeWeergave: '', omschrijving: null, dienstType: undefined, inExport: false,
      easypayActiviteit: '', easypayTypePrest: 0, bron: 'handmatig', updatedAt: undefined,
      tik1: null, tik2: null, tik3: null, tik4: null, tik5: null, tik6: null,
      lbRijtijd: null, lbStat100At: null, lbStat100Nat: null, lbStat50Nat: null, lbOnd: null, lbAndWrk: null, lbNacht: null,
    };
    expect(opslag.toLoonCode({})).toStrictEqual(leeg);
    expect(opslag.toLoonCode({
      code: null, omschrijving: '', bron: null, updated_at: '', tik1: '', tik2: null, tik3: '', tik4: '', tik5: '', tik6: '',
      lb_rijtijd: '', lb_stat100_at: '', lb_stat100_nat: null, lb_stat50_nat: '', lb_ond: '', lb_and_wrk: '', lb_nacht: '',
    })).toStrictEqual(leeg);
  });
});

describe('Medewerker en dagafsluiting', () => {
  it('neemt alleen een uitdrukkelijke nee over bij de export en houdt nul apart van leeg', () => {
    expect(opslag.toLoonMedewerker({ user_id: 84, easypay_nr: '642', in_export: false }))
      .toStrictEqual({ userId: '84', easypayNr: 642, inExport: false });
    expect(opslag.toLoonMedewerker({})).toStrictEqual({ userId: '', easypayNr: null, inExport: true });
    for (const easypay_nr of ['', null, 0]) {
      expect(opslag.toLoonMedewerker({ user_id: 0, easypay_nr, in_export: null }))
        .toStrictEqual({ userId: '0', easypayNr: easypay_nr === 0 ? 0 : null, inExport: true });
    }
  });

  it('schrijft ook de bewerker en de klok, zonder een ontbrekend nummer als nul te bewaren', () => {
    for (const easypayNr of [642, 0, null, undefined]) {
      expect(opslag.toDatabaseLoonMedewerker('84', { easypayNr, inExport: false }, '17')).toStrictEqual({
        user_id: '84', easypay_nr: easypayNr === undefined ? null : easypayNr, in_export: false, updated_by: '17', updated_at: KLOK_ISO,
      });
    }
    expect(opslag.toDatabaseLoonMedewerker('83', { inExport: true }, null)).toStrictEqual({
      user_id: '83', easypay_nr: null, in_export: true, updated_by: null, updated_at: KLOK_ISO,
    });
  });

  it('houdt de drie tijdstippen, de drie gebruikers en de reden uit elkaar', () => {
    expect(opslag.toDagAfsluiting({
      datum: '2026-06-02', status: 'afgesloten', geopend_op: 'tijd-1', geopend_door: 7,
      afgesloten_op: 'tijd-2', afgesloten_door: 8, heropend_op: 'tijd-3', heropend_door: 9, heropend_reden: 'Test',
    })).toStrictEqual({
      datum: '2026-06-02', status: 'afgesloten', geopendOp: 'tijd-1', geopendDoor: '7',
      afgeslotenOp: 'tijd-2', afgeslotenDoor: '8', heropendOp: 'tijd-3', heropendDoor: '9', heropendReden: 'Test',
    });
    const leeg = {
      datum: '', status: 'open', geopendOp: '', geopendDoor: null, afgeslotenOp: null, afgeslotenDoor: null,
      heropendOp: null, heropendDoor: null, heropendReden: null,
    };
    expect(opslag.toDagAfsluiting({})).toStrictEqual(leeg);
    expect(opslag.toDagAfsluiting({ status: 'anders', geopend_door: '', afgesloten_op: null, heropend_reden: '' })).toStrictEqual(leeg);
  });

  it.each(['7', null])('schrijft bij openen uitsluitend de dag, de open status en de opener %s', geopendDoor => {
    expect(opslag.toDatabaseDagAfsluiting({ datum: '2026-06-02', geopendDoor }))
      .toStrictEqual({ datum: '2026-06-02', status: 'open', geopend_door: geopendDoor });
  });
});

const vlaggen = [
  ['qualOngeval', 'qual_ongeval'], ['qualPanne', 'qual_panne'],
  ['qualVerkeersovertreding', 'qual_verkeersovertreding'], ['qualKlantklacht', 'qual_klantklacht'],
  ['qualAdmfout', 'qual_admfout'], ['qualInterneklacht', 'qual_interneklacht'],
  ['qualVertragingDrSchuld', 'qual_vertraging_dr_schuld'], ['qualRitNtGeredenDrSchuld', 'qual_rit_nt_gereden_dr_schuld'],
] as const;
const uit = Object.fromEntries(vlaggen.map(([naam]) => [naam, false]));
const bewerker = { bewerkt_door: '18', bewerkt_op: KLOK_ISO };

describe('Dagprestatie', () => {
  it('leest alle velden en de drie soorten minuten afzonderlijk', () => {
    expect(opslag.toDagPrestatie({
      id: 45, datum: '2026-06-11', user_id: 37, volgnr: '3', planning_code: 'X1', gereden_code: 'X2',
      overmin: '-4', overmin_nacht: '8', overmin_extra: '17', onv_premie: true,
      opmerking: 'Proef', bewerkt_op: 'tijd', bewerkt_door: 18,
    })).toStrictEqual({
      id: '45', datum: '2026-06-11', userId: '37', volgnr: 3, planningCode: 'X1', geredenCode: 'X2',
      overmin: -4, overminNacht: 8, overminExtra: 17, onvPremie: true, ...uit,
      opmerking: 'Proef', bewerktOp: 'tijd', bewerktDoor: '18',
    });
  });

  it('leest ontbrekende gegevens anders dan een expliciete nul', () => {
    const leeg = {
      id: '', datum: '', userId: '', volgnr: 1, planningCode: null, geredenCode: null,
      overmin: 0, overminNacht: 0, overminExtra: 0, onvPremie: false, ...uit,
      opmerking: null, bewerktOp: null, bewerktDoor: null,
    };
    expect(opslag.toDagPrestatie({})).toStrictEqual(leeg);
    expect(opslag.toDagPrestatie({ volgnr: null, gereden_code: '', planning_code: null, opmerking: '' })).toStrictEqual(leeg);
    expect(opslag.toDagPrestatie({ id: 0, volgnr: 0, gereden_code: 0 })).toStrictEqual({ ...leeg, id: '0', volgnr: 0, geredenCode: '0' });
  });

  it('schrijft bij een nieuwe rij beide codes en het volgnummer', () => {
    const vast = { datum: '2026-06-11', userId: '37', volgnr: 3 };
    for (const [planningCode, geredenCode] of [['X1', 'X2'], [null, null], ['', '']]) {
      expect(opslag.toDatabaseDagPrestatieNieuw({ ...vast, planningCode, geredenCode })).toStrictEqual({
        datum: vast.datum, user_id: '37', volgnr: 3, planning_code: planningCode, gereden_code: geredenCode,
      });
    }
  });

  it('schrijft bij een lege wijziging uitsluitend de bewerker en tijd', () => {
    expect(opslag.toDatabaseDagPrestatiePatch({}, null)).toStrictEqual({ bewerkt_door: null, bewerkt_op: KLOK_ISO });
    expect(opslag.toDatabaseDagPrestatiePatch({ overmin: undefined, geredenCode: undefined, opmerking: undefined }, '18'))
      .toStrictEqual(bewerker);
  });

  it.each(vlaggen)('leest en wijzigt %s afzonderlijk, ook bij uitzetten', (naam, kolom) => {
    for (const waarde of [true, false]) {
      expect(opslag.toDagPrestatie({ [kolom]: waarde })).toMatchObject({ ...uit, [naam]: waarde, onvPremie: false });
      expect(opslag.toDatabaseDagPrestatiePatch({ [naam]: waarde }, '18')).toStrictEqual({ ...bewerker, [kolom]: waarde });
    }
  });

  it.each([
    ['geredenCode', 'gereden_code', ['X2', null, '']], ['opmerking', 'opmerking', ['Proef', null, '']],
    ['overmin', 'overmin', [-600, 0]], ['overminNacht', 'overmin_nacht', [23, 0]],
    ['overminExtra', 'overmin_extra', [600, 0]], ['onvPremie', 'onv_premie', [true, false]],
  ] as const)('schrijft alleen %s en de gegevens van de bewerker', (naam, kolom, waarden) => {
    for (const waarde of waarden) {
      expect(opslag.toDatabaseDagPrestatiePatch({ [naam]: waarde }, '18')).toStrictEqual({ ...bewerker, [kolom]: waarde });
    }
  });
});
