// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { AGENDA_TIJDZONE, VTIMEZONE_REGELS, metTijdzone } from '../api/_lib/agendaTijdzone';
import { buildCalendar, type IcsEvent } from '../shared/ics';

/**
 * De tijdzone in de agenda-feed (03-12): Google Agenda las een uur zonder
 * zone als GMT en toonde elke dienst een uur te laat. De feed zet de zone er
 * nu bij; de cijfers van elk uur blijven wat de bouwer schreef.
 */
const OPTIES = { calName: 'VHB Diensten, Chauffeur A', dtstamp: '20261203T120000Z' };

const dienst = (over: Partial<IcsEvent> = {}): IcsEvent => ({
  uid: 'vhb-shift-1@vhb-portaal', date: '2026-12-09', startTime: '05:10', endTime: '08:30', summary: 'Dienst 12', ...over,
});
const verlof = (over: Partial<IcsEvent> = {}): IcsEvent => ({
  uid: 'vhb-leave-1@vhb-portaal', date: '2026-12-21', endDate: '2026-12-23', startTime: '00:00', endTime: '00:00', allDay: true, summary: 'Verlof', ...over,
});

const regelsVan = (ics: string) => ics.split('\r\n');
/** De feed zonder wat `metTijdzone` toevoegde: dat moet weer de bouwer zijn. */
const zonderZone = (ics: string) => {
  const regels = regelsVan(ics);
  const start = regels.indexOf(`X-WR-TIMEZONE:${AGENDA_TIJDZONE}`);
  expect(start).toBeGreaterThan(-1);
  regels.splice(start, 1 + VTIMEZONE_REGELS.length);
  return regels.map((r) => r.replace(`;TZID=${AGENDA_TIJDZONE}:`, ':')).join('\r\n');
};

describe('metTijdzone', () => {
  const events = [
    dienst(),
    dienst({ uid: 'vhb-shift-2@vhb-portaal', startTime: '11:40', endTime: '14:05' }),
    // Zomertijd, een nachtdienst en busvak-notatie: de dag schuift zoals in de bouwer.
    dienst({ uid: 'vhb-shift-3@vhb-portaal', date: '2026-07-08', startTime: '22:10', endTime: '02:16' }),
    dienst({ uid: 'vhb-shift-4@vhb-portaal', date: '2026-07-09', startTime: '24:30', endTime: '26:16' }),
    verlof(),
  ];
  const kaal = buildCalendar(events, OPTIES);
  const feed = metTijdzone(kaal);
  const regels = regelsVan(feed);

  it('elke dienst draagt de zone op begin en einde, met dezelfde cijfers als de bouwer', () => {
    const metZone = regels.filter((r) => /^DT(START|END);TZID=/.test(r));
    expect(metZone).toEqual([
      'DTSTART;TZID=Europe/Brussels:20261209T051000', 'DTEND;TZID=Europe/Brussels:20261209T083000',
      'DTSTART;TZID=Europe/Brussels:20261209T114000', 'DTEND;TZID=Europe/Brussels:20261209T140500',
      'DTSTART;TZID=Europe/Brussels:20260708T221000', 'DTEND;TZID=Europe/Brussels:20260709T021600',
      'DTSTART;TZID=Europe/Brussels:20260710T003000', 'DTEND;TZID=Europe/Brussels:20260710T021600',
    ]);
    // Dezelfde cijfers, in dezelfde volgorde, als wat de bouwer zonder zone schreef.
    expect(metZone.map((r) => r.replace(';TZID=Europe/Brussels', ''))).toEqual(regelsVan(kaal).filter((r) => /^DT(START|END):\d{8}T/.test(r)));
  });

  it('drie soorten DTSTART, elk geteld: diensten met zone, een hele dag zonder, en de twee van het zoneblok kaal', () => {
    expect(regels.filter((r) => r.startsWith('DTSTART;TZID=Europe/Brussels:'))).toHaveLength(4);
    expect(regels.filter((r) => r.startsWith('DTEND;TZID=Europe/Brussels:'))).toHaveLength(4);
    expect(regels.filter((r) => r.startsWith('DTSTART;VALUE=DATE:'))).toEqual(['DTSTART;VALUE=DATE:20261221']);
    expect(regels.filter((r) => r.startsWith('DTEND;VALUE=DATE:'))).toEqual(['DTEND;VALUE=DATE:20261224']);
    // Kaal blijven alleen de twee regels die zeggen wanneer zomer- en wintertijd beginnen.
    expect(regels.filter((r) => /^DT(START|END):/.test(r))).toEqual(['DTSTART:19700329T020000', 'DTSTART:19701025T030000']);
    const blok = regels.slice(regels.indexOf('BEGIN:VTIMEZONE'), regels.indexOf('END:VTIMEZONE') + 1);
    expect(blok).toEqual([...VTIMEZONE_REGELS]);
  });

  it('het zoneblok staat één keer, na de eigenschappen van de kalender en vóór de eerste gebeurtenis', () => {
    expect(regels.filter((r) => r === 'BEGIN:VTIMEZONE')).toHaveLength(1);
    expect(regels.filter((r) => r.startsWith('X-WR-TIMEZONE:'))).toEqual(['X-WR-TIMEZONE:Europe/Brussels']);
    const zone = regels.indexOf('X-WR-TIMEZONE:Europe/Brussels');
    expect(regels[zone - 1]).toBe('REFRESH-INTERVAL;VALUE=DURATION:PT1H');
    expect(regels[zone + 1]).toBe('BEGIN:VTIMEZONE');
    expect(regels[zone + 1 + VTIMEZONE_REGELS.length]).toBe('BEGIN:VEVENT');
    // De zone die de diensten noemen is de zone die het blok beschrijft.
    expect(regels).toContain(`TZID:${AGENDA_TIJDZONE}`);
  });

  it('al de rest gaat regel voor regel ongewijzigd door', () => {
    expect(zonderZone(feed)).toBe(kaal);
    expect(feed.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(feed).not.toMatch(/[^\r]\n/);
    for (const regel of regels) expect(regel.length).toBeLessThanOrEqual(75);
  });

  it('een kalender zonder gebeurtenissen krijgt het zoneblok ook, vóór het einde', () => {
    const leeg = metTijdzone(buildCalendar([], OPTIES));
    const r = regelsVan(leeg);
    expect(r.filter((x) => x === 'BEGIN:VTIMEZONE')).toHaveLength(1);
    expect(r[r.indexOf('END:VTIMEZONE') + 1]).toBe('END:VCALENDAR');
    expect(zonderZone(leeg)).toBe(buildCalendar([], OPTIES));
  });

  it('een kalender met alleen een hele dag krijgt geen enkele zone op die dag', () => {
    const alleenVerlof = metTijdzone(buildCalendar([verlof()], OPTIES));
    expect(alleenVerlof).not.toMatch(/^DT(START|END);TZID=/m);
    expect(alleenVerlof).toContain('DTSTART;VALUE=DATE:20261221');
  });

  it('tekst die op een tijdregel lijkt blijft tekst: een notitie met een nieuwe regel of een gevouwen omschrijving', () => {
    // Een nieuwe regel in een notitie wordt door de bouwer ontsnapt en staat dus nooit vooraan.
    const metRegel = metTijdzone(buildCalendar([dienst({ description: 'Notitie: let op\nDTSTART:20991231T235900' })], OPTIES));
    expect(metRegel).toContain('DESCRIPTION:Notitie: let op\\nDTSTART:20991231T235900');
    expect(metRegel).not.toContain('TZID=Europe/Brussels:20991231T235900');
    // Zo lang dat de vouw precies vóór "DTSTART:…" valt: de vervolgregel begint met een spatie.
    const vulling = 'x'.repeat(75 - 'DESCRIPTION:'.length);
    const gevouwen = metTijdzone(buildCalendar([dienst({ description: `${vulling}DTSTART:20991231T235900` })], OPTIES));
    expect(regelsVan(gevouwen)).toContain(' DTSTART:20991231T235900');
    expect(gevouwen).not.toContain('TZID=Europe/Brussels:20991231T235900');
    expect(regelsVan(gevouwen).filter((r) => r.startsWith('DTSTART;TZID='))).toEqual(['DTSTART;TZID=Europe/Brussels:20261209T051000']);
  });

  it('een tweede keer toepassen verandert niets: één zoneblok, de regels van het blok blijven kaal', () => {
    expect(metTijdzone(feed)).toBe(feed);
    expect(regelsVan(metTijdzone(metTijdzone(kaal))).filter((r) => r === 'BEGIN:VTIMEZONE')).toHaveLength(1);
  });

  it('een losse wagenterugloop of een Unicode-regelscheiding in een notitie maakt van de tekst erna geen tijdregel', () => {
    // De bouwer ontsnapt alleen \n; deze tekens blijven rauw in de regel staan. Voor de feed is het
    // dan nog altijd één regel die met DESCRIPTION begint: er komt geen zone op.
    for (const scheiding of ['\r', '\u2028', '\u2029']) {
      const uit = metTijdzone(buildCalendar([dienst({ description: `Notitie: let op${scheiding}DTSTART:20991231T235900` })], OPTIES));
      expect(uit).toContain(`let op${scheiding}DTSTART:20991231T235900`);
      expect(uit).not.toContain('TZID=Europe/Brussels:20991231T235900');
      expect(uit.split('\r\n').filter((r) => r.startsWith('DTSTART;TZID='))).toEqual(['DTSTART;TZID=Europe/Brussels:20261209T051000']);
    }
  });

  it('de twee beginregels van het zoneblok vallen zelf op de laatste zondag van hun maand, op het uur van de wissel', () => {
    const begin = VTIMEZONE_REGELS.filter((r) => r.startsWith('DTSTART:')).map((r) => /^DTSTART:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})00$/.exec(r)!.slice(1).map(Number));
    expect(begin).toHaveLength(2);
    for (const [jaar, maand, dag] of begin) {
      const datum = new Date(Date.UTC(jaar, maand - 1, dag));
      expect(datum.getUTCDay()).toBe(0);
      // Zeven dagen later is het een andere maand: het is de laatste zondag.
      expect(new Date(Date.UTC(jaar, maand - 1, dag + 7)).getUTCMonth()).not.toBe(maand - 1);
    }
    expect(begin.map(([, maand, , uur, minuut]) => [maand, uur, minuut])).toEqual([[3, 2, 0], [10, 3, 0]]);
  });

  /**
   * Wat het zoneblok ZEGT, getoetst aan de tijdzonedatabase van Node: een
   * agenda-app die `Europe/Brussels` niet kent, rekent met dit blok. De regels
   * worden uit het blok zelf gelezen (maand, "laatste zondag", uur, de twee
   * verschuivingen), dus een tikfout daar geeft hier een ander uur.
   */
  it('het zoneblok geeft voor elk uur van 2026 t/m 2035 dezelfde verschuiving als Europe/Brussels', () => {
    const deel = (naam: 'DAYLIGHT' | 'STANDARD') => {
      const r = VTIMEZONE_REGELS.slice(VTIMEZONE_REGELS.indexOf(`BEGIN:${naam}`) + 1, VTIMEZONE_REGELS.indexOf(`END:${naam}`));
      const waarde = (sleutel: string) => r.find((x) => x.startsWith(`${sleutel}:`))!.slice(sleutel.length + 1);
      const minuten = (v: string) => (v[0] === '-' ? -1 : 1) * (Number(v.slice(1, 3)) * 60 + Number(v.slice(3, 5)));
      const regel = /^FREQ=YEARLY;BYMONTH=(\d+);BYDAY=-1SU$/.exec(waarde('RRULE'))!;
      const start = /^\d{8}T(\d{2})(\d{2})00$/.exec(waarde('DTSTART'))!;
      return { maand: Number(regel[1]), uur: Number(start[1]), minuut: Number(start[2]), van: minuten(waarde('TZOFFSETFROM')), naar: minuten(waarde('TZOFFSETTO')) };
    };
    const zomer = deel('DAYLIGHT');
    const winter = deel('STANDARD');
    /** Het moment (UTC, ms) waarop de regel in `jaar` ingaat: de laatste zondag van de maand, op het kloktijd-uur van vóór de wissel. */
    const wissel = (d: ReturnType<typeof deel>, jaar: number) => {
      const laatste = new Date(Date.UTC(jaar, d.maand, 0));
      const zondag = laatste.getUTCDate() - laatste.getUTCDay();
      return Date.UTC(jaar, d.maand - 1, zondag, d.uur, d.minuut) - d.van * 60_000;
    };
    const volgensBlok = (ms: number) => {
      const jaar = new Date(ms).getUTCFullYear();
      return ms >= wissel(zomer, jaar) && ms < wissel(winter, jaar) ? zomer.naar : winter.naar;
    };
    const klok = new Intl.DateTimeFormat('en-GB', { timeZone: AGENDA_TIJDZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    const volgensDatabase = (ms: number) => {
      const p = Object.fromEntries(klok.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
      return (Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute)) - ms) / 60_000;
    };
    const afwijkend: string[] = [];
    for (let ms = Date.UTC(2026, 0, 1); ms < Date.UTC(2036, 0, 1); ms += 3_600_000) {
      if (volgensBlok(ms) !== volgensDatabase(ms)) afwijkend.push(new Date(ms).toISOString());
    }
    expect(afwijkend).toEqual([]);
    // De ijkpunten van de melding: winter één uur vóór GMT, zomer twee.
    expect(volgensBlok(Date.UTC(2026, 11, 2, 4, 1))).toBe(60);
    expect(volgensBlok(Date.UTC(2026, 6, 8, 3, 1))).toBe(120);
    // De wissels van 2026: zondag 29 maart en zondag 25 oktober, allebei om 01:00 GMT.
    expect(new Date(wissel(zomer, 2026)).toISOString()).toBe('2026-03-29T01:00:00.000Z');
    expect(new Date(wissel(winter, 2026)).toISOString()).toBe('2026-10-25T01:00:00.000Z');
  });

  it('het zoneblok is letterlijk dat van Midden-Europa: laatste zondag van maart en van oktober', () => {
    expect([...VTIMEZONE_REGELS]).toEqual([
      'BEGIN:VTIMEZONE',
      'TZID:Europe/Brussels',
      'X-LIC-LOCATION:Europe/Brussels',
      'BEGIN:DAYLIGHT',
      'TZOFFSETFROM:+0100',
      'TZOFFSETTO:+0200',
      'TZNAME:CEST',
      'DTSTART:19700329T020000',
      'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
      'END:DAYLIGHT',
      'BEGIN:STANDARD',
      'TZOFFSETFROM:+0200',
      'TZOFFSETTO:+0100',
      'TZNAME:CET',
      'DTSTART:19701025T030000',
      'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
      'END:STANDARD',
      'END:VTIMEZONE',
    ]);
  });
});
