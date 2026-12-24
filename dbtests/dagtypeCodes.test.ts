/**
 * De dagtypecodes van De Lijn (Dienstopbouw, tabblad Dagtypes) in een echte
 * lokale Supabase: de echte adressen en de echte opslag, alleen de aanmelding
 * is nagebootst. De 24 codes komen uit de migratie en horen niet bij wat
 * leegDatabase wist, dus zet deze proef ze zelf terug.
 */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../api/_lib/db';
import { laadDekkingCodeKoppeling } from '../api/_lib/storage';

vi.mock('../api/_lib/middleware.js', async (origineel) => ({
  ...(await origineel<typeof import('../api/_lib/middleware')>()),
  authenticate: (req: express.Request & { appUser?: unknown }, _res: express.Response, next: express.NextFunction) => {
    req.appUser = { id: 'pl1', role: 'planner' };
    next();
  },
}));

type Rij = { code: string; omschrijving: string; periode: string | null; aantal_per_jaar: number | null; portaal_dagtype: string | null; updated_at: string };
const tabel = () => db!.from('dagtype_codes');
const rijen = async (): Promise<Rij[]> => {
  const { data, error } = await tabel().select('*').order('code');
  if (error) throw error;
  return data as Rij[];
};

let server: Server;
const vraag = async (methode: 'GET' | 'PUT', code?: string, portaalDagtype?: string | null) => {
  const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/dienstopbouw/dagtypes${code === undefined ? '' : `/${encodeURIComponent(code)}`}`, {
    method: methode,
    ...(methode === 'PUT' ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ portaalDagtype }) } : {}),
  });
  return { status: res.status, json: await res.json() };
};

beforeAll(async () => {
  const { mountDienstRoutes } = await import('../api/_lib/dienstRoutes');
  const app = express();
  app.use(express.json());
  mountDienstRoutes(app);
  await new Promise<void>((klaar) => { server = app.listen(0, '127.0.0.1', () => klaar()); });
});
afterAll(async () => { await new Promise<void>((klaar) => server.close(() => klaar())); });

const PROEFCODES = ['7', '7/a b'];
let voor: Rij[];
beforeEach(async () => { voor = await rijen(); });
afterEach(async () => {
  const fouten = [];
  for (const code of PROEFCODES) fouten.push((await tabel().delete().eq('code', code)).error);
  fouten.push((await tabel().upsert(voor)).error);
  expect(fouten.filter(Boolean)).toEqual([]);
});

describe('dagtype_codes', () => {
  it('leest de 24 codes van de migratie, op volgorde', async () => {
    const { status, json } = await vraag('GET');
    expect(status).toBe(200);
    expect(json.map((d: any) => d.code).join(' ')).toBe('0 21 22 23 24 25 26 27 28 31 32 33 34 35 41 42 43 44 45 51 52 53 54 55');
    expect(json).toEqual(voor.map((r) => ({
      code: r.code, omschrijving: r.omschrijving, periode: r.periode, aantalPerJaar: r.aantal_per_jaar, portaalDagtype: r.portaal_dagtype,
    })));
    expect(json[0]).toEqual({ code: '0', omschrijving: 'onbepaald', periode: '0', aantalPerJaar: 0, portaalDagtype: null });
    expect(json[1]).toEqual({ code: '21', omschrijving: 'Maandag schooldag', periode: '2', aantalPerJaar: 141, portaalDagtype: 'schooldag' });
  });

  it('bewaart het portaaltype van één code en raakt verder niets aan', async () => {
    const zonderTijd = ({ updated_at: _tijd, ...rij }: Rij) => rij;
    for (const [gekozen, bewaard] of [['schooldag', 'schooldag'], ['vakantie', 'vakantie'], ['zaterdag', 'zaterdag'], ['zondag', 'zondag'], ['', null], [null, null]]) {
      const antwoord = { code: '51', omschrijving: 'Maandag examen', periode: '5', aantalPerJaar: 0, portaalDagtype: bewaard };
      expect(await vraag('PUT', '51', gekozen)).toEqual({ status: 200, json: antwoord });

      const na = await rijen();
      expect(na.map(zonderTijd)).toEqual(voor.map((r) => zonderTijd(r.code === '51' ? { ...r, portaal_dagtype: bewaard } : r)));
      expect(na.filter((r, i) => r.updated_at !== voor[i].updated_at).map((r) => r.code)).toEqual(['51']);
      // Opnieuw gelezen, door het scherm en door de dekking.
      expect((await vraag('GET')).json.find((d: any) => d.code === '51')).toEqual(antwoord);
      expect(await laadDekkingCodeKoppeling()).toEqual(Object.fromEntries(na.map((r) => [r.code, r.portaal_dagtype])));
    }
  });

  it('vindt een code met een schuine streep en een spatie, en geen andere', async () => {
    const { error } = await tabel().insert(PROEFCODES.map((code) => ({ code, omschrijving: 'Proef' })));
    if (error) throw error;
    expect(await vraag('PUT', '7/a b', 'zondag')).toEqual({ status: 200, json: { code: '7/a b', omschrijving: 'Proef', periode: null, aantalPerJaar: null, portaalDagtype: 'zondag' } });
    expect((await rijen()).filter((r) => PROEFCODES.includes(r.code)).map((r) => [r.code, r.portaal_dagtype])).toEqual([['7', null], ['7/a b', 'zondag']]);
  });

  it('een code die niet bestaat geeft 404 en komt er niet bij', async () => {
    expect(await vraag('PUT', '99', 'zondag')).toEqual({ status: 404, json: { error: 'Dagtype niet gevonden.' } });
    expect(await rijen()).toEqual(voor);
  });

  it('de databank weigert zelf elk ander portaaltype, ook een lege tekst', async () => {
    for (const portaal_dagtype of ['feestdag', 'Zondag', '']) {
      const { error } = await tabel().update({ portaal_dagtype }).eq('code', '51');
      expect(error?.code, portaal_dagtype).toBe('23514');
    }
    expect(await rijen()).toEqual(voor);
  });
});
