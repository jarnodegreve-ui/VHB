// @vitest-environment node
import { api, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * De volgorde bij verlof en ziekte. Zijn er twee redenen om te weigeren, dan
 * krijgt men altijd dezelfde te lezen. En wat er na het bewaren volgt, gebeurt
 * in één vaste volgorde, voor het antwoord vertrekt.
 */
const opslag = () => import('../../api/_lib/storage.js');
const AFGEHANDELD = 'Deze verlofaanvraag is al afgehandeld en kan niet meer van status veranderen.';
const nieuw = (velden: Record<string, unknown> = {}) => ({
  id: 'n-1', userId: '3', startDate: '2026-09-01', endDate: '2026-09-02', type: 'betaald_verlof', status: 'pending', comment: '', ...velden,
});
const foutieveDatum = { startDate: '2026-02-31' };

beforeEach(() => {
  mem.leave.push({ id: 'l-weg', userId: '4', startDate: '2026-07-20', endDate: '2026-07-21', type: 'betaald_verlof', status: 'rejected', comment: '', createdAt: '2026-06-02T08:00:00Z', decidedAt: '2026-06-03T08:00:00Z' });
});
afterEach(() => { vi.restoreAllMocks(); });

/** Weigert met precies deze reden, na zoveel lezingen van het verlof, en laat alles zoals het was. */
const geweigerd = async (verzoek: () => ReturnType<typeof api>, status: number, error: string, lezingen: number) => {
  const voor = structuredClone(mem.leave);
  const bewaar = vi.spyOn(await opslag(), 'saveLeaveData');
  const res = await verzoek();
  expect([res.status, res.json]).toEqual([status, { error }]);
  expect(mem.leaveFilters).toHaveLength(lezingen);
  expect(bewaar).not.toHaveBeenCalled();
  expect(mem.leave).toEqual(voor);
  expect(mem.activity).toEqual([]);
};

describe('twee redenen om een lijst te weigeren', () => {
  const heropend = () => ({ ...mem.leave.find((r) => r.id === 'l-weg'), status: 'approved' });
  const rest = () => mem.leave.filter((r) => r.id !== 'l-weg');
  const lijst = (token: string, body: unknown) => () => api('POST', '/api/leave', { token, body });
  // De eerste lezing is die van het laden, de tweede die van het bewaren.
  const LEZINGEN = 2;

  it.each([
    { wat: 'een nummer met een spatie gaat voor op een heropende aanvraag', velden: { id: 'n 1' }, status: 400, error: 'Ongeldig aanvraag-id.' },
    { wat: 'een heropende aanvraag gaat voor op een foute datum', velden: foutieveDatum, status: 409, error: AFGEHANDELD },
    { wat: 'een heropende aanvraag gaat voor op een onbekende soort', velden: { type: 'vakantie' }, status: 409, error: AFGEHANDELD },
  ])('$wat, waar ze ook staan', async ({ velden, status, error }) => {
    await geweigerd(lijst('tok-planner', [...rest(), nieuw(velden), heropend()]), status, error, LEZINGEN);
    mem.leaveFilters = [];
    await geweigerd(lijst('tok-planner', [heropend(), nieuw(velden), ...rest()]), status, error, LEZINGEN);
  });

  it.each([
    { wat: 'een te lange toelichting gaat voor op een foute datum', velden: { ...foutieveDatum, comment: 'x'.repeat(1001) }, error: 'De toelichting is te lang (maximaal 1000 tekens).' },
    { wat: 'een foute datum gaat voor op een onbekende soort', velden: { ...foutieveDatum, type: 'vakantie' }, error: 'Ongeldige datum in de aanvraag.' },
    { wat: 'een te late einddatum gaat voor op een start in het verleden', velden: { startDate: '2026-06-01', endDate: '2028-01-01' }, error: 'Verlof aanvragen kan tot en met 31/12/2027.' },
  ])('$wat', async ({ velden, error }) => {
    await geweigerd(lijst('tok-a', [...mem.leave.filter((r) => r.userId === '3'), nieuw(velden)]), 400, error, LEZINGEN);
  });

  it.each([
    { wat: 'een aanvraag voor een ander', velden: { ...foutieveDatum, userId: '4' }, status: 403, error: 'Niet toegestaan: je kan alleen voor jezelf verlof aanvragen.' },
    { wat: 'een aanvraag die al goedgekeurd binnenkomt', velden: { ...foutieveDatum, type: 'ziekte', status: 'approved' }, status: 403, error: "Niet toegestaan: nieuwe verlofaanvragen starten als 'pending'." },
    { wat: 'een ziekmelding', velden: { ...foutieveDatum, type: 'ziekte' }, status: 403, error: 'Ziek melden gaat via de planning, niet via een verlofaanvraag.' },
  ])('bij een chauffeur gaat $wat voor op een foute datum', async ({ velden, status, error }) => {
    await geweigerd(lijst('tok-a', [...mem.leave.filter((r) => r.userId === '3'), nieuw(velden)]), status, error, LEZINGEN);
  });

  it('meer dan vijf aanvragen gaat voor op een foute datum in de eerste', async () => {
    const zes = Array.from({ length: 6 }, (_, i) => nieuw({ id: `n-${i}`, ...(i === 0 ? foutieveDatum : {}) }));
    await geweigerd(lijst('tok-a', [...mem.leave.filter((r) => r.userId === '3'), ...zes]), 400, 'Je kan hoogstens 5 verlofaanvragen tegelijk indienen.', LEZINGEN);
  });
});

describe('twee redenen om een ziekmelding te weigeren', () => {
  const ziek = (body: unknown) => () => api('POST', '/api/leave/sick-report', { token: 'tok-planner', body });
  it.each([
    { wat: 'geen chauffeur gaat voor op een foute datum', body: foutieveDatum, error: 'Kies de chauffeur die ziek is.' },
    { wat: 'een foute startdatum gaat voor op een foute einddatum', body: { userId: '3', ...foutieveDatum, endDate: 'morgen' }, error: 'Ongeldige startdatum.' },
    { wat: 'een foute datum gaat voor op een onbekende persoon', body: { userId: '99', ...foutieveDatum }, error: 'Ongeldige startdatum.' },
  ])('$wat, zonder het verlof te lezen', async ({ body, error }) => {
    await geweigerd(ziek(body), 400, error, 0);
  });
});

describe('na het bewaren', () => {
  /** Schrijft elke stap op zodra ze klaar is. Elke stap duurt even: wacht het adres er niet op, dan staat het antwoord ervoor. */
  const volg = async (ziekmails: number) => {
    const stappen: string[] = [];
    const [laag, push, mail] = [await opslag(), await import('../../api/_lib/push.js'), await import('../../api/_lib/email.js')];
    const traag = () => new Promise((klaar) => { setTimeout(klaar, 25); });
    const { saveLeaveData, logActivity, getPlanningData } = laag;
    const { sendPushToUsers } = push;
    vi.spyOn(laag, 'saveLeaveData').mockImplementation(async (...a) => { await saveLeaveData(...a); stappen.push('bewaard'); });
    vi.spyOn(laag, 'logActivity').mockImplementation(async (...a) => { await traag(); await logActivity(...a); stappen.push(`logboek: ${a[2]}`); });
    vi.spyOn(laag, 'getPlanningData').mockImplementation(async (...a) => { const rijen = await getPlanningData(...a); stappen.push('diensten gelezen'); return rijen; });
    vi.spyOn(push, 'sendPushToUsers').mockImplementation(async (...a) => { await traag(); await sendPushToUsers(...a); stappen.push(`melding aan ${a[0].join(', ')}`); });
    const verzonden = async (m: { to: string | string[] }) => { await traag(); stappen.push(`mail aan ${m.to}`); return { ok: true, mocked: true } as any; };
    if (!ziekmails) vi.mocked(mail.sendLeaveDecisionEmail).mockImplementationOnce(verzonden);
    for (let i = 0; i < ziekmails; i++) vi.mocked(mail.sendEmail).mockImplementationOnce(verzonden);
    return stappen;
  };

  it('eerst wat verdween, dan elk record in de volgorde van de lijst', async () => {
    const ziekte = { userId: '4', type: 'ziekte', status: 'approved', comment: '', createdAt: '2026-06-02T08:00:00Z' };
    mem.leave.push({ ...ziekte, id: 'z-1', startDate: '2026-06-10', endDate: '2026-06-12' }, { ...ziekte, id: 'z-2', startDate: '2026-06-14', endDate: '2026-06-16' });
    const van = (id: string, velden: Record<string, unknown> = {}) => ({ ...mem.leave.find((r) => r.id === id), ...velden });
    const body = [nieuw({ status: 'approved' }), van('z-2', { endDate: '2026-06-18' }), van('l-a2'), van('l-weg'), van('l-a1', { status: 'approved' })];
    const stappen = await volg(0);
    const res = await api('POST', '/api/leave', { token: 'tok-planner', body });
    stappen.push(`antwoord ${res.status}`);
    expect(stappen).toEqual([
      'bewaard', 'logboek: Verlof ingetrokken', 'logboek: Ziekmelding verwijderd', 'logboek: Verlof geregistreerd', 'logboek: Ziekmelding aangepast',
      'logboek: Verlof goedgekeurd', 'mail aan a@vhb.be', 'melding aan 3', 'antwoord 200',
    ]);
    expect(res.headers.get('x-collection-revision')).toBe((await import('../../api/_lib/collectie.js')).revisionOf(mem.leave));
  });

  it('bij een ziekmelding: het logboek, de diensten, de melding en dan elke mail', async () => {
    mem.users.push({ id: '5', name: 'Tweede admin', email: 'admin2@vhb.be', role: 'admin', isActive: true });
    const stappen = await volg(2);
    const res = await api('POST', '/api/leave/sick-report', { token: 'tok-planner', body: { userId: '3', startDate: '2026-07-01', endDate: '2026-07-08' } });
    stappen.push(`antwoord ${res.status}`);
    expect(stappen).toEqual(['bewaard', 'logboek: Ziekmelding', 'diensten gelezen', 'melding aan 1, 5', 'mail aan admin@vhb.be', 'mail aan admin2@vhb.be', 'antwoord 200']);
  });
});
