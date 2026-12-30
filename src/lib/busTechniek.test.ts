import { beforeEach, describe, expect, it, vi } from 'vitest';

const { laadVoertuigen, laadVoertuigVervaldata, laadDefecten } = vi.hoisted(() => ({ laadVoertuigen: vi.fn(), laadVoertuigVervaldata: vi.fn(), laadDefecten: vi.fn() }));
vi.mock('./techniek', () => ({ laadVoertuigen, laadVoertuigVervaldata, laadDefecten }));

import { keuringStand, laadBusTechniek, TECHNIEK_VERS_MS, type TechniekGeheugen } from './busTechniek';

/** Alle nummers en meldingen zijn verzonnen. */
const voertuig = (id: string, busnr: string, o: object = {}) => ({ id, busnr, categorie: 'bus', status: 'actief', type: 'lijnbus', ...o });
const defect = (id: string, vehicleId: string, o: object = {}) => ({
  id, vehicleId, busnr: '990 001', gemeldOp: '2026-06-10T08:00:00Z', gemeldDoor: '55', gemeldDoorNaam: 'Technieker A', uitgevoerdDoorNaam: 'Technieker A',
  werktype: 'T', omschrijving: 'Deur sluit traag', status: 'open', opmerking: 'Technieker A kijkt ernaar', ...o,
});
let geheugen: TechniekGeheugen;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-06-15T10:00:00Z'));
  geheugen = new Map();
  laadVoertuigen.mockReset().mockResolvedValue([voertuig('v1', '990 001'), voertuig('v2', '990002')]);
  laadVoertuigVervaldata.mockReset().mockResolvedValue([{ vehicleId: 'v1', soort: 'keuring', validUntil: '2026-06-20' }, { vehicleId: 'v1', soort: 'tachograaf', validUntil: '2026-01-01' }]);
  laadDefecten.mockReset().mockImplementation(async ({ vehicleId }) => [defect('d1', vehicleId)]);
});

describe('defecten en keuring van een bus', () => {
  it('zoekt het voertuig, vraagt alleen zijn open meldingen, en bewaart nooit wie ze deed', async () => {
    const stand = await laadBusTechniek(geheugen, '990001');
    expect(stand).toEqual({ id: 'v1', keuring: '2026-06-20', defecten: [{ id: 'd1', werktype: 'T', omschrijving: 'Deur sluit traag', gemeldOp: '2026-06-10T08:00:00Z' }] });
    expect(laadDefecten.mock.calls).toEqual([[{ status: 'open', vehicleId: 'v1' }]]);
    // Ook uit dienst telt mee om te weten of een nummer uniek is: dus de hele lijst.
    expect(laadVoertuigen.mock.calls).toEqual([[]]);
    expect(JSON.stringify([stand, await Promise.all([...geheugen.values()].map((g) => g.belofte.then((v) => (v instanceof Map ? [...v] : v))))])).not.toMatch(/Technieker|gemeldDoor/);
  });
  it('of er een foto bij een melding is, blijft in de techniekschermen (30-12)', async () => {
    laadDefecten.mockResolvedValue([defect('d1', 'v1', { foto: true })]);
    expect(Object.keys((await laadBusTechniek(geheugen, '990001'))!.defecten[0]).sort()).toEqual(['gemeldOp', 'id', 'omschrijving', 'werktype']);
  });
  it('een melding die al klaar is of van een ander voertuig komt telt niet, wat de server ook stuurt', async () => {
    laadDefecten.mockResolvedValue([defect('d1', 'v1', { status: 'uitgevoerd' }), defect('d2', 'v2'), defect('d3', 'v1')]);
    expect((await laadBusTechniek(geheugen, '990001'))!.defecten.map((d) => d.id)).toEqual(['d3']);
  });
  it.each([
    ['een bus uit dienst draagt hetzelfde nummer', [voertuig('v1', '990001'), voertuig('v9', '990-001', { status: 'uit_dienst' })]],
    ['een wagen draagt hetzelfde nummer', [voertuig('v1', '990001'), voertuig('v9', '0990001', { categorie: 'bedrijfswagen' })]],
    ['het voertuig is uit dienst', [voertuig('v1', '990001', { status: 'uit_dienst' })]],
    ['het nummer staat er niet in', [voertuig('v2', '990002')]],
  ])('niet zeker welk voertuig, dan niets, en geen vraag naar defecten: %s', async (_wat, lijst) => {
    laadVoertuigen.mockResolvedValue(lijst);
    expect(await laadBusTechniek(geheugen, '990001')).toBeNull();
    expect(laadDefecten).not.toHaveBeenCalled();
  });
  it('vijf minuten lang vraagt ze niets opnieuw, ook niet voor een andere bus de voertuigen', async () => {
    await Promise.all([laadBusTechniek(geheugen, '990001'), laadBusTechniek(geheugen, '990001')]);
    vi.advanceTimersByTime(TECHNIEK_VERS_MS - 1);
    await laadBusTechniek(geheugen, '990001');
    expect([laadVoertuigen, laadVoertuigVervaldata, laadDefecten].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
    await laadBusTechniek(geheugen, '990002');
    expect([laadVoertuigen, laadVoertuigVervaldata, laadDefecten].map((f) => f.mock.calls.length)).toEqual([1, 1, 2]);
    vi.advanceTimersByTime(1);
    await laadBusTechniek(geheugen, '990001');
    expect([laadVoertuigen, laadVoertuigVervaldata, laadDefecten].map((f) => f.mock.calls.length)).toEqual([2, 2, 3]);
  });
  it.each([['voertuigen', laadVoertuigen], ['vervaldata', laadVoertuigVervaldata], ['defecten', laadDefecten]] as const)('mislukt de lezing van de %s, dan gooit ze, en de volgende keer vraagt ze het opnieuw', async (_wat, lader) => {
    lader.mockRejectedValueOnce(new Error('kapot'));
    await expect(laadBusTechniek(geheugen, '990001')).rejects.toThrow('kapot');
    expect((await laadBusTechniek(geheugen, '990001'))!.defecten).toHaveLength(1);
  });
});

describe('de keuring in woorden', () => {
  it.each([
    [null, 'geen datum', 'slate'],
    ['2026-09-14', 'In orde', 'emerald'],
    ['2026-09-13', 'vervalt zo 13 sep', 'oker'],
    ['2026-07-15', 'vervalt wo 15 jul', 'amber'],
    ['2026-06-15', 'vervalt vandaag', 'amber'],
    ['2026-06-12', 'vervallen sinds vr 12 jun', 'red'],
    ['2025-12-29', 'vervallen sinds ma 29 dec 2025', 'red'],
  ])('%s: %s', (datum, tekst, toon) => {
    expect(keuringStand(datum, '2026-06-15')).toEqual({ tekst, toon });
  });
});
