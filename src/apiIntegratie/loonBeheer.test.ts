// @vitest-environment node
import { api, KLOK_ISO, mem } from './harnas';
import { beforeEach, describe, expect, it } from 'vitest';

const planner = 'tok-planner', admin = 'tok-admin';
const codes = '/api/loon/codes';
const medewerkers = '/api/loon/medewerkers';
const instellingen = '/api/loon/instellingen';
const lees = (pad: string) => api('GET', pad, { token: planner });
const bewaar = (pad: string, body: object, token = planner) => api('PUT', pad, { token, body });
const wis = (code: string) => api('DELETE', codes + '/' + encodeURIComponent(code), { token: planner });
const plak = (tekst: string) => api('POST', medewerkers + '/import', { token: planner, body: { tekst } });
const log = (action: string, message: string, actorRole = 'planner') =>
  expect.objectContaining({ action, message, domain: 'system', actorRole, gelogdOp: KLOK_ISO });

describe('Looncodes', () => {
  const invoer = { codeWeergave: 'X Proef', dienstType: 'varia', easypayActiviteit: 'TST', easypayTypePrest: 123 };
  const eerste = {
    ...invoer, code: 'x3', inExport: false, bron: 'handmatig', omschrijving: null,
    tik1: '06:12', tik2: null, tik3: null, tik4: null, tik5: null, tik6: null,
    lbRijtijd: 0, lbStat100At: null, lbStat100Nat: null, lbStat50Nat: null, lbOnd: null, lbAndWrk: null, lbNacht: null,
  };

  it('gebruikt de sleutel uit het pad, bewaart de weergave en vervangt dezelfde code bij een andere schrijfwijze', async () => {
    const res = await bewaar(codes + '/%20X3%20', {
      ...invoer, inExport: false, tik1: '06:12', tik2: '', lbRijtijd: 0, bron: 'import', code: 'fout',
    });
    expect(res.status).toBe(200);
    expect(res.json).toEqual(eerste);
    expect(mem.loonRijen.loon_codes).toMatchObject([{ code: 'x3', updated_by: '2', bron: 'handmatig', in_export: false }]);
    const tweede = await bewaar(codes + '/x3', { ...invoer, omschrijving: ' Test ' }, admin);
    expect(tweede.status).toBe(200);
    expect(tweede.json).toEqual({ ...eerste, inExport: true, omschrijving: 'Test', tik1: null, lbRijtijd: null });
    expect(mem.loonRijen.loon_codes).toMatchObject([{ code: 'x3', updated_by: '1', in_export: true }]);
    expect(mem.activity).toEqual([
      log('Looncode bewaard', 'X Proef: TST 123, varia, niet in export.'),
      log('Looncode bewaard', 'X Proef: TST 123, varia.', 'admin'),
    ]);
    const andere = await bewaar(codes + '/A4', { ...invoer, codeWeergave: 'Y4' });
    const lijst = await lees(codes);
    expect(lijst.status).toBe(200);
    expect(lijst.headers.get('cache-control')).toBe('no-store');
    expect(lijst.json).toEqual([andere.json, tweede.json]);
  });

  it('normaliseert ook bij wissen, bewaart de oorspronkelijke schrijfwijze in het logboek en weigert dubbel wissen', async () => {
    mem.loonRijen.loon_codes = [{ code: 'x3' }, { code: 'x4' }];
    expect(await wis(' X3 ')).toMatchObject({ status: 200, json: { success: true } });
    expect(await wis('x3')).toMatchObject({ status: 404, json: { error: 'Looncode niet gevonden.' } });
    expect(mem.loonRijen.loon_codes).toEqual([{ code: 'x4' }]);
    expect(mem.activity).toEqual([log('Looncode verwijderd', ' X3 ')]);
  });

  it('weigert een lege sleutel en ongeldige invoer zonder iets te bewaren', async () => {
    expect(await bewaar(codes + '/%20', invoer)).toMatchObject({
      status: 400, json: { error: 'Ongeldige invoer', details: 'Code ontbreekt.', veldfouten: { code: 'Vul een code in' } },
    });
    expect((await wis(' ')).status).toBe(404);
    expect((await bewaar(codes + '/A1', { ...invoer, tik1: '12:60' })).status).toBe(400);
    expect(mem.loonRijen.loon_codes).toEqual([]);
    expect(mem.activity).toEqual([]);
  });
});

describe('Medewerkers en geplakte nummers', () => {
  beforeEach(() => {
    mem.users = [
      ...mem.users.filter(u => u.role !== 'chauffeur'),
      { id: '32', name: 'Zita Proef', role: 'chauffeur', isActive: true, employeeId: 'T-32' },
      { id: 33, name: 'Éva Test', role: 'chauffeur', isActive: true },
      { id: '34', name: 'Ada Voorbeeld', role: 'chauffeur' },
      { id: '35', name: 'Bert Fictief', role: 'chauffeur', isActive: false },
    ];
    mem.loonRijen.loon_medewerkers = [
      { user_id: '32', easypay_nr: 732, in_export: false }, { user_id: '33', easypay_nr: 733, in_export: true },
      { user_id: '35', easypay_nr: 735 }, { user_id: '999', easypay_nr: 799 },
    ];
  });

  it('geeft actieve chauffeurs in Nederlandse naamvolgorde, ook zonder nummer of buiten de export', async () => {
    const res = await lees(medewerkers);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.json).toEqual([
      { userId: '34', naam: 'Ada Voorbeeld', employeeId: null, easypayNr: null, inExport: true },
      { userId: '33', naam: 'Éva Test', employeeId: null, easypayNr: 733, inExport: true },
      { userId: '32', naam: 'Zita Proef', employeeId: 'T-32', easypayNr: 732, inExport: false },
    ]);
  });

  it('bewaart bij de gekozen persoon, kan het nummer weer weglaten en logt beide keuzes', async () => {
    const res = await bewaar(medewerkers + '/33', { easypayNr: 1003, inExport: false, userId: '34' });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ userId: '33', easypayNr: 1003, inExport: false });
    expect(mem.loonRijen.loon_medewerkers[1]).toEqual({
      user_id: '33', easypay_nr: 1003, in_export: false, updated_by: '2', updated_at: KLOK_ISO,
    });
    const leeg = await bewaar(medewerkers + '/33', {}, admin);
    expect(leeg.json).toEqual({ userId: '33', easypayNr: null, inExport: true });
    expect(mem.loonRijen.loon_medewerkers).toHaveLength(4);
    expect(mem.loonRijen.loon_medewerkers[1].updated_by).toBe('1');
    expect(mem.activity).toEqual([
      log('Easypay-matricule bewaard', 'Éva Test: 1003, niet in export.'),
      log('Easypay-matricule bewaard', 'Éva Test: geen.', 'admin'),
    ]);
    expect(mem.activity).toMatchObject([{ entityType: 'user', entityId: '33' }, { entityType: 'user', entityId: '33' }]);
  });

  it('weigert een ontbrekende gebruiker, een nul en een te groot nummer bij handmatig bewaren', async () => {
    const voor = structuredClone(mem.loonRijen.loon_medewerkers);
    expect(await bewaar(medewerkers + '/999', { easypayNr: 123 })).toMatchObject({
      status: 404, json: { error: 'Gebruiker niet gevonden.' },
    });
    for (const easypayNr of [0, 10000000]) expect((await bewaar(medewerkers + '/32', { easypayNr })).status).toBe(400);
    expect(mem.loonRijen.loon_medewerkers).toEqual(voor);
    expect(mem.activity).toEqual([]);
  });

  it('herkent beide naamvolgordes en drie scheidingstekens, slaat ongeldige regels over en meldt onbekenden in volgorde', async () => {
    const res = await plak([
      '  Zita Proef ; 00101 ', 'Voorbeeld Ada,102', 'ÉVA TEST\t103', 'Bert Fictief;104', 'X Onbekend;105',
      'Zita Proef', 'Zita Proef;', 'Zita Proef;0', 'Zita Proef;-1', 'Zita Proef;1.2', 'Zita Proef;tekst', ';106', '',
    ].join('\r\n'));
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ gekoppeld: 3, onbekend: ['Bert Fictief', 'X Onbekend'] });
    const velden = { in_export: true, updated_at: KLOK_ISO, updated_by: '2' };
    expect(mem.loonRijen.loon_medewerkers).toEqual([
      { user_id: '32', easypay_nr: 101, ...velden }, { user_id: '33', easypay_nr: 103, ...velden },
      { user_id: '35', easypay_nr: 735 }, { user_id: '999', easypay_nr: 799 },
      { user_id: '34', easypay_nr: 102, ...velden },
    ]);
    expect(mem.activity).toEqual([log('Easypay-matricules geïmporteerd', '3 gekoppeld, 2 onbekend.')]);
  });

  it('telt herhaalde namen per regel en laat ook actieve planners en grotere nummers door bij plakken', async () => {
    const res = await plak('Zita Proef;123\nZita Proef;10000000\nPieter Planner;741');
    expect(res.json).toEqual({ gekoppeld: 3, onbekend: [] });
    expect(mem.loonRijen.loon_medewerkers).toHaveLength(5);
    expect(mem.loonRijen.loon_medewerkers[0]).toMatchObject({ user_id: '32', easypay_nr: 10000000, in_export: true });
    expect(mem.loonRijen.loon_medewerkers.at(-1)).toMatchObject({ user_id: '2', easypay_nr: 741 });
  });
});

describe('Looninstellingen', () => {
  it('laat een planner lezen en alleen een beheerder bewaren onder de sleutel loon', async () => {
    mem.appSettings.loon = { easypayLidnr: 800, extra: true };
    const res = await lees(instellingen);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.json).toEqual({ easypayLidnr: 800 });
    const body = { easypayLidnr: 999 };
    expect((await bewaar(instellingen, body)).status).toBe(403);
    expect(mem.appSettings.loon).toEqual({ easypayLidnr: 800, extra: true });
    expect(await bewaar(instellingen, { ...body, extra: true }, admin)).toMatchObject({ status: 200, json: body });
    expect(mem.appSettings.loon).toEqual(body);
    expect((await lees(instellingen)).json).toEqual(body);
    expect(mem.activity).toEqual([log('Looninstellingen bewaard', 'Easypay-lidnummer 999.', 'admin')]);
  });

  it('leest nul bij ontbrekende of ongeldige opslag en bewaart geen ongeldige invoer', async () => {
    expect((await lees(instellingen)).json).toEqual({ easypayLidnr: 0 });
    mem.appSettings.loon = { easypayLidnr: -1 };
    expect((await lees(instellingen)).json).toEqual({ easypayLidnr: 0 });
    expect((await bewaar(instellingen, { easypayLidnr: -1 }, admin)).status).toBe(400);
    expect(mem.appSettings.loon).toEqual({ easypayLidnr: -1 });
    expect(mem.activity).toEqual([]);
    expect((await bewaar(instellingen, {}, admin)).json).toEqual({ easypayLidnr: 0 });
    expect(mem.appSettings.loon).toEqual({ easypayLidnr: 0 });
  });
});
