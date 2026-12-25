// @vitest-environment node
import { api, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const overzicht = async () => {
  const res = await api('GET', '/api/cron/error-digest', { headers: { Authorization: 'Bearer test-cron-secret' } });
  expect(res.status).toBe(200);
  return res.json;
};

beforeEach(async () => {
  vi.setSystemTime(new Date('2026-06-14T22:30:00.000Z')); // Brussel, maandag 15 juni om 00.30 uur
  vi.stubEnv('ERROR_DIGEST_WEEKDAG', 'elke');
  vi.stubEnv('ERROR_DIGEST_MIN_COUNT', '');
  vi.stubEnv('ERROR_DIGEST_INTERVAL_MIN', '');
  vi.stubEnv('ERROR_DIGEST_BUDGET_MS', '');
  vi.stubEnv('ALERT_EMAIL', '');
  vi.spyOn(performance, 'now').mockReturnValue(100);
  const techniek = await import('../../api/_lib/techniekStorage.js');
  vi.spyOn(techniek, 'getVehicles').mockResolvedValue([]);
  vi.spyOn(techniek, 'getVehicleExpiries').mockResolvedValue([]);
  mem.users = [{ id: 'beheer', role: 'admin', name: 'Beheer Proef', email: 'beheer@example.test', isActive: true }];
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const attest = (userId: string, validUntil: string, soort = 'code95') => ({ userId, validUntil, soort });
const chauffeur = (id: string, email = id + '@example.test') => ({
  id, name: 'Test ' + id, role: 'chauffeur', email, isActive: true,
});
// De herinnering gebruikt intern een eigen verwijzing naar sendEmail. Vang haar
// daarom al aan de ingang op. Bouw onderwerp en tekst met de echte mailbouwer.
const vangHerinneringen = async () => {
  const mail = await import('../../api/_lib/email.js');
  return vi.spyOn(mail, 'sendExpiryReminderEmail').mockResolvedValue({ ok: true, mocked: true });
};

describe('Attesten in het dagelijkse overzicht', () => {
  it.each([
    [90, '2026-09-13', '13/09/2026', 'Tijdig regelen'],
    [30, '2026-07-15', '15/07/2026', 'Tijdig regelen'],
    [7, '2026-06-22', '22/06/2026', 'Dringend'],
    [0, '2026-06-15', '15/06/2026', 'Dringend'],
  ] as const)('stuurt de eigen melding en mail bij %i dagen te gaan', async (dagen, geldig, datum, status) => {
    const mail = await vangHerinneringen();
    mem.users.push(chauffeur('Vos', '  vos@example.test  '), chauffeur('Kat'));
    mem.userExpiries = [attest('Vos', geldig, 'medische_schifting')];
    await overzicht();
    const wanneer = dagen === 0 ? 'verloopt vandaag' : 'verloopt over ' + dagen + ' dagen';
    expect(mem.pushesSent).toEqual([{
      userIds: ['Vos'], payload: {
        title: 'Medische schifting ' + wanneer, soort: 'systeem', url: '/?view=documenten',
        body: 'Je medische schifting is geldig tot ' + datum + '. Regel tijdig de vernieuwing en geef het door aan de planning.',
      },
    }]);
    expect(mail.mock.calls).toEqual([[{
      to: 'vos@example.test', name: 'Test Vos', soortLabel: 'Medische schifting', validUntil: geldig, dagen,
    }]]);
    const { bouwVervaldatumMail } = await import('../../api/_lib/email.js');
    const inhoud = bouwVervaldatumMail(mail.mock.calls[0][0]);
    expect(inhoud.onderwerp).toBe('Herinnering: je medische schifting ' + wanneer);
    for (const tekst of ['Hallo Test Vos,', 'Status: ' + status, 'Document: Medische schifting', 'Geldig tot: ' + datum,
      'Regel de vernieuwing tijdig en geef de nieuwe datum door aan de planning']) {
      expect(inhoud.text).toContain(tekst);
    }
    expect(inhoud.html).toContain('Hallo Test Vos,');
    expect(inhoud.html).toContain(datum);
  });

  it('slaat de dagen vlak naast de mijlpalen over voor zowel push als persoonlijke mail', async () => {
    const mail = await vangHerinneringen();
    const datums = ['2026-06-14', '2026-06-16', '2026-06-21', '2026-06-23', '2026-07-14',
      '2026-07-16', '2026-08-14', '2026-09-12', '2026-09-14'];
    mem.users.push(...datums.map(d => chauffeur(d)));
    mem.userExpiries = datums.map(d => attest(d, d));
    await overzicht();
    expect(mem.pushesSent).toEqual([]);
    expect(mail).not.toHaveBeenCalled();
  });

  it('meldt aan beheer alle actieve, bewaakte documenten tot en met dag 60 in volgorde van verval', async () => {
    const mail = await vangHerinneringen();
    mem.users.push(chauffeur('Vos'), chauffeur('Kat'), chauffeur('Mus'), chauffeur('Uil'),
      { ...chauffeur('Uit'), isActive: false });
    mem.userExpiries = [
      attest('Mus', '2026-08-14'), attest('Mus', '2026-08-15', 'medische_schifting'),
      attest('Kat', '2026-06-17'), attest('Vos', '2026-06-15', 'medische_schifting'),
      attest('Uit', '2026-06-15'), attest('Onbekend', '2026-06-15'), attest('Kat', '2026-06-15', 'rijbewijs'),
      attest('Vos', '2026-06-11'), attest('Kat', '2026-06-16', 'medische_schifting'), attest('Uil', 'geen datum'),
    ];
    await overzicht();
    expect(mail).toHaveBeenCalledTimes(1);
    expect(mem.pushesSent.map(p => p.userIds)).toEqual([['Vos']]);
    expect(mem.emailsSent).toHaveLength(1);
    const digest = mem.emailsSent[0];
    expect(digest.to).toEqual(['beheer@example.test']);
    expect(digest.text).toContain('Documenten (binnen 60 dagen)');
    expect(digest.text?.split('\n').filter(r => r.startsWith('- '))).toEqual([
      '- Test Vos, Code 95 is VERLOPEN sinds 11/06/2026 (4 dagen)',
      '- Test Vos, Medische schifting verloopt VANDAAG (15/06/2026)',
      '- Test Kat, Medische schifting verloopt over 1 dag (16/06/2026)',
      '- Test Kat, Code 95 verloopt over 2 dagen (17/06/2026)',
      '- Test Mus, Code 95 verloopt over 60 dagen (14/08/2026)',
    ]);
  });

  it('gebruikt bij een attest dat gisteren verliep de bestaande tekst met "1 dagen"', async () => {
    const mail = await vangHerinneringen();
    mem.users.push(chauffeur('Vos'));
    mem.userExpiries = [attest('Vos', '2026-06-14')];
    await overzicht();
    expect(mem.emailsSent[0].text).toContain('Test Vos, Code 95 is VERLOPEN sinds 14/06/2026 (1 dagen)');
    expect(mail).not.toHaveBeenCalled();
    expect(mem.pushesSent).toEqual([]);
  });

  it('stuurt ook zonder bruikbaar e-mailadres een melding, zelfs als de drempel het overzicht tegenhoudt', async () => {
    const mail = await vangHerinneringen();
    vi.stubEnv('ERROR_DIGEST_MIN_COUNT', '2');
    mem.users.push(chauffeur('Vos', '   '), chauffeur('Kat'));
    mem.userExpiries = [attest('Vos', '2026-06-15'), attest('Kat', '2026-06-22')];
    await overzicht();
    expect(mem.pushesSent.map(p => p.userIds)).toEqual([['Vos'], ['Kat']]);
    expect(mail.mock.calls.map(([ctx]) => ctx.to)).toEqual(['Kat@example.test']);
    expect(mem.emailsSent).toEqual([]);
  });

  it('gaat na één mislukte herinnering door met de volgende en stuurt ook het overzicht', async () => {
    const mail = await vangHerinneringen();
    mail.mockRejectedValueOnce(new Error('Proefmelding'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mem.users.push(chauffeur('Vos'), chauffeur('Kat'));
    mem.userExpiries = [attest('Kat', '2026-07-15'), attest('Vos', '2026-06-22')];
    await overzicht();
    expect(mail.mock.calls.map(([ctx]) => [ctx.to, ctx.dagen])).toEqual([['Vos@example.test', 7], ['Kat@example.test', 30]]);
    expect(log).toHaveBeenCalledWith('[error-digest] vervaldata-mail mislukt:', 'Proefmelding');
    expect(mem.pushesSent.map(p => p.userIds)).toEqual([['Vos'], ['Kat']]);
    expect(mem.emailsSent[0].text).toContain('Test Vos, Code 95 verloopt over 7 dagen');
    expect(mem.emailsSent[0].text).toContain('Test Kat, Code 95 verloopt over 30 dagen');
  });
});
