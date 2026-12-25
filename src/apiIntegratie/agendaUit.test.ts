// @vitest-environment node
import { createHmac } from 'node:crypto';
import { api, baseUrl } from './harnas';
import { describe, expect, it } from 'vitest';

// Een eigen bestand, want accountRoutes leest het geheim één keer, bij het
// laden van de app: aan en uit passen niet samen in één testbestand.
delete process.env.CALENDAR_FEED_SECRET;
// De andere sleutels van de server staan er wel. Vroeger viel de link op de
// databasesleutel terug: elke link was dan met die sleutel gemaakt.
process.env.SUPABASE_SERVICE_ROLE_KEY = 'databasesleutel';
process.env.SUPABASE_ANON_KEY = 'openbare-sleutel';
const ANDERE_SLEUTELS = [['SUPABASE_SERVICE_ROLE_KEY'], ['SUPABASE_ANON_KEY'], ['CRON_SECRET']];

/**
 * De agenda-link zonder geheim op de server (28C). Dan staat ze uit: niemand
 * krijgt een link, en niemand kan er zelf een maken, niet met een leeg geheim
 * en niet met een andere sleutel van de server.
 */
describe('agenda-link zonder geheim: uit', () => {
  it('niemand krijgt een link, ook de beheerder niet, en het antwoord zegt waarom', async () => {
    for (const token of ['tok-a', 'tok-admin']) {
      const res = await api('GET', '/api/calendar-url', { token });
      expect(res.status).toBe(503);
      expect(res.json).toEqual({ error: 'Agenda-feed is niet geconfigureerd op de server.' });
    }
  });

  const opent = async (geheim: string) => {
    const kenmerk = createHmac('sha256', geheim).update('calendar:3').digest('hex');
    const res = await fetch(`${baseUrl}/api/calendar/3/${kenmerk}.ics`);
    return [res.status, await res.text()];
  };

  it.each(['', 'null', 'undefined'])('een kenmerk dat iemand zelf maakt met het geheim „%s” opent niets', async (geheim) => {
    expect(await opent(geheim)).toEqual([404, 'Not found']);
  });

  it.each(ANDERE_SLEUTELS)('een kenmerk dat met %s gemaakt is, opent ook niets', async (naam) => {
    expect(process.env[naam]).toMatch(/sleutel|secret/);
    expect(await opent(process.env[naam]!)).toEqual([404, 'Not found']);
  });

  it.each(['null', 'undefined', '.ics'])('en het woord „%s” als kenmerk ook niet', async (kenmerk) => {
    const res = await fetch(`${baseUrl}/api/calendar/3/${kenmerk}`);
    expect(res.status).toBe(404);
  });
});
