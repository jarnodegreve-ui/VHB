/**
 * De foto bij een defect tegen een echte database en een echte Storage
 * (supabase/2026-12-30_defect_fotos.sql). Wat een nabootsing niet kan bewijzen:
 * de controle op de lijst, de grenzen van de bucket, dat een gewone aanmelding
 * niet bij de bestanden kan, en dat PostgREST de vragen van de opruiming
 * begrijpt (een jsonb-lijst vergelijken met `[]`, de voorwaarden in de update).
 */
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db, supabaseAdmin } from '../api/_lib/db';
import {
  DEFECT_FOTO_BUCKET, bewaarFotoBestanden, defectFotosKunnen, fotoPaden, getDefectMetFotos, leesFotoBestand, nieuweFoto, zetDefectFotos, zetFotosTerug,
} from '../api/_lib/defectFotoStorage';
import { ruimDefectFotosOp } from '../api/_lib/defectFotoOpruim';
import { getDefect } from '../api/_lib/techniekStorage';
import { leegDatabase } from './hulp';

const DAG = 24 * 60 * 60 * 1000;
const FOTO = [{ slot: 1, sizeBytes: 5, uploadedAt: '2026-06-01T08:00:00.000Z' }];
const beelden = (merk: string) => ({ groot: Buffer.from(`${merk}-groot`), klein: Buffer.from(`${merk}-klein`) });
const bucket = () => supabaseAdmin!.storage.from(DEFECT_FOTO_BUCKET);

const leegFotos = async () => {
  const { data } = await bucket().list('', { limit: 1000 });
  if (data?.length) await bucket().remove(data.map((b) => b.name));
};

let busId = '';
beforeEach(async () => {
  await leegDatabase();
  for (const tabel of ['vehicle_work', 'vehicle_defects', 'vehicles']) {
    const { error } = await db!.from(tabel).delete().not('id', 'is', null);
    if (error) throw new Error(`${tabel} leegmaken: ${error.message}`);
  }
  await leegFotos();
  const { data, error } = await db!.from('vehicles').insert({ busnr: '990001', type: 'lijnbus' }).select('id').single();
  if (error) throw error;
  busId = data!.id;
});
afterAll(leegFotos);

const maak = async (velden: Record<string, unknown> = {}): Promise<string> => {
  const { data, error } = await db!.from('vehicle_defects')
    .insert({ vehicle_id: busId, gemeld_door: 'c1', werktype: 'T', omschrijving: 'Lamp stuk', ...velden }).select('id').single();
  if (error) throw error;
  return data!.id;
};

describe('de kolom', () => {
  it('begint als een lege lijst, en de app krijgt alleen te horen of er een foto is', async () => {
    const id = await maak();
    expect((await getDefectMetFotos(id))!.fotos).toEqual([]);
    expect((await getDefect(id))!.foto).toBe(false);
    await zetDefectFotos(id, FOTO);
    expect((await getDefectMetFotos(id))!.fotos).toEqual(FOTO);
    expect((await getDefect(id))!.foto).toBe(true);
    expect(await defectFotosKunnen()).toBe(true);
  });

  it.each([['geen lijst', {}], ['tekst', 'x'], ['null in jsonb', null], ['meer dan drie', [1, 2, 3, 4]]])('weigert %s', async (_wat, fotos) => {
    const id = await maak();
    const { error } = await db!.from('vehicle_defects').update({ fotos }).eq('id', id);
    expect(error?.code).toMatch(/^2351[34]$|^23502$/);
  });

  it('schrijft alleen als de melding nog open en van de melder is', async () => {
    const id = await maak({ status: 'uitgevoerd' });
    expect(await zetDefectFotos(id, FOTO, { status: 'open', gemeldDoor: 'c1' })).toBeNull();
    const open = await maak();
    expect(await zetDefectFotos(open, FOTO, { status: 'open', gemeldDoor: 'c2' })).toBeNull();
    expect(await zetDefectFotos(open, FOTO, { status: 'open', gemeldDoor: 'c1' })).toMatchObject({ id: open, foto: true });
  });

  it('zet een mislukte poging alleen terug als de rij nog van die poging is', async () => {
    const id = await maak();
    const [eerste, tweede] = [[nieuweFoto(5)], [nieuweFoto(5)]];
    await zetDefectFotos(id, eerste);
    await zetDefectFotos(id, tweede);
    expect(await zetFotosTerug(id, eerste, [])).toBe(false);
    expect((await getDefectMetFotos(id))!.fotos).toEqual(tweede);
    expect(await zetFotosTerug(id, tweede, [])).toBe(true);
    expect((await getDefectMetFotos(id))!.fotos).toEqual([]);
  });

  it('een id dat geen uuid is bestaat gewoon niet', async () => {
    expect(await getDefectMetFotos('geen-uuid')).toBeNull();
  });
});

describe('de bucket', () => {
  it('is privé, alleen jpg, hoogstens 1,5 MB', async () => {
    const { data } = await supabaseAdmin!.storage.getBucket(DEFECT_FOTO_BUCKET);
    expect(data).toMatchObject({ public: false, file_size_limit: 1_572_864, allowed_mime_types: ['image/jpeg'] });
    expect((await bucket().upload('x-1-groot.jpg', Buffer.from('x'), { contentType: 'image/png' })).error).not.toBeNull();
    expect((await bucket().upload('x-1-groot.jpg', Buffer.alloc(1_572_865), { contentType: 'image/jpeg' })).error).not.toBeNull();
  });

  it('bewaren, lezen en vervangen op dezelfde plaats; wat er niet is geeft null', async () => {
    const id = await maak();
    expect(await leesFotoBestand(id, 'groot')).toBeNull();
    await bewaarFotoBestanden(id, beelden('eerste'));
    await bewaarFotoBestanden(id, beelden('tweede'));
    expect((await leesFotoBestand(id, 'groot'))!.toString()).toBe('tweede-groot');
    expect((await leesFotoBestand(id, 'klein'))!.toString()).toBe('tweede-klein');
    expect((await bucket().list('')).data).toHaveLength(2);
  });

  it('een gewone client, zonder de sleutel van de server, kan niets lezen, schrijven of oplijsten', async () => {
    const id = await maak();
    await bewaarFotoBestanden(id, beelden('geheim'));
    const gewoon = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } }).storage.from(DEFECT_FOTO_BUCKET);
    const [groot] = fotoPaden(id);
    expect((await gewoon.download(groot)).data).toBeNull();
    expect((await gewoon.createSignedUrl(groot, 60)).data?.signedUrl).toBeUndefined();
    expect((await gewoon.list('')).data ?? []).toEqual([]);
    expect((await gewoon.upload('x-1-groot.jpg', Buffer.from('x'), { contentType: 'image/jpeg' })).error).not.toBeNull();
    await gewoon.remove([groot]);
    expect((await bucket().list('')).data).toHaveLength(2);
  });
});

describe('de nachtelijke opruiming', () => {
  it('wist alleen wat 90 dagen rust bij een behandelde melding, en ruimt een los bestand op', async () => {
    const oud = new Date(Date.now() - 91 * DAG).toISOString();
    const klaar = await maak({ status: 'uitgevoerd', updated_at: oud, fotos: FOTO });
    const open = await maak({ status: 'open', updated_at: oud, fotos: FOTO });
    const vers = await maak({ status: 'geannuleerd', fotos: FOTO });
    const zonder = await maak();
    for (const id of [klaar, open, vers, zonder]) await bewaarFotoBestanden(id, beelden(id));
    const over = async () => new Set(((await bucket().list('')).data ?? []).map((b) => b.name.slice(0, 36)));

    expect(await ruimDefectFotosOp()).toEqual({ verlopen: 1, resten: 0, overgeslagen: [] });
    expect(await over()).toEqual(new Set([open, vers, zonder]));
    expect([(await getDefect(klaar))!.foto, (await getDefect(open))!.foto, (await getDefect(vers))!.foto]).toEqual([false, true, true]);

    // Twee dagen later is het losse bestand oud genoeg. Een vreemd bestand blijft staan en houdt de rest niet tegen.
    await bucket().upload('test-1-groot.jpg', Buffer.from('x'), { contentType: 'image/jpeg' });
    expect(await ruimDefectFotosOp(Date.now() + 2 * DAG)).toEqual({ verlopen: 0, resten: 2, overgeslagen: [] });
    expect(await over()).toEqual(new Set([open, vers, 'test-1-groot.jpg']));
  });
});
