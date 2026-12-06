# VHB Portaal

Personeelsportaal van busbedrijf VHB (onderaannemer De Lijn): rooster, verlof,
dienstruilen, omleidingen, documenten en het laadpalen-dashboard voor
chauffeurs en planners. iPhone-first PWA.

**Stack:** Vite + React + TypeScript + Tailwind (`src/`), Express-API als één
Vercel-functie (`api/`), Supabase (Postgres, Auth, Storage, Realtime).

```bash
npm install
cp .env.example .env.local   # Supabase- en SMTP-waarden invullen
npm run dev                  # API + Vite-middleware op http://localhost:3000
npm run test                 # vitest (unit + API-integratie)
npm run test:e2e             # Playwright (eenmalig: npx playwright install chromium webkit)
npm run lint                 # tsc --noEmit
```

Werkafspraken en architectuur: `CLAUDE.md`. Productcontext en gebruikers:
`PRODUCT.md`. Back-up en herstel: `docs/RESTORE.md`.

## Beleidssnapshot

Migraties draaien met de hand in de Supabase SQL Editor, dus niets bewijst dat
wat live staat nog is wat de repo zegt. De workflow `Beleidsdrift`
(`.github/workflows/beleid-drift.yml`) vergelijkt daarom elke nacht (06:00
Belgische zomertijd) de live beveiligingsstand (RLS per tabel, policies,
grants, security-definer-functies; `public.security_snapshot()`) met het
gecommitte `supabase/beleid-snapshot.json`. Verschil = rode run = mail via
de gewone GitHub-notificaties. Ook handmatig te starten via Actions › Run
workflow.

Eenmalig inrichten:

1. `supabase/2026-09-08_security_snapshot.sql` draaien in de SQL Editor
   (productie; staging ook als je die wilt bewaken).
2. Secrets zetten (waarden uit Project Settings › API; de service_role-sleutel
   blijft alleen in GitHub en `.env.local`):
   ```bash
   gh secret set SUPABASE_URL
   gh secret set SUPABASE_SERVICE_ROLE_KEY
   # staging: houdt het gratis project wakker (drie echte select-queries per
   # nacht) en bewaakt de drift zodra supabase/beleid-snapshot-staging.json
   # gecommit is:
   gh secret set STAGING_SUPABASE_URL
   gh secret set STAGING_SERVICE_ROLE_KEY
   ```
   Zonder de productie-secrets slaat de job over met een melding (geen fout).
3. Eerste snapshot maken en committen:
   ```bash
   node --env-file=.env.local scripts/beleid-drift.mjs --update
   git add supabase/beleid-snapshot.json
   ```
   Staging: `--omgeving staging --update` (leest `STAGING_SUPABASE_URL` en
   `STAGING_SERVICE_ROLE_KEY`, schrijft `supabase/beleid-snapshot-staging.json`;
   zonder dat bestand wordt staging overgeslagen).

Daarna: **elke migratie die RLS, policies, grants of definer-functies raakt**
= na het draaien opnieuw `--update` en het snapshotbestand mee committen,
anders is de volgende nacht rood. Lokaal vergelijken:
`node --env-file=.env.local scripts/beleid-drift.mjs` (exit 1 met de diff bij
verschil). Zuivere logica en tests: `scripts/beleid-drift-kern.mjs`,
`src/lib/beleidDrift.test.ts`.

Sinds 04-12 bewaakt dezelfde check ook wat in het dashboard met één klik
wijzigt (`supabase/2026-12-04_security_snapshot_opslag.sql`):

- **buckets**: per bucket privé of publiek, de groottegrens en de toegelaten
  bestandstypes;
- **opslagpolicies**: elke policy in schema `storage` (vandaag geen enkele:
  bestanden lopen via de API);
- **realtime**: de tabellen in de publicatie `supabase_realtime`;
- **auth**: registreren open of dicht, e-mailbevestiging en de aanmeldwegen
  die aan staan. Die staan niet in de database: het script leest ze via
  `GET /auth/v1/settings` (een vaste lijst velden, zodat een nieuw veld van
  Supabase geen rode nacht geeft).

Dus ook: een bucket aanmaken of publiek zetten, een policy op de opslag, een
tabel aan Realtime hangen of een Auth-instelling wijzigen = `--update` en het
snapshot committen. Een sectie die het snapshot nog niet draagt is geen drift:
de run zegt dan "Nog niet in supabase/beleid-snapshot.json" en bewaakt ze pas
na `--update`. Een sectie die het snapshot wel draagt en die live niet meer te
lezen is (de functie teruggezet naar een oudere versie, de Auth-instellingen
onbereikbaar), is wél drift. Niet bewaakt, want nergens uit te lezen zonder
een beheersleutel: de Realtime-instelling "alleen privékanalen", de
wachtwoordregels en de MFA-instellingen van het project.
