// @vitest-environment node
import { expect, it } from 'vitest';
import { api, mem } from './harnas';

it('houdt de bijlagen van een omleiding en een update met hetzelfde nummer en slot gescheiden', async () => {
  const id = 'proef-42';
  mem.diversions = [{ id, title: 'Omleiding', bijlagen: [{ slot: 1, filename: 'omleiding.pdf' }] }];
  mem.updates = [{ id, title: 'Bericht', bijlagen: [{ slot: 1, filename: 'bericht.pdf' }] }];
  const omleiding = `diversions/${id}-1.pdf`;
  const bericht = `update-bijlagen/${id}-1.pdf`;
  mem.opslag.add(omleiding);
  mem.opslag.add(bericht);

  const lees = async (pad: string) => {
    const res = await api('GET', pad, { token: 'tok-a' });
    expect(res.status).toBe(200);
    expect(res.json).toHaveLength(1);
    return res.json[0];
  };
  const eerste = await lees('/api/diversions');
  const tweede = await lees('/api/updates');
  expect(eerste).toMatchObject({ id, title: 'Omleiding', bijlagen: [{ filename: 'omleiding.pdf', slot: 1 }] });
  expect(tweede).toMatchObject({ id, title: 'Bericht', bijlagen: [{ filename: 'bericht.pdf', slot: 1 }] });
  expect(eerste.bijlagen[0].url).toBeTruthy();
  expect(tweede.bijlagen[0].url).toBeTruthy();
  expect(eerste.bijlagen[0].url).not.toBe(tweede.bijlagen[0].url);

  mem.opslag.delete(omleiding);
  expect((await lees('/api/diversions')).bijlagen).toBeUndefined();
  expect((await lees('/api/updates')).bijlagen).toEqual(tweede.bijlagen);
});
