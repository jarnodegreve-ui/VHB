// @vitest-environment node
import { api, KLOK_ISO, mem, tik } from './harnas';
import { beforeEach, describe, expect, it } from 'vitest';

const datum = '2026-06-11';
const gisteren = '2026-06-10';
const pad = '/api/dagafsluiting/' + datum;
const planner = 'tok-planner';
const admin = 'tok-admin';
const open = { datum, status: 'open', geopend_op: KLOK_ISO, geopend_door: '2' };
const eerste = { id: 'a', datum, user_id: '3', volgnr: 1, planning_code: 'X3', gereden_code: 'X3' };
const extra = { ...eerste, id: 'b', volgnr: 4, planning_code: null, gereden_code: 'X4' };
const andereDag = { ...extra, datum: gisteren, id: 'c', volgnr: 9 };
const post = (actie: string, body?: object, token = planner) => api('POST', pad + '/' + actie, { token, body });
const wijzig = (id: string, body: object, token = planner) => api('PUT', pad + '/rijen/' + id, { token, body });
const wis = (id: string) => api('DELETE', pad + '/rijen/' + id, { token: planner });

beforeEach(() => {
  mem.loonRijen.dag_afsluitingen = [{ ...open }, { ...open, datum: gisteren }];
  mem.loonRijen.dag_prestaties = [{ ...eerste }, { ...extra }, { ...andereDag }];
});

describe('Rijen van één dag', () => {
  it('wijzigt alleen de gevraagde velden en vermeldt telkens de laatste bewerker en het tijdstip', async () => {
    const res = await wijzig('a', {
      geredenCode: ' X9 ', overmin: -8, overminNacht: 17, overminExtra: 6, onvPremie: true,
      qualPanne: true, opmerking: ' Proef ', planningCode: 'XX', volgnr: 8, userId: '4', bewerktDoor: '99',
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      id: 'a', datum, userId: '3', naam: 'Chauffeur A', volgnr: 1, planningCode: 'X3', geredenCode: 'X9',
      overmin: -8, overminNacht: 17, overminExtra: 6, onvPremie: true, qualPanne: true, opmerking: 'Proef',
      bewerktDoor: '2', bewerktOp: KLOK_ISO,
    });
    tik(5000);
    const later = '2026-06-15T10:00:05.000Z';
    const tweede = await wijzig('a', { geredenCode: '', opmerking: '', overmin: 0, onvPremie: false }, admin);
    expect(tweede.status).toBe(200);
    expect(tweede.json).toEqual({
      ...res.json, geredenCode: null, opmerking: null, overmin: 0, onvPremie: false, bewerktDoor: '1', bewerktOp: later,
    });
    expect(mem.loonRijen.dag_prestaties).toEqual([{
      ...eerste, gereden_code: null, overmin: 0, overmin_nacht: 17, overmin_extra: 6, onv_premie: false,
      qual_panne: true, opmerking: null, bewerkt_door: '1', bewerkt_op: later,
    }, extra, andereDag]);
  });

  it('nummert na het hoogste nummer per persoon per dag, ook bij gaten en een nieuwe chauffeur', async () => {
    mem.loonRijen.dag_prestaties.push({ ...extra, id: 'd', user_id: '90', volgnr: 11 });
    for (const [userId, naam, volgnr, code] of [
      ['3', 'Chauffeur A', 5, 'XA'], ['4', 'Chauffeur B', 1, undefined], ['3', 'Chauffeur A', 6, 'XB'],
    ] as const) {
      const res = await post('rijen', { userId, geredenCode: code, volgnr: 77, planningCode: 'XX' });
      expect(res.status).toBe(201);
      expect(res.json).toMatchObject({
        id: expect.any(String), datum, userId, naam, volgnr, geredenCode: code ?? null, planningCode: null,
        bewerktDoor: null, bewerktOp: null,
      });
      expect(mem.loonRijen.dag_prestaties.at(-1)).toMatchObject({
        id: res.json.id, datum, user_id: userId, volgnr, planning_code: null, gereden_code: code ?? null,
      });
    }
    expect(mem.loonRijen.dag_prestaties).toHaveLength(7);
  });

  it('weigert een onbekend nummer maar aanvaardt ook een bestaande planner als nieuwe rij', async () => {
    expect(await post('rijen', { userId: '900' })).toMatchObject({ status: 404, json: { error: 'Gebruiker niet gevonden.' } });
    expect(mem.loonRijen.dag_prestaties).toHaveLength(3);
    expect(await post('rijen', { userId: '2' })).toMatchObject({ status: 201, json: { userId: '2', volgnr: 1 } });
  });

  it.each(['c', 'onbekend'])('weigert wijzigen en verwijderen als rij %s niet bij deze dag hoort', async id => {
    const fout = { status: 404, json: { error: 'Rij niet gevonden.' } };
    expect(await wijzig(id, { overmin: 4 })).toMatchObject(fout);
    expect(await wis(id)).toMatchObject(fout);
    expect(mem.loonRijen.dag_prestaties).toEqual([eerste, extra, andereDag]);
  });

  it('beschermt de eerste rij ook zonder code en wist uitsluitend de gekozen extra rij', async () => {
    mem.loonRijen.dag_prestaties[0].gereden_code = null;
    expect(await wis('a')).toMatchObject({
      status: 409, json: { error: 'De eerste rij van een chauffeur blijft staan; zet de code op leeg als hij niet werkte.' },
    });
    expect(await wis('b')).toMatchObject({ status: 200, json: { success: true } });
    expect(mem.loonRijen.dag_prestaties).toEqual([{ ...eerste, gereden_code: null }, andereDag]);
  });

  it.each([
    ['ontbreekt', 404, 'Deze dag is nog niet geopend.'],
    ['afgesloten', 409, 'Deze dag is afgesloten. Heropen hem eerst.'],
    ['toekomst', 400, 'Dagadministratie kan enkel tot en met vandaag worden aangepast.'],
  ] as const)('laat ook reeds bewaarde rijen ongemoeid als de dag niet beschikbaar is (%s)', async (situatie, status, error) => {
    if (situatie === 'ontbreekt') mem.loonRijen.dag_afsluitingen.shift();
    if (situatie === 'afgesloten') mem.loonRijen.dag_afsluitingen[0].status = 'afgesloten';
    if (situatie === 'toekomst') tik(-6 * 86400000);
    const voor = structuredClone(mem.loonRijen);
    for (const actie of [
      () => wijzig('b', { overmin: 6 }), () => wis('b'), () => post('rijen', { userId: '3' }),
      () => post('planning-overnemen'), () => post('afsluiten'),
    ]) {
      expect(await actie()).toMatchObject({ status, json: { error } });
      expect(mem.loonRijen).toEqual(voor);
      expect(mem.activity).toEqual([]);
    }
  });
});

describe('Afsluiten en heropenen', () => {
  it('bewaart de eerdere afsluiting, de getrimde reden en beide bewerkers bij heropening', async () => {
    const dicht = await post('afsluiten', {}, admin);
    expect(dicht.status).toBe(200);
    expect(dicht.json).toEqual({
      datum, status: 'afgesloten', geopendDoor: '2', geopendOp: KLOK_ISO, afgeslotenDoor: '1', afgeslotenOp: KLOK_ISO,
      heropendOp: null, heropendDoor: null, heropendReden: null,
    });
    expect(await post('afsluiten')).toMatchObject({ status: 409 });
    tik();
    const later = '2026-06-15T10:00:01.000Z';
    const heropen = await post('heropenen', { reden: '  Testcorrectie  ' });
    expect(heropen.status).toBe(200);
    expect(heropen.json).toEqual({
      ...dicht.json, status: 'open', heropendDoor: '2', heropendOp: later, heropendReden: 'Testcorrectie',
    });
    expect(mem.loonRijen.dag_afsluitingen).toEqual([{
      ...open, afgesloten_door: '1', afgesloten_op: KLOK_ISO, heropend_door: '2', heropend_op: later, heropend_reden: 'Testcorrectie',
    }, { ...open, datum: gisteren }]);
    expect(mem.activity).toEqual([
      expect.objectContaining({ domain: 'system', action: 'Dag afgesloten', message: datum, actorRole: 'admin', gelogdOp: KLOK_ISO }),
      expect.objectContaining({ domain: 'system', action: 'Dag heropend', message: '11/06/2026: Testcorrectie', actorRole: 'planner', gelogdOp: later }),
    ]);
    const opnieuw = await post('afsluiten');
    expect(opnieuw.json).toEqual({ ...heropen.json, status: 'afgesloten', afgeslotenDoor: '2', afgeslotenOp: later });
    expect(mem.loonRijen.dag_prestaties).toEqual([eerste, extra, andereDag]);
  });

  it('weigert heropening zonder geldige reden of zonder afgesloten dag', async () => {
    mem.loonRijen.dag_afsluitingen[0].status = 'afgesloten';
    for (const body of [{}, { reden: ' xy ' }]) {
      expect((await post('heropenen', body)).status).toBe(400);
      expect(mem.loonRijen.dag_afsluitingen[0].status).toBe('afgesloten');
    }
    mem.loonRijen.dag_afsluitingen[0].status = 'open';
    const reden = { reden: 'Reden proef' };
    expect(await post('heropenen', reden)).toMatchObject({ status: 409, json: { error: 'Deze dag is niet afgesloten.' } });
    mem.loonRijen.dag_afsluitingen.shift();
    expect(await post('heropenen', reden)).toMatchObject({ status: 404, json: { error: 'Deze dag is nog niet geopend.' } });
    expect(mem.activity).toEqual([]);
  });
});

describe('Dagoverzicht van een maand', () => {
  it('telt per dag de drie soorten minuten, premies en lege codes, met beide maandgrenzen en unieke planningsdagen', async () => {
    const begin = '2024-02-01', eind = '2024-02-29', leeg = '2024-02-15';
    const data = ['2024-03-01', eind, begin, '2024-01-31', leeg];
    mem.loonRijen.dag_afsluitingen = data.map(d => ({ ...open, datum: d, status: d === eind ? 'afgesloten' : 'open' }));
    mem.loonRijen.dag_prestaties = [
      { datum: begin, gereden_code: ' X ', overmin: 20, overmin_nacht: 3, overmin_extra: -1, onv_premie: true },
      { datum: begin, gereden_code: '  ', overmin: -6 }, { datum: begin, gereden_code: null, overmin_nacht: 7, onv_premie: true },
      { datum: eind, gereden_code: '', overmin_extra: 41 }, { datum: '2024-03-01', overmin: 100 },
    ];
    mem.planningMatrix = [eind, '2024-03-01', begin, begin, '2024-02-03', '2024-01-31'].map(source_date =>
      ({ source_date, day_type: 'week', assignments: {} }));
    const res = await api('GET', '/api/dagafsluiting?maand=2024-02', { token: planner });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.json.maand).toBe('2024-02');
    expect(res.json.planningDagen).toEqual([begin, '2024-02-03', eind]);
    expect(res.json.dagen).toMatchObject([
      { datum: begin, status: 'open', geopendDoor: '2', rijen: 3, overmin: 23, premies: 2, zonderCode: 2 },
      { datum: leeg, status: 'open', rijen: 0, overmin: 0, premies: 0, zonderCode: 0 },
      { datum: eind, status: 'afgesloten', rijen: 1, overmin: 41, premies: 0, zonderCode: 1 },
    ]);
  });

  it.each(['', '2026-00', '2026-13', '2026-6'])('weigert een ongeldige maand (%s)', async maand => {
    expect(await api('GET', '/api/dagafsluiting?maand=' + maand, { token: planner })).toMatchObject({
      status: 400, json: { error: 'Geef een geldige maand (YYYY-MM).' },
    });
  });
});
