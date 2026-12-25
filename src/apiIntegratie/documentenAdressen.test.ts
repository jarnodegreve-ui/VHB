// @vitest-environment node
import { api, KLOK_ISO, mem } from './harnas';
import { afterEach, describe, expect, it, vi } from 'vitest';

const PAD = '/api/documents';
const ALLE = PAD + '/broadcast';
const ADMIN = 'tok-admin';
const PDF = 'data:application/pdf;base64,';
const invoer = { filename: 'proef.pdf', dataUrl: PDF + 'AQIDBA==' };
const upload = (body: object, pad = PAD) => api('POST', pad, { token: ADMIN, body });
const wis = (id: string) => api('DELETE', PAD + '/' + id, { token: ADMIN });
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

afterEach(() => { vi.restoreAllMocks(); });

// Alleen de bestanden en de externe acties zijn nagebootst. Het harnas
// houdt de rijen, het logboek en de verzonden meldingen per test bij.
function bestanden() {
  const zet = vi.fn(async (_pad: string, _inhoud: Buffer, _opties: unknown): Promise<{ error: Error | null }> => ({ error: null }));
  const verwijder = vi.fn(async (_paden: string[]): Promise<{ error: Error | null }> => ({ error: null }));
  const van = vi.fn((_naam: string) => ({ upload: zet, remove: verwijder }));
  mem.supabaseAdmin = { storage: { from: van } };
  return { zet, verwijder, van };
}

function controleerPad(pad: string, id: string, naam: string) {
  expect(pad.split('/')).toHaveLength(2);
  expect(pad.startsWith(id + '/')).toBe(true);
  expect(pad.endsWith('-' + naam)).toBe(true);
  const tussen = pad.slice(id.length + 1, -naam.length - 1);
  expect(tussen).toMatch(uuid);
  return tussen;
}

function melding(userIds: string[], filename: string) {
  expect(mem.pushesSent).toEqual([{ userIds, payload: {
    title: 'Nieuw document', soort: 'document', url: '/?view=documenten',
    body: 'Er staat een nieuw document voor je klaar: ' + filename + '.',
  } }]);
}

function log(actie: string, tekst: string, id?: string) {
  expect(mem.activity).toEqual([{
    domain: 'users', action: actie, message: tekst, actorRole: 'admin', actorName: mem.users[0].name, gelogdOp: KLOK_ISO,
    entityType: id ? 'user' : undefined, entityId: id,
  }]);
}

function geenBijwerking() {
  expect(mem.documents).toEqual([]);
  expect(mem.pushesSent).toEqual([]);
  expect(mem.activity).toEqual([]);
}

describe('Persoonlijk document', () => {
  it('gebruikt de ontvanger voor pad, rij, log en melding en bewaart de originele naam', async () => {
    const { van, zet } = bestanden();
    const res = await upload({ ...invoer, userId: ' 4 ', filename: '  proef / juli (é).PDF  ', category: '  Attest ' });
    expect(res.status).toBe(200);
    expect(van.mock.calls).toEqual([['user-documents']]);
    const pad = zet.mock.calls[0][0];
    controleerPad(pad, '4', 'proef_juli_.PDF');
    expect(zet.mock.calls).toEqual([[pad, Buffer.from([1, 2, 3, 4]), { contentType: 'application/pdf', upsert: false }]]);
    const document = {
      id: 'doc-1', userId: '4', filename: 'proef / juli (é).PDF', storagePath: pad, category: 'Attest',
      uploadedAt: '2026-07-01T00:00:00Z', uploadedBy: mem.users[0].name, sizeBytes: 4,
    };
    expect(mem.documents).toEqual([document]);
    expect(res.json).toEqual({ success: true, document });
    log('Document toegevoegd', 'proef / juli (é).PDF voor Chauffeur B (Attest).', '4');
    melding(['4'], document.filename);
  });

  it('geeft twee gelijknamige uploads een nieuw pad en houdt de laatste 100 veilige tekens', async () => {
    const { zet } = bestanden();
    const filename = 'prefix ' + 'a'.repeat(96) + '.jpg';
    for (let i = 0; i < 2; i++) {
      const res = await upload({ userId: '3', filename, category: ' ', dataUrl: 'data:image/jpeg;base64,Bw==' });
      expect(res.status).toBe(200);
    }
    const ids = zet.mock.calls.map(([pad, bytes, opties]) => {
      expect(bytes).toEqual(Buffer.from([7]));
      expect(opties).toEqual({ contentType: 'image/jpeg', upsert: false });
      return controleerPad(pad, '3', filename.slice(-100));
    });
    expect(new Set(ids).size).toBe(2);
    expect(mem.documents.map(d => d.category)).toEqual([null, null]);
    expect(mem.activity.map(a => a.message)).toEqual(Array(2).fill(filename + ' voor Chauffeur A.'));
  });

  it('controleert extensie en opgegeven mediatype apart en leest de inhoud niet als pdf', async () => {
    const { zet } = bestanden();
    const res = await upload({ userId: '3', filename: 'proef.jpeg', dataUrl: 'data:image/png;base64,AA==' });
    expect(res.status).toBe(200);
    expect(zet.mock.calls[0]).toEqual([res.json.document.storagePath, Buffer.from([0]), { contentType: 'image/png', upsert: false }]);
  });

  it.each([[' ', 'userId is verplicht.'], ['onbekend', 'Onbekende gebruiker.']])('weigert de ontvanger "%s" vóór opladen', async (userId, error) => {
    const { van } = bestanden();
    const res = await upload({ userId, ...invoer });
    expect(res).toMatchObject({ status: 400, json: { error } });
    expect(van).not.toHaveBeenCalled();
    geenBijwerking();
  });

  it('laat geen rij, melding of log achter als het bestand niet bewaard raakt', async () => {
    const { zet } = bestanden();
    const fout = new Error('proefopslag');
    zet.mockResolvedValueOnce({ error: fout });
    const foutlog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await upload({ userId: '3', ...invoer });
    expect(res).toMatchObject({ status: 500, json: { error: 'Document uploaden is mislukt.' } });
    expect(foutlog).toHaveBeenCalledWith('Document uploaden mislukt:', fout);
    geenBijwerking();
  });
});

describe.each([PAD, ALLE])('Bestandscontrole bij %s', pad => {
  const naam = 'Geef een PDF- of afbeeldingsbestand (.pdf/.png/.jpg).';
  const type = 'Bestand is geen geldige data-URL (PDF/PNG/JPG).';
  it.each([
    ['geen naam', '  ', invoer.dataUrl, naam],
    ['verkeerde extensie', 'proef.pdf.txt', invoer.dataUrl, naam],
    ['ander mediatype', 'proef.pdf', 'data:text/plain;base64,AQID', type],
    ['zonder data-URL', 'proef.pdf', 'AQID', type],
    ['niets na de komma', 'proef.pdf', PDF, type],
    ['nul bytes', 'proef.pdf', PDF + '=', 'Bestand is leeg.'],
  ])('weigert %s zonder te bewaren', async (_geval, filename, dataUrl, error) => {
    const { van } = bestanden();
    const res = await upload({ userId: '3', filename, dataUrl }, pad);
    expect(res.status).toBe(400);
    expect(res.json).toEqual({ error });
    expect(van).not.toHaveBeenCalled();
    geenBijwerking();
  });

  it('weigert ontbrekende opslag', async () => {
    expect(await upload({ userId: '3', ...invoer }, pad)).toMatchObject({
      status: 500, json: { error: 'SUPABASE_SERVICE_ROLE_KEY ontbreekt.' },
    });
    geenBijwerking();
  });
});

describe('Rondsturen', () => {
  function groep() {
    mem.users.push(
      { id: '5', name: 'Oud', role: 'chauffeur', isActive: false },
      { id: '6', name: 'Proef', role: 'technieker', isActive: true },
      { id: '7', name: 'Invaller', role: 'chauffeur' },
    );
  }

  it('bewaart een eigen kopie per actieve chauffeur, ook zonder expliciete activiteitsvlag', async () => {
    groep();
    const { van, zet } = bestanden();
    const filename = 'Regels ' + 'b'.repeat(90) + ' * gids.PNG';
    const res = await upload({ filename: ' ' + filename + ' ', category: ' Onthaal ', dataUrl: 'data:image/png;base64,CAk=' }, ALLE);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ success: true, count: 3 });
    expect(van.mock.calls).toEqual(Array(3).fill(['user-documents']));
    const ids = ['3', '4', '7'];
    const paden = zet.mock.calls.map(([pad, bytes, opties], i) => {
      expect(bytes).toEqual(Buffer.from([8, 9]));
      expect(opties).toEqual({ contentType: 'image/png', upsert: false });
      return controleerPad(pad, ids[i], ('Regels_' + 'b'.repeat(90) + '_gids.PNG').slice(-100));
    });
    expect(new Set(paden).size).toBe(3);
    expect(mem.documents).toEqual(ids.map((userId, i) => ({
      id: 'doc-' + (i + 1), userId, filename, storagePath: zet.mock.calls[i][0], sizeBytes: 2,
      category: 'Onthaal', uploadedBy: mem.users[0].name, uploadedAt: '2026-07-01T00:00:00Z',
    })));
    log('Document rondgestuurd', filename + ' (Onthaal) naar 3 chauffeur(s).');
    melding(ids, filename);
  });

  it.each([false, true])('telt alleen geslaagde kopieën maar meldt aan de hele groep (alles mislukt: %s)', async alles => {
    groep();
    const { zet } = bestanden();
    zet.mockImplementation(async pad => ({ error: alles || pad.startsWith('4/') ? new Error('proef') : null }));
    const foutlog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await upload({ ...invoer, category: ' ' }, ALLE);
    const count = alles ? 0 : 2;
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ success: true, count });
    expect(zet.mock.calls.map(([pad]) => pad.split('/')[0])).toEqual(['3', '4', '7']);
    expect(mem.documents.map(d => [d.userId, d.category])).toEqual(alles ? [] : [['3', null], ['7', null]]);
    expect(foutlog).toHaveBeenCalledWith('[broadcast] upload voor 4 mislukt:', 'proef');
    log('Document rondgestuurd', 'proef.pdf naar ' + count + ' chauffeur(s).');
    melding(['3', '4', '7'], 'proef.pdf');
  });

  it('weigert een lijst zonder actieve chauffeurs', async () => {
    const { van } = bestanden();
    mem.users.filter(u => u.role === 'chauffeur').forEach(u => { u.isActive = false; });
    const res = await upload(invoer, ALLE);
    expect(res).toMatchObject({ status: 400, json: { error: 'Geen actieve chauffeurs gevonden.' } });
    expect(van).not.toHaveBeenCalled();
    geenBijwerking();
  });

  it('breekt af bij een geworpen fout van de opslag', async () => {
    const { zet } = bestanden();
    zet.mockRejectedValueOnce(new Error('proef'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await upload(invoer, ALLE)).toMatchObject({ status: 500, json: { error: 'Document rondsturen is mislukt.' } });
    expect(zet).toHaveBeenCalledTimes(1);
    geenBijwerking();
  });
});

const rij = (id: string, userId: string) => ({
  id, userId, filename: id + '.pdf', storagePath: userId + '/proef-' + id, uploadedAt: KLOK_ISO,
});

describe('Verwijderen', () => {
  it.each([false, true])('wist alleen de gevraagde rij, ook met foutantwoord van de bestandenopslag (%s)', async fout => {
    mem.documents = [rij('a', '3'), rij('b', '4'), rij('c', '4')];
    const { van, verwijder } = bestanden();
    const waarschuwing = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const probleem = new Error('proef');
    if (fout) verwijder.mockResolvedValueOnce({ error: probleem });
    const res = await wis('b');
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ success: true });
    expect(van.mock.calls).toEqual([['user-documents']]);
    expect(verwijder.mock.calls).toEqual([[['4/proef-b']]]);
    expect(mem.documents).toEqual([rij('a', '3'), rij('c', '4')]);
    if (fout) expect(waarschuwing).toHaveBeenCalledWith('Document-bestand kon niet worden verwijderd:', probleem);
    else expect(waarschuwing).not.toHaveBeenCalled();
    log('Document verwijderd', 'b.pdf.', '4');
    expect(mem.pushesSent).toEqual([]);
  });

  it('laat de rij wel staan als verwijderen een fout gooit', async () => {
    mem.documents = [rij('a', '3')];
    const { verwijder } = bestanden();
    verwijder.mockRejectedValueOnce(new Error('proef'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await wis('a')).toMatchObject({ status: 500, json: { error: 'Document verwijderen is mislukt.' } });
    expect(mem.documents).toEqual([rij('a', '3')]);
    expect(mem.activity).toEqual([]);
  });

  it('weigert een onbekend nummer zonder de bestandenopslag aan te spreken', async () => {
    const { van } = bestanden();
    mem.documents = [rij('a', '3')];
    expect(await wis('b')).toMatchObject({ status: 404, json: { error: 'Document niet gevonden.' } });
    expect(van).not.toHaveBeenCalled();
    expect(mem.documents).toEqual([rij('a', '3')]);
    expect(mem.activity).toEqual([]);
  });

  it('weigert een planner vóór het verwijderen', async () => {
    const { van } = bestanden();
    mem.documents = [rij('a', '3')];
    expect((await api('DELETE', PAD + '/a', { token: 'tok-planner' })).status).toBe(403);
    expect(van).not.toHaveBeenCalled();
    expect(mem.documents).toEqual([rij('a', '3')]);
    expect(mem.activity).toEqual([]);
  });
});

describe('Documentlinks', () => {
  it.each([['tok-a', '3'], ['tok-planner', '2'], ['tok-admin', '4']])(
    'ondertekent alleen toegankelijke bestanden in één keer voor 15 minuten (%s)', async (token, eigenaar) => {
      const opslag = await import('../../api/_lib/storage.js');
      mem.documents = ['2', '3', '4'].flatMap(id => [rij('a' + id, id), rij('b' + id, id)]);
      const a = rij('a' + eigenaar, eigenaar);
      const b = rij('b' + eigenaar, eigenaar);
      const onderteken = vi.spyOn(opslag, 'ondertekenDocumenten').mockResolvedValue(new Map([[b.storagePath, 'https://proef.invalid/b']]));
      const res = await api('GET', PAD + '?userId=4', { token });
      expect(res.status).toBe(200);
      expect(onderteken.mock.calls).toEqual([[[a.storagePath, b.storagePath], 900]]);
      expect(res.json).toEqual([{ ...a, url: null }, { ...b, url: 'https://proef.invalid/b' }]);
    },
  );

  it('geeft de beheerder zonder filter alle rijen, zonder links als ondertekenen mislukt', async () => {
    const opslag = await import('../../api/_lib/storage.js');
    mem.documents = [rij('a', '3'), rij('b', '4')];
    const probleem = new Error('proef');
    vi.spyOn(opslag, 'ondertekenDocumenten').mockRejectedValue(probleem);
    const foutlog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await api('GET', PAD, { token: ADMIN });
    expect(res.status).toBe(200);
    expect(res.json).toEqual(mem.documents.map(d => ({ ...d, url: null })));
    expect(foutlog).toHaveBeenCalledWith('Documentlinks ondertekenen is mislukt.', probleem);
  });

  it('meldt een mislukte lijstlezing zonder links aan te vragen', async () => {
    const opslag = await import('../../api/_lib/storage.js');
    vi.spyOn(opslag, 'listUserDocuments').mockRejectedValueOnce(new Error('proef'));
    const onderteken = vi.spyOn(opslag, 'ondertekenDocumenten');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await api('GET', PAD, { token: 'tok-a' })).toMatchObject({ status: 500, json: { error: 'Documenten laden is mislukt.' } });
    expect(onderteken).not.toHaveBeenCalled();
  });
});
