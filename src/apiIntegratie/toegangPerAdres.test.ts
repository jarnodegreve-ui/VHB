// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestHandler } from 'express';
import { Socket } from 'node:net';
import { api, baseUrl, invalidateUsersCache, mem } from './harnas';
import { vergeetHartslagen } from '../../api/_lib/aanwezigheid';

// De afspraak per methode en pad, los van de registratie in Express.
// Een adres toevoegen? Kies hier de groep, ook als het alleen een tweede naam is.
type Groep = 'open' | 'agenda' | 'cron' | 'laadplein' | 'sessie' | 'chauffeur'
  | 'techniek' | 'staf' | 'beheer' | 'schema';
type Adres = { methode: string; pad: string; groep: Groep };
function lijst(groep: Groep, methodes: Record<string, string>): Adres[] {
  return Object.entries(methodes).flatMap(([methode, paden]) =>
    paden.trim().split(/\s+/).map(pad => ({ methode, pad: '/api/' + pad, groep })));
}

const adressen = [
  ...lijst('open', {
    GET: 'health onderhoud/publiek',
    POST: 'uitnodiging/openen uitnodiging/afronden client-errors csp-report',
  }),
  ...lijst('agenda', { GET: 'calendar/:userId/:token' }),
  ...lijst('cron', { GET: 'cron/backup cron/restore-proef cron/rooster-meldingen cron/error-digest cron/ocpi-sync' }),
  ...lijst('laadplein', { GET: 'ocpi/versions ocpi/2.2.1', POST: 'ocpi/2.2.1/credentials' }),
  ...lijst('schema', { GET: 'health/schema' }), // beheerder of sleutel van de geplande taken
  ...lijst('sessie', {
    GET: `me me/beveiliging me/toestellen calendar-url push/public-key meldingen
      mededeling ritblaadje ritbladen documents diversions updates updates/read onderhoud
      user-expiries users swaps swaps/archief swaps/:id dagtypes
      verlof/limieten verlof/toegang verlof/feestdagen leave leave/bezetting
      planning availability month-planning planning-notes filmnummers vehicles defecten defecten/:id/foto
      dienstopbouw/segmenten dienstopbouw/ritblad`,
    POST: `auth/session push/subscribe push/unsubscribe meldingen/gelezen
      me/toestellen/uitloggen-anderen me/toestellen/:id/uitloggen devices/register
      documents/:id/opened updates/read swaps swaps/:id/gezien swaps/:id/bekeken leave defecten
      defecten/:id/foto`,
    PATCH: 'me/voorkeuren swaps/:id defecten/:id',
    DELETE: 'meldingen defecten/:id/foto',
  }),
  ...lijst('chauffeur', { GET: 'planning/codediensten' }),
  ...lijst('techniek', {
    GET: 'vehicles/:id/werken vehicle-expiries defecten/aantal-open werkprestaties werkprestaties/rapport',
    POST: 'werkprestaties',
    PUT: 'vehicles/:id/vervaldata werkprestaties/:id',
    DELETE: 'werkprestaties/:id',
  }),
  ...lijst('staf', {
    GET: `rapporten/:id mails/verzendlijsten dienstregelingen push/subscribers
      services live-bussen updates/read-counts coverage-expectations coverage-gaps coverage-expectation-check
      ziekte-zonder-registratie planning-presence coverage-advisor coverage-expectations/voorstel
      swaps/uitgevoerd dagtypekalender planning-matrix planning-matrix/history
      planning-matrix/changes-since-import planning-codes activity/:entityType/:entityId
      loon/codes loon/medewerkers loon/instellingen dagafsluiting dagafsluiting/:datum
      loon/export/controle loon/export dienstopbouw/imports dienstopbouw/imports/:id/looncomponenten
      dienstopbouw/imports/:id/loonparameters dienstopbouw/dagtypes`,
    POST: `diversions/:id/mail dienstregelingen diversions diversions/one diversions/:id/bijlage
      services updates updates/one updates/:id/bijlage send-urgent-update-email
      coverage-advisor/batch leave/sick-report planning planning-matrix/import planning-matrix/preview
      planning/sync-from-matrix planning-codes planning/assign-service vehicles
      loon/medewerkers/import dagafsluiting/:datum/openen dagafsluiting/:datum/rijen
      dagafsluiting/:datum/planning-overnemen dagafsluiting/:datum/afsluiten dagafsluiting/:datum/heropenen
      dienstopbouw/imports dienstopbouw/imports/:id/activeren dienstopbouw/imports/:id/afleiden-looncodes`,
    PATCH: 'dienstregelingen/:id leave/:id',
    PUT: `diversions/:id updates/:id coverage-expectations user-expiries planning-notes vehicles/:id
      loon/codes/:code loon/medewerkers/:userId dagafsluiting/:datum/rijen/:id dienstopbouw/dagtypes/:code`,
    DELETE: `diversions/:id diversions/:id/bijlage/:slot updates/:id updates/:id/bijlage/:slot
      vehicles/:id loon/codes/:code dagafsluiting/:datum/rijen/:id dienstopbouw/imports/:id`,
  }),
  ...lijst('beheer', {
    GET: `mails mails/voorbeeld/:soort ocpi/status ocpi/verbruik ocpi/maandverbruik
      ocpi/maand ocpi/historiek ocpi/sessies ocpi/dag ocpi/export ocpi/dashboard
      backup devices devices/gate users/uitnodigingen health/details activity activity/logins
      activity/presence client-errors`,
    POST: `mails/eigen ritblaadje documents documents/broadcast ocpi/register ocpi/sync restore
      devices/gate devices/approve devices/revoke devices/delete devices/rename users/uitnodigen
      admin/users/:id/mfa-reset admin/users/reset-password users users/one users/:id/uitdienst
      admin/shift-swap planning-matrix/restore health/echo admin/test-email client-errors/status`,
    PUT: `mails/instellingen mails/verzendlijsten mededeling users/:id dagtypekalender
      verlof/toegang verlof/limieten verlof/feestdagen filmnummers onderhoud loon/instellingen`,
    PATCH: 'dagtypekalender/:datum',
    DELETE: 'dienstregelingen/:id ritblaadje documents/:id users/:id',
  }),
];

// Stop bij de ingang van de laatste handler. Zo draaien de echte poorten,
// zonder bijvoorbeeld een import of een synchronisatie te starten. Bij een
// controle IN de handler draaien we ook die, met de opslag van het harnas.
type Route = { path: string | string[]; stack: { method: string; handle: RequestHandler }[] };
const eigenControle = new Set([
  '/api/calendar/:userId/:token', '/api/calendar-url', '/api/health/schema',
  '/api/activity/:entityType/:entityId', '/api/planning/codediensten', '/api/month-planning',
]);
const geregistreerd: string[] = [];
const herstel: (() => void)[] = [];
const buiten: string[] = [];
let resetTellers: () => void;
let begin: typeof mem;

// Alleen de toegangscontrole van health/schema, met een leeg register.
vi.mock('../../api/_lib/schemaProbes.js', () => ({ TABLE_PROBES: [], RPC_PROBES: [] }));
vi.stubEnv('CALENDAR_FEED_SECRET', 'fictieve-testagenda');
// Ook een aanvraag via http(s) in plaats van fetch mag niet naar buiten.
const verbinden = Socket.prototype.connect;
vi.spyOn(Socket.prototype, 'connect').mockImplementation(function (this: Socket, ...args) {
  const doel = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof doel === 'object' ? doel.host : args[1];
  const poort = typeof doel === 'object' ? doel.port : doel;
  if (!baseUrl || host !== '127.0.0.1' || String(poort) !== new URL(baseUrl).port) {
    buiten.push('andere verbinding');
    throw new Error('Alleen de lokale testserver is toegestaan');
  }
  return Reflect.apply(verbinden, this, args);
});

const ophalen = globalThis.fetch;
vi.stubGlobal('fetch', (async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (!baseUrl || url.origin !== baseUrl) {
    buiten.push(url.origin);
    throw new Error('Alleen de lokale testserver is toegestaan');
  }
  return ophalen(input, { ...init, redirect: 'error' });
}) satisfies typeof fetch);

beforeAll(async () => {
  const app = (await import('../../api/index')).default;
  const opslag = await import('../../api/_lib/storage');
  vi.spyOn(opslag, 'getCronHeartbeats').mockResolvedValue({});
  vi.spyOn(opslag, 'getOcpiRegistration').mockResolvedValue(null);
  resetTellers = (await import('../../api/_lib/rateLimit')).resetAllRateLimiters;
  for (const { route } of app._router.stack as { route?: Route }[]) {
    if (!route || route.path === '/api/*') continue;
    const paden = [route.path].flat();
    const methodes = new Set(route.stack.map(laag => laag.method?.toUpperCase() ?? 'ALL'));
    for (const pad of paden) {
      for (const methode of methodes) geregistreerd.push(methode + ' ' + pad);
    }
    if (paden.some(pad => eigenControle.has(pad) || pad.startsWith('/api/cron/'))) continue;
    const laatste = route.stack.at(-1)!;
    const origineel = laatste.handle;
    herstel.push(() => { laatste.handle = origineel; });
    laatste.handle = (req, res) => {
      res.set('X-Test-Route', [req.route.path].flat().join(' ')).status(204).end();
    };
  }
});

beforeEach(() => {
  mem.users.push({ id: '5', name: 'Test Techniek', email: 'tech@vhb.be', role: 'technieker', isActive: true });
  mem.users.find(u => u.id === '4').ookTechnieker = true;
  // Bestaande sessies met al gekoppeld account, ook bij de medewerker uit dienst.
  for (const wie of rollen) mem.users.find(u => u.id === ids[wie]).authId = 'auth-' + personen[wie];
  mem.loonRijen.schema_migraties = [];
  mem.loonRijen.vehicle_expiries = [];
  mem.loonRijen.vehicles = [];
  begin = structuredClone(mem);
});

afterAll(() => {
  for (const terug of herstel) terug();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  expect(buiten, 'Er ging een vraag buiten de testserver').toEqual([]);
});

const personen = {
  niemand: '', verlopen: 'tok-verlopen', onbekend: 'tok-bestaat-niet', inactief: 'tok-a',
  chauffeur: 'tok-a', dubbel: 'tok-b', technieker: 'tok-tech', planner: 'tok-planner', beheerder: 'tok-admin',
};
type Wie = keyof typeof personen;
const rollen = ['chauffeur', 'dubbel', 'technieker', 'planner', 'beheerder'] as const;
type Rol = typeof rollen[number];
const ids = { chauffeur: '3', dubbel: '4', technieker: '5', planner: '2', beheerder: '1' };
const mag: Record<Rol, Groep[]> = {
  chauffeur: ['sessie', 'chauffeur'],
  dubbel: ['sessie', 'chauffeur', 'techniek'],
  technieker: ['sessie', 'techniek'],
  planner: ['sessie', 'techniek', 'staf'],
  beheerder: ['sessie', 'techniek', 'staf', 'beheer', 'schema'],
};
type Situatie = {
  mfa?: boolean;
  toestel?: 'onbekend' | 'pending' | 'revoked';
  goedkeuringUit?: boolean;
  onderhoud?: boolean;
  storing?: boolean;
};

function klaarzetten(wie: Wie, s: Situatie = {}) {
  Object.assign(mem, structuredClone(begin));
  resetTellers();
  vergeetHartslagen();
  invalidateUsersCache(); // wist ook de toestel-, onderhouds- en verlofcache
  vi.stubEnv('MFA_STAF', s.mfa ? 'aan' : 'uit');
  mem.appSettings.device_gate = { enabled: !s.goedkeuringUit };
  mem.appSettings.onderhoud = { actief: !!s.onderhoud, schrijfblok: true };
  mem.usersFaalt = !!s.storing;
  if (wie === 'inactief') mem.users.find(u => u.id === '3').isActive = false;
  mem.devices = s.toestel === 'onbekend' ? [] : mem.users.map(u => ({
    ...begin.devices[0], userId: u.id, status: s.toestel ?? 'approved',
  }));
}

const zonderMfa = ['/api/me', '/api/me/beveiliging', '/api/auth/session', '/api/devices/register', '/api/client-errors'];
const zonderToestel = ['/api/auth/session', '/api/devices/register'];
const tijdensOnderhoud = ['/api/devices/register', '/api/client-errors', '/api/csp-report'];

function verwacht({ methode, pad, groep }: Adres, wie: Wie, s: Situatie): string {
  if (groep === 'open') return 'door';
  if (groep === 'agenda') return '404';
  if (groep === 'cron' || groep === 'laadplein') return '401';
  if (wie === 'niemand' || wie === 'verlopen' || wie === 'onbekend') return '401';
  if (wie === 'inactief') return '403 Dit account is gedeactiveerd.';
  if (s.storing) return '503 auth_unavailable';
  const staf = wie === 'planner' || wie === 'beheerder';
  if (s.onderhoud && methode !== 'GET' && wie !== 'beheerder'
    && !pad.startsWith('/api/auth/') && !tijdensOnderhoud.includes(pad)) return '503 onderhoud';
  if (s.mfa && staf && !zonderMfa.includes(pad)) return '403 mfa_required';
  if (!zonderToestel.includes(pad)) {
    if (s.toestel === 'revoked') return '403 device_revoked';
    if (!staf && !s.goedkeuringUit && s.toestel) return s.toestel === 'pending' ? '403 device_pending' : '403 device_unknown';
  }
  if (!mag[wie].includes(groep)) return groep === 'schema' ? '403 Alleen voor admins.' : '403 Onvoldoende rechten.';
  return eigenControle.has(pad) ? '200' : 'door';
}

function voorbeeld(pad: string, wie: Wie) {
  const id = wie in ids ? ids[wie as Rol] : '3';
  if (pad === '/api/planning/codediensten') return pad + '?driverId=' + id;
  if (pad === '/api/month-planning') return pad + '?month=2026-06';
  return pad.replace(':entityType', 'shift').replace(':userId', id).replace(/:\w+/g, 'proef');
}

type Antwoord = Awaited<ReturnType<typeof api>>;
function uitkomst(res: Antwoord, pad: string) {
  if (res.status === 204 && res.headers.get('x-test-route')?.split(' ').includes(pad)) return 'door';
  if (res.status === 403 || res.status === 503) return res.status + ' ' + (res.json?.code ?? res.json?.error);
  if (res.status === 404 && res.json?.error?.includes('not found on server')) return 'onbekend adres';
  return String(res.status);
}

const naam = ({ methode, pad }: Adres) => methode + ' ' + pad;
const metSessie = adressen.filter(a => !['open', 'agenda', 'cron', 'laadplein'].includes(a.groep));

// Bij een ongeldige sessie mag zelfs de aanwezigheid niet genoteerd zijn.
// Set en Map van de nagebootste opslag tellen ook mee.
const moment = () => JSON.stringify(mem, (_, v) => v instanceof Map || v instanceof Set ? [...v] : v);

async function controleer(a: Adres, wie: Wie, s: Situatie) {
  klaarzetten(wie, s);
  const eis = verwacht(a, wie, s);
  const voor = !(wie in ids) || s.storing ? moment() : null;
  const label = naam(a) + ' voor ' + wie + ' ' + JSON.stringify(s);
  const res = await api(a.methode, voorbeeld(a.pad, wie), { token: personen[wie], revisie: null });
  const kreeg = uitkomst(res, a.pad);
  if (kreeg !== eis) throw new Error(label + ' verwacht ' + eis + ', kreeg ' + kreeg);
  if (voor !== null && voor !== moment()) throw new Error(label + ' verwacht ongewijzigde opslag, kreeg een wijziging');
}

describe('Toegang per adres', () => {
  it('vraagt bij elke wijziging van de serverlijst een bewuste keuze', async () => {
    const app = (await import('../../api/index')).default;
    const zonderRoute = (app._router.stack as { route?: Route }[]).filter(laag => !laag.route);
    // Express (2), meting, cache, herkomst, vraaginhoud, rem en foutafhandeling.
    expect(zonderRoute, 'Nieuw onderdeel zonder eigen route. Meld een nieuw adres rechtstreeks aan of neem het hier bewust op.').toHaveLength(8);
    const verwacht = adressen.map(naam);
    const nieuw = geregistreerd.filter(a => !verwacht.includes(a));
    const weg = verwacht.filter(a => !geregistreerd.includes(a));
    expect(geregistreerd.sort(), [
      'Nieuw: ' + nieuw.join(', ') + '. Kies wie dit mag gebruiken en voeg het toe aan de juiste groep.',
      'Verdwenen: ' + weg.join(', ') + '. Controleer de registratie en pas de lijst bewust aan.',
    ].join('\n')).toEqual(verwacht.sort());
    klaarzetten('niemand');
    expect((await api('GET', '/api/onbekend-voor-de-test')).status).toBe(404);
  });

  // Kleine reeksen zodat ook een tragere runner ruim binnen de tijd blijft.
  function reeks(titel: string, wie: Wie, lijst: Adres[], s: Situatie = {}) {
    for (let i = 0; i < lijst.length; i += 110) {
      const deel = lijst.slice(i, i + 110);
      it(`${titel} · ${wie} · ${i + 1} tot ${i + deel.length}`, async ({ onTestFinished }) => {
        if (s.storing) {
          const meld = console.error;
          const log = vi.spyOn(console, 'error').mockImplementation((...args) => {
            if (args[0] !== 'Profiel-lezing in authenticate mislukt:') meld(...args);
          });
          onTestFinished(() => { log.mockRestore(); });
        }
        for (const adres of deel) await controleer(adres, wie, s);
      });
    }
  }

  for (const wie of Object.keys(personen) as Wie[]) reeks('normaal', wie, adressen);
  for (const wie of ['chauffeur', 'planner', 'beheerder'] as const) {
    reeks('tweede stap verplicht', wie, metSessie, { mfa: true });
    reeks('onderhoud met schrijfblok', wie, adressen, { onderhoud: true });
  }
  const uitzonderingen = metSessie.filter(a => zonderToestel.includes(a.pad)
    || ['/api/me', '/api/werkprestaties', '/api/services', '/api/devices'].includes(a.pad));
  for (const wie of rollen) {
    reeks('gebruikers onleesbaar', wie, metSessie, { storing: true });
    for (const toestel of ['onbekend', 'pending', 'revoked'] as const) {
      for (const goedkeuringUit of [false, true]) {
        const alle = wie === 'chauffeur' && !goedkeuringUit;
        reeks(`toestel ${toestel}, goedkeuring ${goedkeuringUit ? 'uit' : 'aan'}`, wie,
          alle ? metSessie : uitzonderingen, { toestel, goedkeuringUit });
      }
    }
  }

  it('controleert de eigen sleutels afzonderlijk van de portaalrollen', async () => {
    for (const a of adressen.filter(a => ['schema', 'cron', 'laadplein'].includes(a.groep))) {
      const leverancier = a.groep === 'laadplein';
      for (const geldig of [false, true]) {
        klaarzetten('niemand');
        const sleutel = geldig ? (leverancier ? 'test-token-a' : 'test-cron-secret') : 'fout';
        const Authorization = leverancier ? 'Token ' + Buffer.from(sleutel).toString('base64') : 'Bearer ' + sleutel;
        const res = await api(a.methode, a.pad, { headers: { Authorization } });
        expect(uitkomst(res, a.pad), naam(a) + (geldig ? ' met testsleutel' : ' met ongeldige sleutel'))
          .toBe(!geldig ? '401' : leverancier ? 'door' : '200');
      }
    }
  });

  it('gebruikt de persoonlijke agendasleutel alleen voor de eigenaar', async () => {
    klaarzetten('chauffeur');
    const { json } = await api('GET', '/api/calendar-url', { token: personen.chauffeur });
    const pad = new URL(json.url).pathname;
    for (const [vraag, status] of [[pad, 200], [pad.replace('/3/', '/4/'), 404]] as const) {
      klaarzetten('niemand');
      expect((await api('GET', vraag)).status, 'GET /api/calendar/:userId/:token zonder sessie').toBe(status);
    }
  });

  for (const wie of rollen) {
    it('controleert de grenzen in de route zelf voor ' + wie, async () => {
      const staf = wie === 'planner' || wie === 'beheerder';
      const vragen = [
        ['/api/activity/user/3', wie === 'beheerder' ? 200 : 403],
        ['/api/month-planning?month=2026-06&format=summary', staf ? 200 : 403],
        ['/api/month-planning?month=2026-06&format=xlsx', staf ? 200 : 403],
        ['/api/planning/codediensten?driverId=ander', 403],
      ] as const;
      for (const [pad, status] of vragen) {
        klaarzetten(wie);
        expect((await api('GET', pad, { token: personen[wie] })).status, 'GET ' + pad + ' voor ' + wie).toBe(status);
      }
    });
  }
});
