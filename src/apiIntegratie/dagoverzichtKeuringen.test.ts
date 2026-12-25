// @vitest-environment node
import { api, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const overzicht = async () => {
  const res = await api('GET', '/api/cron/error-digest', { headers: { Authorization: 'Bearer test-cron-secret' } });
  expect(res.status).toBe(200);
  return res.json;
};

beforeEach(() => {
  vi.setSystemTime(new Date('2026-06-14T22:30:00.000Z')); // Brussel, maandag 15 juni om 00.30 uur
  vi.stubEnv('ERROR_DIGEST_WEEKDAG', 'elke');
  vi.stubEnv('ERROR_DIGEST_MIN_COUNT', '');
  vi.stubEnv('ERROR_DIGEST_INTERVAL_MIN', '');
  vi.stubEnv('ERROR_DIGEST_BUDGET_MS', '');
  vi.stubEnv('ALERT_EMAIL', '');
  vi.spyOn(performance, 'now').mockReturnValue(100);
  mem.users = [
    { id: 'beheer', role: 'admin', email: 'beheer@example.test', isActive: true },
    { id: 'monteur', role: 'technieker', isActive: true },
    { id: 'planner', role: 'planner', isActive: true },
    { id: 'beide', role: 'chauffeur', ookTechnieker: true, isActive: true },
    { id: 'enkel', role: 'chauffeur', isActive: true },
    { id: 'ander', role: 'technieker', isActive: true },
    { id: 'afgemeld', role: 'admin', wantsSystemMail: false, email: 'uit@example.test', isActive: true },
    { id: 'oud', role: 'technieker', isActive: false },
    { id: 'weg', role: 'admin', isActive: false },
    { id: 'niet-actief', role: 'chauffeur', ookTechnieker: true, isActive: false },
  ];
  mem.loonRijen.vehicles = [
    { id: 'x', busnr: 'Test-X', kort_nr: 987, status: 'actief' },
    { id: 'y', busnr: 'Test-Y', kort_nr: null, status: 'actief' },
    { id: 'z', busnr: 'Test-Z', kort_nr: 988, status: 'uit_dienst' },
  ];
  mem.loonRijen.vehicle_expiries = [];
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const verval = (vehicle_id: string, valid_until: string, soort = 'keuring') => ({ vehicle_id, valid_until, soort });

describe('Keuringen in het dagelijkse overzicht', () => {
  it.each([
    [60, '2026-08-14', '14/08/2026'],
    [30, '2026-07-15', '15/07/2026'],
    [7, '2026-06-22', '22/06/2026'],
    [0, '2026-06-15', '15/06/2026'],
  ] as const)('waarschuwt bij %i dagen alle actieve techniekers en beheerders en opent Voertuigen', async (dagen, geldig, datum) => {
    mem.loonRijen.vehicle_expiries = [verval('x', geldig)];
    await overzicht();
    expect(mem.pushesSent).toHaveLength(1);
    const melding = mem.pushesSent[0];
    expect([...melding.userIds].sort()).toEqual(['afgemeld', 'ander', 'beheer', 'beide', 'monteur']);
    expect(melding.payload).toEqual({
      soort: 'techniek', url: '/?view=voertuigen',
      title: 'Bus 987: Keuring SBAT ' + (dagen === 0 ? 'verloopt vandaag' : 'verloopt over ' + dagen + ' dagen'),
      body: 'Geldig tot ' + datum + '. Plan de keuring of vervanging in.',
    });
    expect(mem.emailsSent.map(m => m.to)).toEqual([['beheer@example.test']]);
    expect(mem.emailsSent[0].text).toContain('Bus 987, Keuring SBAT ' +
      (dagen === 0 ? 'verloopt VANDAAG' : 'verloopt over ' + dagen + ' dagen') + ' (' + datum + ')');
  });

  it.each(['2026-06-14', '2026-06-16', '2026-06-21', '2026-06-23', '2026-07-14',
    '2026-07-16', '2026-08-13', '2026-08-15', '2026-09-13'])('stuurt voor %s geen voertuigmelding', async datum => {
    mem.loonRijen.vehicle_expiries = [verval('x', datum)];
    await overzicht();
    expect(mem.pushesSent).toEqual([]);
  });

  it('ordent de geldige regels van verlopen tot dag 60 en slaat verdwenen voertuigen en onbekende soorten over', async () => {
    mem.loonRijen.vehicle_expiries = [
      verval('x', '2026-08-14', 'brandblussers'), verval('x', '2026-08-15'), verval('y', '2026-06-15'),
      verval('z', '2026-06-15'), verval('onbekend', '2026-06-15'), verval('x', '2026-06-15', 'oud'),
      verval('y', '2026-06-12', 'brandblussers'), verval('y', '2026-06-16', 'tachograaf'),
      verval('x', '2026-06-19', 'tachograaf'),
    ];
    await overzicht();
    const tekst = mem.emailsSent[0].text;
    expect(tekst).toContain('Voertuigen (binnen 60 dagen)');
    expect(tekst?.split('\n').filter(r => r.startsWith('- '))).toEqual([
      '- Test-Y, Brandblussers is VERLOPEN sinds 12/06/2026 (3 dagen)',
      '- Test-Y, Keuring SBAT verloopt VANDAAG (15/06/2026)',
      '- Test-Y, Tachograaf en snelheidsbegrenzer verloopt over 1 dag (16/06/2026)',
      '- Bus 987, Tachograaf en snelheidsbegrenzer verloopt over 4 dagen (19/06/2026)',
      '- Bus 987, Brandblussers verloopt over 60 dagen (14/08/2026)',
    ]);
    expect(mem.pushesSent.map(p => p.payload.title)).toEqual([
      'Test-Y: Keuring SBAT verloopt vandaag', 'Bus 987: Brandblussers verloopt over 60 dagen',
    ]);
  });

  it('gebruikt bij een keuring die gisteren verliep de bestaande tekst met "1 dagen"', async () => {
    mem.loonRijen.vehicle_expiries = [verval('x', '2026-06-14')];
    await overzicht();
    expect(mem.emailsSent[0].text).toContain('Bus 987, Keuring SBAT is VERLOPEN sinds 14/06/2026 (1 dagen)');
    expect(mem.pushesSent).toEqual([]);
  });

  it('laat een lege rubriek weg bij een voertuig uit dienst en een onleesbare datum', async () => {
    mem.loonRijen.vehicle_expiries = [verval('z', '2026-06-22'), verval('x', 'geen datum')];
    await overzicht();
    expect(mem.pushesSent).toEqual([]);
    expect(mem.emailsSent[0].text).not.toContain('Voertuigen (binnen 60 dagen)');
  });

  it.each([
    ['42P01', false], ['PGRST205', false], ['XX000', true],
  ] as const)('gaat na leesfout %s door met de andere rubrieken en logt alleen een echte fout', async (code, loggen) => {
    const techniek = await import('../../api/_lib/techniekStorage.js');
    vi.spyOn(techniek, 'getVehicleExpiries').mockRejectedValueOnce({ code, message: 'Proeffout' });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mem.clientErrors = [{ source: 'test', message: 'Losse melding', createdAt: '2026-06-14T22:20:00.000Z' }];
    const antwoord = await overzicht();
    const regels = log.mock.calls.filter(([tekst]) => !String(tekst).includes('[traag]'));
    expect(regels).toEqual(loggen ? [['[error-digest] voertuig-vervaldata-sectie mislukt:', 'Proeffout']] : []);
    expect(antwoord.alerted).toBe(true);
    expect(mem.emailsSent[0].text).toContain('1× [test] Losse melding');
    expect(mem.emailsSent[0].text).not.toContain('Voertuigen (binnen 60 dagen)');
    expect(mem.pushesSent).toEqual([]);
  });
});
