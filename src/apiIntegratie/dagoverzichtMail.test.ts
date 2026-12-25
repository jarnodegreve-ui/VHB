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

const fout = (message: string, source = 'scherm') => ({
  message, source, userId: 'test-toestel', createdAt: '2026-06-14T22:20:00.000Z',
});
const regels = () => mem.emailsSent[0].text?.split('\n').filter(r => r.startsWith('- '));

describe('Het dagelijkse overzicht per mail', () => {
  it('telt ruis en genegeerde fouten niet mee voor de drempel en schrijft dat bij de uitvoering', async () => {
    vi.stubEnv('ERROR_DIGEST_MIN_COUNT', '2');
    vi.stubEnv('ERROR_DIGEST_INTERVAL_MIN', '35');
    mem.clientErrorStatus = [{ fingerprint: 'proef', status: 'genegeerd' }];
    mem.clientErrors = [
      fout('Voorbeeld'), fout('Je sessie is verlopen.'), { ...fout('Overslaan'), fingerprint: 'proef' },
    ];
    expect(await overzicht()).toEqual({ success: true, count: 1, ignored: 2, alerted: false });
    expect(mem.emailsSent).toEqual([]);
    expect(mem.hartslagen.filter(h => h.naam === 'error-digest').at(-1)?.details)
      .toBe('Onder de drempel (1 meldingen + 2 genegeerd als ruis in 35 min).');
  });

  it('stuurt vanaf de drempel, ook met maar één soort en precies op de grens van het venster', async () => {
    vi.stubEnv('ERROR_DIGEST_MIN_COUNT', '2');
    vi.stubEnv('ERROR_DIGEST_INTERVAL_MIN', '35');
    mem.clientErrors = [
      { ...fout('Te oud'), createdAt: '2026-06-14T21:54:59.999Z' },
      { ...fout('Melding'), createdAt: '2026-06-14T21:55:00.000Z', url: '/eerste' },
      { ...fout('Melding'), url: '/tweede' },
    ];
    expect(await overzicht()).toMatchObject({ success: true, count: 2, alerted: true, recipients: 1 });
    expect(mem.emailsSent[0].text).toContain('Meldingen, 1 soort');
    expect(regels()).toEqual(['- 2× [scherm] Melding (/eerste)']);
  });

  it('slaat de mail over als niemand hem ontvangt', async () => {
    mem.users = [
      { id: 'planner', role: 'planner', email: 'planner@example.test' },
      { id: 'uit', role: 'admin', isActive: false, email: 'uit@example.test' },
      { id: 'leeg', role: 'admin', email: '' },
      { id: 'afgemeld', role: 'admin', wantsSystemMail: false, email: 'nee@example.test' },
    ];
    mem.clientErrors = [fout('A'), fout('B')];
    expect(await overzicht()).toEqual({ success: true, count: 2, alerted: false, reason: 'geen ontvangers' });
    expect(mem.emailsSent).toEqual([]);
  });

  it('houdt dezelfde tekst uit twee bronnen apart, groepeert per bron en tekst en sorteert op aantal', async () => {
    mem.clientErrors = [
      fout('Andere tekst', 'venster'), fout('Gelijk', 'scherm'), fout('Gelijk', 'venster'),
      fout('Gelijk', 'scherm'), fout('Gelijk', 'venster'), fout('Gelijk', 'venster'), fout('Zonder bron', ''),
    ];
    await overzicht();
    expect(mem.emailsSent[0].subject).toBe('Dagoverzicht portaal: 7 meldingen, 1 toestel');
    expect(mem.emailsSent[0].text).toContain('Meldingen, 4 soorten');
    expect(regels()).toEqual([
      '- 3× [venster] Gelijk', '- 2× [scherm] Gelijk', '- 1× [venster] Andere tekst', '- 1× [onbekend] Zonder bron',
    ]);
  });

  it.each([15, 17])('vermeldt bij %i soorten de vijftien grootste en alleen voor het overschot een extra regel', async aantal => {
    mem.clientErrors = Array.from({ length: aantal }, (_, i) =>
      Array.from({ length: i + 1 }, () => fout('Proef ' + (i + 1)))).flat();
    await overzicht();
    expect(mem.emailsSent[0].text).toContain('Meldingen, ' + aantal + ' soorten');
    const verwacht = Array.from({ length: 15 }, (_, i) => '- ' + (aantal - i) + '× [scherm] Proef ' + (aantal - i));
    if (aantal === 17) verwacht.push('- …en nog 2 andere foutsoorten.');
    expect(regels()).toEqual(verwacht);
  });

  it('waarschuwt bij tijdgebrek voor de gemiste meldingen van documenten en voertuigen', async () => {
    vi.stubEnv('ERROR_DIGEST_BUDGET_MS', '500');
    // De klok springt precies tot de grens na het lezen van de fouten.
    const opslag = await import('../../api/_lib/storage.js');
    vi.spyOn(opslag, 'getClientErrorsSince').mockImplementationOnce(async () => {
      vi.mocked(performance.now).mockReturnValue(600);
      return [];
    });
    const res = await overzicht();
    expect(res.afgekapt).toEqual(['documenten', 'voertuigen', 'openstaande diensten']);
    const tekst = mem.emailsSent[0].text;
    expect(tekst).toContain('Niet verzameld (tijd op)');
    for (const naam of ['documenten', 'voertuigen']) {
      expect(tekst).toContain(naam + ': overgeslagen, het overzicht had geen tijd meer; de mijlpaalmeldingen (push) van vandaag zijn daardoor niet verstuurd, kijk het scherm na.');
    }
    expect(tekst).toContain('openstaande diensten: overgeslagen, het overzicht had geen tijd meer; de volgende keer opnieuw.');
    expect(mem.hartslagen.filter(h => h.naam === 'error-digest').at(-1)?.details)
      .toContain('afgekapt: documenten, voertuigen, openstaande diensten');
  });
});
