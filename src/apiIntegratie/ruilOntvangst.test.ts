// @vitest-environment node
import { baseUrl, invalidateOnderhoudCache, invalidateUsersCache, KLOK_ISO, mem, tik } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Twee kleine schrijfacties bij een dienstruil. Ze lijken op elkaar en verschillen toch:
//
// - *gezien*: de nieuwe rijder bevestigt met een knop dat die een doorgevoerde wissel
//   gezien heeft. Het tijdstip komt op de ruil, met een regel in het logboek.
// - *bekeken*: de server onthoudt dat de aangezochte collega een open aanvraag in beeld
//   kreeg. Alleen een regel in het logboek, de ruil zelf verandert niet.
//
// Bij allebei telt wie de collega van die ruil is, niet welke rol iemand heeft. Wat het
// verloop en de lijst van ruilen ermee doen, staat in dienstruil.test.ts en toegang.test.ts.
type Actie = 'gezien' | 'bekeken';
const STANDEN = ['pending', 'accepted', 'approved', 'completed', 'rejected', 'cancelled'];
const FOUT: Record<string, string> = {
  gezien404: '{"error":"Deze dienstruil bestaat niet (meer)."}',
  gezien403: '{"error":"Alleen de chauffeur die de dienst overneemt kan bevestigen."}',
  gezien409: '{"error":"Deze wissel is (nog) niet doorgevoerd, er valt niets te bevestigen."}',
  gezien500: '{"error":"Bevestigen is mislukt."}',
  bekeken403: '{"error":"Alleen de collega aan wie de ruil gevraagd is, kan ze als bekeken melden."}',
  bekeken500: '{"error":"Registreren is mislukt."}',
};
const LOGBOEK: Record<Actie, string> = {
  gezien: 'Bevestigen van de dienstwissel is mislukt.',
  bekeken: 'Bekeken-registratie van de dienstruil is mislukt.',
};

/** Een ruil van A (3) naar B (4), met dienst 12 van 1 juli. */
const ruil = (velden: Record<string, unknown> = {}) => ({
  id: 'r-1', shiftId: 'sh-a', requesterId: '3', targetDriverId: '4', status: 'approved', reason: 'eigen reden', createdAt: '2026-06-01T08:00:00Z', decidedAt: '2026-06-02T08:00:00Z',
  swapType: 'ruil', shiftDate: '2026-07-01', shiftLine: '12', returnDate: '2026-07-02', returnCode: '14', ...velden,
});
/** Eén verzoek. Wat in `mee` zit, gaat achter het adres én in de inhoud mee. */
const stuur = (actie: Actie, id: string, token: string | null, method = 'POST', mee?: Record<string, string>) => fetch(`${baseUrl}/api/swaps/${id}/${actie}${mee ? `?${new URLSearchParams(mee)}` : ''}`, {
  method,
  headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'X-Device-Token': 'dev-ok', ...(mee ? { 'Content-Type': 'application/json' } : {}) },
  ...(mee ? { body: JSON.stringify(mee) } : {}),
});
/** Eén aanroep: de statuscode en het antwoord zoals het over de lijn gaat. */
const doe = async (actie: Actie, id: string, token: string | null = 'tok-b', method = 'POST', mee?: Record<string, string>) => {
  const res = await stuur(actie, id, token, method, mee);
  if (method === 'POST') expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
  return [res.status, await res.text()];
};
const logregel = (action: string, message: string, velden: Record<string, unknown> = {}) => ({
  domain: 'swaps', action, message, entityType: 'swap', entityId: 'r-1', actorName: 'Chauffeur B', actorRole: 'chauffeur', gelogdOp: KLOK_ISO, ...velden,
});
const BEVESTIGD = 'Dienstwissel bevestigd';
const BEKEKEN = 'Dienstruil bekeken';

let spionnen: Array<{ mockRestore: () => void }> = [];
/** Wat de aanmelding zelf kan lezen en schrijven. `getUsersData` staat er niet bij: `userCache.ts`
 *  houdt die functie van bij het laden vast, dus haar lezing van de accounts komt hier niet langs.
 *  Haalt de aanmelding ze ooit rechtstreeks uit de opslag, dan staat die lezing hier als extra stap. */
const VAN_DE_AANMELDING = ['getAppSetting', 'getDevice', 'listRevokedSessionIds', 'noteerAanwezigheid', 'koppelAuthId'];
/** Noteert al het andere wat uit de opslag gelezen of ernaar geschreven wordt, met wat het
 *  meekreeg. `faalt` laat er één mislukken. */
const volgOpslag = async (faalt?: { functie: string; met: unknown }) => {
  const laag = (await import('../../api/_lib/storage.js')) as any;
  const verloop: unknown[][] = [];
  for (const functie of Object.keys(laag)) {
    if (typeof laag[functie] !== 'function' || VAN_DE_AANMELDING.includes(functie)) continue;
    const gewoon = laag[functie];
    spionnen.push(vi.spyOn(laag, functie).mockImplementation((...args: any[]) => {
      verloop.push([functie, ...(functie === 'logActivity' ? args.slice(1) : args)]);
      return functie === faalt?.functie ? Promise.reject(faalt.met) : gewoon(...args);
    }));
  }
  return verloop;
};
/** Wat er in het logboek van de server komt. Een trage computer geeft voor elk adres een regel [traag], dat is niet van hier. */
const volgLogboek = () => {
  const logs = (['log', 'info', 'warn', 'error'] as const).map((soort) => vi.spyOn(console, soort).mockImplementation(() => {}));
  spionnen.push(...logs);
  return () => logs.flatMap((log) => log.mock.calls).filter(([regel]) => !String(regel).startsWith('[traag]'));
};

beforeEach(() => {
  mem.users.push({ id: '5', name: 'Toon Technieker', email: 'tech@vhb.be', role: 'technieker', isActive: true });
  mem.devices.push({ userId: '5', deviceToken: 'dev-ok', name: 'Windows-pc · browser', status: 'approved', createdAt: '', lastSeenAt: '', approvedAt: '', approvedBy: 'auto' });
  invalidateUsersCache();
  mem.swaps = [ruil()];
  mem.activity = [];
});
afterEach(() => {
  for (const s of spionnen) s.mockRestore();
  spionnen = [];
  // Er vertrekt nooit iets, wat er ook gevraagd wordt.
  expect([mem.emailsSent, mem.pushesSent]).toEqual([[], []]);
});

describe('gezien: de nieuwe rijder bevestigt een doorgevoerde wissel', () => {
  it.each(STANDEN)('een ruil met stand %s', async (status) => {
    mem.swaps = [ruil({ status }), ruil({ id: 'r-2', status: 'approved' })];
    const voor = structuredClone(mem.swaps);
    const mag = status === 'approved' || status === 'completed';
    const verloop = await volgOpslag();
    expect(await doe('gezien', 'r-1')).toEqual(mag ? [200, '{"success":true}'] : [409, FOUT.gezien409]);
    expect(verloop.map(([naam]) => naam)).toEqual(mag ? ['getSwapsData', 'markSwapTargetSeen', 'logActivity'] : ['getSwapsData']);
    expect(mem.swaps).toEqual(mag ? [{ ...voor[0], targetSeenAt: KLOK_ISO }, voor[1]] : voor);
    expect(mem.activity).toEqual(mag ? [logregel(BEVESTIGD, 'Chauffeur B bevestigde de overgenomen dienst 12 op 2026-07-01.')] : []);
  });

  it.each([
    ['met dienstnummer en datum', {}, ' 12 op 2026-07-01'],
    ['zonder dienstnummer', { shiftLine: undefined }, ' op 2026-07-01'],
    ['zonder datum', { shiftDate: undefined }, ' 12'],
    ['zonder allebei', { shiftLine: '', shiftDate: '' }, ''],
  ])('de regel in het logboek, %s: de datum staat er zoals ze bewaard is', async (_wat, velden, slot) => {
    mem.swaps = [ruil(velden)];
    expect(await doe('gezien', 'r-1')).toEqual([200, '{"success":true}']);
    expect(mem.activity).toEqual([logregel(BEVESTIGD, `Chauffeur B bevestigde de overgenomen dienst${slot}.`)]);
  });

  it.each(['approved', 'completed'])('een tweede keer, ook weken later, geeft hetzelfde antwoord, en het eerste tijdstip en de ene regel blijven (%s)', async (status) => {
    mem.swaps = [ruil({ status })];
    expect(await doe('gezien', 'r-1')).toEqual([200, '{"success":true}']);
    const verloop = await volgOpslag();
    for (const later of [1000, 40 * 86_400_000]) {
      tik(later);
      expect(await doe('gezien', 'r-1')).toEqual([200, '{"success":true}']);
    }
    expect(verloop).toEqual([['getSwapsData'], ['getSwapsData']]);
    expect(mem.swaps[0].targetSeenAt).toBe(KLOK_ISO);
    expect(mem.activity).toHaveLength(1);
  });

  it.each([null, ''])('een leeg tijdstip (%j) telt als nog niet bevestigd', async (targetSeenAt) => {
    mem.swaps = [ruil({ targetSeenAt })];
    expect(await doe('gezien', 'r-1')).toEqual([200, '{"success":true}']);
    expect(mem.swaps[0].targetSeenAt).toBe(KLOK_ISO);
    expect(mem.activity).toHaveLength(1);
  });

  it('een tijdstip dat er staat blijft staan, ook als de ruil daarna nog eens beslist is', async () => {
    const targetSeenAt = '2026-06-01T09:00:00Z';
    mem.swaps = [ruil({ targetSeenAt })];
    expect(await doe('gezien', 'r-1')).toEqual([200, '{"success":true}']);
    expect(mem.swaps).toEqual([ruil({ targetSeenAt })]);
    expect(mem.activity).toEqual([]);
  });

  it('een ruil die niet bestaat: 404, voor wie het ook vraagt', async () => {
    const verloop = await volgOpslag();
    for (const token of ['tok-b', 'tok-a', 'tok-planner', 'tok-admin', 'tok-tech']) expect(await doe('gezien', 'r-9', token), token).toEqual([404, FOUT.gezien404]);
    expect(verloop).toEqual(Array(5).fill(['getSwapsData']));
  });

  it('een oude wissel die niet meer in de gewone lijst staat, kan nog bevestigd worden', async () => {
    mem.swaps = [ruil({ status: 'completed', createdAt: '2025-01-05T08:00:00Z', decidedAt: '2025-01-06T08:00:00Z', shiftDate: '2025-01-15', returnDate: '2025-01-16' })];
    const lijst = await fetch(`${baseUrl}/api/swaps`, { headers: { Authorization: 'Bearer tok-b', 'X-Device-Token': 'dev-ok' } });
    expect(await lijst.json()).toEqual([]);
    expect(await doe('gezien', 'r-1')).toEqual([200, '{"success":true}']);
    expect(mem.swaps[0].targetSeenAt).toBe(KLOK_ISO);
  });

  it('leest alle ruilen één keer, bewaart dan het tijdstip en schrijft daarna de regel, zonder iets in het logboek van de server', async () => {
    const logboek = volgLogboek();
    const verloop = await volgOpslag();
    expect(await doe('gezien', 'r-1')).toEqual([200, '{"success":true}']);
    expect(verloop).toEqual([
      ['getSwapsData'],
      ['markSwapTargetSeen', 'r-1', KLOK_ISO],
      ['logActivity', 'swaps', BEVESTIGD, 'Chauffeur B bevestigde de overgenomen dienst 12 op 2026-07-01.', { type: 'swap', id: 'r-1' }],
    ]);
    expect(logboek()).toEqual([]);
  });
});

describe('bekeken: de aangezochte collega kreeg een open aanvraag in beeld', () => {
  it.each(STANDEN)('een ruil met stand %s', async (status) => {
    mem.swaps = [ruil({ status })];
    const voor = structuredClone(mem.swaps);
    const mag = status === 'pending';
    const verloop = await volgOpslag();
    expect(await doe('bekeken', 'r-1')).toEqual(mag ? [200, '{"success":true,"nieuw":true}'] : [409, `{"error":"Deze dienstruil wacht niet meer op een antwoord.","currentStatus":"${status}"}`]);
    expect(verloop.map(([naam]) => naam)).toEqual(mag ? ['getSwapsData', 'getSwapVerloopRegels', 'logActivity'] : ['getSwapsData']);
    expect(mem.swaps).toEqual(voor);
    expect(mem.activity).toEqual(mag ? [logregel(BEKEKEN, 'Chauffeur B bekeek de aanvraag voor dienst 12 op 01/07/2026.')] : []);
  });

  it.each([
    ['met dienstnummer en datum', {}, ' voor dienst 12 op 01/07/2026'],
    ['zonder dienstnummer', { shiftLine: undefined }, ' op 01/07/2026'],
    ['zonder datum', { shiftDate: undefined }, ' voor dienst 12'],
    ['zonder allebei', { shiftLine: '', shiftDate: '' }, ''],
  ])('de regel in het logboek, %s: de datum staat er als dag/maand/jaar', async (_wat, velden, slot) => {
    mem.swaps = [ruil({ status: 'pending', ...velden })];
    expect(await doe('bekeken', 'r-1')).toEqual([200, '{"success":true,"nieuw":true}']);
    expect(mem.activity).toEqual([logregel(BEKEKEN, `Chauffeur B bekeek de aanvraag${slot}.`)]);
  });

  it('een tweede keer, ook weken later: niet nieuw, en er komt geen regel bij', async () => {
    mem.swaps = [ruil({ status: 'pending' })];
    await doe('bekeken', 'r-1');
    const verloop = await volgOpslag();
    for (const later of [1000, 40 * 86_400_000]) {
      tik(later);
      expect(await doe('bekeken', 'r-1')).toEqual([200, '{"success":true,"nieuw":false}']);
    }
    const lezingen = [['getSwapsData', { betrokkenUserId: '4' }], ['getSwapVerloopRegels', ['r-1']]];
    expect(verloop).toEqual([...lezingen, ...lezingen]);
    expect(mem.activity).toHaveLength(1);
  });

  it('de regel van een andere ruil telt niet mee, en een andere regel op deze ruil ook niet', async () => {
    mem.swaps = [ruil({ status: 'pending' }), ruil({ id: 'r-2', status: 'pending' })];
    const aangevraagd = (entityId: string) => logregel('Dienstruil aangevraagd', 'Chauffeur A bood een dienst aan voor ruil.', { actorName: 'Chauffeur A', entityId });
    // Bij r-2 staat de regel tussen twee andere in.
    mem.activity = [aangevraagd('r-1'), aangevraagd('r-2'), logregel(BEKEKEN, 'Chauffeur B bekeek de aanvraag.', { entityId: 'r-2' }), aangevraagd('r-2')];
    expect(await doe('bekeken', 'r-1')).toEqual([200, '{"success":true,"nieuw":true}']);
    expect(await doe('bekeken', 'r-2')).toEqual([200, '{"success":true,"nieuw":false}']);
    expect(mem.activity).toHaveLength(5);
  });

  it('de regel telt, wat er ook als naam, rol of tekst bij staat', async () => {
    mem.swaps = [ruil({ status: 'pending' })];
    mem.activity = [logregel(BEKEKEN, '', { actorName: 'Vroegere Naam', actorRole: 'technieker' })];
    expect(await doe('bekeken', 'r-1')).toEqual([200, '{"success":true,"nieuw":false}']);
    expect(mem.activity).toHaveLength(1);
  });

  it('een ruil die niet bestaat geeft hetzelfde antwoord als een ruil van iemand anders: 403', async () => {
    mem.swaps = [ruil({ status: 'pending' })];
    const verloop = await volgOpslag();
    for (const token of ['tok-a', 'tok-planner', 'tok-admin', 'tok-tech']) expect(await doe('bekeken', 'r-1', token), token).toEqual([403, FOUT.bekeken403]);
    expect(await doe('bekeken', 'r-9')).toEqual([403, FOUT.bekeken403]);
    expect(verloop).toEqual(['3', '2', '1', '5', '4'].map((betrokkenUserId) => ['getSwapsData', { betrokkenUserId }]));
    expect(mem.activity).toEqual([]);
  });

  it('leest de eigen ruilen, dan het logboek van deze ruil, en schrijft daarna de regel, zonder iets in het logboek van de server', async () => {
    mem.swaps = [ruil({ status: 'pending' })];
    const logboek = volgLogboek();
    const verloop = await volgOpslag();
    expect(await doe('bekeken', 'r-1')).toEqual([200, '{"success":true,"nieuw":true}']);
    expect(verloop).toEqual([
      ['getSwapsData', { betrokkenUserId: '4' }],
      ['getSwapVerloopRegels', ['r-1']],
      ['logActivity', 'swaps', BEKEKEN, 'Chauffeur B bekeek de aanvraag voor dienst 12 op 01/07/2026.', { type: 'swap', id: 'r-1' }],
    ]);
    expect(logboek()).toEqual([]);
  });
});

describe.each(['gezien', 'bekeken'] as const)('%s: wie het mag, en wat er bij een fout gebeurt', (actie) => {
  const stand = actie === 'gezien' ? 'approved' : 'pending';
  const GOED = actie === 'gezien' ? '{"success":true}' : '{"success":true,"nieuw":true}';
  const [regel, tekst] = actie === 'gezien' ? [BEVESTIGD, 'bevestigde de overgenomen dienst 12 op 2026-07-01.'] : [BEKEKEN, 'bekeek de aanvraag voor dienst 12 op 01/07/2026.'];
  beforeEach(() => { mem.swaps = [ruil({ status: stand })]; });

  it('alleen de collega van die ruil: de aanvrager niet, een derde niet, en een planner of beheerder ook niet', async () => {
    for (const status of actie === 'gezien' ? ['approved', 'completed', 'pending'] : ['pending', 'approved']) {
      mem.swaps = [ruil({ status })];
      const voor = structuredClone(mem.swaps);
      for (const token of ['tok-a', 'tok-tech', 'tok-planner', 'tok-admin']) expect(await doe(actie, 'r-1', token), `${token}, ${status}`).toEqual([403, FOUT[`${actie}403`]]);
      expect(mem.swaps).toEqual(voor);
    }
    expect(mem.activity).toEqual([]);
  });

  it.each([
    ['een chauffeur', '4', 'tok-b', 'Chauffeur B', 'chauffeur'],
    ['een technieker', '5', 'tok-tech', 'Toon Technieker', 'technieker'],
    ['een planner', '2', 'tok-planner', 'Pieter Planner', 'planner'],
    ['een beheerder', '1', 'tok-admin', 'Annelies Admin', 'admin'],
  ])('%s die zelf de collega is mag het, en staat met naam en rol in het logboek', async (_wie, targetDriverId, token, actorName, actorRole) => {
    mem.swaps = [ruil({ status: stand, targetDriverId })];
    expect(await doe(actie, 'r-1', token)).toEqual([200, GOED]);
    expect(mem.activity).toEqual([logregel(regel, `${actorName} ${tekst}`, { actorName, actorRole })]);
  });

  it.each([[undefined, 'Chauffeur'], ['', '']])('een account met naam %j: de regel in het logboek begint met „%s”', async (actorName, staat) => {
    mem.users = mem.users.map((u: any) => (u.id === '4' ? { ...u, name: actorName } : u));
    invalidateUsersCache();
    expect(await doe(actie, 'r-1')).toEqual([200, GOED]);
    expect(mem.activity).toEqual([logregel(regel, `${staat} ${tekst}`, { actorName })]);
  });

  it('wat iemand achter het adres of in de inhoud meestuurt, telt niet mee', async () => {
    mem.swaps = [ruil({ status: stand }), ruil({ id: 'r-2', status: stand })];
    const toen = '2020-01-01T00:00:00.000Z';
    const mee = { id: 'r-2', swapId: 'r-2', namens: '4', userId: '4', targetDriverId: '4', targetSeenAt: toen, gezienOp: toen };
    expect(await doe(actie, 'r-1', 'tok-a', 'POST', mee)).toEqual([403, FOUT[`${actie}403`]]);
    expect(await doe(actie, 'r-1', 'tok-b', 'POST', mee)).toEqual([200, GOED]);
    expect(mem.swaps).toEqual([ruil({ status: stand, ...(actie === 'gezien' ? { targetSeenAt: KLOK_ISO } : {}) }), ruil({ id: 'r-2', status: stand })]);
    expect(mem.activity).toEqual([logregel(regel, `Chauffeur B ${tekst}`)]);
  });

  it('elke soort antwoord heeft dezelfde namen in de kopregels als een antwoord zonder geldige aanmelding', async () => {
    mem.swaps = [ruil({ status: stand }), ruil({ id: 'r-2', status: 'rejected' })];
    const kopregels = async (id: string, token: string) => {
      const res = await stuur(actie, id, token);
      await res.text();
      return [res.status, [...res.headers.keys()]];
    };
    const [geweigerd, gewoon] = await kopregels('r-1', 'onbekend');
    expect(geweigerd).toBe(401);
    for (const [id, token, status] of [['r-1', 'tok-a', 403], ['r-9', 'tok-b', actie === 'gezien' ? 404 : 403], ['r-2', 'tok-b', 409], ['r-1', 'tok-b', 200], ['r-1', 'tok-b', 200]] as const) {
      expect(await kopregels(id, token), `${id}, ${token}`).toEqual([status, gewoon]);
    }
    volgLogboek();
    await volgOpslag({ functie: 'getSwapsData', met: new Error('verbinding weg') });
    expect(await kopregels('r-1', 'tok-b')).toEqual([500, gewoon]);
  });

  it('telt niet mee voor de limiet op nieuwe aanvragen, die vijftien per uur toelaat', async () => {
    const antwoorden = await Promise.all(Array.from({ length: 16 }, () => doe(actie, 'r-1')));
    expect(antwoorden.map(([status]) => status)).toEqual(Array(16).fill(200));
  });

  it('nummers mogen ook als getal bewaard zijn', async () => {
    mem.swaps = [ruil({ id: 17, targetDriverId: 4, status: stand })];
    expect(await doe(actie, '17')).toEqual([200, GOED]);
    expect(mem.activity).toEqual([logregel(regel, `Chauffeur B ${tekst}`, { entityId: '17' })]);
  });

  it('een nummer dat er alleen op lijkt, is een andere ruil', async () => {
    const onbekend = actie === 'gezien' ? [404, FOUT.gezien404] : [403, FOUT.bekeken403];
    for (const id of ['R-1', '%20r-1', 'r-1%20', 'r', 'r-10']) expect(await doe(actie, id), id).toEqual(onbekend);
    expect(mem.activity).toEqual([]);
  });

  it('een andere methode op hetzelfde adres doet niets', async () => {
    const verloop = await volgOpslag();
    for (const method of ['GET', 'PUT', 'PATCH', 'DELETE']) expect((await doe(actie, 'r-1', 'tok-b', method))[0], method).toBe(404);
    expect(verloop).toEqual([]);
  });

  it('een ruil zonder collega is van niemand', async () => {
    mem.swaps = [ruil({ status: stand, targetDriverId: undefined })];
    for (const token of ['tok-a', 'tok-b', 'tok-planner']) expect(await doe(actie, 'r-1', token), token).toEqual([403, FOUT[`${actie}403`]]);
    expect([mem.swaps, mem.activity]).toEqual([[ruil({ status: stand, targetDriverId: undefined })], []]);
  });

  it('zonder geldige aanmelding: 401, en er wordt niets gelezen', async () => {
    const verloop = await volgOpslag();
    expect(await doe(actie, 'r-1', null)).toEqual([401, '{"error":"Niet aangemeld."}']);
    expect(await doe(actie, 'r-1', 'onbekend')).toEqual([401, '{"error":"Ongeldige sessie."}']);
    expect(verloop).toEqual([]);
  });

  it('tijdens het schrijfblok van de onderhoudsmodus: 503, en alleen een beheerder gaat door', async () => {
    mem.appSettings.onderhoud = { actief: true, tekst: 'Even geduld.', schrijfblok: true };
    invalidateOnderhoudCache();
    mem.swaps = [ruil({ status: stand }), ruil({ id: 'r-2', status: stand, targetDriverId: '2' }), ruil({ id: 'r-3', status: stand, targetDriverId: '1' })];
    const verloop = await volgOpslag();
    for (const [id, token] of [['r-1', 'tok-b'], ['r-2', 'tok-planner']]) {
      const [status, antwoord] = await doe(actie, id, token);
      expect([status, JSON.parse(String(antwoord)).code], token).toEqual([503, 'onderhoud']);
    }
    expect(verloop).toEqual([]);
    expect(await doe(actie, 'r-3', 'tok-admin')).toEqual([200, GOED]);
    expect(mem.activity.map((a: any) => a.entityId)).toEqual(['r-3']);
  });

  it('raakt de regel niet bewaard en geeft de opslag die fout niet door, zoals nu, dan is het antwoord toch goed', async () => {
    const laag = (await import('../../api/_lib/storage.js')) as any;
    const zwijgt = vi.spyOn(laag, 'logActivity').mockResolvedValue(undefined);
    spionnen.push(zwijgt);
    expect(await doe(actie, 'r-1')).toEqual([200, GOED]);
    expect(mem.activity).toEqual([]);
    // Daarna opnieuw: bij *bekeken* komt de regel er alsnog, bij *gezien* staat het tijdstip er al.
    zwijgt.mockRestore();
    expect(await doe(actie, 'r-1')).toEqual([200, GOED]);
    expect(mem.activity).toHaveLength(actie === 'gezien' ? 0 : 1);
  });

  const STAPPEN = actie === 'gezien' ? ['getSwapsData', 'markSwapTargetSeen', 'logActivity'] : ['getSwapsData', 'getSwapVerloopRegels', 'logActivity'];
  it.each(STAPPEN)('mislukt %s, dan volgt 500 met één regel in het logboek van de server, en de stappen erna blijven uit', async (functie) => {
    const met = new Error('verbinding weg');
    const verloop = await volgOpslag({ functie, met });
    const logboek = volgLogboek();
    expect(await doe(actie, 'r-1')).toEqual([500, FOUT[`${actie}500`]]);
    expect(logboek()).toEqual([[LOGBOEK[actie], met]]);
    expect(verloop.map(([naam]) => naam)).toEqual(STAPPEN.slice(0, STAPPEN.indexOf(functie) + 1));
    expect(mem.activity).toEqual([]);
    // Bij *gezien* is het tijdstip bewaard als alleen de regel mislukt.
    const bewaard = actie === 'gezien' && functie === 'logActivity';
    expect(mem.swaps).toEqual([ruil({ status: stand, ...(bewaard ? { targetSeenAt: KLOK_ISO } : {}) })]);
    // Daarna opnieuw: de regel komt er alsnog, behalve als het tijdstip er al stond.
    for (const s of spionnen) s.mockRestore();
    expect(await doe(actie, 'r-1')).toEqual([200, GOED]);
    expect(mem.activity).toHaveLength(bewaard ? 0 : 1);
  });
});
