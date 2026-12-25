// @vitest-environment node
import { createHmac } from 'node:crypto';
import { api, baseUrl, mem } from './harnas';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Zelfde reden als in agenda.test.ts: accountRoutes leest het geheim bij het
// laden van de app, en het harnas laadt de app pas in zijn beforeAll.
const GEHEIM = 'verzonnen-agenda-geheim';
process.env.CALENDAR_FEED_SECRET = GEHEIM;

/**
 * Wie krijgt een agenda, en wat staat erin (28C). De link werkt zonder
 * aanmelding: een agenda-app haalt hem zelf op, en wie de link heeft, leest
 * mee. Daarom ligt hier vast wanneer hij niets meer geeft en wat er nooit in
 * mag staan. De tijdzone staat in agenda.test.ts, de opmaak van het bestand
 * in shared/ics.test.ts.
 */
type Gebeurtenis = Record<string, string>;

/** De kalender zoals een agenda-app hem leest: gevouwen regels weer aaneen, per gebeurtenis de velden. */
const lees = (tekst: string) => {
  const regels = tekst.replace(/\r\n /g, '').split('\r\n');
  const gebeurtenissen: Gebeurtenis[] = [];
  let huidige: Gebeurtenis | null = null;
  for (const regel of regels) {
    if (regel === 'BEGIN:VEVENT') huidige = {};
    else if (regel === 'END:VEVENT') { gebeurtenissen.push(huidige!); huidige = null; }
    else if (huidige) huidige[regel.slice(0, regel.indexOf(':'))] = regel.slice(regel.indexOf(':') + 1);
  }
  return { regels, gebeurtenissen };
};

const padVan = async (token: string) => {
  const links = await api('GET', '/api/calendar-url', { token });
  expect(links.status).toBe(200);
  return new URL(links.json.url).pathname;
};
const haal = async (pad: string) => {
  const res = await fetch(`${baseUrl}${pad}`);
  const tekst = await res.text();
  return { status: res.status, headers: res.headers, tekst, ...lees(tekst) };
};
/** De agenda van chauffeur A (id 3), en een dienst van A op een dag. */
const agendaVanA = async () => haal(await padVan('tok-a'));
const dienst = (id: string, date: string, extra: Record<string, unknown> = {}) =>
  ({ id, driverId: '3', date, line: '2101', startTime: '06:00', endTime: '14:00', ...extra });
const afwezig = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, userId: '3', startDate: '2026-07-01', endDate: '2026-07-03', type: 'betaald_verlof', status: 'approved', comment: '', createdAt: '2026-06-01T08:00:00Z', ...extra });
const titels = (feed: { gebeurtenissen: Gebeurtenis[] }) => feed.gebeurtenissen.map((g) => g.SUMMARY);

afterEach(() => { vi.restoreAllMocks(); });

describe('agenda-link: wie ze krijgt en hoe ze eruitziet', () => {
  it('de link hangt vast aan de persoon en aan het geheim: zolang die gelijk blijven, blijft een abonnement werken', async () => {
    const res = await api('GET', '/api/calendar-url', { token: 'tok-a', headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'portaal.voorbeeld' } });
    expect(res.status).toBe(200);
    const kenmerk = createHmac('sha256', GEHEIM).update('calendar:3').digest('hex');
    expect(res.json).toEqual({
      url: `https://portaal.voorbeeld/api/calendar/3/${kenmerk}.ics`,
      webcal: `webcal://portaal.voorbeeld/api/calendar/3/${kenmerk}.ics`,
      googleUrl: `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(`webcal://portaal.voorbeeld/api/calendar/3/${kenmerk}.ics`)}`,
    });
    expect(JSON.stringify(res.json)).not.toContain(GEHEIM);
  });

  it('achter twee doorgeefposten telt het eerste adres; zonder doorgeefpost het adres van de vraag zelf', async () => {
    const twee = await api('GET', '/api/calendar-url', { token: 'tok-a', headers: { 'x-forwarded-proto': 'https, http', 'x-forwarded-host': 'portaal.voorbeeld , binnen.voorbeeld' } });
    expect(new URL(twee.json.url).origin).toBe('https://portaal.voorbeeld');
    expect(twee.json.webcal).toMatch(/^webcal:\/\/portaal\.voorbeeld\/api\/calendar\/3\//);
    const geen = await api('GET', '/api/calendar-url', { token: 'tok-a' });
    expect(new URL(geen.json.url).origin).toBe(baseUrl);
  });

  it('zonder aanmelding geen link, en iedereen krijgt alleen de eigen', async () => {
    const zonder = await api('GET', '/api/calendar-url');
    expect(zonder.status).toBe(401);
    expect(JSON.stringify(zonder.json)).not.toContain('/api/calendar/');
    const paden = await Promise.all(['tok-a', 'tok-b', 'tok-planner', 'tok-admin'].map(padVan));
    expect(paden.map((p) => p.split('/')[3])).toEqual(['3', '4', '2', '1']);
    expect(new Set(paden.map((p) => p.split('/')[4])).size).toBe(4);
    // Het nummer van een collega in de vraag zetten verandert daar niets aan.
    const metNummer = await api('GET', '/api/calendar-url?userId=4&id=4', { token: 'tok-a' });
    expect(new URL(metNummer.json.url).pathname).toBe(paden[0]);
  });

  it('het kenmerk van een collega opent een andere agenda niet, met of zonder .ics erachter', async () => {
    const [vanA, vanB] = [await padVan('tok-a'), await padVan('tok-b')];
    const kenmerkB = vanB.split('/')[4];
    const vreemd = await haal(`/api/calendar/3/${kenmerkB}`);
    expect([vreemd.status, vreemd.tekst]).toEqual([404, 'Not found']);
    expect((await haal(`/api/calendar/3/${kenmerkB.replace('.ics', '')}`)).status).toBe(404);
    for (const pad of [vanA, vanA.replace('.ics', ''), vanA.replace('.ics', '.ICS')]) expect((await haal(pad)).status).toBe(200);
  });

  it.each([
    ['te kort', (k: string) => k.slice(0, -1)],
    ['te lang', (k: string) => `${k}0`],
    ['alleen .ics', () => '.ics'],
    ['tekens die niet in een kenmerk horen', () => encodeURIComponent('é'.repeat(32))],
  ])('een kenmerk dat %s is, geeft hetzelfde antwoord als een verkeerd kenmerk', async (_naam, maak) => {
    const kenmerk = (await padVan('tok-a')).split('/')[4].replace('.ics', '');
    const res = await haal(`/api/calendar/3/${maak(kenmerk)}`);
    expect([res.status, res.tekst]).toEqual([404, 'Not found']);
  });
});

describe('agenda-link: wie weg is, krijgt niets meer', () => {
  it('een link die eerst werkte stopt zodra iemand niet meer actief is, en werkt weer als dat terug aanstaat', async () => {
    mem.planning = [dienst('sh-1', '2026-06-20')];
    const pad = await padVan('tok-a');
    expect(titels(await haal(pad))).toContain('Dienst 2101');

    const ik = mem.users.find((u: any) => u.id === '3');
    ik.isActive = false;
    const dicht = await haal(pad);
    // Precies hetzelfde antwoord als bij een verkeerde link: wie hem heeft, leest niet dat de persoon bestaat.
    expect([dicht.status, dicht.tekst]).toEqual([404, 'Not found']);
    expect(dicht.headers.get('content-disposition')).toBeNull();

    ik.isActive = true;
    expect(titels(await haal(pad))).toContain('Dienst 2101');
  });

  it('wie verwijderd is, krijgt niets meer, ook al staan de diensten er nog', async () => {
    mem.planning = [dienst('sh-1', '2026-06-20')];
    const pad = await padVan('tok-a');
    mem.users = mem.users.filter((u: any) => u.id !== '3');
    const weg = await haal(pad);
    expect([weg.status, weg.tekst]).toEqual([404, 'Not found']);
  });

  it('een account zonder het veld actief telt als actief', async () => {
    delete mem.users.find((u: any) => u.id === '3').isActive;
    expect((await agendaVanA()).status).toBe(200);
  });
});

describe('agenda: welke diensten erin staan', () => {
  it('een gewone dienst: vast nummer, titel met de lijn, en bus, loop en notitie in de omschrijving', async () => {
    mem.leave = [];
    mem.planning = [
      dienst('sh-1', '2026-06-20', { busNumber: '4711', loopnr: '7' }),
      dienst('sh-2', '2026-06-21', { line: '', serviceNumber: '3105', busNumber: '4712' }),
      dienst('sh-3', '2026-06-22'),
    ];
    mem.planningNotes = [
      { driverId: '3', date: '2026-06-20', note: 'Sleutel ophalen, dan pas vertrekken' },
      { driverId: '3', date: '2026-06-22', note: 'Bus blijft staan' },
      { driverId: '4', date: '2026-06-21', note: 'Notitie van een collega' },
    ];
    const feed = await agendaVanA();
    expect(feed.gebeurtenissen.map(({ UID, SUMMARY, DESCRIPTION, DTSTAMP }) => [UID, SUMMARY, DESCRIPTION, DTSTAMP])).toEqual([
      ['vhb-shift-sh-1@vhb-portaal', 'Dienst 2101', 'Bus 4711 · Loop 7 · Notitie: Sleutel ophalen\\, dan pas vertrekken', '20260615T100000Z'],
      ['vhb-shift-sh-2@vhb-portaal', 'Dienst 3105', 'Bus 4712', '20260615T100000Z'],
      ['vhb-shift-sh-3@vhb-portaal', 'Dienst 2101', 'Notitie: Bus blijft staan', '20260615T100000Z'],
    ]);
    expect(feed.regels).toContain('X-WR-CALNAME:VHB Diensten\\, Chauffeur A');
    expect(feed.tekst).not.toContain('collega');
  });

  it('een dienst zonder begin of zonder einde staat er niet in, de andere van die dag wel', async () => {
    mem.leave = [];
    mem.planning = [
      dienst('sh-leeg', '2026-06-20', { startTime: '', endTime: '' }),
      dienst('sh-geen-begin', '2026-06-20', { startTime: '' }),
      dienst('sh-geen-einde', '2026-06-20', { endTime: null }),
      dienst('sh-ok', '2026-06-20'),
    ];
    expect((await agendaVanA()).gebeurtenissen.map((g) => g.UID)).toEqual(['vhb-shift-sh-ok@vhb-portaal']);
  });

  it('een dienst op een dag van goedgekeurde afwezigheid valt weg, van de eerste tot en met de laatste dag', async () => {
    mem.planning = ['2026-06-30', '2026-07-01', '2026-07-02', '2026-07-03', '2026-07-04'].map((d) => dienst(`sh-${d}`, d));
    mem.leave = [afwezig('l-1', { type: 'ziekte' })];
    const feed = await agendaVanA();
    expect(feed.gebeurtenissen.map((g) => g.UID)).toEqual([
      'vhb-shift-sh-2026-06-30@vhb-portaal', 'vhb-shift-sh-2026-07-04@vhb-portaal', 'vhb-leave-l-1@vhb-portaal',
    ]);
  });

  it('een open of geweigerde aanvraag verandert niets, en die van een collega evenmin', async () => {
    mem.planning = [dienst('sh-1', '2026-07-01')];
    mem.leave = [
      afwezig('l-open', { status: 'pending' }),
      afwezig('l-nee', { status: 'rejected' }),
      afwezig('l-collega', { userId: '4', type: 'ziekte' }),
    ];
    expect(titels(await agendaVanA())).toEqual(['Dienst 2101']);
    // De collega ziet de eigen afwezigheid wel, en niet de dienst van A.
    expect(titels(await haal(await padVan('tok-b')))).toEqual(['Ziek']);
  });
});

describe('agenda: afwezigheid zonder de reden', () => {
  it('elke soort krijgt een kort woord; een soort die het portaal hier niet kent heet gewoon afwezig', async () => {
    mem.planning = [];
    mem.leave = [
      afwezig('l-1'),
      afwezig('l-2', { type: 'klein_verlet', startDate: '2026-07-10', endDate: '2026-07-10' }),
      afwezig('l-3', { type: 'ziekte', startDate: '2026-07-20', endDate: '2026-07-21' }),
      afwezig('l-4', { type: 'iets_anders', startDate: '2026-07-25', endDate: '2026-07-25' }),
    ];
    const feed = await agendaVanA();
    expect(feed.gebeurtenissen.map((g) => [g.UID, g.SUMMARY, g['DTSTART;VALUE=DATE'], g['DTEND;VALUE=DATE']])).toEqual([
      ['vhb-leave-l-1@vhb-portaal', 'Verlof', '20260701', '20260704'],
      ['vhb-leave-l-2@vhb-portaal', 'Klein verlet', '20260710', '20260711'],
      ['vhb-leave-l-3@vhb-portaal', 'Ziek', '20260720', '20260722'],
      ['vhb-leave-l-4@vhb-portaal', 'Afwezig', '20260725', '20260726'],
    ]);
  });

  it('de reden staat nergens in het bestand, en geen enkel ander veld van de aanvraag', async () => {
    mem.planning = [];
    mem.leave = [afwezig('l-1', {
      type: 'klein_verlet', comment: 'Begrafenis van een familielid', reden: 'Begrafenis', rejectionReason: 'Eerst geweigerd',
      decidedBy: 'Pieter Planner', bijlage: 'attest.pdf',
    })];
    const feed = await agendaVanA();
    expect(feed.gebeurtenissen).toHaveLength(1);
    expect(Object.keys(feed.gebeurtenissen[0]).sort()).toEqual(['DTEND;VALUE=DATE', 'DTSTAMP', 'DTSTART;VALUE=DATE', 'SUMMARY', 'UID']);
    expect(feed.tekst).not.toMatch(/begrafenis|familielid|geweigerd|pieter|attest|klein_verlet/i);
  });
});

describe('agenda: als er iets hapert', () => {
  it('zijn de notities niet te lezen, dan komt de agenda toch, alleen zonder notitie', async () => {
    mem.leave = [];
    mem.planning = [dienst('sh-1', '2026-06-20', { busNumber: '4711' })];
    mem.planningNotes = [{ driverId: '3', date: '2026-06-20', note: 'Sleutel ophalen' }];
    const lezing = vi.spyOn(await import('../../api/_lib/storage.js'), 'getPlanningNotes').mockRejectedValue(new Error('relation "planning_notes" does not exist'));
    const feed = await agendaVanA();
    expect(feed.status).toBe(200);
    expect(feed.gebeurtenissen.map((g) => [g.SUMMARY, g.DESCRIPTION])).toEqual([['Dienst 2101', 'Bus 4711']]);
    expect(lezing).toHaveBeenCalledWith({ fromIso: '2026-06-20', toIso: '2026-06-20', driverId: '3' });
  });

  it('de notities worden één keer gevraagd, van de eerste tot de laatste dienst, en zonder diensten helemaal niet', async () => {
    mem.planning = [dienst('sh-3', '2026-08-02'), dienst('sh-1', '2026-06-20'), dienst('sh-2', '2026-07-01')];
    const lezing = vi.spyOn(await import('../../api/_lib/storage.js'), 'getPlanningNotes');
    await agendaVanA();
    expect(lezing.mock.calls).toEqual([[{ fromIso: '2026-06-20', toIso: '2026-08-02', driverId: '3' }]]);
    mem.planning = [];
    await agendaVanA();
    expect(lezing).toHaveBeenCalledTimes(1);
  });

  it('een storing geeft alleen het woord error, de uitleg komt in het logboek van de server', async () => {
    const stil = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pad = await padVan('tok-a');
    mem.planningLezing = 'faalt';
    const kapot = await haal(pad);
    expect([kapot.status, kapot.tekst]).toEqual([500, 'error']);
    expect(kapot.headers.get('content-disposition')).toBeNull();
    expect(stil).toHaveBeenCalledWith('Error building calendar feed:', expect.objectContaining({ message: 'planning: connection failure' }));
  });

  it('het bestand heet vhb-diensten.ics en wordt nergens bewaard, zodat een app altijd de laatste stand haalt', async () => {
    const { headers } = await agendaVanA();
    expect(headers.get('content-type')).toBe('text/calendar; charset=utf-8');
    expect(headers.get('content-disposition')).toBe('inline; filename="vhb-diensten.ics"');
    expect(headers.get('cache-control')).toBe('no-cache, max-age=0');
  });
});
