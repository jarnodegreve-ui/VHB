-- 2026-12-30: een foto bij een melding in het gele boek.
--
-- Wie een defect meldt kan er een foto bij doen. De telefoon maakt ze eerst
-- klein; de server haalt de plaats, het toestel en het tijdstip eruit en
-- bewaart ze. Deze migratie maakt daarvoor twee dingen:
--
-- 1) Bucket 'defect-fotos', privé, alleen image/jpeg, hoogstens 1,5 MB per
--    bestand. Het pad is vast: <id van de melding>-<plaats>-groot.jpg en
--    <id van de melding>-<plaats>-klein.jpg. De server kiest het, nooit de
--    client. Er komt bewust GEEN policy op storage.objects: zonder policy kan
--    niemand met een gewone aanmelding (anon, authenticated) erbij, alleen de
--    API met de service-role.
-- 2) Kolom public.vehicle_defects.fotos (jsonb, standaard een lege lijst): wát
--    er hangt, per foto { "slot": 1, "sizeBytes": 123456, "uploadedAt": "…" }.
--    Geen pad en geen link: die leidt de API zelf af uit het id. Vandaag
--    gebruikt het portaal één plaats; de controle laat er drie toe, zodat meer
--    foto's later zonder tweede migratie kan.
--
-- Zonder deze migratie werkt het portaal gewoon door: melden, de lijst, de
-- fiche, de rapporten en de back-up veranderen niet, alleen de fotoroutes
-- antwoorden dat het nog niet kan. GET /api/health/schema meldt de kolom die
-- ontbreekt (api/_lib/schemaProbes.ts).
--
-- Idempotent: veilig om opnieuw te draaien.

-- === 0) Voorwaarden ===
do $$
begin
  if to_regclass('public.vehicle_defects') is null then
    raise exception 'voorwaarde faalt: public.vehicle_defects bestaat niet, draai eerst 2026-09-13_techniek_voertuigen.sql';
  end if;
  if to_regclass('storage.buckets') is null then
    raise exception 'voorwaarde faalt: storage.buckets bestaat niet in dit project';
  end if;
end
$$;

-- === 1) De bucket, vóór de kolom ===
-- Buiten de transactie, zoals bij de andere buckets, maar hier bewust EERST:
-- het portaal leest aan de kolom af of foto's kunnen. Faalt de bucket, dan
-- stopt het script hier en komt er geen kolom die iets belooft wat niet kan.
-- `do update`: zet ook een bucket die met de hand of publiek is aangemaakt
-- weer op privé en op deze grenzen.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('defect-fotos', 'defect-fotos', false, 1572864, array['image/jpeg'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

do $$
begin
  if not exists (
    select 1 from storage.buckets
    where id = 'defect-fotos'
      and public = false
      and file_size_limit = 1572864
      and allowed_mime_types = array['image/jpeg']::text[]
  ) then
    raise exception 'post-conditie faalt: bucket defect-fotos bestaat niet, staat publiek of heeft andere grenzen';
  end if;
  -- Een policy op de bestanden zou de foto's openzetten voor de browser. Het
  -- portaal heeft er geen enkele: elk bestand loopt via de API.
  if exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and roles && array['public', 'anon', 'authenticated']::name[]
  ) then
    raise exception 'post-conditie faalt: er staat een policy op storage.objects voor gewone gebruikers; kijk die na voor er foto''s komen';
  end if;
end
$$;

-- === 2) De kolom ===
begin;

alter table public.vehicle_defects add column if not exists fotos jsonb not null default '[]'::jsonb;

comment on column public.vehicle_defects.fotos is
  'Foto''s bij de melding: [{slot:1..3, sizeBytes, uploadedAt}], leeg = geen foto. De bestanden staan in de bucket defect-fotos als <id>-<slot>-groot.jpg en <id>-<slot>-klein.jpg. De API geeft alleen door of er een foto is.';

-- `case` en geen `and`: Postgres belooft geen volgorde bij `and`, en
-- jsonb_array_length geeft een fout op iets dat geen lijst is.
alter table public.vehicle_defects drop constraint if exists vehicle_defects_fotos_check;
alter table public.vehicle_defects add constraint vehicle_defects_fotos_check check (
  case when jsonb_typeof(fotos) = 'array' then jsonb_array_length(fotos) <= 3 else false end
);

-- Post-conditie: `add column if not exists` slaat stil over als de kolom al
-- bestond in een andere vorm.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'vehicle_defects'
      and column_name = 'fotos' and data_type = 'jsonb'
      and is_nullable = 'NO' and column_default = '''[]''::jsonb'
  ) then
    raise exception 'post-conditie faalt: public.vehicle_defects.fotos hoort jsonb not null default ''[]'' te zijn';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'vehicle_defects_fotos_check' and conrelid = 'public.vehicle_defects'::regclass
  ) then
    raise exception 'post-conditie faalt: check-constraint vehicle_defects_fotos_check ontbreekt';
  end if;
  if has_any_column_privilege('anon', 'public.vehicle_defects', 'select')
     or has_any_column_privilege('authenticated', 'public.vehicle_defects', 'select') then
    raise exception 'post-conditie faalt: anon en authenticated horen vehicle_defects niet te kunnen lezen';
  end if;
end
$$;

insert into public.schema_migraties (bestand) values ('2026-12-30_defect_fotos.sql') on conflict (bestand) do nothing;

commit;

-- NA HET DRAAIEN
-- 1) Nakijken in de SQL Editor:
--      select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'defect-fotos';
--        → één rij: false, 1572864, {image/jpeg}
--      select count(*) from public.vehicle_defects where fotos <> '[]'::jsonb;
--        → 0, zolang er nog geen foto gestuurd is
-- 2) De nachtelijke beleidscontrole telt de buckets. Op productie dus dezelfde
--    avond: node --env-file=.env.local scripts/beleid-drift.mjs --update
--    en supabase/beleid-snapshot.json committen. Er verandert geen RLS, policy,
--    grant of definer-functie.
