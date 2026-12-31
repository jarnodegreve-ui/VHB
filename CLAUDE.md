# PlanX — VHB-personeelsportaal

Portaal voor het busbedrijf (GitHub-repo `jarnodegreve-ui/VHB`). Vite + React + TS + Tailwind (`src/`), serverless API (`api/`), Supabase. Prod = Vercel-project `vhb-portaal` → vhbportaal.com (Pro).

Dit bestand is kort: per onderwerp wat moet en wat niet mag. De volledige uitleg, met de reden en de metingen, staat in `docs/regels/`. Welk bestand dat is staat onder de kop, of met `→` achter de regel zelf.

- **Lees dat bestand vóór je aan het onderwerp iets wijzigt.** De korte regel is geen vervanging voor de uitleg.
- Verandert een afspraak, werk dan de korte regel hier én de uitleg daar bij.
- Een nieuwe afspraak komt hier kort, met de uitleg in `docs/regels/`. Voorkomt ze een fout, gegevensverlies of een lek, dan staat ze altijd ook hier zelf.

| Werk je aan | Lees eerst |
|---|---|
| een scherm of een adres op de server: waar woont wat | `docs/STRUCTUUR.md` |
| de server: routes, opslaglaag, gedeelde code, caches, snelheid, foutgroepen | `docs/regels/api.md` |
| mails, uitnodigingen, pushberichten, meldingen, de mededeling voor chauffeurs | `docs/regels/mails.md` |
| rollen, tweede stap, uitloggen, gedeeld toestel, aanwezigheid | `docs/regels/toegang.md` |
| import, *Zet terug*, heropbouwen, dienstoverzicht, dienstregelingen, ritbladen per versie, Maandplanning, agenda-feed | `docs/regels/planning.md` |
| Openstaande diensten, dagtypes, de dagtypekalender, afwijkende tijden per dagtype | `docs/regels/dekking.md` |
| verlof, ziekte, verlofbudget, verlof dicht voor chauffeurs | `docs/regels/verlof-en-ziekte.md` |
| dienstruil: beslissen, archief, verloop, rusttijd, uren | `docs/regels/dienstruil.md` |
| een migratie, een nieuwe tabel, rechten, staging, back-up en herstel | `docs/regels/database.md` |
| laden bij de start, laadfouten, verversen, bundelbudget, Lighthouse | `docs/regels/prestaties.md` |
| logo, kleuren, randen, schaduw, z-ladder, focus | `docs/regels/huisstijl.md` |
| een knop, formulier, tabel, lijst, datumveld, tekst, beweging, verwijderen | `docs/regels/design-systeem.md` |
| routing, menu, record-links, lagen, App.tsx, Mijn dag, Overzicht, dashboard, iPhone Duo | `docs/regels/routing-en-schil.md` |
| service worker, dark mode, ritblad, filmnummers, PDF-bijlagen, persoonlijke documenten | `docs/regels/offline-en-pwa.md` |
| een rapport, een printblad, een CSV-export van een rapport, de statistiek van de garage-uren | `docs/regels/rapporten.md` |
| Live voertuigen: de kaart, de lijst, welke bus welke dienst rijdt, wie het scherm ziet, defecten en keuring, De Lijn | `docs/regels/live-bussen.md` |
| een test schrijven, een rode of wankele proef, toegankelijkheid in CI | `docs/regels/proeven.md` |

## Git & sessies
- **Nooit `git add -A`** — parallelle sessies delen deze working tree (losse WIP). Stage expliciete paden; voor gedeelde bestanden (api/index.ts, vercel.json): aparte git-worktree vanaf origin/main.
- Features landen via feature-branch + PR, niet rechtstreeks op main.
- **`main` is beschermd** (05-10): een PR kan pas mergen wanneer `checks`, `database`, de drie e2e-shards, `lighthouse` en `gitleaks` groen zijn én de branch de nieuwste main bevat. Na elke merge moet een volgende PR dus eerst bijwerken (`gh pr update-branch <nr>`) en opnieuw door CI; reken in een keten op één CI-ronde per PR. Niet omzeilen met `--admin`: twee PR's die elk apart groen waren, maakten main vier keer rood in september. Komt er een CI-job bij of verandert een jobnaam, pas dan ook de verplichte checks aan (GitHub › Settings › Branches).
- **Mergen na 18u** (Jarno 05-10): elke merge naar main is een productie-deploy, en wie het portaal dan open heeft draait nog de vorige versie en vraagt onderdelen op die niet meer bestaan (05-10: een foutvak op het dashboard van een technieker). Een PR overdag bouwen en door CI laten lopen mag, het mergen wacht tot na 18u, tenzij iets dringend is of Jarno zegt dat het nu mag. Ook een PR met alleen tekst is een deploy.
- **PR-grootte**: richtgrens 600 gewijzigde regels zonder tests en fixtures. Groter mag alleen wanneer het één mechanische beweging is (verplaatsen, hernoemen) en dan zonder gedragswijziging in dezelfde PR.
- **App.tsx en de grote schermen zijn gesplitst**: lees de rij van een scherm of adres in `docs/STRUCTUUR.md` vóór je er iets aan wijzigt, en werk ze bij als er iets verhuist. Splitsen = één stap per PR, hoogstens één per dag, zonder herontwerp. Hooks van een scherm houden hun volgorde, en `kiesVoorscherm` komt ná alle hooks van App. → `routing-en-schil.md`
- **Na elke merge**: deploy READY, geen runtime-fouten, een half uur later geen nieuwe foutgroepen. Bij twijfel eerst terugdraaien (Instant Rollback), dan pas zoeken. → `routing-en-schil.md`
- **Integratietests van de API** staan per domein in `src/apiIntegratie/*.test.ts` en importeren `harnas.ts` als eerste. Nieuwe test = in het bestand van zijn domein; een hulpje voor meer dan één bestand = in het harnas. → `proeven.md`
- **Wankele proef**: slaagt een proef pas bij de herkansing en past de fout niet op een trage machine, merge dan niet op die herkansing maar meet eerst met en zonder de wijziging. Lees `error-context.md` uit het artifact `e2e-foutcontext-<shard>`. Wacht vóór een klik in een `Uitklap` op `uitgeklapt(doel)`, en vóór een `goBack()` na het sluiten van een laag op `historiekOpgeruimd`. → `proeven.md`
- **Kwaliteitsvangnet**: `strict: true` geldt voor de hele codebase, een opzoektabel per rol is `Record<Role, …>`. De axe-regels staan op één plek, e2e/helpers.ts (`AXE_TAGS`, `AXE_TIJDELIJK_UIT`). → `proeven.md`

## API & deploy
Uitleg: `docs/regels/api.md`.

- **Elk bestand in `api/` wordt een aparte Vercel-functie.** Alleen `index.ts` staat er rechtstreeks; elk nieuw bestand hoort in `api/_lib/`, anders bouwt Vercel er een functie van die met 500 antwoordt.
- **api/index.ts is alleen de opbouw.** Nieuwe route = in `api/_lib/<domein>Routes.ts` van haar domein (`src/apiOpbouw.test.ts` faalt anders). Gedeelde vangrails staan in `api/_lib/collectie.ts`, ruilregels voor meer dan één domein in `api/_lib/ruilRegels.ts`. `/api/health` blijft vóór de rate-limiter.
- **De opslaglaag woont per domein in `api/_lib/opslag/`.** Routes en tests importeren uit `storage.js`, de domeinbestanden elkaar rechtstreeks. Nieuwe opslagfunctie = in het domeinbestand plus een regel in `storage.ts`. `npm run lint:grenzen`: `shared/` importeert niets uit `src/` of `api/`, `src/` niets uit `api/` (tests uitgezonderd), `api/` niets uit `src/`.
- **Gedeelde code** staat in `shared/`, nooit als kopie in api én src. Eén zod-schema per record in `shared/schemas/` toetst het formulier én de request-body, met de foutteksten erbij. Ongeldige invoer = 400 met `veldfouten`.
- Deploy verifiëren via Vercel-MCP (`list_deployments`, `get_deployment_build_logs`) — niet met curl-salvo's (bot-challenge) of de GitHub-deployments-API. Functionele marker: nieuw endpoint 401 = live, 404 = oud. Bundel-hash lokaal vs. live vergelijken werkt NIET.
- Crons in vercel.json, CRON_SECRET-beveiligd (Pro: frequenter dan dagelijks mag).
- **Latentie**: de functie draait in `dub1`, naast de database. Eén Upstash-aanroep per request: nieuwe per-request-state gaat in dezelfde pipeline (`rateLimitMiddleware`), niet in een tweede fetch.
- **Auth-caches**: elke schrijfactie die een toegangsbesluit voedt (`users`, `user_devices`, onderhoud, toestel-schakelaar) roept haar meld-functie aan: `invalidateUsersCache`, `meldToestelWijziging`, `meldOnderhoudWijziging` of `meldDeviceGateWijziging`. Zonder die aanroep blijft een ingetrokken toegang tot 30 s werken. Fouten nooit cachen.
- **Stale-while-revalidate**: na de TTL (30 s) de oude waarde (max. 5 min) + verversen op de achtergrond, maar alleen wanneer de epoch net met succes geverifieerd is én gelijk is aan de epoch bij het laden. Geen store, store weg, epoch gewijzigd of invalidate = wachten zoals vroeger.
- **Koude start**: `xlsx`, `pdf-lib`, `nodemailer`, `web-push` en `source-map-js` alleen via `await import()` in de functie die ze gebruikt (`src/koudeStart.test.ts`), `dotenv` alleen buiten Vercel.
- **Meten**: lees bij een snelheidsvraag eerst de `[traag]`-regels van 24 u in de Vercel-logs, dan de client-errors met bron `prestatie`. Die regels dragen geen querystring of ingevulde id's, de startmeting geen id, naam, e-mail of URL. `swaps` en `leave` hebben lowercase kolommen (`requesterid`, `userid`).
- **Foutopsporing**: fouten van de client worden gegroepeerd per oorzaak (`api/_lib/foutgroepen.ts`). `GET /api/me/toestellen` geeft nooit het token zelf, alleen een sha256.
- **Datalaag**: `src/app/data/*.ts` per domein, vangrails in `kern.ts`, views lezen via `useAppDataContext()`. Gebruikers, omleidingen en updates gaan per record met `X-Record-Revision` (409 = iemand was eerder) via `api/_lib/recordWrites.ts`; de collectie-POST is alleen voor bulk en import.

### Mails en meldingen
Uitleg: `docs/regels/mails.md`.

- **Mails**: elke mail loopt via `sendEmail` met `soort` en `door`. Nieuwe mail = een bouwer (`bouw…Mail`) + een regel in `MAIL_SOORTEN` + een voorbeeld in mailVoorbeelden.ts; een route of cron roept nooit zelf `mailOpbouw` aan. Nooit een adres in code, nooit inhoud of adressen in `mail_log`, geen emoji in een onderwerp, rauwe HTML alleen via `{ html, tekst }`. De mail over een ziekmelding gaat zonder de medische toelichting.
- **Een reeks mails** gaat altijd door `verstuurMailReeks`: één mail per ontvanger, de afzender als Reply-To. **Versturen krijgt nooit "Opnieuw proberen"**, dat herstart de hele verzending: bied alleen de rest aan (`resterend`), en bij geen antwoord het verzendlog. Staat de mailsoort uit (`overgeslagen`), zeg dan "niet verstuurd".
- **Mailkader** (goedgekeurd door Jarno 30-09): kleuren zijn waarden van portaaltokens, `fout` is rood en nooit rose (dat is ziekte), Manrope komt nooit van Google, elk `<style>`-blok staat apart en de mail leest ook zonder. Niet toevoegen: wie een eigen mail of omleiding verstuurde en waar antwoorden terechtkomen, en "Gelezen en begrepen" onder de dringende update.
- **Na een wijziging aan mailLayout.ts**: `npx tsx scripts/auth-mails.mjs` en de templates naar Supabase pushen.
- **Uitnodigen**: een mail waarmee iemand een wachtwoord kiest draagt nooit de link van Supabase zelf maar die van `maakUitnodiging` (alleen de sha256 van het geheim wordt bewaard); de ene uitzondering is een welkomstmail aan een profiel dat niet aan zijn account gekoppeld is. `POST /api/uitnodiging/openen` toetst altijd eerst het geheim. Wie de route overslaat staat in `nietUitgenodigd`, nooit in `overgeslagen`.
- **Meldingencentrum**: elke push gaat via `sendPushToUsers` met een `soort`. Die bewaart eerst een rij in `public.meldingen`: de melding is de bron, de push het kanaal.
- **Tekst van ruil- en dienstmeldingen** komt uit één bouwer, `api/_lib/meldingTeksten.ts`, die nooit gooit. Dat iemand vrij is staat er nooit, "Je rijdt dienst X op dag Y" alleen voor wat aantoonbaar verplaatst is, en nooit een statuswoord, een pijl, "hij" of "zijn". Nieuwe ruilmelding = een bouwer daar met haar rijen in src/meldingTeksten.test.ts.
- **Mededeling voor de chauffeurs** (`ritblad_mededeling`): lezen elke rol, schrijven alleen admin, in de browser nooit een fouttoast.

### Toegang en afmelden
Uitleg: `docs/regels/toegang.md`.

- **Rollen en toegang** lopen via `shared/toegang.ts` (`heeftRol`, `isTechnieker`), nooit via `role === 'technieker'`. Voor wie iemand ís (rijdend personeel, onderbalk, tegels, de poort) blijft `role` de maat. De schakelaar `ooktechnieker` zet alleen een admin.
- **Wijzigingsgeschiedenis van een gebruiker alleen voor admin**: een planner krijgt voor het type `user` een 403 vóór elke lezing, ook bij een id dat niet bestaat.
- **Niets laden vóór aal2**: tot de code van de tweede stap gegeven is vertrekt er geen enkel gegevensverzoek. Een nieuwe hook of poll die de API aanspreekt hangt aan `dataKlaar`, niet aan `currentUser` alleen (e2e/tweede-stap.spec.ts).
- **Bewaking van de tweede stap** (`api/_lib/tweedeStapBewaking.ts`, `api/_lib/tweedeStapZonderFactor.ts`): melden, niet weigeren, en de stap gooit nooit. Mislukt de mail, dan schuift de stand niet op. Is de cron traag, lees dan eerst de tussentijden in zijn `[traag]`-regel.
- **Uitloggen** beëindigt alleen de sessie van dit toestel (`scope: 'local'`); op een gedeeld toestel en bij een gedwongen uitlog elke sessie van het account.
- **Afmelden op een gedeeld toestel**: wie zich na een ander aanmeldt, ziet niets van de vorige. Een nieuwe plek die afmeldt gaat door `meldAf` en reset niet zelf. Een cache met gegevens van een gebruiker krijgt nooit een naam die met `vhb-portaal-` begint. Wie dit is beslist het auth-id (`borgGebruiker`), nooit het id in het profiel, en het wordt nooit bewaard na een profiel uit de cache. Herlaad nooit op INITIAL_SESSION.
- **Gedeeld toestel, het half uur** loopt door als de pagina dicht is: een nieuwe weg die bij de start een sessie in de state zet, vraagt eerst `naStilteAfmelden`. Anders vertrekt er een verzoek met het token van de vorige gebruiker.
- **Aanwezigheid en plaats**: nooit een IP-adres opslaan. Schrijven gebeurt ná de toestel-gate, hoogstens één keer per gebruiker per 5 min. Buiten België is amber, nooit goud.
- **Live-laag**: aanwezigheid is alleen voor staf, chauffeurs tracken en zien niets. `<AanwezigOpScherm />` hoort op elk beheerscherm dat een hele collectie opslaat.

### Planning en dienstoverzicht
Uitleg: `docs/regels/planning.md`.

- **Een import wijzigt nooit een dag buiten de gekozen periode.** De server weigert zonder twee bestaande datums en kijkt vlak voor het herstelpunt na dat elke matrixdag en elke dienst erbinnen valt (`binnenPeriode`). Wat in de datumvelden staat is altijd wat er vertrekt; een veld zonder geldige datum telt als leeg.
- **Import van de planning** (`api/_lib/planningImport.ts`): eerst weigeren, dan het herstelpunt, dan vervangen, en pas daarna historiek, logboek en seintjes. Die volgorde beschermt de planning. Het voorbeeld strandt nooit op het plan, en zonder plan staat er nooit "geen wijzigingen": `[]` = geen verschil, `null` = geen betrouwbare vergelijking.
- **Zet terug raakt alleen de dagen van die import** (`api/_lib/planningTerugzetten.ts`): de matrix uit het herstelpunt, de planning daaruit opgebouwd met de ruilen van nu, nooit uit de oude planningsrijen. Eerst weigeren, dan schrijven. Zonder bruikbare periode wordt er geweigerd, nooit alles teruggezet.
- **Beheer planning**: het scherm roept `useMatrixImport` aan, nooit het venster. Kijk vóór een wijziging aan het inlezen naar `ManageSchedulesViewInlezen.test.tsx` en `ManageSchedulesViewStappen.test.tsx`.
- **Controle bij import en heropbouw**: `api/_lib/eindplanning.ts` zoekt na de laatste ruil dubbele tijdvakken en stopt vóór de roosters vervangen worden; elk verschillend deel van een gesplitste dienst blijft. Een schoolrit (EEK) die door een ruil dubbel wordt blokkeert, GAR, BUR en BD waarschuwen. Bij een codedienst telt wie hem na de ruilen heeft, ook onder ziekte of verlof. Ziekte is informatief; goedgekeurd verlof waarschuwt bij een codedienst en blokkeert bij een tijdregel.
- **Dubbele inplanning**: na een bewerking heeft niemand op één dag meer dan één dienst, behalve wat in dezelfde beweging weggaat. Een nieuw schrijfpad dat iemand een dienst geeft vraagt de conflicten aan `api/_lib/dubbeleInplanning.ts`, geen eigen controle. Een onbekende code op het bord telt als bezet. Weiger met een 409 onder 240 tekens, nooit met een 503. Lees dienstoverzicht en codes één keer (`laadBordVast`), nooit in een lus.
- **Hetzelfde dienstnummer bij beide chauffeurs**: geef bij een overdracht in beide richtingen de `geverId` mee. Hebben ze de dienst allebei, dan stopt alles vóór het schrijven.
- **Planning heropbouwen**: een route die de planning uit de matrix herbouwt gaat door `heropbouwPlanning`, geen kopie. De save van het dienstoverzicht mislukt nooit door de heropbouw, en de automatische weg stopt zodra ze zou wijzigen wie welke dienst rijdt, bij een lege planning of zonder matrix.
- **Roostermeldingen** gaan alleen naar wie een verschil heeft en noemen de dagen (`api/_lib/roosterMelding.ts`). Er staat "geen dienst meer in de planning", nooit "vrij", en de stand komt uit de rijen van de aanroeper, nooit uit een eigen lezing.
- **Dienstregelingversies**: een lezer over meer dan één dag kiest per dag met `dienstenOpDag` uit `getServicesPerVersie()`, nooit `getServicesData()` zonder datum (dat is de versie van vandaag). Verwijderen kan alleen een admin, en alleen een toekomstige versie. Loon, Dienstopbouw en de dekking zijn nog versieloos: exporteer december vóór de januari-looncodes.
- **Ritbladen hangen aan een versie**: vraag een bundel met de dag (`/api/ritblaadje?datum=`), nooit `db` of `supabaseAdmin` rechtstreeks in de route. Bij `terugval` toont de viewer eerst de melding.
- **Het dienstoverzicht bewaren zegt altijd voor welke versie** (`?versie=` of `x-dienstregeling`), en de server weigert als dat niet de versie is die hij zou wijzigen. Ook een import (`x-bulk-replace`) stuurt het versienummer van de lijst mee. Welke diensten op welke dag gelden vraagt een scherm aan de server (`GET /api/services?van=&tot=`), het rekent dat niet zelf uit.
- **Dienstoverzicht**: verwijderen en importeren kan alleen een admin, ook de server weigert een planner. Verwijderen vraagt een expliciete `ConfirmationModal`, zonder undo en zonder optimistische rij. Een oud pad staat in `OUDE_PADEN`.
- **Maandplanning**: één weergave per breedte. Wie in JS de grens van een `md:`-klasse volgt gebruikt `MD_QUERY`, niet `useMinWidth(768)`: anders verbergen ze samen allebei en blijft het bord leeg.
- **De agenda-feed draagt de tijdzone**: een nieuwe weg die een kalender naar een agenda-app stuurt gaat door `metTijdzone`, anders staat elke dienst er een uur te laat. Bewust niet in shared/ics.ts.

### Dekking en dagtypes
Uitleg: `docs/regels/dekking.md`.

- **Dagtypes en afwijkende tijden**: `shared/dagtype.ts` is de ene plek, en elke plek die tijden per dag afleidt gaat door `tijdenOpDag`. Een variant draagt een volledige set tijden: wat ontbreekt is leeg, niet "zoals gewoon".
- **Welke lijst de dekking verwacht**: een naam in kolom B gaat vóór alles, daarna een uitzondering, daarna de code. Van de uitzonderingen telt alleen de eerste in de opslagvolgorde. Voor de tijden blijft de code vóór de uitzondering gaan. Een weekdagperiode telt pas vanaf haar begindatum.
- **De dag herkent zijn lijst uit de planning**: een nieuwe lezer van de dekking gaat door `dekkingNamen` (api/_lib/dekkingsControle.ts), geen eigen lijstkeuze. Een uitzondering of een naam in kolom B wordt nooit vervangen, en een dag waar geen lijst past wordt nooit stil. Wie de regel aanscherpt rekent eerst opnieuw na op echte dagen.
- **Dagtypekalender**: de kalender wint nooit van de code in de planningsmatrix. Een verschil is een opmerking en blokkeert niets, en `max_verlof` 0 betekent "volzet", nooit een harde blokkade.
- **Een open dienst op naam van een afwezige**: het scherm kiest de weg in src/components/dekking/geefDienst.ts uit wat `GET /api/coverage-gaps` meegeeft: `id` = een admin zet hem over, `vast` = eerst moet de wissel terug, geen van beide = toewijzen. Vraag vlak voor het overzetten die dag altijd opnieuw op: de server kijkt daar niet of de houder nog afwezig is.
- **Het paneel Instellen van Openstaande diensten**: toestand en schrijfacties leven in de hooks van het scherm, niet in het paneel, anders gaat een onbewaarde bewerking verloren. Bewaar een gekozen lijst als `LijstKeuze`, niet als naam. Zo'n lui kind importeert niets als waarde wat alleen in de chunk van zijn scherm leeft (`import type` mag), heeft met `metRetry` een eigen rem op het herladen, en herlaadt nooit zonder bereik.

### Verlof en ziekte
Uitleg: `docs/regels/verlof-en-ziekte.md`.

- **Planner en admin bewaren verlof en ziekte met een opdracht, nooit met de lijst van het scherm** (`voegToe`, `haalWeg`, `zetEinde` in src/lib/verlofOpdracht.ts): `POST /api/leave` verwijdert wat in de lijst ontbreekt, en zo verdween een aanvraag van een ander. Beslissen blijft de PATCH op één aanvraag.
- **Een late verloflijst zet een eigen beslissing niet terug**: `fetchLeave` neemt alleen lezingen aan die later vertrokken dan de laatst toegepaste. Een samengestelde lijst is nooit de basis voor een volledige POST.
- **Verlof beslissen**: het onzichtbare slot na het doorschakelen (`BESLIS_SLOT_MS`) is bewust, zo wordt de volgende aanvraag nooit ongezien beslist. Wijzig je de zijbalk, het raster of de plaats van de toast, meet dan opnieuw (e2e/deeplinks-verlof-beslissen.spec.ts).
- **Verlof, de dag zegt of het kan** (voor wie geen staf is): nooit raden. Zonder aantal of limieten van de server staat er "De bezetting van deze dag is niet geladen." Elke dag blijft kiesbaar.
- **De verlofbezetting geeft nooit namen**, op het scherm niet en in het antwoord van de server niet: elke rol mag `GET /api/leave/bezetting` lezen. → `rapporten.md`
- **Verlof dicht voor chauffeurs en techniekers**: de server is de poort. Een nieuwe plek waar wie geen staf is verlof aanvraagt of inkijkt gaat door `verlofDichtVoor`, met 409 en geen 403; een leesfout van de instelling is geen open deur. `GET /api/leave` blijft bewust open, anders staat er "vrij" op een verlofdag. Een route die het profiel geeft draagt `verlofDichtVeld()`. Testen terwijl productie dicht staat doe je op staging.
- **Verlofbudget per jaar**: lees het met `verlofBudgetVoorJaar(persoon, jaar)` in `shared/verlofSaldo.ts`. `users.verlofbudget` is alleen het standaardbudget. Invoer en opslag via `verlofBudgettenSchoon`.

### Dienstruil
Uitleg: `docs/regels/dienstruil.md`.

- **Ruil beslissen**: wie welke status mag zetten staat in `shared/ruilOvergangen.ts`. Elke statuswissel is voorwaardelijk op de gelezen status (`schrijfSwapAlsStatus`), nooit `saveSwapsData` voor een bestaande ruil. Raakt de schrijfactie geen rij, dan 409 en de planning rechtzetten met `naVerlorenStatuswissel`. Een nieuw schrijfpad houdt de volgorde planning, voorwaardelijke status, log. Een nieuw record via de lijstroute start altijd als `pending`; een wissel door de planning zelf gaat via `/api/admin/shift-swap`. Een chauffeur leest en raakt de planning nooit.
- **Venster en archief van de dienstruilen**: `GET /api/swaps` geeft alleen het venster (`shared/ruilVenster.ts`); verwijderen en de revisie gelden alleen daarbinnen. Controles, heropbouw, dekking, crons en rapporten lezen elke ruil (`getSwapsData()`). Voor staf is de query de enige maat, leg er in JS niets over. Bewaar geen lijst met een nummer dat later binnenkwam: de server verwijdert wat erin ontbreekt. Bij `fout` staat er "Opnieuw proberen", nooit een lege staat.
- **Ruil met een partij buiten het bord** (uit dienst of verwijderd): de gever wordt vrij en de dienst telt als gat in de dekking. Een Excel-kolom zonder actief account telt bewust niet als gat, dat gaf fantoomgaten.
- **Ruilverloop**: de naam van de planner gaat alleen naar staf. `verloop` en `rust` zijn nooit invoer (`stripSwapAliassen`). Nieuwe ruil-logactie = ook in `RUIL_LOG_ACTIES`. "Dienstruil bekeken" is een waarneming en hoort nooit in `SWAP_UITVOERING_ACTIES`; onbekend is niet "niet bekeken".
- **Rusttijd bij een dienstruil** is een waarschuwing, geen blokkade, met één rekenkern (`shared/ruilRust.ts`). Een chauffeur ziet alleen de regel over zichzelf. Mislukt de lezing, dan gaan de ruilen zonder `rust` mee, nooit een 500.
- **Rustwaarschuwing in de desktoprij**: de grendels `voetOpSlot` en `plaatsSlot` zijn geen dode code. Lees eerst de e2e-tests "plaatsgrendel" in e2e/deeplinks-ruil.spec.ts. Afwijzen in die rij vraagt altijd eerst een bevestiging, en de focus staat na het openen nooit op een beslisknop.
- **Uren in Dienstruil**: alleen een vers antwoord telt, nooit een geraden uur of een antwoord uit de cache. De urenregel houdt zijn hoogte, ook leeg, zodat er niets onder een tik schuift. Alleen stap 3 van de wizard verstuurt.
- **Wacht op jouw antwoord**: één regel, `ruilenDieOpMijWachten`. Het paneel verschijnt pas als ruilen én namen geladen zijn, en op het dashboard wordt niets beslist.

## Database
Uitleg: `docs/regels/database.md`.

- Supabase met **quoted camelCase-identifiers** (anders dan snake_case elders). Migraties handmatig in SQL Editor, idempotent; hergebruik `public.set_updated_at()` en `current_app_user_role()` uit setup_security.sql. Kolomnamen moeten matchen met api/_lib/storage.ts + api/_lib/types.ts. Elke .sql eerst langs de `supabase-sql-reviewer` (hook doet dit automatisch).
- **Elke migratie** staat op drie plekken: het .sql-bestand, onderaan in `supabase/volgorde.json` en onderaan in `api/_lib/migratieLijst.ts`. Ze schrijft zichzelf als laatste statement vóór de commit in `public.schema_migraties` in.
- **Databasetests** (`dbtests/`): verplicht als een wijziging een kolom, een databasefunctie of een schrijfpad met meerdere stappen raakt. Ze weigeren elke URL die niet lokaal is.
- **Een nieuwe tabel zet haar rechten zelf in de migratie**, Supabase geeft er geen: `grant all on table public.<tabel> to service_role;` en `revoke all on table public.<tabel> from anon, authenticated;`. Alleen een tabel die de browser via Realtime volgt krijgt `grant select on table public.<tabel> to authenticated;` plus een leespolicy. Een staf-tak in een leespolicy eist ook `(select public.current_app_user_mfa_ok())`. Al de rest is server-only en loopt via de API.
- **Staging** is een apart Supabase-project (`supabase/staging/README.md`). Een nieuwe migratie draait ook daar en komt onderaan de README-lijst.
- **Beleidsdrift**: raakt een migratie RLS, policies, grants of definer-functies, of wijzigt een bucket, een Realtime-tabel of een Auth-instelling, draai dan erna `node --env-file=.env.local scripts/beleid-drift.mjs --update` en commit `supabase/beleid-snapshot.json` mee. Een wijziging aan `security_snapshot()` gaat in één avond: snapshot op main vóór 04:00 UTC. Verbreed nooit een bestaande sectie.
- **Herstel uit een back-up**: eerst droog (`POST /api/restore?droog=1`). Een echt herstel weigert bij een blokkade, want het is niet transactioneel. Nieuwe herstelbare collectie = ook in `HERSTEL_LIJSTEN`, met haar sleutelveld in `SLEUTELVELD`. Productiedata naar staging kopiëren is bewust niet gebouwd: dat beslist Jarno.
- **Back-up**: nieuwe tabel = ook een regel in `api/_lib/cron/backupLijst.ts`, mee met haar hele sleutel als sortering of `niet` met de reden (`src/backupLijst.test.ts` faalt anders). Een nieuwe sleutel in `app_settings` krijgt een regel in `INSTELLINGEN` in hetzelfde bestand. De back-up leest nooit met een kale lezer van een scherm, maar met `leesBackupTabel` of binnen `leesGeteld`. Alleen de download (`GET /api/backup`) laat `ocpiRegistration` bewust weg, via `zonder` (`docs/RESTORE.md`).
- **Overtollige rijen wissen** gaat door `verwijderInStukken`, nooit een losse `delete().in(…)` met een onbegrensde lijst.
- **PostgREST geeft hoogstens 1000 rijen per antwoord**: een `.limit()` boven 1000 kapt stil af. Lees per pagina met `paginatedFetch` en een unieke sortering, en laat het scherm zeggen dat een lijst haar grens haalt. → `design-systeem.md`, `api.md`

## Prestaties
Uitleg: `docs/regels/prestaties.md`.

- **Lighthouse CI**: hard zijn de login (≥ 0,87) en op beide pagina's toegankelijkheid (≥ 0,95) en best practices (≥ 0,9); Mijn dag is een waarschuwing (≥ 0,60, keuze Jarno). Rood? Vergelijk eerst de opstarttijd (bootup-time) van `react-vendor-*.js`: ±1000 ms of meer is de runner, niet de code (vergelijk alleen binnen één Chrome-versie). Echt hoger vraagt minder JS vóór het eerste beeld, geen drempelwerk. Een bump van `LH_CHROME` = de drempels opnieuw ijken.
- **Bundelbudget** (`scripts/check-bundle-size.mjs`): haalt een bewaker het plafond, dan stopt de bouw en kiest Jarno (schrappen, besparen of verhogen). Niemand verhoogt zelf. Een PR meldt haar vier cijfers tegenover haar basis.
- **Poort per rol**: de laadpoort wacht alleen op het eerste scherm van de rol (`src/app/data/poort.ts`). Nieuwe collectie erin = eerst aantonen dat dat scherm ze nodig heeft; de omleidingen zitten voor geen enkele rol in de poort, verlof voor elke rol. Leeg mag nooit "nog niet geladen" betekenen: lees de `…Geladen`-vlag.
- **Laadfout ≠ leeg**: een view op een uitgestelde collectie leest `useCollectieStaat(key)`. Bij `foutZonderData` een Foutkaart met `opnieuw`, geen lege staat en geen create-acties; opslaan pas bij `geslaagd`.
- **Een scherm op meer dan één lijst** gebruikt `useLaadfouten`: wat `mist(sleutel)`, toont niets dat als "vrij" of "geen" leest. Roep `ctx.noteerCollectie(key, true)` alleen aan als de volledige lijst van de server in de staat staat, want het opent ook de vangrail voor het opslaan (`guardCollectionLoaded`).
- **Gelijkheidscheck in de datalaag**: collectie-state via `useCollectieState` en `zetUitAntwoord`, nooit een kale `useState` + `setX(data)` in een fetcher. Een save wacht niet op het activiteitenlog.
- **Refetch-regime**: achtergrondpolls via `startRustigePoll`, geen interval in een verborgen tabblad. Terug online en een socket-reconnect lopen door één pad (`volledigeCatchUp`), en de synctijd verschuift alleen na een echt antwoord.
- **Zod-vrije startschermen**: Mijn dag, dashboard, cockpit en rooster importeren niets uit `shared/schemas/*` behalve `constanten.ts` of `import type`.
- **Startbundel en warmup**: nieuwe view = ook in de `view(...)`-tabel van `src/app/viewLoaders.ts`. `zod` mag nooit in `index-*.js`, en `verlof` niet in de warmup. Wat de datalaag pas na een klik nodig heeft laadt ze dan met `import()`: eerst laden, dan pas schrijven. `LoginView` nooit statisch importeren vanuit de schil: toon het via `src/app/AanmeldScherm.tsx`, en laat een afmelding er nooit op wachten.
- **Voorgerenderde schil**: het bootscript in index.html wijzigen = de CSP-hash in vercel.json bijwerken (src/csp.test.ts zegt welke). `buildCommand` blijft expliciet in vercel.json staan.
- **Laden**: nav-items prefetchen hun view bij hover/aanraken (`prefetchView`, NavItem `onPrefetch` + BottomNav); na login warmt App.tsx bij idle dashboard/Mijn dag/rooster + de rol-schermen op; `vite.config.ts` bakt een `<link rel="preconnect">` naar de Supabase-origin in (alleen https, dus niet in e2e/Lighthouse).

## Huisstijl (bindend)
Uitleg: `docs/regels/huisstijl.md`.

- **Logo** uitsluitend via `<BrandLogo tone variant laden>`, sizen op breedte. Niet vervormen, streep niet verplaatsen, geen schaduw, gloed of verloop. Negatief is `#DCDFE2`, geen `#FFFFFF`. De stappen voor een nieuw pakket staan in de uitleg.
- **Iconen, favicon en `public/og-afbeelding.png`** komen uit `node scripts/brand-icons.mjs`, niet met de hand bewerken.
- Warm goud `#E2A323` (tokens `oker-*`, anker op 500); Carbonzwart `#14181B` = logo-inkt en `slate-900` (tekst op licht); VHB Black `#0D0D0F` blijft de basis van dark mode, login, theme-color/manifest en de icoon-tegel (Jarno 30-08: de carbon-variant oogde minder mooi); Graphite `#2C3137`, Light Grey `#F2F3F4`. `amber-*` = semantische waarschuwingskleur (bewust los van brand). Geen rauwe hex, altijd tokens (uitzonderingen: het logo zelf, en de kleuren van de kaart als `--kaart-…` in `src/components/livebussen/kaart.css`).
- **Goud heeft drie taken**: primaire actie (`btn-primary`, één per kop), focus, en "nu/live". Selectie en navigatie zijn neutraal: nav-item, dock-tab en gekozen dag `bg-surface-muted ring-1 ring-hairline`, FilterChip en Switch `bg-keuze-vlak`, Checkbox `bg-keuze`. Nooit `bg-slate-900` of `bg-ink` voor die toestanden, dat gaat mis in dark. Een typedag, notitiestip, logcategorie of telling is informatie en dus neutraal.
- Op goud-vlakken altijd carbon-tekst (`text-slate-950`), nooit wit (contrast ±2:1).
- Manrope (ExtraBold) koppen / Inter body. De oude brandpakketten (`brand/vhb-logo-redesign/` "VHB Schakel", `brand/VHB-huisstijl/`) zijn op 2026-08-30 uit de repo verwijderd (git-historiek heeft ze) — het enige bronpakket is `brand/vhb-final-logo-package/`.
- **Dark mode** flipt vanzelf via omgekeerde kleurenschalen: schrijf geen `dark:`-utilities en geen `.dark`-overrides op utility-klassen. Tekst in een statuskleur ≥ 700, solide knoppen en stippen ≤ 600, witte vlakken `bg-paper/NN` (nooit `bg-white/NN`), altijd-donkere vlakken `bg-ink`. → `offline-en-pwa.md`
- **Hairlines, schaduw en lagen** (de lint bewaakt ze): randen alleen `border-hairline-subtle | border-hairline | border-hairline-strong`, rij-hover `hover:bg-surface-soft-hover`, schaduw `elev-0…4` (geen `shadow-sm…2xl`), duraties `duration-fast/base/slow`, geen `transition-all`. Stapeling uit de z-ladder (`z-sticky` tot `z-skiplink`), geen `z-[N]` of `z-20…50`, en `relative z-10` alleen lokaal. Schil-maten en oppervlakken zijn tokens. Solide knoppen zijn effen, zonder gekleurde gloed.
- **Focus**: geen eigen focus-ringen schrijven, één `:focus-visible` in index.css regelt het. `focus-stil` voor containers die programmatisch focus krijgen, `focus-ring` voor peer en focus-within.
- **Bezige knop en browserdetails**: `bezig` op `Button` of `IconButton` houdt de kleuren van de variant. Een losse `cursor-pointer` is niet nodig, en een losse donkere override op `::-webkit-scrollbar-thumb` werkt niet.

## Design-systeem & schil (sinds next-level, 09-2026)
Uitleg: `docs/regels/design-systeem.md`.

- **Primitieven eerst**: Button, Card, Field, Badge, Table, `Popover`, `AnkerPopover` (menu in een schuivende tabel), `Tabs`, `Sheet`, `SearchField`, `Callout`, `Stat`, `Pressable`, InfoTip. Geen rauwe `<button>` zonder `{/* rauw: reden */}` (`npm run lint:design`). Open/dicht heet overal `open`, nieuwe props in het Nederlands, fouten staan bij het veld en nooit als toast. Een nieuwe laag met Escape zonder `role="dialog"` of `role="menu"` krijgt `data-laag`.
- **Nieuw primitief** = ook een voorbeeld in **/beheer/designsysteem**; het scherm zit in de visuele regressie.
- **Formulieren**: wat opslaat is een `Formulier` met `useVeldfouten()`. Onbewaarde invoer krijgt `useVuil` en `vuil` op de Modal of SlideOver, op desktop `useDetailPoort(vuil)`; wissel nooit automatisch weg van een vuil formulier. Schrijffouten via `meldSchrijffout`, met "Opnieuw proberen" alleen als de actie idempotent is, nooit bij aanmaken. Een revisieconflict herken je met `isRevisieConflict`, nooit aan de status alleen.
- **Statussen**: één woordenschat in `shared/status.ts`, geen nieuwe statusmap in een view. De planner wijst af (Afgewezen), de collega weigert (Geweigerd).
- **Tabellen**: het kader is `TableShell` met `label`. Een rij die iets opent heeft een `CelKnop` én `rijKlik`, geen `<tr onClick>` zonder toetsenbordpad. Bewerkbare autosave-cellen krijgen nooit een tweede lijst naast de tabel: een getypte waarde gaat dan verloren. Een tabel die breder is dan haar kader krijgt geen `sticky`. Vervaldata via `VervalPil`.
- **Typografie-rollen**: tekst krijgt een rol (`text-page-title`, `text-section-title`, `text-body` …). Nieuwe rol in index.css = ook een regel in `TYPOGRAFIE_ROLLEN`. Geen losse `leading-relaxed` of `tracking-tight`, `tabular-nums` nooit op gewone tekst of `<body>`, `font-mono` nooit voor een datum, telling of lopende tekst, nooit CSS `capitalize`.
- **Tekst in beeld**: `tijdvak`, `aantal`, `metEenheid` en `hoofdletter` uit src/lib/format.ts, `citaat()` en `formatTelefoon` uit shared/tekst.ts (nooit het ruwe telefoonnummer), weglating als `…`.
- **Geen em dash als zinsscheiding in UI-tekst, ook niet in toasts, pushes of mails: een komma** (Jarno 06-09, de lint faalt erop). Een losse em dash als leegte-waarde in een cel mag.
- **Datums**: nooit `<input type="date">` of `type="month"` maar `DateInput` en `MaandInput` in een `Field`. In beeld altijd dag/maand/jaar, nooit een rauwe ISO-datum; ISO blijft de opslag- en API-vorm. Tekst, knop en kalender zijn samen één veld: wie eruit gaat of de kalender sluit zonder keuze, bevestigt wat er getypt staat (`useGetypt`). Vandaag = `vandaagBrussel()`, nooit `toISOString().slice(0, 10)`. Server en schema's toetsen een echte kalenderdag (`isoDatum`, `kalenderdag` of `isIsoDag`).
- **Dagadministratie tot en met vandaag**: elke schrijfroute weigert de toekomst (`inToekomst`), gerekend op de Brusselse dag.
- **Korte dag en tijdstip**: `formatShortDay` en `formatTijdstip`, geen `toLocale…String` of `Intl` in het Nederlands. Een waarde die geen weergave is krijgt `// opmaak: <reden>`. `DATUM_NOG_TE_DOEN` mag alleen krimpen.
- **Verwijderen** van één item: meteen doen met een undo-toast (`metOngedaan`), bulk houdt de modal. **Uitzondering 23-09** (Jarno): wat geen veilige herstelweg heeft krijgt een expliciete, server-confirmed `ConfirmationModal` en géén undo.
- **Lege staten** via `EmptyState variant="leeg|klaar|fout"`, personen in lijsten via `<Avatar naam>`. **Wat is nieuw**: na een release één item in src/app/watIsNieuw.ts, de kaart zelf blijft uit (`WAT_IS_NIEUW_TONEN = false`, Jarno).
- **Rijrecept**: een lijst met records is één `LijstKaart` met een `RecordRij` per rij, geen stapel losse kaarten en geen nieuwe rauwe rij. `accent` is een streep, nooit een getint vlak.
- **Toon meer**: een lijst die met de historiek groeit toont tien records en gebruikt `useToonMeer` + `<ToonMeer>`, geen eigen scrollvak en geen harde cap zonder weg naar de rest. Lijsten die actie vragen blijven volledig. Updates sorteren met `nieuwsteUpdateEerst`: hun datum is vrije tekst.
- **Bulk**: elke reeks schrijfacties via `bulkUitvoeren` + `meldBulkResultaat` (src/lib/bulk.ts), geen eigen lussen.
- **Lijsten en vasthoudstand**: `LijstAnimatie`/`LijstRij` voor lijsten die per record schrijven. Een rij blijft alleen staan na een GESLAAGDE beslissing, nooit bij een fout, en tellers en bulk rekenen op `plannerPending`. De focus gaat naar de lijst, nooit naar een beslisknop.
- **Wat een Modal of SlideOver aanneemt hangt aan `open`, nooit aan de animatie**: anders raakt een tweede tik de net besliste aanvraag opnieuw.
- **Beweging**: wat het eerste beeld van een scherm is animeert met CSS, niet met motion. Nieuwe laadgates gaan door `Verwissel`, niet door een kale ternary. `Segmented` voor elke groep die één waarde kiest, `Meter` zonder `width` te animeren.
- **Overgangen en lagen**: timing uit `DUR`/`EASE`/`EASE_SPRING` (src/lib/motion.ts), de achtergrond van een laag met `scrimTransitie(verminderd)`. Een element in de schil dat zelf animeert krijgt een eigen `view-transition-name` en zet zijn animatie uit met `overgangActief()`. `prefers-reduced-motion` = geen overgang.
- **Uitklappen** via `Uitklap`, geen conditionele render met een draaiende chevron.
- **Laadskeletten**: één gedeelde vorm via `skeletVoor` en `SKELET_PER_VIEW`, en `KpiTegelSkelet` voor een `OpsStat`.
- **Compositie**: `PageHeader view="<view>"`, geen handgeschreven eyebrows. In de kop één gouden knop, hoogstens één gewone, de rest in `ActieMenu`, maat `md` en nooit `lg`. `kpi-raster` alleen voor teltegels van de staf, nooit om tegels met `lines` of `balk` (chauffeursdashboard bewust niet, Jarno 19-09). Een lege sectie is één stille regel, geen lege kaart.
- **Desktop ≠ gestapeld mobiel**: lijst+detail (master-detail) op `lg+` via `useMinWidth` (src/lib); mobiel blijft de kaartlijst. Visuele regressie: `VISUEEL_DESKTOP=1 VISUEEL_ALLE_THEMAS=1 AUDIT_OUT=… node scripts/mobile-audit.mjs` + `scripts/screenshot-diff.py`.

### Schil en schermen
Uitleg: `docs/regels/routing-en-schil.md`.

- **Routing**: de URL is de bron, elk scherm staat één keer in `src/app/routes.tsx`. Nieuw scherm = een regel in ROUTES + `View`-type + `src/app/viewLoaders.ts` + `src/app/lazyViews.tsx` + een case in `src/app/SchermInhoud.tsx`, en een `kort` als de naam niet in een tab past.
- **Scherm buiten het menu**: `verborgen: true` en `ouder: '<view>'` in routes.tsx, en altijd een knop op dat ouderscherm (`src/app/verborgenSchermen.test.tsx` bewaakt dat). Enige uitzondering: *Instellingen*, dat opent via het accountmenu.
- **Record-links** via `useRecordLink`: weg, verzonnen en geen toegang tonen allemaal `<RecordOnbekend soort>`, zo lekt er niets. Een chauffeur krijgt nooit het staf-paneel. Record wisselen = altijd replace. Na het inloggen gaat de app alleen naar een pad dat `veiligInternPad` goedkeurt.
- **Nooit importeren tussen twee lui geladen views**: gedeelde stukken horen in `src/components/`.
- **Lagen**: alles boven de pagina is een `useLaag`, zonder eigen `keydown`-Escape. **Scroll-lock**: nooit zelf `overflow` op body of `[data-scroll-root]` zetten maar `vergrendelScroll(eigenaar)`, anders blijft de pagina op slot.
- **Schil-tokens**: `--topbar-h`, `--sticky-top`, `--content-max`. Een breed scherm = `PageShell breed` + `breed: true` in routes.tsx.
- **Zelf-ladende schermen**: `useZelfLadend`, laadfout = `Foutkaart`, versheid = `VersheidRegel`. Geen eigen "Ververs"-knoppen; schrijffouten blijven toasts. Elke waarschuwing krijgt de bijbehorende actie.
- **Terugkeren zonder skelet** (`src/lib/schermGeheugen.ts`): bewerken start nooit vanuit onthouden gegevens, anders zet een opslag de wijziging van een collega terug. Alleen in het geheugen van de pagina, nooit localStorage of Cache Storage, en geen antwoord uit de cache van de service worker.
- **Elke rij opent het juiste record**: "te herverdelen" landt via `herverdeelDoel`. "Stel kandidaten voor" vult alleen lege keuzelijsten en zet nooit zelf iets over. De seconde rem na een ziekmelding (`geremd`) is bewust: "Melding verwijderen" ligt dan op de plek van de vorige knop.
- **Overzicht** (`/overzicht`, een oude link `/vandaag` komt hier ook uit): onbekende dekking is `null`, nooit "alles gedekt".
- **Live voertuigen** (intern `live-bussen`): voorlopig alleen planner en admin, op één plek (`LIVE_BUSSEN_ROLLEN` in `shared/toegang.ts`); voor chauffeurs pas als Jarno het zegt. Nooit een naam in het antwoord, op het scherm of in een logregel: van de planning leest de route alleen de dienstnummers (`getMatrixDagen`), nooit bij wie, en nooit gebruikers of ruilen. De dienst is de ene geplande dienst met deze loop op dit uur, anders geen; de dienstopbouw vult alleen aan en haalt een dienst nooit weg. Nooit ophalen na het antwoord: wie het ophalen start, wacht erop. Niets bewaren, in de logs alleen aantallen. `/api/live-bussen` gaat nooit langs de gedeelde teller. → `live-bussen.md`
- **De kaart van Live voertuigen**: Leaflet alleen via `KaartVak`. De kaartdienst krijgt nooit een bus, dienst of naam, het adres van de tegels staat nooit vast in de code, en de naam van de bron hoort bij de kaart die er staat. → `live-bussen.md`
- **Defecten en keuring bij een bus**: alleen voor planner en admin (`BUS_TECHNIEK_ROLLEN`), ook als *Live voertuigen* later voor meer rollen opengaat, en nooit met wie een defect meldde. Ze komen nooit in `/api/live-bussen`. Hoort er niet precies één voertuig bij een nummer, dan toont het scherm niets (`zekerVoertuig`). De woorden "te laat" en "te vroeg" staan nergens in beeld, wel voor wie het scherm laat voorlezen (Jarno 30-12). → `live-bussen.md`
- **Een venster met velden boven een lijst die stil ververst**: houd alleen bij wat de gebruiker zelf wijzigde, per veld, en toon voor de rest wat de server nu heeft. Een kopie bij het openen zet de wijziging van een collega terug.
- **Werkvoorraad** (`/werkvoorraad`, staf): de volledige werkvoorraad uit `werkvoorraadItems` (src/lib/werkvoorraad.ts), tegels/chips per soort, dringendste eerst; dashboardpaneel en topbar-menu blijven top-N en linken ernaar. Bulk alleen waar geen context nodig is (toestellen goedkeuren).
- **Dag afsluiten en volgende dag**: pas na een GESLAAGDE afsluiting, nooit voorbij vandaag, en niet zolang een autosave loopt of mislukt is (`autosaveOnrustig`).
- **Mijn dag en rooster**: ná de planningshorizon staat er een streepje, nooit "vrij". Een ritblad open je met `openRitblad(datum, dienstnummers)`.
- **Dashboard op maat**: nieuwe tegel = id in de catalogus + entry in de tegel-map van de view. De voorkeuren staan alleen in /api/me, niet in /api/users.
- **Robuustheid**: nieuwe acties van de datalaag gaan door `useStabieleActies`. Online = `useOnline`, geen `navigator.onLine`-checks en geen banner. Views scrollen nooit zelf naar 0 vóór `navigeer`.
- **iPhone Duo**: op elk toestel dat al werkte verandert er niets (Jarno 14-11). Wat alleen voor de Duo is staat achter de schermmaat, nooit achter een vensterbreedte of -hoogte die een ander toestel ook haalt (e2e/duo.spec.ts).
- **iOS-statusbalk**: `black-translucent` + `.statusbalk-strook` (env(safe-area-inset-top)) bovenaan topbar, skeleton en SlideOver; nieuwe schermvullende lagen aan de bovenkant krijgen dezelfde inset (Modal en palette doen dat al). Nooit terug naar `black`: dan schuift de webview na een herlaad soms achter de statusbalk.

### Offline en bijlagen
Uitleg: `docs/regels/offline-en-pwa.md`.

- **Service worker**: wat vanzelf in beeld komt op het startscherm, Mijn dag, Rooster, de bovenbalk of het dashboard, en elk lui scherm dat zonder bereik moet werken, hoort in `PRECACHE_EXTRA_MODULE` (vite.config.ts), bewaakt door `IN_PRECACHE`. De cache-naam krijgt haar stempel per build.
- **Offline (Mijn dag + ritblad)**: cache `vhb-ritbladen`. Vraag `/api/ritblaadje?datum=` op precies het adres van de viewer (`ritbladMetaPad`), anders weet die zonder bereik niet welke PDF bij de dag hoort.
- **Filmnummers**: een leesfout is een 500, nooit een lege lijst (die wist de kopie op elk toestel), en de `PUT` is nooit leeg. Het scherm moet zonder bereik altijd openen. Na een import gaat de lijst via `noteerFilmnummerImport`.
- **Dienst en ritblad**: `DienstBalk` is dé weergave van een dag. Een pdfjs-document laat je los met `laatDocumentLos`, nooit met een losse `loadingTask.destroy()`, en elke nieuwe lading wacht eerst op `wachtOpOpruiming()`. Alleen de controle bij het opladen heeft een eigen worker; de herkenning (`zoekInTeksten`) deelt ze met de viewer.
- **Persoonlijke documenten** (loonbrieven, attesten) blijven nooit op het toestel staan: altijd `bewaren: false`, nooit `bijlageCache`, nooit de URL naar pdfjs. De leesbevestiging vertrekt pas als de PDF in de viewer staat, nooit bij de tik of vanuit het beheer.
- **Bijlagen in de app**: een PDF-weergave leent `PdfLaag` en `PdfBladen`, geen tweede viewer. Een bijlage gaat door `bronVanBijlage`, en `uploadedAt` zet alleen de server. Ander formaat = het versienummer ophogen in bijlageCache.ts én public/sw-bijlagen.js.
- **Bijlagen bij updates en omleidingen** staan in een privé bucket op een vaste sleutel, met een URL die de server ondertekent. Een gewone save laat ze staan en neemt nooit iets van de client over. Elke schrijfactie op een bestand van een omleiding roept `vergeetDiversionBijlageUrls`.
- **Foto bij een defect**: altijd via `/api/defecten/:id/foto`, nooit met een link naar de opslag en nooit in de service worker. De melding vertrekt eerst, de foto apart. Ze hoort niet op *Live voertuigen* en niet in een melding, mail, rapport of afdruk. De getypte tekst die op het toestel blijft staan, gaat weg via `wisPriveCaches`. → ook `docs/regels/api.md`
- **Bestanden herstellen of opruimen**: nooit een pad of URL van de client, en terughangen alleen als `herstelBewezen` het zegt. Kan een bestand van twee records zijn (`mogelijkeEigenaars`), blijf er dan bij twijfel af; een mislukte lezing = de hele bucket die nacht overslaan. Nieuw werk in `/api/cron/backup` komt ná de heartbeat en binnen een budget. De overgangslaag voor oude omleidings-PDF's mag pas weg als de droge run op productie én staging "Stap 2 is veilig" zegt.
- **Voorkeuren**: de pushsoort `systeem` kan nooit uit, en de melding-rij wordt altijd bewaard. Geplande uren in het rooster zijn alleen voor staf, altijd met "geplande uren, geen loonberekening".

### Rapporten
Uitleg: `docs/regels/rapporten.md`.

- **Nieuw rapport = definitie + laadfunctie + test, geen nieuw scherm** (`shared/rapporten/definities/<domein>.ts`, `api/_lib/rapporten/`). Afdrukken via `PrintBlad`/`PrintTabel`, geen PDF op de server, geen handtekeningstrook (Jarno 03-10).
- **Gegevens van een rapport**: medewerkers uit `getRapportMedewerkers()`, nooit `select *`, dus nooit wachtwoord- of auth-velden. `bereik: null` alleen als de tabel zelf leeg is, een laadfout is altijd een `Foutkaart`. Het uitvoeringsmoment van een ruil komt uit de logregels, nooit uit `decidedat`. Ziekte, verlofsaldo en maandoverzicht rekenen met dezelfde kern als hun scherm. Geen kolom Bus en geen rapport per voertuig op de planning (Jarno 21-09).
- **Kolommen**: wat in de totaalrij telt is nooit `verberg` of `onderEerste`, een kolom met `nadruk` nooit `verberg`. Een signaal is nooit kleur alleen en nooit goud.
- **Statistiek van de garage-uren** (Werkprestaties, 30-12): alle sommen komen uit `shared/werkTelling.ts`. Groepeer op id, nooit op naam. Zet nooit twee periodes naast elkaar: een lopend jaar telt tot en met vandaag, en vorig jaar ook. Aan de leesgrens van 5000 werken per jaar hoort een fout, geen half cijfer. Een technieker krijgt alleen eigen uren en namen, in beide jaren.

## Memory
Evoluerende staat & deploy-/OCPI-lessen: auto-memory van dit project (MEMORY.md-index).
