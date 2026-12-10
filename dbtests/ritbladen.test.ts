/**
 * Ritbladen per dienstregelingversie (13-10): de migratie laat de check
 * "precies één rij" los, hangt een bundel aan een versie (hoogstens één per
 * versie) en ruimt de rij op wanneer de versie verdwijnt. Met een nagebootste
 * opslag is een constraint of een cascade niet te bewijzen; hier wel.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { supabaseAdmin } from '../api/_lib/db';
import {
  createDienstregeling, deleteDienstregeling, getRitbladRijen, saveRitbladRij, deleteRitbladRij,
  RITBLAADJE_BUCKET, maakRitbladUploadUrl, downloadRitbladBestand, vervangRitbladBestand, verwijderRitbladBestand,
} from '../api/_lib/storage';
import { leegDatabase } from './hulp';

beforeEach(leegDatabase);

const rij = (id: string, filename: string, dienstregelingId: string | null) => ({
  id, filename, storagePath: `${id}-x.pdf`, uploadedAt: '2026-10-13T10:00:00Z', uploadedBy: null, sizeBytes: 1, dienstregelingId,
});

describe('ritblaadje per versie', () => {
  it('meer dan één rij, één bundel per versie, en een verwijderde versie neemt haar rij mee', async () => {
    const sep = await createDienstregeling({ naam: 'september', geldigVanaf: '2026-09-01', opmerking: null, createdBy: null, kopieVanId: null });
    const jan = await createDienstregeling({ naam: 'januari', geldigVanaf: '2027-01-01', opmerking: null, createdBy: null, kopieVanId: null });
    await saveRitbladRij(rij('current', 'sep.pdf', sep.id));
    await saveRitbladRij(rij(jan.id, 'jan.pdf', jan.id));
    expect((await getRitbladRijen()).map((r) => [r.filename, r.dienstregelingId]).sort()).toEqual([['jan.pdf', jan.id], ['sep.pdf', sep.id]]);
    // Een tweede bundel voor dezelfde versie weigert de unieke index.
    await expect(saveRitbladRij(rij('nog-een', 'jan2.pdf', jan.id))).rejects.toBeTruthy();
    // Dezelfde rij opnieuw schrijven (vervangen) mag.
    await saveRitbladRij({ ...rij(jan.id, 'jan2.pdf', jan.id), storagePath: `${jan.id}-y.pdf` });
    expect((await getRitbladRijen()).find((r) => r.id === jan.id)?.filename).toBe('jan2.pdf');
    await deleteDienstregeling(jan.id);
    expect((await getRitbladRijen()).map((r) => r.filename)).toEqual(['sep.pdf']);
    await deleteRitbladRij('current');
    expect(await getRitbladRijen()).toEqual([]);
  });

  it('een rij zonder versie blijft mogelijk (de stand van vóór de migratie)', async () => {
    await saveRitbladRij(rij('current', 'oud.pdf', null));
    expect((await getRitbladRijen())[0]).toMatchObject({ id: 'current', dienstregelingId: null });
  });
});

/**
 * Rechtstreeks opladen (10-12): de integratietests bootsen de opslag na, hier
 * de echte. Een uploadlink, een PUT zoals de browser hem doet (alleen de link,
 * geen sleutel en geen sessie), ophalen, overschrijven en weghalen.
 */
describe('rechtstreeks opladen naar de bucket (10-12)', () => {
  // De bucket bestaat in productie en op staging (in het dashboard aangemaakt,
  // zie supabase/ritblaadje.sql); de lokale opbouw maakt geen buckets. Deze
  // proef maakt hem dus aan als hij ontbreekt, privé en zonder grenzen zoals
  // in productie, en ruimt alleen op wat ze zelf aanmaakte.
  let zelfAangemaakt = false;
  beforeAll(async () => {
    const { data } = await supabaseAdmin!.storage.getBucket(RITBLAADJE_BUCKET);
    if (data) return;
    const { error } = await supabaseAdmin!.storage.createBucket(RITBLAADJE_BUCKET, { public: false });
    if (error) throw error;
    zelfAangemaakt = true;
  });
  afterAll(async () => {
    if (zelfAangemaakt) await supabaseAdmin!.storage.deleteBucket(RITBLAADJE_BUCKET);
  });

  it('een uploadlink laat precies één nieuw bestand toe, en de API leest, overschrijft en wist het', async () => {
    const pad = `current-${randomUUID()}.pdf`;
    try {
      const url = await maakRitbladUploadUrl(pad);
      expect(new URL(url).pathname).toBe(`/storage/v1/object/upload/sign/${RITBLAADJE_BUCKET}/${pad}`);
      const put = (inhoud: string) => fetch(url, { method: 'PUT', headers: { 'content-type': 'application/pdf' }, body: Buffer.from(inhoud) });
      expect((await put('%PDF-1.4 opgeladen')).ok).toBe(true);
      // Dezelfde link overschrijft niet: wie hem nog heeft, raakt een bewaarde bundel niet.
      expect((await put('%PDF-1.4 tweede keer')).ok).toBe(false);
      expect((await downloadRitbladBestand(pad))?.toString()).toBe('%PDF-1.4 opgeladen');
      await vervangRitbladBestand(pad, Buffer.from('%PDF-1.4 met titel'));
      expect((await downloadRitbladBestand(pad))?.toString()).toBe('%PDF-1.4 met titel');
    } finally {
      await verwijderRitbladBestand(pad);
    }
    // Weg is weg: null, geen fout.
    expect(await downloadRitbladBestand(pad)).toBeNull();
  });
});
