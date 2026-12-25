// @vitest-environment node
/**
 * Wat het beheer van toestellen aan de database vraagt (28C), met de echte
 * opslag op een tabel in het geheugen: welke rij verandert, welke niet, en wat
 * er met een fout gebeurt. Wie wat mag, staat in
 * apiIntegratie/toestellenBeheer.test.ts. Hoeveel vragen een aanmelding kost, en
 * de sessies van geblokkeerde toestellen, staan in storageFilters.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leegToegang, toegang } from './apiIntegratie/toegangDatabase';
import {
  deleteDevice, getDevice, listAllDevices, listDevicesForUser, listSessionIdsForUser, registerDevice, renameDevice, revokeAllDevices, setDeviceStatus,
} from '../api/_lib/storage.js';

vi.mock('../api/_lib/db.js', async () => ({ db: (await import('./apiIntegratie/toegangDatabase')).toegangDb, supabase: null, supabaseAdmin: null }));

const NU = '2026-06-15T10:00:00.000Z';
const rij = (user_id: string, device_token: string, extra: Record<string, unknown> = {}) => ({
  user_id, device_token, name: 'iPhone · app', status: 'approved', created_at: '2026-05-01T08:00:00+00:00', last_seen_at: '2026-06-14T06:30:00+00:00',
  approved_at: '2026-05-02T09:00:00+00:00', approved_by: 'auto', session_id: null, ...extra,
});
const tabel = () => toegang.rijen.user_devices;
const van = (user_id: string, device_token: string) => tabel().find((r) => r.user_id === user_id && r.device_token === device_token);
/** Voert iets uit en geeft de rijen die daarna anders zijn, met alleen wat er veranderde. */
const gewijzigd = async (doe: () => Promise<unknown>) => {
  const voor = tabel().map((r) => ({ ...r }));
  await doe();
  return voor.flatMap((r) => {
    const na = van(r.user_id, r.device_token);
    if (!na) return [[r.user_id, r.device_token, 'weg']];
    const anders = Object.fromEntries(Object.entries(na).filter(([k, v]) => v !== (r as Record<string, unknown>)[k]));
    return Object.keys(anders).length > 0 ? [[r.user_id, r.device_token, anders]] : [];
  });
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NU));
  leegToegang();
  // Twee personen op hetzelfde toestel, en allebei nog een ander.
  toegang.rijen.user_devices = [
    rij('3', 'gedeeld'), rij('3', 'laptop', { status: 'pending', approved_at: null, approved_by: null }),
    rij('4', 'gedeeld'), rij('4', 'laptop', { status: 'pending', approved_at: null, approved_by: null }),
  ];
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('toestellen lezen', () => {
  it('zet elke kolom om', async () => {
    toegang.rijen.user_devices = [rij('3', 'vol', { session_id: 'sessie-vol', approved_by: '1', status: 'revoked' })];
    expect(await getDevice('3', 'vol')).toStrictEqual({
      userId: '3', deviceToken: 'vol', name: 'iPhone · app', status: 'revoked', createdAt: '2026-05-01T08:00:00+00:00', lastSeenAt: '2026-06-14T06:30:00+00:00',
      approvedAt: '2026-05-02T09:00:00+00:00', approvedBy: '1', sessionId: 'sessie-vol',
    });
  });

  it('geeft een toestel zonder naam, goedkeuring of sessie een vaste vorm', async () => {
    const { session_id: _kolom, ...zonderKolom } = rij('3', 'leeg', { name: null, status: 'pending', approved_at: null, approved_by: null });
    toegang.rijen.user_devices = [zonderKolom];
    expect(await getDevice('3', 'leeg')).toMatchObject({ name: 'Onbekend toestel', status: 'pending', approvedAt: null, approvedBy: null, sessionId: null });
  });

  it('zoekt op persoon én toestel', async () => {
    Object.assign(van('4', 'gedeeld')!, { name: 'Van vier' });
    expect(await getDevice('4', 'gedeeld')).toMatchObject({ userId: '4', deviceToken: 'gedeeld', name: 'Van vier' });
    expect(await getDevice('5', 'gedeeld')).toBeNull();
    expect(await getDevice('3', 'onbekend')).toBeNull();
  });

  it('geeft de beheerder de toestellen van iedereen, het nieuwste eerst', async () => {
    ['02', '04', '01', '03'].forEach((dag, i) => { tabel()[i].created_at = `2026-06-${dag}T08:00:00+00:00`; });
    expect((await listAllDevices()).map((d) => [d.userId, d.deviceToken])).toEqual([['3', 'laptop'], ['4', 'laptop'], ['3', 'gedeeld'], ['4', 'gedeeld']]);
  });

  it('leest ook wat na de eerste duizend komt', async () => {
    toegang.rijen.user_devices = Array.from({ length: 1003 }, (_, i) => rij(i < 1001 ? '3' : '4', `t-${i}`, { created_at: new Date(Date.parse(NU) - i * 60_000).toISOString() }));
    const alles = await listAllDevices();
    expect(alles).toHaveLength(1003);
    expect(alles.map((d) => d.deviceToken)).toEqual(tabel().map((r) => r.device_token));
    expect((await listDevicesForUser('3')).map((d) => d.deviceToken)).toEqual(tabel().slice(0, 1001).map((r) => r.device_token));
  });
});

describe('een toestel goedkeuren, blokkeren, hernoemen of schrappen', () => {
  it('goedkeuren zet erbij wie het deed en wanneer, en raakt geen enkel ander toestel', async () => {
    expect(await gewijzigd(() => setDeviceStatus('3', 'laptop', 'approved', '1'))).toEqual([['3', 'laptop', { status: 'approved', approved_at: NU, approved_by: '1' }]]);
  });

  it.each(['revoked', 'pending'] as const)('de stand %s verandert alleen de stand, de vorige goedkeuring blijft leesbaar', async (stand) => {
    expect(await gewijzigd(() => setDeviceStatus('3', 'gedeeld', stand, '1'))).toEqual([['3', 'gedeeld', { status: stand }]]);
    expect(van('3', 'gedeeld')).toMatchObject({ approved_at: '2026-05-02T09:00:00+00:00', approved_by: 'auto' });
  });

  it('hernoemen verandert alleen de naam van dat toestel, en een lege naam wordt de vaste', async () => {
    expect(await gewijzigd(() => renameDevice('4', 'gedeeld', 'Telefoon thuis'))).toEqual([['4', 'gedeeld', { name: 'Telefoon thuis' }]]);
    expect(await gewijzigd(() => renameDevice('4', 'gedeeld', ''))).toEqual([['4', 'gedeeld', { name: 'Onbekend toestel' }]]);
  });

  it('schrappen haalt één rij weg, ook als iemand anders hetzelfde toestel gebruikt', async () => {
    expect(await gewijzigd(() => deleteDevice('3', 'gedeeld'))).toEqual([['3', 'gedeeld', 'weg']]);
    expect(tabel()).toHaveLength(3);
  });

  it('een onbekend toestel verandert niets', async () => {
    expect(await gewijzigd(async () => {
      await setDeviceStatus('3', 'onbekend', 'approved', '1');
      await renameDevice('5', 'gedeeld', 'Nieuw');
      await deleteDevice('5', 'gedeeld');
      expect(await revokeAllDevices('5')).toBe(0);
    })).toEqual([]);
    expect(tabel()).toHaveLength(4);
  });
});

describe('een nieuw toestel', () => {
  it.each([
    ['moet het wachten', false, { status: 'pending', approved_at: null, approved_by: null }],
    ['mag het meteen', true, { status: 'approved', approved_at: NU, approved_by: 'auto' }],
  ] as const)('%s, dan komt er één rij bij met die stand, en het telt als nieuw', async (_wat, vanzelf, stand) => {
    let uit: unknown;
    expect(await gewijzigd(async () => { uit = await registerDevice('5', 'gedeeld', 'iPad · app', vanzelf, undefined, 's-1'); })).toEqual([]);
    expect(tabel()).toHaveLength(5);
    expect(van('5', 'gedeeld')).toEqual({ user_id: '5', device_token: 'gedeeld', name: 'iPad · app', session_id: 's-1', created_at: NU, last_seen_at: NU, ...stand });
    expect(uit).toEqual({
      created: true,
      device: { userId: '5', deviceToken: 'gedeeld', name: 'iPad · app', status: stand.status, createdAt: NU, lastSeenAt: NU, approvedAt: stand.approved_at, approvedBy: stand.approved_by, sessionId: 's-1' },
    });
  });

  it('zonder naam krijgt het de vaste', async () => {
    expect(await registerDevice('5', 'gedeeld', '', true)).toMatchObject({ created: true, device: { name: 'Onbekend toestel', sessionId: null } });
  });

  it('meldt het zich twee keer tegelijk aan, dan krijgt de tweede keer de rij die er al is', async () => {
    // De server las net dat het toestel er nog niet was. Intussen kwam het erbij.
    expect(await gewijzigd(async () => {
      expect(await registerDevice('3', 'laptop', 'iPad · app', true, null)).toMatchObject({ created: false, device: { userId: '3', name: 'iPhone · app', status: 'pending' } });
    })).toEqual([]);
    expect(tabel()).toHaveLength(4);
  });
});

describe('een toestel dat zich opnieuw aanmeldt', () => {
  it.each([['wachten op goedkeuring', false], ['vanzelf goedgekeurd worden', true]])('schrijft alleen het tijdstip en de aanmelding op de eigen rij: een blokkade blijft staan, ook als nieuwe toestellen %s', async (_wat, vanzelf) => {
    van('3', 'gedeeld')!.status = 'revoked';
    const wijziging = await gewijzigd(async () => {
      expect(await registerDevice('3', 'gedeeld', 'Andere naam', vanzelf, undefined, 's-nieuw')).toMatchObject({ created: false, device: { userId: '3', name: 'iPhone · app', status: 'revoked', sessionId: 's-nieuw' } });
    });
    expect(wijziging).toEqual([['3', 'gedeeld', { last_seen_at: NU, session_id: 's-nieuw' }]]);
  });
});

describe('iemand gaat uit dienst of wordt gepauzeerd', () => {
  it('blokkeert elk toestel van die persoon en zegt hoeveel er veranderden', async () => {
    toegang.rijen.user_devices.push(rij('3', 'oud', { status: 'revoked' }));
    expect(await gewijzigd(async () => { expect(await revokeAllDevices('3')).toBe(2); })).toEqual([['3', 'gedeeld', { status: 'revoked' }], ['3', 'laptop', { status: 'revoked' }]]);
    // Een tweede keer verandert er niets meer.
    expect(await revokeAllDevices('3')).toBe(0);
    expect(van('4', 'gedeeld')?.status).toBe('approved');
  });

  it('geeft de sessies van alleen die persoon, elk één keer, ook van een geblokkeerd toestel', async () => {
    toegang.rijen.user_devices = [
      rij('3', 'a', { session_id: 's-1' }), rij('3', 'b', { session_id: 's-1' }), rij('3', 'c', { session_id: 's-2', status: 'revoked' }),
      rij('3', 'd'), rij('3', 'e', { session_id: '' }), rij('4', 'a', { session_id: 's-4' }),
    ];
    expect((await listSessionIdsForUser('3')).sort()).toEqual(['s-1', 's-2']);
    expect(await listSessionIdsForUser('5')).toEqual([]);
  });
});

describe('als de database een fout geeft', () => {
  const FOUT = { code: '08006', message: 'verbinding weg' };
  it.each<[string, () => Promise<unknown>]>([
    ['getDevice', () => getDevice('3', 'gedeeld')],
    ['listAllDevices', () => listAllDevices()],
    ['listDevicesForUser', () => listDevicesForUser('3')],
    ['listSessionIdsForUser', () => listSessionIdsForUser('3')],
    ['setDeviceStatus', () => setDeviceStatus('3', 'gedeeld', 'revoked', '1')],
    ['renameDevice', () => renameDevice('3', 'gedeeld', 'Nieuw')],
    ['deleteDevice', () => deleteDevice('3', 'gedeeld')],
    ['revokeAllDevices', () => revokeAllDevices('3')],
  ])('geeft %s ze door, nooit een leeg antwoord', async (_naam, doe) => {
    toegang.faalt = () => FOUT;
    await expect(doe()).rejects.toMatchObject(FOUT);
  });
});

describe('een aanmelding beëindigen', () => {
  const SESSIE = '0f6b1c52-3a77-4d0e-9a51-2f1f5f6a7b80';
  /** Een vers geladen opslag: ze onthoudt of ze de ontbrekende functie al meldde. */
  const vers = async () => { vi.resetModules(); return (await import('../api/_lib/storage.js')).beeindigAuthSessie; };

  it('vraagt het voor precies die sessie, en zegt of ze er nog was', async () => {
    const beeindig = await vers();
    const gevraagd: unknown[] = [];
    let antwoord: unknown = true;
    toegang.functie = (naam, velden) => { gevraagd.push([naam, velden]); return antwoord; };
    expect(await beeindig(SESSIE)).toBe(true);
    for (const niet of [false, null, 'true']) { antwoord = niet; expect(await beeindig(SESSIE)).toBe(false); }
    expect(gevraagd).toEqual(Array.from({ length: 4 }, () => ['beeindig_auth_sessie', { p_session_id: SESSIE }]));
  });

  it.each([[''], ['sessie-1'], [`${SESSIE}0`], [` ${SESSIE}`], [undefined], [null]])('vraagt niets voor %j, dat is geen nummer van een sessie', async (geen) => {
    expect(await (await vers())(geen as string)).toBeNull();
    expect(toegang.vragen).toEqual([]);
  });

  it('doet niets zolang de functie nog niet in de database staat, en meldt dat één keer', async () => {
    const beeindig = await vers();
    const melding = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const ontbreekt of [
      { code: '42883', message: 'onbekend' }, { code: 'PGRST202', message: 'onbekend' },
      { message: 'Could not find the function public.beeindig_auth_sessie(p_session_id) in the schema cache' }, { message: 'function public.beeindig_auth_sessie(uuid) does not exist' },
    ]) {
      toegang.faalt = () => ontbreekt;
      expect(await beeindig(SESSIE)).toBeNull();
    }
    expect(melding).toHaveBeenCalledTimes(1);
    expect(String(melding.mock.calls[0][0])).toContain('2026-11-07_auth_sessie_beeindigen.sql');
  });

  it('geeft een andere fout door', async () => {
    const fout = { code: '57014', message: 'canceling statement due to statement timeout' };
    toegang.faalt = () => fout;
    await expect((await vers())(SESSIE)).rejects.toMatchObject(fout);
  });
});
