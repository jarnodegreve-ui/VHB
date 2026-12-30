// @vitest-environment node
import { api, mem } from './harnas';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const meld = (velden: Record<string, unknown> = {}) => api('POST', '/api/leave/sick-report', {
  token: 'tok-admin', body: { userId: '3', ...velden },
});

beforeEach(() => {
  mem.users.find(u => u.id === '1').name = 'Beheer Proef';
  mem.users.find(u => u.id === '3').name = 'Chauffeur Proef';
});

afterEach(() => { vi.restoreAllMocks(); });

it('om half een in België geldt zonder datums alleen de nieuwe dag', async () => {
  vi.setSystemTime(new Date('2026-06-15T22:30:00Z'));
  const zelfdeDag = { type: 'ziekte', startDate: '2026-06-16', endDate: '2026-06-16' };
  mem.leave.push(
    { ...zelfdeDag, id: 'collega', userId: '4', status: 'approved' },
    { ...zelfdeDag, id: 'ingetrokken', userId: '3', status: 'cancelled' },
  );
  const bewaar = vi.spyOn(await import('../../api/_lib/storage.js'), 'saveLeaveData');
  const res = await meld();
  expect(res.status).toBe(200);
  expect(res.json).toMatchObject({ success: true, leave: {
    userId: '3', type: 'ziekte', status: 'approved', comment: '',
    startDate: '2026-06-16', endDate: '2026-06-16',
    createdAt: '2026-06-15T22:30:00.000Z', decidedAt: '2026-06-15T22:30:00.000Z',
  } });
  expect(bewaar).toHaveBeenCalledExactlyOnceWith([res.json.leave]);
  expect(mem.leave.find(r => r.id === res.json.leave.id)).toEqual(res.json.leave);
  const vers = await api('GET', '/api/leave', { token: 'tok-admin' });
  expect(vers.status).toBe(200);
  expect(vers.headers.get('x-collection-revision')).toBeTruthy();
  expect(res.headers.get('x-collection-revision')).toBe(vers.headers.get('x-collection-revision'));
  expect(mem.activity).toMatchObject([{
    entityType: 'leave', entityId: res.json.leave.id,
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
    // Ook bij een oude dubbele toewijzing moet de mail beide nummers tonen.
    { driverId: '3', date: '2027-01-18', line: '8100' },
    { driverId: '3', date: '2027-01-05', line: '8101' },
    { driverId: '3', date: '2026-12-30', line: '8101' },
    { driverId: '3', date: '2026-12-30', line: ' 8101 ' },
    { driverId: '3', date: '2026-12-29', line: '8104' },
    { driverId: '3', date: '2027-02-03', line: '8105' },
  ];
  // Laat één rij van een collega door de eerste filter, zodat de eigen controle van de route meetelt.
  const opslag = await import('../../api/_lib/storage.js');
  const lees = opslag.getPlanningData;
  vi.spyOn(opslag, 'getPlanningData').mockImplementation(async filters => {
    const eigen = await lees(filters);
    return filters?.monthIso === '2027-01' ? [...eigen, { driverId: '4', date: '2027-01-18', line: '8106' }] : eigen;
  });
  const res = await meld({ startDate: '2026-12-30', endDate: '2027-02-02' });
  expect(res.status).toBe(200);
  expect(mem.planningMaandFilters).toEqual(['2026-12', '2027-01', '2027-02']);
  // Zonder de link van de knop: het nummer van de melding is willekeurig en kan zelf op een dienst lijken.
  const tekst = (mem.emailsSent[0].text ?? '').replace(res.json.leave.id, '');
  expect(tekst.match(/81[0-9]{2}/g)).toEqual(['8101', '8101', '8102', '8100', '8103']);
  expect(tekst).toMatch(/30 dec.*, 8101/);
  expect(tekst).toMatch(/5 jan.*, 8101/);
  expect(tekst).toMatch(/18 jan.*, 8102 \/ 8100/);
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
  const bewaard = 'Vertrouwelijke proeftekst'.padEnd(1000, 'x');
  const comment = bewaard + 'y';
  const res = await meld({ startDate: '2026-09-02', comment });
  expect(res.status).toBe(200);
  expect(mem.leave.find(r => r.id === res.json.leave.id).comment).toBe(bewaard);
  const tekst = 'Chauffeur Proef is ziek gemeld voor 02/09/2026.';
  expect(mem.pushesSent).toHaveLength(1);
  expect([...mem.pushesSent[0].userIds].sort()).toEqual(['2', '5', '6', '9']);
  expect(mem.pushesSent[0].payload).toMatchObject({ title: 'Ziekmelding', body: tekst, url: '/?view=ziekte' });
  expect(mem.meldingen.map(m => m.userId).sort()).toEqual(['2', '5', '6', '9']);
  for (const rij of mem.meldingen) expect(rij.tekst).toBe(tekst);
  expect(uitgaand).toHaveBeenCalledTimes(2);
  expect(mem.emailsSent.map(m => m.to)).toEqual(expect.arrayContaining([[invoerder.email], ['tweede@example.invalid']]));
  for (const [brief] of uitgaand.mock.calls) {
    expect(brief.soort).toBe('ziekmelding');
    expect(brief.door).toBe('Beheer Proef');
    expect(brief.text).toContain('Beheer Proef');
    // De knop opent de melding zelf op Ziekte (30-12, het scherm Vandaag is weg).
    for (const inhoud of [brief.text, brief.html]) expect(inhoud).toContain(`/beheer/ziekte/${res.json.leave.id}`);
    expect(brief.html).toContain('Open de ziekmelding');
    expect(brief.html).not.toContain('/vandaag');
  }
  expect(JSON.stringify([uitgaand.mock.calls, mem.meldingen, mem.pushesSent, mem.activity])).not.toContain('Vertrouwelijke proeftekst');
});

it('het kenmerk voor het foutenlog van de ziektemail verwijst naar de chauffeur en niet naar de beheerder', async () => {
  const res = await meld({ startDate: '2026-09-02' });
  expect(res.status).toBe(200);
  expect(mem.emailsSent).toMatchObject([{ soort: 'ziekmelding', context: 'sick:3' }]);
});
