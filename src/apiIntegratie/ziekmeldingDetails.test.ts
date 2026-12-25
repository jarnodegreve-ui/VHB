// @vitest-environment node
import { api, mem } from './harnas';
import { beforeEach, expect, it, vi } from 'vitest';

const meld = (velden: Record<string, unknown> = {}) => api('POST', '/api/leave/sick-report', {
  token: 'tok-admin', body: { userId: '3', ...velden },
});

beforeEach(() => {
  mem.users.find(u => u.id === '1').name = 'Beheer Proef';
  mem.users.find(u => u.id === '3').name = 'Chauffeur Proef';
});

it('om half een in België geldt zonder datums alleen de nieuwe dag', async () => {
  vi.setSystemTime(new Date('2026-06-15T22:30:00Z'));
  const res = await meld();
  expect(res.status).toBe(200);
  expect(res.json).toMatchObject({ success: true, leave: {
    userId: '3', type: 'ziekte', status: 'approved', comment: '',
    startDate: '2026-06-16', endDate: '2026-06-16',
  } });
  expect(mem.leave.filter(r => r.type === 'ziekte')).toEqual([res.json.leave]);
  expect(mem.activity).toMatchObject([{
    action: 'Ziekmelding', message: 'Chauffeur Proef ziek gemeld voor 16/06/2026 (door Beheer Proef).',
  }]);
});

async function geweigerd(velden: Record<string, string>, status: number, error: string) {
  const voor = structuredClone(mem.leave);
  const res = await meld(velden);
  expect(res.status).toBe(status);
  expect(res.json.error).toBe(error);
  expect(mem.leave).toEqual(voor);
  expect(mem.activity).toEqual([]);
  expect(mem.meldingen).toEqual([]);
  expect(mem.pushesSent).toEqual([]);
  expect(mem.emailsSent).toEqual([]);
}

it.each([
  ['2026-02-01', '2026-02-31', 'Ongeldige einddatum.'],
  ['2026-06-12', '2026-06-11', 'Einddatum ligt vóór de startdatum.'],
  ['2026-01-01', '2027-01-03', 'Ziekteperiode is langer dan een jaar, controleer de datums (tikfout in het jaartal?).'],
])('een ongeldige periode van %s tot %s heeft geen gevolgen', async (startDate, endDate, fout) => {
  await geweigerd({ startDate, endDate }, 400, fout);
});

it('een onbekende gebruiker kan niet ziek worden gemeld', async () => {
  await geweigerd({ userId: 'onbekend' }, 400, 'Onbekende gebruiker.');
});

it('ook een chauffeur moet nog actief zijn', async () => {
  mem.users.find(u => u.id === '3').isActive = false;
  await geweigerd({}, 400, 'Ziek melden kan alleen voor een actieve chauffeur.');
});

it.each([['2026-09-01', '2026-09-03'], ['2026-09-07', '2026-09-08']])(
  'ook één gedeelde grensdag geeft de bestaande periode terug (%s tot %s)', async (startDate, endDate) => {
    mem.leave.push({
      id: 'ziek', userId: '3', type: 'ziekte', status: 'approved', startDate: '2026-09-03', endDate: '2026-09-07',
    });
    await geweigerd({ startDate, endDate }, 409,
      'Chauffeur Proef staat al ziek gemeld voor 03/09/2026 t/m 07/09/2026. Pas die melding aan via Beheer › Ziekte.');
  },
);

it('rond nieuwjaar staan alleen de eigen diensten per dag in volgorde in de mail', async () => {
  mem.planning = [
    { driverId: '3', date: '2027-02-02', line: '8103' },
    { driverId: '3', date: '2027-01-18', line: '8102' },
    { driverId: '3', date: '2027-01-05', line: '8101' },
    { driverId: '3', date: '2026-12-30', line: '8101' },
    { driverId: '3', date: '2026-12-30', line: ' 8101 ' },
    { driverId: '3', date: '2026-12-29', line: '8104' },
    { driverId: '3', date: '2027-02-03', line: '8105' },
    { driverId: '4', date: '2027-01-18', line: '8106' },
  ];
  const res = await meld({ startDate: '2026-12-30', endDate: '2027-02-02' });
  expect(res.status).toBe(200);
  expect(mem.planningMaandFilters).toEqual(['2026-12', '2027-01', '2027-02']);
  const tekst = mem.emailsSent[0].text ?? '';
  expect(tekst.match(/81[0-9]{2}/g)).toEqual(['8101', '8101', '8102', '8103']);
  expect(tekst).toMatch(/30 dec.*, 8101/);
  expect(tekst).toMatch(/5 jan.*, 8101/);
  expect(tekst).toMatch(/18 jan.*, 8102/);
  expect(tekst).toMatch(/2 feb.*, 8103/);
});

it('de invoerder krijgt als beheerder wel mail, de toelichting blijft privé', async () => {
  const email = await import('../../api/_lib/email.js');
  const uitgaand = vi.mocked(email.sendEmail).mockClear();
  const invoerder = mem.users.find(u => u.id === '1');
  mem.users.push(
    { id: '5', role: 'admin', isActive: true, email: 'tweede@example.invalid' },
    { id: '6', role: 'admin', isActive: true, email: '' },
    { id: '7', role: 'admin', isActive: false, email: 'stil@example.invalid' },
    { id: '8', role: 'planner', isActive: false, email: 'pauze@example.invalid' },
    { id: '9', role: 'planner', isActive: true, email: 'extra@example.invalid' },
  );
  const comment = 'Vertrouwelijke proeftekst';
  const res = await meld({ startDate: '2026-09-02', comment });
  expect(res.status).toBe(200);
  expect(mem.leave.find(r => r.id === res.json.leave.id).comment).toBe(comment);
  const tekst = 'Chauffeur Proef is ziek gemeld voor 02/09/2026.';
  expect(mem.pushesSent).toHaveLength(1);
  expect([...mem.pushesSent[0].userIds].sort()).toEqual(['2', '5', '6', '9']);
  expect(mem.pushesSent[0].payload).toMatchObject({ title: 'Ziekmelding', body: tekst });
  expect(mem.meldingen.map(m => m.userId).sort()).toEqual(['2', '5', '6', '9']);
  for (const rij of mem.meldingen) expect(rij.tekst).toBe(tekst);
  expect(uitgaand).toHaveBeenCalledTimes(2);
  expect(mem.emailsSent.map(m => m.to)).toEqual(expect.arrayContaining([[invoerder.email], ['tweede@example.invalid']]));
  for (const [brief] of uitgaand.mock.calls) {
    expect(brief.door).toBe('Beheer Proef');
    expect(brief.text).toContain('Beheer Proef');
  }
  expect(JSON.stringify([uitgaand.mock.calls, mem.meldingen, mem.pushesSent, mem.activity])).not.toContain(comment);
});
