// @vitest-environment node
import { api, KLOK_ISO, mem } from './harnas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { revisionOf } from '../../api/_lib/collectie.js';
import type { PlanningCodeRecord } from '../../api/_lib/types.js';

const CODES = '/api/planning-codes';
const MATRIX = '/api/planning-matrix';
const REV = 'x-collection-revision';
const PLANNER = 'tok-planner';
const ADMIN = 'tok-admin';
const code = (naam: string, extra: Partial<PlanningCodeRecord> = {}): PlanningCodeRecord => ({
  code: naam, description: 'Proef ' + naam, category: 'service',
  countsAsShift: true, isPaidAbsence: false, isDayOff: false, ...extra,
});
const reeks = (n: number) => Array.from({ length: n }, (_, i) => code('p' + i));
const lees = (token = PLANNER) => api('GET', CODES, { token });
// Omzeil het automatisch voorlezen in het harnas. De versie is expliciet of ontbreekt.
const bewaar = (body: unknown, versie?: string, token = PLANNER) => api('POST', CODES, {
  token, body, revisie: null, headers: versie === undefined ? {} : { [REV]: versie },
});
afterEach(() => { vi.restoreAllMocks(); });

describe('Toegang tot codes en matrix', () => {
  it.each([['GET', CODES], ['POST', CODES], ['GET', MATRIX]])('weigert niet aangemeld en chauffeur vóór opslag bij %s %s', async (methode, pad) => {
    const opslag = await import('../../api/_lib/storage.js');
    const schrijf = vi.spyOn(opslag, 'savePlanningCodesData');
    for (const token of [undefined, 'tok-a']) {
      const res = await api(methode, pad, { token, revisie: null, body: methode === 'POST' ? [] : undefined });
      expect(res.status).toBe(token ? 403 : 401);
      expect(res.json).toEqual({ error: token ? 'Onvoldoende rechten.' : 'Niet aangemeld.' });
    }
    expect(mem.codesLezingen).toBe(0);
    expect(mem.matrixMaandFilters).toEqual([]);
    expect(schrijf).not.toHaveBeenCalled();
    expect(mem.activity).toEqual([]);
  });

  it.each([PLANNER, ADMIN])('geeft de volledige matrix in de volgorde van de opslag aan %s', async token => {
    const rijen = [
      { id: 'm2', source_date: '2026-09-05', day_type: 'za', assignments: { Proef: 'K4' }, raw_row: 'tweede' },
      { id: 'm1', source_date: '2026-05-04', day_type: 'week', assignments: { Ander: 'P1' }, raw_row: 'eerste' },
    ];
    mem.planningMatrix = structuredClone(rijen);
    const res = await api('GET', MATRIX, { token });
    expect(res.status).toBe(200);
    expect(res.json).toEqual(rijen);
    expect(mem.matrixMaandFilters).toEqual([null]);
    expect(mem.activity).toEqual([]);
  });

  it('geeft een lege matrix terug als lijst', async () => {
    mem.planningMatrix = [];
    expect(await api('GET', MATRIX, { token: PLANNER })).toMatchObject({ status: 200, json: [] });
  });

  it('meldt een mislukte matrixlezing', async () => {
    const opslag = await import('../../api/_lib/storage.js');
    vi.spyOn(opslag, 'getPlanningMatrixRows').mockRejectedValueOnce(new Error('proef'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await api('GET', MATRIX, { token: ADMIN })).toMatchObject({
      status: 500, json: { error: 'Planning-overzicht laden is mislukt.' },
    });
  });
});

describe('Planningscodes lezen en weigeren', () => {
  it.each([PLANNER, ADMIN])('leest de opgeslagen lijst en de bijbehorende versie als %s', async token => {
    const lijst = [code('z2'), code('b1', { category: 'leave', countsAsShift: false, isPaidAbsence: true })];
    mem.planningCodes = structuredClone(lijst);
    const res = await lees(token);
    expect(res.status).toBe(200);
    expect(res.json).toEqual(lijst);
    expect(res.headers.get(REV)).toBe(revisionOf(lijst));
    expect(mem.codesLezingen).toBe(1);
    expect(mem.activity).toEqual([]);
  });

  it('geeft ook de lege lijst een versie', async () => {
    const res = await lees();
    expect(res.json).toEqual([]);
    expect(res.headers.get(REV)).toBe(revisionOf([]));
  });

  const gevallen = [
    { soort: 'geen lijst', status: 400, melding: { error: 'Ongeldig formaat: lijst verwacht.' } },
    { soort: 'zonder versie', status: 428, melding: {
      error: 'Revisie ontbreekt', conflict: 'revision-missing',
      details: 'De planningscodes kan niet opgeslagen worden zonder de revisie van de geladen lijst (X-Collection-Revision). Ververs de lijst en probeer opnieuw.',
    } },
    { soort: 'oude versie', status: 409, melding: {
      error: 'Gewijzigd door iemand anders', conflict: 'revision',
      details: 'De planningscodes is intussen door iemand anders aangepast. De lijst wordt ververst, bekijk de wijziging en probeer je aanpassing opnieuw.',
    } },
    { soort: 'drie codes weg bij vijf', status: 409, melding: {
      error: 'Bulk-verwijdering geblokkeerd',
      details: 'Deze opslag zou 3 van de 5 planningscodes verwijderen. Vermoedelijk was je scherm niet volledig geladen, vernieuw de pagina en probeer opnieuw, of verwijder in kleinere stappen.',
    } },
  ];
  it.each(gevallen)('weigert vóór bewaren en loggen bij $soort', async ({ status, soort, melding }) => {
    const opslag = await import('../../api/_lib/storage.js');
    const schrijf = vi.spyOn(opslag, 'savePlanningCodesData');
    mem.planningCodes = reeks(5);
    // De lijst blijft even lang, maar drie sleutels verdwijnen. Een foutieve
    // of ontbrekende versie heeft voorrang op deze tweede blokkering.
    const nieuw = [...reeks(2), code('q1'), code('q2'), code('q3')];
    const versie = soort === 'oude versie' ? revisionOf(reeks(4))
      : soort === 'zonder versie' || soort === 'geen lijst' ? undefined : revisionOf(reeks(5));
    const res = await bewaar(soort === 'geen lijst' ? { codes: nieuw } : nieuw, versie);
    expect(res.status).toBe(status);
    expect(res.json).toEqual(melding);
    expect(res.headers.get(REV)).toBeNull();
    expect(mem.codesLezingen).toBe(status === 400 ? 0 : 1);
    expect(schrijf).not.toHaveBeenCalled();
    expect(mem.planningCodes).toEqual(reeks(5));
    expect(mem.activity).toEqual([]);
  });

  it.each(['lezen', 'opslaan'])('meldt een fout bij %s zonder de oude codes te overschrijven', async actie => {
    const opslag = await import('../../api/_lib/storage.js');
    const schrijf = vi.spyOn(opslag, 'savePlanningCodesData');
    mem.planningCodes = reeks(2);
    mem.codesFaalt = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = actie === 'lezen' ? await lees() : await bewaar([], revisionOf(reeks(2)));
    expect(res.status).toBe(500);
    expect(res.json).toEqual({ error: actie === 'lezen' ? 'Planningscodes laden is mislukt.' : 'Planningscodes opslaan is mislukt.' });
    expect(schrijf).not.toHaveBeenCalled();
    expect(mem.planningCodes).toEqual(reeks(2));
    expect(mem.activity).toEqual([]);
  });
});

describe('Planningscodes bewaren', () => {
  it.each([[4, 0], [6, 3]])('aanvaardt van %i naar %i codes op de grens van de bewaker', async (voor, na) => {
    mem.planningCodes = reeks(voor);
    const res = await bewaar(reeks(na), revisionOf(reeks(voor)), ADMIN);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ success: true, count: na });
    expect(res.headers.get(REV)).toBe(revisionOf(reeks(na)));
    expect(mem.planningCodes).toEqual(reeks(na));
    expect(mem.activity).toHaveLength(1 + voor - na);
    expect(mem.activity[0].actorRole).toBe('admin');
  });

  it('bewaart de inzending en logt totaal, nieuwe, gewijzigde en verdwenen codes in volgorde', async () => {
    const opslag = await import('../../api/_lib/storage.js');
    const schrijf = vi.spyOn(opslag, 'savePlanningCodesData');
    const log = vi.spyOn(opslag, 'logActivity');
    mem.planningCodes = reeks(3);
    const nieuw = [code('p0'), code('p1', { description: 'Anders' }), code('p5', { description: '' }), code('p7')];
    const res = await bewaar(nieuw, revisionOf(reeks(3)));
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ success: true, count: 4 });
    expect(schrijf.mock.calls).toEqual([[nieuw]]);
    expect(schrijf).toHaveBeenCalledBefore(log);
    expect(mem.planningCodes).toEqual(nieuw);
    expect(res.headers.get(REV)).toBe(revisionOf(nieuw));
    const vast = { domain: 'planning_codes', actorRole: 'planner', actorName: mem.users[1].name, gelogdOp: KLOK_ISO };
    const detail = (verb: string, naam: string, tekst: string) => ({
      ...vast, action: 'Code ' + verb, message: naam + ', ' + tekst + ' [service].', entityId: naam, entityType: 'planning_code',
    });
    expect(mem.activity).toEqual([
      { ...vast, action: 'Planningscodes opgeslagen',
        message: '4 planningscodes opgeslagen. toegevoegd: p5, p7 · verwijderd: p2 · gewijzigd: p1.' },
      detail('toegevoegd', 'p5', '(geen omschrijving)'), detail('toegevoegd', 'p7', 'Proef p7'),
      detail('gewijzigd', 'p1', 'Anders'), detail('verwijderd', 'p2', 'Proef p2'),
    ]);
  });

  it('logt ook wijzigingen aan een enkele vlag of categorie en negeert alleen een hoofdletterverschil in de sleutel', async () => {
    mem.planningCodes = reeks(5);
    const nieuw = [code('p0', { category: 'training' }), code('p1', { countsAsShift: false }), code('p2', { isPaidAbsence: true }),
      code('p3', { isDayOff: true }), { ...code('p4'), code: 'P4' }];
    const res = await bewaar(nieuw, revisionOf(reeks(5)));
    expect(res.status).toBe(200);
    expect(mem.activity.map(a => [a.entityId, a.message])).toEqual([
      [undefined, '5 planningscodes opgeslagen. toegevoegd: geen details · verwijderd: geen details · gewijzigd: p0, p1, p2, p3.'],
      ['p0', 'p0, Proef p0 [training].'], ['p1', 'p1, Proef p1 [service].'],
      ['p2', 'p2, Proef p2 [service].'], ['p3', 'p3, Proef p3 [service].'],
    ]);
  });

  it('geeft de versie van de herlezen serverlijst, ook wanneer opslag de invoer vereenvoudigt', async () => {
    const opslag = await import('../../api/_lib/storage.js');
    mem.planningCodes = reeks(1);
    const nieuw = [code(' K '), code('k')];
    const canoniek = [code('k')];
    vi.spyOn(opslag, 'savePlanningCodesData').mockImplementationOnce(async () => { mem.planningCodes = canoniek; });
    const res = await bewaar(nieuw, revisionOf(reeks(1)));
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ success: true, count: 2 });
    expect(mem.codesLezingen).toBe(2);
    expect(res.headers.get(REV)).toBe(revisionOf(canoniek));
    expect(res.headers.get(REV)).not.toBe(revisionOf(nieuw));
    const opnieuw = await bewaar(canoniek, res.headers.get(REV)!);
    expect(opnieuw.status).toBe(200);
  });

  it('logt geen succes als bewaren mislukt', async () => {
    const opslag = await import('../../api/_lib/storage.js');
    mem.planningCodes = reeks(1);
    vi.spyOn(opslag, 'savePlanningCodesData').mockRejectedValueOnce(new Error('proef'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await bewaar(reeks(2), revisionOf(reeks(1)));
    expect(res).toMatchObject({ status: 500, json: { error: 'Planningscodes opslaan is mislukt.' } });
    expect(mem.planningCodes).toEqual(reeks(1));
    expect(mem.activity).toEqual([]);
  });
});
