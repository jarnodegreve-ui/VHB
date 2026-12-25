// @vitest-environment node
import { api, baseUrl, mem } from './harnas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const excel = async (pad: string) => {
  const res = await fetch(baseUrl + '/api/ocpi/' + pad, {
    headers: { Authorization: 'Bearer tok-admin', 'X-Device-Token': 'dev-ok' },
  });
  expect(res.status).toBe(200);
  const xlsx = await import('xlsx');
  const boek = xlsx.read(Buffer.from(await res.arrayBuffer()), { type: 'buffer' });
  return (naam: string) => xlsx.utils.sheet_to_json<any[]>(boek.Sheets[naam], { header: 1, raw: true });
};

// Het harnas geeft de aliassen terug zoals de route ze verwacht.
const beurt = (id: string, evse_uid: string, tijd: string, kwh: number, klasse: string | null = null) => ({
  id, evse_uid, start_date_time: '2026-' + tijd + ':00.000Z', kwh, klasse, status: 'COMPLETED',
});
const periode = (tijd: number, vermogen: number, batterij: number) => ({
  dimensions: [
    { type: 'TIME', volume: tijd }, { type: 'POWER', volume: vermogen }, { type: 'STATE_OF_CHARGE', volume: batterij },
  ],
});
const piek = (dag: string, piek_kw: number, charging: number) => ({ dag, piek_kw, charging, piek_ts: dag + 'T09:15:00.000Z' });
const maand = async () => {
  const res = await api('GET', '/api/ocpi/maand?maand=2026-05', { token: 'tok-admin' });
  expect(res.status).toBe(200);
  return res.json;
};

describe('Maandcijfers en gedownloade werkboeken', () => {
  beforeEach(() => {
    vi.setSystemTime(new Date('2026-06-14T22:30:00.000Z'));
    mem.loonRijen.ocpi_evses = [
      { uid: 'A', evse_id: 'Paal X', physical_reference: 'Vak 1' },
      { uid: 'B', evse_id: null, physical_reference: 'Vak 2' },
      { uid: 'C', evse_id: 'Paal Y' },
    ];
    mem.loonRijen.ocpi_connectors = [
      { evse_uid: 'A', max_electric_power: 157850 }, { evse_uid: 'B', max_electric_power: 90000 },
      { evse_uid: 'A', max_electric_power: 22000 }, { evse_uid: 'B', max_electric_power: 110000 },
    ];
    mem.loonRijen.ocpi_power_snapshots = [];
    mem.loonRijen.ocpi_dagpieken = [
      piek('2026-05-01', 51, 2), piek('2026-05-03', 115, 6), piek('2026-04-04', 98, 3), piek('2026-04-28', 73, 1),
    ];
    // April in zijn geheel verschilt van de vier dagen voor 1 mei.
    mem.loonRijen.ocpi_sessions = [
      beurt('a1', 'B', '04-02T10:00', 7), beurt('a2', 'B', '04-03T11:00', 5), beurt('a3', 'C', '04-04T12:00', 8),
      beurt('a4', 'A', '04-04T14:00', 0, 'HANDSHAKE_FAIL'),
      beurt('a5', 'A', '04-27T09:00', 10), beurt('a6', 'A', '04-27T12:00', 11), beurt('a7', 'B', '04-27T13:00', 12),
      beurt('a8', 'B', '04-30T10:00', 13), beurt('a9', 'B', '04-30T11:00', 14), beurt('a10', 'A', '04-30T12:00', 20),
      beurt('a11', 'B', '04-29T13:00', 0, 'NOT_IDENTIFIED'),
      { ...beurt('a12', 'A', '04-29T12:00', 200, 'LOW_POWER'), status: 'INVALID' },
      { ...beurt('laatst', 'B', '05-04T13:00', 15), periodes: [periode(0.25, 62, 33)] },
      beurt('los', 'weg', '05-03T09:00', 12),
      { ...beurt('eerste', 'A', '04-30T22:15', 30, 'OK'), end_date_time: '2026-05-01T01:05:00.000Z',
        periodes: [periode(0.5, 37, 18), periode(0.75, 43, 82)], voertuig: 'Testbus' },
      beurt('leeg', 'A', '05-04T08:00', 0, 'OK'),
      beurt('laag1', 'A', '05-01T04:00', 0, 'LOW_POWER'),
      { ...beurt('twee', 'B', '05-01T10:00', 10), periodes: [periode(0.5, 28, 54)] },
      { ...beurt('fout', 'A', '05-01T12:00', 99, 'LOW_POWER'), status: 'INVALID', periodes: [periode(3, 80, 61)] },
      beurt('laag2', 'B', '05-02T04:00', 0, 'LOW_POWER'),
      beurt('drie', 'B', '05-02T09:00', 25),
      { ...beurt('vier', 'A', '05-02T18:00', 20), periodes: [periode(0.75, 29, 42)] },
      beurt('stop', 'A', '05-03T08:00', 0, 'ABRUPT_STOP'),
      beurt('zes', 'A', '05-03T15:00', 8),
    ];
  });

  it('geeft elk cijfer van mei en april apart, met alleen de geldige laadtijd en storingen van mei', async () => {
    const m = await maand();
    expect(m.huidigeDag).toBe('2026-06-15');
    expect(m.eersteDag).toBe('2026-04-02');
    expect(m.totalen).toEqual({
      kwh: 120, sessies: 11, laadbeurten: 7, mislukt: 3, laaddagen: 4, gemPerLaaddag: 30,
      hoogsteDag: { dag: '2026-05-02', kwh: 45 }, piekKw: 115, piekTs: '2026-05-03T09:15:00.000Z',
      piekDag: '2026-05-03', piekCharging: 6, gemDagpiekKw: 83, piekDagen: 2, laadMin: 165,
    });
    expect(m.vorige).toEqual({
      van: '2026-04-01', tot: '2026-04-30', maand: '2026-04', kwh: 100, laadbeurten: 9,
      mislukt: 2, piekKw: 98, gemPerLaaddag: 20, laaddagen: 5,
    });
    expect(m.klassen).toEqual({ LOW_POWER: 2, ABRUPT_STOP: 1 });
    expect(m.dagen[2]).toEqual({
      dag: '2026-05-03', kwh: 20, sessies: 3, laadbeurten: 2, mislukt: 1,
      piekKw: 115, piekTs: '2026-05-03T09:15:00.000Z', piekCharging: 6,
    });
  });

  it('koppelt april aan hetzelfde punt en neemt de zwaarste stekker, ook als die eerst staat', async () => {
    const { punten } = await maand();
    expect(punten).toEqual([
      { evseUid: 'A', evseId: 'Paal X', physicalReference: 'Vak 1', maxElectricPowerKw: 157.9,
        kwh: 58, kwhVorige: 41, aandeel: 48.3, sessies: 6, laadbeurten: 3, mislukt: 2, laadMin: 120, gemKw: 25, maxKw: 43 },
      { evseUid: 'B', evseId: null, physicalReference: 'Vak 2', maxElectricPowerKw: 110,
        kwh: 50, kwhVorige: 51, aandeel: 41.7, sessies: 4, laadbeurten: 3, mislukt: 1, laadMin: 45, gemKw: 33.3, maxKw: 62 },
      { evseUid: 'C', evseId: 'Paal Y', physicalReference: null, maxElectricPowerKw: null,
        kwh: 0, kwhVorige: 8, aandeel: 0, sessies: 0, laadbeurten: 0, mislukt: 0, laadMin: 0, gemKw: null, maxKw: null },
      { evseUid: 'weg', evseId: null, physicalReference: null, maxElectricPowerKw: null,
        kwh: 12, kwhVorige: 0, aandeel: 10, sessies: 1, laadbeurten: 1, mislukt: 0, laadMin: 0, gemKw: null, maxKw: null },
    ]);
  });

  it.each([
    ['maand=2026-05', 100, 98, 9, 20],
    ['van=2026-05-01&tot=2026-05-04', 80, 73, 6, 50],
  ] as const)('exporteert de vergelijking, piek en laadtijd voor %s', async (vraag, vorig, piekKw, aantal, verschil) => {
    const blad = await excel('export?' + vraag);
    const overzicht = blad('Overzicht');
    const rij = (naam: string) => overzicht.find(r => r[0] === naam);
    expect(rij('Verbruik vorige periode')).toEqual(['Verbruik vorige periode', vorig, 'kWh', verschil + ' % t.o.v. vorige']);
    expect(rij('Piek vorige periode')?.[1]).toBe(piekKw);
    expect(rij('Laadsessies vorige periode')?.[1]).toBe(aantal);
    expect(rij('Laadtijd totaal')?.[1]).toBe(2.8);
    expect(rij('Piekvermogen (kwartier)')?.slice(1)).toEqual([115, 'kW', 'zo 2026-05-03 om 11:15, 6 bussen aan de lader']);
    expect(blad('Per dag').at(-1)).toEqual(['Totaal', '', 120, 7, 3, 11, 115, '11:15', 6]);
    expect(blad('Per laadpunt').slice(1)).toEqual([
      ['Paal X', '', 'Vak 1', 58, 48.3, 3, 2, '2:00', 25, 43, 157.9],
      ['Vak 2', '', 'Vak 2', 50, 41.7, 3, 1, '0:45', 33.3, 62, 110],
      ['Paal Y', '', '', 0, 0, 0, 0, '0:00', '', '', ''],
      ['weg', '', '', 12, 10, 1, 0, '0:00', '', '', ''],
      ['Totaal', '', '', 120, 100, 7, 3, '2:45', '', '', ''],
    ]);
  });

  it('zet alle sessies op startuur en kiest naam, plaats of oude sleutel per sessie', async () => {
    const blad = await excel('export?maand=2026-05');
    const rijen = blad('Sessies').slice(1);
    expect(rijen.map(r => r[15])).toEqual([
      'eerste', 'laag1', 'twee', 'fout', 'laag2', 'drie', 'vier', 'stop', 'los', 'zes', 'leeg', 'laatst',
    ]);
    expect(rijen[0]).toEqual([
      '2026-05-01 00:15', '2026-05-01 03:05', '2026-05-01', 'Paal X', '', 30, '2:50', '1:15',
      24, 43, 18, 82, 'geladen', 'in orde', 'Testbus', 'eerste',
    ]);
    expect(rijen[2][3]).toBe('Vak 2');
    expect(rijen[8][3]).toBe('weg');
    expect(rijen[1].slice(12, 14)).toEqual(['mislukt', 'te laag vermogen']);
    expect(rijen[3][12]).toBe('ongeldig');
    expect(rijen[10][12]).toBe('leeg');
  });
});
