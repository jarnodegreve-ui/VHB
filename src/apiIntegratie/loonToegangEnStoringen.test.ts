// @vitest-environment node
import { api, mem } from './harnas';
import { afterEach, describe, expect, it, vi } from 'vitest';

const datum = '2026-06-11';
const dag = '/api/dagafsluiting/' + datum;
const medewerkers = '/api/loon/medewerkers';
const codes = '/api/loon/codes';
const instellingen = '/api/loon/instellingen';
const planner = 'tok-planner', admin = 'tok-admin';
const maand = '?maand=2026-06';
const invoer = { codeWeergave: 'X', dienstType: 'ander', easypayActiviteit: 'TST', easypayTypePrest: 73 };
const migratie = 'De loon-tabellen bestaan nog niet: draai supabase/2026-09-13_loon_dagafsluiting.sql in de SQL Editor.';

type Adres = {
  methode: string;
  pad: string;
  tabel: string;
  zin: string;
  body?: object;
};

const adressen: Adres[] = [
  { methode: 'GET', pad: codes, tabel: 'loon_codes', zin: 'Kon de looncodes niet lezen.' },
  { methode: 'PUT', pad: codes + '/X', tabel: 'loon_codes', zin: 'Kon de looncode niet bewaren.', body: invoer },
  { methode: 'DELETE', pad: codes + '/X', tabel: 'loon_codes', zin: 'Kon de looncode niet verwijderen.' },
  { methode: 'GET', pad: medewerkers, tabel: 'loon_medewerkers', zin: 'Kon de medewerkers niet lezen.' },
  { methode: 'PUT', pad: medewerkers + '/3', tabel: 'loon_medewerkers', zin: 'Kon de medewerker niet bewaren.', body: { easypayNr: 612 } },
  { methode: 'POST', pad: medewerkers + '/import', tabel: 'loon_medewerkers', zin: 'Kon de matricules niet importeren.', body: { tekst: 'Chauffeur A;612' } },
  { methode: 'GET', pad: '/api/dagafsluiting' + maand, tabel: 'dag_prestaties', zin: 'Kon de dagafsluitingen niet lezen.' },
  { methode: 'GET', pad: dag, tabel: 'loon_codes', zin: 'Kon de dagafsluiting niet lezen.' },
  { methode: 'POST', pad: dag + '/openen', tabel: 'dag_afsluitingen', zin: 'Kon de dag niet openen.' },
  { methode: 'PUT', pad: dag + '/rijen/a', tabel: 'dag_afsluitingen', zin: 'Kon de rij niet bewaren.', body: { overmin: 13 } },
  { methode: 'POST', pad: dag + '/rijen', tabel: 'dag_afsluitingen', zin: 'Kon de rij niet toevoegen.', body: { userId: '3' } },
  { methode: 'DELETE', pad: dag + '/rijen/a', tabel: 'dag_afsluitingen', zin: 'Kon de rij niet verwijderen.' },
  { methode: 'POST', pad: dag + '/planning-overnemen', tabel: 'dag_afsluitingen', zin: 'Kon de planning niet overnemen.' },
  { methode: 'POST', pad: dag + '/afsluiten', tabel: 'dag_afsluitingen', zin: 'Kon de dag niet afsluiten.' },
  { methode: 'POST', pad: dag + '/heropenen', tabel: 'dag_afsluitingen', zin: 'Kon de dag niet heropenen.', body: { reden: 'Proef' } },
  // Hier faalt de eerste leesstap in het geheugen. Er ontstaat geen exportbestand.
  { methode: 'GET', pad: '/api/loon/export/controle' + maand, tabel: 'loon_medewerkers', zin: 'Kon de controle niet uitvoeren.' },
  { methode: 'GET', pad: '/api/loon/export' + maand, tabel: 'dag_afsluitingen', zin: 'Kon de export niet maken.' },
];
const instellingAdressen: Adres[] = [
  { methode: 'GET', pad: instellingen, tabel: 'app_settings', zin: 'Kon de instellingen niet lezen.' },
  { methode: 'PUT', pad: instellingen, tabel: 'app_settings', zin: 'Kon de instellingen niet bewaren.', body: { easypayLidnr: 170 } },
];

// Alleen de uitvoering van de aangewezen tabelopdracht in het harnas faalt.
// Zo blijven de echte filters, opslagfuncties en foutafhandeling in gebruik.
type Opdracht = { _op: string; _run: () => Promise<unknown> };
async function storing(tabel: string, code: string, actie?: string, bij = 1) {
  const { db } = await import('../../api/_lib/db.js');
  const geheugen = db as unknown as { from: (naam: string) => Opdracht };
  const van = geheugen.from;
  const fout = { code, message: 'Interne proefmelding' };
  let aantal = 0;
  vi.spyOn(geheugen, 'from').mockImplementation(naam => {
    const opdracht = van(naam);
    const voerUit = opdracht._run;
    opdracht._run = async () => {
      if (naam === tabel && (!actie || opdracht._op === actie) && ++aantal === bij) return { error: fout, data: null };
      return voerUit();
    };
    return opdracht;
  });
  return fout;
}

afterEach(() => {
  mem.appSettingFout = null;
  vi.restoreAllMocks();
});

describe('Toegang tot loon en dagadministratie', () => {
  it.each([...adressen, ...instellingAdressen])('weigert zonder aanmelding en als chauffeur bij $methode $pad', async ({ methode, pad, body }) => {
    const voor = structuredClone(mem.loonRijen);
    expect((await api(methode, pad, { body })).status).toBe(401);
    expect((await api(methode, pad, { token: 'tok-a', body })).status).toBe(403);
    expect(mem.loonRijen).toEqual(voor);
    expect(mem.activity).toEqual([]);
  });
});

describe('Ontbrekende tabel of andere storing', () => {
  for (const code of ['42P01', 'PGRST205', '08006']) {
    it.each(adressen)(code + ' bij $methode $pad', async ({ methode, pad, body, tabel, zin }) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const fout = await storing(tabel, code);
      const voor = structuredClone(mem.loonRijen);
      const res = await api(methode, pad, { token: planner, body });
      if (code === '08006') {
        expect(res.status).toBe(500);
        expect(res.json).toEqual({ error: zin });
        expect(log).toHaveBeenCalledWith(zin, fout);
      } else {
        expect(res.status).toBe(503);
        expect(res.json).toEqual({ error: migratie });
        expect(log).not.toHaveBeenCalled();
      }
      expect(res.headers.get('content-disposition')).toBeNull();
      expect(mem.loonRijen).toEqual(voor);
      expect(mem.activity).toEqual([]);
    });
  }

  it.each(instellingAdressen)('geeft de vaste melding bij een storing in de instellingen voor $methode', async ({ methode, pad, body, zin }) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mem.appSettings.loon = { easypayLidnr: 100 };
    mem.appSettingFout = (soort, sleutel) => soort === (methode === 'GET' ? 'lees' : 'schrijf') && sleutel === 'loon';
    const res = await api(methode, pad, { token: admin, body });
    expect(res.status).toBe(500);
    expect(res.json).toEqual({ error: zin });
    expect(log).toHaveBeenCalledWith(zin, expect.any(Error));
    expect(mem.appSettings.loon).toEqual({ easypayLidnr: 100 });
    expect(mem.activity).toEqual([]);
  });
});

describe('Storing na een geslaagde eerste schrijfactie', () => {
  it('laat de dag open zonder rijen als het aanmaken van de prestaties mislukt', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await storing('dag_prestaties', '08006', 'insert');
    const open = () => api('POST', dag + '/openen', { token: planner });
    expect(await open()).toMatchObject({ status: 500, json: { error: 'Kon de dag niet openen.' } });
    expect(mem.loonRijen.dag_afsluitingen).toMatchObject([{ datum, status: 'open', geopend_door: '2' }]);
    expect(await open()).toMatchObject({ status: 409, json: { error: 'Deze dag is al geopend.' } });
    expect(mem.loonRijen.dag_prestaties).toEqual([]);
    expect(mem.activity).toEqual([]);
  });

  it('behoudt bij een mislukte tweede koppeling alleen het eerste nummer, zonder succesmelding', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await storing('loon_medewerkers', '08006', 'upsert', 2);
    const res = await api('POST', medewerkers + '/import', {
      token: planner, body: { tekst: 'Chauffeur A;301\nChauffeur B;302\nChauffeur A;303' },
    });
    expect(res.status).toBe(500);
    expect(res.json).toEqual({ error: 'Kon de matricules niet importeren.' });
    expect(mem.loonRijen.loon_medewerkers).toMatchObject([{ user_id: '3', easypay_nr: 301 }]);
    expect(mem.activity).toEqual([]);
  });

  it('houdt de eerste wijziging bij een storing tijdens het overnemen van de planning', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await storing('dag_prestaties', '08006', 'update', 2);
    mem.loonRijen.dag_afsluitingen = [{ datum, status: 'open' }];
    mem.loonRijen.dag_prestaties = ['3', '4'].map(id => ({
      datum, id, user_id: id, volgnr: 1, planning_code: 'oud', gereden_code: 'oud',
    }));
    mem.planningMatrix = [{ source_date: datum, day_type: 'week', assignments: { 'Chauffeur A': 'X3', 'Chauffeur B': 'X4' } }];
    mem.swaps = [];
    mem.leave = [];
    const res = await api('POST', dag + '/planning-overnemen', { token: planner });
    expect(res.status).toBe(500);
    expect(res.json).toEqual({ error: 'Kon de planning niet overnemen.' });
    expect(mem.loonRijen.dag_prestaties).toMatchObject([
      { user_id: '3', planning_code: 'X3', gereden_code: 'X3' }, { user_id: '4', planning_code: 'oud', gereden_code: 'oud' },
    ]);
    expect(mem.activity).toEqual([]);
  });
});
