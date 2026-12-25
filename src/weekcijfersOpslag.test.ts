// @vitest-environment node
/**
 * Wat de cijfers van het weekoverzicht aan de database vragen (28C), met de
 * echte opslag op tabellen in het geheugen: wie er sinds een moment actief was,
 * en welke dienstwissels er in een periode doorgevoerd zijn. Hoe die cijfers in
 * de mail staan, staat in apiIntegratie/weekcijfers.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leegToegang, toegang } from './apiIntegratie/toegangDatabase';
import { getAanwezigheid, getSwapExecutions } from '../api/_lib/storage.js';
import { weekcijfers } from '../api/_lib/weekcijfers.js';

vi.mock('../api/_lib/db.js', async () => ({ db: (await import('./apiIntegratie/toegangDatabase')).toegangDb, supabase: null, supabaseAdmin: null }));

// Zoals de database een tijdstip teruggeeft: anders geschreven dan de grens die het portaal meestuurt.
const GRENS = '2026-06-08T10:00:00.000Z';
const OP_DE_GRENS = '2026-06-08T10:00:00+00:00';
const NET_ERVOOR = '2026-06-08T09:59:59.999+00:00';
const LATER = '2026-06-12T08:00:00+00:00';
const NU = '2026-06-15T10:00:00.000Z';
const minuten = (n: number) => new Date(Date.parse(GRENS) + n * 60_000).toISOString();
const WEG = { code: '08006', message: 'verbinding weg' };

beforeEach(() => { leegToegang(); });
afterEach(() => { vi.useRealTimers(); });

describe('wie er sinds een moment actief was', () => {
  const sessie = (user_id: string, last_seen_at: string, extra: Record<string, unknown> = {}) => ({ user_id, role: 'chauffeur', started_at: last_seen_at, last_seen_at, ...extra });

  it('telt het laatste teken van leven, niet het begin, met de grens erbij, en geeft het jongste eerst', async () => {
    toegang.rijen.user_presence = [
      sessie('net-ervoor', NET_ERVOOR), sessie('op-de-grens', OP_DE_GRENS), sessie('nog-bezig', LATER, { started_at: '2026-06-01T00:00:00+00:00' }), sessie('tussenin', '2026-06-10T08:00:00+00:00'),
    ];
    expect((await getAanwezigheid(GRENS)).map((s) => s.userId)).toEqual(['nog-bezig', 'tussenin', 'op-de-grens']);
  });

  it('zet elke kolom om, met en zonder de plaats van aanmelden', async () => {
    toegang.rijen.user_presence = [
      sessie('3', LATER, { id: 's-1', started_at: OP_DE_GRENS, land: 'BE', regio: 'VOV', stad: 'Gent' }),
      sessie('4', OP_DE_GRENS, { role: null, land: null, regio: null, stad: ' ' }),
    ];
    expect(await getAanwezigheid(GRENS)).toStrictEqual([
      { userId: '3', rol: 'chauffeur', van: OP_DE_GRENS, tot: LATER, land: 'BE', regio: 'VOV', stad: 'Gent', locatieBekend: true },
      { userId: '4', rol: null, van: OP_DE_GRENS, tot: OP_DE_GRENS, land: null, regio: null, stad: null, locatieBekend: true },
    ]);
    toegang.rijen.user_presence = [sessie('5', LATER)];
    expect(await getAanwezigheid(GRENS)).toEqual([expect.objectContaining({ userId: '5', land: null, locatieBekend: false })]);
  });

  it('leest voorbij de eerste duizend, tot hoogstens vijfduizend, en houdt dan de jongste', async () => {
    toegang.rijen.user_presence = Array.from({ length: 5100 }, (_, i) => sessie(String(i), minuten(i)));
    const alles = await getAanwezigheid(GRENS);
    expect(alles).toHaveLength(5000);
    expect([alles[0].userId, alles[1000].userId, alles[4999].userId]).toEqual(['5099', '4099', '100']);
    expect((await getAanwezigheid(GRENS, 1500)).map((s) => s.userId)).toEqual(alles.slice(0, 1500).map((s) => s.userId));
  });

  it('geeft een fout door, want een lege lijst zou zeggen dat niemand actief was', async () => {
    toegang.faalt = () => WEG;
    await expect(getAanwezigheid(GRENS)).rejects.toMatchObject(WEG);
  });
});

const ACTIES = ['Dienstruil goedgekeurd', 'Diensten handmatig gewisseld', 'Dienst handmatig overgezet'];
const logregel = (id: string, created_at: string, extra: Record<string, unknown> = {}) => ({
  id, created_at, actor_name: 'Pieter Planner', actor_role: 'planner', category: 'planning', action: ACTIES[0], details: 'Ruil doorgevoerd', entity_type: 'swap', entity_id: 'r-1', ...extra,
});

describe('welke dienstwissels er doorgevoerd zijn', () => {
  const lees = () => getSwapExecutions(GRENS, NU, ACTIES);

  it('neemt alleen de gevraagde acties op een ruil, van de eerste grens tot net voor de tweede, de oudste eerst', async () => {
    toegang.rijen.activity_log = [
      logregel('laatste', '2026-06-15T09:59:59.999+00:00'), logregel('op het einde', '2026-06-15T10:00:00+00:00'), logregel('op de grens', OP_DE_GRENS), logregel('te vroeg', NET_ERVOOR),
      logregel('wissel', LATER, { action: ACTIES[1] }), logregel('overgezet', '2026-06-13T08:00:00+00:00', { action: ACTIES[2] }),
      logregel('andere actie', LATER, { action: 'Dienstruil geweigerd' }), logregel('ander onderwerp', LATER, { entity_type: 'leave' }), logregel('zonder onderwerp', LATER, { entity_type: null }),
    ];
    expect((await lees()).map((r) => r.id)).toEqual(['op de grens', 'wissel', 'overgezet', 'laatste']);
  });

  it('zet elke kolom om', async () => {
    toegang.rijen.activity_log = [logregel('l-1', LATER)];
    expect(await lees()).toStrictEqual([{
      id: 'l-1', createdAt: LATER, actorName: 'Pieter Planner', actorRole: 'planner', category: 'planning', action: ACTIES[0], details: 'Ruil doorgevoerd', entityType: 'swap', entityId: 'r-1',
    }]);
  });

  it('leest voorbij de eerste duizend, tot hoogstens vijfduizend', async () => {
    toegang.rijen.activity_log = Array.from({ length: 5100 }, (_, i) => logregel(String(i), minuten(i)));
    const alles = await getSwapExecutions(GRENS, '2027-01-01T00:00:00.000Z', ACTIES);
    expect(alles).toHaveLength(5000);
    expect([alles[0].id, alles[1000].id, alles[4999].id]).toEqual(['0', '1000', '4999']);
  });

  it('geeft een fout door', async () => {
    toegang.faalt = () => WEG;
    await expect(lees()).rejects.toMatchObject(WEG);
  });
});

describe('de cijfers van het weekoverzicht op die tabellen', () => {
  const ruil = (id: string, extra: Record<string, unknown>) => ({ id, shiftid: 'sh-1', requesterid: '3', targetdriverid: '4', reason: '', createdat: '2026-04-01T08:00:00+00:00', status: 'pending', ...extra });

  it('telt bij open ook een overname die nog wacht, op de collega of op de planning', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NU));
    toegang.rijen.user_presence = [{ user_id: '3', last_seen_at: LATER }, { user_id: '3', last_seen_at: OP_DE_GRENS }, { user_id: '4', last_seen_at: NET_ERVOOR }];
    toegang.rijen.activity_log = [logregel('l-1', LATER), logregel('l-2', LATER, { action: ACTIES[1] }), logregel('l-3', NET_ERVOOR)];
    toegang.rijen.swaps = [
      ruil('ruil', {}), ruil('overname', { swap_type: 'overname' }), ruil('aanvaarde overname', { swap_type: 'overname', status: 'accepted' }),
      ...['approved', 'rejected', 'completed', 'cancelled'].map((status) => ruil(`overname ${status}`, { swap_type: 'overname', status })),
    ];
    expect(await weekcijfers()).toEqual([
      { label: 'Actieve gebruikers', waarde: '1' }, { label: 'Verlof', waarde: '0 nieuw, 0 beslist, 0 open' }, { label: 'Dienstruil', waarde: '0 nieuw, 2 uitgevoerd, 3 open' },
    ]);
  });
});
