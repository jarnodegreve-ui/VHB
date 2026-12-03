// @vitest-environment node
import { api, baseUrl, mem } from './harnas';
import { describe, expect, it } from 'vitest';

// De feed staat uit zonder eigen secret (fail-closed). accountRoutes leest hem
// bij het laden van de app, en het harnas laadt de app pas in zijn beforeAll:
// hier zetten is dus op tijd.
process.env.CALENDAR_FEED_SECRET = 'test-agenda-secret';

/**
 * De agenda-feed zoals een agenda-app hem ophaalt (03-12): de uren van een
 * dienst dragen de zone van de dienstregeling. Zonder zone las Google Agenda
 * elk uur als GMT en stond elke dienst er een uur te laat.
 */
describe('agenda-feed: de uren dragen de zone', () => {
  /** Het pad van de eigen feed, zoals het portaal het aan de chauffeur geeft. */
  const feedPad = async (token: string) => {
    const links = await api('GET', '/api/calendar-url', { token });
    expect(links.status).toBe(200);
    return new URL(links.json.url).pathname;
  };
  const haalFeed = async (pad: string) => {
    const res = await fetch(`${baseUrl}${pad}`);
    return { status: res.status, type: res.headers.get('content-type'), tekst: await res.text() };
  };

  it('diensten met TZID=Europe/Brussels en dezelfde cijfers als de planning, verlof als hele dag, één zoneblok', async () => {
    mem.planning = [
      // Winter, een dienst in twee delen.
      { id: 'sh-w1', driverId: '3', date: '2026-12-09', line: '12', startTime: '05:10', endTime: '08:30' },
      { id: 'sh-w2', driverId: '3', date: '2026-12-09', line: '12', startTime: '11:40', endTime: '14:05' },
      // Zomer, einde na middernacht in busvak-notatie.
      { id: 'sh-z1', driverId: '3', date: '2026-07-08', line: '14', startTime: '18:40', endTime: '25:10' },
      // Van een collega: staat niet in deze feed.
      { id: 'sh-b1', driverId: '4', date: '2026-12-09', line: '99', startTime: '06:00', endTime: '14:00' },
    ];
    const feed = await haalFeed(await feedPad('tok-a'));
    expect(feed.status).toBe(200);
    expect(feed.type).toMatch(/^text\/calendar/);
    const regels = feed.tekst.split('\r\n');

    expect(regels.filter((r) => /^DT(START|END);TZID=/.test(r)).sort()).toEqual([
      'DTEND;TZID=Europe/Brussels:20260709T011000',
      'DTEND;TZID=Europe/Brussels:20261209T083000',
      'DTEND;TZID=Europe/Brussels:20261209T140500',
      'DTSTART;TZID=Europe/Brussels:20260708T184000',
      'DTSTART;TZID=Europe/Brussels:20261209T051000',
      'DTSTART;TZID=Europe/Brussels:20261209T114000',
    ]);
    // Het goedgekeurde verlof van het harnas (10 t/m 12 augustus) blijft een hele dag, zonder zone.
    expect(regels.filter((r) => /^DT(START|END);VALUE=DATE:/.test(r))).toEqual(['DTSTART;VALUE=DATE:20260810', 'DTEND;VALUE=DATE:20260813']);
    // Geen enkel uur van een dienst zonder zone: kaal zijn alleen de twee regels van het zoneblok.
    expect(regels.filter((r) => /^DT(START|END):/.test(r))).toEqual(['DTSTART:19700329T020000', 'DTSTART:19701025T030000']);
    expect(regels.filter((r) => r === 'BEGIN:VTIMEZONE')).toHaveLength(1);
    expect(regels.filter((r) => r === 'TZID:Europe/Brussels')).toHaveLength(1);
    expect(regels).toContain('X-WR-TIMEZONE:Europe/Brussels');
    expect(regels.indexOf('END:VTIMEZONE')).toBeLessThan(regels.indexOf('BEGIN:VEVENT'));
    expect(feed.tekst).not.toContain('Dienst 99');
  });

  it('een chauffeur zonder diensten of verlof krijgt een geldige lege kalender met het zoneblok', async () => {
    mem.planning = [];
    mem.leave = [];
    const feed = await haalFeed(await feedPad('tok-b'));
    expect(feed.status).toBe(200);
    const regels = feed.tekst.split('\r\n');
    expect(regels[0]).toBe('BEGIN:VCALENDAR');
    expect(regels.filter((r) => r === 'BEGIN:VEVENT')).toHaveLength(0);
    expect(regels[regels.indexOf('END:VTIMEZONE') + 1]).toBe('END:VCALENDAR');
  });

  it('een verkeerd token blijft 404', async () => {
    const pad = await feedPad('tok-a');
    const fout = pad.replace(/[0-9a-f](?=\.ics$)/, (c) => (c === '0' ? '1' : '0'));
    expect((await haalFeed(fout)).status).toBe(404);
  });
});
