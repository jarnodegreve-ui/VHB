import { expect } from 'vitest';
import * as XLSX from 'xlsx';
import { api, invalidateUsersCache, mem } from './harnas';

// Eén dag met vier chauffeurs op het bord, gedeeld door de proeven over een dienst die door
// een of meer ruilen van hand tot hand gaat (ruilketen.test.ts, ruilTerugdienst.test.ts).
export const DAG = '2026-07-15'; // Een woensdag, een maand na de klok van het harnas.
export const [ANNA, BERT, CELIA, DORA, EVI] = ['101', '102', '103', '104', '105'];
export const VERWIJDERD = '999';
export const NAMEN: Record<string, string> = { [ANNA]: 'Anna Voorbeeld', [BERT]: 'Bert Voorbeeld', [CELIA]: 'Celia Voorbeeld', [DORA]: 'Dora Vertrokken', [EVI]: 'Evi Voorbeeld' };
export const KOLOMMEN = [ANNA, BERT, CELIA, EVI];

let excel: string[];
/** Wie er in de Excel staat: Anna, Bert, Celia en Evi, in die volgorde. */
export const zetExcel = (...codes: string[]) => {
  excel = codes;
  mem.planningMatrix = [{ id: 'm-dag', source_date: DAG, day_type: 'week', assignments: Object.fromEntries(KOLOMMEN.map((id, i) => [NAMEN[id], codes[i]])), raw_row: '' }];
};
/** Dienst 2101 bestaat uit twee delen, elke andere dienst uit één. */
export const rijen = (driverId: string, line: string) => (line === '2101'
  ? [['06:10', '09:15'], ['14:20', '17:30']]
  : [['07:00', '13:00']]).map(([startTime, endTime], i) => ({ id: `${DAG}-${line}-${i + 1}`, date: DAG, driverId, line, startTime, endTime }));
export const overname = (id: string, requesterId: string, targetDriverId: string, uur: string, extra: Record<string, unknown> = {}) => ({
  id, shiftId: `${DAG}-2101-1`, requesterId, targetDriverId, status: 'approved', reason: 'Ruil', swapType: 'overname',
  createdAt: '2026-06-01T08:00:00Z', decidedAt: `2026-06-02T${uur}:00:00Z`, shiftDate: DAG, shiftLine: '2101', ...extra,
});
export const rijdt = (line: string) => mem.planning.filter((r: any) => r.date === DAG && String(r.line) === line).map((r: any) => String(r.driverId));
export const opBord = async (id: string) => (await api('GET', '/api/month-planning?month=2026-07', { token: 'tok-admin' })).json.cells[id]?.[DAG];
export const importeer = async () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['datum', 'dagtype', ...KOLOMMEN.map((id) => NAMEN[id]), 'aantal'],
    [Date.parse(DAG) / 86400000 + 25569, 'week', ...excel, 1],
  ]), 'praktijk');
  const res = await api('POST', '/api/planning-matrix/import', { token: 'tok-admin', body: { xlsxBase64: XLSX.write(wb, { type: 'base64', bookType: 'xlsx' }), periode: { van: DAG, tot: DAG } } });
  expect([res.status, res.json.error]).toEqual([200, undefined]);
};

/** Dezelfde beslissing langs de twee wegen: de knop (PATCH) en de lijst (POST). */
export const WEGEN = ['PATCH', 'POST'] as const;
export type Weg = (typeof WEGEN)[number];
export const beslis = (weg: Weg, id: string, status: string, token = 'tok-planner') => (weg === 'PATCH'
  ? api('PATCH', `/api/swaps/${id}`, { token, body: { status, ifStatus: mem.swaps.find((s: any) => s.id === id)?.status } })
  : api('POST', '/api/swaps', { token, body: mem.swaps.map((s: any) => (s.id === id ? { ...s, status } : s)) }));
/** Alles wat een beslissing kan aanraken: rooster, ruilen met hun tijdstip, Activiteit, meldingen, mails. */
export const alles = () => JSON.stringify([mem.planning, mem.swaps, mem.activity, mem.pushesSent, mem.meldingen, mem.emailsSent, mem.swapStatusWissels]);
export const status = (id: string) => mem.swaps.find((s: any) => s.id === id)?.status;
/** De dag bij de opgegeven ruilen, met het rooster zoals de ruilen het achterlieten. */
export const stand = (ruilen: any[], ...planning: any[][]) => { mem.swaps = ruilen; mem.planning = planning.flat(); };

/** Dienst 2101 (twee delen) staat bij Anna, in de Excel en in het rooster. */
export const zetKlaar = () => {
  mem.users = [
    ...mem.users.filter((u: any) => u.role !== 'chauffeur'),
    ...Object.entries(NAMEN).map(([id, name]) => ({ id, name, email: `${id}@voorbeeld.test`, role: 'chauffeur', isActive: id !== DORA })),
  ];
  invalidateUsersCache();
  mem.services = [
    { id: 'x', serviceNumber: '2101', startTime: '06:10', endTime: '09:15', startTime2: '14:20', endTime2: '17:30' },
    { id: 'y', serviceNumber: '2102', startTime: '07:00', endTime: '13:00' },
  ];
  mem.planningCodes = [
    { code: 'vrij', category: 'absence', description: 'Vrij', countsAsShift: false, isDayOff: true },
    { code: 'eek6', category: 'service', description: 'Schoolrit', countsAsShift: true },
  ];
  mem.periodeImportGetrouw = true;
  zetExcel('2101', 'vrij', 'vrij', 'vrij');
  mem.planning = rijen(ANNA, '2101');
  mem.leave = [];
  mem.swaps = [];
  mem.activity = [];
  mem.pushesSent = [];
  mem.meldingen = [];
  mem.emailsSent = [];
  mem.swapStatusWissels = [];
};
