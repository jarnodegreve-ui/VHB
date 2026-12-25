// @vitest-environment node
/**
 * Leesbevestigingen en de vlag "dringend" (28C), met de echte opslag op
 * tabellen in het geheugen. Wie een update als gelezen telt en wie de teller
 * mag zien, staat in apiIntegratie/gelezenUpdates.test.ts. Dat een verwijderde
 * update haar PDF's laat staan, staat in bijlagenOpruim.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leegToegang, toegang } from './apiIntegratie/toegangDatabase';
import { getUpdateReadCounts, getUpdateReadIdsForUser, getUpdatesData, markUpdatesRead, saveUpdatesData } from '../api/_lib/storage.js';

vi.mock('../api/_lib/db.js', async () => ({ db: (await import('./apiIntegratie/toegangDatabase')).toegangDb, supabase: null, supabaseAdmin: null }));

const WEG = { code: '08006', message: 'verbinding weg' };
let gewaarschuwd: unknown[][];
beforeEach(() => {
  leegToegang();
  gewaarschuwd = [];
  vi.spyOn(console, 'warn').mockImplementation((...tekst) => { gewaarschuwd.push(tekst); });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('een update als gelezen markeren', () => {
  const gelezen = () => toegang.rijen.update_reads ?? [];

  it('bewaart één rij per update voor die persoon', async () => {
    await markUpdatesRead('3', ['u-1', 'u-2']);
    expect(gelezen()).toEqual([{ update_id: 'u-1', user_id: '3' }, { update_id: 'u-2', user_id: '3' }]);
    await markUpdatesRead('4', ['u-1']);
    expect(gelezen()).toHaveLength(3);
  });

  it('laat het eerste leesmoment staan als iemand dezelfde update opnieuw leest', async () => {
    toegang.rijen.update_reads = [{ update_id: 'u-1', user_id: '3', read_at: '2026-06-01T08:00:00+00:00' }];
    await markUpdatesRead('3', ['u-1', 'u-2']);
    expect(gelezen()).toEqual([{ update_id: 'u-1', user_id: '3', read_at: '2026-06-01T08:00:00+00:00' }, { update_id: 'u-2', user_id: '3' }]);
    expect(toegang.vragen).toEqual([['bewaar wat nieuw is', 'update_reads']]);
  });

  it('stuurt een dubbel of leeg nummer niet mee, en vraagt niets als er niets overblijft', async () => {
    await markUpdatesRead(3 as any, ['u-1', '', 'u-1', 7 as any]);
    expect(gelezen()).toEqual([{ update_id: 'u-1', user_id: '3' }, { update_id: '7', user_id: '3' }]);
    toegang.vragen = [];
    await markUpdatesRead('3', []);
    await markUpdatesRead('3', ['']);
    expect(toegang.vragen).toEqual([]);
  });
});

describe('wie las wat', () => {
  beforeEach(() => {
    toegang.rijen.update_reads = [['u-2', '3'], ['u-1', '3'], ['u-1', '4'], ['u-1', '2'], ['u-3', '9']].map(([update_id, user_id]) => ({ update_id, user_id }));
  });

  it('geeft iemand alleen de eigen gelezen updates', async () => {
    expect(await getUpdateReadIdsForUser('3')).toEqual(['u-1', 'u-2']);
    expect(await getUpdateReadIdsForUser('5')).toEqual([]);
  });

  it('telt per update wie ze las, en met een lijst alleen wie erop staat', async () => {
    expect(await getUpdateReadCounts()).toEqual({ 'u-1': 3, 'u-2': 1, 'u-3': 1 });
    // Een update die alleen door iemand buiten de lijst gelezen is, krijgt geen nul maar ontbreekt.
    expect(await getUpdateReadCounts(new Set(['3', '4', '5']))).toEqual({ 'u-1': 2, 'u-2': 1 });
    expect(await getUpdateReadCounts(new Set())).toEqual({});
  });

  it('telt ook wat na de eerste duizend bevestigingen komt', async () => {
    toegang.rijen.update_reads = Array.from({ length: 2300 }, (_, i) => ({ update_id: i < 1000 ? 'u-1' : i < 2000 ? 'u-2' : 'u-3', user_id: String(i) }));
    expect(await getUpdateReadCounts()).toEqual({ 'u-1': 1000, 'u-2': 1000, 'u-3': 300 });
    toegang.rijen.update_reads = Array.from({ length: 1001 }, (_, i) => ({ update_id: `u-${String(i).padStart(4, '0')}`, user_id: '3' }));
    const ids = await getUpdateReadIdsForUser('3');
    expect(ids).toHaveLength(1001);
    expect(ids[1000]).toBe('u-1000');
  });

  it.each<[string, () => Promise<unknown>]>([
    ['markUpdatesRead', () => markUpdatesRead('3', ['u-1'])], ['getUpdateReadIdsForUser', () => getUpdateReadIdsForUser('3')], ['getUpdateReadCounts', () => getUpdateReadCounts()],
  ])('%s geeft een fout van de database door', async (_naam, doe) => {
    toegang.faalt = () => WEG;
    await expect(doe()).rejects.toMatchObject(WEG);
  });
});

// Volgens setup_security.sql en schemaProbes.ts heeft de echte tabel geen kolom
// voor "dringend". De code rekent op vier vormen van de tabel, en die staan hier
// alle vier. Welke vorm productie heeft, gaat deze test niet na.
describe('een dringende update bewaren', () => {
  const GEWOON = ['id', 'date', 'title', 'category', 'content', 'bijlagen'];
  const MET_VLAG = [...GEWOON, 'bijlagen_tonen', 'isurgent'];
  const update = (id: string, extra: Record<string, unknown> = {}) => ({ id, date: '1/6/2026', title: `Titel ${id}`, category: 'veiligheid', content: `Tekst ${id}`, isUrgent: false, ...extra });
  const dringend = (id: string, extra: Record<string, unknown> = {}) => update(id, { isUrgent: true, ...extra });
  const rijen = () => toegang.rijen.updates;
  /** Wat het portaal daarna leest: het nummer en of het dringend is. */
  const vlaggen = async () => Object.fromEntries((await getUpdatesData()).map((u) => [u.id, u.isUrgent]));

  beforeEach(() => { toegang.kolommen.updates = MET_VLAG; toegang.rijen.updates = []; });

  it('zet de vlag bij de dringende update, en niet bij de andere in dezelfde lijst', async () => {
    await saveUpdatesData([update('u-1'), dringend('u-2', { category: '', bijlagenTonen: true })]);
    expect(rijen()).toEqual([
      { id: 'u-1', date: '1/6/2026', title: 'Titel u-1', category: 'veiligheid', content: 'Tekst u-1', bijlagen_tonen: false, isurgent: false },
      { id: 'u-2', date: '1/6/2026', title: 'Titel u-2', category: 'algemeen', content: 'Tekst u-2', bijlagen_tonen: true, isurgent: true },
    ]);
    expect(await vlaggen()).toEqual({ 'u-1': false, 'u-2': true });
    expect(gewaarschuwd).toEqual([]);
  });

  it('haalt de vlag weg bij één van twee dringende updates', async () => {
    await saveUpdatesData([dringend('u-1'), dringend('u-2')]);
    await saveUpdatesData([update('u-1', { title: 'Nieuwe titel' }), dringend('u-2')]);
    expect(await vlaggen()).toEqual({ 'u-1': false, 'u-2': true });
    expect(rijen()[0].title).toBe('Nieuwe titel');
  });

  // Zo werkt de code vandaag: staat er geen enkele dringende update meer in de lijst, dan schrijft ze de vlag niet.
  it('laat de vlag staan als de enige dringende update gewoon wordt, terwijl de rest wel bewaard is', async () => {
    await saveUpdatesData([update('u-1'), dringend('u-2')]);
    await saveUpdatesData([update('u-1'), update('u-2', { title: 'Niet meer dringend' })]);
    expect(await vlaggen()).toEqual({ 'u-1': false, 'u-2': true });
    expect(rijen()[1].title).toBe('Niet meer dringend');
    expect(gewaarschuwd).toEqual([]);
  });

  it('raakt de bijlagen van een update niet aan', async () => {
    const bijlagen = [{ slot: 1, filename: 'plan.pdf' }];
    toegang.rijen.updates = [{ id: 'u-1', bijlagen }];
    await saveUpdatesData([dringend('u-1', { bijlagen: [] })]);
    expect(rijen()[0]).toMatchObject({ title: 'Titel u-1', isurgent: true, bijlagen });
  });

  it('gebruikt de kolom van een oudere tabel als de gewone er niet is', async () => {
    toegang.kolommen.updates = [...GEWOON, 'bijlagen_tonen', 'isUrgent'];
    await saveUpdatesData([update('u-1'), dringend('u-2')]);
    expect(rijen().map((r) => [r.id, r.title, r.category, r.isUrgent])).toEqual([['u-1', 'Titel u-1', 'veiligheid', false], ['u-2', 'Titel u-2', 'veiligheid', true]]);
    expect(await vlaggen()).toEqual({ 'u-1': false, 'u-2': true });
    expect(gewaarschuwd).toEqual([]);
  });

  it.each([
    ['zoals de repo ze beschrijft', [...GEWOON, 'bijlagen_tonen'], { bijlagen_tonen: true }],
    ['van voor het vinkje bij de bijlagen', GEWOON, {}],
  ])('bewaart in een tabel zonder kolom voor de vlag (%s) al de rest, schrijft een waarschuwing, en daarna leest niemand dat ze dringend is', async (_vorm, kolommen, extra) => {
    toegang.kolommen.updates = kolommen;
    await saveUpdatesData([dringend('u-1', { bijlagenTonen: true })]);
    expect(rijen()).toEqual([{ id: 'u-1', date: '1/6/2026', title: 'Titel u-1', category: 'veiligheid', content: 'Tekst u-1', ...extra }]);
    expect(await vlaggen()).toEqual({ 'u-1': false });
    expect(gewaarschuwd).toEqual([[expect.stringContaining('Update zelf is wel bewaard.'), expect.objectContaining({ code: 'PGRST204' })]]);
  });

  it('bewaart de update ook als alleen het schrijven van de vlag misloopt', async () => {
    toegang.rijen.updates = [{ id: 'u-oud' }];
    let keer = 0;
    toegang.faalt = (soort) => (soort === 'bewaar' && ++keer === 2 ? WEG : null);
    await saveUpdatesData([dringend('u-1')]);
    // Geen derde poging: dat gebeurt alleen als de kolom ontbreekt.
    expect(toegang.vragen.map(([soort]) => soort)).toEqual(['lees', 'bewaar', 'verwijder', 'bewaar']);
    expect(rijen().map((r) => [r.id, r.title, r.isurgent])).toEqual([['u-1', 'Titel u-1', undefined]]);
    expect(gewaarschuwd).toEqual([[expect.any(String), WEG]]);
  });

  it('verwijdert niets zolang de updates zelf niet bewaard zijn, en geeft de fout door', async () => {
    toegang.rijen.updates = [{ id: 'u-oud' }];
    toegang.faalt = (soort) => (soort === 'bewaar' ? WEG : null);
    await expect(saveUpdatesData([dringend('u-1')])).rejects.toMatchObject(WEG);
    expect(toegang.vragen).toEqual([['lees', 'updates'], ['bewaar', 'updates']]);
    expect(rijen()).toEqual([{ id: 'u-oud' }]);
  });

  it('haalt daarna alleen weg wat niet meer in de lijst staat, en meldt het als dat mislukt', async () => {
    toegang.rijen.updates = ['u-1', 'u-2', 'u-3'].map((id) => ({ id }));
    await saveUpdatesData([update('u-2')]);
    expect(rijen().map((r) => r.id)).toEqual(['u-2']);
    toegang.faalt = (soort) => (soort === 'verwijder' ? WEG : null);
    await expect(saveUpdatesData([dringend('u-4')])).rejects.toMatchObject(WEG);
    expect(await vlaggen()).toEqual({ 'u-2': false, 'u-4': false });
  });
});
