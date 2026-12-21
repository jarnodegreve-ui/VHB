// @vitest-environment node
import { api, mem } from './harnas';
import { voegVensterRuilenToe } from './ruilVensterVoorbeelden';
import { beforeEach, describe, expect, it } from 'vitest';

describe('dienstruil: de actuele lijst ophalen', () => {
  beforeEach(voegVensterRuilenToe);

  it('staf krijgt het venster (open of recent)', async () => {
    const res = await api('GET', '/api/swaps', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    expect(res.json.map((s: any) => s.id).sort()).toEqual(['s-1', 's-2', 's-komend', 's-open']);
  });

  it('een chauffeur krijgt alleen zijn eigen ruilen in het venster', async () => {
    const res = await api('GET', '/api/swaps', { token: 'tok-a' });
    // s-oud is van hem maar in het archief; s-ouder is niet van hem.
    expect(res.json.map((s: any) => s.id).sort()).toEqual(['s-1', 's-komend', 's-open']);
  });
});

describe('dienstruil: het archief ophalen', () => {
  beforeEach(voegVensterRuilenToe);

  it('GET /api/swaps/archief geeft de rest per pagina, het jongste beslismoment eerst, met het verloop', async () => {
    mem.activity.push({ domain: 'swaps', action: 'Dienstruil afgewezen', message: 'x', entityType: 'swap', entityId: 's-oud', actorName: 'Pieter Planner', actorRole: 'planner', gelogdOp: '2026-01-11T08:00:00Z' });
    const p1 = await api('GET', '/api/swaps/archief?vanaf=0&aantal=1', { token: 'tok-planner' });
    expect(p1.status).toBe(200);
    expect(p1.json).toMatchObject({ totaal: 2, grens: '2026-03-01' });
    expect(p1.json.ruilen.map((s: any) => s.id)).toEqual(['s-oud']);
    expect(p1.json.ruilen[0].verloop.at(-1)).toMatchObject({ door: 'planner', naam: 'Pieter Planner' });
    const p2 = await api('GET', '/api/swaps/archief?vanaf=1&aantal=1', { token: 'tok-planner' });
    expect(p2.json.ruilen.map((s: any) => s.id)).toEqual(['s-ouder']);
  });

  it('staf filtert het archief per persoon en op een begindag; een ongeldige dag is een 400', async () => {
    const persoon = await api('GET', '/api/swaps/archief?persoon=2', { token: 'tok-planner' });
    expect(persoon.json.ruilen.map((s: any) => s.id)).toEqual(['s-ouder']);
    const sinds = await api('GET', '/api/swaps/archief?sinds=2026-01-01', { token: 'tok-planner' });
    expect(sinds.json.ruilen.map((s: any) => s.id)).toEqual(['s-oud']);
    expect(sinds.json.totaal).toBe(1);
    const fout = await api('GET', '/api/swaps/archief?sinds=gisteren', { token: 'tok-planner' });
    expect(fout.status).toBe(400);
  });

  it('een chauffeur krijgt in het archief alleen zijn eigen aanvragen, zonder de naam van de planner', async () => {
    mem.activity.push({ domain: 'swaps', action: 'Dienstruil afgewezen', message: 'x', entityType: 'swap', entityId: 's-oud', actorName: 'Pieter Planner', actorRole: 'planner', gelogdOp: '2026-01-11T08:00:00Z' });
    const a = await api('GET', '/api/swaps/archief?persoon=4', { token: 'tok-a' });
    expect(a.json.ruilen.map((s: any) => s.id)).toEqual(['s-oud']);
    expect(JSON.stringify(a.json)).not.toContain('Pieter Planner');
    // Chauffeur B (4) vroeg s-ouder aan; s-oud is van A, ook al is B daar de collega.
    const b = await api('GET', '/api/swaps/archief', { token: 'tok-b' });
    expect(b.json.ruilen.map((s: any) => s.id)).toEqual(['s-ouder']);
  });
});

describe('dienstruil: één ruil ophalen', () => {
  beforeEach(voegVensterRuilenToe);

  it('GET /api/swaps/:id geeft één ruil voor een oude link; een chauffeur alleen als hij erbij betrokken is', async () => {
    const staf = await api('GET', '/api/swaps/s-ouder', { token: 'tok-planner' });
    expect(staf.status).toBe(200);
    expect(staf.json.id).toBe('s-ouder');
    expect(Array.isArray(staf.json.verloop)).toBe(true);
    const eigen = await api('GET', '/api/swaps/s-oud', { token: 'tok-a' });
    expect(eigen.status).toBe(200);
    // s-ouder is tussen 4 en 2: niet van A, en dat ziet er hetzelfde uit als onbestaand.
    const vreemd = await api('GET', '/api/swaps/s-ouder', { token: 'tok-a' });
    const weg = await api('GET', '/api/swaps/bestaat-niet', { token: 'tok-a' });
    expect(vreemd.status).toBe(404);
    expect(weg.status).toBe(404);
    expect(vreemd.json).toEqual(weg.json);
  });

  it('GET /api/swaps/:id weigert een id met tekens die het filter breken, en geeft alleen precies dat id', async () => {
    for (const id of ['x","s-oud', 's-oud)', 'a,b']) {
      const res = await api('GET', `/api/swaps/${encodeURIComponent(id)}`, { token: 'tok-planner' });
      expect(res.status).toBe(404);
    }
    const goed = await api('GET', '/api/swaps/s-oud', { token: 'tok-planner' });
    expect(goed.status).toBe(200);
    expect(goed.json.id).toBe('s-oud');
  });
});
