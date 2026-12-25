// @vitest-environment node
import { api, baseUrl, mem } from './harnas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const excel = async (pad: string) => {
  const res = await fetch(baseUrl + '/api/ocpi/' + pad, {
    headers: { Authorization: 'Bearer tok-admin', 'X-Device-Token': 'dev-ok' },
  });
  expect(res.status).toBe(200);
  expect(res.headers.get('content-disposition')).toContain('filename="vhb-laadplein-historiek-2026-06-15.xlsx"');
  const xlsx = await import('xlsx');
  const boek = xlsx.read(Buffer.from(await res.arrayBuffer()), { type: 'buffer' });
  return (naam: string) => xlsx.utils.sheet_to_json<any[]>(boek.Sheets[naam], { header: 1, raw: true });
};
const haal = async (pad: string) => {
  const res = await api('GET', '/api/ocpi/' + pad, { token: 'tok-admin' });
  expect(res.status).toBe(200);
  return res.json;
};
const beurt = (id: string, evse_uid: string, start_date_time: string, kwh: number, klasse: string | null = null) =>
  ({ id, evse_uid, start_date_time, kwh, status: 'COMPLETED', klasse });
const slot = (ts: string, total_power_kw: number, charging: number) => ({ ts, total_power_kw, charging });
const punten = [
  { uid: 'X', evseId: 'Proef X', physicalReference: 'Links' },
  { uid: 'Y', evseId: null, physicalReference: 'Rechts' },
];

beforeEach(() => {
  // 15 juni om 00.30 uur in België.
  vi.setSystemTime(new Date('2026-06-14T22:30:00.000Z'));
  mem.loonRijen.ocpi_evses = [
    { uid: 'X', evse_id: 'Proef X', physical_reference: 'Links' },
    { uid: 'Y', evse_id: null, physical_reference: 'Rechts' },
  ];
  mem.loonRijen.ocpi_connectors = [];
  mem.loonRijen.ocpi_dagpieken = [];
  mem.loonRijen.ocpi_power_snapshots = [];
});

describe('Historiek op het scherm en in Excel', () => {
  beforeEach(() => {
    mem.loonRijen.ocpi_sessions = [
      beurt('oud', 'X', '2026-04-04T10:00:00.000Z', 2),
      beurt('eerste', 'X', '2026-04-30T22:15:00.000Z', 4.2),
      beurt('vijftien', 'Y', '2026-05-15T21:59:00.000Z', 8.6),
      beurt('zestien', 'X', '2026-05-15T22:00:00.000Z', 13),
      { ...beurt('ongeldig', 'Y', '2026-05-12T10:00:00.000Z', 700), status: 'INVALID' },
      { ...beurt('juni', 'Y', '2026-05-31T22:30:00.000Z', 24), periodes: [{ dimensions: [{ type: 'TIME', volume: 1.5 }] }] },
      beurt('tweede', 'X', '2026-06-11T12:00:00.000Z', 21),
      beurt('stuk', 'X', '2026-06-12T14:00:00.000Z', 0, 'LOW_POWER'),
      beurt('vandaag', 'X', '2026-06-14T22:01:00.000Z', 6),
    ];
    mem.loonRijen.ocpi_dagpieken = [{ dag: '2026-04-04', piek_kw: 41, piek_ts: '2026-04-04T12:00:00.000Z', charging: 3 }];
    mem.loonRijen.ocpi_power_snapshots = [
      slot('2026-04-30T22:29:59.999Z', 700, 20), slot('2026-04-30T22:30:00.000Z', 89, 8),
      slot('2026-06-14T22:15:00.000Z', 65, 7),
    ];
  });

  it('vergelijkt alleen geldige beurten van 1 tot en met 15 mei en telt juni mee bij elk punt', async () => {
    const h = await haal('historiek');
    expect(h.vergelijkLopend).toEqual({ van: '2026-05-01', tot: '2026-05-15', maand: null, kwh: 12.8 });
    expect(h.matrix).toEqual([
      { evseUid: 'X', evseId: 'Proef X', physicalReference: 'Links', perMaand: { '2026-04': 2, '2026-05': 17.2, '2026-06': 27 }, totaal: 46.2 },
      { evseUid: 'Y', evseId: null, physicalReference: 'Rechts', perMaand: { '2026-04': 0, '2026-05': 8.6, '2026-06': 24 }, totaal: 32.6 },
    ]);
  });

  it('leest precies 45 keer 24 uur aan kwartieren en behoudt een oudere bewaarde dagpiek', async () => {
    const h = await haal('historiek');
    expect(h.maanden).toMatchObject([
      { maand: '2026-04', piekKw: 41, piekCharging: 3, piekDag: '2026-04-04' },
      { maand: '2026-05', piekKw: 89, piekCharging: 8, piekDag: '2026-05-01' },
      { maand: '2026-06', piekKw: 65, piekCharging: 7, piekDag: '2026-06-15', laadMin: 90, klassen: { LOW_POWER: 1 } },
    ]);
  });

  it('zet ook de lopende maand in beide bladen en in de rijtotalen en kolomtotalen', async () => {
    const blad = await excel('historiek?format=xlsx');
    expect(blad('Laadpunt per maand')).toEqual([
      ['Laadpunt', 'Bus', '2026-04', '2026-05', '2026-06', 'Totaal kWh'],
      ['Proef X', '', 2, 17.2, 27, 46.2], ['Rechts', '', 0, 8.6, 24, 32.6], ['Totaal', '', 2, 25.8, 51, 78.8],
    ]);
    expect(blad('Per maand').slice(-2)).toEqual([
      ['2026-06', 51, 3, 1, 4, 3, 17, 24, '2026-06-01', 65, '2026-06-15', '00:15', 65, 1, 1.5],
      ['Totaal', 78.8, 7, 1, 8, 7, '', '', '', 89, '2026-05-01', '00:30', '', 3, 1.5],
    ]);
  });
});

describe('Dagdetails en de lijst met laadbeurten', () => {
  beforeEach(() => {
    mem.loonRijen.ocpi_sessions = [
      beurt('laat', 'Y', '2026-06-13T21:00:00.000Z', 12),
      beurt('vroeg', 'X', '2026-06-12T22:01:00.000Z', 17),
      beurt('mislukt', 'X', '2026-06-13T03:00:00.000Z', 0, 'ABRUPT_STOP'),
      { ...beurt('ongeldig', 'X', '2026-06-13T02:00:00.000Z', 99, 'LOW_POWER'), status: 'INVALID' },
      beurt('buiten', 'X', '2026-06-13T22:00:00.000Z', 15),
    ];
  });

  it('toont het aantal bussen bij elk kwartier en bij de piek, en de sessies op oplopend uur', async () => {
    mem.loonRijen.ocpi_power_snapshots = [
      slot('2026-06-13T12:30:00.000Z', 32, 4), slot('2026-06-13T12:15:00.000Z', 71.38, 5),
      slot('2026-06-12T22:15:00.000Z', 13.59, 2), slot('2026-06-13T22:00:00.000Z', 180, 11),
    ];
    const dag = await haal('dag?dag=2026-06-13');
    expect(dag).toMatchObject({
      kwh: 29, laadbeurten: 2, mislukt: 1, piekKw: 71.4, piekTs: '2026-06-13T12:15:00.000Z', piekCharging: 5,
      slots: [
        { ts: '2026-06-12T22:15:00.000Z', kw: 13.6, charging: 2 },
        { ts: '2026-06-13T12:15:00.000Z', kw: 71.4, charging: 5 },
        { ts: '2026-06-13T12:30:00.000Z', kw: 32, charging: 4 },
      ],
    });
    expect(dag.laadpunten).toEqual(punten);
    expect(dag.sessies.map((s: any) => s.id)).toEqual(['vroeg', 'ongeldig', 'mislukt', 'laat']);
  });

  it('geeft zonder metingen geen fictief uur, vermogen of aantal bussen bij de piek', async () => {
    const dag = await haal('dag?dag=2026-06-13');
    expect(dag).toMatchObject({ slots: [], piekKw: null, piekTs: null, piekCharging: null });
  });

  it('houdt de keuzelijst volledig en toont alleen de gekozen sessies, nieuwste eerst', async () => {
    const lijst = await haal('sessies?van=2026-06-13&tot=2026-06-13&evse=X');
    expect(lijst.laadpunten).toEqual(punten);
    expect(lijst).toMatchObject({ totaal: 3, afgekapt: false });
    expect(lijst.sessies.map((s: any) => s.id)).toEqual(['mislukt', 'ongeldig', 'vroeg']);
  });

  it.each([5000, 5001])('geeft bij %i beurten het echte aantal en maximaal de 5000 nieuwste', async aantal => {
    mem.loonRijen.ocpi_sessions = Array.from({ length: aantal }, (_, i) =>
      beurt(String(i), 'X', new Date(Date.UTC(2026, 5, 12, 8, 0, i)).toISOString(), 1));
    const lijst = await haal('sessies?maand=2026-06');
    expect(lijst.totaal).toBe(aantal);
    expect(lijst.afgekapt).toBe(aantal > 5000);
    expect(lijst.sessies).toHaveLength(5000);
    expect(lijst.sessies[0].id).toBe(String(aantal - 1));
    expect(lijst.sessies.at(-1).id).toBe(String(aantal - 5000));
  });
});
