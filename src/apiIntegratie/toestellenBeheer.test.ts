// @vitest-environment node
import { api, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Toestellen beheren (28C): de schakelaar voor goedkeuring, hernoemen, een
 * toestel dat zich aanmeldt, goedkeuren, blokkeren en schrappen, en wat er in
 * het logboek komt. De grens per uur, het hoogste aantal toestellen en wat een
 * geblokkeerd toestel nog mag, staan in systeem.test.ts en toegang.test.ts.
 * Het harnas houdt de toestellen in het geheugen; de vragen aan de database
 * zelf staan in src/toestellenOpslag.test.ts.
 */
const toestel = (userId: string, deviceToken: string, extra: Record<string, unknown> = {}) => ({
  userId, deviceToken, name: 'iPhone · app', status: 'approved', createdAt: '2026-06-01T00:00:00Z', lastSeenAt: '2026-06-02T00:00:00Z',
  approvedAt: '2026-06-01T00:00:00Z', approvedBy: 'auto', sessionId: `geheime-sessie-${deviceToken}`, ...extra,
});
const van = (userId: string, deviceToken: string) => mem.devices.find((d: any) => d.userId === userId && d.deviceToken === deviceToken);
const opslag = async () => (await import('../../api/_lib/storage.js')) as any;
const beheer = (pad: string, body?: unknown, device: string | null = 'dev-admin') => api('POST', `/api/devices/${pad}`, { token: 'tok-admin', body, device });
const logboek = () => mem.activity.map((r: any) => [r.domain, r.action, r.message]);
const ONTBREEKT = { code: '42P01', message: 'relation "app_settings" does not exist' };

let stil: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  stil = vi.spyOn(console, 'error').mockImplementation(() => {});
  mem.users.push({ id: '5', name: 'Technieker T', email: 'tech@vhb.be', role: 'technieker', isActive: true });
  mem.devices = [
    toestel('1', 'dev-admin', { name: 'Mac · browser' }),
    toestel('3', 'dev-ok'),
    toestel('3', 'dev-oud', { name: 'Mac · browser' }),
    toestel('4', 'dev-ok', { name: 'Android · app' }),
  ];
  mem.activity.length = 0;
  mem.pushesSent.length = 0;
});
afterEach(() => { vi.restoreAllMocks(); });

describe('de schakelaar voor goedkeuring', () => {
  const stand = () => api('GET', '/api/devices/gate', { token: 'tok-admin' });
  const metOnbekend = () => api('GET', '/api/updates', { token: 'tok-a', device: 'dev-nooit-gezien' });

  it('staat aan zolang niemand hem omzette', async () => {
    const res = await stand();
    expect([res.status, res.json]).toEqual([200, { enabled: true }]);
  });

  it('is de stand niet te lezen, dan geldt de veilige kant: aan', async () => {
    mem.appSettings.device_gate = { enabled: false };
    mem.appSettingFout = (soort, sleutel) => soort === 'lees' && sleutel === 'device_gate';
    expect((await stand()).json).toEqual({ enabled: true });
    expect((await metOnbekend()).json.code).toBe('device_unknown');
  });

  it('uitzetten en weer aanzetten geldt meteen, en een geblokkeerd toestel blijft in de twee standen buiten', async () => {
    van('3', 'dev-oud').status = 'revoked';
    const geblokkeerd = () => api('GET', '/api/updates', { token: 'tok-a', device: 'dev-oud' });
    /** Wat de eigen lijst in Instellingen erover zegt. */
    const inInstellingen = async () => (await api('GET', '/api/me/toestellen', { token: 'tok-a' })).json.gateActief;
    expect((await metOnbekend()).json.code).toBe('device_unknown');

    const uit = await beheer('gate', { enabled: false });
    expect([uit.status, uit.json]).toEqual([200, { enabled: false }]);
    expect(mem.appSettings.device_gate).toEqual({ enabled: false });
    expect((await stand()).json).toEqual({ enabled: false });
    expect((await metOnbekend()).status).toBe(200);
    expect((await geblokkeerd()).json.code).toBe('device_revoked');
    expect(await inInstellingen()).toBe(false);

    const aan = await beheer('gate', { enabled: true });
    expect([aan.status, aan.json]).toEqual([200, { enabled: true }]);
    expect(mem.appSettings.device_gate).toEqual({ enabled: true });
    expect((await stand()).json).toEqual({ enabled: true });
    expect((await metOnbekend()).json.code).toBe('device_unknown');
    expect((await geblokkeerd()).json.code).toBe('device_revoked');
    expect(await inInstellingen()).toBe(true);

    expect(logboek()).toEqual([
      ['system', 'Toestel-goedkeuring uitgezet', 'Elk toestel wordt bij aanmelden automatisch goedgekeurd; geblokkeerde toestellen blijven geblokkeerd.'],
      ['system', 'Toestel-goedkeuring aangezet', 'Nieuwe toestellen wachten weer op goedkeuring.'],
    ]);
  });

  it.each([['niets', undefined], ['een lege vraag', {}], ['een leeg veld', { enabled: null }], ['tekst', { enabled: 'false' }], ['een cijfer', { enabled: 0 }]])(
    'een vraag zonder ja of nee (%s) wijzigt niets',
    async (_wat, body) => {
      const res = await beheer('gate', body);
      expect([res.status, res.json]).toEqual([400, { error: 'enabled (boolean) ontbreekt.' }]);
      expect(mem.appSettings).toEqual({});
      expect(logboek()).toEqual([]);
      expect((await stand()).json).toEqual({ enabled: true });
    },
  );

  it('ontbreekt de tabel met instellingen, dan zegt het antwoord wat er moet gebeuren', async () => {
    mem.appSettingFout = (soort) => { if (soort === 'schrijf') throw ONTBREEKT; return false; };
    const res = await beheer('gate', { enabled: false });
    expect([res.status, res.json]).toEqual([503, { error: 'De instellingen-tabel bestaat nog niet: draai supabase/2026-07-30_app_settings.sql in de SQL Editor.' }]);
    expect((await stand()).json).toEqual({ enabled: true });
    expect(logboek()).toEqual([]);
  });

  it('mislukt het bewaren om een andere reden, dan blijft de stand zoals ze was, zonder uitleg in het antwoord', async () => {
    mem.appSettingFout = (soort) => soort === 'schrijf';
    const res = await beheer('gate', { enabled: false });
    expect([res.status, res.json]).toEqual([500, { error: 'Instelling opslaan is mislukt.' }]);
    expect((await stand()).json).toEqual({ enabled: true });
    expect(logboek()).toEqual([]);
    expect(stil).toHaveBeenCalledWith('Gate-instelling opslaan is mislukt.', expect.objectContaining({ message: 'app_settings onbereikbaar' }));
  });
});

describe('een toestel hernoemen', () => {
  it('alleen dat ene toestel, ook als een collega met hetzelfde kenmerk in de lijst staat', async () => {
    const res = await beheer('rename', { userId: '3', deviceToken: 'dev-ok', name: '  Telefoon\n van\tde \u0000  garage ' });
    expect([res.status, res.json]).toEqual([200, { success: true }]);
    expect(mem.devices.map((d: any) => [d.userId, d.deviceToken, d.name])).toEqual([
      ['1', 'dev-admin', 'Mac · browser'], ['3', 'dev-ok', 'Telefoon van de garage'], ['3', 'dev-oud', 'Mac · browser'], ['4', 'dev-ok', 'Android · app'],
    ]);
    // Zo is het vandaag: een nieuwe naam komt niet in het logboek.
    expect(logboek()).toEqual([]);
  });

  it('een lange naam stopt na tachtig tekens, en een naam met alleen spaties wordt Onbekend toestel', async () => {
    await beheer('rename', { userId: '3', deviceToken: 'dev-ok', name: `${'a'.repeat(79)}bcdef` });
    expect(van('3', 'dev-ok').name).toBe(`${'a'.repeat(79)}b`);
    await beheer('rename', { userId: '3', deviceToken: 'dev-oud', name: '   ' });
    expect(van('3', 'dev-oud').name).toBe('Onbekend toestel');
  });

  it.each([
    ['de persoon', { deviceToken: 'dev-ok', name: 'Nieuw' }],
    ['het toestel', { userId: '3', name: 'Nieuw' }],
    ['de naam', { userId: '3', deviceToken: 'dev-ok' }],
    ['een ingevulde naam', { userId: '3', deviceToken: 'dev-ok', name: '' }],
    ['alles', undefined],
  ])('zonder %s gebeurt er niets', async (_wat, body) => {
    const hernoem = vi.spyOn(await opslag(), 'renameDevice');
    const res = await beheer('rename', body);
    expect([res.status, res.json]).toEqual([400, { error: 'userId, deviceToken en name zijn verplicht.' }]);
    expect(hernoem).not.toHaveBeenCalled();
  });
});

describe('een toestel meldt zich aan', () => {
  const meldAan = async (token: string, device: string | null = 'dev-nieuw') => {
    const res = await api('POST', '/api/devices/register', { token, device, body: { name: 'iPad · app' } });
    return [res.status, res.json];
  };

  it.each([
    ['het eerste toestel van een chauffeur', 'tok-b', '4', 0, true, 'approved'],
    ['het tweede toestel van een chauffeur', 'tok-b', '4', 1, true, 'pending'],
    ['het tweede toestel van een technieker', 'tok-tech', '5', 1, true, 'pending'],
    ['het tweede toestel van een planner', 'tok-planner', '2', 1, true, 'approved'],
    ['het tweede toestel van een chauffeur, met de schakelaar uit', 'tok-b', '4', 1, false, 'approved'],
  ] as const)('%s', async (_wat, token, id, aantal, aan, status) => {
    mem.appSettings.device_gate = { enabled: aan };
    mem.devices = [...mem.devices.filter((d: any) => d.userId !== id), ...(aantal ? [toestel(id, 'dev-eerder')] : [])];
    expect(await meldAan(token)).toEqual([200, { status }]);
    expect(van(id, 'dev-nieuw')).toMatchObject({ name: 'iPad · app', status, approvedBy: status === 'approved' ? 'auto' : null });
  });

  it('mag een nieuw toestel meteen, dan krijgt niemand een melding, en moet het wachten, dan alleen een beheerder in dienst', async () => {
    mem.users.push({ id: '6', name: 'Beheerder uit dienst', email: 'zes@vhb.be', role: 'admin', isActive: false });
    expect([await meldAan('tok-planner'), mem.pushesSent]).toEqual([[200, { status: 'approved' }], []]);
    expect(await meldAan('tok-a')).toEqual([200, { status: 'pending' }]);
    // Opent dezelfde persoon de app nog eens, dan komt er niets bij.
    expect(await meldAan('tok-a')).toEqual([200, { status: 'pending' }]);
    expect(mem.pushesSent).toEqual([{ userIds: ['1'], payload: { title: 'Nieuw toestel wacht op goedkeuring', body: 'Chauffeur A, iPad · app', url: '/' } }]);
    expect(logboek()).toEqual([
      ['system', 'Toestel geregistreerd', 'Pieter Planner: iPad · app (approved).'],
      ['system', 'Toestel wacht op goedkeuring', 'Chauffeur A: iPad · app (pending).'],
    ]);
  });

  it.each([
    ['goedgekeurd', 'approved', true, []],
    ['wachtend', 'pending', true, []],
    ['geblokkeerd', 'revoked', true, ['nieuwe-aanmelding']],
    ['geblokkeerd, met de schakelaar uit', 'revoked', false, ['nieuwe-aanmelding']],
  ] as const)('een bekend toestel houdt zijn stand, en alleen op een geblokkeerd toestel stopt de aanmelding: %s', async (_wat, status, aan, gestopt) => {
    const metNummer = `x.${Buffer.from(JSON.stringify({ sub: 'auth-tok-a', email: 'a@vhb.be', session_id: 'nieuwe-aanmelding' })).toString('base64')}.y`;
    mem.appSettings.device_gate = { enabled: aan };
    van('3', 'dev-oud').status = status;
    expect(await meldAan(metNummer, 'dev-oud')).toEqual([200, { status }]);
    expect([van('3', 'dev-oud').status, mem.beeindigdeSessies]).toEqual([status, gestopt]);
    expect([logboek(), mem.pushesSent]).toEqual([[], []]);
  });

  it.each([['zonder kenmerk', null], ['met een kenmerk van meer dan honderd tekens', 'x'.repeat(101)]])('%s komt het er niet bij', async (_wat, device) => {
    expect(await meldAan('tok-a', device)).toEqual([400, { error: 'Geen geldig toestel-token meegestuurd.' }]);
    expect(mem.devices).toHaveLength(4);
  });

  it('lukt het bewaren niet, dan zegt het antwoord alleen dat', async () => {
    vi.spyOn(await opslag(), 'registerDevice').mockRejectedValueOnce(new Error('de database antwoordt niet'));
    expect(await meldAan('tok-a')).toEqual([500, { error: 'Toestel-registratie is mislukt.' }]);
    expect([logboek(), mem.pushesSent]).toEqual([[], []]);
    expect(stil).toHaveBeenCalledWith('Toestel-registratie is mislukt.', expect.objectContaining({ message: 'de database antwoordt niet' }));
  });
});

describe('goedkeuren, blokkeren en schrappen', () => {
  it('goedkeuren: het logboek noemt de persoon, en alleen die krijgt een melding', async () => {
    van('3', 'dev-oud').status = 'pending';
    const zet = vi.spyOn(await opslag(), 'setDeviceStatus');
    const res = await beheer('approve', { userId: '3', deviceToken: 'dev-oud' });
    expect([res.status, res.json]).toEqual([200, { success: true }]);
    expect(van('3', 'dev-oud').status).toBe('approved');
    expect(zet.mock.calls).toEqual([['3', 'dev-oud', 'approved', '1']]);
    expect(logboek()).toEqual([['system', 'Toestel goedgekeurd', 'Chauffeur A.']]);
    expect(mem.pushesSent).toEqual([{ userIds: ['3'], payload: { title: 'Toestel goedgekeurd', body: 'Dit toestel heeft nu toegang tot het VHB Portaal.', url: '/' } }]);
  });

  it('blokkeren: het toestel blijft in de lijst staan, en het logboek zegt of de aanmelding mee stopte', async () => {
    const zet = vi.spyOn(await opslag(), 'setDeviceStatus');
    van('4', 'dev-ok').sessionId = null;
    expect((await beheer('revoke', { userId: '3', deviceToken: 'dev-oud' })).json).toEqual({ success: true });
    expect((await beheer('revoke', { userId: '4', deviceToken: 'dev-ok' })).json).toEqual({ success: true });
    expect(mem.devices.map((d: any) => [d.userId, d.deviceToken, d.status])).toEqual([
      ['1', 'dev-admin', 'approved'], ['3', 'dev-ok', 'approved'], ['3', 'dev-oud', 'revoked'], ['4', 'dev-ok', 'revoked'],
    ]);
    expect(zet.mock.calls).toEqual([['3', 'dev-oud', 'revoked', '1'], ['4', 'dev-ok', 'revoked', '1']]);
    expect(mem.beeindigdeSessies).toEqual(['geheime-sessie-dev-oud']);
    expect(logboek()).toEqual([['system', 'Toestel geblokkeerd', 'Chauffeur A, sessie beëindigd.'], ['system', 'Toestel geblokkeerd', 'Chauffeur B.']]);
    expect(mem.pushesSent).toEqual([]);
  });

  it('schrappen: alleen dat ene toestel gaat uit de lijst, met een regel in het logboek', async () => {
    mem.devices.push(toestel('4', 'dev-tweede', { sessionId: null }));
    expect((await beheer('delete', { userId: '3', deviceToken: 'dev-ok' })).json).toEqual({ success: true });
    expect((await beheer('delete', { userId: '4', deviceToken: 'dev-tweede' })).json).toEqual({ success: true });
    expect(mem.devices.map((d: any) => [d.userId, d.deviceToken])).toEqual([['1', 'dev-admin'], ['3', 'dev-oud'], ['4', 'dev-ok']]);
    expect(mem.beeindigdeSessies).toEqual(['geheime-sessie-dev-ok']);
    expect(logboek()).toEqual([['system', 'Toestel geschrapt', 'Chauffeur A, sessie beëindigd.'], ['system', 'Toestel geschrapt', 'Chauffeur B.']]);
  });

  // Met de persoon gaan ook de toestellen uit de database. Zo antwoordt de server vandaag aan wie nog op een oude lijst klikt.
  it('is de persoon intussen verwijderd, dan staat bij goedkeuren en blokkeren het nummer in het logboek, en valt er niets te schrappen', async () => {
    for (const pad of ['approve', 'revoke']) expect((await beheer(pad, { userId: '88', deviceToken: 'dev-x' })).json).toEqual({ success: true });
    expect((await beheer('delete', { userId: '88', deviceToken: 'dev-x' })).json).toMatchObject({ code: 'last_device' });
    expect(logboek()).toEqual([['system', 'Toestel goedgekeurd', '88.'], ['system', 'Toestel geblokkeerd', '88.']]);
    expect(mem.devices).toHaveLength(4);
  });

  it('het laatste toestel van iemand is niet te schrappen, hoeveel er bij anderen ook staan', async () => {
    const res = await beheer('delete', { userId: '4', deviceToken: 'dev-ok' });
    expect([res.status, res.json]).toEqual([400, {
      error: 'Je kunt het laatste toestel van een gebruiker niet schrappen, blokkeer het, of deactiveer het account.', code: 'last_device',
    }]);
    expect(van('4', 'dev-ok')).toBeDefined();
    expect(logboek()).toEqual([]);
  });

  it('het toestel waarop de beheerder werkt is niet te blokkeren of te schrappen, een ander toestel van de beheerder wel', async () => {
    mem.devices.push(toestel('1', 'dev-thuis'), toestel('1', 'dev-derde'));
    expect((await beheer('revoke', { userId: '1', deviceToken: 'dev-admin' })).json).toEqual({ error: 'Je kunt het toestel waarop je nu werkt niet blokkeren.' });
    expect((await beheer('delete', { userId: '1', deviceToken: 'dev-admin' })).json).toEqual({ error: 'Je kunt het toestel waarop je nu werkt niet schrappen.' });
    expect(van('1', 'dev-admin').status).toBe('approved');
    expect(mem.beeindigdeSessies).toEqual([]);

    expect((await beheer('revoke', { userId: '1', deviceToken: 'dev-thuis' })).status).toBe(200);
    expect((await beheer('delete', { userId: '1', deviceToken: 'dev-derde' })).status).toBe(200);
  });

  it('meldde een collega zich op datzelfde toestel aan, dan is dát wel te blokkeren en te schrappen', async () => {
    mem.devices.push(toestel('3', 'dev-admin'), toestel('4', 'dev-admin'));
    expect((await beheer('revoke', { userId: '3', deviceToken: 'dev-admin' })).status).toBe(200);
    expect((await beheer('delete', { userId: '4', deviceToken: 'dev-admin' })).status).toBe(200);
    expect(van('1', 'dev-admin').status).toBe('approved');
    expect(van('3', 'dev-admin').status).toBe('revoked');
    expect(van('4', 'dev-admin')).toBeUndefined();
  });

  it.each(['revoke', 'delete'])('lukt het beëindigen van de aanmelding niet (%s), dan gaat de rest door en zegt het logboek niets over de aanmelding', async (pad) => {
    vi.spyOn(await opslag(), 'beeindigAuthSessie').mockRejectedValue(new Error('auth onbereikbaar'));
    const res = await beheer(pad, { userId: '3', deviceToken: 'dev-oud' });
    expect([res.status, res.json]).toEqual([200, { success: true }]);
    expect(van('3', 'dev-oud')?.status).toBe(pad === 'revoke' ? 'revoked' : undefined);
    expect(mem.activity.map((r: any) => r.message)).toEqual(['Chauffeur A.']);
    expect(JSON.stringify(stil.mock.calls)).not.toContain('geheime-sessie');
  });

  it.each(['approve', 'revoke', 'delete'])('zonder persoon of zonder toestel gebeurt er niets (%s)', async (pad) => {
    const voor = JSON.stringify(mem.devices);
    for (const body of [undefined, { userId: '3' }, { deviceToken: 'dev-oud' }, { userId: '', deviceToken: 'dev-oud' }]) {
      const res = await beheer(pad, body);
      expect([res.status, res.json]).toEqual([400, { error: 'userId en deviceToken zijn verplicht.' }]);
    }
    expect(JSON.stringify(mem.devices)).toBe(voor);
    expect(logboek()).toEqual([]);
  });
});

describe('wat er aan een toestel wijzigt, geldt bij het eerstvolgende verzoek', () => {
  const OUD = { userId: '3', deviceToken: 'dev-oud' };
  const mag = async () => { const res = await api('GET', '/api/updates', { token: 'tok-a', device: 'dev-oud' }); return res.json?.code ?? res.status; };
  const zelf = (pad: string) => api('POST', `/api/me/toestellen/${pad}`, { token: 'tok-a' });
  /** Bij het schrijven voor dit toestel valt de verbinding weg. */
  let valtWeg = '';

  beforeEach(async () => {
    valtWeg = '';
    // De server onthoudt een toestel een halve minuut. De database geeft bij
    // elke lezing een nieuwe rij. Zonder deze kopie wijzigt het harnas ook de
    // rij die de server nog onthoudt, en dan valt een vergeten opfrisbeurt
    // hier niet op.
    const s = await opslag();
    const lees = s.getDevice;
    vi.spyOn(s, 'getDevice').mockImplementation(async (...wie: unknown[]) => { const rij = await lees(...wie); return rij && { ...rij }; });
    // Net voor het schrijven doet het toestel nog een verzoek. Vergeet de
    // server te vroeg, dan onthoudt hij daar opnieuw de oude stand.
    for (const functie of ['setDeviceStatus', 'deleteDevice']) {
      const schrijf = s[functie];
      vi.spyOn(s, functie).mockImplementation(async (userId: unknown, deviceToken: unknown, ...rest: unknown[]) => {
        if (deviceToken === valtWeg) throw new Error('verbinding weg');
        await mag();
        return schrijf(userId, deviceToken, ...rest);
      });
    }
    // Bij de eerste aanmelding koppelt de server het account, en dan vergeet hij
    // alles wat hij onthield. Dat gebeurt hier vooraf voor de twee, anders
    // verbergt het een vergeten opfrisbeurt.
    for (const [token, device] of [['tok-admin', 'dev-admin'], ['tok-a', 'dev-ok']]) expect((await api('GET', '/api/me/toestellen', { token, device })).status).toBe(200);
  });

  it.each([
    ['goedkeuren', 'pending', 'device_pending', () => beheer('approve', OUD), 200],
    ['blokkeren', 'approved', 200, () => beheer('revoke', OUD), 'device_revoked'],
    ['schrappen', 'approved', 200, () => beheer('delete', OUD), 'device_unknown'],
    ['zelf uitloggen op alle andere toestellen', 'approved', 200, () => zelf('uitloggen-anderen'), 'device_unknown'],
    ['zelf uitloggen op dat ene toestel', 'approved', 200, async () => {
      const { toestellen } = (await api('GET', '/api/me/toestellen', { token: 'tok-a' })).json;
      return zelf(`${toestellen.find((t: any) => !t.ditToestel).id}/uitloggen`);
    }, 'device_unknown'],
  ])('%s', async (_wat, status, voor, doe, na) => {
    van('3', 'dev-oud').status = status;
    expect(await mag()).toBe(voor);
    expect((await doe()).status).toBe(200);
    expect(await mag()).toBe(na);
  });

  it('loopt uitloggen op alle andere toestellen halverwege vast, dan geldt het toch voor wat al weg is', async () => {
    mem.devices.push(toestel('3', 'dev-laatste'));
    valtWeg = 'dev-laatste';
    expect(await mag()).toBe(200);
    const res = await zelf('uitloggen-anderen');
    expect([res.status, res.json]).toEqual([500, { error: 'Uitloggen op andere toestellen is mislukt.' }]);
    expect([await mag(), van('3', 'dev-oud'), van('3', 'dev-laatste')?.status]).toEqual(['device_unknown', undefined, 'approved']);
    expect(logboek()).toEqual([]);
  });

  const meldAan = async () => (await api('POST', '/api/devices/register', { token: 'tok-a', device: 'dev-oud', body: { name: 'Mac · browser' } })).json;

  it('meldt een wachtend toestel zich aan terwijl de schakelaar uit staat, dan is het goedgekeurd', async () => {
    const eigenStand = async () => (await api('GET', '/api/me', { token: 'tok-a', device: 'dev-oud' })).json.toestel;
    await beheer('gate', { enabled: false });
    van('3', 'dev-oud').status = 'pending';
    expect(await eigenStand()).toEqual({ status: 'pending', gateActief: false });
    expect(await meldAan()).toEqual({ status: 'approved' });
    expect(await eigenStand()).toEqual({ status: 'approved', gateActief: false });
    // Staat de schakelaar aan, dan blijft een wachtend toestel wachten.
    await beheer('gate', { enabled: true });
    van('3', 'dev-oud').status = 'pending';
    expect(await meldAan()).toEqual({ status: 'pending' });
  });

  it('ziet een eerste toestel bij het nakijken dat er tegelijk een ander bijkwam, dan moet het wachten, ook als het net even binnen was', async () => {
    mem.devices = mem.devices.filter((d: any) => d.userId !== '3');
    const s = await opslag();
    const lees = s.listDevicesForUser;
    let keer = 0;
    vi.spyOn(s, 'listDevicesForUser').mockImplementation(async (...wie: unknown[]) => {
      keer += 1;
      // Tussen het bewaren en het nakijken komt het andere toestel erbij, en doet dit toestel al een eerste verzoek.
      if (keer === 2) { mem.devices.push(toestel('3', 'dev-ander')); expect(await mag()).toBe(200); }
      return lees(...wie);
    });
    expect(await meldAan()).toEqual({ status: 'pending' });
    expect([keer, await mag(), van('3', 'dev-ander').status]).toEqual([2, 'device_pending', 'approved']);
    expect(logboek()).toEqual([['system', 'Toestel wacht op goedkeuring', 'Chauffeur A: Mac · browser (pending).']]);
  });
});

describe('een geblokkeerd toestel en de eigen lijst', () => {
  const eigen = () => api('GET', '/api/me/toestellen', { token: 'tok-a' });

  it('wie zelf uitlogt op andere toestellen, haalt een blokkade van de beheerder niet weg', async () => {
    van('3', 'dev-oud').status = 'revoked';
    const alle = await api('POST', '/api/me/toestellen/uitloggen-anderen', { token: 'tok-a' });
    expect(alle.json).toEqual({ success: true, aantal: 0, sessies: 0 });
    const id = (await eigen()).json.toestellen.find((t: any) => t.status === 'revoked').id;
    const een = await api('POST', `/api/me/toestellen/${id}/uitloggen`, { token: 'tok-a' });
    // De aanmelding op dat toestel stopt wel, de blokkade blijft staan.
    expect(een.json).toEqual({ success: true, id, sessieBeeindigd: true });
    expect(mem.beeindigdeSessies).toEqual(['geheime-sessie-dev-oud']);
    expect(van('3', 'dev-oud')?.status).toBe('revoked');
    expect(logboek()).toEqual([]);
  });

  it('zelf uitloggen op de andere toestellen: het logboek telt de toestellen en de aanmeldingen die echt stopten', async () => {
    const uit = async () => (await api('POST', '/api/me/toestellen/uitloggen-anderen', { token: 'tok-a' })).json;
    expect(await uit()).toEqual({ success: true, aantal: 1, sessies: 1 });
    mem.devices.push(toestel('3', 'dev-een'), toestel('3', 'dev-twee'), toestel('3', 'dev-drie', { sessionId: null }));
    expect(await uit()).toEqual({ success: true, aantal: 3, sessies: 2 });
    // Een derde keer valt er niets meer uit te loggen, en komt er ook geen regel bij.
    expect(await uit()).toEqual({ success: true, aantal: 0, sessies: 0 });
    expect(mem.devices.map((d: any) => [d.userId, d.deviceToken])).toEqual([['1', 'dev-admin'], ['3', 'dev-ok'], ['4', 'dev-ok']]);
    expect(logboek()).toEqual([
      ['system', 'Uitgelogd op andere toestellen', 'Chauffeur A: 1 toestel ingetrokken, 1 sessie beëindigd.'],
      ['system', 'Uitgelogd op andere toestellen', 'Chauffeur A: 3 toestellen ingetrokken, 2 sessies beëindigd.'],
    ]);
  });

  it('zelf uitloggen op één toestel: het logboek noemt het toestel, en zegt alleen iets over de aanmelding als die echt stopte', async () => {
    // Een collega gebruikt dezelfde Mac: die blijft daar aangemeld.
    mem.devices.unshift(toestel('4', 'dev-oud', { sessionId: 'geheime-sessie-collega' }));
    mem.devices.push(toestel('3', 'dev-tablet', { name: 'iPad · app', sessionId: null }));
    for (const [naam, sessieBeeindigd] of [['Mac · browser', true], ['iPad · app', false]] as const) {
      const { id } = (await eigen()).json.toestellen.find((t: any) => t.naam === naam);
      expect((await api('POST', `/api/me/toestellen/${id}/uitloggen`, { token: 'tok-a' })).json).toEqual({ success: true, id, sessieBeeindigd });
    }
    expect(mem.beeindigdeSessies).toEqual(['geheime-sessie-dev-oud']);
    expect(van('4', 'dev-oud')).toBeDefined();
    expect(logboek()).toEqual([
      ['system', 'Toestel uitgelogd', 'Chauffeur A: Mac · browser, sessie beëindigd.'],
      ['system', 'Toestel uitgelogd', 'Chauffeur A: iPad · app.'],
    ]);
  });

  it('een toestel van een collega is niet uit te loggen, ook niet met het juiste nummer', async () => {
    mem.devices.push(toestel('4', 'dev-collega'));
    const { toestellen } = (await api('GET', '/api/me/toestellen', { token: 'tok-b' })).json;
    const { id } = toestellen.find((t: any) => !t.ditToestel);
    const res = await api('POST', `/api/me/toestellen/${id}/uitloggen`, { token: 'tok-a' });
    expect([res.status, res.json]).toEqual([404, { error: 'Toestel niet gevonden.' }]);
    expect(van('4', 'dev-collega')).toBeDefined();
    expect(mem.beeindigdeSessies).toEqual([]);
    expect(logboek()).toEqual([]);
  });

  it('dit toestel staat bovenaan, daarna het laatst geziene, en een zelfgekozen naam heeft geen kanaal', async () => {
    mem.devices.push(
      toestel('3', 'dev-nieuwst', { name: 'Telefoon van de garage', lastSeenAt: '2026-06-14T00:00:00Z' }),
      toestel('3', 'dev-midden', { name: '', lastSeenAt: '2026-06-10T00:00:00Z' }),
    );
    expect((await eigen()).json.toestellen.map((t: any) => [t.naam, t.platform, t.kanaal, t.ditToestel])).toEqual([
      ['iPhone · app', 'iPhone', 'app', true],
      ['Telefoon van de garage', 'Telefoon van de garage', null, false],
      ['', 'Toestel', null, false],
      ['Mac · browser', 'Mac', 'browser', false],
    ]);
  });

  it('ontbreekt de tabel, dan is de lijst gewoon niet beschikbaar en valt er niets uit te loggen', async () => {
    vi.spyOn(await opslag(), 'listAllDevices').mockRejectedValue({ code: '42P01', message: 'relation "user_devices" does not exist' });
    expect((await eigen()).json).toEqual({ beschikbaar: false, gateActief: false, toestellen: [] });
    expect((await api('POST', '/api/me/toestellen/uitloggen-anderen', { token: 'tok-a' })).json).toEqual({ success: true, aantal: 0 });
    const een = await api('POST', `/api/me/toestellen/${'0'.repeat(16)}/uitloggen`, { token: 'tok-a' });
    expect([een.status, een.json]).toEqual([404, { error: 'Toestel niet gevonden.' }]);
  });
});

describe('wie dit mag, en wat er nooit in een antwoord staat', () => {
  const VRAGEN: Array<[string, string, unknown?]> = [
    ['GET', '/api/devices'],
    ['GET', '/api/devices/gate'],
    ['POST', '/api/devices/gate', { enabled: false }],
    ['POST', '/api/devices/approve', { userId: '3', deviceToken: 'dev-oud' }],
    ['POST', '/api/devices/rename', { userId: '3', deviceToken: 'dev-oud', name: 'Nieuw' }],
    ['POST', '/api/devices/revoke', { userId: '3', deviceToken: 'dev-oud' }],
    ['POST', '/api/devices/delete', { userId: '3', deviceToken: 'dev-oud' }],
  ];

  it.each(VRAGEN)('%s %s: alleen de beheerder', async (methode, pad, body) => {
    van('3', 'dev-oud').status = 'pending';
    const voor = JSON.stringify([mem.devices, mem.appSettings]);
    for (const token of ['tok-planner', 'tok-a', 'tok-tech']) {
      if (token === 'tok-tech') mem.devices.push(toestel('5', 'dev-ok'));
      const res = await api(methode, pad, { token, body });
      expect([token, res.status, res.json]).toEqual([token, 403, { error: 'Onvoldoende rechten.' }]);
      mem.devices = mem.devices.filter((d: any) => d.userId !== '5');
    }
    expect((await api(methode, pad, { body })).status).toBe(401);
    expect(JSON.stringify([mem.devices, mem.appSettings])).toBe(voor);
    expect(logboek()).toEqual([]);
  });

  it('het nummer van een aanmelding staat in geen antwoord over toestellen, en ook niet in het profiel of bij de start van de app', async () => {
    const antwoorden = [];
    for (const [methode, pad, body] of VRAGEN) antwoorden.push(await api(methode, pad, { token: 'tok-admin', device: 'dev-admin', body }));
    antwoorden.push(await api('GET', '/api/me/toestellen', { token: 'tok-a' }));
    antwoorden.push(await api('POST', '/api/devices/register', { token: 'tok-a', body: { name: 'iPhone · app' } }));
    antwoorden.push(await api('GET', '/api/me', { token: 'tok-a' }));
    antwoorden.push(await api('POST', '/api/auth/session', { token: 'tok-a', body: { action: 'resume' } }));
    mem.devices.push(toestel('3', 'dev-twee', { name: 'iPad · app' }), toestel('3', 'dev-drie'));
    const { id } = (await api('GET', '/api/me/toestellen', { token: 'tok-a' })).json.toestellen.find((t: any) => t.platform === 'iPad');
    antwoorden.push(await api('POST', `/api/me/toestellen/${id}/uitloggen`, { token: 'tok-a' }));
    antwoorden.push(await api('POST', '/api/me/toestellen/uitloggen-anderen', { token: 'tok-a' }));
    expect(antwoorden.map((a) => a.status)).toEqual(Array(13).fill(200));
    expect(mem.beeindigdeSessies).toEqual(expect.arrayContaining(['geheime-sessie-dev-twee', 'geheime-sessie-dev-drie']));
    expect(JSON.stringify(antwoorden.map((a) => a.json))).not.toMatch(/geheime-sessie|sessionId/);
  });

  it.each([
    ['GET', '/api/devices', undefined, 'listAllDevices', 'Toestellen laden is mislukt.'],
    ['POST', '/api/devices/approve', { userId: '3', deviceToken: 'dev-oud' }, 'setDeviceStatus', 'Toestel goedkeuren is mislukt.'],
    ['POST', '/api/devices/revoke', { userId: '3', deviceToken: 'dev-oud' }, 'setDeviceStatus', 'Toestel blokkeren is mislukt.'],
    ['POST', '/api/devices/delete', { userId: '3', deviceToken: 'dev-oud' }, 'deleteDevice', 'Toestel schrappen is mislukt.'],
    ['POST', '/api/devices/rename', { userId: '3', deviceToken: 'dev-oud', name: 'Nieuw' }, 'renameDevice', 'Toestel hernoemen is mislukt.'],
    ['GET', '/api/me/toestellen', undefined, 'listAllDevices', 'Toestellen laden is mislukt.'],
    ['POST', '/api/me/toestellen/uitloggen-anderen', undefined, 'listAllDevices', 'Uitloggen op andere toestellen is mislukt.'],
    ['POST', `/api/me/toestellen/${'0'.repeat(16)}/uitloggen`, undefined, 'listAllDevices', 'Toestel uitloggen is mislukt.'],
  ])('%s %s bij een storing: één gewone zin, niets in het logboek, geen melding', async (methode, pad, body, functie, zin) => {
    vi.spyOn(await opslag(), functie).mockRejectedValue(new Error('verbinding met db-intern weggevallen'));
    const res = await api(methode, pad, { token: 'tok-admin', device: 'dev-admin', body });
    expect([res.status, res.json]).toEqual([500, { error: zin }]);
    expect(stil).toHaveBeenCalledWith(expect.stringMatching(/mislukt\.$/), expect.objectContaining({ message: 'verbinding met db-intern weggevallen' }));
    expect(logboek()).toEqual([]);
    expect(mem.pushesSent).toEqual([]);
  });
});
