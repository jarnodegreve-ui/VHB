# Staging-omgeving — VHB Portaal

Een tweede, gratis Supabase-project (`vhb-portaal-staging`) met geanonimiseerde
testdata, gekoppeld aan de **Vercel-Preview-omgeving** van het project
`vhb-portaal`. Zo kan een PR-preview met echte accounts en een echt rooster
getest worden zonder dat productiedata (of chauffeurs) erbij betrokken zijn.

Wat hier staat:

| Bestand | Doel |
|---|---|
| `000_tabellen_buiten_repo.sql` | tabellen/kolommen/bucket die productie buiten de repo om kreeg (push_subscriptions, client_errors, coverage_expectations, swaps.return_*, bucket `backups`) |
| `seed.sql` | idempotente testdata: 1 admin, 2 planners, 10 chauffeurs, 25 diensten, 3 weken planning rond vandaag, verlof/ziekte, ruilen, omleidingen, updates, codes, instellingen |
| `../../scripts/staging-accounts.mjs` | maakt de Supabase-Auth-accounts voor de seed-gebruikers en koppelt `users.authid` |

## 1. Supabase-project aanmaken

Supabase → New project → naam `vhb-portaal-staging`, regio zoals productie
(eu-central), Free plan. Noteer uit *Project Settings → API*: Project URL,
anon key, service_role key. Zet in *Authentication → Providers → Email*
"Confirm email" **uit** (de seed-accounts worden zonder mail bevestigd) en
laat het wachtwoordminimum op ≥ 10 (zelfde regel als het portaal).

## 2. Schema: SQL-bestanden in deze volgorde

Alles in de **SQL Editor** van het staging-project plakken en draaien, één
bestand per keer, in exact deze volgorde. Elk bestand is idempotent; loopt
iets fout, dan rolt dat bestand terug en kan je het na de fix opnieuw
draaien. De volgorde is op 06-09-2026 volledig doorlopen op een verse
`supabase/postgres:17`-instantie (alle 53 bestanden + seed 2×, plus de schema-probes uit `api/schemaProbes.ts`).

> **De volgorde die telt staat in `supabase/volgorde.json`** (05-10). De
> CI-job `database` bouwt daarmee bij elke PR een lege database op; de lijst
> hieronder is de toelichting per bestand en kan achterlopen (op 05-11
> gelijkgetrokken met volgorde.json, 85 bestanden).

> **Rechten expliciet** (30-10-2026): Supabase geeft een nieuwe tabel in
> `public` geen Data-API-rechten meer, ook niet aan `service_role`; wat al
> bestond houdt zijn rechten. Elke migratie die een tabel maakt bevat daarom
> `grant all on table public.<tabel> to service_role;` (en `grant select …
> to authenticated` alleen voor een tabel die de browser via Realtime volgt).
> `setup_security.sql` zet die stand als eerste op elke omgeving, en de
> CI-job `database` faalt op een tabel zonder grant (dbtests/rechten.test.ts).

**Basis (setup en de ongedateerde migraties, in afhankelijkheidsvolgorde)**

1. `supabase/setup_security.sql` — users, planning, diversions, services, updates, swaps, leave, RLS, `set_updated_at()`, `current_app_user_role()`
2. `supabase/add_show_in_contacts.sql`
3. `supabase/add_user_section.sql`
4. `supabase/add_user_start_date.sql`
5. `supabase/users_verlofbudget.sql`
6. `supabase/active_sessions_rpc.sql`
7. `supabase/planning_matrix_schema.sql`
8. `supabase/planning_matrix_history.sql`
9. `supabase/planning_code_mapping.sql`
10. `supabase/transactional_replace.sql` — `replace_planning_matrix_rows` (nodig vóór 11)
11. `supabase/replace_planning_and_matrix.sql` — `replace_planning` + revokes
12. `supabase/activity_log.sql`
13. `supabase/activity_log_entity_columns.sql`
14. `supabase/activity_log_system_category.sql`
15. `supabase/swaps_decided_at.sql`
16. `supabase/swaps_swap_type.sql`
17. `supabase/leave_decided_at.sql`
18. `supabase/diversions_bucket.sql`
19. `supabase/diversions_drop_severity_notnull.sql`
20. `supabase/ritblaadje.sql`
21. `supabase/ritblaadje_private.sql`
22. `supabase/update_reads.sql` — FK naar updates
23. `supabase/user_documents.sql`
24. `supabase/user_devices.sql` — FK naar users
25. `supabase/ocpi_registration.sql`
26. `supabase/ocpi_data.sql`
27. **`supabase/staging/000_tabellen_buiten_repo.sql`** — vóór 28, anders slaat die deze tabellen over
28. `supabase/enable_rls_gaps.sql`

**Gedateerde migraties (chronologisch)**

29. `supabase/2026-07-26_diversions_private.sql`
30. `supabase/2026-07-26_rls_hardening.sql`
31. `supabase/2026-07-26_services_loopnr.sql`
32. `supabase/2026-07-29_wantssystemmail.sql`
33. `supabase/2026-07-30_app_settings.sql`
34. `supabase/2026-07-30_planning_notes.sql`
35. `supabase/2026-07-30_rls_initplan.sql`
36. `supabase/2026-07-30_user_documents_opened.sql`
37. `supabase/2026-07-31_matrix_staff_only.sql`
38. `supabase/2026-08-01_current_app_user_role_definer.sql`
39. `supabase/2026-08-01_swaps_shift_info.sql`
40. `supabase/2026-08-02_anon_rechten_intrekken.sql`
41. `supabase/2026-08-02_drop_subscriptions.sql` (no-op op een verse omgeving)
42. `supabase/2026-08-02_planning_version.sql`
43. `supabase/2026-08-02_realtime_publicatie.sql`
44. `supabase/2026-08-05_ocpi_power_snapshots.sql`
45. `supabase/2026-08-06_ocpi_power_snapshots_revoke.sql`
46. `supabase/2026-08-07_user_expiries.sql`
47. `supabase/2026-08-08_lastlogin_iso.sql`
48. `supabase/2026-08-16_swaps_target_seen.sql`
49. `supabase/2026-08-19_periode_import.sql`
50. `supabase/2026-08-20_import_historiek.sql`
51. `supabase/2026-08-22_drop_dubbele_import_history_policy.sql`
52. `supabase/2026-08-28_rls_inactieve_gebruikers.sql`
53. `supabase/2026-09-05_users_authid.sql` — RLS-helpers op `authid`; de seed en het accounts-script rekenen hierop
54. `supabase/2026-09-06_client_errors_groepen.sql`
55. `supabase/2026-09-06_meldingen.sql`
56. `supabase/2026-09-07_planning_rls_eigen_chauffeur.sql`, planning-SELECT voor chauffeurs beperkt tot eigen rijen (security-audit 07-09)
57. `supabase/2026-09-07_realtime_presence_private.sql`, presence-kanaal alleen voor actieve staf (security-audit 07-09)
58. `supabase/2026-09-08_security_snapshot.sql`, `security_snapshot()` voor de nachtelijke beleidsdrift-check (alleen service_role; README › Beleidssnapshot)
59. `supabase/2026-09-08_ocpi_dagpieken.sql`, permanente dagpieken (kW) voor de laadpalen-historiek + backfill uit de snapshots (raakt grants → beleidssnapshot bijwerken)
60. `supabase/2026-09-09_rol_technieker.sql`, rol technieker (verzoek Jarno 09-09): de CHECK-constraints op `users.role` en `activity_log.actor_role` kennen `technieker`; raakt geen RLS, policies of grants, dus geen snapshot-update
61. `supabase/2026-09-10_diversions_location.sql`, kolom `location` (plaats) op omleidingen
62. `supabase/2026-09-13_techniek_voertuigen.sql`, voertuigen (seed 40), gele boek, werkprestaties, vervaldata per voertuig (raakt RLS/grants → beleidssnapshot bijwerken)
63. `supabase/2026-09-13_loon_dagafsluiting.sql`, looncodes (seed 229), matricules, dagafsluiting en dagprestaties (raakt RLS/grants → beleidssnapshot bijwerken)
64. `supabase/2026-09-13_service_segments.sql`, dienstopbouw: ET-imports, ritdelen en dagtypecodes (seed 24) (raakt RLS/grants → beleidssnapshot bijwerken)
65. `supabase/2026-09-13_vehicles_categorie.sql`, voertuigen: kolom `categorie` (bus, bedrijfswagen, privéwagen) met backfill uit `type`
66. `supabase/2026-09-16_rls_loops_voertuigen_oud.sql`, sluit de `using (true)`-leespolicies van `dienst_loops`, `service_loops`, `loop_vehicle_defaults` en `vehicles_chargeye_oud` (losse productietabellen, op staging een no-op; raakt RLS/grants → beleidssnapshot bijwerken)
67. `supabase/2026-09-18_user_presence.sql`, aanwezigheid: één rij per aaneengesloten sessie, gevuld vanuit de auth-middleware; vervangt de `Actief`-regels in het auditlogboek als bron voor "wie was wanneer actief" (raakt RLS/grants → beleidssnapshot bijwerken)
68. `supabase/2026-09-20_swaps_beslismoment_herstel.sql`, dataherstel: `swaps.decidedat` van afgehandelde ruilen terug naar het gelogde beslismoment (geen schemawijziging; op staging een no-op zolang daar geen afgehandelde ruilen met een overschreven moment staan)
69. `supabase/2026-09-09_user_devices_sessie.sql`, `session_id` op `user_devices` zodat toestel-intrekking niet meer van de client-header afhangt (controle-ronde 09-09; alleen kolom + index, raakt geen RLS of grants)
70. `supabase/2026-09-20_user_presence_locatie.sql`, aanwezigheid: nullable kolommen `land`, `regio`, `stad` (plaats van aanmelden uit de Vercel-geo-headers, geen IP-adres) met lengte-checks; raakt geen RLS, policies of grants, dus geen snapshot-update (op staging gedraaid op 20-09, twee keer, post-conditie groen)
71. `supabase/2026-09-21_updates_bijlagen.sql`, PDF-bijlagen bij een update: kolommen `bijlagen` (jsonb, check op hoogstens twee) en `bijlagen_tonen` (boolean, not null default false) op `public.updates`, plus de privé bucket `update-bijlagen`; raakt geen RLS, policies of grants, dus geen snapshot-update. Draai óók de bucket-statements, anders mislukt het uploaden op staging (op staging gedraaid op 21-09, post-condities groen: twee kolommen, check-constraint, bucket privé).
72. `supabase/2026-09-22_leave_beslisreden.sql`, reden bij het weigeren van verlof: nullable kolom `beslisreden` (text, check op hoogstens 500 tekens) op `public.leave`; raakt geen RLS, policies of grants, dus geen snapshot-update.
73. `supabase/2026-09-25_diversions_bijlagen.sql`, tot vijf PDF's bij een omleiding: kolom `bijlagen` (jsonb, check op hoogstens vijf) op `public.diversions`; de bucket `diversions` bestaat al en blijft privé (het statement zet hem desnoods opnieuw dicht). Bestaande PDF's (`<id>.pdf`, marker `"pdfUrl"`) blijven werken als slot 1 tot iemand die omleiding aanraakt. Raakt geen RLS, policies of grants, dus geen snapshot-update.
74. `supabase/2026-09-25_mail_log.sql`, verzendlog van de portaalmails: tabel `mail_log` (soort, moment, aantal, gelukt, fout, door; bewust zonder inhoud of adressen), RLS aan zonder policies, grants voor anon/authenticated ingetrokken. Raakt RLS en grants: daarna `beleid-drift.mjs --update` en de snapshot committen (op staging gedraaid op 25-09 via de Supabase-koppeling, post-condities groen: 7 kolommen, RLS aan, 0 grants voor anon/authenticated, check-constraint aanwezig).
75. `supabase/2026-09-28_users_ook_technieker.sql`, schakelaar "Ook technieker": kolom `ooktechnieker` (boolean, not null default false) op `public.users` voor een chauffeur die ook in de garage werkt. Raakt geen RLS, policies of grants, dus geen snapshot-update.
76. `supabase/2026-09-29_rls_tweede_factor.sql`, twee-stapsverificatie ook op de database (controle-ronde security, nummer 7): SELECT voor `authenticated` ingetrokken op de 26 tabellen die de browser niet rechtstreeks leest of volgt (8 leespolicies weg, onder meer op `users`, `planning` en de matrix), en de staf-tak van `leave` en `swaps` eist aal2 voor een account met een bevestigde tweede factor (nieuwe hulpfunctie `current_app_user_mfa_ok()`). Raakt policies, grants en een definer-functie: `supabase/beleid-snapshot.json` in dezelfde PR beschrijft al de stand erna, na het draaien op productie controleren met `beleid-drift.mjs`. Eerst hier draaien en de live-updates nalopen, dan pas productie. Tabellen die op staging niet bestaan worden overgeslagen.
77. `supabase/2026-09-29_users_password_weg.sql`, de oude kolom `password` (platte tekst) weg uit `public.users` (controle-ronde 29-09, nummer 8). Op staging bestond ze niet: de migratie doet daar niets (idempotent, `if exists`). Raakt geen RLS, policies of grants, dus geen snapshot-update. (Nummer 76 is `2026-09-29_rls_tweede_factor.sql` uit #664.)
78. `supabase/2026-10-05_schema_migraties.sql`, register van gedraaide migraties: tabel `schema_migraties` (bestand, gedraaid_op) met de basislijn van alles hierboven; RLS aan zonder policies, grants voor anon/authenticated ingetrokken (op productie: beleidssnapshot bijwerken)
79. `supabase/2026-10-08_dienstregelingen.sql`, dienstregelingversies (plan 08-10, fase 1): tabel `dienstregelingen` (naam, geldig_vanaf uniek, opmerking) en kolom `services."dienstregelingId"` (nullable, null = de oudste versie); backfill maakt één versie "vanaf 01/09/2026" en hangt alle bestaande diensten eraan. RLS aan zonder policies, grants voor anon/authenticated ingetrokken (op productie: beleidssnapshot bijwerken). Staging: gewoon draaien, de fictieve diensten komen in de eerste versie.
80. `supabase/2026-10-09_users_verlofbudgetten.sql`, verlofbudget per jaar (verbeterronde 09-10, punt 11): nullable kolom `verlofbudgetten` (jsonb, `{"2027": 22}`) op `public.users`; leeg = het bestaande `verlofbudget` of de standaard van 24 dagen. Raakt geen RLS, policies of grants, dus geen snapshot-update.
81. `supabase/2026-10-10_services_varianten.sql`, afwijkende diensttijden per De Lijn-dagtype (keuze Jarno 09-10, schoolritten op woensdag): nullable kolom `varianten` (jsonb, `[{"dagtypes": ["23"], "startTime": …}]`) op `public.services`; leeg = overal de gewone tijden. Raakt geen RLS, policies of grants, dus geen snapshot-update.
82. `supabase/2026-10-11_dagtype_kalender.sql`, dagtypekalender (verbeterronde 11-10, punt 1): tabel `dagtype_kalender` (datum pk, typedag De Lijn-code, max_verlof, bron, updated_at); het dagtype per dag ná de planningsmatrix en vóór de dekkingsafleiding, en het verlofmaximum per dag. RLS aan zonder policies, grants voor anon/authenticated ingetrokken (op productie: beleidssnapshot bijwerken). Staging: gewoon draaien; vul ze via Beheer › Dagtypekalender met het CSV.
83. `supabase/2026-10-13_ritblaadje_per_versie.sql`, ritbladen per dienstregelingversie (plan 08-10 fase 2, keuzes Jarno 13-10): de check "één rij" op `ritblaadje` weg, nullable kolom `dienstregeling_id` (FK naar `dienstregelingen`, cascade; null = de oudste versie), hoogstens één bundel per versie; backfill hangt de rij `current` aan de versie van vandaag. Raakt geen RLS, policies of grants, dus geen snapshot-update. Staging: gewoon draaien.
84. `supabase/2026-10-14_bump_active_sessions_search_path.sql`, vast zoekpad voor `bump_active_sessions` (verbeterronde 14-10, punt 9): `set search_path = ''` en de tabel schemagekwalificeerd (advisor "function_search_path_mutable"); handtekening en gedrag ongewijzigd. Geen snapshot-update. Staging: gewoon draaien.
85. `supabase/2026-10-15_indexen_groei.sql`, indexen voor de tabellen die groeien (Jarno 15-10): `planning ("driverId", date)`, `planning (date)`, `leave (userid)`, `leave (enddate)`, `swaps (requesterid)`, `swaps (targetdriverid)`. Alleen indexen, geen RLS, policies of grants, dus geen snapshot-update. Staging: gewoon draaien.
85a. `supabase/2026-11-07_auth_sessie_beeindigen.sql`, de functie `beeindig_auth_sessie(uuid)` (security definer, alleen service_role) waarmee de API bij toestel uitloggen, blokkeren, schrappen en uit dienst de Supabase-sessie van dat toestel echt beëindigt (beveiligingstest 07-11, keuze 9). Raakt definer-functies: daarna op productie `beleid-drift.mjs --update` en de snapshot committen. Staging: gewoon draaien; de voorwaarde eist dat de SQL-Editor-rol `auth.sessions` mag verwijderen.
85b. `supabase/2026-11-07_realtime_prive_kanaal.sql`, leespolicy `vhb_realtime_lezen` op `realtime.messages` voor het onderwerp `vhb-realtime` (elke actieve gebruiker), zodat de app het live-updates-kanaal privé kan joinen en het project daarna "Private channels only" kan afdwingen (beveiligingstest 07-11, keuze 2). Volgorde: eerst deze migratie (staging, dan productie), dan de client, dan de instelling. Raakt policies: daarna op productie `beleid-drift.mjs --update` en de snapshot committen.
85c. `supabase/2026-11-08_realtime_presence_leespolicy_breed.sql`, leespolicy `vhb_aanwezigheid_staf_lezen` op `realtime.messages` laat `extension in ('broadcast', 'presence')` toe in plaats van alleen presence: de join-controle van de nieuwere Realtime (staging) toetst broadcast-leesrecht, anders CHANNEL_ERROR voor planner en admin (gemeten en bewezen op staging 08-11). Onderwerp blijft beperkt tot actieve staf. Raakt policies: daarna op productie `beleid-drift.mjs --update` en de snapshot committen.
85d. `supabase/2026-12-04_security_snapshot_opslag.sql`, `security_snapshot()` versie 2: dezelfde vier secties plus buckets, opslagpolicies en de tabellen in de publicatie `supabase_realtime` (beveiligingstest 03-12, punt 9). Raakt een definer-functie: daarna op productie `node --env-file=.env.local scripts/beleid-drift.mjs --update` en het snapshot committen, dezelfde avond.
85e. `supabase/2026-12-30_defect_fotos.sql`, de foto bij een melding in het gele boek: privé bucket `defect-fotos` (alleen jpg, hoogstens 1,5 MB, geen policy) en de kolom `vehicle_defects.fotos` (jsonb, lege lijst). Voegt een bucket toe: daarna op productie `node --env-file=.env.local scripts/beleid-drift.mjs --update` en het snapshot committen, dezelfde avond.

**Bewust overgeslagen** (alleen zinvol op het historische productieschema; ze
falen op een verse database):

- `supabase/consolidate_users_columns.sql` — leest camelCase-kolommen die er nooit waren
- `supabase/2026-08-20_drop_users_employeeid_backup.sql` — verwijst naar een backup-tabel die alleen productie had
- `supabase/_seed_services_from_excel.sql` — de échte dienstenlijst; staging krijgt de fictieve set uit `seed.sql`

## 3. Testdata

86. **`supabase/staging/seed.sql`**, één transactie, herhaalbaar. Weigert
    te draaien zodra de database gebruikers bevat die niet uit de seed komen
    (vangrail tegen productie). Alles wat relatief aan "vandaag" ligt
    (Belgische tijd) wordt bij elke run opnieuw opgebouwd, dus draai hem
    gerust opnieuw als het rooster "verouderd" is.

Wat erin zit: gebruikers `stg-admin`, `stg-planner-1/2`, `stg-chauffeur-01…10`
(e-mail `voornaam.achternaam@staging.vhb.test`); 25 diensten met loopnummers
(1–3 delen, nachtdiensten met uren > 24:00); 21 dagen planning (−7 … +13) met
weekends, nacht- en gesplitste diensten; matrixrijen met codes (`bv`, `ziek`,
`opl`, `tk`, `vrij`); 5 verlofaanvragen (pending/approved/rejected/cancelled +
ziekte); 3 ruilen (pending ruil, goedgekeurde overname — al doorgevoerd in de
planning —, afgewezen ruil); 3 omleidingen (lopend, voorbij, aankomend);
4 updates; dekking-config; vervaldata; dienstnotities; activiteitenlog;
`device_gate` **uit** (toestel-whitelist stoort bij gedeelde testaccounts).

## 4. Auth-accounts

```bash
STAGING_SUPABASE_URL=https://<staging-ref>.supabase.co \
STAGING_SERVICE_ROLE_KEY=… \
STAGING_WACHTWOORD='kies-een-testwachtwoord' \
  node scripts/staging-accounts.mjs
```

Maakt per seed-gebruiker een Auth-account (e-mail bevestigd), zet het
wachtwoord op `STAGING_WACHTWOORD` en schrijft `users.authid`. Idempotent.
Het script weigert de productie-ref en raakt alleen adressen op
`@staging.vhb.test`. Daarna inloggen als bv. `jef.claes@staging.vhb.test`
(chauffeur), `els.peeters@staging.vhb.test` (planner) of
`bram.vermeulen@staging.vhb.test` (admin).

## 5. Vercel: Preview-omgeving

Vercel → project `vhb-portaal` → Settings → Environment Variables. Zet de
volgende variabelen met **alleen** het vinkje *Preview* (Production blijft
op het productieproject):

| Variabele | Waarde (staging) |
|---|---|
| `SUPABASE_URL` | Project URL van `vhb-portaal-staging` |
| `SUPABASE_ANON_KEY` | anon key staging |
| `SUPABASE_SERVICE_ROLE_KEY` | service_role key staging |
| `VITE_SUPABASE_URL` | zelfde als `SUPABASE_URL` (build-time, komt in de bundel) |
| `VITE_SUPABASE_ANON_KEY` | zelfde als `SUPABASE_ANON_KEY` |
| `VITE_OMGEVING` | `staging` — toont het stille "Staging"-label in topbar en login |
| `APP_URL` | de preview-URL is per deploy anders; zet hier de vaste branch-alias (bv. `https://vhb-portaal-git-<branch>-<team>.vercel.app`) of laat `https://vhbportaal.com` staan — alleen gebruikt in maillinks, en mail staat op staging uit |
| `CRON_SECRET` | een eigen willekeurige string (Vercel draait crons niet op previews, maar de endpoints eisen hem) |
| `CALENDAR_FEED_SECRET` | eigen willekeurige string (agenda-feed-tokens) |

**Bewust leeg op staging** (de code valt netjes terug):

- `SMTP_*`, `ALERT_EMAIL`, `BACKUP_PASSPHRASE` — geen mail; verlofbeslissingen en digests worden alleen gelogd, de back-upmail slaat over (fail-closed).
- `OCPI_*` — geen laadpalen-koppeling; het OCPI-dashboard blijft leeg.
- `VAPID_*` — geen web-push; de meldingen-knop verdwijnt.
- `UPSTASH_*`, `RATE_LIMIT_*`, `RETENTION_*` — defaults.

De CSP in `vercel.json` bevat sinds 07-09 zowel de productie- als de staging-host
(`bzxnkjswfhaiqqbxbmky.supabase.co`) in `connect-src`/`frame-src`. Een nieuw
staging-project = die host daar vervangen.

**Stand 07-09:** de Vercel-Preview-omgeving wijst naar staging (VITE_SUPABASE_URL,
SUPABASE_URL, VITE_SUPABASE_ANON_KEY, SUPABASE_ANON_KEY, VITE_OMGEVING, APP_URL,
CALENDAR_FEED_SECRET als aparte Preview-records; CRON_SECRET gedeeld met productie).
**Stand 06-10:** ook `SUPABASE_SERVICE_ROLE_KEY` staat voor Preview (gevoelige
variabele, gezet met `cd ~/VHB/portaal && vercel env add SUPABASE_SERVICE_ROLE_KEY preview`;
een deploy van vóór het zetten heeft de sleutel niet, `vercel redeploy <preview-url>`
bouwt opnieuw). Getest op een herdeployde preview: `/api/me` met een staging-token geeft
het staging-profiel, `/api/health/schema` meldt geen ontbrekende migraties. Previews
staan achter Vercel Authentication (302 naar vercel.com/sso-api); vanuit de terminal
testen kan met een tijdelijk Protection-Bypass-geheim
(`vercel api -X PATCH /v1/projects/<projectId>/protection-bypass --input '{"generate":{}}'`,
header `x-vercel-protection-bypass`, daarna intrekken met `{"revoke":{"secret":"…"}}`).

## 6. Een preview herkennen

- URL eindigt op `.vercel.app` en bevat de branchnaam of een deploy-hash;
  `vhbportaal.com` is altijd productie.
- Het stille **Staging**-label (oker puntje) staat links in de topbar en
  onder het logo op het loginscherm — zie je dat niet, dan zit je op
  productie of is `VITE_OMGEVING` niet gezet voor Preview.
- Alle gebruikers heten zoals in `seed.sql` en mailen op `@staging.vhb.test`.
- `GET /api/health/schema` (ingelogd als admin) hoort "ok" te melden: hij
  vergelijkt het schema met `api/schemaProbes.ts`.

## Onderhoud

- Nieuwe migratie in `supabase/` → ook op staging draaien (onderaan de lijst
  hierboven bijschrijven).
- Rooster verlopen → `seed.sql` opnieuw draaien.
- Wachtwoord vergeten → `staging-accounts.mjs` opnieuw draaien met een nieuw
  `STAGING_WACHTWOORD`.
- Free-plan-projecten pauzeren na een week zonder echte databasequeries (een
  Auth-health-check of een geweigerd REST-verzoek telt niet). De nachtelijke
  workflow Beleidsdrift doet daarom drie kleine select-queries met het
  GitHub-secret `STAGING_SERVICE_ROLE_KEY`. Toch gepauzeerd? Even openen in het
  Supabase-dashboard (Restore) volstaat; daarna neemt de wekker het weer over.
