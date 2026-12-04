/**
 * public.security_snapshot() kijkt sinds 2026-12-04 ook naar de opslag en naar
 * Realtime (supabase/2026-12-04_security_snapshot_opslag.sql). Hier tegen een
 * echte database en een echte Storage: de functie leest wat er werkelijk
 * staat, en de kern van de nachtelijke check (scripts/beleid-drift-kern.mjs)
 * maakt van een bucket die publiek wordt een verschil. De vergelijking met
 * productie en de Auth-instellingen zitten in het script zelf en blijven hier
 * buiten.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, supabaseAdmin } from '../api/_lib/db';
import { normaliseer, platMaken, sectiesVan, vergelijk } from '../scripts/beleid-drift-kern.mjs';

const BUCKET = 'dbtest-beleid-snapshot';

const snapshot = async () => {
  const { data, error } = await db!.rpc('security_snapshot');
  if (error) throw new Error(`security_snapshot(): ${error.message}`);
  return data as Record<string, unknown>;
};

const ruimOp = async () => {
  // Bestaat de bucket niet, dan geeft Storage een fout terug: dat is hier goed.
  await supabaseAdmin!.storage.deleteBucket(BUCKET);
};

beforeAll(ruimOp);
afterAll(ruimOp);

describe('security_snapshot() met opslag en Realtime', () => {
  it('geeft versie 2 met de zeven secties, en de kern leest elk record', async () => {
    const ruw = await snapshot();
    expect(ruw.versie).toBe(2);
    const genormaliseerd = normaliseer(ruw);
    expect(sectiesVan(genormaliseerd)).toEqual(['tabellen', 'policies', 'grants', 'functies', 'buckets', 'opslagpolicies', 'realtime']);
    // Geen enkel record zonder de velden waar zijn sleutel uit bestaat.
    expect([...platMaken(genormaliseerd).keys()].filter((sleutel) => sleutel.includes('undefined'))).toEqual([]);
  });

  it('de migraties zetten geen enkele policy op de opslag: bestanden lopen via de API', async () => {
    expect((await snapshot()).opslagpolicies).toEqual([]);
  });

  it('Realtime volgt alleen tabellen die de browser mag lezen', async () => {
    const ruw = await snapshot();
    const live = (ruw.realtime as Array<{ publicatie: string; schema: string; tabel: string }>).map((r) => `${r.schema}.${r.tabel}`);
    const leesbaar = new Set(
      (ruw.grants as Array<{ tabel: string; grantee: string; privilege: string }>)
        .filter((g) => g.grantee === 'authenticated' && g.privilege === 'SELECT')
        .map((g) => `public.${g.tabel}`),
    );
    expect(live.filter((tabel) => !leesbaar.has(tabel))).toEqual([]);
  });

  it('een bucket staat erin met zijn grenzen, en publiek maken is een verschil voor de nachtelijke check', async () => {
    const { error: maakFout } = await supabaseAdmin!.storage.createBucket(BUCKET, {
      public: false,
      fileSizeLimit: 1024,
      allowedMimeTypes: ['image/png', 'application/pdf'],
    });
    expect(maakFout).toBeNull();

    const voor = await snapshot();
    expect((voor.buckets as Array<{ bucket: string }>).find((b) => b.bucket === BUCKET)).toEqual({
      bucket: BUCKET,
      publiek: false,
      max_bytes: 1024,
      mime_types: ['application/pdf', 'image/png'],
    });

    const { error: wijzigFout } = await supabaseAdmin!.storage.updateBucket(BUCKET, { public: true });
    expect(wijzigFout).toBeNull();

    const diff = vergelijk(normaliseer(voor), normaliseer(await snapshot()));
    const bucket = diff.gewijzigd.find((g) => g.sleutel === `bucket ${BUCKET}`);
    expect(bucket?.velden).toContainEqual({ veld: 'publiek', oud: false, nieuw: true });
    expect(diff.toegevoegd).toEqual([]);
    expect(diff.verwijderd).toEqual([]);
  });

  it('alleen de service-role mag de functie aanroepen', async () => {
    const ruw = await snapshot();
    const functie = (ruw.functies as Array<{ functie: string; security_definer: boolean; execute: string[] }>).find((f) => f.functie === 'security_snapshot()');
    expect(functie).toMatchObject({ security_definer: true, execute: [] });
  });
});
