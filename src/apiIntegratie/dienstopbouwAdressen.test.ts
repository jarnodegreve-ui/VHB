// @vitest-environment node
import { api, baseUrl, KLOK_ISO, mem } from './harnas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Express } from 'express';
import type { Bevinding, Segment, SegmentType } from '../../shared/dienst';

// Het harnas zet de klok vast en leegt de tabellen voor elke test. De routes,
// de omzetters, de loonberekening en de opslag draaien zoals in het portaal.
const PAD = '/api/dienstopbouw';
const PLANNER = 'tok-planner';
const ADMIN = 'tok-admin';
const CHAUFFEUR = 'tok-a';
const DATUM = '2026-03-07T23:40:00.000Z';
const GEEN_TABEL = 'De dienstopbouw-tabellen bestaan nog niet: draai supabase/2026-09-13_service_segments.sql in de SQL Editor.';
const IMPORTS = 'service_segment_imports';
const DELEN = 'service_segments';

afterEach(() => { vi.restoreAllMocks(); });

const vraag = (methode: string, pad: string, token: string | undefined, body?: unknown) =>
  api(methode, PAD + pad, { token, body });
const lees = (pad: string, token = PLANNER) => vraag('GET', pad, token);
const plaats = (pad: string, token = PLANNER, body?: unknown) => vraag('POST', pad, token, body);

function controleerLog(rol: 'planner' | 'admin', actie: string, tekst: string) {
  expect(mem.activity).toEqual([expect.objectContaining({
    domain: 'services', action: actie, message: tekst, actorRole: rol, gelogdOp: KLOK_ISO,
  })]);
}

function nietsBewaard() {
  expect(mem.loonRijen[IMPORTS]).toEqual([]);
  expect(mem.loonRijen[DELEN]).toEqual([]);
  expect(mem.loonRijen.loon_codes).toEqual([]);
  expect(mem.activity).toEqual([]);
}

const gat: Bevinding = {
  soort: 'gat', ernst: 'fout', serviceNumber: 'X71', dagtypeCode: 'W', volgorde: 2,
  tekst: 'Gat van 5 min tussen RIT (tot 08:15) en LED (vanaf 08:20).',
};
const melding: Bevinding = {
  soort: 'zonder_loop', ernst: 'waarschuwing', serviceNumber: 'X71', dagtypeCode: 'W', volgorde: 2,
  tekst: 'LED 08:20: geen loopnummer.',
};
const waarschuwing = { rij: 4, tekst: 'Ritdeel zonder dienstnummer, overgeslagen.' };
const invoer = (id: string, actief = false, bevindingen: Bevinding[] = []) => ({
  id, created_at: DATUM, imported_by: '2', filename: id + '.xlsx', rijen: 4, diensten: 2,
  dagtypes: ['W', 'Z'], waarschuwingen: [], bevindingen, actief, actief_sinds: actief ? DATUM : null,
});
const antwoord = (id: string, actief = false, bevindingen: Bevinding[] = []) => ({
  id, createdAt: DATUM, importedBy: '2', filename: id + '.xlsx', rijen: 4, diensten: 2,
  dagtypes: ['W', 'Z'], waarschuwingen: [], bevindingen, actief, actiefSinds: actief ? DATUM : null,
});
const rit = {
  serviceNumber: 'X71', dagtypeCode: 'W', volgorde: 1, type: 'RIT', startMin: 460, eindeMin: 495, duurMin: 35,
  loop: 'L1', internLoop: 'I2', lijn: 'P3', variant: 'V4', rit: 'R5', voertuig: 'B6',
  vertrek: 'Proefplein', vertrekCode: 'A7', aankomst: 'Proefpark', aankomstCode: 'E8',
  afstandKm: 12.5, atTijd: '07u39', vtTijd: '08u16',
} satisfies Segment;
const ritRij = {
  service_number: 'X71', dagtype_code: 'W', volgorde: 1, type: 'RIT', start_min: 460, einde_min: 495, duur_min: 35,
  loop: 'L1', intern_loop: 'I2', lijn: 'P3', variant: 'V4', rit: 'R5', voertuig: 'B6',
  vertrek: 'Proefplein', vertrek_code: 'A7', aankomst: 'Proefpark', aankomst_code: 'E8',
  afstand_km: 12.5, at_tijd: '07u39', vt_tijd: '08u16',
};
const deel = (code: string, nr: number, soort: SegmentType, van: number, tot: number, dag = 'W') => ({
  id: [code, dag, nr].join('-'), import_id: 'proef', service_number: code, dagtype_code: dag,
  volgorde: nr, type: soort, start_min: van, einde_min: tot, duur_min: tot - van,
});

// Een storing wordt als een foutantwoord van de betreffende tabel teruggegeven.
// Alleen het harnas kent _run. Alle niet getroffen opdrachten gaan er gewoon door.
async function volgOpslag(storing?: { tabel: string; keer: number; code: string }) {
  const { db } = await import('../../api/_lib/db.js');
  const van = db!.from;
  const groepen: number[] = [];
  let keer = 0;
  const spion = vi.spyOn(db!, 'from').mockImplementation(((tabel: string) => {
    const query = van(tabel);
    const q = query as unknown as {
      _op: string; _rows: unknown[]; _run: () => Promise<unknown>;
    };
    const voerUit = q._run;
    q._run = async () => {
      if (tabel === DELEN && q._op === 'insert') groepen.push(q._rows.length);
      if (storing?.tabel === tabel && ++keer === storing.keer) {
        return { data: null, error: { code: storing.code, message: 'Interne proefmelding' } };
      }
      return voerUit();
    };
    return query;
  }) as typeof van);
  return { groepen, spion };
}

const kop = ['typedag', 'dienstnummer', 'type', 'start', 'einde', 'duur', 'loop', 'intern loopnummer',
  'lijn', 'var', 'rit', 'voertuig', 'vertrek', 'vertrek plaatscode', 'aankomst', 'aankomst plaatscode', 'afstand', 'AT', 'VT'];
const eerste = ['W', 'X71', 'RIT', '07u40', '08u15', '00u35', 'L1', 'I2', 'P3', 'V4', 'R5', 'B6',
  'Proefplein', 'A7', 'Proefpark', 'E8', '12.5', '07u39', '08u16'];
function csv(rijen: string[][] = [eerste]) {
  const tekst = [kop, ...rijen].map(r => r.join(';')).join('\r\n');
  return { bestandBase64: Buffer.from(tekst).toString('base64') };
}

describe('Dienstopbouw · inlezen', () => {
  it('leest het eerste Excel-blad, bewaart de gesorteerde ritdelen en telt alleen fouten als fouten', async () => {
    const xlsx = await import('xlsx');
    const boek = xlsx.utils.book_new();
    const blad = xlsx.utils.aoa_to_sheet([
      kop, ['W', 'X71', 'LED', '08u20', '08u30'], eerste, ['W', '', 'RIT', '09u10', '09u40'],
      ['Z', 'X71', 'ANW', '12u00', '13u00', '00u59'], ['Z', 'X72', 'AVO', '05u00', '05u10'],
      ['W', 'X73', 'RIT', '06u00', ''], ['Z', 'X74', 'XYZ', '09u00', '09u30'],
    ]);
    xlsx.utils.book_append_sheet(boek, blad, 'Ritdelen');
    xlsx.utils.book_append_sheet(boek, xlsx.utils.aoa_to_sheet([kop, eerste]), 'Ander blad');
    const bestandBase64 = xlsx.write(boek, { bookType: 'xlsx', type: 'base64' });
    const res = await plaats('/imports', PLANNER, { bestandBase64, filename: '  proef.xlsx  ' });
    expect(res.status).toBe(201);
    const id = expect.any(String);
    // Onderscheid de drie overgeslagen rijen van de twee waarschuwingen
    // en de ene blokkerende fout bij de vier bewaarde ritdelen.
    const inhoud = {
      rijen: 4, diensten: 2, dagtypes: ['W', 'Z'], actief: false,
      waarschuwingen: [waarschuwing,
        { rij: 7, tekst: 'Dienst X73: start of einde ontbreekt, overgeslagen.' },
        { rij: 8, tekst: 'Onbekend soort ritdeel “XYZ”, overgeslagen.' },
      ],
      bevindingen: [melding, gat, {
        soort: 'duur_klopt_niet', ernst: 'waarschuwing', serviceNumber: 'X71', dagtypeCode: 'Z', volgorde: 1,
        tekst: 'ANW 12:00 tot 13:00 is 60 min, de duur zegt 59 min.',
      }],
    };
    // Het harnas maakt een id aan, maar vult de SQL-standaard voor created_at niet in.
    expect(res.json).toEqual({ id, createdAt: '', importedBy: '2', filename: 'proef.xlsx', actiefSinds: null, ...inhoud });
    expect(mem.loonRijen[IMPORTS]).toEqual([{ id: res.json.id, imported_by: '2', filename: 'proef.xlsx', ...inhoud }]);
    const regels = mem.loonRijen[DELEN];
    expect(regels).toHaveLength(4);
    expect(regels[0]).toEqual({ id, import_id: res.json.id, ...ritRij });
    expect(regels.map(r => [r.import_id, r.service_number, r.dagtype_code, r.volgorde, r.type, r.start_min, r.einde_min, r.duur_min])).toEqual([
      [res.json.id, 'X71', 'W', 1, 'RIT', 460, 495, 35],
      [res.json.id, 'X71', 'W', 2, 'LED', 500, 510, 10],
      [res.json.id, 'X71', 'Z', 1, 'ANW', 720, 780, 59],
      [res.json.id, 'X72', 'Z', 1, 'AVO', 300, 310, 10],
    ]);
    controleerLog('planner', 'Dienstopbouw geïmporteerd', 'proef.xlsx: 4 ritdelen, 2 diensten, 1 fouten, 3 overgeslagen rijen.');
  });

  it('bewaart de 503 verschillende csv-regels in twee groepen en gebruikt de terugvalnaam in het log', async () => {
    const { groepen } = await volgOpslag();
    const nummers = Array.from({ length: 503 }, (_, i) => String(7000 + i));
    const bestand = csv(nummers.map(n => ['W', n, 'RIT', '07u00', '07u30', '00u30', 'L9']));
    const res = await plaats('/imports', ADMIN, bestand);
    expect(res.status).toBe(201);
    expect(res.json).toEqual({
      id: expect.any(String), createdAt: '', importedBy: '1', filename: null, rijen: 503, diensten: 503,
      dagtypes: ['W'], waarschuwingen: [], bevindingen: [], actief: false, actiefSinds: null,
    });
    expect(groepen).toEqual([500, 3]);
    expect(mem.loonRijen[DELEN].map(r => [r.import_id, r.service_number, r.start_min, r.einde_min, r.loop]))
      .toEqual(nummers.map(n => [res.json.id, n, 420, 450, 'L9']));
    controleerLog('admin', 'Dienstopbouw geïmporteerd', 'bestand: 503 ritdelen, 503 diensten, 0 fouten, 0 overgeslagen rijen.');
  });

  it('weigert een ontbrekend of leeg bestand voor er iets wordt gelezen', async () => {
    const laden = vi.spyOn(await import('../../api/_lib/matrixXlsx.js'), 'laadXlsx');
    for (const body of [{}, { bestandBase64: '' }]) {
      const res = await plaats('/imports', PLANNER, body);
      expect(res.status).toBe(400);
      expect(res.json).toEqual({ error: 'Ongeldige invoer', details: 'bestandBase64: Kies een bestand', veldfouten: { bestandBase64: 'Kies een bestand' } });
    }
    expect(laden).not.toHaveBeenCalled();
    nietsBewaard();
  });

  it.each([
    ['geen werkblad', 'Het bestand heeft geen werkblad.'],
    ['leesfout', 'Het bestand kon niet gelezen worden (verwacht .xlsx of .csv met de kolommen van de ET-export).'],
    ['geen ritdelen', 'Geen ritdelen gevonden. Controleer de kolomkoppen (typedag, dienstnummer, type, duur, start, einde, …).'],
  ])('geeft 400 zonder opslag bij %s', async (soort, details) => {
    const lezer = await import('../../api/_lib/matrixXlsx.js');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    if (soort !== 'geen ritdelen') {
      const xlsx = await lezer.laadXlsx();
      vi.spyOn(lezer, 'laadXlsx').mockResolvedValue({
        ...xlsx, read: () => {
          if (soort === 'leesfout') throw new Error('Proef met onleesbaar werkblad');
          return { Sheets: {}, SheetNames: [] };
        },
      });
    }
    const res = await plaats('/imports', PLANNER, csv([['W', 'X72', 'ONBEKEND', '06u00', '07u00']]));
    expect(res.status).toBe(400);
    expect(res.json).toEqual({ error: 'Ongeldige invoer', details });
    if (soort === 'leesfout') expect(log).toHaveBeenCalledWith('dienstopbouw import lezen mislukt', expect.any(Error));
    nietsBewaard();
  });

  it('stuit in de volledige API eerst op de grens van 5 MB voor het JSON-verzoek', async () => {
    const res = await plaats('/imports', PLANNER, { bestandBase64: 'A'.repeat(5 * 1024 * 1024) });
    expect(res.status).toBe(413);
    expect(res.json).toEqual({ error: 'Verzoek is te groot.' });
    nietsBewaard();
  });

  it('begrenst in de route zelf eerst de tekst en daarna de gedecodeerde bytes, ook vlak op de grens', async () => {
    // De JSON-grens van Express ligt lager. Roep voor deze aparte grenzen de
    // geregistreerde functie rechtstreeks aan, zonder een tweede server.
    const { mountDienstRoutes } = await import('../../api/_lib/dienstRoutes.js');
    const post = vi.fn();
    mountDienstRoutes({ post, get: vi.fn(), put: vi.fn(), delete: vi.fn() } as unknown as Express);
    const handler = post.mock.calls.find(([pad]) => pad === PAD + '/imports')!.at(-1);
    const lezer = await import('../../api/_lib/matrixXlsx.js');
    const xlsx = await lezer.laadXlsx();
    const read = vi.fn(() => ({ Sheets: {}, SheetNames: [] }));
    vi.spyOn(lezer, 'laadXlsx').mockResolvedValue({ ...xlsx, read });
    const verwerk = async (bestandBase64: string, status: number, json: unknown) => {
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
      await handler({ body: { bestandBase64 } }, res);
      expect(res.status).toHaveBeenCalledWith(status);
      expect(res.json).toHaveBeenCalledWith(json);
    };
    const max = 5 * 1024 * 1024;
    const teGroot = { error: 'Bestand te groot (maximaal 5 MB).' };
    const geenBlad = { error: 'Ongeldige invoer', details: 'Het bestand heeft geen werkblad.' };
    // Spaties tellen mee voor tekstlengte en niet voor de gedecodeerde bytes.
    await verwerk('YQ=='.padEnd(max * 1.4 + 1), 413, teGroot);
    await verwerk(Buffer.alloc(max + 1).toString('base64'), 413, teGroot);
    expect(read).not.toHaveBeenCalled();
    await verwerk('YQ=='.padEnd(max * 1.4), 400, geenBlad);
    await verwerk(Buffer.alloc(max).toString('base64'), 400, geenBlad);
    expect(read).toHaveBeenCalledTimes(2);
    nietsBewaard();
  });

  it.each([1, 2])('verwijdert alleen de nieuwe import bij opslagfout in groep %i', async keer => {
    mem.loonRijen[IMPORTS] = [invoer('oud', true), invoer('reserve')];
    mem.loonRijen[DELEN] = [{ ...ritRij, import_id: 'oud' }];
    const { groepen } = await volgOpslag({ tabel: DELEN, keer, code: '08006' });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bestand = csv(Array.from({ length: 501 }, (_, i) => ['W', String(8000 + i), 'ANW', '08u00', '08u15']));
    const res = await plaats('/imports', PLANNER, bestand);
    expect(res.status).toBe(500);
    expect(res.json).toEqual({ error: 'Kon de import niet bewaren.' });
    expect(groepen).toEqual(keer === 1 ? [500] : [500, 1]);
    expect(mem.loonRijen[IMPORTS]).toEqual([invoer('oud', true), invoer('reserve')]);
    // Het harnas doet geen ON DELETE CASCADE. Alleen de echte database ruimt
    // ook de al geschreven groep op via de verwijzing naar de verwijderde kop.
    expect(mem.loonRijen[DELEN].filter(r => r.import_id === 'oud')).toEqual([{ ...ritRij, import_id: 'oud' }]);
    if (keer === 1) expect(mem.loonRijen[DELEN]).toHaveLength(1);
    expect(mem.activity).toEqual([]);
  });
});

describe('Dienstopbouw · activeren en verwijderen', () => {
  const activeer = '/imports/proef/activeren';

  it('laat een planner een import met alleen waarschuwingen activeren en bewaart de vorige tijdstippen', async () => {
    mem.loonRijen[IMPORTS] = [invoer('oud', true), invoer('proef', false, [melding]), invoer('reserve')];
    const res = await plaats(activeer);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ...antwoord('proef', true, [melding]), actiefSinds: KLOK_ISO });
    expect(mem.loonRijen[IMPORTS]).toEqual([
      { ...invoer('oud', true), actief: false },
      { ...invoer('proef', true, [melding]), actief_sinds: KLOK_ISO }, invoer('reserve'),
    ]);
    controleerLog('planner', 'Dienstopbouw geactiveerd', 'proef.xlsx: 4 ritdelen, 2 diensten.');
  });

  it.each([[PLANNER, ''], [PLANNER, '?forceer=1'], [ADMIN, ''], [ADMIN, '?forceer=true'], [ADMIN, '?forceer=0']])(
    'blokkeert fouten zonder uitdrukkelijke beheerderskeuze (%s, %s)', async (token, query) => {
      const origineel = () => [invoer('oud', true), invoer('proef', false, [gat, melding, gat])];
      mem.loonRijen[IMPORTS] = origineel();
      const res = await plaats(activeer + query, token);
      expect(res.status).toBe(409);
      expect(res.json).toEqual({ error: 'Deze import heeft 2 fouten (gaten, overlap of einde vóór start). Los ze op in het bronbestand of forceer als beheerder.' });
      expect(mem.loonRijen[IMPORTS]).toEqual(origineel());
      expect(mem.activity).toEqual([]);
    },
  );

  it('blokkeert ook precies één fout voor een planner met forceer=1', async () => {
    mem.loonRijen[IMPORTS] = [invoer('oud', true), invoer('proef', false, [gat])];
    const res = await plaats(activeer + '?forceer=1', PLANNER);
    expect(res.status).toBe(409);
    expect(res.json).toEqual({ error: 'Deze import heeft 1 fouten (gaten, overlap of einde vóór start). Los ze op in het bronbestand of forceer als beheerder.' });
    expect(mem.loonRijen[IMPORTS]).toEqual([invoer('oud', true), invoer('proef', false, [gat])]);
    expect(mem.activity).toEqual([]);
  });

  it('een beheerder kan met forceer=1 doorzetten en het log noemt bij gebrek aan een naam het nummer', async () => {
    mem.loonRijen[IMPORTS] = [invoer('oud', true), { ...invoer('proef', false, [gat]), filename: null }];
    const res = await plaats(activeer + '?forceer=1', ADMIN);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ...antwoord('proef', true, [gat]), filename: null, actiefSinds: KLOK_ISO });
    expect(mem.loonRijen[IMPORTS].filter(r => r.actief).map(r => r.id)).toEqual(['proef']);
    controleerLog('admin', 'Dienstopbouw geactiveerd', 'proef: 4 ritdelen, 2 diensten (geforceerd).');
  });

  it('verwijdert alleen de gekozen niet-actieve import', async () => {
    mem.loonRijen[IMPORTS] = [invoer('oud'), invoer('proef'), invoer('nu', true)];
    const res = await vraag('DELETE', '/imports/proef', ADMIN);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ success: true });
    expect(mem.loonRijen[IMPORTS]).toEqual([invoer('oud'), invoer('nu', true)]);
    controleerLog('admin', 'Dienstopbouw-import verwijderd', 'proef');
  });

  it.each(['nu', 'onbekend'])('geeft bij verwijderen van %s dezelfde 409 zonder iets te wijzigen', async id => {
    mem.loonRijen[IMPORTS] = [invoer('oud'), invoer('nu', true)];
    const res = await vraag('DELETE', '/imports/' + id, PLANNER);
    expect(res.status).toBe(409);
    expect(res.json).toEqual({ error: 'Alleen een niet-actieve import kan verwijderd worden.' });
    expect(mem.loonRijen[IMPORTS]).toEqual([invoer('oud'), invoer('nu', true)]);
    expect(mem.activity).toEqual([]);
  });

  it.each([
    ['POST', 'activeren'], ['POST', 'afleiden-looncodes'], ['GET', 'looncomponenten'], ['GET', 'loonparameters'],
  ])('geeft 404 bij een ontbrekende import voor %s %s, ook met een andere actieve import', async (methode, actie) => {
    mem.loonRijen[IMPORTS] = [invoer('proef', true)];
    const res = await vraag(methode, '/imports/onbekend/' + actie, PLANNER);
    expect(res.status).toBe(404);
    expect(res.json).toEqual({ error: 'Import niet gevonden.' });
    expect(mem.loonRijen[IMPORTS]).toEqual([invoer('proef', true)]);
    expect(mem.loonRijen.loon_codes).toEqual([]);
    expect(mem.activity).toEqual([]);
  });
});

describe('Dienstopbouw · lezen', () => {
  it('geeft de 50 nieuwste imports eerst, met de oudste twee buiten de lijst', async () => {
    const tijd = (i: number) => new Date(Date.UTC(2026, 2, 1, i)).toISOString();
    mem.loonRijen[IMPORTS] = Array.from({ length: 52 }, (_, i) => ({ ...invoer('p' + i, i === 9), created_at: tijd(i) }));
    const res = await lees('/imports');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.json).toEqual(Array.from({ length: 50 }, (_, i) => ({ ...antwoord('p' + (51 - i), i === 42), createdAt: tijd(51 - i) })));
  });

  it('kiest standaard de actieve import en haalt een andere import op met beide filters en spaties', async () => {
    mem.loonRijen[IMPORTS] = [invoer('proef'), invoer('nu', true)];
    mem.loonRijen[DELEN] = [
      { ...ritRij, id: 'nu-1', import_id: 'nu' }, { ...ritRij, id: 'p-1', import_id: 'proef' },
      deel('X71', 1, 'LED', 360, 375, 'Z'), deel('X72', 1, 'RIT', 300, 330),
    ];
    const nu = await lees('/segmenten?importId=%20', CHAUFFEUR);
    expect(nu.status).toBe(200);
    expect(nu.headers.get('cache-control')).toBe('no-store');
    expect(nu.json).toEqual({ import: antwoord('nu', true), segmenten: [{ id: 'nu-1', importId: 'nu', ...rit }] });
    const gekozen = await lees('/segmenten?importId=%20proef%20&serviceNumber=%20X71%20&dagtype=%20W%20', CHAUFFEUR);
    expect(gekozen.status).toBe(200);
    expect(gekozen.json).toEqual({ import: antwoord('proef'), segmenten: [{ id: 'p-1', importId: 'proef', ...rit }] });
    const onbekend = await lees('/segmenten?importId=onbekend');
    expect(onbekend.status).toBe(200);
    expect(onbekend.json).toEqual({ import: null, segmenten: [] });
  });

  it('filtert onafhankelijk op alleen dagtype of alleen dienstnummer', async () => {
    mem.loonRijen[IMPORTS] = [invoer('proef', true)];
    mem.loonRijen[DELEN] = [
      deel('X71', 1, 'RIT', 360, 375), deel('X71', 1, 'LED', 360, 375, 'Z'), deel('X72', 1, 'RIT', 300, 330, 'Z'),
    ];
    for (const [vraag, ids] of [['dagtype=Z', ['X71-Z-1', 'X72-Z-1']], ['serviceNumber=X71', ['X71-W-1', 'X71-Z-1']]] as const) {
      const res = await lees('/segmenten?importId=proef&' + vraag);
      expect(res.status).toBe(200);
      expect(res.json.segmenten.map((s: { id: string }) => s.id)).toEqual(ids);
    }
  });

  it('sorteert ritdelen op dagtype, dienst, volgorde en bij gelijke volgorde op id', async () => {
    mem.loonRijen[IMPORTS] = [invoer('proef', true)];
    mem.loonRijen[DELEN] = [
      deel('X70', 1, 'RIT', 360, 375, 'Z'), deel('X72', 1, 'RIT', 300, 330),
      deel('X71', 2, 'RIT', 495, 540), { ...deel('X71', 1, 'RIT', 450, 495), id: 'b' },
      { ...deel('X71', 1, 'RIT', 420, 450), id: 'a' },
    ];
    const res = await lees('/segmenten');
    expect(res.json.segmenten.map((s: { id: string }) => s.id)).toEqual(['a', 'b', 'X71-W-2', 'X72-W-1', 'X70-Z-1']);
  });

  it('geeft zonder actieve import lege antwoorden en vereist ook dan een dienstnummer voor het ritblad', async () => {
    mem.loonRijen[IMPORTS] = [invoer('proef')];
    mem.loonRijen[DELEN] = [deel('X71', 1, 'RIT', 300, 320)];
    expect(await lees('/segmenten')).toMatchObject({ status: 200, json: { import: null, segmenten: [] } });
    const leeg = await lees('/ritblad?serviceNumber=X71', CHAUFFEUR);
    expect(leeg.status).toBe(200);
    expect(leeg.json).toEqual({ dagtypes: [] });
    for (const pad of ['/ritblad', '/ritblad?serviceNumber=%20']) {
      expect(await lees(pad, CHAUFFEUR)).toMatchObject({ status: 400, json: { error: 'Geef een dienstnummer.' } });
    }
  });

  it('toont het ritblad per dagtype van alleen de gevraagde dienst in de actieve import', async () => {
    mem.loonRijen[IMPORTS] = [invoer('oud'), invoer('proef', true)];
    mem.loonRijen[DELEN] = [
      { ...ritRij, import_id: 'oud' }, deel('X72', 1, 'RIT', 480, 515),
      { ...deel('X71', 1, 'LED', 1445, 1470, 'Z'), vertrek: 'Stelplaats', loop: 'L8' },
      deel('X71', 2, 'STA', 495, 510), { ...ritRij, import_id: 'proef' },
    ];
    const res = await lees('/ritblad?serviceNumber=%20X71%20&importId=oud', CHAUFFEUR);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.json).toEqual({ serviceNumber: 'X71', dagtypes: [
      { dagtypeCode: 'W', rijen: [{ type: 'RIT', lijn: 'P3', rit: 'R5', loop: 'L1', vertrek: 'Proefplein', start: '07:40', aankomst: 'Proefpark', einde: '08:15', via: '' }] },
      { dagtypeCode: 'Z', rijen: [{ type: 'LED', lijn: '', rit: 'led', loop: 'L8', vertrek: 'Stelplaats', start: '00:05', aankomst: '', einde: '00:30', via: 'L8' }] },
    ] });
    expect((await lees('/ritblad?serviceNumber=X99')).json).toEqual({ serviceNumber: 'X99', dagtypes: [] });
  });
});

const bestaandeCode = {
  code: 'x71', code_weergave: 'Proef 71', omschrijving: 'Proefomschrijving', dienst_type: 'varia',
  in_export: false, easypay_activiteit: 'PROEF', easypay_type_prest: 40567, bron: 'import', updated_by: 'oud',
  tik1: '06:17', tik2: '08:19', tik3: '09:21', tik4: '11:23', tik5: '16:25', tik6: '17:27',
  lb_rijtijd: 121, lb_stat100_at: 12, lb_stat100_nat: 23, lb_stat50_nat: 34, lb_ond: 2, lb_and_wrk: 45, lb_nacht: 56,
};

describe('Dienstopbouw · looncomponenten en loonparameters', () => {
  it('geeft de loondelen van de gekozen import als JSON en als csv met BOM, gegeven dag en vaste kolomvolgorde', async () => {
    mem.loonRijen[IMPORTS] = [invoer('nu', true), invoer('proef')];
    mem.loonRijen[DELEN] = [
      { ...ritRij, import_id: 'nu' }, deel('X72', 1, 'ONE', 450, 470), deel('X71', 1, 'RIT', 1435, 1455),
    ];
    const pad = '/imports/proef/looncomponenten';
    const basis = { activiteit: 'LIJN', nbplace: 0, alpha1: 0, alpha2: ' ', decimal2: 0, typeinfo: 'PRT' };
    const res = await lees(pad);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ importId: 'proef', rijen: [
      { ...basis, service: 'X71', hd: '23:55', ha: '00:15', duree: '00:20', typprest: 20101, decimal1: 0, jd: 0, ja: 1 },
      { ...basis, service: 'X72', hd: '07:30', ha: '07:50', duree: '00:20', typprest: 30201, decimal1: 1, jd: 0, ja: 0 },
    ] });
    // Response.text() zou het eerste teken automatisch weglaten.
    const bestand = await fetch(baseUrl + PAD + pad + '?format=csv', {
      headers: { Authorization: 'Bearer ' + ADMIN, 'X-Device-Token': 'dev-ok' },
    });
    expect(bestand.status).toBe(200);
    expect(bestand.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(bestand.headers.get('content-disposition')).toBe('attachment; filename="loondiensten-easypay-2026-03-07.csv"');
    expect(Buffer.from(await bestand.arrayBuffer()).toString('utf8')).toBe(
      '\uFEFFActiviteit;HD;HA;Duree;TYPPREST;NBPlace;Alpha1;Decimal1;Alpha2;Decimal2;TYPEinfo;Service;JD;JA\r\n' +
      'LIJN;23:55;00:15;00:20;20101;0;0;0; ;0;PRT;X71;0;1\r\n' +
      'LIJN;07:30;07:50;00:20;30201;0;0;1; ;0;PRT;X72;0;0\r\n',
    );
    expect(mem.activity).toEqual([]);
  });

  it('toont per dienst én dagtype de berekening naast de juiste bestaande code, zonder te schrijven', async () => {
    mem.loonRijen[IMPORTS] = [invoer('nu', true), invoer('proef')];
    mem.loonRijen[DELEN] = [
      { ...ritRij, import_id: 'nu' }, deel('X71', 1, 'LED', 1260, 1301, 'Z'),
      deel('X71', 1, 'RIT', 350, 390), deel('X71', 2, 'STA', 390, 447), deel('X71', 3, 'ANA', 447, 454),
      deel('X72', 1, 'ANW', 620, 633),
    ];
    mem.loonRijen.loon_codes = [{ ...bestaandeCode }];
    const huidig = {
      lbRijtijd: 121, lbStat100At: 12, lbStat100Nat: 23, lbStat50Nat: 34, lbOnd: 2, lbAndWrk: 45, lbNacht: 56,
      tik1: '06:17', tik2: '08:19', tik3: '09:21', tik4: '11:23', tik5: '16:25', tik6: '17:27', bron: 'import',
    };
    const nul = { lbRijtijd: 0, lbStat100At: 0, lbStat100Nat: 0, lbStat50Nat: 0, lbOnd: 0, lbAndWrk: 0, lbAdmT: 0, lbNacht: 0, teVeelDelen: false };
    const res = await lees('/imports/proef/loonparameters');
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ importId: 'proef', diensten: [
      { serviceNumber: 'X71', dagtypeCode: 'W', huidig, parameters: {
        ...nul, lbRijtijd: 40, lbStat100At: 15, lbStat100Nat: 30, lbStat50Nat: 12, lbAdmT: 7, lbNacht: 10,
        lbArbTijd: 62, tiktijden: [{ begin: '05:50', einde: '07:34' }],
      } },
      { serviceNumber: 'X72', dagtypeCode: 'W', huidig: null, parameters: {
        ...nul, lbAndWrk: 13, lbArbTijd: 13, tiktijden: [{ begin: '10:20', einde: '10:33' }],
      } },
      { serviceNumber: 'X71', dagtypeCode: 'Z', huidig, parameters: {
        ...nul, lbRijtijd: 41, lbNacht: 41, lbArbTijd: 41, tiktijden: [{ begin: '21:00', einde: '21:41' }],
      } },
    ] });
    expect(mem.loonRijen.loon_codes).toEqual([bestaandeCode]);
    expect(mem.activity).toEqual([]);
  });
});

describe('Dienstopbouw · looncodes afleiden', () => {
  const pad = '/imports/proef/afleiden-looncodes';
  const nieuw = {
    code: 'x72', code_weergave: 'X72', omschrijving: null, dienst_type: 'lijn', in_export: true,
    easypay_activiteit: 'LIJN', easypay_type_prest: 40140, bron: 'segments', updated_by: '2',
    tik1: '09:00', tik2: '10:00', tik3: null, tik4: null, tik5: null, tik6: null,
    lb_rijtijd: 60, lb_stat100_at: 0, lb_stat100_nat: 0, lb_stat50_nat: 0, lb_ond: 0, lb_and_wrk: 0, lb_nacht: 0,
  };

  it('maakt aan, werkt bij, laat handwerk staan en meldt meer dan drie delen', async () => {
    mem.loonRijen[IMPORTS] = [invoer('nu', true), invoer('proef')];
    const handmatig = { ...bestaandeCode, code: 'x73', bron: 'handmatig' };
    const onaangeroerd = { ...bestaandeCode, code: 'x99' };
    mem.loonRijen.loon_codes = [{ ...bestaandeCode }, { ...handmatig }, { ...onaangeroerd }];
    mem.loonRijen[DELEN] = [
      { ...deel('X99', 1, 'RIT', 600, 670), import_id: 'nu' },
      deel('X71', 1, 'RIT', 347, 389), deel('X71', 2, 'STA', 389, 446), deel('X71', 3, 'ANW', 446, 465),
      deel('X72', 1, 'LED', 540, 600), deel('X73', 1, 'RIT', 480, 510),
      deel('X74', 1, 'RIT', 360, 400), deel('X74', 2, 'ONE', 400, 440), deel('X74', 3, 'RIT', 440, 460),
      deel('X74', 4, 'ONV', 460, 480), deel('X74', 5, 'LED', 480, 511),
      deel('X74', 6, 'ONE', 511, 540), deel('X74', 7, 'RIT', 540, 550),
    ];
    const res = await plaats(pad);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ bijgewerkt: 1, nieuw: 2, overgeslagen: ['X73'], teVeelDelen: ['X74'] });
    expect(mem.loonRijen.loon_codes).toStrictEqual([
      {
        ...bestaandeCode, dienst_type: 'lijn', bron: 'segments', updated_by: '2',
        tik1: '05:47', tik2: '07:45', tik3: null, tik4: null, tik5: null, tik6: null,
        lb_rijtijd: 42, lb_stat100_at: 15, lb_stat100_nat: 30, lb_stat50_nat: 12, lb_ond: 0, lb_and_wrk: 19, lb_nacht: 13,
      },
      handmatig, onaangeroerd, nieuw,
      {
        ...nieuw, code: 'x74', code_weergave: 'X74', lb_rijtijd: 101, lb_ond: 3,
        tik1: '06:00', tik2: '06:40', tik3: '07:20', tik4: '07:40', tik5: '08:00', tik6: '08:31',
      },
    ]);
    controleerLog('planner', 'Looncodes afgeleid uit de dienstopbouw', '1 bijgewerkt, 2 nieuw, 1 handmatig overgeslagen.');
  });

  it('telt beide dagtypes van dezelfde nieuwe dienst en bewaart de waarden van het laatste dagtype', async () => {
    mem.loonRijen[IMPORTS] = [invoer('proef')];
    mem.loonRijen[DELEN] = [deel('X72', 1, 'RIT', 540, 600, 'Z'), deel('X72', 1, 'RIT', 360, 390, 'W')];
    const res = await plaats(pad, ADMIN);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ bijgewerkt: 0, nieuw: 2, overgeslagen: [], teVeelDelen: [] });
    expect(mem.loonRijen.loon_codes).toStrictEqual([{ ...nieuw, updated_by: '1' }]);
    controleerLog('admin', 'Looncodes afgeleid uit de dienstopbouw', '0 bijgewerkt, 2 nieuw, 0 handmatig overgeslagen.');
  });

  it('behoudt een bestaand prestatiegetal nul en vervangt alleen de afgeleide gegevens', async () => {
    mem.loonRijen[IMPORTS] = [invoer('proef')];
    mem.loonRijen[DELEN] = [deel('X72', 1, 'RIT', 540, 600)];
    mem.loonRijen.loon_codes = [{ ...nieuw, easypay_type_prest: 0, in_export: false, lb_rijtijd: 35, tik2: '09:35' }];
    const res = await plaats(pad, ADMIN);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ bijgewerkt: 1, nieuw: 0, overgeslagen: [], teVeelDelen: [] });
    expect(mem.loonRijen.loon_codes).toStrictEqual([{ ...nieuw, easypay_type_prest: 0, in_export: false, updated_by: '1' }]);
  });

  it('telt beide dagtypes als bijgewerkt bij een bestaande code en slaat handwerk per dagtype over', async () => {
    mem.loonRijen[IMPORTS] = [invoer('proef')];
    const vast = { ...bestaandeCode, code: 'x73', bron: 'handmatig' };
    mem.loonRijen.loon_codes = [{ ...bestaandeCode }, { ...vast }];
    mem.loonRijen[DELEN] = ['W', 'Z'].flatMap((dag, i) => [
      deel('X71', 1, 'RIT', 540, 570 + 30 * i, dag), deel('X73', 1, 'LED', 660, 690, dag),
    ]);
    const res = await plaats(pad);
    expect(res.json).toEqual({ bijgewerkt: 2, nieuw: 0, overgeslagen: ['X73', 'X73'], teVeelDelen: [] });
    expect(mem.loonRijen.loon_codes).toEqual([expect.objectContaining({ code: 'x71', lb_rijtijd: 60, tik2: '10:00' }), vast]);
    controleerLog('planner', 'Looncodes afgeleid uit de dienstopbouw', '2 bijgewerkt, 0 nieuw, 2 handmatig overgeslagen.');
  });
});

// De twee adressen voor dagtypecodes zijn al afgedekt in dagtypeCodes.test.ts.
const adressen = [
  { methode: 'GET', pad: '/imports', fout: 'Kon de imports niet lezen.' },
  { methode: 'POST', pad: '/imports', fout: 'Kon de import niet bewaren.' },
  { methode: 'POST', pad: '/imports/proef/activeren', fout: 'Kon de import niet activeren.' },
  { methode: 'DELETE', pad: '/imports/proef', fout: 'Kon de import niet verwijderen.' },
  { methode: 'GET', pad: '/segmenten', fout: 'Kon de ritdelen niet lezen.' },
  { methode: 'GET', pad: '/ritblad?serviceNumber=X71', fout: 'Kon het ritblad niet maken.' },
  { methode: 'GET', pad: '/imports/proef/looncomponenten', fout: 'Kon de looncomponenten niet maken.' },
  { methode: 'GET', pad: '/imports/proef/loonparameters', fout: 'Kon de loonparameters niet berekenen.' },
  { methode: 'POST', pad: '/imports/proef/afleiden-looncodes', fout: 'Kon de looncodes niet afleiden.' },
];

describe.each(adressen)('Dienstopbouw · $methode $pad', ({ methode, pad, fout }) => {
  const invoeren = methode === 'POST' && pad === '/imports';
  const voorIedereen = pad === '/segmenten' || pad.startsWith('/ritblad');
  const verzoek = (token?: string) => vraag(methode, pad, token, invoeren ? csv() : undefined);

  it('controleert de aanmelding en de rol vóór de opslag', async () => {
    mem.users.push({ id: '5', name: 'Test Techniek', email: 'tech@vhb.be', role: 'technieker', isActive: true });
    mem.devices.push({ ...mem.devices[0], userId: '5' });
    const { spion } = await volgOpslag();
    expect(await verzoek()).toMatchObject({ status: 401, json: { error: 'Niet aangemeld.' } });
    expect(spion).not.toHaveBeenCalled();
    for (const token of [CHAUFFEUR, 'tok-tech']) {
      const res = await verzoek(token);
      if (voorIedereen) expect(res.status).toBe(200);
      else {
        expect(res).toMatchObject({ status: 403, json: { error: 'Onvoldoende rechten.' } });
        expect(spion).not.toHaveBeenCalled();
      }
    }
    nietsBewaard();
  });

  it.each([PLANNER, ADMIN])('laat %s toe', async token => {
    mem.loonRijen[IMPORTS] = [invoer('proef', voorIedereen)];
    mem.loonRijen[DELEN] = [deel('X71', 1, 'RIT', 500, 530)];
    const res = await verzoek(token);
    expect(res.status).toBe(invoeren ? 201 : 200);
  });

  it.each(['42P01', 'PGRST205', '08006'])('geeft de vaste melding bij een opslagfout met code %s', async code => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await volgOpslag({ tabel: IMPORTS, keer: 1, code });
    const res = await verzoek(PLANNER);
    if (code === '08006') {
      expect(res.status).toBe(500);
      expect(res.json).toEqual({ error: fout });
      expect(log).toHaveBeenCalledWith(fout, { code, message: 'Interne proefmelding' });
    } else {
      expect(res.status).toBe(503);
      expect(res.json).toEqual({ error: GEEN_TABEL });
      expect(log).not.toHaveBeenCalled();
    }
    nietsBewaard();
  });
});

describe('Dienstopbouw · een storing na het lezen van de import', () => {
  it.each([
    [2, true], [3, false],
  ] as const)('geeft geen succes of logregel als opdracht %i bij activeren mislukt', async (keer, actief) => {
    mem.loonRijen[IMPORTS] = [invoer('oud', true), invoer('proef')];
    await volgOpslag({ tabel: IMPORTS, keer, code: '08006' });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await plaats('/imports/proef/activeren');
    expect(res.status).toBe(500);
    expect(res.json).toEqual({ error: 'Kon de import niet activeren.' });
    // De twee updates zijn afzonderlijk. Mislukt de tweede, dan blijft de eerste staan.
    expect(mem.loonRijen[IMPORTS]).toEqual([{ ...invoer('oud', true), actief }, invoer('proef')]);
    expect(mem.activity).toEqual([]);
  });

  it.each([
    ['GET', '/segmenten', DELEN, 1, 'Kon de ritdelen niet lezen.'],
    ['GET', '/ritblad?serviceNumber=X71', DELEN, 1, 'Kon het ritblad niet maken.'],
    ['GET', '/imports/proef/looncomponenten', DELEN, 1, 'Kon de looncomponenten niet maken.'],
    ['GET', '/imports/proef/loonparameters', 'loon_codes', 1, 'Kon de loonparameters niet berekenen.'],
    ['POST', '/imports/proef/afleiden-looncodes', 'loon_codes', 2, 'Kon de looncodes niet afleiden.'],
  ] as const)('meldt een storing in het vervolg van %s %s', async (methode, pad, tabel, keer, fout) => {
    mem.loonRijen[IMPORTS] = [invoer('proef', true)];
    mem.loonRijen[DELEN] = [deel('X71', 1, 'RIT', 500, 530)];
    await volgOpslag({ tabel, keer, code: '08006' });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await vraag(methode, pad, PLANNER);
    expect(res.status).toBe(500);
    expect(res.json).toEqual({ error: fout });
    expect(mem.loonRijen.loon_codes).toEqual([]);
    expect(mem.activity).toEqual([]);
  });
});

describe('Dienstopbouw · velden van de opslag', () => {
  it('zet alle velden van een import om en laat de database het nummer en de tijd invullen', async () => {
    const { toSegmentImport, toDatabaseSegmentImport } = await import('../../api/_lib/dienstStorage.js');
    const velden = { rijen: 15, diensten: 7, dagtypes: ['21', 'Z'], waarschuwingen: [waarschuwing], bevindingen: [gat, melding] };
    const blad = { ...antwoord('proef', true), ...velden, actiefSinds: KLOK_ISO };
    expect(toSegmentImport({
      ...invoer('proef', true), ...velden, imported_by: 2, actief_sinds: KLOK_ISO, dagtypes: [21, 'Z'], rijen: '15', diensten: '7',
    })).toStrictEqual(blad);
    expect(toDatabaseSegmentImport(blad)).toStrictEqual({ ...velden, imported_by: '2', filename: 'proef.xlsx', actief: false });
    expect(toDatabaseSegmentImport({ ...blad, importedBy: '0', filename: '' }))
      .toStrictEqual({ ...velden, imported_by: '0', filename: '', actief: false });
    expect(toDatabaseSegmentImport({
      importedBy: null, filename: null, rijen: 0, diensten: 0, dagtypes: [], waarschuwingen: [], bevindingen: [],
    })).toStrictEqual({
      imported_by: null, filename: null, rijen: 0, diensten: 0, dagtypes: [], waarschuwingen: [], bevindingen: [], actief: false,
    });
  });

  it('onderscheidt bij een import een nul als tekst, lege velden en ongeldige lijsten', async () => {
    const { toSegmentImport } = await import('../../api/_lib/dienstStorage.js');
    const leeg = {
      id: '', createdAt: '', importedBy: null, filename: null, rijen: 0, diensten: 0,
      dagtypes: [], waarschuwingen: [], bevindingen: [], actief: false, actiefSinds: null,
    };
    expect(toSegmentImport({})).toStrictEqual(leeg);
    for (const waarde of [null, '']) {
      expect(toSegmentImport({
        id: waarde, created_at: waarde, imported_by: waarde, filename: waarde, rijen: waarde, diensten: waarde,
        dagtypes: 'W', waarschuwingen: {}, bevindingen: 1, actief: waarde, actief_sinds: waarde,
      })).toStrictEqual(leeg);
    }
    expect(toSegmentImport({ id: 0, created_at: 0, imported_by: 0, filename: 0, actief: 1, actief_sinds: 0 }))
      .toStrictEqual({ ...leeg, id: '0', createdAt: '0', importedBy: '0', filename: '0', actief: true, actiefSinds: '0' });
  });

  it('zet elk ritdeelveld in beide richtingen om, met aparte waarden voor vertrek, aankomst en de twee tijden', async () => {
    const { toSegment, toDatabaseSegment } = await import('../../api/_lib/dienstStorage.js');
    expect(toSegment({
      id: 42, import_id: 17, ...ritRij, volgorde: '1', start_min: '460', einde_min: '495', duur_min: '35', afstand_km: '12.5',
    })).toStrictEqual({ id: '42', importId: '17', ...rit });
    expect(toDatabaseSegment('17', rit)).toStrictEqual({ import_id: '17', ...ritRij });
  });

  it.each([undefined, null, '', 0])('leest elk leeg of nulveld van een ritdeel (%s)', async waarde => {
    const { toSegment } = await import('../../api/_lib/dienstStorage.js');
    const rij = Object.fromEntries([...Object.keys(ritRij), 'id', 'import_id'].map(k => [k, waarde]));
    const tekst = waarde === 0 ? '0' : null;
    expect(toSegment(rij)).toStrictEqual({
      id: tekst ?? '', importId: tekst ?? '', serviceNumber: tekst ?? '', dagtypeCode: tekst ?? '',
      volgorde: 0, type: waarde, startMin: 0, eindeMin: 0, duurMin: 0,
      loop: tekst, internLoop: tekst, lijn: tekst, variant: tekst, rit: tekst, voertuig: tekst, vertrek: tekst,
      vertrekCode: tekst, aankomst: tekst, aankomstCode: tekst, afstandKm: waarde === 0 ? 0 : null, atTijd: tekst, vtTijd: tekst,
    });
  });

  it.each([null, '', '0'])('schrijft de aangeleverde velden zonder lege tekst of nul te vervangen (%s)', async tekst => {
    const { toDatabaseSegment } = await import('../../api/_lib/dienstStorage.js');
    const afstand = tekst === null ? null : 0;
    expect(toDatabaseSegment('proef', {
      serviceNumber: '0', dagtypeCode: '0', volgorde: 0, type: 'LED', startMin: 0, eindeMin: 0, duurMin: 0,
      loop: tekst, internLoop: tekst, lijn: tekst, variant: tekst, rit: tekst, voertuig: tekst, vertrek: tekst,
      vertrekCode: tekst, aankomst: tekst, aankomstCode: tekst, afstandKm: afstand, atTijd: tekst, vtTijd: tekst,
    })).toStrictEqual({
      import_id: 'proef', service_number: '0', dagtype_code: '0', volgorde: 0, type: 'LED', start_min: 0, einde_min: 0, duur_min: 0,
      loop: tekst, intern_loop: tekst, lijn: tekst, variant: tekst, rit: tekst, voertuig: tekst, vertrek: tekst,
      vertrek_code: tekst, aankomst: tekst, aankomst_code: tekst, afstand_km: afstand, at_tijd: tekst, vt_tijd: tekst,
    });
  });
});
