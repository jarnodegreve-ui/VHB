// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { maakLiveBussen, type LiveAfhankelijk } from '../../api/_lib/liveBussen/stand';

/**
 * De Lijn antwoordt, maar elke plaats van onze bussen is ouder dan een kwartier.
 * Dat is iets anders dan een lijst zonder bus van ons: dan rijdt er niets, hier
 * weten we het niet. Alle nummers, loops en plaatsen zijn verzonnen.
 */
const NU = Date.parse('2026-06-15T10:00:00Z');
const MINUUT = 60_000;
const DAG = 24 * 60 * MINUUT;
const RIT = '900_12_345_6--260001P_1-9901VHO1234_55_abc';
const VAN_EEN_ANDER = RIT.replace('VHO', 'ABC');
const LEEG = { staat: 'vers', bussen: [], zonderPlaats: [] };

let nu: number;
let entity: unknown[];
let kapot: boolean;
let lezingen: { feed: number; vloot: number; dagen: number };
let meldingen: string[];
let tellingen: string[];
let deps: LiveAfhankelijk;

const iso = (ms: number) => new Date(ms).toISOString();
/** Een bus die haar plaats `geleden` ms voor NU doorgaf. */
const bus = (id: string, geleden: number, o: { rit?: string; lat?: number; lon?: number } = {}) => ({
  vehicle: { trip: { tripId: o.rit ?? RIT, startDate: '20260615' }, position: { latitude: o.lat ?? 51.1, longitude: o.lon ?? 3.5 }, timestamp: (NU - geleden) / 1000, vehicle: { id } },
});

beforeEach(() => {
  nu = NU; entity = []; kapot = false; meldingen = []; tellingen = [];
  lezingen = { feed: 0, vloot: 0, dagen: 0 };
  deps = {
    sleutel: () => 'geheime-proefsleutel',
    haal: async () => { lezingen.feed += 1; return kapot ? new Response('', { status: 503 }) : new Response(JSON.stringify({ entity }), { status: 200 }); },
    vloot: async () => { lezingen.vloot += 1; return { nummers: new Set(['990001', '990002']), voertuigen: new Map() }; },
    dagen: async () => { lezingen.dagen += 1; return new Map(); },
    nu: () => nu,
    wacht: () => new Promise((klaar) => { setTimeout(klaar, 20); }),
    meld: (r) => { meldingen.push(r); },
    tel: (r) => { tellingen.push(r); },
  };
});

describe('alleen oude plaatsen van onze bussen', () => {
  it('het antwoord zegt van wanneer de jongste is, en niet van welke bus', async () => {
    entity = [bus('990001', 120 * MINUUT), bus('990002', 16 * MINUUT, { rit: 'onzin' }), bus('990003', 40 * MINUUT)];
    const uit = await maakLiveBussen(deps)();
    expect(uit).toEqual({ ...LEEG, nu: iso(NU), opgehaald: iso(NU), laatstGemeten: iso(NU - 16 * MINUUT) });
    expect(JSON.stringify(uit)).not.toMatch(/99\d\d/);
  });
  it('staat de lijst stil, dan blijft het uur staan waar de laatste plaats van is', async () => {
    entity = [bus('990001', 0)];
    const lees = maakLiveBussen(deps);
    const gezien: unknown[] = [];
    for (const min of [0, 4, 14, 16, 120]) {
      nu = NU + min * MINUUT;
      const { staat, bussen, laatstGemeten } = await lees();
      gezien.push([min, staat, bussen.length, laatstGemeten ?? null]);
    }
    expect(gezien).toEqual([[0, 'vers', 1, null], [4, 'vers', 1, null], [14, 'vers', 1, null], [16, 'vers', 0, iso(NU)], [120, 'vers', 0, iso(NU)]]);
  });
  it('een bus is hier van ons zoals op de kaart: het nummer of onze ritcode, en nooit die van een ander', async () => {
    const jongste = async (...lijst: unknown[]) => { entity = lijst; return (await maakLiveBussen(deps)()).laatstGemeten; };
    const vreemd = bus('770001', 16 * MINUUT, { rit: VAN_EEN_ANDER });
    expect(await jongste(vreemd, bus('990001', 40 * MINUUT, { rit: VAN_EEN_ANDER }))).toBe(iso(NU - 40 * MINUUT));
    expect(await jongste(vreemd, bus('990009', 50 * MINUUT))).toBe(iso(NU - 50 * MINUUT));
    // Ook zonder de lijst van de voertuigen.
    deps.vloot = async () => { throw new Error('connection failure'); };
    expect(await jongste(vreemd, bus('990001', 40 * MINUUT, { rit: VAN_EEN_ANDER }), bus('990009', 50 * MINUUT))).toBe(iso(NU - 50 * MINUUT));
  });
  it('na een lang weekend zonder ritten staat de dag van toen er nog', async () => {
    entity = [bus('990001', 4 * DAG), bus('990002', 30 * DAG)];
    expect((await maakLiveBussen(deps)()).laatstGemeten).toBe(iso(NU - 4 * DAG));
  });
  it('antwoordt De Lijn daarna niet meer, dan houdt de laatste stand haar uur, tot ze weg is', async () => {
    entity = [bus('990001', 20 * MINUUT)];
    const lees = maakLiveBussen(deps);
    await lees();
    kapot = true;
    nu += 2 * MINUUT;
    expect(await lees()).toEqual({ ...LEEG, staat: 'oud', nu: iso(nu), opgehaald: iso(NU), laatstGemeten: iso(NU - 20 * MINUUT) });
    nu += 4 * MINUUT;
    expect(Object.keys(await lees())).not.toContain('laatstGemeten');
  });
});

describe('het uur van de laatste plaats staat er niet', () => {
  it.each([
    ['bij een lege lijst: er rijdt niets', () => []],
    ['als er alleen bussen van een ander in de lijst staan', () => [bus('770001', MINUUT, { rit: VAN_EEN_ANDER }), bus('770002', 40 * MINUUT, { rit: VAN_EEN_ANDER })]],
    ['bij een plaats die niet kan', () => [bus('990001', 40 * MINUUT, { lat: 0, lon: 0 })]],
    ['bij een uur dat niet kan: een toestel zonder klok zegt 1970 of 1980', () => [bus('990001', NU), bus('990002', NU - Date.parse('1980-01-06T00:00:00Z'))]],
  ])('%s', async (_wanneer, lijst) => {
    entity = lijst();
    const uit = await maakLiveBussen(deps)();
    expect(uit).toMatchObject(LEEG);
    expect(Object.keys(uit)).not.toContain('laatstGemeten');
  });
  it('als één bus een verse plaats heeft', async () => {
    entity = [bus('990001', 120 * MINUUT), bus('990002', MINUUT)];
    const uit = await maakLiveBussen(deps)();
    expect(uit.bussen.map((b) => b.bus)).toEqual(['990002']);
    expect(Object.keys(uit)).not.toContain('laatstGemeten');
  });
});

describe('zonder extra werk voor de server', () => {
  it('er komt geen lezing bij, geen melding, en de regel met aantallen blijft dezelfde', async () => {
    entity = [bus('990001', 40 * MINUUT)];
    const lees = maakLiveBussen(deps);
    await lees();
    expect(lezingen).toEqual({ feed: 1, vloot: 1, dagen: 1 });
    for (let i = 0; i < 20; i += 1) { nu += 20_000; await lees(); }
    expect(lezingen.feed).toBe(21);
    expect([meldingen, tellingen]).toEqual([[], ['Live voertuigen: 0 bussen, 0 met een leesbare rit, 0 met een dienst.']]);
  });
});
