// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanningCodeRecord } from '../api/_lib/types.js';

// De API-tests gebruiken het harnas. Hier lopen de opslagfuncties zelf.
// Zoals in storageRuilBeslissing.test.ts bewaart de nepclient elke query.
type Stap = [string, ...unknown[]];
type Query = Stap[];
const proef = vi.hoisted(() => ({
  queries: [] as Query[],
  antwoord: null as null | ((query: Query) => unknown),
  kopie: vi.fn(), verwijder: vi.fn(), links: vi.fn(), map: vi.fn(),
  beheer: true,
}));

vi.mock('../api/_lib/db.js', () => {
  function keten(q: Query): unknown {
    return new Proxy({}, {
      get(_t, naam: string) {
        if (naam === 'then') return (ok: (v: unknown) => void) => ok(proef.antwoord?.(q) ?? { data: [], error: null });
        return (...args: unknown[]) => { q.push([naam, ...args]); return keten(q); };
      },
    });
  }
  const storage = { from: proef.map };
  return {
    db: { storage, from(tabel: string) {
      const q: Query = [['from', tabel]];
      proef.queries.push(q);
      return keten(q);
    } },
    supabase: null,
    get supabaseAdmin() { return proef.beheer ? { storage } : null; },
  };
});

const {
  listUserDocuments, getUserDocument, insertUserDocument, deleteUserDocument, markUserDocumentOpened,
  ondertekenDocumenten, kopieerOnthaalDocumentenNaar, deleteAllDocumentsForUser,
  getPlanningCodesData, savePlanningCodesData,
} = await import('../api/_lib/storage.js');

const NU = '2026-03-28T23:45:00.000Z';
const TABEL = ['from', 'user_documents'];
const fout = { message: 'Proefstoring' };
const stap = (q: Query, naam: string) => q.find(([bewerking]) => bewerking === naam);
const invoegingen = () => proef.queries.filter(q => stap(q, 'insert')).map(q => stap(q, 'insert')![1]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NU));
  proef.queries = [];
  proef.antwoord = null;
  proef.beheer = true;
  proef.kopie.mockReset().mockResolvedValue({ error: null });
  proef.verwijder.mockReset().mockResolvedValue({ error: null });
  proef.links.mockReset().mockResolvedValue({ data: [], error: null });
  proef.map.mockReset().mockReturnValue({ copy: proef.kopie, remove: proef.verwijder, createSignedUrls: proef.links });
});

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const rij = {
  id: 12, user_id: 8, filename: 'Proef.txt.pdf', storage_path: '8/proef', category: 'Proef', size_bytes: 17,
  uploaded_at: '2026-02-01T04:05:06Z', uploaded_by: 'Proefbeheer', opened_at: '2026-03-01T06:07:08Z',
};
const document = {
  id: '12', userId: '8', filename: 'Proef.txt.pdf', storagePath: '8/proef', category: 'Proef', sizeBytes: 17,
  uploadedAt: '2026-02-01T04:05:06Z', uploadedBy: 'Proefbeheer', openedAt: '2026-03-01T06:07:08Z',
};

describe('Documenten lezen en bewaren', () => {
  it('geeft voor een leeg nummer niets en raadpleegt geen tabel', async () => {
    expect(await listUserDocuments('')).toEqual([]);
    expect(proef.queries).toEqual([]);
  });

  it('leest zonder filter ook andere gebruikers en geeft ontbrekende velden als null', async () => {
    proef.antwoord = () => ({ data: [rij, { id: 15, user_id: 9, filename: 't.pdf', storage_path: '9/t', uploaded_at: NU, size_bytes: 0 }] });
    expect(await listUserDocuments()).toStrictEqual([document, {
      id: '15', userId: '9', filename: 't.pdf', storagePath: '9/t', uploadedAt: NU, category: null, sizeBytes: 0, uploadedBy: null, openedAt: null,
    }]);
    expect(proef.queries).toEqual([[TABEL, ['select', '*'], ['order', 'uploaded_at', { ascending: false }], ['order', 'id', { ascending: false }], ['range', 0, 999]]]);
  });

  it('vraagt ook voorbij duizend elke pagina voor dezelfde persoon op, nieuwste eerst', async () => {
    const data = Array.from({ length: 1003 }, (_, i) => ({ ...rij, id: i + 1, uploaded_at: new Date(Date.parse(NU) - 1000 * i).toISOString() }));
    proef.antwoord = q => {
      const bereik = stap(q, 'range');
      const van = Number(bereik?.[1] ?? 0);
      return { data: data.slice(van, van + 1000), error: null };
    };
    const uit = await listUserDocuments('8');
    expect(uit).toHaveLength(1003);
    expect(uit.map(d => d.id)).toEqual(data.map(r => String(r.id)));
    expect(uit[1000]).toStrictEqual({ ...document, id: '1001', uploadedAt: data[1000].uploaded_at });
    expect(proef.queries).toEqual([0, 1000].map(van => [
      TABEL, ['select', '*'], ['order', 'uploaded_at', { ascending: false }], ['order', 'id', { ascending: false }], ['range', van, van + 999], ['eq', 'user_id', '8'],
    ]));
  });

  it('leest één document per nummer en geeft null voor een onbekend nummer', async () => {
    proef.antwoord = q => ({ data: stap(q, 'eq')?.[2] === '12' ? rij : null });
    expect(await getUserDocument('12')).toStrictEqual(document);
    expect(await getUserDocument('13')).toBeNull();
    expect(proef.queries).toEqual(['12', '13'].map(id => [TABEL, ['select', '*'], ['eq', 'id', id], ['maybeSingle']]));
  });

  it('schrijft de zes invoervelden en leest nummer en tijdstippen van de bewaarde rij', async () => {
    proef.antwoord = () => ({ data: rij, error: null });
    expect(await insertUserDocument(document)).toStrictEqual(document);
    expect(proef.queries).toEqual([[TABEL, ['insert', {
      user_id: '8', filename: 'Proef.txt.pdf', storage_path: '8/proef', category: 'Proef', size_bytes: 17, uploaded_by: 'Proefbeheer',
    }], ['select', '*'], ['single']]]);
  });

  it('schrijft null bij ontbrekende velden, bewaart nul en lege tekst', async () => {
    proef.antwoord = () => ({ data: rij });
    const velden = { userId: '8', filename: 'f.pdf', storagePath: '8/f' };
    await insertUserDocument(velden);
    await insertUserDocument({ ...velden, sizeBytes: 0, category: '', uploadedBy: '' });
    const basis = { user_id: '8', filename: 'f.pdf', storage_path: '8/f' };
    expect(invoegingen()).toStrictEqual([
      { ...basis, category: null, size_bytes: null, uploaded_by: null },
      { ...basis, category: '', size_bytes: 0, uploaded_by: '' },
    ]);
  });

  it('verwijdert op documentnummer', async () => {
    await deleteUserDocument('12');
    expect(proef.queries).toEqual([[TABEL, ['delete'], ['eq', 'id', '12']]]);
  });

  it('geeft lees-, schrijf- en verwijderfouten door', async () => {
    proef.antwoord = () => ({ error: fout });
    await expect(listUserDocuments('8')).rejects.toEqual(fout);
    await expect(getUserDocument('12')).rejects.toEqual(fout);
    await expect(insertUserDocument(document)).rejects.toEqual(fout);
    await expect(deleteUserDocument('12')).rejects.toEqual(fout);
  });

  it('schrijft alleen de eerste opening voor het juiste document én de eigenaar', async () => {
    const rijen = [
      { id: '12', user_id: '8', opened_at: null as string | null },
      { id: '13', user_id: '8', opened_at: null as string | null },
    ];
    proef.antwoord = q => {
      for (const r of rijen) {
        const filters = q.filter(([n]) => n === 'eq' || n === 'is');
        if (filters.every(([, k, waarde]) => r[k as keyof typeof r] === waarde)) Object.assign(r, stap(q, 'update')![1]);
      }
      return { error: null };
    };
    await markUserDocumentOpened('12', '7');
    expect(rijen[0].opened_at).toBeNull();
    await markUserDocumentOpened('12', '8');
    vi.setSystemTime(new Date('2026-04-04T10:00:00Z'));
    await markUserDocumentOpened('12', '8');
    expect(rijen.map(r => r.opened_at)).toEqual([NU, null]);
    expect(proef.queries[1]).toEqual([TABEL, ['update', { opened_at: NU }], ['eq', 'id', '12'], ['eq', 'user_id', '8'], ['is', 'opened_at', null]]);
  });

  it('laat een opslagstoring de opening niet blokkeren', async () => {
    proef.antwoord = () => { throw new Error('proef'); };
    await expect(markUserDocumentOpened('12', '8')).resolves.toBeUndefined();
  });

  it('ondertekent unieke paden ineens en houdt alleen geldige links over', async () => {
    expect(await ondertekenDocumenten([''], 900)).toEqual(new Map());
    expect(proef.map).not.toHaveBeenCalled();
    proef.links.mockResolvedValueOnce({ data: [
      { path: 'a', signedUrl: 'link-a' }, { path: 'b', signedUrl: 'link-b', error: 'proef' },
      { path: 'c', signedUrl: '' }, { path: '', signedUrl: 'link-d' },
    ] });
    expect(await ondertekenDocumenten(['a', '', 'a', 'b', 'c'], 300)).toEqual(new Map([['a', 'link-a']]));
    expect(proef.map.mock.calls).toEqual([['user-documents']]);
    expect(proef.links.mock.calls).toEqual([[['a', 'b', 'c'], 300]]);
    proef.links.mockResolvedValueOnce({ error: fout });
    await expect(ondertekenDocumenten(['a'], 300)).rejects.toEqual(fout);
  });
});

describe('Onthaaldocumenten', () => {
  const bron = (filename: string, storage_path: string) => ({ ...rij, filename, storage_path, category: 'Onthaal' });
  function bronnen(data: object[], eigen: object[] = []) {
    proef.antwoord = q => {
      if (stap(q, 'insert')) return { data: rij };
      return { data: stap(q, 'ilike') ? data : eigen };
    };
  }

  it('kiest de nieuwste naam één keer, slaat eigen en lege namen over en bewaart onder het nieuwe nummer', async () => {
    const lang = 'Begin ' + 'x'.repeat(95) + ' * gids.pdf';
    bronnen([
      bron('Regels / mei.pdf', '8/nieuw'), bron('regels / MEI.pdf', '8/oud'),
      bron('Klaar.pdf', '8/klaar'), { ...bron('Eigen.pdf', '7/eigen'), user_id: 7 }, bron('', '8/leeg'),
      { ...bron(lang, '8/lang'), category: 'ONTHAAL', size_bytes: 0 },
    ], [{ filename: 'KLAAR.PDF' }]);
    expect(await kopieerOnthaalDocumentenNaar('7')).toBe(2);
    expect(proef.queries.slice(0, 2)).toEqual([
      [TABEL, ['select', '*'], ['ilike', 'category', 'onthaal'], ['order', 'uploaded_at', { ascending: false }], ['limit', 200]],
      [TABEL, ['select', 'filename'], ['eq', 'user_id', '7']],
    ]);
    expect(proef.map.mock.calls).toEqual([['user-documents'], ['user-documents']]);
    expect(proef.kopie.mock.calls.map(([pad]) => pad)).toEqual(['8/nieuw', '8/lang']);
    const [a, b] = proef.kopie.mock.calls.map(([, pad]) => String(pad));
    expect(a).toMatch(/^7\/[0-9a-f-]{36}-Regels_mei\.pdf$/i);
    expect(b).toMatch(/^7\/[0-9a-f-]{36}-x{91}_gids\.pdf$/i);
    expect(a.slice(2, 38)).not.toBe(b.slice(2, 38));
    expect(invoegingen()).toEqual([
      { user_id: '7', filename: 'Regels / mei.pdf', storage_path: a, category: 'Onthaal', size_bytes: 17, uploaded_by: 'automatisch (onthaal)' },
      { user_id: '7', filename: lang, storage_path: b, category: 'ONTHAAL', size_bytes: 0, uploaded_by: 'automatisch (onthaal)' },
    ]);
  });

  it('gaat na een mislukte kopie verder en bewaart uitsluitend de geslaagde kopie', async () => {
    bronnen([bron('A.pdf', '8/a'), bron('B.pdf', '8/b')]);
    proef.kopie.mockResolvedValueOnce({ error: fout });
    const foutlog = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await kopieerOnthaalDocumentenNaar('7')).toBe(1);
    expect(foutlog).toHaveBeenCalledWith('[onthaal-docs] kopie voor 7 mislukt:', fout.message);
    expect(proef.kopie).toHaveBeenCalledTimes(2);
    expect(invoegingen()).toEqual([expect.objectContaining({ filename: 'B.pdf', storage_path: proef.kopie.mock.calls[1][1] })]);
  });

  it('slaat de hele opdracht over zonder beheeropslag', async () => {
    proef.beheer = false;
    expect(await kopieerOnthaalDocumentenNaar('7')).toBe(0);
    expect(proef.queries).toEqual([]);
  });

  it.each([{ data: [] }, { data: null, error: fout }, { data: [rij], error: fout }])('stopt bij lege of mislukte bronlezing %#', async uit => {
    proef.antwoord = () => uit;
    expect(await kopieerOnthaalDocumentenNaar('7')).toBe(0);
    expect(proef.queries).toHaveLength(1);
    expect(proef.map).not.toHaveBeenCalled();
  });
});

describe('Alle documenten van één gebruiker opruimen', () => {
  const lijst = [TABEL, ['select', 'id,storage_path'], ['eq', 'user_id', '8']];
  const wissen = [TABEL, ['delete'], ['eq', 'user_id', '8']];
  const data = [{ id: 'a', storage_path: '8/a' }, { id: 'b', storage_path: '' }, { id: 'c', storage_path: '8/c' }];

  it.each([false, true])('wist de rijen ook wanneer opslag een fout teruggeeft (%s)', async metFout => {
    const volgorde: string[] = [];
    const waarschuwing = vi.spyOn(console, 'warn').mockImplementation(() => {});
    proef.antwoord = q => {
      if (stap(q, 'delete')) { volgorde.push('rijen'); return { error: null }; }
      return { data };
    };
    proef.verwijder.mockImplementationOnce(async () => { volgorde.push('bestanden'); return { error: metFout ? fout : null }; });
    expect(await deleteAllDocumentsForUser('8')).toBe(3);
    expect(proef.queries).toEqual([lijst, wissen]);
    expect(proef.map.mock.calls).toEqual([['user-documents']]);
    expect(proef.verwijder.mock.calls).toEqual([[['8/a', '8/c']]]);
    expect(volgorde).toEqual(['bestanden', 'rijen']);
    if (metFout) expect(waarschuwing).toHaveBeenCalledWith('[documenten] storage-opruiming voor 8 deels mislukt:', fout.message);
    else expect(waarschuwing).not.toHaveBeenCalled();
  });

  it.each([false, true])('wist de rijen zonder bestandspaden of beheeropslag (%s)', async zonderBeheer => {
    proef.beheer = !zonderBeheer;
    proef.antwoord = () => ({ data: zonderBeheer ? data : [data[1]] });
    expect(await deleteAllDocumentsForUser('8')).toBe(zonderBeheer ? 3 : 1);
    expect(proef.queries).toEqual([lijst, wissen]);
    expect(proef.map).not.toHaveBeenCalled();
  });

  it.each([{ data: [] }, { data, error: fout }])('doet niets bij een lege of mislukte lezing %#', async uit => {
    proef.antwoord = () => uit;
    expect(await deleteAllDocumentsForUser('8')).toBe(0);
    expect(proef.queries).toEqual([lijst]);
    expect(proef.map).not.toHaveBeenCalled();
  });

  it('geeft nul terug als de rijen niet weg kunnen', async () => {
    proef.antwoord = q => stap(q, 'delete') ? { error: fout } : { data };
    const foutlog = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await deleteAllDocumentsForUser('8')).toBe(0);
    expect(proef.queries).toEqual([lijst, wissen]);
    expect(foutlog).toHaveBeenCalledWith('[documenten] opruimen voor verwijderde gebruiker 8 mislukt:', fout);
  });
});

describe('Planningscodes in de opslag', () => {
  const codes = ['from', 'planning_codes'];
  const lees = [codes, ['select', '*'], ['order', 'code', { ascending: true }]];
  const bestaand = [
    { code: 'a', category: 'service', description: 'Oud', counts_as_shift: true },
    { code: 'b', category: 'leave', description: 'Weg', is_day_off: true },
    { code: 'c', category: 'absence', description: 'Ook weg', is_paid_absence: true },
  ];
  const code = (naam: string, extra: Partial<PlanningCodeRecord> = {}): PlanningCodeRecord => ({
    code: naam, category: 'service', description: 'Proef', countsAsShift: true, isPaidAbsence: false, isDayOff: false, ...extra,
  });

  it('leest op code en zet de drie vlaggen onafhankelijk om', async () => {
    proef.antwoord = () => ({ data: bestaand });
    expect(await getPlanningCodesData()).toStrictEqual([
      code('a', { description: 'Oud' }),
      code('b', { category: 'leave', description: 'Weg', countsAsShift: false, isDayOff: true }),
      code('c', { category: 'absence', description: 'Ook weg', countsAsShift: false, isPaidAbsence: true }),
    ]);
    expect(proef.queries).toEqual([lees]);
  });

  it('normaliseert vóór vergelijken, verwerpt lege codes, neemt de laatste dubbele en verwijdert alleen verdwenen codes', async () => {
    proef.antwoord = () => ({ data: bestaand });
    await savePlanningCodesData([
      code(' A ', { description: 'Eerste' }), code(''), code('   '),
      code(' D ', { category: 'leave', description: '  Vrij ', countsAsShift: false, isDayOff: true }),
      code('a', { category: 'absence', description: '  Laatste ', countsAsShift: false, isPaidAbsence: true }),
      code('p'),
    ]);
    expect(proef.queries).toEqual([
      lees,
      [codes, ['delete'], ['in', 'code', ['b', 'c']]],
      [codes, ['upsert', [
        { code: 'a', category: 'absence', description: 'Laatste', counts_as_shift: false, is_paid_absence: true, is_day_off: false },
        { code: 'd', category: 'leave', description: 'Vrij', counts_as_shift: false, is_paid_absence: false, is_day_off: true },
        { code: 'p', category: 'service', description: 'Proef', counts_as_shift: true, is_paid_absence: false, is_day_off: false },
      ]]],
    ]);
  });

  it('verwijdert alles zonder upsert bij alleen lege codes', async () => {
    proef.antwoord = () => ({ data: bestaand });
    await savePlanningCodesData([code(' '), code('')]);
    expect(proef.queries).toEqual([lees, [codes, ['delete'], ['in', 'code', ['a', 'b', 'c']]]]);
  });

  it('verwijdert niets als alle sleutels blijven', async () => {
    proef.antwoord = () => ({ data: [bestaand[0]] });
    await savePlanningCodesData([code(' A ')]);
    expect(proef.queries).toEqual([lees, [codes, ['upsert', [expect.objectContaining({ code: 'a' })]]]]);
  });

  it.each(['select', 'delete', 'upsert'])('geeft een fout bij %s door en stopt op die bewerking', async bewerking => {
    proef.antwoord = q => stap(q, bewerking) ? { error: fout } : { data: bestaand };
    await expect(savePlanningCodesData([code('a')])).rejects.toEqual(fout);
    const volgorde = ['select', 'delete', 'upsert'];
    expect(proef.queries.map(q => q[1][0])).toEqual(volgorde.slice(0, volgorde.indexOf(bewerking) + 1));
  });
});
