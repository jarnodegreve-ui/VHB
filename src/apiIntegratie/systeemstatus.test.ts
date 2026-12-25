// @vitest-environment node
import { api, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Systeemstatus (28C): wat een beheerder ziet over de database en de
 * mailinstellingen, zonder wachtwoord of sleutel, en de testmail, die alleen naar de
 * vrager zelf gaat. Er vertrekt hier nooit een echte mail: het harnas vangt
 * `sendEmail` op, en wie daar omheen gaat vindt geen mailprogramma.
 */
vi.mock('nodemailer', () => ({ default: { createTransport: () => { throw new Error('Hier vertrekt geen mail.'); } } }));

const TABELLEN = ['users', 'planning', 'diversions', 'services'];
const verstuurd = async () => vi.mocked((await import('../../api/_lib/email.js')).sendEmail);
const zetMail = (instellingen: Record<string, string | undefined>) => {
  for (const naam of ['SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'SMTP_HOST', 'MAIL_FROM', 'MAIL_FROM_NAME', 'MAIL_REPLY_TO']) vi.stubEnv(naam, instellingen[naam]);
};
const POST = { SMTP_USER: 'aanmeldnaam-post', SMTP_PASS: 'wachtwoord-post' };

beforeEach(async () => {
  zetMail({});
  (await verstuurd()).mockClear();
  mem.users.push({ id: '5', name: 'Technieker T', email: 'tech@vhb.be', role: 'technieker', isActive: true });
  mem.devices.push({ ...mem.devices[0], userId: '5' });
  for (const tabel of TABELLEN) mem.loonRijen[tabel] = [{ id: 'rij-1', name: 'Iemand uit de tabel' }];
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const NIET_VOOR = [['tok-planner', 403], ['tok-tech', 403], ['tok-a', 403], [undefined, 401]] as const;

describe('GET /api/health/details', () => {
  const details = async () => { const res = await api('GET', '/api/health/details', { token: 'tok-admin' }); expect(res.status).toBe(200); return res.json; };

  it('is alleen voor een beheerder', async () => {
    for (const [token, status] of NIET_VOOR) expect((await api('GET', '/api/health/details', { token })).status, String(token)).toBe(status);
  });

  it('zegt per tabel dat ze te lezen is, zonder er een rij uit te halen', async () => {
    const db = (await import('../../api/_lib/db.js')).db as any;
    const gewoon = db.from;
    const gevraagd: unknown[][] = [];
    vi.spyOn(db, 'from').mockImplementation((tabel: any) => {
      const vraag = gewoon(tabel);
      const { limit } = vraag;
      vraag.limit = (n: number) => { gevraagd.push([tabel, n]); return limit(n); };
      return vraag;
    });
    expect(await details()).toStrictEqual({
      status: 'ok', supabase: 'configured', tables: { users: 'OK', planning: 'OK', diversions: 'OK', services: 'OK' },
      smtp: { status: 'not configured', from: null, host: null }, env: 'production', time: '2026-06-15T10:00:00.000Z',
    });
    expect(gevraagd).toEqual(TABELLEN.map((tabel) => [tabel, 0]));
  });

  it.each(TABELLEN)('zegt bij %s wat er misloopt, en controleert de andere tabellen gewoon', async (stuk) => {
    const db = (await import('../../api/_lib/db.js')).db as any;
    const gewoon = db.from;
    let hoe = 'fout';
    vi.spyOn(db, 'from').mockImplementation((tabel: any) => {
      if (tabel !== stuk) return gewoon(tabel);
      if (hoe === 'gooit') throw new Error('verbinding weg');
      return { select: () => ({ limit: async () => ({ data: null, error: { message: 'tabel bestaat niet' } }) }) };
    });
    const goed = Object.fromEntries(TABELLEN.map((tabel) => [tabel, 'OK']));
    expect(await details()).toMatchObject({ status: 'ok', tables: { ...goed, [stuk]: 'Error: tabel bestaat niet' } });
    hoe = 'gooit';
    expect(await details()).toMatchObject({ status: 'ok', tables: { ...goed, [stuk]: 'Exception: verbinding weg' } });
  });

  it.each([
    ['niets ingevuld', {}, { status: 'not configured', from: null, host: null }],
    ['alleen een aanmeldnaam', { SMTP_USER: 'aanmeldnaam-post', SMTP_FROM: 'portaal@voorbeeld.invalid', SMTP_HOST: 'post.voorbeeld.invalid' }, { status: 'not configured', from: null, host: null }],
    ['alleen een wachtwoord', { SMTP_PASS: 'wachtwoord-post', SMTP_HOST: 'post.voorbeeld.invalid' }, { status: 'not configured', from: null, host: null }],
    ['alles ingevuld', { ...POST, SMTP_FROM: 'portaal@voorbeeld.invalid', SMTP_HOST: 'post.voorbeeld.invalid' }, { status: 'configured', from: 'portaal@voorbeeld.invalid', host: 'post.voorbeeld.invalid' }],
    ['geen afzender en geen server', POST, { status: 'configured', from: 'aanmeldnaam-post', host: 'onbekend' }],
  ])('zegt of mails echt vertrekken: %s', async (_wat, instellingen, smtp) => {
    zetMail(instellingen);
    expect((await details()).smtp).toStrictEqual(smtp);
  });

  it('toont geen wachtwoord, geen sleutel en geen rij uit een tabel, en met een afzender erbij ook de aanmeldnaam niet', async () => {
    zetMail({ ...POST, SMTP_FROM: 'portaal@voorbeeld.invalid', SMTP_HOST: 'post.voorbeeld.invalid' });
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'sleutel-van-de-database');
    const tekst = JSON.stringify(await details());
    for (const geheim of ['aanmeldnaam-post', 'wachtwoord-post', 'sleutel-van-de-database', process.env.CRON_SECRET!, process.env.OCPI_TOKEN_A!, 'Iemand uit de tabel']) expect(tekst).not.toContain(geheim);
  });
});

describe('POST /api/admin/test-email', () => {
  const stuur = (token?: string, body: unknown = {}) => api('POST', '/api/admin/test-email', { token, body });
  const INGEVULD = { ...POST, MAIL_FROM: 'portaal@voorbeeld.invalid', MAIL_REPLY_TO: 'planning@voorbeeld.invalid' };

  it('gaat alleen naar wie ze vraagt, wat er ook meegestuurd wordt', async () => {
    zetMail(INGEVULD);
    const res = await stuur('tok-admin', { to: 'ander@voorbeeld.invalid', email: 'ander@voorbeeld.invalid', userId: '3' });
    expect([res.status, res.json]).toEqual([200, { success: true, to: 'admin@vhb.be', message: 'Testmail verstuurd naar admin@vhb.be. Zie ook je spam-map.' }]);
    const mails = (await verstuurd()).mock.calls;
    expect(mails).toEqual([[{ to: ['admin@vhb.be'], subject: 'Testmail van het VHB Portaal', text: expect.any(String), html: expect.any(String), context: 'test-email', soort: 'testmail', door: 'Annelies Admin' }]]);
    // In de mail staat met welke afzender ze vertrok en wanneer, in Belgische tijd.
    const { text, html } = mails[0][0];
    for (const inhoud of [text, html]) {
      expect(inhoud).toContain('portaal@voorbeeld.invalid');
      expect(inhoud).toContain('planning@voorbeeld.invalid');
      expect(inhoud).toMatch(/15\/0?6\/2026\D+12:00:00/);
      expect(inhoud).not.toContain('wachtwoord-post');
    }
  });

  it('is alleen voor een beheerder', async () => {
    zetMail(INGEVULD);
    for (const [token, status] of NIET_VOOR) expect((await stuur(token)).status, String(token)).toBe(status);
    expect(await verstuurd()).not.toHaveBeenCalled();
  });

  it.each([[{}], [{ SMTP_USER: 'aanmeldnaam-post' }], [{ SMTP_PASS: 'wachtwoord-post' }]])('zegt dat er niets kan vertrekken als de mailinstellingen onvolledig zijn (%j)', async (instellingen) => {
    zetMail(instellingen);
    const res = await stuur('tok-admin');
    expect([res.status, res.json]).toEqual([400, { error: 'SMTP is niet geconfigureerd (SMTP_USER/SMTP_PASS ontbreken). Mails worden nu alleen gelogd, niet verstuurd.', smtpConfigured: false }]);
    expect(await verstuurd()).not.toHaveBeenCalled();
  });

  it.each([[''], ['   '], [null]])('vraagt eerst een mailadres als het account er geen heeft (%j)', async (email) => {
    zetMail(INGEVULD);
    Object.assign(mem.users.find((u: any) => u.id === '1'), { authId: 'auth-tok-admin', email });
    const res = await stuur('tok-admin');
    expect([res.status, res.json]).toEqual([400, { error: 'Je account heeft geen e-mailadres; vul dat eerst in bij Gebruikersbeheer.' }]);
    expect(await verstuurd()).not.toHaveBeenCalled();
  });

  it.each([
    ['met de reden van de mailserver', { ok: false, mocked: false, error: '535 aanmelden geweigerd' }, '535 aanmelden geweigerd'],
    ['met een vaste zin als er geen reden is', { ok: false, mocked: false }, 'Verzenden mislukt, controleer host, poort, gebruiker en wachtwoord.'],
  ])('meldt een mislukte mail %s', async (_wat, antwoord, error) => {
    zetMail(INGEVULD);
    (await verstuurd()).mockResolvedValueOnce(antwoord);
    const res = await stuur('tok-admin');
    expect([res.status, res.json]).toEqual([502, { error, smtpConfigured: true }]);
  });
});
