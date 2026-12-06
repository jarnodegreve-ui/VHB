// @vitest-environment node
/**
 * De rekenkern van het overzicht van de twee-stapsverificatie
 * (api/_lib/tweedeStapBewaking.ts): de stand vergelijken met een nieuwe
 * lezing, en de regel voor het weekoverzicht. De cron eromheen staat in
 * src/apiIntegratie/tweedeStap.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { leesTweedeStapStand, tweedeStapCijfer, vergelijkTweedeStap, type TweedeStapLezing, type TweedeStapStand } from '../api/_lib/tweedeStapBewaking';

const NU = '2026-12-05T10:00:00.000Z';
const lezing = (id: string, factoren: TweedeStapLezing['factoren'], o: Partial<TweedeStapLezing> = {}): TweedeStapLezing => ({
  id, naam: `Account ${id}`, rol: 'planner', authId: `auth-${id}`, factoren, ...o,
});
const f = (id: string, bevestigdOp: string | null = null) => ({ id, bevestigdOp });
const stand = (accounts: TweedeStapStand['accounts'], bijgewerkt = '2026-12-05T09:55:00.000Z'): TweedeStapStand => ({ versie: 1, bijgewerkt, accounts });
const ids = (...lijst: string[]) => new Set(lijst);

describe('leesTweedeStapStand', () => {
  it('geeft null voor niets, een andere versie of een kapotte vorm', () => {
    expect(leesTweedeStapStand(null)).toBeNull();
    expect(leesTweedeStapStand('tekst')).toBeNull();
    expect(leesTweedeStapStand({ versie: 2, bijgewerkt: NU, accounts: {} })).toBeNull();
    expect(leesTweedeStapStand({ versie: 1, bijgewerkt: NU, accounts: [] })).toBeNull();
    expect(leesTweedeStapStand({ versie: 1, bijgewerkt: NU, accounts: { '1': { authId: 'a', factoren: 'f-1' } } })).toBeNull();
    expect(leesTweedeStapStand({ versie: 1, accounts: {} })).toBeNull();
  });

  it('leest een geldige stand terug, ook met een account dat nog niet gelezen is', () => {
    const ruw = { versie: 1, bijgewerkt: NU, accounts: { '1': { authId: 'auth-1', factoren: ['f-1'] }, '2': { authId: 'auth-2', factoren: null } } };
    expect(leesTweedeStapStand(ruw)).toEqual(ruw);
  });
});

describe('vergelijkTweedeStap', () => {
  it('de eerste lezing legt alles vast en meldt niets', () => {
    const uit = vergelijkTweedeStap(null, [lezing('1', [f('f-b'), f('f-a')]), lezing('2', [])], ids('1', '2'), NU);
    expect(uit.nieuw).toEqual([]);
    expect(uit.stand).toEqual(stand({ '1': { authId: 'auth-1', factoren: ['f-a', 'f-b'] }, '2': { authId: 'auth-2', factoren: [] } }, NU));
  });

  it('een account dat bij de eerste lezing niet te lezen is, wordt later ingevuld zonder melding', () => {
    const eerste = vergelijkTweedeStap(null, [lezing('1', null), lezing('2', [])], ids('1', '2'), NU);
    expect(eerste.stand.accounts['1']).toEqual({ authId: 'auth-1', factoren: null });
    const daarna = vergelijkTweedeStap(eerste.stand, [lezing('1', [f('f-1')]), lezing('2', [])], ids('1', '2'), NU);
    expect(daarna.nieuw).toEqual([]);
    expect(daarna.stand.accounts['1']).toEqual({ authId: 'auth-1', factoren: ['f-1'] });
    // Vanaf dan telt het account gewoon mee.
    const later = vergelijkTweedeStap(daarna.stand, [lezing('1', [f('f-1'), f('f-2')]), lezing('2', [])], ids('1', '2'), NU);
    expect(later.nieuw.map((n) => n.id)).toEqual(['1']);
  });

  it('een eerste factor op een gekend account is nieuw, met het moment erbij', () => {
    const vorige = stand({ '1': { authId: 'auth-1', factoren: [] } });
    const uit = vergelijkTweedeStap(vorige, [lezing('1', [f('f-1', '2026-12-05T09:58:00.000Z')], { naam: 'Pieter Planner' })], ids('1'), NU);
    expect(uit.nieuw).toEqual([{ id: '1', naam: 'Pieter Planner', rol: 'planner', bevestigdOp: '2026-12-05T09:58:00.000Z', eerste: true }]);
    expect(uit.stand.accounts['1']).toEqual({ authId: 'auth-1', factoren: ['f-1'] });
    expect(uit.stand.bijgewerkt).toBe(NU);
  });

  it('een extra factor is nieuw maar niet de eerste; het moment is dat van de jongste nieuwe', () => {
    const vorige = stand({ '1': { authId: 'auth-1', factoren: ['f-1'] } });
    const uit = vergelijkTweedeStap(vorige, [lezing('1', [f('f-1', '2026-11-01T08:00:00.000Z'), f('f-3', '2026-12-05T09:59:00.000Z'), f('f-2', '2026-12-05T09:57:00.000Z')])], ids('1'), NU);
    expect(uit.nieuw).toEqual([{ id: '1', naam: 'Account 1', rol: 'planner', bevestigdOp: '2026-12-05T09:59:00.000Z', eerste: false }]);
  });

  it('dezelfde factoren zijn geen nieuws, in welke volgorde ook', () => {
    const vorige = stand({ '1': { authId: 'auth-1', factoren: ['f-1', 'f-2'] } });
    expect(vergelijkTweedeStap(vorige, [lezing('1', [f('f-2'), f('f-1')])], ids('1'), NU).nieuw).toEqual([]);
  });

  it('een mislukte lezing houdt de vorige regel en meldt niets', () => {
    const vorige = stand({ '1': { authId: 'auth-1', factoren: ['f-1'] } });
    const uit = vergelijkTweedeStap(vorige, [lezing('1', null)], ids('1'), NU);
    expect(uit.nieuw).toEqual([]);
    expect(uit.stand.accounts['1']).toEqual({ authId: 'auth-1', factoren: ['f-1'] });
  });

  it('een factor die verdwijnt verkleint de stand zonder melding; een nieuwe daarna is weer de eerste', () => {
    const vorige = stand({ '1': { authId: 'auth-1', factoren: ['f-1'] } });
    const weg = vergelijkTweedeStap(vorige, [lezing('1', [])], ids('1'), NU);
    expect(weg.nieuw).toEqual([]);
    expect(weg.stand.accounts['1']!.factoren).toEqual([]);
    const terug = vergelijkTweedeStap(weg.stand, [lezing('1', [f('f-9')])], ids('1'), NU);
    expect(terug.nieuw).toMatchObject([{ id: '1', eerste: true }]);
  });

  it('een andere aanmelding achter het account maakt elke factor nieuw', () => {
    const vorige = stand({ '1': { authId: 'auth-oud', factoren: ['f-1'] } });
    const uit = vergelijkTweedeStap(vorige, [lezing('1', [f('f-1')])], ids('1'), NU);
    expect(uit.nieuw).toMatchObject([{ id: '1', eerste: true }]);
    expect(uit.stand.accounts['1']).toEqual({ authId: 'auth-1', factoren: ['f-1'] });
  });

  it('een account dat de stand nog niet kent: met een factor nieuw, zonder factor alleen vastgelegd', () => {
    const vorige = stand({ '1': { authId: 'auth-1', factoren: [] } });
    const uit = vergelijkTweedeStap(vorige, [lezing('1', []), lezing('5', [f('f-5')]), lezing('6', [])], ids('1', '5', '6'), NU);
    expect(uit.nieuw.map((n) => [n.id, n.eerste])).toEqual([['5', true]]);
    expect(Object.keys(uit.stand.accounts).sort()).toEqual(['1', '5', '6']);
  });

  it('een nieuw account dat niet te lezen is, krijgt nog geen regel', () => {
    const vorige = stand({ '1': { authId: 'auth-1', factoren: [] } });
    const uit = vergelijkTweedeStap(vorige, [lezing('1', []), lezing('5', null)], ids('1', '5'), NU);
    expect(uit.stand.accounts['5']).toBeUndefined();
  });

  it('een account dat deze ronde niet gelezen is blijft staan zolang het bestaat, en valt weg als het verwijderd is', () => {
    const vorige = stand({ '1': { authId: 'auth-1', factoren: ['f-1'] }, '2': { authId: 'auth-2', factoren: ['f-2'] } });
    const uit = vergelijkTweedeStap(vorige, [], ids('1'), NU);
    expect(uit.stand.accounts).toEqual({ '1': { authId: 'auth-1', factoren: ['f-1'] } });
    // Komt het account terug met dezelfde factor, dan is dat geen nieuws.
    expect(vergelijkTweedeStap(uit.stand, [lezing('1', [f('f-1')])], ids('1'), NU).nieuw).toEqual([]);
  });
});

describe('tweedeStapCijfer', () => {
  const nuMs = Date.parse(NU);
  const users = [
    { id: '1', name: 'Annelies Admin', role: 'admin', isActive: true, authId: 'auth-1' },
    { id: '2', name: 'Pieter Planner', role: 'planner', isActive: true, authId: 'auth-2' },
    { id: '3', name: 'Chauffeur A', role: 'chauffeur', isActive: true, authId: 'auth-3' },
    { id: '7', name: 'Planner op pauze', role: 'planner', isActive: false, authId: 'auth-7' },
    { id: '8', name: 'Planner zonder aanmelding', role: 'planner', isActive: true },
  ] as unknown as Parameters<typeof tweedeStapCijfer>[1];

  it('zegt "niet nagekeken" zonder stand of met een stand van een dag of ouder', () => {
    expect(tweedeStapCijfer(null, users, nuMs)).toEqual({ label: 'Twee-stapsverificatie', waarde: 'niet nagekeken' });
    const oud = stand({ '1': { authId: 'auth-1', factoren: ['f-1'] } }, '2026-12-04T10:00:00.000Z');
    expect(tweedeStapCijfer(oud, users, nuMs).waarde).toBe('niet nagekeken');
    expect(tweedeStapCijfer(stand({}, 'geen datum'), users, nuMs).waarde).toBe('niet nagekeken');
  });

  // Zonder het account dat nog nooit aangemeld is: de gewone stand.
  const gekoppeld = users.filter((u) => u.authId);

  it('telt alleen actieve planners en admins', () => {
    const s = stand({ '1': { authId: 'auth-1', factoren: ['f-1'] }, '2': { authId: 'auth-2', factoren: ['f-2'] }, '3': { authId: 'auth-3', factoren: [] } });
    expect(tweedeStapCijfer(s, gekoppeld, nuMs).waarde).toBe('2 van 2 planners en admins');
  });

  it('noemt een account zonder gekoppelde aanmelding bij naam: het telt mee, maar is niet te lezen', () => {
    const s = stand({ '1': { authId: 'auth-1', factoren: ['f-1'] }, '2': { authId: 'auth-2', factoren: [] } });
    expect(tweedeStapCijfer(s, users, nuMs).waarde).toBe('1 van 3 planners en admins, niet: Pieter Planner, geen gekoppelde aanmelding: Planner zonder aanmelding');
  });

  it('noemt wie er geen heeft bij naam', () => {
    const s = stand({ '1': { authId: 'auth-1', factoren: ['f-1'] }, '2': { authId: 'auth-2', factoren: [] } });
    expect(tweedeStapCijfer(s, gekoppeld, nuMs).waarde).toBe('1 van 2 planners en admins, niet: Pieter Planner');
  });

  it('telt een account zonder gelezen stand apart, niet als "geen"', () => {
    const ontbreekt = stand({ '1': { authId: 'auth-1', factoren: ['f-1'] } });
    expect(tweedeStapCijfer(ontbreekt, gekoppeld, nuMs).waarde).toBe('1 van 2 planners en admins, 1 niet nagekeken');
    const nietGelezen = stand({ '1': { authId: 'auth-1', factoren: null }, '2': { authId: 'auth-anders', factoren: ['f-2'] } });
    expect(tweedeStapCijfer(nietGelezen, gekoppeld, nuMs).waarde).toBe('0 van 2 planners en admins, 2 niet nagekeken');
  });
});
