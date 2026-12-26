import { beforeEach, expect, it } from 'vitest';
import { getLeaveData, saveLeaveData, schrijfLeaveAlsStatus } from '../api/_lib/storage';
import { leegDatabase } from './hulp';

beforeEach(leegDatabase);

it('twee planners lezen dezelfde wachtende aanvraag en alleen de eerste beslissing telt', async () => {
  const aanvraag = {
    id: 'eerste', userId: 'proef', startDate: '2026-11-02', endDate: '2026-11-04',
    type: 'betaald_verlof', status: 'pending', createdAt: '2026-10-02T09:00:00Z',
  };
  // De tweede rij heeft dezelfde status. Ook de voorwaarde op het id moet tellen.
  const andere = { ...aanvraag, id: 'tweede', userId: 'ander' };
  await saveLeaveData([aanvraag, andere]);
  const [plannerA] = await getLeaveData();
  const [plannerB] = await getLeaveData();
  expect(plannerA.status).toBe('pending');
  expect(plannerB.status).toBe('pending');

  const beslissing = {
    ...plannerA, status: 'rejected', beslisReden: 'Te weinig bezetting', decidedAt: '2026-10-03T08:00:00Z',
  };
  expect(await schrijfLeaveAlsStatus(beslissing, plannerA.status)).toBe(true);
  expect(await schrijfLeaveAlsStatus({
    ...plannerB, status: 'approved', decidedAt: '2026-10-03T08:00:01Z',
  }, plannerB.status)).toBe(false);

  expect(await getLeaveData()).toMatchObject([beslissing, andere]);
});
