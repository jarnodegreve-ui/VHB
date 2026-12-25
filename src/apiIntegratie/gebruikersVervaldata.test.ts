// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api, mem } from './harnas';

describe('Vervaldata bij verschillende gebruikers en documenten', () => {
  const adres = '/api/user-expiries';
  const code = { userId: '3', soort: 'code95', validUntil: '2028-02-29' };
  const medisch = { userId: '3', soort: 'medische_schifting', validUntil: '2028-04-01' };
  const andere = { userId: '4', soort: 'code95', validUntil: '2027-12-15' };

  it('geeft de nieuwe datum en de planner aan de juiste gebruiker en documentsoort door', async () => {
    mem.userExpiries = [medisch, andere, { ...code, validUntil: '2026-01-05' }];
    const antwoord = await api('PUT', adres, { token: 'tok-planner', body: code });
    expect(antwoord.status).toBe(200);
    expect(mem.userExpiries).toEqual([medisch, andere, { ...code, updatedBy: '2', updatedAt: null }]);
    expect((await api('GET', adres, { token: 'tok-a' })).json).toEqual([medisch, code]);
    expect((await api('GET', adres, { token: 'tok-b' })).json).toEqual([andere]);
  });

  it('wist bij een lege datum uitsluitend de gekozen combinatie', async () => {
    mem.userExpiries = [code, medisch, andere];
    const antwoord = await api('PUT', adres, {
      token: 'tok-admin', body: { ...code, validUntil: '   ' },
    });
    expect(antwoord.status).toBe(200);
    expect(mem.userExpiries).toEqual([medisch, andere]);
    expect((await api('GET', adres, { token: 'tok-planner' })).json).toEqual([medisch, andere]);
  });
});
