import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Wat de browser over gelezen updates vraagt en hoe ze het antwoord leest (28C). Alleen `apiJson` is vervangen. */
const { apiJson } = vi.hoisted(() => ({ apiJson: vi.fn() }));
vi.mock('./api', () => ({ apiJson }));

import { fetchMijnUpdateReads, fetchUpdateReadCounts, markUpdatesRead } from './updateReads';

beforeEach(() => { apiJson.mockReset(); });

describe('gelezen updates in de browser', () => {
  it('stuurt de nummers in één keer mee, en niets als er geen zijn', async () => {
    await markUpdatesRead([]);
    expect(apiJson).not.toHaveBeenCalled();
    await markUpdatesRead(['u-1', 'u-2']);
    expect(apiJson.mock.calls).toEqual([['/api/updates/read', { method: 'POST', body: JSON.stringify({ updateIds: ['u-1', 'u-2'] }) }]]);
  });

  it('geeft een mislukte bevestiging door, zodat het scherm ze later opnieuw kan sturen', async () => {
    apiJson.mockRejectedValue(new Error('weg'));
    await expect(markUpdatesRead(['u-1'])).rejects.toThrow('weg');
  });

  it.each([
    ['een chauffeur', { ids: ['u-1', 7], telt: true }, { ids: ['u-1', '7'], telt: true }],
    ['iemand die niet meetelt', { ids: [], telt: false }, { ids: [], telt: false }],
    ['een antwoord zonder lijst', { ids: 'u-1' }, { ids: [], telt: true }],
    ['een leeg antwoord', null, { ids: [], telt: true }],
    ['een lijst in plaats van een antwoord', ['u-1'], { ids: [], telt: true }],
    ['een tekst', 'u-1', { ids: [], telt: true }],
  ])('leest de eigen leesstaat: %s', async (_wat, antwoord, verwacht) => {
    apiJson.mockResolvedValue(antwoord);
    expect(await fetchMijnUpdateReads()).toEqual(verwacht);
    expect(apiJson.mock.calls).toEqual([['/api/updates/read']]);
  });

  it('haalt de teller voor de planning op', async () => {
    apiJson.mockResolvedValue({ counts: { 'u-1': 2 }, totalChauffeurs: 3 });
    expect(await fetchUpdateReadCounts()).toEqual({ counts: { 'u-1': 2 }, totalChauffeurs: 3 });
    expect(apiJson.mock.calls).toEqual([['/api/updates/read-counts']]);
  });
});
