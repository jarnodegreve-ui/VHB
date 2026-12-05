-- 2026-12-04, vervolg op 2026-09-08_security_snapshot.sql: het
-- beveiligingssnapshot kijkt ook naar de opslag en naar Realtime.
--
-- PROBLEEM
--   De nachtelijke beleidsdrift-check (scripts/beleid-drift.mjs) vergelijkt
--   RLS per tabel, policies, grants en definer-functies. Drie dingen die in
--   het dashboard met één klik wijzigen zag hij niet: of een bucket privé
--   is, welke policies er op de opslag staan, en welke tabellen Realtime
--   naar de browser stuurt.
--
-- OPLOSSING
--   Dezelfde functie, met drie secties erbij. De vier bestaande secties zijn
--   letter voor letter die van 2026-09-08; alleen 'versie' gaat naar 2.
--     (f) buckets: per bucket publiek ja/nee, de groottegrens en de
--         toegelaten bestandstypes (storage.buckets);
--     (g) opslagpolicies: elke policy in schema storage (objects, buckets),
--         in dezelfde vorm als sectie (b);
--     (h) realtime: de tabellen in de publicatie supabase_realtime.
--   De Auth-instellingen (registreren, e-mailbevestiging) staan niet in de
--   database; het script leest die zelf via /auth/v1/settings.
--
-- VEILIGHEID
--   Alleen lezen (catalogi en storage.buckets), stable, security definer met
--   een leeg search_path; execute blijft alleen bij service_role. Geen
--   tabellen, kolommen, policies of data geraakt.
--
-- NA HET DRAAIEN
--   De functie staat zelf in sectie 'functies' van het snapshot: tot het
--   nieuwe snapshot op main staat, meldt de nachtelijke check (04:00 UTC)
--   drift. Draai dus dezelfde avond, met het script van dezelfde PR als dit
--   bestand (het script van voor 04-12 kent vier secties en schrijft de
--   nieuwe stil niet weg),
--     node --env-file=.env.local scripts/beleid-drift.mjs --update
--   en commit supabase/beleid-snapshot.json. Controle: het bestand heeft
--   daarna ook de sleutels buckets, opslagpolicies, realtime en auth.
--
-- IDEMPOTENT: create or replace + revoke/grant, in één transactie. Faalt de
-- post-conditie, dan blijft de vorige functie staan.

begin;

do $$
begin
  if to_regclass('public.schema_migraties') is null then
    raise exception 'voorwaarde faalt: public.schema_migraties ontbreekt (draai eerst 2026-10-05_schema_migraties.sql)';
  end if;
  if to_regclass('storage.buckets') is null then
    raise exception 'voorwaarde faalt: storage.buckets bestaat niet in dit project';
  end if;
end
$$;

create or replace function public.security_snapshot()
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
as $function$
  select jsonb_build_object(
    'versie', 2,

    -- (a) RLS-stand per tabel (gewone en gepartitioneerde tabellen).
    'tabellen', coalesce((
      select jsonb_agg(jsonb_build_object(
          'tabel', c.relname::text,
          'rls', c.relrowsecurity,
          'force_rls', c.relforcerowsecurity
        ) order by c.relname)
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('r', 'p')
    ), '[]'::jsonb),

    -- (b) Policies: schema public + realtime.messages (presence-topic).
    'policies', coalesce((
      select jsonb_agg(jsonb_build_object(
          'schema', p.schemaname::text,
          'tabel', p.tablename::text,
          'policy', p.policyname::text,
          'permissive', p.permissive,
          'cmd', p.cmd,
          'rollen', (
            select coalesce(jsonb_agg(r::text order by r::text), '[]'::jsonb)
            from unnest(p.roles) as r
          ),
          'using', p.qual,
          'with_check', p.with_check
        ) order by p.schemaname, p.tablename, p.policyname)
      from pg_catalog.pg_policies p
      where p.schemaname = 'public'
         or (p.schemaname = 'realtime' and p.tablename = 'messages')
    ), '[]'::jsonb),

    -- (c) Tabelgrants voor de drie PostgREST-rollen én PUBLIC (een grant aan
    --     PUBLIC geeft anon/authenticated effectief hetzelfde recht, SQL-review
    --     07-09). role_table_grants toont grants waarvan de grantor of grantee
    --     een actieve rol is; als security definer draait dit als de eigenaar
    --     (postgres, de SQL-Editor-rol), en die is de grantor van alles in
    --     public.
    'grants', coalesce((
      select jsonb_agg(jsonb_build_object(
          'tabel', g.table_name::text,
          'grantee', g.grantee::text,
          'privilege', g.privilege_type::text,
          'grantable', g.is_grantable = 'YES'
        ) order by g.table_name, g.grantee, g.privilege_type, g.is_grantable)
      from information_schema.role_table_grants g
      where g.table_schema = 'public'
        and g.grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')
    ), '[]'::jsonb),

    -- (d)+(e) RLS-helpers en alle security-definer-functies in public, met
    --         de volledige definitie (dus ook `set search_path`) en de
    --         effectieve execute-rechten van anon en authenticated
    --         (has_function_privilege telt ook een grant aan PUBLIC mee).
    'functies', coalesce((
      select jsonb_agg(jsonb_build_object(
          'functie', f.naam,
          'security_definer', f.prosecdef,
          'definitie', pg_catalog.pg_get_functiondef(f.oid),
          'execute', (
            select coalesce(jsonb_agg(r::text order by r::text), '[]'::jsonb)
            from unnest(array['anon', 'authenticated']::name[]) as r
            where pg_catalog.has_function_privilege(r, f.oid, 'execute')
          )
        ) order by f.naam collate "C")
      from (
        select p.oid,
               p.prosecdef,
               p.proname::text || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' as naam
        from pg_catalog.pg_proc p
        join pg_catalog.pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public'
          and p.prokind in ('f', 'p')
          and (
            p.prosecdef
            or p.proname in ('current_app_user_role', 'current_app_user_id', 'is_active_app_user', 'security_snapshot')
          )
      ) f
    ), '[]'::jsonb),

    -- (f) Buckets: privé of publiek, en de grenzen op grootte en type. Een
    --     bucket zonder lijst van types (null) laat elk type toe; dat blijft
    --     null, een lege lijst is iets anders.
    'buckets', coalesce((
      select jsonb_agg(jsonb_build_object(
          'bucket', b.id::text,
          'publiek', b.public,
          'max_bytes', b.file_size_limit,
          'mime_types', case
            when b.allowed_mime_types is null then null
            else (
              select coalesce(jsonb_agg(m::text order by m::text collate "C"), '[]'::jsonb)
              from unnest(b.allowed_mime_types) as m
            )
          end
        ) order by b.id collate "C")
      from storage.buckets b
    ), '[]'::jsonb),

    -- (g) Policies op de opslag (storage.objects, storage.buckets, …). De
    --     API leest en schrijft bestanden met de service-role; elke policy
    --     hier opent de opslag voor de browser en hoort dus bewust te zijn.
    'opslagpolicies', coalesce((
      select jsonb_agg(jsonb_build_object(
          'schema', p.schemaname::text,
          'tabel', p.tablename::text,
          'policy', p.policyname::text,
          'permissive', p.permissive,
          'cmd', p.cmd,
          'rollen', (
            select coalesce(jsonb_agg(r::text order by r::text), '[]'::jsonb)
            from unnest(p.roles) as r
          ),
          'using', p.qual,
          'with_check', p.with_check
        ) order by p.schemaname, p.tablename, p.policyname)
      from pg_catalog.pg_policies p
      where p.schemaname = 'storage'
    ), '[]'::jsonb),

    -- (h) Realtime: de tabellen die de publicatie supabase_realtime volgt.
    --     Een publicatie "for all tables" toont hier elke tabel.
    'realtime', coalesce((
      select jsonb_agg(jsonb_build_object(
          'publicatie', pt.pubname::text,
          'schema', pt.schemaname::text,
          'tabel', pt.tablename::text
        ) order by pt.pubname, pt.schemaname, pt.tablename)
      from pg_catalog.pg_publication_tables pt
      where pt.pubname = 'supabase_realtime'
    ), '[]'::jsonb)
  )
$function$;

comment on function public.security_snapshot() is
  'Beveiligingsstand (RLS, policies, grants, definer-functies, buckets, opslagpolicies, Realtime-publicatie) als jsonb voor scripts/beleid-drift.mjs. Alleen service_role.';

-- Alleen de service-role (CI-script) mag dit lezen; PostgREST weigert de
-- RPC dan voor anon/authenticated met 42501.
revoke all on function public.security_snapshot() from public, anon, authenticated;
grant execute on function public.security_snapshot() to service_role;

-- Post-conditie: de functie draait zonder fout, geeft de zeven secties als
-- lijst, haar eigenaar ziet de rijen van storage.buckets ook door RLS heen,
-- en alleen de service-role mag ze aanroepen.
do $$
declare
  d jsonb;
  sectie text;
begin
  d := public.security_snapshot();
  if (d ->> 'versie') is distinct from '2' then
    raise exception 'post-conditie faalt: security_snapshot() geeft versie % in plaats van 2', d ->> 'versie';
  end if;
  foreach sectie in array array['tabellen', 'policies', 'grants', 'functies', 'buckets', 'opslagpolicies', 'realtime'] loop
    if jsonb_typeof(d -> sectie) is distinct from 'array' then
      raise exception 'post-conditie faalt: sectie % ontbreekt of is geen lijst', sectie;
    end if;
  end loop;
  -- De aanroep hierboven bewijst alleen dat lezen geen fout geeft. Verbergt
  -- RLS de rijen van storage.buckets voor de eigenaar van de functie, dan is
  -- sectie 'buckets' stil een lege lijst. Zelfde controle, alleen op
  -- catalogi, als in 2026-09-29_rls_tweede_factor.sql. Bewust streng: bij
  -- twijfel weigert ze, en dan rolt alles terug.
  if exists (
    select 1
    from pg_catalog.pg_proc p
    join pg_catalog.pg_roles o on o.oid = p.proowner
    join pg_catalog.pg_class c on c.oid = pg_catalog.to_regclass('storage.buckets')
    where p.oid = pg_catalog.to_regprocedure('public.security_snapshot()')
      and (not pg_catalog.has_table_privilege(o.oid, c.oid, 'select')
           or (c.relrowsecurity
               and not (o.rolsuper or o.rolbypassrls
                        or (o.oid = c.relowner and not c.relforcerowsecurity))))
  ) then
    raise exception 'post-conditie faalt: de eigenaar van security_snapshot() ziet storage.buckets niet door RLS of rechten; sectie buckets zou stil leeg zijn';
  end if;
  if pg_catalog.has_function_privilege('anon', 'public.security_snapshot()', 'execute')
     or pg_catalog.has_function_privilege('authenticated', 'public.security_snapshot()', 'execute')
     or not pg_catalog.has_function_privilege('service_role', 'public.security_snapshot()', 'execute') then
    raise exception 'post-conditie faalt: execute op security_snapshot() hoort alleen bij service_role';
  end if;
end
$$;

insert into public.schema_migraties (bestand) values ('2026-12-04_security_snapshot_opslag.sql') on conflict (bestand) do nothing;

commit;

-- Post-conditie (handmatig, in de SQL Editor):
--   select jsonb_pretty(public.security_snapshot() -> 'buckets');
--     → elke bucket met "publiek": false.
--   select jsonb_pretty(public.security_snapshot() -> 'realtime');
--     → de tabellen die de browser live volgt.
-- Daarna het snapshot bijwerken en committen (zie NA HET DRAAIEN).
