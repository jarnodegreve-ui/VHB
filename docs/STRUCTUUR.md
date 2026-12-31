# Waar wat woont

De kaart van de code na de structurele opsplitsing van december 2026. Lees de rij van een scherm of een adres voor je er iets aan wijzigt. Wat een onderdeel doet en waarom, staat in de uitleg bovenaan het bestand zelf, kort in `CLAUDE.md` en volledig in `docs/regels/`.

## Zo zit het in elkaar

- **Een ingang** is het scherm of het bestand met adressen waar alles begint. De ingang houdt de volgorde, en meestal ook de toestand.
- **De onderdelen** staan in een map met de naam van het onderwerp (schermen), of in bestanden met dezelfde voornaam (server).
- **De volgorde van de hooks in een ingang telt:** hun effecten lopen in die volgorde. Verwissel ze niet.
- **Een deur** is een bestand dat alleen namen doorgeeft. Andere modules en proeven lezen uit de deur, nooit rechtstreeks uit de map erachter. Een bestand in die map leest een buur wel rechtstreeks, en nooit zijn eigen deur: dat geeft een kring. `npm run lint:grenzen` bewaakt dit voor de opslag.
- **Een adres op de server** staat in het bestand van zijn onderwerp, met zijn eigen aanmelding, rol en rem bij het adres zelf.
- **Elke naam die een scherm doorgeeft, weegt mee in de bundel.** Vooral bij schermen die vooraf laden: het rooster, de twee dashboards, Mijn dag en de rolschermen.
- **Wijzigt het doorgeven tussen ingang en onderdeel,** kijk dan eerst naar de proef naast de ingang (`…View.test.tsx`, soms met `Doorgeven`, `Inlezen` of `Kaarten` in de naam).

## Schermen

| Scherm | Ingang | Onderdelen | Let op |
|---|---|---|---|
| Openstaande diensten | `src/views/CoverageView.tsx` | `src/components/dekking/` | Hooks: `useDekkingsInstellingen`, `useAllesToewijzen`, dan het laden van de maand, `useDienstToewijzen`, `useInstellenActies`. Wat iemand in *Instellen* invult, leeft in die hooks en blijft staan als het paneel sluit. `InstellenPaneel.tsx` met zijn delen (`Instellen*.tsx`) is één stuk dat pas bij het openen laadt: neem er elders alleen types uit over. `AllesToewijzenVenster.tsx` reist in dat stuk mee en komt op het scherm via `AllesToewijzenPlek`. `geefDienst.ts` kiest de weg met wat de dekking over de houder zegt (`uitval`): zonder `id` wordt de dienst toegewezen, met `id` zet alleen een admin hem over, en `vast` betekent dat eerst de wissel terug moet. |
| Verlof | `src/views/LeaveManagementView.tsx` | `src/components/verlof/`, `src/components/verlofbeoordeling/` | Hooks: `useVerlofLimieten`, `useVerlofMaand`, `useVerlofAanvraag`, `useVerlofBezetting`, `useVerlofBeslissen`. Het venster en de kalender delen de maand en de periode: zet daar geen eigen toestand in. `VerlofBeoordeling.tsx` is de deur van de beoordeling. |
| Verlofkalender van de staf | `src/views/admin/VerlofKalenderView.tsx` | `src/components/verlof/kalender/` | Drie vormen van dezelfde maand: `KalenderMaand`, `KalenderTabel` en `KalenderLijst`. |
| Ziekte | `src/views/admin/ZiekteView.tsx` | `src/components/ziekte/` | Hooks: `useHerverdelen`, `useZiekMelden`, `useOntbrekendeRegistraties`, `useZiekteDetail`. Een gekozen vervanger blijft staan als het detail sluit. |
| Dienstruil | `src/views/SwapRequestsView.tsx` | `src/components/ruil/` | `useRuilAanvraag` houdt een halve aanvraag vast. `RuilAanvraagVenster` blijft altijd gemonteerd, zodat het uitdooft en de aanvraag blijft staan. |
| Dashboard van de staf | `src/views/PlannerDashboardWidgets.tsx` | `src/components/dashboard/` | `useZiekmelding` hoort in het scherm, vóór het laadskelet. Een nieuwe tegel is een id in `PLANNER_TEGELS` en een ingang in `STRIP_TEGEL` (`StatusStrip.tsx`), een nieuw paneel ook een ingang in `PANEEL`. |
| Dashboard van de chauffeur | `src/views/DashboardView.tsx` | `src/components/dashboard/` | `KomendeDienstenPaneel`, `OmleidingenPaneel` en `RuilWachtPaneel` krijgen alles van het scherm en onthouden zelf niets. |
| Rooster | `src/views/ScheduleView.tsx` | `src/components/rooster/` | De lijst en de maandkalender werken met dezelfde `GroupedShift` uit `roosterDienst.ts`. |
| Maandplanning | `src/views/CapacityView.tsx` | `src/components/maandplanning/` | De stappen staan in `docs/regels/routing-en-schil.md` bij de splitsing van App.tsx. |
| Beheer planning | `src/views/admin/ManageSchedulesView.tsx` | `src/components/planningbeheer/` | `useMatrixImport` houdt de stappen van de Excel-import: het scherm roept hem aan, nooit het venster. `ActievePlanning` en `ImportGeschiedenis` schrijven zelf. `BijDePlanning` opent de drie schermen die niet in het menu staan. |
| Planningsoverzicht | `src/views/admin/PlanningMatrixView.tsx` | `src/components/planningmatrix/` | De stukken (`tekenControlepunten`, `tekenGeuploadeDagen`, `tekenGekozenDag`, `tekenNieuweCodeVenster`) zijn gewone functies zonder hooks. Zo blijft een fout binnen het ene vangnet van het scherm. `useDienstenPerDag` haalt de diensten op die op de ingelezen dagen gelden (`api/_lib/dienstenPerPeriode.ts`): een code wordt nagekeken tegen haar eigen dag, niet tegen vandaag. |
| Dienstoverzicht | `src/views/ServicesView.tsx` | `src/components/dienstoverzicht/` | Alles wat bewaart, gaat door `opslaan` van het scherm en komt zo in de getoonde versie terecht. Hooks: `useDienstregelingen`, `useVersieBeheer`, `useDienstLijst`, `useRecordLink`, `useDienstFormulier`, `useDienstImport`. |
| Ritbladen | `src/views/RitblaadjesView.tsx` | `src/components/RitbladViewer.tsx`, `src/components/RitbladControle.tsx` | De viewer en de controle bij het opladen zoeken met dezelfde stap (`zoekInTeksten` in `src/lib/ritbladPaginas.ts`). De controle laadt pas bij de admin. |
| Dagadministratie | `src/views/admin/DagafsluitingView.tsx` | `src/components/dagafsluiting/` | `Rij.tsx` bewaart elk veld apart met `bewaarVoor` van het scherm, zodat wat nog onderweg is bij een wissel van dag naar zijn eigen dag gaat. Deze uren gaan naar het loon. |
| Looncontrole | `src/views/admin/LooncontroleView.tsx` | `src/components/looncontrole/` | Elke tab laadt haar eigen gegevens en meldt haar versheid met `useVersheidOmhoog`. Deze gegevens gaan naar de loonverwerking. |
| Beheer omleidingen | `src/views/admin/ManageDiversionsView.tsx` | `src/components/omleidingen/` | Het scherm roept `useOmleidingenBeheer` aan, nooit het paneel: de lijst en het paneel lezen dezelfde keuze. |
| Live voertuigen | `src/views/LiveBussenView.tsx` | `src/components/livebussen/` | De kaart (Leaflet, eigen chunk) is `kaart.ts`, geladen door `KaartVak.tsx`; de ondergrond is `kaartLaag.ts`, met het adres en de bronnen in `kaartBron.ts`, het ophalen in `kaartTegels.ts` en wat er getekend wordt in `kaartStijl.ts` (kleuren: `kaart.css`); `nummerPlaats.ts` schikt de nummers. De tegels *Defecten* en *Keuring* zijn `BusTechniek.tsx`, met het laden en de rollen in `src/lib/busTechniek.ts`. Rekenwerk staat in `src/lib/liveBussen.ts`, de grenzen (te laat, verouderd) en welk voertuig bij een nummer hoort in `shared/liveBussen.ts`. Voorlopig alleen admin en planner (Jarno 28-12), voor iedereen pas als hij het zegt. Zie `docs/regels/live-bussen.md`. |
| Voertuigen | `src/views/techniek/VoertuigenView.tsx` | `src/components/voertuigen/` | Het scherm houdt de lijsten en werkt ze bij met wat een venster teruggeeft. |
| Werkprestaties | `src/views/techniek/WerkprestatiesView.tsx` | `src/components/werkprestaties/` | Kiest tussen `Dagboek` en `StafOverzicht`. `StatistiekTab` toont en filtert de telling van `shared/werkTelling.ts`; jaar en keuze staan in `StafOverzicht`, zodat ze blijven bij een wissel van tabblad. |
| Gebruikers | `src/views/admin/ManageUsersView.tsx` | `src/components/gebruikers/` | Roep de hooks altijd aan, ook als hun venster dicht is: de toestand blijft bestaan. |
| Activiteit | `src/views/admin/ActivityLogView.tsx` | `src/components/activiteit/` | Hooks: `useAanwezigheid`, `useActiviteitenlogboek`. Aanwezigheid rekent met de lokale dag, het logboek met de Brusselse. |
| Foutopvolging en systeemstatus | `src/views/admin/DebugView.tsx` | `src/components/systeemstatus/` | Het scherm haalt de systeemstatus op, `FoutenSectie` leest de foutgroepen zelf. |
| Instellingen | `src/views/InstellingenView.tsx` | `src/components/instellingen/`, `src/views/instellingen/` | |
| Designsysteem | `src/views/admin/DesignsysteemView.tsx` | `src/components/designsysteem/` | Elk voorbeeld is een eigen sectie. |

## Server (`api/_lib/`)

| Onderwerp | Ingang | Onderdelen | Let op |
|---|---|---|---|
| Eigen account | `accountRoutes.ts` | `accountProfiel.ts`, `accountSessie.ts`, `accountAgenda.ts`, `accountPush.ts`, `accountMeldingen.ts`, `accountVoorkeuren.ts` | De ingang meldt ze in deze volgorde aan, de voorkeuren als laatste. |
| Gebruikers | `gebruikersRoutes.ts` | `gebruikersUitnodigen.ts`, `gebruikersHerstel.ts`, `gebruikersVervaldata.ts`, `gebruikersBeheer.ts`, `gebruikersUitDienst.ts` | Beheer en uit dienst delen `gebruikersRevisie.ts`. |
| Omleidingen, dienstoverzicht en updates | `communicatieRoutes.ts` | `communicatieOmleidingen.ts`, `dienstoverzicht.ts` (met `dienstenPerPeriode.ts`: welke diensten op welke dag), `communicatieUpdates.ts` | `communicatieBijlagen.ts` is gedeeld. |
| Dienstruilen | `ruilRoutes.ts` | `ruilLopend.ts`, `ruilBewaarChauffeur.ts`, `ruilBewaarRegels.ts`, `ruilBewaarGoedkeuren.ts`, `ruilBewaarRecords.ts`, `ruilBewaarWissels.ts`, `ruilBewaarBerichten.ts`, `ruilBeslissing.ts` | De volgorde telt: alle controles voor de eerste schrijfactie, en per ruil eerst de planning, dan de status, dan het bericht. Beide wegen delen `ruilKeten.ts` (gaf een latere ruil de dienst door?), `ruilBenen.ts` (waar staan de diensten nu?) en `ruilDoorvoer.ts` (doorvoeren en terugdraaien). |
| Verlof en ziekte | `verlofRoutes.ts` | `verlofControle.ts`, `verlofBeslissing.ts`, `verlofLogboek.ts`, `ziekmelding.ts` | Eerst alle controles, dan bewaren, dan het logboek en de berichten. |
| Loon | `loonRoutes.ts` | `loonCodes.ts`, `loonMedewerkers.ts`, `loonDagafsluiting.ts`, `loonExport.ts` | `loonGereedschap.ts` is gedeeld. `src/apiIntegratie/loonOpbouw.test.ts` legt de samenhang vast. |
| Planning | `planningRoutes.ts` | `planningImport.ts`, `importVoorbeeld.ts`, `planningTerugzetten.ts` (*Zet terug*), `planningHeropbouw.ts`, `maandbord.ts` (met `maandoverzicht.ts`), `dienstToewijzen.ts` | Zie `docs/regels/planning.md` bij de import, het voorbeeld en het heropbouwen. |
| Openstaande diensten | `coverageRoutes.ts` | `dekkingsControle.ts`, `dekkingsGaten.ts`, `dekkingsAdvies.ts` | Een lezer van de dekking gaat door `dekkingNamen`, zonder eigen lijstkeuze. Een open dienst toewijzen staat bij de planning. |
| Laadplein | `ocpi.ts` | `ocpiVerbinding.ts`, `ocpiClient.ts`, `ocpiSync.ts`, `ocpiMetingen.ts`, `ocpiVerbruik.ts`, `ocpiRapporten.ts`, `ocpiDashboard.ts` | De ingang meldt de rapporten en het dashboard als laatste aan, in die volgorde. |
| Live voertuigen | `liveBussenRoutes.ts` | `liveBussen/`: `stand.ts`, `feed.ts`, `dienst.ts`, `bronnen.ts` | Alleen voor `LIVE_BUSSEN_ROLLEN` (`shared/toegang.ts`). `stand.ts` bouwt het antwoord veld per veld, zonder namen. `bronnen.ts` leest van de planning alleen de dienstnummers, nooit een naam. `dienst.ts` kiest de dienst: liever geen dan een foute. |
| Automatische taken en back-up | `cronRoutes.ts` | `cron/`: `handmatigeBackup.ts`, `nachtelijkeBackup.ts`, `herstelproef.ts`, `roosterMeldingen.ts`, `dagoverzicht.ts`, `herstellen.ts` | De handmatige en de nachtelijke back-up delen `backupInhoud.ts`. Wat er per tabel meegaat staat in `backupLijst.ts` (een nieuwe tabel krijgt daar een regel), de lezers in `opslag/backupLezers.ts`. `cronRoutes.ts` geeft `buildBackupPayload` en `overzichtVerzending` door. |

**Deuren op de server:** `storage.ts` (alles uit `opslag/`), daarbinnen `opslag/planning.ts`, `opslag/ruilen.ts` en `opslag/activiteit.ts` met elk een map van dezelfde naam, `helpers.ts` (`helpers/`) en `meldingTeksten.ts` (`meldingteksten/`). Een nieuwe functie van de opslag komt in het bestand van haar onderwerp en krijgt een regel in de deur en in `storage.ts`.
