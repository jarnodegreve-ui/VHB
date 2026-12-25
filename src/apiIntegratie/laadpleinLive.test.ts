// @vitest-environment node
import { api, mem } from './harnas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const beurt = (id: string, start_date_time: string, kwh: number, status = 'COMPLETED') => ({
  id, start_date_time, kwh, status, evse_uid: 'A',
});
const meting = (ts: string, total_power_kw: number, charging: number) => ({ ts, total_power_kw, charging });
const dashboard = async () => {
  const res = await api('GET', '/api/ocpi/dashboard', { token: 'tok-admin' });
  expect(res.status).toBe(200);
  return res.json;
};

describe('Live cijfers van het laadplein', () => {
  beforeEach(() => {
    vi.setSystemTime(new Date('2026-06-15T10:00:00.000Z'));
    Object.assign(mem.loonRijen, {
      ocpi_locations: [], ocpi_evses: [], ocpi_connectors: [], ocpi_sessions: [], ocpi_power_snapshots: [],
    });
  });

  it('telt alleen positieve geldige beurten, houdt lege dagen en rondt pas na optellen af', async () => {
    mem.loonRijen.ocpi_sessions = [
      beurt('leeg', '2026-06-14T22:04:00.000Z', 0),
      beurt('oud', '2026-05-16T09:59:59.999Z', 63),
      beurt('grens', '2026-05-16T10:00:00.000Z', 5),
      beurt('min', '2026-06-14T12:00:00.000Z', -7),
      beurt('eerste', '2026-06-13T22:05:00.000Z', 8.04),
      beurt('tweede', '2026-06-14T21:59:00.000Z', 3.04, 'ACTIVE'),
      beurt('fout', '2026-06-13T19:00:00.000Z', 22, 'INVALID'),
      beurt('fout2', '2026-06-14T14:00:00.000Z', 11, 'invalid'),
    ];
    const live = await dashboard();
    expect(live.kwhPerDay).toEqual([
      { date: '2026-05-16', kwh: 5, sessions: 1 },
      { date: '2026-06-14', kwh: 11.1, sessions: 2 },
      { date: '2026-06-15', kwh: 0, sessions: 0 },
    ]);
    expect(live.totals.sessions30d).toBe(3);
  });

  it('toont per punt alleen de nieuwste actieve beurt, telt haar laatste meting en laat de brongegevens weg', async () => {
    const periode = (uur: string, power: number, soc: number) => ({
      start_date_time: '2026-06-15T' + uur + ':00.000Z',
      dimensions: [{ type: 'STATE_OF_CHARGE', volume: soc }, { type: 'POWER', volume: power }],
    });
    const actief = (id: string, uid: string | null, uur: string, ...metingen: ReturnType<typeof periode>[]) => ({
      ...beurt(id, '2026-06-15T' + uur + ':00.000Z', 2, 'ACTIVE'), evse_uid: uid,
      raw: { intern: 'uitsluitend in de bron', charging_periods: metingen },
    });
    mem.loonRijen.ocpi_sessions = [
      actief('nieuw', 'A', '08:00', periode('09:15', 12649, 42.8), periode('08:15', 44, 11)),
      actief('oud', 'A', '05:00', periode('09:45', 190, 24)),
      actief('ander', 'B', '07:00', periode('08:45', 21.74, 91.3)),
      actief('los1', null, '09:00', periode('09:30', 4.1, 75)),
      actief('los2', null, '06:00'),
      beurt('klaar', '2026-06-15T09:30:00.000Z', 10),
    ];
    const live = await dashboard();
    expect(live.activeSessions.map(({ id, powerKw, soc }: any) => [id, powerKw, soc])).toEqual([
      ['nieuw', 12.6, 43], ['ander', 21.7, 91], ['los1', 4.1, 75], ['los2', null, null],
    ]);
    for (const rij of live.activeSessions) expect(rij).not.toHaveProperty('raw');
    expect(JSON.stringify(live)).not.toContain('uitsluitend in de bron');
    expect(live.totals.totalPowerKw).toBe(38.4);
    expect(live.kwhPerDay).toEqual([{ date: '2026-06-15', kwh: 20, sessions: 6 }]);
  });

  it('behandelt 700 nog als kW, rekent een hogere waarde om en bewaart ontbrekende metingen als null', async () => {
    mem.loonRijen.ocpi_sessions = [700, 701, null].map((waarde, i) => ({
      ...beurt(String(i), '2026-06-15T0' + i + ':00:00.000Z', 1, 'ACTIVE'), evse_uid: 'P' + i,
      raw: { charging_periods: [{ dimensions: waarde === null ? [] : [{ type: 'POWER', volume: waarde }] }] },
    }));
    const live = await dashboard();
    expect(live.activeSessions.map((s: any) => [s.id, s.powerKw, s.soc])).toEqual([
      ['2', null, null], ['1', 0.7, null], ['0', 700, null],
    ]);
    expect(live.totals.totalPowerKw).toBe(700.7);
  });

  it('houdt de stekkers bij hun eigen punt en de punten bij hun eigen locatie', async () => {
    const a = { id: 'L1', name: 'Zand', city: 'Proefdorp' };
    const b = { id: 'L2', name: 'Berg', city: 'Teststad' };
    const een = { uid: 'A', evse_id: 'P1', status: 'CHARGING', physical_reference: 'Vak 3' };
    const twee = { uid: 'B', evse_id: 'P2', status: 'AVAILABLE' };
    const drie = { uid: 'C', evse_id: 'P3', status: 'CHARGING' };
    const snel = { id: '1', standard: 'CCS', power_type: 'DC', max_electric_power: 95000 };
    const traag = { id: '2', standard: 'TYPE2', power_type: 'AC_3_PHASE', max_electric_power: 22000 };
    const ander = { ...snel, max_electric_power: 80000 };
    mem.loonRijen.ocpi_locations = [a, b];
    mem.loonRijen.ocpi_evses = [{ ...een, location_id: a.id }, { ...twee, location_id: b.id }, { ...drie, location_id: a.id }];
    mem.loonRijen.ocpi_connectors = [{ ...snel, evse_uid: 'A' }, { ...ander, evse_uid: 'B' }, { ...traag, evse_uid: 'A' }];
    const live = await dashboard();
    expect(live.locations).toEqual([
      { ...b, evses: [{ ...twee, physical_reference: null, connectors: [ander] }] },
      { ...a, evses: [{ ...een, connectors: [snel, traag] }, { ...drie, physical_reference: null, connectors: [] }] },
    ]);
    expect(live.totals.evses).toBe(3);
    expect(live.statusCounts).toEqual({ CHARGING: 2, AVAILABLE: 1 });
  });

  it('neemt precies 24 uur voor de curve en 31 dagen voor de eerste hoogste afgeronde meting per Belgische dag', async () => {
    mem.loonRijen.ocpi_power_snapshots = [
      meting('2026-06-14T22:15:00.000Z', 39.24, 5),
      meting('2026-05-15T09:59:59.999Z', 990, 12),
      meting('2026-05-15T10:00:00.000Z', 114.88, 8),
      meting('2026-06-14T09:59:59.999Z', 30, 2),
      meting('2026-06-14T10:00:00.000Z', 42.19, 3),
      meting('2026-06-14T22:00:00.000Z', 39.16, 4),
      meting('2026-06-15T08:00:00.000Z', 12.07, 1),
    ];
    const live = await dashboard();
    expect(live.powerCurve).toEqual([
      { ts: '2026-06-14T10:00:00.000Z', kw: 42.2, charging: 3 },
      { ts: '2026-06-14T22:00:00.000Z', kw: 39.2, charging: 4 },
      { ts: '2026-06-14T22:15:00.000Z', kw: 39.2, charging: 5 },
      { ts: '2026-06-15T08:00:00.000Z', kw: 12.1, charging: 1 },
    ]);
    expect(live.powerDays).toEqual([
      { date: '2026-05-15', ts: '2026-05-15T10:00:00.000Z', kw: 114.9, charging: 8 },
      { date: '2026-06-14', ts: '2026-06-14T10:00:00.000Z', kw: 42.2, charging: 3 },
      { date: '2026-06-15', ts: '2026-06-14T22:00:00.000Z', kw: 39.2, charging: 4 },
    ]);
  });

  it('zet defecte punten eerst, dan storingen gestart in de laatste week op aflopend einduur of anders het beginuur', async () => {
    mem.loonRijen.ocpi_evses = ['AVAILABLE', 'UNKNOWN', 'INOPERATIVE', 'BLOCKED', 'CHARGING', 'OUTOFORDER', null]
      .map((status, i) => ({ uid: String(i), status }));
    const fout = (evse_uid: string | null, start: string, klasse: string, end_date_time: string | null = null) => ({
      ...beurt(start, start, 0), evse_uid, end_date_time, raw: { custom: { technicalFailClassification: klasse } },
    });
    mem.loonRijen.ocpi_sessions = [
      fout('A', '2026-06-08T10:00:00.000Z', 'Lang', '2026-06-15T08:00:00.000Z'),
      fout('B', '2026-06-08T09:59:59.999Z', 'Oud', '2026-06-15T09:00:00.000Z'),
      fout('C', '2026-06-15T07:00:00.000Z', 'OK'),
      fout(null, '2026-06-15T06:00:00.000Z', 'x'.repeat(81)),
      fout('D', '2026-06-14T18:00:00.000Z', ''),
      beurt('gewoon', '2026-06-14T09:00:00.000Z', 2),
    ];
    const live = await dashboard();
    expect(live.statusCounts.UNKNOWN).toBe(2);
    expect(live.storingen).toEqual([
      { soort: 'laadpunt', evseUid: '1', status: 'UNKNOWN', wanneer: null },
      { soort: 'laadpunt', evseUid: '2', status: 'INOPERATIVE', wanneer: null },
      { soort: 'laadpunt', evseUid: '3', status: 'BLOCKED', wanneer: null },
      { soort: 'laadpunt', evseUid: '5', status: 'OUTOFORDER', wanneer: null },
      { soort: 'laadpunt', evseUid: '6', status: 'UNKNOWN', wanneer: null },
      { soort: 'sessie', evseUid: 'A', classificatie: 'Lang', wanneer: '2026-06-15T08:00:00.000Z' },
      { soort: 'sessie', evseUid: null, classificatie: 'x'.repeat(80), wanneer: '2026-06-15T06:00:00.000Z' },
    ]);
  });

  it('kapt pas na het samenvoegen van de twee soorten storingen af op honderd', async () => {
    mem.loonRijen.ocpi_evses = [{ uid: 'A', status: 'BLOCKED' }];
    mem.loonRijen.ocpi_sessions = Array.from({ length: 101 }, (_, i) => ({
      ...beurt(String(i), new Date(Date.UTC(2026, 5, 15, 2, i)).toISOString(), 0),
      raw: { custom: { technicalFailClassification: 'F' + i } },
    }));
    const { storingen } = await dashboard();
    expect(storingen).toHaveLength(100);
    expect(storingen[0].soort).toBe('laadpunt');
    expect(storingen[1].classificatie).toBe('F100');
    expect(storingen[99].classificatie).toBe('F2');
  });
});
