// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  AUTH_VELDEN,
  authSectie,
  formatteerDiff,
  heeftDrift,
  normaliseer,
  platMaken,
  samenvatting,
  sectieVerschil,
  sectiesVan,
  serialiseer,
  sleutelVan,
  vergelijk,
} from '../../scripts/beleid-drift-kern.mjs';

/**
 * Zuivere kern van scripts/beleid-drift.mjs (verbeterronde 07-09, nr. 10):
 * het document van public.security_snapshot() normaliseren en vergelijken.
 * De fetch en het bestand zitten in het script zelf en blijven hier buiten.
 */

const ruw = () => ({
  versie: 1,
  tabellen: [
    { tabel: 'users', rls: true, force_rls: false },
    { tabel: 'leave', rls: true, force_rls: false },
  ],
  policies: [
    {
      schema: 'public',
      tabel: 'planning',
      policy: 'planning_read_authenticated',
      permissive: 'PERMISSIVE',
      cmd: 'SELECT',
      rollen: ['authenticated'],
      using: '( SELECT\n   public.is_active_app_user()   AS is_active_app_user)',
      with_check: null as string | null,
    },
    {
      schema: 'realtime',
      tabel: 'messages',
      policy: 'vhb_aanwezigheid_staf_lezen',
      permissive: 'PERMISSIVE',
      cmd: 'SELECT',
      rollen: ['authenticated'],
      using: "(realtime.topic() = 'vhb-aanwezigheid')",
      with_check: null as string | null,
    },
  ],
  grants: [
    { tabel: 'users', grantee: 'service_role', privilege: 'SELECT', grantable: false },
    { tabel: 'users', grantee: 'anon', privilege: 'SELECT', grantable: false },
  ],
  functies: [
    {
      functie: 'current_app_user_role()',
      security_definer: true,
      definitie: 'CREATE OR REPLACE FUNCTION public.current_app_user_role()\n RETURNS text\n  SET search_path TO \'\'\nAS $function$\n  select role from public.users\n$function$',
      execute: ['authenticated', 'anon'],
    },
  ],
});

describe('normaliseer', () => {
  it('sorteert records op sleutel en velden alfabetisch', () => {
    const n = normaliseer(ruw());
    expect(n.tabellen.map((t) => t.tabel)).toEqual(['leave', 'users']);
    expect(n.grants.map((g) => g.grantee)).toEqual(['anon', 'service_role']);
    expect(Object.keys(n.policies[0])).toEqual(['cmd', 'permissive', 'policy', 'rollen', 'schema', 'tabel', 'using', 'with_check']);
  });

  it('trekt whitespace in SQL-tekst samen en sorteert rollenlijsten', () => {
    const n = normaliseer(ruw());
    expect(n.policies[0].using).toBe('( SELECT public.is_active_app_user() AS is_active_app_user)');
    expect(n.functies[0].definitie).not.toContain('\n');
    expect(n.functies[0].execute).toEqual(['anon', 'authenticated']);
  });

  it('is idempotent en verdraagt ontbrekende secties', () => {
    const een = normaliseer(ruw());
    expect(normaliseer(een)).toEqual(een);
    const leeg = normaliseer({ versie: 1 });
    expect(leeg).toEqual({ versie: 1, tabellen: [], policies: [], grants: [], functies: [] });
  });

  it('weigert iets dat geen document is', () => {
    expect(() => normaliseer(null)).toThrow();
    expect(() => normaliseer({ tabellen: 'nee' })).toThrow();
    expect(() => normaliseer({ tabellen: [1] })).toThrow();
  });
});

describe('sleutelVan en platMaken', () => {
  it('geeft per sectie een leesbare, unieke sleutel', () => {
    expect(sleutelVan('policies', { schema: 'public', tabel: 'leave', policy: 'x' })).toBe('policy public.leave › x');
    expect(sleutelVan('grants', { tabel: 'users', grantee: 'anon', privilege: 'SELECT' })).toBe('grant users › anon › SELECT');
    expect(() => sleutelVan('onbekend', {})).toThrow();
  });

  it('nummert een dubbele sleutel in plaats van te overschrijven', () => {
    const n = normaliseer({ grants: [
      { tabel: 'users', grantee: 'anon', privilege: 'SELECT', grantable: false },
      { tabel: 'users', grantee: 'anon', privilege: 'SELECT', grantable: true },
    ] });
    expect([...platMaken(n).keys()]).toEqual(['grant users › anon › SELECT', 'grant users › anon › SELECT #2']);
  });
});

describe('vergelijk', () => {
  it('ziet geen drift bij alleen andere volgorde of whitespace', () => {
    const a = normaliseer(ruw());
    const b = ruw();
    b.tabellen.reverse();
    b.policies[0].using = '(SELECT public.is_active_app_user() AS is_active_app_user)'.replace('(SELECT', '( SELECT');
    b.functies[0].execute = ['anon', 'authenticated'];
    const diff = vergelijk(a, normaliseer(b));
    expect(heeftDrift(diff)).toBe(false);
  });

  it('meldt toegevoegd, verwijderd en gewijzigd met oude en nieuwe waarde', () => {
    const oud = normaliseer(ruw());
    const b = ruw();
    b.tabellen[0].rls = false; // users: RLS uit
    b.grants.splice(1, 1); // anon-grant weg
    b.policies.push({ schema: 'public', tabel: 'leave', policy: 'leave_alles', permissive: 'PERMISSIVE', cmd: 'ALL', rollen: ['anon'], using: 'true', with_check: 'true' });
    const diff = vergelijk(oud, normaliseer(b));

    expect(heeftDrift(diff)).toBe(true);
    expect(diff.toegevoegd.map((x) => x.sleutel)).toEqual(['policy public.leave › leave_alles']);
    expect(diff.verwijderd.map((x) => x.sleutel)).toEqual(['grant users › anon › SELECT']);
    expect(diff.gewijzigd).toEqual([{ sleutel: 'tabel users', velden: [{ veld: 'rls', oud: true, nieuw: false }] }]);
  });

  it('ziet een veld dat verdwijnt of erbij komt als wijziging', () => {
    const oud = normaliseer(ruw());
    const b = ruw();
    delete (b.functies[0] as { execute?: string[] }).execute;
    const diff = vergelijk(oud, normaliseer(b));
    expect(diff.gewijzigd).toEqual([{ sleutel: 'functie current_app_user_role()', velden: [{ veld: 'execute', oud: ['anon', 'authenticated'], nieuw: undefined }] }]);
  });
});

describe('formatteerDiff', () => {
  it('toont per sleutel +/-/~ en bij een wijziging oud én nieuw', () => {
    const oud = normaliseer(ruw());
    const b = ruw();
    b.tabellen[0].rls = false;
    b.grants.splice(1, 1);
    b.policies.push({ schema: 'public', tabel: 'leave', policy: 'leave_alles', permissive: 'PERMISSIVE', cmd: 'ALL', rollen: ['anon'], using: 'true', with_check: null });
    const tekst = formatteerDiff(vergelijk(oud, normaliseer(b)));

    expect(tekst).toContain('+ policy public.leave › leave_alles');
    expect(tekst).toContain('    rollen: anon');
    expect(tekst).toContain('    with_check: null');
    expect(tekst).toContain('- grant users › anon › SELECT');
    expect(tekst).toContain('~ tabel users');
    expect(tekst).toContain('      oud  : true');
    expect(tekst).toContain('      nieuw: false');
  });

  it('is leeg zonder drift', () => {
    const n = normaliseer(ruw());
    expect(formatteerDiff(vergelijk(n, n))).toBe('');
  });
});

describe('serialiseer', () => {
  it('geeft dezelfde tekst ongeacht invoervolgorde, met afsluitende newline', () => {
    const a = serialiseer(ruw());
    const b = ruw();
    b.tabellen.reverse();
    b.grants.reverse();
    expect(serialiseer(b)).toBe(a);
    expect(a.endsWith('}\n')).toBe(true);
    expect(JSON.parse(a).tabellen[0].tabel).toBe('leave');
  });
});

/**
 * 04-12: buckets, opslagpolicies, realtime (uit de functie) en auth (uit
 * /auth/v1/settings). Een sectie die het gecommitte snapshot nog niet draagt
 * is geen drift; een sectie die het wel draagt en die live ontbreekt wel.
 */
const uitbreiding = () => ({
  buckets: [
    { bucket: 'backups', publiek: false, max_bytes: null as number | null, mime_types: null as string[] | null },
    { bucket: 'diversions', publiek: false, max_bytes: 5242880, mime_types: ['application/pdf'] },
  ],
  opslagpolicies: [] as Array<Record<string, unknown>>,
  realtime: [
    { publicatie: 'supabase_realtime', schema: 'public', tabel: 'leave' },
    { publicatie: 'supabase_realtime', schema: 'public', tabel: 'swaps' },
  ],
  auth: [
    { instelling: 'disable_signup', waarde: true },
    { instelling: 'mailer_autoconfirm', waarde: false },
    { instelling: 'aanmelden via email', waarde: true },
  ],
});
const volledig = () => ({ ...ruw(), versie: 2, ...uitbreiding() });

describe('de vier secties van 04-12', () => {
  it('bestaan alleen als de bron ze heeft, de kernsecties altijd', () => {
    expect(sectiesVan(normaliseer(ruw()))).toEqual(['tabellen', 'policies', 'grants', 'functies']);
    expect(sectiesVan(normaliseer(volledig()))).toEqual(['tabellen', 'policies', 'grants', 'functies', 'buckets', 'opslagpolicies', 'realtime', 'auth']);
    // Leeg is aanwezig: een lege lijst opslagpolicies is een bewaakte stand.
    expect(normaliseer(volledig()).opslagpolicies).toEqual([]);
    expect(Object.keys(normaliseer(ruw()))).not.toContain('buckets');
  });

  it('geven elk een leesbare sleutel', () => {
    expect(sleutelVan('buckets', { bucket: 'backups' })).toBe('bucket backups');
    expect(sleutelVan('opslagpolicies', { schema: 'storage', tabel: 'objects', policy: 'iedereen leest' })).toBe('opslagpolicy storage.objects › iedereen leest');
    expect(sleutelVan('realtime', { publicatie: 'supabase_realtime', schema: 'public', tabel: 'leave' })).toBe('realtime supabase_realtime › public.leave');
    expect(sleutelVan('auth', { instelling: 'disable_signup' })).toBe('auth disable_signup');
  });

  it('het snapshotbestand van vandaag blijft byte voor byte wat het was', () => {
    const tekst = readFileSync('supabase/beleid-snapshot.json', 'utf8');
    expect(serialiseer(JSON.parse(tekst))).toBe(tekst);
  });

  it('een sectie die het snapshot nog niet draagt is geen drift, wel "niet bewaakt"', () => {
    const snapshot = normaliseer(ruw());
    const live = normaliseer(volledig());
    expect(heeftDrift(vergelijk(snapshot, live))).toBe(false);
    expect(sectieVerschil(snapshot, live)).toEqual({ nietBewaakt: ['buckets', 'opslagpolicies', 'realtime', 'auth'], verdwenen: [] });
    // Ook een publieke bucket telt dan nog niet: er is geen stand om mee te vergelijken.
    const publiek = volledig();
    publiek.buckets[0].publiek = true;
    expect(heeftDrift(vergelijk(snapshot, normaliseer(publiek)))).toBe(false);
  });

  it('een sectie die het snapshot draagt en die live ontbreekt is "verdwenen", ook als ze leeg was', () => {
    const snapshot = normaliseer(volledig());
    const zonderOpslag = volledig() as Record<string, unknown>;
    delete zonderOpslag.opslagpolicies;
    delete zonderOpslag.auth;
    const live = normaliseer(zonderOpslag);
    expect(sectieVerschil(snapshot, live)).toEqual({ nietBewaakt: [], verdwenen: ['opslagpolicies', 'auth'] });
    // De records van auth vallen weg, de lege sectie opslagpolicies geeft geen record: daarom de aparte lijst.
    expect(vergelijk(snapshot, live).verwijderd.map((v) => v.sleutel)).toEqual(['auth aanmelden via email', 'auth disable_signup', 'auth mailer_autoconfirm']);
  });

  it('een bucket die publiek wordt, een policy op de opslag en een tabel in Realtime zijn drift', () => {
    const snapshot = normaliseer(volledig());
    const live = volledig();
    live.buckets[0].publiek = true;
    live.opslagpolicies.push({ schema: 'storage', tabel: 'objects', policy: 'iedereen leest', permissive: 'PERMISSIVE', cmd: 'SELECT', rollen: ['anon'], using: 'true', with_check: null });
    live.realtime.push({ publicatie: 'supabase_realtime', schema: 'public', tabel: 'users' });
    const diff = vergelijk(snapshot, normaliseer(live));
    expect(diff.gewijzigd).toEqual([{ sleutel: 'bucket backups', velden: [{ veld: 'publiek', oud: false, nieuw: true }] }]);
    expect(diff.toegevoegd.map((t) => t.sleutel)).toEqual(['opslagpolicy storage.objects › iedereen leest', 'realtime supabase_realtime › public.users']);
    expect(formatteerDiff(diff)).toContain('~ bucket backups');
  });

  it('de lijst bestandstypes van een bucket is een verzameling; geen lijst (null) is iets anders dan leeg', () => {
    const a = volledig();
    a.buckets[1].mime_types = ['image/png', 'application/pdf'];
    const b = volledig();
    b.buckets[1].mime_types = ['application/pdf', 'image/png'];
    expect(heeftDrift(vergelijk(normaliseer(a), normaliseer(b)))).toBe(false);
    const leeg = volledig();
    leeg.buckets[0].mime_types = [];
    expect(vergelijk(normaliseer(volledig()), normaliseer(leeg)).gewijzigd).toEqual([{ sleutel: 'bucket backups', velden: [{ veld: 'mime_types', oud: null, nieuw: [] }] }]);
  });

  it('de samenvatting telt alleen de secties die er zijn', () => {
    expect(samenvatting(normaliseer(ruw()))).toBe('2 tabellen, 2 policies, 2 grants, 1 functies');
    expect(samenvatting(normaliseer(volledig()))).toBe('2 tabellen, 2 policies, 2 grants, 1 functies, 2 buckets, 0 opslagpolicies, 2 realtime, 3 auth');
  });
});

describe('authSectie', () => {
  /** Het antwoord van GET /auth/v1/settings, zoals gelezen op 04-12. */
  const antwoord = () => ({
    external: { anonymous_users: false, apple: false, github: false, google: false, email: true, phone: false, zoom: false } as Record<string, boolean>,
    disable_signup: true,
    mailer_autoconfirm: false,
    phone_autoconfirm: false,
    sms_provider: 'twilio',
    saml_enabled: false,
    saml_private_key_next_configured: true,
    passkeys_enabled: false,
  });

  it('neemt de vaste velden en alleen de aanmeldwegen die aan staan', () => {
    expect(authSectie(antwoord())).toEqual([
      { instelling: 'disable_signup', waarde: true },
      { instelling: 'mailer_autoconfirm', waarde: false },
      { instelling: 'phone_autoconfirm', waarde: false },
      { instelling: 'saml_enabled', waarde: false },
      { instelling: 'aanmelden via email', waarde: true },
    ]);
    expect(AUTH_VELDEN).toEqual(['disable_signup', 'mailer_autoconfirm', 'phone_autoconfirm', 'saml_enabled']);
  });

  it('een nieuw veld of een nieuwe aanbieder die uit staat geeft geen drift', () => {
    const later = { ...antwoord(), iets_nieuws: 'x', external: { ...antwoord().external, nieuwe_aanbieder: false } };
    const voor = normaliseer({ auth: authSectie(antwoord()) });
    expect(heeftDrift(vergelijk(voor, normaliseer({ auth: authSectie(later) })))).toBe(false);
  });

  it('registreren open, autobevestiging aan of een aanmeldweg erbij is drift', () => {
    const voor = normaliseer({ auth: authSectie(antwoord()) });
    const open = { ...antwoord(), disable_signup: false, mailer_autoconfirm: true, external: { ...antwoord().external, google: true, anonymous_users: true } };
    const diff = vergelijk(voor, normaliseer({ auth: authSectie(open) }));
    expect(diff.gewijzigd.map((g) => g.sleutel)).toEqual(['auth disable_signup', 'auth mailer_autoconfirm']);
    expect(diff.toegevoegd.map((t) => t.sleutel)).toEqual(['auth aanmelden via anonymous_users', 'auth aanmelden via google']);
    // Een aanmeldweg die uitgaat is ook een verschil.
    const zonderMail = { ...antwoord(), external: { ...antwoord().external, email: false } };
    expect(vergelijk(voor, normaliseer({ auth: authSectie(zonderMail) })).verwijderd.map((v) => v.sleutel)).toEqual(['auth aanmelden via email']);
  });

  it('weigert een antwoord dat geen instellingen zijn', () => {
    expect(() => authSectie(null)).toThrow();
    expect(() => authSectie([])).toThrow();
    expect(() => authSectie({ message: 'Invalid API key' })).toThrow('disable_signup');
  });
});
