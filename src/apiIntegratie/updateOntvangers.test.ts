// @vitest-environment node
import { api, mem } from './harnas';
import { expect, it } from 'vitest';

it.each([false, true])('een nieuwe update bereikt alleen actieve chauffeurs (dringend: %s)', async isUrgent => {
  const actief = mem.users.find(u => u.id === '3');
  const gepauzeerd = mem.users.find(u => u.id === '4');
  gepauzeerd.isActive = false;
  const nieuw = { id: 'u-proef', date: '2026-06-15', title: 'Proefbericht', category: 'algemeen', content: 'Proef', isUrgent };
  const res = await api('POST', '/api/updates', { token: 'tok-planner', body: [nieuw, ...mem.updates] });
  expect(res.status).toBe(200);
  expect(mem.pushesSent).toHaveLength(1);
  expect(mem.pushesSent[0]).toMatchObject({
    userIds: [actief.id], payload: { soort: 'update', body: nieuw.title, title: isUrgent ? 'Belangrijke update' : 'Nieuwe update' },
  });
  expect(mem.meldingen).toHaveLength(1);
  expect(mem.meldingen[0]).toMatchObject({ userId: actief.id, soort: 'update', tekst: nieuw.title });
});
