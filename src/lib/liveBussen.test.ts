import { describe, expect, it } from 'vitest';
import type { LiveBus, LiveBussenAntwoord } from '../../shared/liveBussen';
import { plaatsLeeftijd, stiptheid } from '../../shared/liveBussen';
import {
  busNaam, eigenRit, kaartVertraging, minutenGeleden, nieuwsteStand, schermStaat, sorteerBussen, tellingTekst, verdeelOpLeeftijd, vertragingTekst,
} from './liveBussen';

/** Alle nummers, diensten en plaatsen in dit bestand zijn verzonnen. */
const NU = Date.parse('2026-06-15T10:00:00Z');
const iso = (secondenGeleden: number) => new Date(NU - secondenGeleden * 1000).toISOString();
const bus = (nummer: string, o: Partial<LiveBus> = {}): LiveBus => ({
  bus: nummer, dag: '2026-06-15', lat: 51, lon: 3.5, richting: 90, gemeten: iso(20), loop: '9901', dienst: '901',
  van: 'Oosterdam', naar: 'Westkapel', vertrek: '11:30', aankomst: '12:20', vertraging: 0, vertrektOm: null, volgende: null, laatsteRit: false, ...o,
});
const stand = (o: Partial<LiveBussenAntwoord> = {}): LiveBussenAntwoord => ({ staat: 'vers', nu: iso(0), opgehaald: iso(5), bussen: [bus('990001')], zonderPlaats: [], ...o });

describe('de grenzen', () => {
  it('vijf minuten is te laat, twee minuten te vroeg krijgt dezelfde aandacht', () => {
    expect([null, 0, 4, 5, -1, -2].map(stiptheid)).toEqual(['onbekend', 'op_tijd', 'op_tijd', 'laat', 'op_tijd', 'vroeg']);
  });
  it('na drie minuten is een plaats oud, na een kwartier is ze weg', () => {
    expect([0, 180, 181, 900, 901].map((s) => plaatsLeeftijd(iso(s), NU))).toEqual(['vers', 'vers', 'oud', 'oud', 'weg']);
    expect(plaatsLeeftijd('onzin', NU)).toBe('weg');
  });
});

describe('welke stand blijft staan', () => {
  it('de nieuwste, ook als een andere server een oudere geeft', () => {
    const nieuw = stand({ opgehaald: iso(2), bussen: [bus('990002')] });
    const oud = stand({ opgehaald: iso(30), nu: iso(-20) });
    expect(nieuwsteStand(null, oud)).toBe(oud);
    expect(nieuwsteStand(oud, nieuw)).toBe(nieuw);
    expect(nieuwsteStand(nieuw, oud)).toEqual({ ...nieuw, nu: iso(-20) });
  });
  it('geen antwoord van De Lijn: de laatste stand nog vijf minuten, daarna niet meer', () => {
    const stil = (na: number) => stand({ staat: 'geen_antwoord', opgehaald: null, bussen: [], nu: iso(-na) });
    expect(nieuwsteStand(stand(), stil(200)).bussen).toHaveLength(1);
    expect(nieuwsteStand(stand(), stil(296))).toEqual(stil(296));
  });
  it('niet gekoppeld wint altijd', () => {
    const uit = stand({ staat: 'niet_gekoppeld', opgehaald: null, bussen: [] });
    expect(nieuwsteStand(stand(), uit)).toBe(uit);
  });
});

describe('de toestand van het scherm', () => {
  it('volgt de leeftijd van de stand, niet wat de server zei toen ze vers was', () => {
    expect(schermStaat(stand(), NU)).toBe('vers');
    expect(schermStaat(stand(), NU + 60_000)).toBe('oud');
    expect(schermStaat(stand(), NU + 300_000)).toBe('geen_antwoord');
    expect(schermStaat(stand({ staat: 'geen_antwoord', opgehaald: null }), NU)).toBe('geen_antwoord');
    expect(schermStaat(stand({ staat: 'niet_gekoppeld', opgehaald: null }), NU)).toBe('niet_gekoppeld');
  });
  it('een bus met een te oude plaats verhuist naar "zonder positie"', () => {
    expect(verdeelOpLeeftijd(stand({ bussen: [bus('990001'), bus('990003', { gemeten: iso(1000) })], zonderPlaats: ['990002', '990010'] }), NU))
      .toMatchObject({ bussen: [{ bus: '990001' }], zonderPlaats: ['990002', '990003', '990010'] });
  });
});

describe('jouw dienst', () => {
  const mijn = [{ date: '2026-06-15', line: '901', loopnr: '9901' }, { date: '2026-06-15', line: '901', loopnr: '9902' }];
  it('dezelfde dienst op dezelfde dienstdag', () => {
    expect(eigenRit(bus('990001'), mijn)).toBe('dienst');
    expect(eigenRit(bus('990001', { dag: '2026-06-16' }), mijn)).toBeNull();
    expect(eigenRit(bus('990001', { dag: null, loop: null, dienst: null }), mijn)).toBeNull();
  });
  it('dezelfde loop met een andere of een onbekende dienst is jouw loop', () => {
    expect(eigenRit(bus('990001', { dienst: '955', loop: '9902' }), mijn)).toBe('loop');
    expect(eigenRit(bus('990001', { dienst: null }), mijn)).toBe('loop');
    expect(eigenRit(bus('990001', { dienst: '955', loop: '9977' }), mijn)).toBeNull();
  });
  it('een leeg loopnummer in het rooster past op niets', () => {
    expect(eigenRit(bus('990001', { dienst: null, loop: null }), [{ date: '2026-06-15', line: '', loopnr: '' }])).toBeNull();
  });
});

describe('de volgorde van de lijst', () => {
  const bussen = [
    bus('990005', { loop: null, dag: null }), bus('990004', { loop: '9904' }), bus('990003', { loop: '9903', vertraging: 5 }), bus('990002', { loop: '9902', vertraging: 12 }),
    bus('990001', { loop: '9910' }), bus('990006', { loop: '9909', dienst: '955' }), bus('990007', { loop: '9908', vertraging: -4 }),
  ];
  const eigen = (b: LiveBus) => (b.bus === '990001' ? 'dienst' as const : b.bus === '990006' ? 'loop' as const : null);
  it('eigen dienst, eigen loop, te laat, dan op loop, en zonder loop achteraan', () => {
    expect(sorteerBussen(bussen, eigen).map((b) => b.bus)).toEqual(['990001', '990006', '990002', '990003', '990004', '990007', '990005']);
  });
  it('de bus die op de kaart aangetikt is mag voorop', () => {
    expect(sorteerBussen(bussen, eigen, '990005')[0].bus).toBe('990005');
  });
  it('wijzigt de lijst zelf niet', () => {
    const voor = bussen.map((b) => b.bus);
    sorteerBussen(bussen, eigen);
    expect(bussen.map((b) => b.bus)).toEqual(voor);
  });
});

describe('de teksten', () => {
  it('telt wie onderweg is en wie te laat is', () => {
    expect(tellingTekst([bus('990001'), bus('990002', { vertraging: 5 }), bus('990003', { dag: null, loop: null })])).toBe('2 onderweg, 1 te laat');
    expect(tellingTekst([bus('990001', { vertraging: 4 })])).toBe('1 onderweg');
  });
  it('de vertraging', () => {
    expect([null, 0, 3, -2].map(vertragingTekst)).toEqual([null, 'op tijd', '+3\u202Fmin', '−2\u202Fmin']);
    expect([null, 4, 5, 12, -4].map(kaartVertraging)).toEqual([null, null, '+5', '+12', null]);
  });
  it('de volledige naam voor een schermlezer', () => {
    expect(busNaam(bus('990001', { vertraging: 6 }), NU)).toBe('Bus 990001, Oosterdam naar Westkapel, 6 minuten te laat');
    expect(busNaam(bus('990001', { vertraging: -1 }), NU)).toBe('Bus 990001, Oosterdam naar Westkapel, 1 minuut te vroeg');
    expect(busNaam(bus('990001', { vertrektOm: '12:10' }), NU)).toBe('Bus 990001, Oosterdam naar Westkapel, vertrekt om 12:10');
    expect(busNaam(bus('990001', { van: null, naar: null, vertraging: null, gemeten: iso(250) }), NU)).toBe('Bus 990001, loop 9901, plaats van 4 minuten geleden');
    expect(busNaam(bus('990001', { dag: null, loop: null, dienst: null, van: null, naar: null, vertraging: null }), NU)).toBe('Bus 990001');
  });
  it('hoe lang geleden, nooit negatief', () => {
    expect([minutenGeleden(iso(250), NU), minutenGeleden(iso(-30), NU)]).toEqual([4, 0]);
  });
});
