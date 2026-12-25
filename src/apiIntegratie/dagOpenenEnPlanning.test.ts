// @vitest-environment node
import { api, KLOK_ISO, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const datum = '2026-06-11';
const pad = '/api/dagafsluiting/' + datum;
const planner = 'tok-planner';
const admin = 'tok-admin';
const open = (token = planner) => api('POST', pad + '/openen', { token });
const lees = () => api('GET', pad, { token: planner });
const overnemen = (body: object = {}) => api('POST', pad + '/planning-overnemen', { token: planner, body });
const bord = (assignments: Record<string, string>, dag = datum) =>
  ({ id: 'm-' + dag, source_date: dag, day_type: 'week', assignments, raw_row: '' });
const kop = { datum, status: 'open', geopend_door: '2', geopend_op: KLOK_ISO };
const dag = {
  datum, status: 'open', geopendDoor: '2', geopendOp: KLOK_ISO,
  afgeslotenDoor: null, afgeslotenOp: null, heropendDoor: null, heropendOp: null, heropendReden: null,
};
const basis = [
  { userId: '51', naam: 'Zita Proef', planningCode: 'X51' },
  { userId: '73', naam: 'Ada Voorbeeld', planningCode: 'Y73' },
  { userId: '62', naam: 'Bert Test', planningCode: null },
  { userId: '40', naam: 'Fien Fictief', planningCode: 'Z40' },
];

function rij(id: string, user_id: string, code: string | null, volgnr = 1) {
  return { id, user_id, datum, volgnr, planning_code: code, gereden_code: code };
}

beforeEach(() => {
  mem.users = [
    ...mem.users.filter(u => u.role !== 'chauffeur'),
    { id: '40', name: 'Fien Fictief', role: 'chauffeur', section: 'Flexi', startDate: '2000-01-01', isActive: true },
    { id: '62', name: 'Bert Test', role: 'chauffeur', section: 'Reguliere', startDate: '2021-01-01', isActive: true },
    { id: '73', name: 'Ada Voorbeeld', role: 'chauffeur', section: 'Reguliere', startDate: '2021-01-01' },
    { id: '51', name: 'Zita Proef', role: 'chauffeur', section: 'Reguliere', startDate: '2018-01-01', isActive: true },
    { id: '89', name: 'Uit Dienst', role: 'chauffeur', section: 'Reguliere', isActive: false },
    { id: '91', name: 'Beheerder', role: 'chauffeur', isActive: true },
  ];
  mem.leave = [];
  mem.swaps = [];
  mem.planningMatrix = [
    bord({ 'Zita Proef': 'ANDER', 'Bert Test': 'ANDER' }, '2026-06-12'),
    bord({ 'Proef Zita': ' X51 ', 'Ada Voorbeeld': 'Y73', 'Fien Fictief': 'Z40', 'Uit Dienst': 'UIT', Beheerder: 'XX' }),
  ];
});

afterEach(() => { vi.restoreAllMocks(); });

function log(action: string, message: string, actorRole = 'planner') {
  expect(mem.activity).toEqual([expect.objectContaining({ action, message, domain: 'system', actorRole, gelogdOp: KLOK_ISO })]);
}

describe('Een dag openen', () => {
  it('geeft eerst een voorstel zonder opslag en opent vervolgens in bordvolgorde, ook zonder code', async () => {
    const voorstel = await lees();
    expect(voorstel.status).toBe(404);
    expect(voorstel.json).toEqual({ error: 'Deze dag is nog niet geopend.', inPlanning: true, voorstel: basis });
    expect(mem.loonRijen.dag_afsluitingen).toEqual([]);
    expect(mem.loonRijen.dag_prestaties).toEqual([]);
    expect(mem.activity).toEqual([]);

    const res = await open();
    expect(res.status).toBe(201);
    expect(res.json).toEqual({
      dag, inPlanning: true, ontbrekendeCodes: [], planningAfwijkingen: [],
      rijen: basis.map(b => expect.objectContaining({
        ...b, datum, volgnr: 1, geredenCode: b.planningCode, bewerktDoor: null, bewerktOp: null, overmin: 0, onvPremie: false,
      })),
    });
    expect(mem.matrixMaandFilters).toEqual(['2026-06', '2026-06']);
    expect(mem.loonRijen.dag_afsluitingen).toEqual([expect.objectContaining(kop)]);
    expect(mem.loonRijen.dag_prestaties).toEqual(basis.map((b, i) =>
      expect.objectContaining(rij(res.json.rijen[i].id, b.userId, b.planningCode))));
    log('Dag geopend', '11/06/2026: 4 chauffeurs uit de planning.');
    // De ontbrekende codes verschijnen pas bij herlezen.
    expect((await lees()).json.ontbrekendeCodes).toEqual(['x51', 'y73', 'z40']);
  });

  it('opent ook een dag buiten de planning met lege codes', async () => {
    mem.planningMatrix = [bord({ 'Zita Proef': 'X51' }, '2026-06-10')];
    const voorstel = basis.map(b => ({ ...b, planningCode: null }));
    expect((await lees()).json).toEqual({ error: 'Deze dag is nog niet geopend.', inPlanning: false, voorstel });
    const res = await open(admin);
    expect(res.status).toBe(201);
    expect(res.json.dag).toEqual({ ...dag, geopendDoor: '1' });
    expect(res.json.inPlanning).toBe(false);
    expect(res.json.rijen).toEqual(voorstel.map(b => expect.objectContaining({ ...b, geredenCode: null })));
    log('Dag geopend', '11/06/2026: 4 chauffeurs uit de planning.', 'admin');
  });

  it('weigert opnieuw openen vóór de planning gelezen wordt', async () => {
    mem.loonRijen.dag_afsluitingen = [kop];
    expect(await open()).toMatchObject({ status: 409, json: { error: 'Deze dag is al geopend.' } });
    expect(mem.matrixMaandFilters).toEqual([]);
    expect(mem.loonRijen.dag_afsluitingen).toEqual([kop]);
    expect(mem.loonRijen.dag_prestaties).toEqual([]);
    expect(mem.activity).toEqual([]);
  });

  it('laat bij twee gelijktijdige aanvragen precies één dag, één reeks rijen en één logregel over', async () => {
    const resultaten = await Promise.all([open(), open(admin)]);
    expect(resultaten.map(r => r.status).sort()).toEqual([201, 409]);
    expect(resultaten.find(r => r.status === 409)?.json).toEqual({ error: 'Deze dag is al geopend.' });
    expect(mem.loonRijen.dag_afsluitingen).toHaveLength(1);
    expect(mem.loonRijen.dag_prestaties).toHaveLength(4);
    expect(mem.activity).toHaveLength(1);
  });

  it('vertaalt ook een unieke-sleutelfout ná de eerste lezing naar 409', async () => {
    // De andere aanvraag schrijft de kop precies tussen het lezen en het invoegen.
    const opslag = await import('../../api/_lib/loonStorage.js');
    const openen = opslag.openDag;
    vi.spyOn(opslag, 'openDag').mockImplementationOnce(async (d, door) => {
      await openen(d, '1');
      return openen(d, door);
    });
    expect(await open()).toMatchObject({ status: 409, json: { error: 'Deze dag is al geopend.' } });
    expect(mem.loonRijen.dag_afsluitingen).toEqual([expect.objectContaining({ ...kop, geopend_door: '1' })]);
    expect(mem.loonRijen.dag_prestaties).toEqual([]);
    expect(mem.activity).toEqual([]);
  });
});

describe('Open dag en verschillen met de planning', () => {
  beforeEach(() => { mem.loonRijen.dag_afsluitingen = [kop]; });

  it('leest per volgnummer en id, vergelijkt de planningscode van de eerste rij en ontdubbelt ontbrekende looncodes', async () => {
    mem.loonRijen.loon_codes = [{ code: 'x51' }, { code: 'eigen', in_export: false }];
    mem.loonRijen.dag_prestaties = [
      rij('extra', '51', ' Q8 ', 2),
      { ...rij('b', '73', 'oud'), gereden_code: 'Eigen', bewerkt_op: KLOK_ISO },
      { ...rij('a', '51', ' x51 '), gereden_code: 'Q8' },
      { ...rij('c', '99', 'weg'), gereden_code: '  ' },
      { ...rij('d', '62', 'vorig'), gereden_code: null },
      { ...rij('andere-dag', '73', 'niet'), datum: '2026-06-12' },
    ];
    const res = await lees();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.json.dag).toEqual(dag);
    expect(res.json.inPlanning).toBe(true);
    expect(res.json.rijen.map((r: { id: string; naam: string }) => [r.id, r.naam])).toEqual([
      ['a', 'Zita Proef'], ['b', 'Ada Voorbeeld'], ['c', '99'], ['d', 'Bert Test'], ['extra', 'Zita Proef'],
    ]);
    expect(res.json.planningAfwijkingen).toEqual([
      { userId: '73', naam: 'Ada Voorbeeld', planningCode: 'Y73', huidigeCode: 'Eigen', rijId: 'b', bewerkt: true },
      { userId: '62', naam: 'Bert Test', planningCode: null, huidigeCode: null, rijId: 'd', bewerkt: false },
      { userId: '40', naam: 'Fien Fictief', planningCode: 'Z40', huidigeCode: null, rijId: null, bewerkt: false },
    ]);
    expect(res.json.ontbrekendeCodes).toEqual(['q8']);
    expect(mem.activity).toEqual([]);
  });

  it('meldt bij een ontbrekende rij alleen chauffeurs met een geplande code', async () => {
    const res = await lees();
    expect(res.json.planningAfwijkingen.map((a: { userId: string }) => a.userId)).toEqual(['51', '73', '40']);
    expect(mem.loonRijen.dag_prestaties).toEqual([]);
  });

  const handwerk = { ...rij('b', '73', 'oud'), gereden_code: 'Eigen', bewerkt_op: KLOK_ISO, bewerkt_door: '1', overmin: 12 };

  it('neemt alleen gewijzigde eerste rijen zonder handwerk over en voegt een ontbrekende chauffeur met code toe', async () => {
    mem.loonRijen.dag_prestaties = [
      rij('a', '51', 'ander'), { ...handwerk }, rij('c', '62', 'vervalt'), rij('d', '51', 'EX', 2),
    ];
    const res = await overnemen();
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ aangepast: 2, toegevoegd: 1 });
    expect(mem.loonRijen.dag_prestaties).toEqual([
      rij('a', '51', 'X51'), handwerk, rij('c', '62', null), rij('d', '51', 'EX', 2),
      expect.objectContaining(rij('lr-1', '40', 'Z40')),
    ]);
    log('Planning overgenomen in dagafsluiting', '11/06/2026: 2 rijen aangepast, 1 toegevoegd.');
  });

  it('neemt uitsluitend de aangewezen bewerkte rij over, zonder de tijd, bewerker of overminuten te wissen', async () => {
    mem.loonRijen.dag_prestaties = [rij('a', '51', 'ander'), { ...handwerk }, rij('b2', '73', 'EX', 2)];
    const res = await overnemen({ rijId: 'b' });
    expect(res.json).toEqual({ aangepast: 1, toegevoegd: 0 });
    expect(mem.loonRijen.dag_prestaties).toEqual([
      rij('a', '51', 'ander'), { ...handwerk, planning_code: 'Y73', gereden_code: 'Y73' }, rij('b2', '73', 'EX', 2),
    ]);
    log('Planning overgenomen in dagafsluiting', '11/06/2026: 1 rijen aangepast, 0 toegevoegd.');
  });

  it('laat gelijkwaardige codes staan, maakt geen lege rij en gebruikt een extra rij niet als eerste', async () => {
    const bestaand = [rij('a', '51', ' x51 '), rij('b', '73', 'Y73'), rij('d2', '40', 'EX', 2)];
    mem.loonRijen.dag_prestaties = structuredClone(bestaand);
    expect((await overnemen()).json).toEqual({ aangepast: 0, toegevoegd: 1 });
    expect(mem.loonRijen.dag_prestaties).toEqual([...bestaand, expect.objectContaining(rij('lr-1', '40', 'Z40'))]);
  });

  it.each(['extra', 'onbekend'])('neemt bij de keuze %s geen andere rij of nieuwe chauffeur over', async rijId => {
    const bestaand = [rij('a', '51', 'oud'), rij('extra', '51', 'oud', 2)];
    mem.loonRijen.dag_prestaties = structuredClone(bestaand);
    expect((await overnemen({ rijId })).json).toEqual({ aangepast: 0, toegevoegd: 0 });
    expect(mem.loonRijen.dag_prestaties).toEqual(bestaand);
  });
});
