// @vitest-environment node
import { api, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const PAD = '/api/planning';
const REV = 'x-collection-revision';
const OUD = { id: 'rit', driverId: '3', date: '2026-07-14', line: 'A' };
const NIEUW = { ...OUD, line: 'B' };
const BEWAARD = { ...NIEUW, busNumber: '' };
// Vaste revisies voor [OUD] en [BEWAARD]. De opslag vult een veld aan dat de aanvraag niet bevat.
const VOOR = 'xF8wVuZyE4RTclcQ2K4H4O';
const NA = '8kvYMXamwVXXF5xCrl5ZNl';
const opdrachten = [
  ['planner', 'tok-planner', false],
  ['beheerder', 'tok-admin', false],
  ['beheerder die wist', 'tok-admin', true],
] as const;
const stuur = (token: string, wissen: boolean) => api('POST', PAD, {
  token, revisie: null, headers: wissen ? {} : { [REV]: VOOR }, body: wissen ? [] : [NIEUW],
});

afterEach(() => { vi.restoreAllMocks(); });

// De test geeft zelf de opslag vrij, zonder een wachttijd in milliseconden te kiezen.
function sein() {
  let geef!: () => void;
  const wacht = new Promise<void>(klaar => { geef = klaar; });
  return { geef, wacht };
}

describe('De planning bewaren of wissen', () => {
  beforeEach(() => {
    mem.planning = [{ ...OUD }];
    mem.users.forEach(u => { u.name = u.role; });
  });

  it.each(opdrachten)('%s krijgt bij uitval van de opslag geen bevestiging en geen nieuwe revisie', async (_, token, wissen) => {
    const db = await import('../../api/_lib/storage.js');
    const fout = new Error('proef in de opslag');
    const server = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bewaar = vi.spyOn(db, 'savePlanningData').mockRejectedValue(fout);
    const wis = vi.spyOn(db, 'clearPlanningData').mockRejectedValue(fout);
    const activiteit = vi.spyOn(db, 'logActivity');
    const bord = structuredClone(mem.planningMatrix);

    const r = await stuur(token, wissen);
    expect([r.status, r.json, r.headers.get(REV)]).toEqual([500, { error: 'Opslaan is mislukt.' }, null]);
    expect(server).toHaveBeenCalledWith('Opslaan is mislukt.', fout.message);
    expect(bewaar).toHaveBeenCalledTimes(wissen ? 0 : 1);
    expect(wis).toHaveBeenCalledTimes(wissen ? 1 : 0);
    expect(activiteit).not.toHaveBeenCalled();
    expect([mem.planning, mem.planningMatrix]).toEqual([[OUD], bord]);
    expect([mem.activity, mem.pushesSent, mem.meldingen, mem.emailsSent]).toEqual([[], [], [], []]);
  });

  it.each(opdrachten)('%s krijgt pas na de opslag een logregel en een antwoord', async (_, token, wissen) => {
    const db = await import('../../api/_lib/storage.js');
    const begonnen = sein();
    const vrij = sein();
    const schrijf = async () => {
      begonnen.geef();
      await vrij.wacht;
      mem.planning = wissen ? [] : [{ ...BEWAARD }];
    };
    const bewaar = vi.spyOn(db, 'savePlanningData').mockImplementation(schrijf);
    const wis = vi.spyOn(db, 'clearPlanningData').mockImplementation(schrijf);
    const lees = vi.spyOn(db, 'getPlanningData');
    const activiteit = vi.spyOn(db, 'logActivity');
    // Kijk waar de server antwoordt. Een antwoord kan al onderweg zijn voor de client het ziet.
    const antwoord = vi.spyOn(express.response, 'json');
    const verzoek = stuur(token, wissen);
    try {
      const eerste = await Promise.race([begonnen.wacht.then(() => 'opslag'), verzoek.then(() => 'antwoord')]);
      expect(eerste).toBe('opslag');
      await new Promise<void>(klaar => setImmediate(klaar));
      expect(mem.planning).toEqual([OUD]);
      expect(lees).toHaveBeenCalledTimes(wissen ? 0 : 1);
      expect(activiteit).not.toHaveBeenCalled();
      expect(mem.activity).toEqual([]);
      expect(antwoord).not.toHaveBeenCalled();
    } finally {
      vrij.geef();
      await verzoek;
    }

    const r = await verzoek;
    const verwacht = { success: true, count: wissen ? 0 : 1 };
    expect([r.status, r.json, r.headers.get(REV)]).toEqual([200, verwacht, wissen ? null : NA]);
    expect(antwoord).toHaveBeenCalledExactlyOnceWith(verwacht);
    expect(activiteit).toHaveBeenCalledBefore(antwoord);
    expect(lees).toHaveBeenCalledTimes(wissen ? 0 : 2);
    if (wissen) {
      expect(wis).toHaveBeenCalledExactlyOnceWith();
      expect(bewaar).not.toHaveBeenCalled();
    } else {
      expect(bewaar).toHaveBeenCalledExactlyOnceWith([NIEUW]);
      expect(wis).not.toHaveBeenCalled();
    }
    expect(mem.planning).toEqual(wissen ? [] : [BEWAARD]);
    expect(mem.activity).toEqual([expect.objectContaining({
      actorRole: token === 'tok-admin' ? 'admin' : 'planner', domain: 'planning',
      action: wissen ? 'Planning gewist' : 'Planning opgeslagen',
      message: wissen ? 'De volledige actieve planning is gewist.' : '1 planningregels handmatig opgeslagen. Voorbeeld: dienst B.',
    })]);
  });

  it('een planner kan niets overschrijven als de bestaande planning niet kan worden gelezen', async () => {
    const db = await import('../../api/_lib/storage.js');
    const bewaar = vi.spyOn(db, 'savePlanningData').mockResolvedValue(undefined);
    const wis = vi.spyOn(db, 'clearPlanningData').mockResolvedValue(undefined);
    const server = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(db, 'getPlanningData').mockRejectedValueOnce(new Error('eerste lezing'));
    const r = await stuur('tok-planner', false);
    expect([r.status, r.json, r.headers.get(REV)]).toEqual([500, { error: 'Opslaan is mislukt.' }, null]);
    expect(server).toHaveBeenCalledWith('Opslaan is mislukt.', 'eerste lezing');
    expect(bewaar).not.toHaveBeenCalled();
    expect(wis).not.toHaveBeenCalled();
    expect([mem.planning, mem.activity]).toEqual([[OUD], []]);
  });
});

describe('De eigen planning en notities van de technieker', () => {
  const eigen = { id: 'eigen', driverId: 'werkplaats', date: '2026-07-14', line: 'T' };
  const later = { ...eigen, id: 'later', date: '2026-08-03' };
  const nota = { driverId: 'werkplaats', date: '2026-07-14', note: 'Eerste proef' };
  const tweede = { ...nota, date: '2026-08-03', note: 'Tweede proef' };
  const lees = (pad: string) => api('GET', pad, { token: 'tok-tech' });

  beforeEach(() => {
    mem.users.push({ id: 'werkplaats', name: 'Technieker', role: 'technieker', authId: 'auth-tok-tech', isActive: true });
    mem.devices.push({ userId: 'werkplaats', deviceToken: 'dev-ok', status: 'approved' });
    mem.planning = structuredClone([OUD, eigen, later, { ...OUD, id: 'ander', date: '2026-09-01' }]);
    mem.planningNotes = structuredClone([{ ...nota, driverId: '3', note: 'Collega' }, nota, tweede]);
  });

  it.each([
    ['', [eigen, later]],
    ['?driverId=3', [eigen, later]],
    ['?month=2026-08', [later]],
    ['?driverId=3&month=2026-07', [eigen]],
    ['?driverId=3&month=2026-09', []],
  ] as const)('leest alleen de eigen ritten bij "%s" zonder revisie van de hele lijst', async (filter, verwacht) => {
    const r = await lees(PAD + filter);
    expect([r.status, r.json, r.headers.get(REV)]).toEqual([200, verwacht, null]);
  });

  it.each([
    ['', 400, { error: 'from/to (JJJJ-MM-DD) vereist.' }],
    ['?from=2026-07-14&to=2026-08-03', 200, [nota, tweede]],
    ['?from=2026-07-14&to=2026-07-14&driverId=3', 200, [nota]],
    ['?from=2026-08-01&to=2026-08-31&driverId=3', 200, [tweede]],
  ] as const)('leest de notities van de eigen periode bij "%s" zonder revisie', async (filter, status, verwacht) => {
    const r = await lees('/api/planning-notes' + filter);
    expect([r.status, r.json, r.headers.get(REV)]).toEqual([status, verwacht, null]);
  });
});
