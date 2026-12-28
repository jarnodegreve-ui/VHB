// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { dienstDelen, dienstOpNu, koppel, type DagRit, type DagStand } from '../../api/_lib/liveBussen/dienst';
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
    expect(uit.waarom).toBeNull();
  });
  it('dezelfde loop hoort in de namiddag bij de andere dienst', () => {
    expect(koppel(dag({ diensten: [D1, D2], verwacht: new Set(['901', '902']), ritten }), '9901', '20', u(14, 20)).dienst).toBe('902');
  });
  it('de enige kandidaat is geen dienst als de dekking hem die dag niet verwacht', () => {
    // De dienst van een schooldag op een vakantiedag waarop de echte dienst geen loop draagt.
    expect(koppel(dag({ diensten: [D1], verwacht: new Set(['931']) }), '9901', '12', u(10, 20))).toMatchObject({ dienst: null, waarom: 'bronnen spreken elkaar tegen' });
  });
  it('twee kandidaten: de dekking en de dienstopbouw samen beslissen, de dekking nooit alleen', () => {
    const van931 = [[rit('931', '9901', '12', u(10), u(10, 50))]];
    expect(koppel(dag({ diensten: [D1, D3], verwacht: new Set(['931']), ritten: van931 }), '9901', '12', u(10, 20)).dienst).toBe('931');
    expect(koppel(dag({ diensten: [D1, D3], verwacht: new Set(['931']) }), '9901', '12', u(10, 20))).toEqual({ dienst: null, rit: null, volgende: null, laatste: false, waarom: 'meer dan één dienst' });
  });
  it('dezelfde rit onder twee dienstnummers: geen dienst, ook als de dekking er maar één verwacht', () => {
    // 971 is 901 met een extra rit. De dekking voorspelt 901, maar vandaag kan 971 rijden.
    const beide = [[rit('901', '9901', '12', u(10), u(10, 50)), rit('971', '9901', '12', u(10), u(10, 50)), rit('901', '9901', '14', u(11), u(11, 50), 'Dorp B', 'Dorp A')]];
    const stand = dag({ diensten: [D1, dienst('971', ['9901', u(6), u(13)])], verwacht: new Set(['901']), ritten: beide });
    expect(koppel(stand, '9901', '12', u(10, 20))).toMatchObject({ dienst: null, rit: { naar: 'Dorp B' }, volgende: null, waarom: 'meer dan één dienst' });
    // De rit die alleen 901 rijdt, zegt het wel.
    expect(koppel(stand, '9901', '14', u(11, 20)).dienst).toBe('901');
  });
  it('blijven er twee over, dan geen dienst, wel van en naar als de ritten gelijk zijn', () => {
    const dubbel = [[rit('901', '9901', '12', u(10), u(10, 50)), rit('971', '9901', '12', u(10), u(10, 50))]];
    const uit = koppel(dag({ diensten: [D1, dienst('971', ['9901', u(6), u(13)])], verwacht: new Set(['901', '971']), ritten: dubbel }), '9901', '12', u(10, 20));
    expect(uit.dienst).toBeNull();
    expect(uit.rit).toMatchObject({ naar: 'Dorp B' });
  });
  it('de dienstopbouw noemt een andere dienst: geen dienst, geen van en naar', () => {
    const anders = [[rit('955', '9901', '12', u(10), u(10, 50))]];
    expect(koppel(dag({ diensten: [D1], verwacht: new Set(['901']), ritten: anders }), '9901', '12', u(10, 20))).toEqual({ dienst: null, rit: null, volgende: null, laatste: false, waarom: 'bronnen spreken elkaar tegen' });
  });
  it('de dienstopbouw kent de loop maar niet deze rit op dit uur: geen dienst', () => {
    const stand = dag({ diensten: [D1], verwacht: new Set(['901']), ritten });
    expect(koppel(stand, '9901', '99', u(10, 20)).dienst).toBeNull();
    expect(koppel(stand, '9901', '12', u(9, 30)).dienst).toBeNull();
  });
  it('de dienstopbouw kent de loop niet: dan volstaat de dekking als er maar één kandidaat is, zonder van en naar', () => {
    const uit = koppel(dag({ diensten: [D1], verwacht: new Set(['901']), ritten: [[rit('955', '9955', '12', u(10), u(10, 50))]] }), '9901', '12', u(10, 20));
    expect(uit).toEqual({ dienst: '901', rit: null, volgende: null, laatste: false, waarom: null });
  });
  it('de dekking zegt niets: alleen een dienst als de dienstopbouw ze bevestigt', () => {
    expect(koppel(dag({ diensten: [D1] }), '9901', '12', u(10, 20))).toMatchObject({ dienst: null, waarom: 'te weinig bronnen' });
    expect(koppel(dag({ diensten: [D1], ritten }), '9901', '12', u(10, 20)).dienst).toBe('901');
  });
  it('geen kandidaat: niets, ook geen van en naar uit een dienstopbouw die er alleen voor staat', () => {
    expect(koppel(dag({ diensten: [], ritten }), '9901', '12', u(10, 20))).toEqual({ dienst: null, rit: null, volgende: null, laatste: false, waarom: 'loop niet gekend' });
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
  it('noemt het dagtype zelf één dienst voor de rit, dan telt het andere nummer van het basisdagtype niet mee', () => {
    // Op woensdag heet dienst 901 er 923, met dezelfde ritten.
    const eigen = [rit('923', '9901', '12', u(10), u(10, 50))];
    const basis = [rit('901', '9901', '12', u(10), u(10, 50))];
    const D923 = dienst('923', ['9901', u(6), u(13)]);
    const op = (o: Partial<DagStand>) => koppel(dag({ diensten: [D1, D923], verwacht: new Set(['923']), ritten: [eigen, basis], ...o }), '9901', '12', u(10, 20)).dienst;
    expect(op({})).toBe('923');
    // Bestaat dat nummer niet meer in het dienstoverzicht, of verwacht de dekking het andere, dan geen van beide.
    expect(op({ diensten: [D1], verwacht: new Set(['901']) })).toBeNull();
    expect(op({ verwacht: new Set(['901']) })).toBeNull();
  });
  it('dezelfde rit twee keer op een ochtend: het uur beslist, en te ver van beide is geen van beide', () => {
    const twee = [[rit('901', '9901', '21', u(7), u(7, 30), 'Dorp A', 'Dorp C'), rit('901', '9901', '21', u(8, 8), u(8, 38), 'Dorp A', 'Dorp D')]];
    const stand = dag({ diensten: [D1], verwacht: new Set(['901']), ritten: twee });
    expect(koppel(stand, '9901', '21', u(7, 10)).rit).toMatchObject({ naar: 'Dorp C' });
    expect(koppel(stand, '9901', '21', u(8, 10)).rit).toMatchObject({ naar: 'Dorp D' });
    expect(koppel(stand, '9901', '21', u(7, 50))).toEqual({ dienst: null, rit: null, volgende: null, laatste: false, waarom: 'bronnen spreken elkaar tegen' });
  });
  it('drie minuten speling rond een rit, geen vier', () => {
    const stand = dag({ diensten: [D1], verwacht: new Set(['901']), ritten });
    expect(koppel(stand, '9901', '12', u(9, 57)).dienst).toBe('901');
    expect(koppel(stand, '9901', '12', u(9, 56)).dienst).toBeNull();
    expect(koppel(stand, '9901', '14', u(11, 53)).dienst).toBe('901');
    expect(koppel(stand, '9901', '14', u(11, 54)).dienst).toBeNull();
  });
});

describe('de volgende rit', () => {
  const D1 = dienst('901', ['9901', u(6), u(13)]);
  const D2 = dienst('902', ['9901', u(13), u(21)]);
  const R12 = rit('901', '9901', '12', u(10), u(10, 50));
  const R14 = rit('901', '9901', '14', u(11), u(11, 50), 'Dorp B', 'Dorp A');
  const R20 = rit('902', '9901', '20', u(14), u(14, 50));
  const na12 = (o: Partial<DagStand>) => koppel(dag({ diensten: [D1, D2], verwacht: new Set(['901', '902']), ritten: [[R12, R14, R20]], ...o }), '9901', '12', u(10, 20));

  it('de eerste van de loop, ook als een andere dienst haar rijdt', () => {
    expect(na12({ ritten: [[R20, R12]] })).toMatchObject({ volgende: { rit: '20' }, laatste: false });
  });
  it('een rit van een dienst die vandaag niet rijdt is de volgende niet, en de rit erna evenmin', () => {
    const vreemd = rit('971', '9901', '13', u(10, 55), u(11, 20), 'Dorp B', 'Dorp Z');
    expect(na12({ ritten: [[R12, vreemd, R14]] })).toMatchObject({ dienst: '901', volgende: null, laatste: false });
    // Staat de dienst niet in het dienstoverzicht van die dag, dan evenmin.
    expect(na12({ diensten: [D1], ritten: [[R12, R20]] })).toMatchObject({ dienst: '901', volgende: null, laatste: false });
  });
  it('twee ritten op hetzelfde uur naar een andere plaats: we weten het niet', () => {
    expect(na12({ ritten: [[R12, R14, { ...R14, naar: 'Dorp Z' }]] })).toMatchObject({ volgende: null, laatste: false });
    expect(na12({ ritten: [[R12, R14, { ...R14, dienst: '971' }]] })).toMatchObject({ volgende: { naar: 'Dorp A' } });
  });
  it('de dekking zegt niets: alleen de dienst die nu rijdt telt voor de volgende rit', () => {
    expect(na12({ verwacht: null })).toMatchObject({ dienst: '901', volgende: { rit: '14' } });
    // Welke dienst de loop dan overneemt weten we niet.
    expect(na12({ verwacht: null, ritten: [[R12, R20]] })).toMatchObject({ dienst: '901', volgende: null, laatste: false });
  });
  it('een rit van een zusterdienst die wel in het overzicht staat is de volgende niet', () => {
    const extra = rit('971', '9901', '13', u(10, 55), u(11, 20), 'Dorp B', 'Dorp Z');
    const D971 = dienst('971', ['9901', u(6), u(13)]);
    expect(na12({ diensten: [D1, D971], ritten: [[R12, extra, R14]] })).toMatchObject({ dienst: '901', volgende: null, laatste: false });
    // Staat de rit van nu onder allebei, dan kiest de dekking ook de volgende niet.
    const beide = [R12, { ...R12, dienst: '971' }];
    expect(na12({ diensten: [D1, D971], verwacht: new Set(['971']), ritten: [[...beide, extra, R14]] })).toMatchObject({ dienst: null, rit: { rit: '12' }, volgende: null, laatste: false });
    // Rijden ze haar allebei, of neemt een andere dienst over, dan is ze zeker.
    expect(na12({ diensten: [D1, D971], ritten: [[...beide, R14, { ...R14, dienst: '971' }]] })).toMatchObject({ dienst: null, volgende: { rit: '14' } });
    expect(na12({ diensten: [D1, D971, D2], ritten: [[...beide, R20]] })).toMatchObject({ dienst: null, volgende: { rit: '20' } });
  });
  it('rijdt de dienst nog een rit zonder loopnummer, dan weten we de volgende niet en is dit niet de laatste', () => {
    const zonder = rit('901', '', '31', u(11, 5), u(11, 40), 'Dorp B', 'Dorp C');
    expect(na12({ ritten: [[R12, zonder]] })).toMatchObject({ dienst: '901', volgende: null, laatste: false });
    expect(na12({ ritten: [[R12, zonder, R20]] })).toMatchObject({ volgende: null, laatste: false });
    // Een van een andere dienst zegt niets over deze loop.
    expect(na12({ ritten: [[R12, { ...zonder, dienst: '905' }]] })).toMatchObject({ volgende: null, laatste: true });
  });
  it('"laatste" alleen als geen enkel dagtype nog een rit van de loop kent', () => {
    expect(na12({ ritten: [[R12]] })).toMatchObject({ volgende: null, laatste: true });
    // De woensdag geeft alleen haar afwijkende dienst mee: de rest staat op het basisdagtype.
    expect(na12({ ritten: [[R12], [R20]] })).toMatchObject({ volgende: { rit: '20' }, laatste: false });
    // De gewone ritten van een dienst die vandaag afwijkt tellen niet.
    expect(na12({ ritten: [[R12], [R14]] })).toMatchObject({ volgende: null, laatste: true });
  });
});

describe('een bus die na haar rit aangemeld blijft', () => {
  const D1 = dienst('901', ['9901', u(6), u(13)]);
  const ritten = [[rit('901', '9901', '12', u(10), u(10, 50)), rit('901', '9901', '14', u(12), u(12, 50), 'Dorp B', 'Dorp A')]];
  const na = (nr: string, minuut: number, klaar: number | null) => koppel(dag({ diensten: [D1], verwacht: new Set(['901']), ritten }), '9901', nr, minuut, klaar);
  const NIETS = { dienst: null, rit: null, volgende: null, laatste: false, waarom: 'rit voorbij' };

  it('tussen twee ritten blijft alles staan, tot een kwartier na het uur van de volgende', () => {
    expect(na('12', u(10, 50), u(11, 40))).toMatchObject({ dienst: '901', rit: { rit: '12' }, volgende: { rit: '14' } });
    expect(na('12', u(10, 50), u(12, 15))).toMatchObject({ dienst: '901', volgende: { rit: '14' } });
    expect(na('12', u(10, 50), u(12, 16))).toEqual(NIETS);
  });
  it('na het einde van de dienst is het niet meer die dienst, en na een kwartier ook die rit niet meer', () => {
    expect(na('14', u(12, 50), u(13))).toMatchObject({ dienst: '901', laatste: true });
    expect(na('14', u(12, 50), u(13, 1))).toMatchObject({ dienst: null, rit: { rit: '14' }, laatste: true, waarom: 'rit voorbij' });
    expect(na('14', u(12, 50), u(13, 6))).toEqual(NIETS);
    expect(na('14', u(12, 50), u(16))).toEqual(NIETS);
  });
  it('een rit die nog loopt houdt haar dienst, ook als ze ver over haar uur gaat', () => {
    expect(na('14', u(12, 50), null)).toMatchObject({ dienst: '901', rit: { rit: '14' } });
  });
  it('ook zonder dienstopbouw stopt de dienst op zijn einde', () => {
    const stand = dag({ diensten: [D1], verwacht: new Set(['901']) });
    expect([u(13), u(13, 1)].map((klaar) => koppel(stand, '9901', '14', u(12, 50), klaar).dienst)).toEqual(['901', null]);
  });
});

describe('de dienst uit de planning', () => {
  const D1 = dienst('901', ['9901', u(6), u(13)]);
  const D2 = dienst('902', ['9901', u(13, 30), u(21)]);
  // Dezelfde loop op dezelfde uren, voor een andere dagsoort.
  const D3 = dienst('931', ['9901', u(6), u(21)]);
  const R12 = rit('901', '9901', '12', u(10), u(10, 50));
  const R14 = rit('901', '9901', '14', u(11), u(11, 50), 'Dorp B', 'Dorp A');
  const R20 = rit('902', '9901', '20', u(14), u(14, 50));
  const op = (nummers: string[], ritten: DagRit[] = [], o: Partial<DagStand> = {}, onbekend: string[] = []) => dag({ diensten: [D1, D2, D3], gepland: { nummers: new Set(nummers), ritten, onbekend: new Set(onbekend) }, ...o });
  const NIETS = { dienst: null, rit: null, volgende: null, laatste: false };

  it('de ene geplande dienst met deze loop op dit uur, ook zonder dienstopbouw en wat de dekking ook zegt', () => {
    expect(koppel(op(['901', '902']), '9901', '12', u(10, 20))).toEqual({ ...NIETS, dienst: '901', waarom: null });
    expect(koppel(op(['901', '902']), '9901', '20', u(14, 20)).dienst).toBe('902');
    expect(koppel(op(['931']), '9901', '12', u(10, 20)).dienst).toBe('931');
    expect(koppel(op(['901'], [], { verwacht: new Set(['931']) }), '9901', '12', u(10, 20)).dienst).toBe('901');
  });
  it('de dienst staat open of er zijn er twee: geen dienst, en nooit een andere in de plaats', () => {
    expect(koppel(op(['902']), '9901', '12', u(10, 20))).toEqual({ ...NIETS, waarom: 'niet in de planning' });
    expect(koppel(op(['901', '931'], [R12]), '9901', '12', u(10, 20))).toEqual({ ...NIETS, waarom: 'meer dan één dienst' });
    expect(koppel(op(['901']), '9977', '12', u(10, 20))).toEqual({ ...NIETS, waarom: 'loop niet gekend' });
    // Tussen de twee diensten in rijdt er geen.
    expect(koppel(op(['901', '902']), '9901', '14', u(13, 10)).dienst).toBeNull();
  });
  it('de dienstopbouw vult van, naar en de volgende rit aan', () => {
    expect(koppel(op(['901', '902'], [R12, R14, R20]), '9901', '12', u(10, 20))).toEqual({ dienst: '901', rit: R12, volgende: R14, laatste: false, waarom: null });
    expect(koppel(op(['901', '902'], [R12, R14, R20]), '9901', '14', u(11, 20))).toMatchObject({ dienst: '901', volgende: { rit: '20' } });
    expect(koppel(op(['901', '902'], [R12, R14, R20]), '9901', '20', u(14, 20))).toMatchObject({ dienst: '902', volgende: null, laatste: true });
  });
  it('wat er ook in de dienstopbouw staat, de dienst blijft dezelfde als zonder', () => {
    const vreemd = [
      [], [R12], [rit('955', '9901', '12', u(10), u(10, 50))], [{ ...R12, naar: 'Dorp Z' }, R12], [{ ...R12, loop: '9977' }], [{ ...R12, begin: u(15), einde: u(16) }],
      [{ ...R12, einde: u(13, 20) }], [R20, R14], [{ ...R12, begin: u(9), einde: u(9, 30) }],
    ];
    for (const ritten of vreemd) for (const nummers of [['901'], ['902'], ['901', '902'], ['901', '931']]) for (const minuut of [u(9, 58), u(10, 20), u(10, 50), u(13, 10), u(14, 20)]) for (const klaar of [null, u(11), u(12, 59), u(13, 1), u(22)]) {
      const zonder = koppel(op(nummers), '9901', '12', minuut, klaar);
      for (const eigen of [[], [ritten]]) {
        const met = koppel(op(nummers, ritten, { ritten: eigen }), '9901', '12', minuut, klaar);
        expect([met.dienst, met.waarom], JSON.stringify([ritten, nummers, minuut, klaar])).toEqual([zonder.dienst, zonder.waarom]);
      }
    }
  });
  it('van en naar alleen als de rit in de uren van de dienst past en er maar één is', () => {
    const zonder = { ...NIETS, dienst: '901', waarom: null };
    // Een bestand van een vorige dienstregeling: de rit loopt door na het einde van het deel, of begint ervoor.
    expect(koppel(op(['901'], [{ ...R12, begin: u(12, 30), einde: u(13, 20) }]), '9901', '12', u(12, 40))).toEqual(zonder);
    expect(koppel(op(['901'], [{ ...R12, begin: u(5, 40), einde: u(6, 20) }]), '9901', '12', u(6, 10))).toEqual(zonder);
    expect(koppel(op(['901'], [R12, { ...R12, naar: 'Dorp Z' }]), '9901', '12', u(10, 20))).toEqual(zonder);
    expect(koppel(op(['901'], [{ ...R12, rit: '13' }]), '9901', '12', u(10, 20))).toEqual(zonder);
    // Dezelfde rit onder een andere geplande dienst is geen rit van deze.
    expect(koppel(op(['901', '902'], [{ ...R12, dienst: '902' }]), '9901', '12', u(10, 20))).toEqual(zonder);
  });
  it('de volgende rit alleen als ze zeker is', () => {
    const na12 = (nummers: string[], ritten: DagRit[], o: Partial<DagStand> = {}) => koppel(op(nummers, ritten, o), '9901', '12', u(10, 20));
    // 902 staat open: haar rit komt er wel, maar we weten niet met wie of waarmee.
    expect(na12(['901'], [R12], { ritten: [[R12, R20]] })).toMatchObject({ dienst: '901', volgende: null, laatste: false });
    // Een geplande dienst waarvan het bestand de ritten niet kent, zit ertussen of komt erna.
    const D5 = dienst('905', ['9901', u(21, 10), u(23)]);
    const R50 = rit('905', '9901', '50', u(21, 20), u(21, 50));
    expect(na12(['901', '902'], [R12])).toMatchObject({ volgende: null, laatste: false });
    expect(na12(['901', '902', '905'], [R12, R50], { diensten: [D1, D2, D5] })).toMatchObject({ volgende: null, laatste: false });
    // Een rit die niet in de uren van haar dienst past, of zonder loopnummer.
    expect(na12(['901', '902'], [R12, { ...R20, begin: u(13, 10) }])).toMatchObject({ volgende: null, laatste: false });
    expect(na12(['901'], [R12, { ...R14, loop: '' }])).toMatchObject({ volgende: null, laatste: false });
    // De rit van een dienst die vandaag door een geplande vervangen is, houdt niets tegen.
    expect(na12(['931'], [{ ...R12, dienst: '931' }, { ...R14, dienst: '931' }], { ritten: [[R12, { ...R14, begin: u(10, 55) }]] })).toMatchObject({ dienst: '931', volgende: { rit: '14', begin: u(11) } });
  });
  it('een open dienst waarvan de dienstopbouw niet zegt of hij vandaag rijdt: geen volgende en geen laatste rit', () => {
    const D5 = dienst('905', ['9901', u(21, 10), u(23)]);
    const R50 = rit('905', '9901', '50', u(21, 20), u(21, 50));
    const na14 = (nummers: string[], onbekend: string[]) => koppel(op(nummers, [R14, R50].filter((r) => nummers.includes(r.dienst)), { diensten: [D1, D2, D3, D5] }, onbekend), '9901', '14', u(11, 20));
    expect(na14(['901'], [])).toMatchObject({ dienst: '901', laatste: true });
    // 902 rijdt straks deze loop, tussen 901 en 905 in, maar staat open.
    expect(na14(['901'], ['902'])).toMatchObject({ dienst: '901', rit: { rit: '14' }, volgende: null, laatste: false });
    expect(na14(['901', '905'], ['902'])).toMatchObject({ dienst: '901', volgende: null, laatste: false });
    // Wat al gedekt is door een geplande dienst, of vroeger of op een andere loop valt, houdt niets tegen.
    const vroeg = [dienst('971', ['9901', u(6), u(11)]), dienst('701', ['9977', u(14), u(20)]), dienst('702', ['9901', u(7), u(12, 30)])];
    expect(koppel(op(['901'], [R12, R14], { diensten: [D1, ...vroeg] }, ['971', '701', '702']), '9901', '12', u(10, 20))).toMatchObject({ volgende: { rit: '14' } });
    expect(koppel(op(['901'], [R14], { diensten: [D1, ...vroeg] }, ['971', '701', '702']), '9901', '14', u(11, 20))).toMatchObject({ laatste: true });
  });
  it('een mogelijk open dienst telt alleen op uren na deze rit, vóór de volgende, die geen geplande dienst dekt', () => {
    const na14 = (delen: [number, number], andere: [string, number, number][] = [], ritten: DagRit[] = []) => koppel(op(['901', ...andere.map((a) => a[0])], [R14, ...ritten],
      { diensten: [...andere.map(([nr, b, e]) => dienst(nr, ['9901', b, e])), D1, dienst('971', ['9901', ...delen])] }, ['971']), '9901', '14', u(11, 20));
    // 901 dekt tot en met 13.00 uur: de minuut erna is de eerste vrije.
    expect(na14([u(12), u(13)]).laatste).toBe(true);
    expect(na14([u(12), u(13, 1)]).laatste).toBe(false);
    expect(na14([u(5), u(12)]).laatste).toBe(true);
    // Sluit de volgende geplande dienst aan, dan is er geen gat; ligt er een minuut tussen, dan wel.
    const R22 = rit('902', '9901', '22', u(15), u(15, 50));
    expect(na14([u(6), u(21)], [['902', u(13, 1), u(21)]], [R22])).toMatchObject({ volgende: { rit: '22' } });
    expect(na14([u(6), u(21)], [['902', u(13, 2), u(21)]], [R22])).toMatchObject({ volgende: null });
    // Wat pas na de volgende rit komt, maakt die niet onzeker.
    expect(na14([u(21, 30), u(23)], [['902', u(13, 30), u(21)]], [R22])).toMatchObject({ volgende: { rit: '22' }, laatste: false });
  });
  it('op de minuut waarop een geplande en een open dienst elkaar aflossen: geen dienst', () => {
    const D6 = dienst('702', ['9901', u(13), u(21)]);
    for (const nummer of ['901', '702']) {
      expect(koppel(op([nummer], [], { diensten: [D1, D6] }), '9901', '12', u(13)), nummer).toEqual({ ...NIETS, waarom: 'meer dan één dienst' });
    }
    expect(koppel(op(['901'], [], { diensten: [D1, D6] }), '9901', '12', u(12, 59)).dienst).toBe('901');
    expect(koppel(op(['702'], [], { diensten: [D1, D6] }), '9901', '12', u(13, 1)).dienst).toBe('702');
    // Overlappen ze gewoon, dan beslist de planning.
    expect(koppel(op(['901']), '9901', '12', u(13)).dienst).toBe('901');
    const langer = dienst('901', ['9901', u(6), u(14)]);
    expect(koppel(op(['702'], [], { diensten: [langer, D6] }), '9901', '12', u(13)).dienst).toBe('702');
  });
  it('een rit zonder loopnummer van een andere dienst op deze loop: geen latere rit in de plaats', () => {
    const zonderLoop = { ...R20, loop: '' };
    const R22 = rit('902', '9901', '22', u(15), u(15, 50));
    const na14 = (nummers: string[], o: Partial<DagStand> = {}) => koppel(op(nummers, [R14, zonderLoop, R22].filter((r) => nummers.includes(r.dienst)), o), '9901', '14', u(11, 20));
    expect(na14(['901', '902'])).toMatchObject({ dienst: '901', volgende: null, laatste: false });
    // Ook als die dienst openstaat.
    expect(na14(['901'], { ritten: [[R14, zonderLoop]] })).toMatchObject({ volgende: null, laatste: false });
    // Rijdt die dienst dan een andere loop, dan is het haar zaak niet.
    expect(na14(['901'], { diensten: [D1, dienst('902', ['9977', u(13, 30), u(21)])], ritten: [[R14, zonderLoop]] })).toMatchObject({ laatste: true });
  });
  it('een bus die na haar rit aangemeld blijft: de dienst stopt op zijn einde, van en naar na een kwartier', () => {
    const stand = op(['901'], [R12, { ...R14, begin: u(12), einde: u(12, 50) }]);
    expect(koppel(stand, '9901', '12', u(10, 50), u(12, 15))).toMatchObject({ dienst: '901', rit: { rit: '12' }, volgende: { rit: '14' } });
    expect(koppel(stand, '9901', '12', u(10, 50), u(12, 16))).toEqual({ ...NIETS, dienst: '901', waarom: null });
    expect(koppel(stand, '9901', '14', u(12, 50), u(13, 1))).toMatchObject({ dienst: null, rit: { rit: '14' }, waarom: 'rit voorbij' });
    expect(koppel(stand, '9901', '14', u(12, 50), u(13, 6))).toEqual({ ...NIETS, waarom: 'rit voorbij' });
  });
  it('een rit na middernacht hoort bij de dienst van de avond ervoor', () => {
    const N = dienst('909', ['9901', u(17), u(25, 30)]);
    expect(koppel(op(['909'], [rit('909', '9901', '70', u(24, 40), u(25, 10))], { diensten: [N] }), '9901', '70', u(24, 50))).toMatchObject({ dienst: '909', rit: { naar: 'Dorp B' }, laatste: true });
  });
});

describe('de dienst zonder uren van De Lijn', () => {
  const D1 = dienst('901', ['9901', u(6), u(13)]);
  const D2 = dienst('902', ['9901', u(15), u(21)]);
  const D3 = dienst('931', ['9901', u(13), u(21)]);
  const op = (nummers: string[], diensten = [D1, D2, D3], ritten: DagRit[] = []) => dag({ diensten, gepland: { nummers: new Set(nummers), ritten, onbekend: new Set() } });

  it('de ene geplande dienst met deze loop, op het uur van nu', () => {
    expect(dienstOpNu(op(['901', '955']), '9901', u(10))).toBe('901');
    expect(dienstOpNu(op(['901']), '9977', u(10))).toBeNull();
    expect(dienstOpNu(dag({ diensten: [D1], verwacht: new Set(['901']) }), '9901', u(10))).toBeNull();
  });
  it('twee geplande diensten met deze loop op één dag: geen van beide, ook niet op uren die niet overlappen', () => {
    for (const minuut of [u(10), u(14), u(16)]) expect(dienstOpNu(op(['901', '902']), '9901', minuut)).toBeNull();
    // Rijdt de tweede een andere loop, dan stoort die niet.
    expect(dienstOpNu(op(['901', '902'], [D1, dienst('902', ['9977', u(15), u(21)])]), '9901', u(10))).toBe('901');
    // Ook als de loop pas in een later deel van de andere dienst staat.
    expect(dienstOpNu(op(['901', '902'], [D1, dienst('902', ['9977', u(6), u(13)], ['9901', u(15), u(21)])]), '9901', u(10))).toBeNull();
  });
  it('dezelfde regel als met uren: geen dienst op de minuut waarop een niet-geplande dienst hem aflost', () => {
    expect(dienstOpNu(op(['901']), '9901', u(12, 59))).toBe('901');
    expect(dienstOpNu(op(['901']), '9901', u(13))).toBeNull();
    expect(dienstOpNu(op(['901'], [D1, D2]), '9901', u(13))).toBe('901');
  });
  it('wat er in de dienstopbouw staat verandert niets', () => {
    for (const ritten of [[rit('955', '9901', '', u(9), u(11))], [rit('901', '9901', '12', u(12, 30), u(13, 30))]]) expect(dienstOpNu(op(['901'], [D1], ritten), '9901', u(10))).toBe('901');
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
