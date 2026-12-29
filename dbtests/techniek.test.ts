/**
 * Gele boek en werkprestaties tegen een echte database (15-10): PostgREST geeft
 * hoogstens 1000 rijen per antwoord. Tot nu toe stond er een `limit` van 2000
 * (defecten, "Alles") en 5000 (werkprestaties, een kwartaal van de garage) op
 * één vraag, en kapte het antwoord stil af op 1000. De lezers lopen nu per
 * pagina tot hun grens.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../api/_lib/db';
import { getDefecten, getDefectenBereik, getWerkprestaties, getWerkprestatiesBereik } from '../api/_lib/techniekStorage';
import { leegDatabase } from './hulp';

/** De techniek-tabellen staan niet in leegDatabase: hier zelf, kinderen eerst. */
const leegTechniek = async () => {
  for (const tabel of ['vehicle_work', 'vehicle_defects', 'vehicles']) {
    const { error } = await db!.from(tabel).delete().not('id', 'is', null);
    if (error) throw new Error(`${tabel} leegmaken: ${error.message}`);
  }
};

const inStukken = async (tabel: string, rijen: Record<string, unknown>[]) => {
  for (let i = 0; i < rijen.length; i += 500) {
    const { error } = await db!.from(tabel).insert(rijen.slice(i, i + 500));
    if (error) throw new Error(`${tabel} vullen: ${error.message}`);
  }
};

beforeEach(async () => {
  await leegDatabase();
  await leegTechniek();
});

describe('lezen voorbij 1000 rijen', () => {
  it('werkprestaties: alles tot de grens, nieuwste dag eerst', async () => {
    await inStukken('vehicle_work', Array.from({ length: 1205 }, (_, i) => ({
      datum: i < 5 ? '2026-10-02' : '2026-10-01', mecanicien_id: 'm1', werkcode: 'H', omschrijving: `werk ${i}`, werkuren: 1,
    })));
    const alles = await getWerkprestaties({ limit: 5000 });
    expect(alles).toHaveLength(1205);
    expect(new Set(alles.map((w) => w.id)).size).toBe(1205);
    expect(alles.slice(0, 5).every((w) => w.datum === '2026-10-02')).toBe(true);
    expect(await getWerkprestaties({ limit: 1100 })).toHaveLength(1100);
  });

  it('defecten: het bereik in Belgische dagen, en een grens aan beide kanten', async () => {
    expect(await getDefectenBereik()).toBeNull();
    const { data: bus, error } = await db!.from('vehicles').insert({ busnr: 'T-2', type: 'lijnbus' }).select('id').single();
    if (error) throw error;
    await inStukken('vehicle_defects', ['2024-06-30T22:30:00Z', '2025-07-01T10:00:00Z', '2026-12-31T23:30:00Z'].map((gemeld_op, i) => ({
      vehicle_id: bus!.id, gemeld_op, gemeld_door: 'c1', werktype: 'T', omschrijving: `defect ${i}`,
    })));
    expect(await getDefectenBereik()).toEqual({ van: '2024-07-01', tot: '2027-01-01' });
    const van = async (sinds: string, totEnMet: string) => (await getDefecten({ status: 'alles', sinds, totEnMet, vehicleId: bus!.id })).map((d) => d.omschrijving);
    expect(await van('2024-06-30', '2025-07-01')).toEqual(['defect 1', 'defect 0']);
    expect(await van('2025-07-02', '2026-12-31')).toEqual(['defect 2']);
  });

  it('het bereik van de werkprestaties: leeg, en daarna de eerste en de laatste dag', async () => {
    expect(await getWerkprestatiesBereik()).toBeNull();
    await inStukken('vehicle_work', ['2026-10-02', '2024-02-29', '2025-07-01'].map((datum) => ({ datum, mecanicien_id: 'm1', werkcode: 'H', omschrijving: 'werk', werkuren: 1 })));
    expect(await getWerkprestatiesBereik()).toEqual({ van: '2024-02-29', tot: '2026-10-02' });
    // Daarom sturen de rapporten Defecten en Uitgevoerde werken alleen een echt voertuig-id mee (voertuigLaders.ts).
    await expect(getWerkprestaties({ vehicleId: 'weg' })).rejects.toMatchObject({ code: '22P02' });
    expect(await getWerkprestaties({ vehicleId: '00000000-0000-4000-8000-000000000001' })).toEqual([]);
  });

  it('defecten: "Alles" geeft meer dan 1000 meldingen, tot de grens van 2000', async () => {
    const { data: bus, error } = await db!.from('vehicles').insert({ busnr: 'T-1', type: 'lijnbus' }).select('id').single();
    if (error) throw error;
    await inStukken('vehicle_defects', Array.from({ length: 1103 }, (_, i) => ({
      vehicle_id: bus!.id, gemeld_door: 'c1', werktype: 'T', omschrijving: `defect ${i}`, status: i % 2 ? 'uitgevoerd' : 'open',
    })));
    expect(await getDefecten({ status: 'alles', limit: 2000 })).toHaveLength(1103);
    expect(await getDefecten({ status: 'open', limit: 2000 })).toHaveLength(552);
  });
});
