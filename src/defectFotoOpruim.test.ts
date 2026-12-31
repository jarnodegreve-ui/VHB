// @vitest-environment node
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * De nachtelijke opruiming van de foto's bij defecten, met de echte opslaglaag
 * op tabellen en een bucket in het geheugen. De kern: een open melding verliest
 * haar foto nooit, eerst de rij en dan pas het bestand, en bij twijfel niets.
 */
const opslag = vi.hoisted(() => ({
  bestanden: new Map<string, string>(),
  volgorde: [] as string[],
  faalt: null as null | string,
  hangt: null as null | string,
}));
vi.mock('../api/_lib/db.js', async () => {
  const { techniekTabel } = await import('./apiIntegratie/techniekDatabase');
  const doe = async (wat: string, antwoord: () => unknown) => {
    opslag.volgorde.push(wat);
    if (opslag.hangt === wat) return new Promise<never>(() => {});
    if (opslag.faalt === wat) return { data: null, error: { message: `${wat} mislukt` } };
    return { data: antwoord(), error: null };
  };
  const bucket = {
    list: (_map: string, { offset, limit }: { offset: number; limit: number }) =>
      doe('lijst', () => [...opslag.bestanden].sort(([a], [b]) => (a < b ? -1 : 1)).slice(offset, offset + limit).map(([name, updated_at]) => ({ id: name, name, updated_at }))),
    remove: (paden: string[]) => doe('wis bestanden', () => { for (const p of paden) opslag.bestanden.delete(p); return []; }),
  };
  const db = { from: (tabel: any) => techniekTabel(tabel) };
  return { db, supabase: db, supabaseAdmin: { ...db, storage: { from: (naam: string) => { if (naam !== 'defect-fotos') throw new Error(`verkeerde bucket: ${naam}`); return bucket; } } } };
});

import { FOTO_MAX_PER_BEURT, ruimDefectFotosOp } from '../api/_lib/defectFotoOpruim';
import { leegTechniek, melding as rijVan, techniek, voertuig } from './apiIntegratie/techniekDatabase';

const NU = Date.parse('2026-12-30T02:00:00Z');
const DAG = 24 * 60 * 60 * 1000;
const geleden = (dagen: number) => new Date(NU - dagen * DAG).toISOString();
const FOTO = [{ slot: 1, sizeBytes: 5, uploadedAt: geleden(200) }];
const NIETS = { verlopen: 0, resten: 0, overgeslagen: [] };

/** Elke leesbare naam krijgt een vast uuid, zoals in de echte databank, en `naamVan` leest het terug. */
const namen = new Map<string, string>();
const uuid = (naam: string) => {
  const hex = createHash('sha256').update(naam).digest('hex');
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  namen.set(id, naam);
  return id;
};
const naamVan = (id: string) => namen.get(id) ?? id;
const melding = (naam: string, velden: Record<string, unknown> = {}) => rijVan(uuid(naam), { omschrijving: `Melding ${naam}`, ...velden });

/** Een melding met haar twee bestanden. */
const met = (id: string, status: string, dagen: number, velden: Record<string, unknown> = {}) => {
  techniek.rijen.vehicle_defects.push(melding(id, { status, updated_at: geleden(dagen), fotos: [...FOTO], ...velden }));
  bestand(id, 200);
};
const bestand = (id: string, dagen: number) => { for (const maat of ['groot', 'klein']) opslag.bestanden.set(`${uuid(id)}-1-${maat}.jpg`, geleden(dagen)); };
const metFoto = () => techniek.rijen.vehicle_defects.filter((r) => r.fotos.length > 0).map((r) => naamVan(r.id));
const staatEr = () => [...new Set([...opslag.bestanden.keys()].map((n) => naamVan(n.replace(/-1-(groot|klein)\.jpg$/, ''))))].sort();

let stil: any;
beforeEach(() => {
  leegTechniek();
  techniek.fotoKolom = true;
  techniek.uuidIds = true;
  techniek.rijen.vehicles = [voertuig('v1')];
  opslag.bestanden = new Map(); opslag.volgorde = []; opslag.faalt = null; opslag.hangt = null;
  stil = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { stil.mockRestore(); });

describe('90 dagen na de laatste wijziging van een behandelde melding', () => {
  it('wist afgehandelde en geannuleerde meldingen die lang genoeg rusten, en raakt een open melding nooit aan', async () => {
    met('klaar-oud', 'uitgevoerd', 91); met('weg-oud', 'geannuleerd', 400); met('klaar-vers', 'uitgevoerd', 89);
    met('open-oud', 'open', 900); met('open-vers', 'open', 1);
    expect(await ruimDefectFotosOp(NU)).toEqual({ ...NIETS, verlopen: 2 });
    expect(metFoto()).toEqual(['klaar-vers', 'open-oud', 'open-vers']);
    expect(staatEr()).toEqual(['klaar-vers', 'open-oud', 'open-vers']);
    // De melding zelf blijft.
    expect(techniek.rijen.vehicle_defects).toHaveLength(5);
    expect(techniek.rijen.vehicle_defects[0]).toMatchObject({ omschrijving: 'Melding klaar-oud', status: 'uitgevoerd' });
  });

  it('precies op de grens blijft ze nog een nacht', async () => {
    met('op-de-grens', 'uitgevoerd', 90);
    expect(await ruimDefectFotosOp(NU)).toEqual(NIETS);
    expect(await ruimDefectFotosOp(NU + 1)).toEqual({ ...NIETS, verlopen: 1 });
  });

  it('leest eerst alles, maakt dan de rij leeg en wist pas daarna het bestand', async () => {
    met('klaar', 'uitgevoerd', 91);
    const stappen: string[] = [];
    techniek.faalt = (soort) => { if (soort === 'wijzig') stappen.push(...opslag.volgorde.splice(0), 'maak de rij leeg'); return null; };
    await ruimDefectFotosOp(NU);
    // Twee keer lijst: de tweede pagina is leeg, zo weet de opslag dat ze alles zag.
    expect([...stappen, ...opslag.volgorde]).toEqual(['lijst', 'lijst', 'maak de rij leeg', 'wis bestanden']);
  });

  it('wie een melding intussen heropende houdt de foto', async () => {
    met('heropend', 'uitgevoerd', 91); met('klaar', 'uitgevoerd', 91);
    techniek.faalt = (soort) => { if (soort === 'wijzig') techniek.rijen.vehicle_defects[0].status = 'open'; return null; };
    expect(await ruimDefectFotosOp(NU)).toEqual({ ...NIETS, verlopen: 1 });
    expect([metFoto(), staatEr()]).toEqual([['heropend'], ['heropend']]);
  });

  it('hoogstens honderd per nacht, de oudste eerst, de rest de nacht erna', async () => {
    for (let i = 0; i < FOTO_MAX_PER_BEURT + 5; i += 1) met(`m${i}`, 'uitgevoerd', 100 + i);
    expect((await ruimDefectFotosOp(NU)).verlopen).toBe(FOTO_MAX_PER_BEURT);
    expect(metFoto()).toEqual(['m0', 'm1', 'm2', 'm3', 'm4']);
    expect((await ruimDefectFotosOp(NU + DAG)).verlopen).toBe(5);
    expect(opslag.bestanden.size).toBe(0);
  });
});

describe('resten: een bestand zonder foto in de melding', () => {
  it('lukt het wissen van het bestand niet, dan gaat het de volgende nacht alsnog weg', async () => {
    met('klaar', 'uitgevoerd', 91);
    opslag.faalt = 'wis bestanden';
    expect(await ruimDefectFotosOp(NU)).toEqual({ verlopen: 1, resten: 0, overgeslagen: ['wissen mislukt, de rest volgt de volgende nacht'] });
    // De melding belooft geen foto meer, het bestand staat er nog.
    expect([metFoto(), staatEr()]).toEqual([[], ['klaar']]);
    opslag.faalt = null;
    expect(await ruimDefectFotosOp(NU + DAG)).toEqual({ ...NIETS, resten: 2 });
    expect(opslag.bestanden.size).toBe(0);
  });

  it('ook bij een open melding, maar pas na een dag: een upload die bezig is blijft af', async () => {
    techniek.rijen.vehicle_defects.push(melding('oud', { fotos: [] }), melding('bezig', { fotos: [] }));
    bestand('oud', 2); bestand('bezig', 0.5);
    expect(await ruimDefectFotosOp(NU)).toEqual({ ...NIETS, resten: 2 });
    expect(staatEr()).toEqual(['bezig']);
  });

  it('blijft af van bestanden met een andere naam en van meldingen die niet bestaan', async () => {
    opslag.bestanden.set('handleiding.pdf', geleden(300)); opslag.bestanden.set('leesmij-groot.jpg', geleden(300));
    bestand('onbekend', 300);
    expect(await ruimDefectFotosOp(NU)).toEqual({ ...NIETS, overgeslagen: ['bestanden van 1 onbekende melding blijven staan'] });
    expect(opslag.bestanden.size).toBe(4);
  });

  it.each(['test-1-groot.jpg', 'TEST-2-klein.jpg', `${uuid('rest').toUpperCase()}-1-groot.jpg`, `${uuid('rest').slice(1)}-1-groot.jpg`, `x${uuid('rest')}-1-groot.jpg`, `${uuid('rest').replaceAll('-', '')}-1-groot.jpg`])(
    'een vreemd bestand (%s) blijft staan en houdt de rest niet tegen', async (vreemd) => {
      met('klaar', 'uitgevoerd', 91);
      techniek.rijen.vehicle_defects.push(melding('rest', { fotos: [] }));
      bestand('rest', 9);
      opslag.bestanden.set(vreemd, geleden(300));
      expect(await ruimDefectFotosOp(NU)).toEqual({ ...NIETS, verlopen: 1, resten: 2 });
      expect([...opslag.bestanden.keys()]).toEqual([vreemd]);
    });

  it('geeft de databank ten onrechte een lege lijst van meldingen met een foto, dan redt de gerichte lezing ze', async () => {
    met('open', 'open', 5); met('klaar', 'uitgevoerd', 5);
    const { techniekTabel } = await import('./apiIntegratie/techniekDatabase');
    const { db } = await import('../api/_lib/db.js') as any;
    const gewoon = db.from;
    // De brede lijst (gesorteerd op id, zonder andere voorwaarde) komt leeg terug.
    const spion = vi.spyOn(db, 'from').mockImplementation(() => {
      const q = techniekTabel('vehicle_defects');
      const order = q.order;
      q.order = (kolom: string, k: any) => { order(kolom, k); if (kolom === 'id') q.range = async () => ({ data: [], error: null, count: 0 }); return q; };
      return q;
    });
    expect(await ruimDefectFotosOp(NU)).toEqual(NIETS);
    spion.mockRestore();
    expect(db.from).toBe(gewoon);
    expect(staatEr()).toEqual(['klaar', 'open']);
  });
});

describe('bij een probleem gebeurt er die nacht niets', () => {
  beforeEach(() => { met('klaar', 'uitgevoerd', 91); techniek.rijen.vehicle_defects.push(melding('rest', { fotos: [] })); bestand('rest', 9); });
  const ongewijzigd = () => { expect(metFoto()).toEqual(['klaar']); expect(staatEr()).toEqual(['klaar', 'rest']); expect(opslag.volgorde).not.toContain('wis bestanden'); };

  it.each([1, 2, 3])('lezing %i op de meldingen mislukt', async (hoeveelste) => {
    let n = 0;
    techniek.faalt = (soort) => (soort === 'lees' && ++n === hoeveelste ? { code: '57014', message: 'statement timeout' } : null);
    expect(await ruimDefectFotosOp(NU)).toEqual({ ...NIETS, overgeslagen: ['lezen mislukt'] });
    ongewijzigd();
  });

  it('de lijst van bestanden mislukt', async () => {
    opslag.faalt = 'lijst';
    expect(await ruimDefectFotosOp(NU)).toEqual({ ...NIETS, overgeslagen: ['lezen mislukt'] });
    ongewijzigd();
  });

  it('de lijst van bestanden blijft hangen: de opruiming houdt zich aan haar tijd', async () => {
    opslag.hangt = 'lijst';
    const begin = performance.now();
    expect(await ruimDefectFotosOp(NU, { budgetMs: 80 })).toEqual({ ...NIETS, overgeslagen: ['geen tijd meer'] });
    expect(performance.now() - begin).toBeLessThan(1000);
    ongewijzigd();
  });

  it('geen tijd meer over: er begint niets', async () => {
    expect(await ruimDefectFotosOp(NU, { budgetMs: 0 })).toEqual({ ...NIETS, overgeslagen: ['geen tijd meer'] });
    expect(techniek.vragen).toEqual([]);
    ongewijzigd();
  });

  it('het leegmaken van de rij mislukt: dan blijft ook het bestand', async () => {
    techniek.faalt = (soort) => (soort === 'wijzig' ? { code: '57014', message: 'statement timeout' } : null);
    expect(await ruimDefectFotosOp(NU)).toEqual({ ...NIETS, overgeslagen: ['wissen mislukt, de rest volgt de volgende nacht'] });
    ongewijzigd();
  });
});

it.each([['kolom', (): unknown => { techniek.fotoKolom = false; return null; }], ['tabel', () => ({ code: '42P01', message: 'relation "vehicle_defects" does not exist' })]])(
  'bestaat de %s nog niet, dan doet en zegt de opruiming niets', async (_wat, zet) => {
    const antwoord = zet();
    if (antwoord) techniek.faalt = () => antwoord;
    expect(await ruimDefectFotosOp(NU)).toEqual(NIETS);
    expect([opslag.volgorde, stil.mock.calls]).toEqual([[], []]);
  });
