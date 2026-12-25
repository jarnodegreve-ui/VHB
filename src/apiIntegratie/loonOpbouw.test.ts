// @vitest-environment node
import { api, KLOK_ISO, mem } from './harnas';
import { beforeEach, describe, expect, it } from 'vitest';
import type express from 'express';

/**
 * Ronde 32D: loonRoutes.ts is de deur, de adressen staan per onderdeel in een
 * eigen bestand (looncodes, medewerkers en instellingen, dagafsluiting,
 * export). Wat elk adres doet, ligt vast in de andere loonproeven. Hier: de
 * deur zet alles klaar in de vaste volgorde, en de onderdelen werken samen op
 * dezelfde gegevens. Alle namen, codes en nummers zijn verzonnen.
 */
const planner = 'tok-planner';
const beheerder = 'tok-admin';
const datum = '2026-06-11';
const dag = '/api/dagafsluiting/' + datum;

const ADRESSEN = [
  'GET /api/loon/codes',
  'PUT /api/loon/codes/:code',
  'DELETE /api/loon/codes/:code',
  'GET /api/loon/medewerkers',
  'PUT /api/loon/medewerkers/:userId',
  'POST /api/loon/medewerkers/import',
  'GET /api/loon/instellingen',
  'PUT /api/loon/instellingen',
  'GET /api/dagafsluiting',
  'GET /api/dagafsluiting/:datum',
  'POST /api/dagafsluiting/:datum/openen',
  'PUT /api/dagafsluiting/:datum/rijen/:id',
  'POST /api/dagafsluiting/:datum/rijen',
  'DELETE /api/dagafsluiting/:datum/rijen/:id',
  'POST /api/dagafsluiting/:datum/planning-overnemen',
  'POST /api/dagafsluiting/:datum/afsluiten',
  'POST /api/dagafsluiting/:datum/heropenen',
  'GET /api/loon/export/controle',
  'GET /api/loon/export',
];

beforeEach(() => {
  mem.users = [
    ...mem.users.filter((u) => u.role !== 'chauffeur'),
    { id: '71', name: 'Voorbeeld Blauw', role: 'chauffeur', section: 'Reguliere', startDate: '2021-01-01', isActive: true },
  ];
  mem.leave = [];
  mem.swaps = [];
  mem.planningMatrix = [{ id: 'm1', source_date: datum, day_type: 'week', assignments: { 'Voorbeeld Blauw': 'X41' }, raw_row: '' }];
});

describe('De deur van de loonroutes', () => {
  it('zet de adressen van alle onderdelen klaar, elk een keer en in de vaste volgorde', async () => {
    const { mountLoonRoutes } = await import('../../api/_lib/loonRoutes.js');
    const klaar: string[] = [];
    const noteer = (methode: string) => (pad: string) => { klaar.push(`${methode} ${pad}`); };
    mountLoonRoutes({ get: noteer('GET'), put: noteer('PUT'), post: noteer('POST'), delete: noteer('DELETE') } as unknown as express.Express);
    expect(klaar).toEqual(ADRESSEN);
  });
});

describe('De onderdelen samen', () => {
  it('van een looncode tot de prestatie voor Easypay, en na heropenen weer geweigerd', async () => {
    const vraag = async (methode: string, pad: string, body?: object, token = planner) => {
      const res = await api(methode, pad, { token, ...(body ? { body } : {}) });
      return { status: res.status, json: res.json as any };
    };
    // Looncodes, medewerkers en instellingen: wat de dag en de export straks nodig hebben.
    expect((await vraag('PUT', '/api/loon/codes/X41', {
      codeWeergave: 'X41', dienstType: 'lijn', easypayActiviteit: 'PROEF', easypayTypePrest: 41357, tik1: '06:17', tik2: '11:23',
    })).status).toBe(200);
    expect((await vraag('PUT', '/api/loon/medewerkers/71', { easypayNr: 831 })).status).toBe(200);
    expect((await vraag('PUT', '/api/loon/instellingen', { easypayLidnr: 5987 }, beheerder)).status).toBe(200);

    // De dagafsluiting kent de looncode en de planning.
    const open = await vraag('POST', dag + '/openen');
    expect(open.status).toBe(201);
    expect(open.json.rijen).toEqual([expect.objectContaining({ userId: '71', naam: 'Voorbeeld Blauw', planningCode: 'X41', geredenCode: 'X41' })]);
    expect((await vraag('PUT', `${dag}/rijen/${open.json.rijen[0].id}`, { overmin: 15 })).json).toMatchObject({ overmin: 15, naam: 'Voorbeeld Blauw' });
    expect((await vraag('GET', dag)).json).toMatchObject({ planningAfwijkingen: [], ontbrekendeCodes: [], inPlanning: true });
    expect((await vraag('GET', '/api/dagafsluiting?maand=2026-06')).json).toMatchObject({
      dagen: [{ datum, status: 'open', rijen: 1, overmin: 15, premies: 0, zonderCode: 0 }], planningDagen: [datum],
    });

    // De export ziet de open dag, en na het afsluiten de prestatie zelf.
    expect((await vraag('GET', '/api/loon/export/controle?maand=2026-06')).json).toMatchObject({ openDagen: [datum], lidnr: 5987, issues: [], blokkerend: true });
    expect((await vraag('GET', '/api/loon/export?maand=2026-06')).status).toBe(409);
    expect((await vraag('POST', dag + '/afsluiten')).json).toMatchObject({ datum, status: 'afgesloten', afgeslotenOp: KLOK_ISO });
    const uit = await vraag('GET', '/api/loon/export?maand=2026-06&format=json');
    expect(uit.status).toBe(200);
    expect(uit.json.rijen[0]).toMatchObject({ matric: 831, date: datum, activit: 'PROEF', typpre: 41357, alphal2: 5987, service: 'X41' });
    expect(uit.json.controle).toMatchObject({ dagenGeopend: 1, dagenAfgesloten: 1, openDagen: [], nietGeopendeDagen: [] });

    expect((await vraag('POST', dag + '/heropenen', { reden: 'Proef' })).json).toMatchObject({ status: 'open', heropendReden: 'Proef' });
    expect((await vraag('GET', '/api/loon/export?maand=2026-06')).status).toBe(409);
    expect(mem.activity.map((regel) => regel.action)).toEqual([
      'Looncode bewaard', 'Easypay-matricule bewaard', 'Looninstellingen bewaard', 'Dag geopend', 'Dag afgesloten', 'Easypay-export gemaakt', 'Dag heropend',
    ]);
  });

  it('een dag of een maand die niet bestaat krijgt overal dezelfde zin, en er wordt niets bewaard', async () => {
    const geenDag = '/api/dagafsluiting/2026-02-30';
    const uit: string[] = [];
    for (const [methode, pad, body] of [
      ['GET', geenDag], ['POST', geenDag + '/openen'], ['PUT', geenDag + '/rijen/a', { overmin: 5 }], ['POST', geenDag + '/rijen', { userId: '71' }],
      ['DELETE', geenDag + '/rijen/a'], ['POST', geenDag + '/planning-overnemen'], ['POST', geenDag + '/afsluiten'], ['POST', geenDag + '/heropenen', { reden: 'Proef' }],
      ['GET', '/api/dagafsluiting?maand=2026-13'], ['GET', '/api/loon/export/controle?maand=2026-13'], ['GET', '/api/loon/export?maand=2026-13'],
    ] as Array<[string, string, object?]>) {
      const res = await api(methode, pad, { token: beheerder, ...(body ? { body } : {}) });
      uit.push(`${res.status} ${(res.json as { error: string }).error}`);
    }
    expect(uit).toEqual([...Array(8).fill('400 Geef een geldige datum (YYYY-MM-DD).'), ...Array(3).fill('400 Geef een geldige maand (YYYY-MM).')]);
    expect(mem.loonRijen.dag_afsluitingen).toEqual([]);
    expect(mem.loonRijen.dag_prestaties).toEqual([]);
    expect(mem.activity).toEqual([]);
  });

  it.each([['2024-02', 29], ['2025-02', 28], ['2025-11', 30], ['2025-12', 31]])('rekent de maand %s tot en met dag %i, in het overzicht en in de export', async (maand, laatste) => {
    const binnen = [`${maand}-01`, `${maand}-${laatste}`];
    const erna = new Date(Date.UTC(Number(maand.slice(0, 4)), Number(maand.slice(5)), 1)).toISOString().slice(0, 10);
    const ervoor = new Date(Date.UTC(Number(maand.slice(0, 4)), Number(maand.slice(5)) - 1, 0)).toISOString().slice(0, 10);
    // De nagebootste opslag vergelijkt tekst: een verzonnen dag vlak na de laatste toont dat de maand echt daar stopt.
    const bestaatNiet = `${maand}-${laatste + 1}`;
    mem.planningMatrix = [];
    mem.loonRijen.dag_afsluitingen = [ervoor, ...binnen, bestaatNiet, erna].map((d) => ({ datum: d, status: 'open', geopend_op: KLOK_ISO, geopend_door: '2' }));
    const overzicht = await api('GET', '/api/dagafsluiting?maand=' + maand, { token: planner });
    expect((overzicht.json as { dagen: Array<{ datum: string }> }).dagen.map((d) => d.datum)).toEqual(binnen);
    const controle = await api('GET', '/api/loon/export/controle?maand=' + maand, { token: planner });
    expect(controle.json).toMatchObject({ dagenGeopend: 2, openDagen: binnen });
  });
});
