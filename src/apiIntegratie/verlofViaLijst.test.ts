// @vitest-environment node
import { api, mem } from './harnas';
import { beforeEach, expect, it, vi } from 'vitest';

const reden = 'De bezetting is te laag';
const bewaar = (status: string, beslisReden?: string) => api('POST', '/api/leave', {
  token: 'tok-planner',
  body: mem.leave.map(r => r.id === 'l-a1' ? { ...r, status, beslisReden } : r),
});

beforeEach(async () => {
  const { sendLeaveDecisionEmail } = await import('../../api/_lib/email.js');
  vi.mocked(sendLeaveDecisionEmail).mockClear();
});

it('een weigering blijft definitief als de planner de hele lijst met een goedkeuring bewaart', async () => {
  const aanvraag = mem.leave.find(r => r.id === 'l-a1');
  Object.assign(aanvraag, { status: 'rejected', beslisReden: reden });
  const voor = structuredClone(mem.leave);
  const res = await bewaar('approved');
  expect(res.status).toBe(409);
  expect(mem.leave).toEqual(voor);
  expect(mem.activity.filter(r => r.entityId === aanvraag.id)).toEqual([]);
  expect(mem.meldingen).toEqual([]);
  expect(mem.pushesSent).toEqual([]);
  expect((await import('../../api/_lib/email.js')).sendLeaveDecisionEmail).not.toHaveBeenCalled();
});

it('een weigering via de hele lijst bewaart de reden en geeft ze door aan de aanvrager', async () => {
  const res = await bewaar('rejected', '  ' + reden + '  ');
  expect(res.status).toBe(200);
  expect(mem.leave.find(r => r.id === 'l-a1')).toMatchObject({ status: 'rejected', beslisReden: reden });
  const mail = (await import('../../api/_lib/email.js')).sendLeaveDecisionEmail;
  expect(mail).toHaveBeenCalledTimes(1);
  expect(mail).toHaveBeenCalledWith(expect.objectContaining({
    action: 'rejected', reden, to: mem.users.find(u => u.id === '3').email,
  }));
  expect(mem.pushesSent).toMatchObject([{
    userIds: ['3'], payload: { title: 'Verlof afgewezen', body: expect.stringContaining(reden) },
  }]);
  expect(mem.meldingen).toMatchObject([{ userId: '3', soort: 'verlof', tekst: expect.stringContaining(reden) }]);
  expect(mem.activity).toContainEqual(expect.objectContaining({
    entityId: 'l-a1', action: 'Verlof afgewezen', message: expect.stringContaining(reden),
  }));
});

it('een goedkeuring via de lijst neemt geen oude reden van weigering over', async () => {
  const res = await bewaar('approved', reden);
  expect(res.status).toBe(200);
  const rij = mem.leave.find(r => r.id === 'l-a1');
  expect(rij.status).toBe('approved');
  expect(rij.beslisReden).toBeUndefined();
  expect(mem.pushesSent[0].payload.body).not.toContain(reden);
});

it('een chauffeur kan voor dezelfde goedgekeurde dagen een tweede aanvraag indienen', async () => {
  const goedgekeurd = structuredClone(mem.leave.find(r => r.id === 'l-a2'));
  expect(goedgekeurd).toMatchObject({ userId: '3', status: 'approved' });
  const nieuw = {
    id: 'tweede-aanvraag', userId: '3', status: 'pending', type: goedgekeurd.type,
    startDate: goedgekeurd.startDate, endDate: goedgekeurd.endDate,
  };
  const eigen = mem.leave.filter(r => r.userId === '3');
  const res = await api('POST', '/api/leave', { token: 'tok-a', body: [...eigen, nieuw] });
  expect(res.status).toBe(200);
  const lijst = await api('GET', '/api/leave', { token: 'tok-a' });
  expect(lijst.status).toBe(200);
  const zelfdeDagen = lijst.json.filter((r: typeof nieuw) => r.startDate === nieuw.startDate && r.endDate === nieuw.endDate);
  expect(zelfdeDagen).toHaveLength(2);
  expect(zelfdeDagen).toEqual(expect.arrayContaining([goedgekeurd, expect.objectContaining(nieuw)]));
  expect(mem.activity).toMatchObject([{ entityId: nieuw.id, action: 'Verlof aangevraagd' }]);
  expect(mem.pushesSent).toMatchObject([{ payload: { title: 'Nieuwe verlofaanvraag' } }]);
  expect([...mem.pushesSent[0].userIds].sort()).toEqual(['1', '2']);
});

it('een verouderde kopie van een bestaande aanvraag blokkeert de nieuwe aanvraag van de chauffeur niet', async () => {
  const bestaand = structuredClone(mem.leave.find(r => r.id === 'l-a1'));
  // De oude datum is intussen voorbij. De server hoeft alleen de
  // nieuwe aanvraag te controleren en te bewaren.
  const oud = { ...bestaand, startDate: '2026-06-01', endDate: '2026-06-02' };
  const nieuw = {
    id: 'volgende-aanvraag', userId: '3', status: 'pending', type: 'betaald_verlof',
    startDate: '2026-09-07', endDate: '2026-09-08',
  };
  const res = await api('POST', '/api/leave', { token: 'tok-a', body: [oud, nieuw] });
  expect(res.status).toBe(200);
  expect(mem.leave.find(r => r.id === bestaand.id)).toEqual(bestaand);
  expect(mem.leave.find(r => r.id === nieuw.id)).toMatchObject(nieuw);
  expect(mem.activity).toMatchObject([{ entityId: nieuw.id, action: 'Verlof aangevraagd' }]);
});
