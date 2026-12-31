# API en server

Hoe de server is opgebouwd, wat hij bewaart in het geheugen en hoe je meet waar de tijd zit.

De korte regels staan in `CLAUDE.md`. Dit is de volledige uitleg erbij, met de reden, de datum en de metingen van toen. Verandert een afspraak, werk dan allebei bij. Verwijst een tekst naar een ander onderwerp ("zie Tabellen", "hierboven"), zoek dan de kop met die naam in deze map.

## Inhoud

- [Bestanden in api/](#bestanden-in-api)
- [De opslaglaag per domein](#de-opslaglaag-per-domein)
- [api/index.ts is alleen de opbouw](#apiindexts-is-alleen-de-opbouw)
- [Gedeelde code](#gedeelde-code)
- [Latentie vóór de handler](#latentie-vóór-de-handler)
- [Auth-caches](#auth-caches)
- [Koude start](#koude-start)
- [Meten](#meten)
- [Datalaag en opslaan per record](#datalaag-en-opslaan-per-record)
- [Foto bij een defect](#foto-bij-een-defect)
- [Foutopsporing](#foutopsporing)

## Bestanden in api/

- **Elk bestand in `api/` wordt een aparte Vercel-functie.** Gedeelde modules → `api/_lib/` (underscore bouwt niet als functie). Sinds 05-11 staat alleen `index.ts` nog rechtstreeks in `api/`; de vroegere losse bestanden (storage, middleware, rateLimit, email, push, helpers, db, ocpi, types, userCache, deviceGate, deviceRoutes, coverageRoutes, advisor, backupCrypto, schemaProbes, symbolicate) wonen in `api/_lib/` en elk nieuw bestand hoort daar ook (anders bouwt Vercel er een functie van die met 500 antwoordt). vercel.json rewrites sturen alles naar api/index.ts.

## De opslaglaag per domein

- **De opslaglaag woont per domein in `api/_lib/opslag/`** (05-10; planning, ruilen, verlof, gebruikers, omleidingen, updates, backups, …, met de gedeelde hulp in `basis.ts`). `api/_lib/storage.ts` geeft alleen door: routes en tests blijven uit `storage.js` importeren (de integratietests mocken dat ene bestand), de domeinbestanden importeren elkaar rechtstreeks. Een nieuwe opslagfunctie komt in het domeinbestand en krijgt een regel in `storage.ts`. `npm run lint:grenzen` (CI) bewaakt dat, samen met de andere laaggrenzen: `shared/` importeert niets uit `src/` of `api/`, `src/` niets uit `api/` (tests uitgezonderd), `api/` niets uit `src/`.

## api/index.ts is alleen de opbouw

- **api/index.ts is alleen de opbouw** (G1, 21-09): middleware, `mountXRoutes(app)` per domein, de 404 en de foutafhandeling; het enige wat het zelf registreert is `/api/health` (bewust vóór de rate-limiter). De routes wonen in `api/_lib/<domein>Routes.ts` (systeem, account, gebruikers, planning, cron, communicatie, ruil, verlof, document, naast de oudere techniek/loon/dienst/rapport/onderhoud). Gedeelde vangrails (collectie-revisie, massa-verwijder-rem, record-conflicten, `viewUrl`, `actorReq`) staan in `api/_lib/collectie.ts`; ruilregels die meer dan één domein raken in `api/_lib/ruilRegels.ts`. De vier schrijfkernen (`beslisRuilIntern`, `beslisVerlofIntern`, `registreerZiekmeldingIntern`, `wijsDienstToeIntern`) staan in hun domeinmodule (die van de ruil in `ruilBeslissing.ts`, het toewijzen van een dienst in `dienstToewijzen.ts`, de beslissing over verlof in `verlofBeslissing.ts`, een ziekmelding in `ziekmelding.ts`) en worden alleen nog door hun eigen route aangeroepen: de Telegram-koppeling (bot, webhook, briefing, meldingen) is op 22-11 volledig verwijderd (keuze Jarno). Nieuwe route = in de module van haar domein; `src/apiOpbouw.test.ts` faalt als index.ts weer routes krijgt of als een routes-module niet gemount is. De opsplitsing was mechanisch: 186 statements token voor token verplaatst, en geen twee routes kunnen hetzelfde pad vangen, dus de volgorde van de mounts doet er niet toe.

## Gedeelde code

- **Gedeelde code** staat in `shared/` (repo-root, naast `api/` en `src/` — géén cross-import api↔src): de zod-contracten in `shared/schemas/`, en sinds 16-09 ook `shared/ics.ts` en `shared/coverageGaps.ts`, die eerder als kopie in api én src stonden. Eén schema per record (user, diversion, update) valideert het formulier én de request-body; de NL-foutteksten per veld staan dáár. `api/` importeert `../shared/schemas/x.js`, `src/` `../../shared/schemas/x`; Vercel traceert imports buiten `api/` gewoon mee en `shared/` wordt geen functie (staat niet onder `api/`); tsconfig en vitest nemen `shared/` mee. Server bij fouten: 400 `{ error: 'Ongeldige invoer', details, veldfouten: { veld: tekst } }` (`api/_lib/valideer.ts`); client: `src/lib/valideer.ts` (`valideer` + `veldfoutenUitAntwoord`) → Field error-prop, en `perRecord(…, opVeldfouten)` brengt server-veldfouten naar het formulier.

## Latentie vóór de handler

- **Latentie vóór de handler** (ronde 3, 19-09): de functie draait in **`dub1`** (`regions` in vercel.json), naast de Supabase-DB in eu-west-1; elke DB-trip kostte vanuit iad1 ±80 ms. Upstash staat (vermoedelijk) in de VS en is daardoor de duurste trip: **één Upstash-aanroep per request** (`/api/live-bussen` doet er geen: die telt alleen in het geheugen, zie `live-bussen.md`). `rateLimitMiddleware` stuurt token-teller, IP-backstop en `GET users-cache:epoch` in één pipeline (`sharedCheckSamen`); `userCache` neemt die epoch over (`laatsteEpochWaarneming`) en doet dan geen eigen call. Nieuwe per-request-state in Upstash gaat in dezelfde pipeline, niet in een tweede fetch. `GET /api/health` staat vóór de limiter (statisch).

## Auth-caches

- **Auth-caches delen één epoch**: users (`userCache.ts`), toestel-lookup (`_lib/deviceCache.ts`, 30 s, sleutel gebruiker+token, fouten nooit gecacht), onderhoudsmodus en toestel-schakelaar (`_lib/swrCache.ts`). Elke schrijfactie die een toegangsbesluit voedt roept de bijbehorende meld-functie aan (`invalidateUsersCache`, `meldToestelWijziging`, `meldOnderhoudWijziging`, `meldDeviceGateWijziging`): lokaal wissen + epoch omhoog, zodat intrekken binnen ±2 s op elke instantie geldt. Nieuwe schrijfroute op `users`/`user_devices`/die instellingen zonder meld-aanroep = intrekken dat tot 30 s blijft hangen. `authenticate` zet het opgezochte toestel op `req.device`; routes hergebruiken dat.

## Koude start

- **Koude start**: `xlsx`, `pdf-lib`, `nodemailer`, `web-push`, `source-map-js` alleen via `await import()` in de functie die ze gebruikt (Excel-werk in `_lib/matrixXlsx.ts`, `laadXlsx()`), `dotenv` alleen buiten Vercel; `src/koudeStart.test.ts` faalt op een statische import. `paginatedFetch`: geef het derde argument door aan `.select(kolommen, telling)` voor tabellen van meer dan één pagina, dan gaan de vervolgpagina's parallel (vereist een unieke sortering).

## Meten

- **Meten**: elk /api-antwoord draagt `Server-Timing: app;dur=<ms>` plus, sinds 15-10, de stappen die `authenticate` noteert met `markeer(res, naam)` (`limiet` = tot de middleware, `auth` = token, `profiel` = gebruikerslijst, `toestel` = gate; `route` = de rest); boven 1500 ms één `console.warn("[traag] METHODE routepatroon ms | limiet 3 · auth 5 · … · route 2100 | instantie 0s, request 1")` zonder querystring of ingevulde id's (`_lib/serverTiming.ts`); alleen `/api/live-bussen` heeft een eigen drempel van 10 s, want die wacht op De Lijn. De leeftijd van de instantie en het volgnummer van het request zeggen koud (0 s, request 1) of warm. Bij een snelheidsvraag eerst de [traag]-regels van 24 u in de Vercel-runtime-logs lezen (gegroepeerd per pad), dan de client-errors met bron `prestatie`; de klantkant is op 15-10 gemeten (inhoud na ±350 ms met een directe API) en was niet het knelpunt, de server wel: een Nano-project en een opstart van 20 gelijktijdige aanroepen. `swaps` en `leave` hebben lowercase kolommen (`requesterid`, `userid`), anders dan de camelCase-tabellen. **Startmeting** (ronde 6, punt 21a): elke gewone warme start meet in ms sinds de navigatie `js` (de startbundel loopt), `sessie` (getSession), `profiel` (/api/me), `gegevens` (de poort van de eerste laadbeurt dicht) en `beeld` (het eerste frame nadat de h1 van Mijn dag, het chauffeursdashboard of de cockpit er staat, ref `markeerBeeld`; elders zonder beeld), in src/lib/startMeting.ts. Geen extra verzoek: de meting staat in één localStorage-sleutel (`vhb-startmeting`, zonder id, naam, e-mail of URL) en reist mee met de aanwezigheidsping van de vólgende start (`POST /api/auth/session`, `action: 'resume'`, veld `start`); ze gaat pas weg na een 2xx en alleen als er nog exact die tekst staat. Browser en server nemen alleen geldige meetwaarden uit de gedeelde lezer (shared/startMeting.ts) over, ook als de opgeslagen sleutel beschadigd is. De server maakt er na de toestelcontrole één regel van (api/_lib/startRegel.ts, alleen woorden uit vaste lijsten en gehele ms tot 120000, geen database): `[start] chauffeur mijn-dag | js 380 · sessie 420 · profiel 780 · gegevens 1130 · beeld 1490 | vers · ios · app | release 1a2b3c4`. Het antwoord van de route blijft gelijk en een onbruikbare meting geeft geen regel, nooit een fout. Lezen: per rol, scherm en release, één start later dan ze gebeurde; `beeld - gegevens` bevat op Mijn dag de vaste tijd van `Verwissel` (minstens 180 ms skelet); identieke regels kort na elkaar komen van gelijktijdige tabbladen en tellen als één; na een schermwissel binnen 10 s kan `beeld` van de h1 van een ander scherm komen; op een gedeeld toestel kan de rol die van de vorige gebruiker zijn (de rol komt uit de meting). Geen meting bij een start via het inlogformulier, het codescherm, het toestel-wachtscherm, een mislukt profiel of een mislukte poort (`startOnderbroken`), een tabblad dat even verborgen was, het printblad of de landing van een uitnodiging. Het printfilter in startMeting.ts is een tweede, bewust ruimere kopie van `PRINT_PARAM` (src/app/Voorschermen.tsx): opruimen in een PR die Voorschermen.tsx mag raken.

## Datalaag en opslaan per record

- **Datalaag**: `src/app/data/*.ts` per domein (planning, verlof, ruil, mensen, communicatie, activiteit) met gedeelde vangrails in `kern.ts`; `useAppData` componeert ze; views lezen bij voorkeur via `useAppDataContext()` (AppDataContext.tsx) i.p.v. props. **Per-record API** voor gebruikers, omleidingen en updates (PUT/:id, POST /one, DELETE/:id met `_rev` + `X-Record-Revision`, 409 met actueel record); bijwerkingen in `api/_lib/recordWrites.ts`, ook gebruikt door de collectie-routes. Bulk/import blijft collectie-POST.

## Foto bij een defect

Keuze 30-12: één foto per melding, 90 dagen na de afhandeling weg, en nooit op *Live voertuigen*.

- **Wie mag wat** is gelijk aan de lijst, met dezelfde functie (`magTechniek` in `techniekRechten.ts`): technieker, planner en admin bij elke melding; ieder ander alleen bij de eigen melding, en toevoegen of verwijderen alleen zolang ze open is.
- **Een ander kan niet afleiden dat er een foto is.** De drie routes in `defectFotoRoutes.ts` zoeken eerst de melding op en kijken of de vrager ze mag zien; pas daarna komen de maat, de inhoud en de rem. Andermans melding en een melding die niet bestaat geven zo altijd hetzelfde antwoord (404, *Melding niet gevonden*). Zet er niets vóór.
- **De server kiest de plaats**: `<id>-<slot>-groot.jpg` en `-klein.jpg` in de privé bucket `defect-fotos`. Die plaats volgt uit het id, nooit uit de kolom en nooit uit wat de client stuurt. Er is bewust geen policy op de opslag en geen ondertekende link: een foto komt alleen via `GET /api/defecten/:id/foto?maat=klein|groot`, met `no-store`.
- **De kolom `vehicle_defects.fotos` kennen alleen de fotoroutes en de opruiming.** De lijst, de fiche, het rapport en de back-up vragen ze nooit bij naam, zodat ze blijven werken zolang de migratie niet gedraaid is. De lijst geeft alleen `foto: true` of `false` door, en helemaal niets als de kolom er niet is.
- **De app vraagt niet apart of het kan**: `GET /api/defecten?mijn=1`, die het meldvenster toch al haalt, draagt dan de kop `X-Defect-Foto: 1`. Een ja wordt onthouden, een nee een minuut.
- **Nakijken op inhoud, niet op naam** (`jpegSchoon.ts`): de server loopt de jpg blok voor blok af, laat alleen staan wat het beeld nodig heeft (met JFIF, kleurprofiel en het kleurblok van Adobe) en knipt af op het einde van het beeld. Exif, met de plaats en het toestel, Photoshop en opmerkingen gaan eruit; ze zijn geen reden om te weigeren. Wat hij niet kent, is geen jpg.
- **Eerst de rij, dan het bestand**, bij bewaren en bij verwijderen, met de voorwaarde (open en van de melder) in dezelfde opdracht. Zo raakt een foto die een afhandeling kruist het bestand van een gesloten melding niet. Lukt het bewaren van het bestand niet, dan gaat de rij terug naar wat ze was, maar alleen als ze nog precies draagt wat dit verzoek schreef (`zetFotosTerug`, de voorwaarde in dezelfde opdracht), en alleen dan gaan ook de bestanden weg. Valt de verbinding weg en stuurt de melder opnieuw, dan kan de eerste poging de gelukte tweede dus niet meer wissen. Achter de milliseconden van `uploadedAt` staan daarom zes toevallige cijfers.
- **Hoogstens 20 seconden per bestand** (`OPSLAG_WACHT_MS`): Vercel stopt de functie na 60, en dan zou de rij een foto beloven die maar half bestaat. Een bewaring is niet af te breken; komt ze na de limiet toch nog aan, dan staat dat in de logs.
- **Opruimen** (`defectFotoOpruim.ts`, als laatste in de nachtelijke back-up, met de tijd die nog over is): eerst alle lezingen, bij één mislukte lezing die nacht niets; dan de rijen leeg en pas daarna de bestanden, hoogstens honderd meldingen per nacht. Losse bestanden van meer dan een dag oud gaan mee als hun melding bestaat en geen foto meer draagt. Een open melding verliest haar foto nooit vanzelf. Alleen een naam met een uuid in kleine letters is van ons: één andere tekst in de gerichte lezing en Postgres weigert de hele vraag.

## Foutopsporing

- **Foutopsporing**: elk client-rapport draagt release (build-SHA), scherm, rol, online-status en 10 broodkruimels (`addBreadcrumb` in monitoring.ts; App.tsx voegt er één toe per schermwissel). Server: fingerprint per oorzaak (`api/_lib/foutgroepen.ts`: bron + genormaliseerde melding + gesymboliseerd top-frame), `GET /api/client-errors?groepeer=1` en `POST /api/client-errors/status` (open/opgelost/genegeerd; opgelost + andere release = automatisch heropend). Migratie `supabase/2026-09-06_client_errors_groepen.sql`; zonder migratie valt de insert terug op de basiskolommen en zijn de statusacties uit. Eigen toestellen: `GET /api/me/toestellen` (id = sha256 van het token, nooit het token zelf) + `…/:id/uitloggen` en `…/uitloggen-anderen`; UI in Instellingen › Toestellen en sessies.
