// @vitest-environment node
import { api, baseUrl, mem, tik } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// De dagen, maanden en periodes van het laadplein, gemeten aan de adressen zelf:
// op welke dag een laadbeurt telt, welke periode een vraag oplevert, met welke
// periode vergeleken wordt, welke cijfers bij elk van de twee horen, en wat er in
// de Excel en de bestandsnaam staat.
//
// De nagebootste database geeft altijd alle kolommen terug. Of een adres bij de
// echte database de juiste kolommen opvraagt, toont deze test dus niet.
const PUNT = 'CS-1';
const LADER = { uid: PUNT, evse_id: '12.A', physical_reference: 'mal.1.1', status: 'AVAILABLE', location_id: 'L1' };
const beurt = (start: string | null, kwh: number) => ({
  id: `beurt ${start} ${kwh}`, evse_uid: PUNT, start_date_time: start, end_date_time: null, kwh, status: 'COMPLETED',
});
const mislukt = (start: string) => ({ ...beurt(start, 0), klasse: 'LOW_POWER' });
const kwartier = (ts: string, kw: number) => ({ ts, total_power_kw: kw, charging: 1 });
const dagpiek = (dag: string, kw: number) => ({ dag, piek_kw: kw, piek_ts: `${dag}T12:00:00+00:00`, charging: 2 });

const zetKlok = (moment: string) => vi.setSystemTime(new Date(moment));
const haal = async (pad: string) => {
  const res = await api('GET', `/api/ocpi/${pad}`, { token: 'tok-admin' });
  expect(res.status, pad).toBe(200);
  return res.json;
};
/** Het werkboek achter een adres: de bestandsnaam en de cellen per blad. */
const excel = async (pad: string) => {
  const res = await fetch(`${baseUrl}/api/ocpi/${pad}`, { headers: { Authorization: 'Bearer tok-admin', 'X-Device-Token': 'dev-ok' } });
  expect(res.status, pad).toBe(200);
  const XLSX = await import('xlsx');
  const boek = XLSX.read(Buffer.from(await res.arrayBuffer()), { type: 'buffer' });
  const blad = (naam: string) => XLSX.utils.sheet_to_json<any[]>(boek.Sheets[naam], { header: 1, raw: true });
  return { bestand: res.headers.get('content-disposition'), blad };
};
/** De rijen van een blad, met de koppen als naam: { Dag: '2026-05-01', kWh: 10 }. */
const metKop = ([kop, ...rijen]: any[][]) => rijen.map((rij) => Object.fromEntries(kop.map((naam, i) => [naam, rij[i]])));
/** Wat er bovenaan de export staat: het eigen label, de periode en het label van de vergelijking. */
const labels = async (vraag: string) => {
  const { bestand, blad } = await excel(`export${vraag}`);
  const rijen = blad('Overzicht');
  return { bestand, label: rijen[0][1], periode: rijen[1][1], vergeleken: rijen.find((r) => r[0] === 'Vergelijking')?.[1] };
};

let spionnen: Array<{ mockRestore: () => void }> = [];
let meldingen: unknown[][] = [];
/** Noteert uit welke tabellen er gelezen wordt, en met welke grenzen. Aan het
 *  antwoord is niet te zien hoe ruim er gelezen wordt, want het adres zoekt
 *  daarna zelf uit wat op welke dag valt. */
const volgLezingen = async () => {
  const db = (await import('../../api/_lib/db.js')).db as any;
  const gewoon = db.from;
  const tabellen: string[] = [];
  const grenzen: string[] = [];
  spionnen.push(vi.spyOn(db, 'from').mockImplementation((tabel: any) => {
    tabellen.push(tabel);
    const vraag = gewoon(tabel);
    for (const grens of ['gte', 'lte', 'lt']) {
      const zoek = vraag[grens];
      vraag[grens] = (kolom: string, waarde: string) => { grenzen.push(`${tabel}.${kolom} ${grens} ${waarde}`); return zoek(kolom, waarde); };
    }
    return vraag;
  }));
  return { tabellen, grenzen };
};

beforeEach(() => {
  Object.assign(mem.loonRijen, {
    ocpi_evses: [LADER], ocpi_connectors: [], ocpi_locations: [], ocpi_sessions: [], ocpi_dagpieken: [], ocpi_power_snapshots: [],
  });
  meldingen = [];
  spionnen = [vi.spyOn(console, 'error').mockImplementation((...tekst) => { meldingen.push(tekst); })];
});
afterEach(() => {
  for (const s of spionnen) s.mockRestore();
  // Mislukt het lezen van de pieken, dan komt er een gewoon antwoord zonder pieken en
  // zegt alleen het logboek het. Bij de metingen voor de historiek zwijgt ook dat.
  expect(meldingen).toEqual([]);
});

describe('laadplein: op welke dag een laadbeurt telt', () => {
  // Telkens de laatste seconde van de dag ervoor, de eerste en de laatste seconde
  // van de dag zelf en de eerste seconde van de dag erna, in Brusselse tijd.
  it.each([
    ['29 maart 2026, 23 uur lang', '2026-03-28', '2026-03-29', '2026-03-30', ['2026-03-28T22:59:59+00:00', '2026-03-28T23:00:00+00:00', '2026-03-29T21:59:59+00:00', '2026-03-29T22:00:00+00:00']],
    ['25 oktober 2026, 25 uur lang', '2026-10-24', '2026-10-25', '2026-10-26', ['2026-10-24T21:59:59+00:00', '2026-10-24T22:00:00+00:00', '2026-10-25T22:59:59+00:00', '2026-10-25T23:00:00+00:00']],
    ['een dag in de zomer', '2026-07-31', '2026-08-01', '2026-08-02', ['2026-07-31T21:59:59+00:00', '2026-07-31T22:00:00+00:00', '2026-08-01T21:59:59+00:00', '2026-08-01T22:00:00+00:00']],
    ['nieuwjaar', '2026-12-31', '2027-01-01', '2027-01-02', ['2026-12-31T22:59:59+00:00', '2026-12-31T23:00:00+00:00', '2027-01-01T22:59:59+00:00', '2027-01-01T23:00:00+00:00']],
    ['de schrikkeldag', '2028-02-28', '2028-02-29', '2028-03-01', ['2028-02-28T22:59:59+00:00', '2028-02-28T23:00:00+00:00', '2028-02-29T22:59:59+00:00', '2028-02-29T23:00:00+00:00']],
  ])('%s', async (_naam, ervoor, dag, erna, momenten) => {
    zetKlok(`${erna}T12:00:00Z`);
    mem.loonRijen.ocpi_sessions = momenten.map((m, i) => beurt(m, 10 ** i));
    mem.loonRijen.ocpi_power_snapshots = momenten.map((m, i) => kwartier(m, [40, 60, 50, 30][i]));

    expect(await haal(`verbruik?van=${dag}&tot=${dag}`)).toMatchObject({ totaalKwh: 110, totaalSessies: 2, eersteDag: ervoor, eersteMaand: ervoor.slice(0, 7) });
    expect((await haal(`sessies?van=${dag}&tot=${dag}`)).sessies.map((s: any) => s.kwh)).toEqual([100, 10]);
    expect(await haal(`dag?dag=${dag}`)).toMatchObject({ dag, kwh: 110, laadbeurten: 2, piekKw: 60, slots: [{ kw: 60 }, { kw: 50 }] });

    const { kwhPerDay, powerDays } = await haal('dashboard');
    expect(kwhPerDay).toEqual([{ date: ervoor, kwh: 1, sessions: 1 }, { date: dag, kwh: 110, sessions: 2 }, { date: erna, kwh: 1000, sessions: 1 }]);
    expect(powerDays.map((d: any) => [d.date, d.kw])).toEqual([[ervoor, 40], [dag, 60], [erna, 30]]);
  });

  it('de eerste dag met een laadbeurt is de Brusselse, niet die in UTC', async () => {
    mem.loonRijen.ocpi_sessions = [beurt(null, 1), beurt('2026-02-28T23:30:00+00:00', 1), beurt('2026-05-05T10:00:00+00:00', 1)];
    expect(await haal('verbruik')).toMatchObject({ eersteDag: '2026-03-01', eersteMaand: '2026-03' });
    expect(await haal('maand')).toMatchObject({ eersteDag: '2026-03-01' });
  });

  it('een leeg of onleesbaar tijdstip telt op geen enkele dag', async () => {
    const { verbruikPerLaadpunt } = await import('../../api/_lib/ocpi');
    const stuk = [null, undefined, '', 'geen tijdstip'].map((start) => ({ ...beurt(null, 5), start_date_time: start }));
    expect(verbruikPerLaadpunt({ van: '0000-01-01', tot: '9999-12-31' }, [...stuk, beurt('2026-06-01T10:00:00+00:00', 7)], [LADER]))
      .toEqual([{ evseUid: PUNT, evseId: '12.A', physicalReference: 'mal.1.1', kwh: 7, sessies: 1 }]);

    mem.loonRijen.ocpi_sessions = [beurt('geen tijdstip', 5)];
    mem.loonRijen.ocpi_power_snapshots = [kwartier('geen tijdstip', 5)];
    expect(await haal('dashboard')).toMatchObject({ kwhPerDay: [], powerDays: [] });
    expect(await haal('verbruik')).toMatchObject({ eersteDag: null, eersteMaand: null });
  });

  it('de pieken komen uit beide tabellen, van de eerste tot en met de laatste dag', async () => {
    mem.loonRijen.ocpi_dagpieken = [dagpiek('2026-02-28', 70), dagpiek('2026-03-01', 20), dagpiek('2026-03-31', 80), dagpiek('2026-04-01', 90)];
    mem.loonRijen.ocpi_power_snapshots = [
      kwartier('2026-02-28T22:45:00+00:00', 75), kwartier('2026-02-28T23:00:00+00:00', 30), // 28 februari om 23.45 uur, 1 maart om middernacht
      kwartier('2026-03-31T21:45:00+00:00', 40), kwartier('2026-03-31T22:00:00+00:00', 95), // 31 maart om 23.45 uur, 1 april om middernacht
    ];
    mem.loonRijen.ocpi_sessions = [beurt('2026-02-10T10:00:00+00:00', 1)];
    const { dagen, totalen, vorige } = await haal('maand?maand=2026-03');
    expect(dagen).toHaveLength(31);
    expect(dagen.filter((d: any) => d.piekKw !== null).map((d: any) => [d.dag, d.piekKw])).toEqual([['2026-03-01', 30], ['2026-03-31', 80]]);
    expect(totalen).toMatchObject({ piekKw: 80, piekDag: '2026-03-31' });
    expect(vorige).toMatchObject({ maand: '2026-02', piekKw: 75 });
    zetKlok('2026-04-10T12:00:00Z');
    expect((await haal('historiek')).maanden.map((m: any) => [m.maand, m.dagen, m.piekKw])).toEqual([['2026-02', 28, 75], ['2026-03', 31, 80], ['2026-04', 30, 95]]);
  });
});

describe('laadplein: de gevraagde periode', () => {
  // De klok van het harnas staat op 15 juni 2026: zonder bruikbare vraag wordt het juni.
  const JUNI = ['2026-06-01', '2026-06-30', '2026-06'] as const;
  it.each([
    ['een maand van 28 dagen', '?maand=2026-02', '2026-02-01', '2026-02-28', '2026-02'],
    ['een maand van 29 dagen', '?maand=2028-02', '2028-02-01', '2028-02-29', '2028-02'],
    ['een maand van 30 dagen', '?maand=2026-04', '2026-04-01', '2026-04-30', '2026-04'],
    ['een maand van 31 dagen', '?maand=2026-12', '2026-12-01', '2026-12-31', '2026-12'],
    ['één dag', '?van=2026-08-04&tot=2026-08-04', '2026-08-04', '2026-08-04', null],
    ['een schrikkeldag', '?van=2028-02-29&tot=2028-02-29', '2028-02-29', '2028-02-29', null],
    ['precies een kalendermaand', '?van=2028-02-01&tot=2028-02-29', '2028-02-01', '2028-02-29', '2028-02'],
    ['op één dag na een kalendermaand', '?van=2028-02-01&tot=2028-02-28', '2028-02-01', '2028-02-28', null],
    ['een maand zonder haar eerste dag', '?van=2026-08-02&tot=2026-08-31', '2026-08-02', '2026-08-31', null],
    ['twee hele maanden', '?van=2026-08-01&tot=2026-09-30', '2026-08-01', '2026-09-30', null],
    ['over een jaargrens', '?van=2026-12-30&tot=2027-01-02', '2026-12-30', '2027-01-02', null],
    ['de langste periode: 366 dagen later', '?van=2026-01-01&tot=2027-01-02', '2026-01-01', '2027-01-02', null],
    ['dagen gaan voor op een maand', '?van=2026-08-04&tot=2026-08-05&maand=2026-02', '2026-08-04', '2026-08-05', null],
    ['spaties rond de waarde', '?van=%202026-08-04&tot=2026-08-05%20', '2026-08-04', '2026-08-05', null],
    ['geen vraag', '', ...JUNI],
    ['een lege maand', '?maand=', ...JUNI],
    ['een maand met alleen spaties', '?maand=%20%20', ...JUNI],
    ['twee keer een maand', '?maand=2026-02&maand=2026-04', ...JUNI],
    ['lege dagen', '?van=&tot=', ...JUNI],
  ])('%s', async (_naam, vraag, van, tot, maand) => {
    for (const adres of ['verbruik', 'maandverbruik', 'maand', 'sessies']) {
      expect(await haal(`${adres}${vraag}`), adres).toMatchObject({ van, tot, maand, huidigeDag: '2026-06-15' });
    }
    expect(await labels(vraag)).toMatchObject({ periode: `${van} t/m ${tot}`, bestand: `attachment; filename="vhb-laadplein-${maand ?? `${van}_${tot}`}.xlsx"` });
  });

  const DAGEN = 'Ongeldige periode (verwacht van=YYYY-MM-DD&tot=YYYY-MM-DD).';
  const MAAND = 'Ongeldige maand (verwacht YYYY-MM).';
  it.each([
    ['van zonder tot', '?van=2026-08-01', DAGEN],
    ['tot zonder van', '?tot=2026-08-01', DAGEN],
    ['een lege van', '?van=&tot=2026-08-01', DAGEN],
    ['een tot met alleen spaties', '?van=2026-08-01&tot=%20', DAGEN],
    ['twee keer van', '?van=2026-08-01&van=2026-08-02&tot=2026-08-03', DAGEN],
    ['31 februari', '?van=2026-02-31&tot=2026-03-05', DAGEN],
    ['29 februari buiten een schrikkeljaar', '?van=2026-02-01&tot=2026-02-29', DAGEN],
    ['een dag in maand 13', '?van=2026-13-01&tot=2026-13-02', DAGEN],
    ['een dag zonder voorloopnul', '?van=2026-8-1&tot=2026-08-02', DAGEN],
    ['een dag met een uur erachter', '?van=2026-08-01T00:00&tot=2026-08-02', DAGEN],
    ['foute dagen naast een goede maand', '?van=gisteren&tot=vandaag&maand=2026-08', DAGEN],
    ['van na tot', '?van=2026-08-05&tot=2026-08-04', "Ongeldige periode: 'van' ligt na 'tot'."],
    ['één dag te lang', '?van=2026-01-01&tot=2027-01-03', 'Periode te lang (maximaal 366 dagen).'],
    ['maand 13', '?maand=2026-13', MAAND],
    ['maand 0', '?maand=2026-00', MAAND],
    ['een maand zonder voorloopnul', '?maand=2026-8', MAAND],
    ['een dag als maand', '?maand=2026-08-01', MAAND],
    ['tekst voor de maand', '?maand=a2026-08', MAAND],
    ['een jaar van twee cijfers', '?maand=26-08', MAAND],
    ['een jaar van vijf cijfers', '?maand=12026-08', MAAND],
  ])('weigert %s, zonder iets te lezen', async (_naam, vraag, error) => {
    const { tabellen } = await volgLezingen();
    for (const adres of ['verbruik', 'maandverbruik', 'maand', 'sessies', 'export']) {
      const res = await api('GET', `/api/ocpi/${adres}${vraag}`, { token: 'tok-admin' });
      expect({ status: res.status, json: res.json }, adres).toEqual({ status: 400, json: { error } });
    }
    expect(tabellen).toEqual([]);
  });

  it.each(['', '?dag=', '?dag=%20', '?dag=2026-02-31', '?dag=2026-02-29', '?dag=2026-8-1', '?dag=2026-08', '?dag=vandaag', '?dag=2026-08-01&dag=2026-08-02'])(
    'weigert de dag bij "%s", zonder iets te lezen', async (vraag) => {
      const { tabellen } = await volgLezingen();
      const res = await api('GET', `/api/ocpi/dag${vraag}`, { token: 'tok-admin' });
      expect({ status: res.status, json: res.json }).toEqual({ status: 400, json: { error: 'Ongeldige dag (verwacht dag=YYYY-MM-DD).' } });
      expect(tabellen).toEqual([]);
    },
  );

  it('elke rol behalve de beheerder wordt geweigerd, ook langs het oude adres van het verbruik', async () => {
    mem.users.push({ id: '5', name: 'Proef', email: 'tech@vhb.be', role: 'technieker', isActive: true });
    // Zonder goedgekeurd toestel zou de server de technieker al om het toestel weigeren.
    mem.devices.push({ ...mem.devices[0], userId: '5' });
    for (const adres of ['verbruik', 'maandverbruik', 'maand', 'historiek', 'sessies', 'dag?dag=2026-06-01', 'export', 'dashboard']) {
      expect((await api('GET', `/api/ocpi/${adres}`)).status, adres).toBe(401);
      for (const token of ['tok-planner', 'tok-tech', 'tok-a']) {
        const res = await api('GET', `/api/ocpi/${adres}`, { token });
        expect({ status: res.status, json: res.json }, `${adres} ${token}`).toEqual({ status: 403, json: { error: 'Onvoldoende rechten.' } });
      }
    }
  });

  it('leest een dag ruimer aan beide kanten, zodat het tijdsverschil met UTC niets laat vallen', async () => {
    const { grenzen } = await volgLezingen();
    const venster = (kolom: string, van: string, tot: string) => [`${kolom} gte ${van}T00:00:00.000Z`, `${kolom} lt ${tot}T00:00:00.000Z`];
    const pieken = (van: string, tot: string) => [`ocpi_dagpieken.dag gte ${van}`, `ocpi_dagpieken.dag lte ${tot}`];
    const beurten = 'ocpi_sessions.start_date_time';
    const metingen = 'ocpi_power_snapshots.ts';

    await haal('verbruik?van=2026-12-31&tot=2026-12-31');
    expect(grenzen.splice(0)).toEqual(venster(beurten, '2026-12-30', '2027-01-02'));
    await haal('sessies?maand=2028-02');
    expect(grenzen.splice(0)).toEqual(venster(beurten, '2028-01-31', '2028-03-02'));
    await haal('dag?dag=2026-03-29');
    expect(grenzen.splice(0)).toEqual([
      ...venster(metingen, '2026-03-28', '2026-03-31'), ...venster(beurten, '2026-03-28', '2026-03-31'),
      ...pieken('2026-03-29', '2026-03-29'), ...venster(metingen, '2026-03-28', '2026-03-31'),
    ]);
    const maartEnFebruari = [
      ...venster(beurten, '2026-02-28', '2026-04-02'), ...pieken('2026-03-01', '2026-03-31'), ...venster(metingen, '2026-02-28', '2026-04-02'),
      ...venster(beurten, '2026-01-31', '2026-03-02'), ...pieken('2026-02-01', '2026-02-28'), ...venster(metingen, '2026-01-31', '2026-03-02'),
    ];
    await haal('maand?maand=2026-03');
    expect(grenzen.splice(0)).toEqual(maartEnFebruari);
    await excel('export?maand=2026-03');
    expect(grenzen.splice(0)).toEqual(maartEnFebruari);
  });
});

describe('laadplein: de periode waarmee vergeleken wordt', () => {
  /** Op de laatste dag van de vergelijking 10 kWh, op de dag erna 1000 kWh. */
  const rondHetEinde = (tot: string) => {
    const erna = new Date(Date.parse(`${tot}T12:00:00Z`) + 86_400_000).toISOString();
    return [beurt(`${tot}T12:00:00+00:00`, 10), beurt(erna, 1000)];
  };

  it.each([
    ['2026-03-01', '2026-02-01', '2026-02-01', null, '1 t/m 1 februari 2026'],
    ['2026-03-27', '2026-02-01', '2026-02-27', null, '1 t/m 27 februari 2026'],
    ['2026-03-28', '2026-02-01', '2026-02-28', '2026-02', 'februari 2026'],
    ['2026-03-29', '2026-02-01', '2026-02-28', '2026-02', 'februari 2026'],
    ['2026-03-30', '2026-02-01', '2026-02-28', '2026-02', 'februari 2026'],
    ['2026-03-31', '2026-02-01', '2026-02-28', '2026-02', 'februari 2026'],
    ['2028-03-28', '2028-02-01', '2028-02-28', null, '1 t/m 28 februari 2028'],
    ['2028-03-29', '2028-02-01', '2028-02-29', '2028-02', 'februari 2028'],
    ['2026-05-29', '2026-04-01', '2026-04-29', null, '1 t/m 29 april 2026'],
    ['2026-05-30', '2026-04-01', '2026-04-30', '2026-04', 'april 2026'],
    ['2026-05-31', '2026-04-01', '2026-04-30', '2026-04', 'april 2026'],
    ['2026-08-30', '2026-07-01', '2026-07-30', null, '1 t/m 30 juli 2026'],
    ['2026-08-31', '2026-07-01', '2026-07-31', '2026-07', 'juli 2026'],
    ['2026-09-30', '2026-08-01', '2026-08-30', null, '1 t/m 30 augustus 2026'],
    ['2027-01-01', '2026-12-01', '2026-12-01', null, '1 t/m 1 december 2026'],
    ['2027-01-31', '2026-12-01', '2026-12-31', '2026-12', 'december 2026'],
  ])('de lopende maand op %s: %s tot en met %s', async (vandaag, van, tot, maand, vergeleken) => {
    zetKlok(`${vandaag}T12:00:00Z`);
    mem.loonRijen.ocpi_sessions = rondHetEinde(tot);
    expect((await haal('maand')).vorige).toMatchObject({ van, tot, maand, kwh: 10 });
    expect((await haal('historiek')).vergelijkLopend).toEqual({ van, tot, maand, kwh: 10 });
    expect((await labels('')).vergeleken).toBe(vergeleken);
  });

  it.each([
    ['een afgesloten maand', '?maand=2026-05', '2026-04-01', '2026-04-30', '2026-04', 'mei 2026', 'april 2026'],
    ['een maand die nog moet komen', '?maand=2026-08', '2026-07-01', '2026-07-31', '2026-07', 'augustus 2026', 'juli 2026'],
    ['dezelfde maand een jaar eerder', '?maand=2025-06', '2025-05-01', '2025-05-31', '2025-05', 'juni 2025', 'mei 2025'],
    ['januari', '?maand=2026-01', '2025-12-01', '2025-12-31', '2025-12', 'januari 2026', 'december 2025'],
    ['maart na een schrikkeldag', '?maand=2028-03', '2028-02-01', '2028-02-29', '2028-02', 'maart 2028', 'februari 2028'],
    ['de lopende maand, gevraagd met dagen', '?van=2026-06-01&tot=2026-06-30', '2026-05-01', '2026-05-15', null, 'juni 2026', '1 t/m 15 mei 2026'],
    ['één dag', '?van=2026-08-04&tot=2026-08-04', '2026-08-03', '2026-08-03', null, '2026-08-04 t/m 2026-08-04', '3 t/m 3 augustus 2026'],
    ['de eerste tien dagen', '?van=2026-08-01&tot=2026-08-10', '2026-07-22', '2026-07-31', null, '2026-08-01 t/m 2026-08-10', '22 t/m 31 juli 2026'],
    ['een week, met een vergelijking over twee maanden', '?van=2026-08-03&tot=2026-08-09', '2026-07-27', '2026-08-02', null, '2026-08-03 t/m 2026-08-09', '2026-07-27 t/m 2026-08-02'],
    ['over de jaarwisseling', '?van=2026-12-30&tot=2027-01-02', '2026-12-26', '2026-12-29', null, '2026-12-30 t/m 2027-01-02', '26 t/m 29 december 2026'],
    ['na de jaarwisseling', '?van=2027-01-03&tot=2027-01-07', '2026-12-29', '2027-01-02', null, '2027-01-03 t/m 2027-01-07', '2026-12-29 t/m 2027-01-02'],
    ['over het zomeruur', '?van=2026-03-29&tot=2026-03-30', '2026-03-27', '2026-03-28', null, '2026-03-29 t/m 2026-03-30', '27 t/m 28 maart 2026'],
    ['over het winteruur', '?van=2026-10-25&tot=2026-10-26', '2026-10-23', '2026-10-24', null, '2026-10-25 t/m 2026-10-26', '23 t/m 24 oktober 2026'],
    ['na een schrikkeldag', '?van=2028-03-01&tot=2028-03-02', '2028-02-28', '2028-02-29', null, '2028-03-01 t/m 2028-03-02', '28 t/m 29 februari 2028'],
    ['de langste periode', '?van=2026-01-01&tot=2027-01-02', '2024-12-30', '2025-12-31', null, '2026-01-01 t/m 2027-01-02', '2024-12-30 t/m 2025-12-31'],
  ])('%s', async (_naam, vraag, van, tot, maand, label, vergeleken) => {
    mem.loonRijen.ocpi_sessions = rondHetEinde(tot);
    expect((await haal(`maand${vraag}`)).vorige).toMatchObject({ van, tot, maand, kwh: 10 });
    expect(await labels(vraag)).toMatchObject({ label, vergeleken });
  });

  it('schrijft elke maand voluit, de eigen en de vorige', async () => {
    const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
    for (const [i, naam] of MAANDEN.entries()) {
      expect(await labels(`?maand=2025-${String(i + 1).padStart(2, '0')}`)).toMatchObject({ label: `${naam} 2025`, vergeleken: i === 0 ? 'december 2024' : `${MAANDEN[i - 1]} 2025` });
    }
  });
});

describe('laadplein: de cijfers van de eigen periode en die ervoor', () => {
  // Mei: drie laadbeurten op twee dagen en één mislukte. April: één laadbeurt en
  // twee mislukte. Zo verschilt elk cijfer van de ene maand van dat van de andere.
  // Een laadbeurt die de leverancier ongeldig verklaarde, staat wel in de lijst van
  // de laadbeurten, maar telt in geen enkel cijfer mee.
  beforeEach(() => {
    mem.loonRijen.ocpi_sessions = [
      mislukt('2026-04-10T10:00:00+00:00'), mislukt('2026-04-11T10:00:00+00:00'), beurt('2026-04-30T21:30:00+00:00', 7),
      beurt('2026-04-30T22:30:00+00:00', 10), { ...beurt('2026-05-05T10:00:00+00:00', 500), status: 'INVALID' }, mislukt('2026-05-12T10:00:00+00:00'),
      beurt('2026-05-31T10:00:00+00:00', 20), beurt('2026-05-31T11:00:00+00:00', 30),
    ];
    mem.loonRijen.ocpi_dagpieken = [dagpiek('2026-04-30', 50), dagpiek('2026-05-31', 80)];
  });

  it('in het antwoord', async () => {
    const { eersteDag, totalen, vorige, punten, klassen } = await haal('maand?maand=2026-05');
    expect(eersteDag).toBe('2026-04-10');
    expect(totalen).toMatchObject({ kwh: 60, laadbeurten: 3, mislukt: 1, laaddagen: 2, gemPerLaaddag: 30, piekKw: 80 });
    expect(vorige).toEqual({ van: '2026-04-01', tot: '2026-04-30', maand: '2026-04', kwh: 7, laadbeurten: 1, mislukt: 2, laaddagen: 1, gemPerLaaddag: 7, piekKw: 50 });
    expect(punten).toMatchObject([{ evseId: '12.A', kwh: 60, laadbeurten: 3, mislukt: 1, kwhVorige: 7 }]);
    expect(klassen).toEqual({ LOW_POWER: 1 });

    expect(await haal('verbruik?maand=2026-05')).toMatchObject({ huidigeMaand: '2026-06', totaalKwh: 60, totaalSessies: 4 });
    expect((await haal('sessies?maand=2026-05')).sessies.map((s: any) => [s.dag, s.kwh])).toEqual([['2026-05-31', 30], ['2026-05-31', 20], ['2026-05-12', 0], ['2026-05-05', 500], ['2026-05-01', 10]]);
    // Op 15 juni wordt vergeleken met 1 tot en met 15 mei.
    expect((await haal('historiek')).vergelijkLopend).toMatchObject({ tot: '2026-05-15', kwh: 10 });
  });

  it('in de Excel, op elk blad', async () => {
    const maand = await excel('export?maand=2026-05');
    expect(Object.fromEntries(maand.blad('Overzicht').map((rij) => [rij[0], rij[1]]))).toMatchObject({
      Verbruik: 60, Laadsessies: 3, 'Mislukte aankoppelingen': 1, Laaddagen: 2, 'Piekvermogen (kwartier)': 80,
      'Verbruik vorige periode': 7, 'Laadsessies vorige periode': 1, 'Piek vorige periode': 50,
    });
    const dagen = metKop(maand.blad('Per dag'));
    expect(dagen).toHaveLength(32); // 31 dagen en het totaal
    expect([dagen[0], dagen[30], dagen[31]]).toMatchObject([{ Dag: '2026-05-01', Weekdag: 'vr', kWh: 10 }, { Dag: '2026-05-31', Weekdag: 'zo', kWh: 50, 'Piek kW': 80 }, { Dag: 'Totaal', kWh: 60 }]);
    expect(metKop(maand.blad('Per laadpunt'))[0]).toMatchObject({ Laadpunt: '12.A', kWh: 60, Laadsessies: 3, Mislukt: 1 });
    expect(metKop(maand.blad('Sessies')).map((r) => [r.Dag, r.kWh, r.Status])).toEqual([
      ['2026-05-01', 10, 'geladen'], ['2026-05-05', 500, 'ongeldig'], ['2026-05-12', 0, 'mislukt'], ['2026-05-31', 20, 'geladen'], ['2026-05-31', 30, 'geladen'],
    ]);

    const historiek = await excel('historiek?format=xlsx');
    expect(metKop(historiek.blad('Per maand').slice(2)).map((r) => [r.Maand, r.kWh, r.Laadsessies, r.Mislukt])).toEqual([['2026-04', 7, 1, 2], ['2026-05', 60, 3, 1], ['2026-06', 0, 0, 0], ['Totaal', 67, 4, 3]]);
    expect(metKop(historiek.blad('Laadpunt per maand'))[0]).toMatchObject({ Laadpunt: '12.A', '2026-04': 7, '2026-05': 60, '2026-06': 0, 'Totaal kWh': 67 });
  });
});

describe('laadplein: vandaag, op de klok van Brussel', () => {
  it.each([
    ['een seconde voor middernacht in de zomer', '2026-08-31T21:59:59Z', '2026-08-31', '2026-08-31'],
    ['middernacht in de zomer, in UTC nog 31 augustus', '2026-08-31T22:00:00Z', '2026-09-01', '2026-09-30'],
    ['een seconde voor middernacht op oudjaar', '2026-12-31T22:59:59Z', '2026-12-31', '2026-12-31'],
    ['middernacht op nieuwjaar, in UTC nog het oude jaar', '2026-12-31T23:00:00Z', '2027-01-01', '2027-01-31'],
    ['de laatste seconde voor de klok vooruitgaat', '2026-03-29T00:59:59Z', '2026-03-29', '2026-03-31'],
    ['de laatste seconde van de dag waarop de klok teruggaat', '2026-10-25T22:59:59Z', '2026-10-25', '2026-10-31'],
  ])('%s', async (_naam, moment, vandaag, tot) => {
    zetKlok(moment);
    const maand = vandaag.slice(0, 7);
    const lopend = { van: `${maand}-01`, tot, maand, huidigeDag: vandaag };
    for (const adres of ['verbruik', 'maand', 'sessies']) expect(await haal(adres), adres).toMatchObject(lopend);
    expect(await haal('verbruik')).toMatchObject({ huidigeMaand: maand });
    expect(await haal('historiek')).toMatchObject({ huidigeDag: vandaag, huidigeMaand: maand });
    expect((await excel('historiek?format=xlsx')).bestand).toBe(`attachment; filename="vhb-laadplein-historiek-${vandaag}.xlsx"`);
    expect((await labels('')).bestand).toBe(`attachment; filename="vhb-laadplein-${maand}.xlsx"`);
  });

  it('leest de klok bij elke vraag opnieuw', async () => {
    zetKlok('2026-08-31T21:59:59Z');
    expect(await haal('maand')).toMatchObject({ maand: '2026-08', huidigeDag: '2026-08-31', vorige: { van: '2026-07-01', tot: '2026-07-31' } });
    tik();
    expect(await haal('maand')).toMatchObject({ maand: '2026-09', huidigeDag: '2026-09-01', vorige: { van: '2026-08-01', tot: '2026-08-01' } });
  });

  // De server draait in UTC, een ontwikkelcomputer in Brussel. De middag op de
  // klok van de server bewijst telkens dat de omschakeling echt gebeurd is.
  describe('in vier tijdzones voor de server', () => {
    const tz = process.env.TZ;
    afterEach(() => { process.env.TZ = tz; });

    it.each([
      ['UTC', '2026-03-29T12:00:00.000Z'],
      ['Europe/Brussels', '2026-03-29T10:00:00.000Z'],
      ['America/New_York', '2026-03-29T16:00:00.000Z'],
      ['Asia/Kolkata', '2026-03-29T06:30:00.000Z'],
    ])('%s', async (zone, middag) => {
      process.env.TZ = zone;
      expect(new Date('2026-03-29T12:00:00').toISOString()).toBe(middag);

      zetKlok('2026-03-31T22:00:00Z');
      mem.loonRijen.ocpi_sessions = ['2026-03-28T22:59:59+00:00', '2026-03-28T23:00:00+00:00', '2026-03-29T21:59:59+00:00', '2026-03-29T22:00:00+00:00'].map((m, i) => beurt(m, 10 ** i));
      expect(await haal('verbruik?van=2026-03-29&tot=2026-03-29')).toMatchObject({ totaalKwh: 110, eersteDag: '2026-03-28', huidigeDag: '2026-04-01' });
      expect((await haal('dashboard')).kwhPerDay.map((d: any) => [d.date, d.kwh])).toEqual([['2026-03-28', 1], ['2026-03-29', 110], ['2026-03-30', 1000]]);
      expect(await haal('maand')).toMatchObject({ van: '2026-04-01', tot: '2026-04-30', maand: '2026-04', vorige: { van: '2026-03-01', tot: '2026-03-01', maand: null } });
      expect(await haal('maand?van=2026-03-29&tot=2026-03-30')).toMatchObject({ totalen: { kwh: 1110 }, vorige: { van: '2026-03-27', tot: '2026-03-28', kwh: 1 } });
      expect(await labels('')).toMatchObject({ label: 'april 2026', vergeleken: '1 t/m 1 maart 2026' });
    });
  });
});
