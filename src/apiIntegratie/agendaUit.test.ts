// @vitest-environment node
import { createHmac } from 'node:crypto';
import { api, baseUrl } from './harnas';
import { describe, expect, it } from 'vitest';

// Een eigen bestand, want accountRoutes leest het geheim één keer, bij het
// laden van de app: aan en uit passen niet samen in één testbestand.
delete process.env.CALENDAR_FEED_SECRET;

/**
 * De agenda-link zonder geheim op de server (28C). Dan staat ze uit: niemand
 * krijgt een link, en niemand kan er zelf een maken met een leeg geheim.
 */
describe('agenda-link zonder geheim: uit', () => {
  it('niemand krijgt een link, ook de beheerder niet, en het antwoord zegt waarom', async () => {
    for (const token of ['tok-a', 'tok-admin']) {
      const res = await api('GET', '/api/calendar-url', { token });
      expect(res.status).toBe(503);
      expect(res.json).toEqual({ error: 'Agenda-feed is niet geconfigureerd op de server.' });
    }
  });

  it.each(['', 'null', 'undefined'])('een kenmerk dat iemand zelf maakt met het geheim „%s” opent niets', async (geheim) => {
    const kenmerk = createHmac('sha256', geheim).update('calendar:3').digest('hex');
    const res = await fetch(`${baseUrl}/api/calendar/3/${kenmerk}.ics`);
    expect([res.status, await res.text()]).toEqual([404, 'Not found']);
  });

  it.each(['null', 'undefined', '.ics'])('en het woord „%s” als kenmerk ook niet', async (kenmerk) => {
    const res = await fetch(`${baseUrl}/api/calendar/3/${kenmerk}`);
    expect(res.status).toBe(404);
  });
});
