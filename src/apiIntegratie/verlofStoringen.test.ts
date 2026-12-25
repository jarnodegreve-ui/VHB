// @vitest-environment node
import { api, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const opslag = () => import('../../api/_lib/storage.js');
const token = 'tok-admin';
const storing = new Error('proefstoring');
let voor: typeof mem.leave;

beforeEach(async () => {
  voor = structuredClone(mem.leave);
  vi.mocked((await import('../../api/_lib/email.js')).sendLeaveDecisionEmail).mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => { vi.restoreAllMocks(); });

async function mislukt(res: Awaited<ReturnType<typeof api>>, status: number, error: string) {
  expect(res.status).toBe(status);
  expect(res.json).toEqual({ error });
  expect(mem.leave).toEqual(voor);
  expect(mem.activity).toEqual([]);
  expect(mem.meldingen).toEqual([]);
  expect(mem.pushesSent).toEqual([]);
  expect(mem.emailsSent).toEqual([]);
  expect((await import('../../api/_lib/email.js')).sendLeaveDecisionEmail).not.toHaveBeenCalled();
}

describe.each([
  { naam: 'toegang', body: { dicht: true }, fout: 'De toegang tot het verlof opslaan is mislukt.' },
  { naam: 'limieten', body: { standaard: 2, periodes: [] }, fout: 'Verloflimieten opslaan is mislukt.' },
  { naam: 'feestdagen', body: { extra: [] }, fout: 'Extra vrije dagen opslaan is mislukt.' },
])('Instellingen bewaren bij $naam', ({ naam, body, fout }) => {
  const bewaar = () => api('PUT', '/api/verlof/' + naam, { token, body });

  it('een ontbrekende tabel geeft de beheerder de juiste aanwijzing', async () => {
    vi.spyOn(await opslag(), 'setAppSetting').mockRejectedValueOnce({ code: '42P01' });
    await mislukt(await bewaar(), 503,
      'De instellingen-tabel bestaat nog niet: draai supabase/2026-07-30_app_settings.sql in de SQL Editor.');
  });

  it('bij een andere storing past die aanwijzing niet', async () => {
    vi.spyOn(await opslag(), 'setAppSetting').mockRejectedValueOnce(storing);
    await mislukt(await bewaar(), 500, fout);
  });
});

it.each([
  ['toegang', 'De toegang tot het verlof kon niet gelezen worden.'],
  ['limieten', 'Verloflimieten laden is mislukt.'],
])('een chauffeur krijgt de eigen foutmelding van %s als de toegang niet leesbaar is', async (naam, fout) => {
  mem.appSettingFout = (actie, sleutel) => actie === 'lees' && sleutel === 'verlof_toegang';
  await mislukt(await api('GET', '/api/verlof/' + naam, { token: 'tok-a' }), 500, fout);
});

it('een leesfout bij de aanvragen geeft geen lege lijst terug', async () => {
  vi.spyOn(await opslag(), 'getLeaveData').mockRejectedValueOnce(storing);
  await mislukt(await api('GET', '/api/leave', { token }), 500, 'Verlofaanvragen laden is mislukt.');
});

it('een mislukte ziekmelding waarschuwt niemand', async () => {
  vi.spyOn(await opslag(), 'saveLeaveData').mockRejectedValueOnce(storing);
  const res = await api('POST', '/api/leave/sick-report', { token, body: { userId: '3' } });
  await mislukt(res, 500, 'Ziekmelding is mislukt.');
});

it('een mislukte goedkeuring via de lijst waarschuwt niemand', async () => {
  vi.spyOn(await opslag(), 'saveLeaveData').mockRejectedValueOnce(storing);
  const body = mem.leave.map(r => r.id === 'l-a1' ? { ...r, status: 'approved' } : r);
  await mislukt(await api('POST', '/api/leave', { token, body }), 500, 'Verlofaanvraag opslaan is mislukt.');
});

const ontbreekt = { code: '42703' };
const algemeen = 'Beslissing opslaan is mislukt';

it.each([
  { naam: 'ontbrekende kolom met reden', fout: ontbreekt, reden: 'Bezetting', status: 503,
    tekst: 'De reden kan nog niet bewaard worden: de databasemigratie van 22-09 (kolom beslisreden) is nog niet gedraaid. Weiger voorlopig zonder reden.' },
  { naam: 'ontbrekende kolom zonder reden', fout: ontbreekt, reden: undefined, status: 500, tekst: algemeen },
  { naam: 'gewone storing met reden', fout: storing, reden: 'Bezetting', status: 500, tekst: algemeen },
])('een mislukte weigering via de knop ($naam)', async ({ fout, reden, status, tekst }) => {
  vi.spyOn(await opslag(), 'schrijfLeaveAlsStatus').mockRejectedValueOnce(fout);
  const body = { status: 'rejected', ifStatus: 'pending', reden };
  await mislukt(await api('PATCH', '/api/leave/l-a1', { token, body }), status, tekst);
});
