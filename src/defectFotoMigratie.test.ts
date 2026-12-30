// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFECT_FOTO_BUCKET, DEFECT_FOTO_MIGRATIE, FOTO_GRENS, FOTO_SLOT, fotoPad, fotoPaden, leesFotoPad } from '../api/_lib/defectFotoStorage';
import { STORAGE_ID } from '../api/_lib/communicatieBijlagen';

/** De migratie en de code leggen dezelfde afspraken vast: dan mag er maar één van twee kunnen wijzigen. */
const sql = readFileSync(DEFECT_FOTO_MIGRATIE, 'utf8');
const zonderUitleg = sql.replace(/--.*$/gm, '');

describe('de migratie van de foto\'s bij defecten', () => {
  it('maakt dezelfde bucket, privé, met dezelfde grens als de code en alleen jpg', () => {
    expect(zonderUitleg).toContain(`values ('${DEFECT_FOTO_BUCKET}', '${DEFECT_FOTO_BUCKET}', false, ${FOTO_GRENS.groot.bytes}, array['image/jpeg'])`);
    expect(zonderUitleg).toContain('public = false,');
    expect(FOTO_GRENS.klein.bytes).toBeLessThan(FOTO_GRENS.groot.bytes);
  });

  it('opent niets: geen policy en geen grant', () => {
    expect(zonderUitleg).not.toMatch(/create\s+policy|\bgrant\b/i);
  });

  it('mag twee keer draaien: elke stap kijkt eerst of ze al gebeurd is', () => {
    expect(zonderUitleg).toMatch(/add column if not exists fotos/);
    expect(zonderUitleg.indexOf('drop constraint if exists vehicle_defects_fotos_check')).toBeLessThan(zonderUitleg.indexOf('add constraint vehicle_defects_fotos_check'));
    expect(zonderUitleg).toMatch(/on conflict \(id\) do update/);
    expect(zonderUitleg).toMatch(/on conflict \(bestand\) do nothing/);
  });

  it('zet de bucket vóór de kolom, en de regel in het register als laatste voor de commit', () => {
    const plaats = (tekst: string) => { const i = zonderUitleg.indexOf(tekst); expect(i, tekst).toBeGreaterThan(-1); return i; };
    expect(plaats('insert into storage.buckets')).toBeLessThan(plaats('\nbegin;'));
    expect(plaats('add column if not exists fotos')).toBeLessThan(plaats('insert into public.schema_migraties'));
    expect(zonderUitleg.slice(plaats('insert into public.schema_migraties')).trim().split('\n').filter(Boolean)).toHaveLength(2);
  });
});

describe('de plaats van een foto', () => {
  const ID = '3f0c6a52-1111-4222-8333-944455556666';
  it('volgt alleen uit het id, en is terug te lezen', () => {
    expect(fotoPaden(ID)).toEqual([`${ID}-1-klein.jpg`, `${ID}-1-groot.jpg`]);
    expect(leesFotoPad(fotoPad(ID, 'groot'))).toEqual({ id: ID, slot: FOTO_SLOT });
    expect(ID).toMatch(STORAGE_ID);
  });
  it.each(['', 'foto.jpg', `${ID}.jpg`, `${ID}-1-groot.png`, `${ID}-4-groot.jpg`, `map/${ID}-1-groot.jpg`, `../${ID}-1-groot.jpg`, `${ID}-1-groot.jpg.bak`])('een andere naam is niet van ons: %s', (naam) => {
    expect(leesFotoPad(naam)).toBeNull();
  });
});
