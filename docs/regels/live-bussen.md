# Live voertuigen

Het scherm *Live voertuigen* (`/live-voertuigen`, 28-12-2026): waar de eigen bussen nu rijden, met de dienst en de loop.

**Voorlopig alleen voor planner en admin** (Jarno 28-12), voor iedereen pas als hij het zegt. De rollen staan op één plek, `LIVE_BUSSEN_ROLLEN` in `shared/toegang.ts`: het menu, het adres en de server lezen die. De server is de poort: een chauffeur of technieker krijgt een 403 vóór er iets gelezen of bij De Lijn gevraagd wordt. Een scherm dat nog openstaat als iemand het niet meer mag, blijft rustig: geen afmelding, geen reeks meldingen, en na vijf minuten "Geen gegevens van De Lijn". Gaat het open voor iedereen, pas dan ook `toegangPerAdres.test.ts`, `liveVoertuigenRoute.test.ts` en de rolproeven in `e2e/live-bussen.spec.ts` aan: die noemen de rollen bewust voluit.

Zo heet het scherm voor wie het gebruikt (keuze Jarno 28-12). In de code heet het `live-bussen`: de view, `GET /api/live-bussen` en de bestanden.

De korte regels staan in `CLAUDE.md`. Dit is de volledige uitleg erbij, met de reden. Verandert een afspraak, werk dan allebei bij.

## Inhoud

- [Wat je ziet, en wat nooit](#wat-je-ziet-en-wat-nooit)
- [Welke bus is van ons](#welke-bus-is-van-ons)
- [De dienst: liever geen dan een foute](#de-dienst-liever-geen-dan-een-foute)
- [Ophalen bij De Lijn](#ophalen-bij-de-lijn)
- [Uren en leeftijden](#uren-en-leeftijden)
- [Het scherm](#het-scherm)
- [De kaart](#de-kaart)

## Wat je ziet, en wat nooit

- **Nooit een naam** (Jarno 28-12). Niet op het scherm en niet in het antwoord van de server, ook niet nu alleen planner en admin het zien: het scherm is bedoeld voor iedereen. Dienst en loop mogen wel. `naarLiveBus` (`api/_lib/liveBussen/stand.ts`) bouwt elke bus veld per veld op, nooit met een spread van een record. De server leest wel welke diensten er gepland staan, nooit bij wie. `src/apiIntegratie/liveBussen.test.ts` legt de volledige lijst van velden vast, en `liveBussenOudePlaatsen.test.ts` ernaast die met alleen oude plaatsen: komt er een veld bij, dan moeten die proeven mee veranderen.
- **Jouw dienst** staat bovenaan. De server weet dat niet: het toestel vergelijkt met het eigen rooster dat er al staat (`eigenRit` in `src/lib/liveBussen.ts`), op de dienstdag van de rit.
- **Er wordt niets bewaard.** Geen tabel, geen gedeelde store, geen logregel met een bus of een plaats, niets op het toestel. De service worker laat `/api/live-bussen` altijd door naar het netwerk.
- De bron is De Lijn, en dat staat er ook. Het scherm doet nooit alsof het van De Lijn zelf is.

## Welke bus is van ons

De feed bevat elke bus van Vlaanderen. `eigenBussen` (`api/_lib/liveBussen/feed.ts`) houdt er twee soorten over en gooit de rest meteen weg:

1. het busnummer staat in *Voertuigen*, als bus en niet uit dienst;
2. of de ritcode draagt onze code (`EIGEN_CODE`). Zo valt een reservebus die nog niet in *Voertuigen* staat niet weg.

Een busnummer vergelijken we op de cijfers alleen (`busCijfers`), want in *Voertuigen* staat er soms een spatie in. Op het scherm staat altijd het volledige nummer zonder spatie, op de kaart en in de lijst hetzelfde.

Een eigen bus die een rit van een ander rijdt, staat er zonder loop en zonder dienst.

## De dienst: liever geen dan een foute

De ritcode van De Lijn bevat de loop en het ritnummer. Een loopnummer alleen zegt niets: hetzelfde nummer hoort op een schooldag bij een andere dienst dan in de vakantie, en staat in het dienstoverzicht in de voormiddag soms bij een andere dienst dan in de namiddag. Loop en dagtype samen is ook niet genoeg: op een dag met een vervangdienst of een andere dagsoort dan voorspeld geeft dat een fout nummer. `koppel` (`api/_lib/liveBussen/dienst.ts`) kijkt daarom naar wat er die dag gepland staat.

### De planning noemt diensten voor die dag (Jarno 28-12)

1. De server leest van de planningsmatrix de datum, het dagtype en **alleen de dienstnummers**. `getMatrixDagen` geeft nooit een naam terug, ook niet aan de rest van de server: `matrixDagZonderNamen` laat van de cellen alleen door wat er als een dienstnummer uitziet. De tekst van kolom B gaat wel mee, want die zegt het dagtype; ze komt niet in het antwoord en niet in een logregel. Nummers die het dienstoverzicht van die dag niet kent, tellen niet.
2. De dienst is de ene geplande dienst met een deel met deze loop waarin het geplande uur valt, op de tijden van dat dagtype (`tijdenOpDag`). Geen of twee: geen dienst. Staat een dienst open, dan komt er dus geen andere in de plaats. Ook op de minuut waarop een geplande en een niet-geplande dienst elkaar op een loop aflossen staat er geen: dan kan het de open dienst zijn.
3. **De dienstopbouw haalt een dienst nooit weg.** Ze vult alleen van, naar en de volgende rit aan. Een bestand van een vorige dienstregeling mag geen enkele dienst doen verdwijnen, en zonder bestand staan alle diensten er ook.
4. De ritten zoeken we op het dienstnummer en niet op het dagtype: op een examendag rijden er ook diensten van een andere dagsoort. Staat een dienst in de dienstopbouw onder meer dan één dagtype, dan telt dat van de dag zelf, en anders alleen wat overal gelijk is. Een rit telt alleen als ze volledig in de uren van haar dienst past.
5. Kennen we de dienst niet, dan is de loop de titel van de rij ("Loop 9901", met "dienst onbekend" ernaast).
6. **Een bus die stilstaat tussen twee ritten** (Jarno 28-12): De Lijn geeft dan wel de rit en de loop, maar geen uren. Dan telt het uur van nu, met dezelfde regel als hierboven (`dienstOpNu`), en alleen als er die dag juist één geplande dienst met deze loop is, in welk deel ook. Hetzelfde geldt als er om een andere reden geen bruikbaar uur is, bijvoorbeeld omdat haar rit geschrapt is. Ze krijgt alleen de dienst, nooit van, naar, een volgende of een laatste rit, ook niet met een dienstopbouw: we weten niet of ze voor of na een rit staat. Rijdt er een andere bus op haar loop, dan krijgt ze geen dienst, ook als die andere er zelf geen heeft. Hetzelfde geldt als De Lijn de uren van haar rit alleen op naam van een andere bus geeft (`vanAndere` in `feed.ts`): dan rijdt die haar rit, ook als ze zelf geen plaats doorgeeft. Dat kijken we alleen na voor haar eigen rit, niet voor een andere rit van die loop. Lukt het niet, dan zegt de telling "geen uur". Bekende grens, door Jarno aanvaard: een geparkeerde bus die nog aangemeld staat, toont de dienst van haar loop tot het einde van dat deel, zolang De Lijn de bus die hem echt rijdt niet doorgeeft. Volgt uit dezelfde regel: rijdt die loop later die dag nog een deel van dezelfde dienst, dan staat hij er dan opnieuw.

Nagerekend op de echte planning van 28 september tot en met 31 januari: nooit twee geplande diensten op dezelfde loop en hetzelfde uur, en nooit een foute dienst, ook niet als er telkens één openstaat, en ook niet op het uur van nu bij een bus zonder uren. Dat is de planning tegenover het dienstoverzicht: rijdt er een andere dienst dan gepland, dan ziet deze code dat niet. In die planning gaat een loop op één dag nooit van de ene dienst naar de andere. Wat er bij zo'n wissel hoort te staan, bewijzen dus alleen de proeven.

### De planning noemt er geen

Dan geldt de voorzichtige regel, met de dekking en de dienstopbouw als bronnen:

1. De kandidaten zijn alle diensten met een deel met deze loop, waarin het geplande uur valt.
2. Weet de dekking welke diensten die dag rijden (`dekkingDagtypeVanDag`), dan vallen de andere weg. Er moet er precies één overblijven.
3. Kent de dienstopbouw de loop, dan moet ze voor deze rit op dit uur dezelfde dienst noemen, en maar één. Kent ze de loop niet, dan telt een dienst alleen als hij de enige kandidaat is én de dekking hem verwacht. Zegt de dekking niets, dan komt er zonder dienstopbouw geen dienst.
4. Van, naar en de volgende rit staan er alleen als de dienstopbouw en het dienstoverzicht het eens zijn over de dienst, de loop, de rit en het uur.

**Precies één kandidaat is dus niet genoeg.** Nagerekend op een volledige dienstregeling gaf die eenvoudige regel op bijna elk dagtype diensten die niet klopten, telkens omdat de juiste dienst net buiten de lijst viel.

**De dekking kiest nooit alleen tussen twee diensten.** Sommige ritten staan onder twee of drie dienstnummers: dezelfde dienst met een extra rit draagt een eigen nummer. De dekking is hier maar een voorspelde lijst. Zo'n rit toont daarom geen dienst, wel haar loop, van en naar. Noemt het dagtype zelf één dienst voor de rit, dan telt een ander nummer op het basisdagtype niet mee.

Een loop die het dagtype zelf kent, wordt nooit in het gewone dagtype gezocht: daar hoort hetzelfde nummer bij een andere dienst.

### Altijd

- Het dagtype komt alleen uit de planningsmatrix of de dagtypekalender, nooit uit een gok op de weekdag. Spreken de rijen van de matrix elkaar tegen, of staat er in kolom B een tekst die geen code is en geen lijst van de dekking, dan is er die dag geen enkele dienst, ook niet als er diensten gepland staan: van het dagtype hangt af welke uren gelden.
- **Klopt de planning zelf niet, dan kan er toch een foute dienst staan.** Dat ziet deze code niet. Een wijziging in de planning komt binnen vijf minuten door.
- De volgende rit staat er alleen als we zeker weten dat ze rijdt. Is ze door De Lijn geschrapt, kan er een open dienst tussen zitten, of staat er een rit tussen waarvoor de dienstopbouw geen loopnummer heeft, dan staat er niets, ook geen latere rit. Een niet-geplande dienst telt als mogelijk open (`onbekend` in `DagStand`) op elk uur dat geen geplande dienst zijn loop rijdt, tenzij de dienstopbouw zegt dat hij er die dag niet hoort. Dat zegt ze pas als alle geplande diensten in haar lijst van die dagsoort staan en ze van elk deel van die dienst een rit kent, op die loop en in die uren. Staat de dienst alleen onder een andere dagsoort en verwacht de dekking hem vandaag toch, dan telt hij ook als mogelijk open. Rijdt er een dienst van een andere dagsoort die in geen enkele bron van die dag staat, dan ziet deze code dat niet. Op een examendag rijden er ook gewone diensten, dus daar staat er minder vaak een laatste rit.
- "Laatste rit van deze loop" staat er alleen als er volgens die bronnen zeker geen meer volgt (`laatsteRit`).
- **Een bus kan lang na haar laatste rit aangemeld blijven.** Is de rit gedaan, dan stopt de dienst op het einde van zijn deel. Een kwartier na de rit, en na het uur waarop de volgende had moeten vertrekken, vallen ook van, naar en de volgende rit weg (`RIT_OUD_MIN`). De loop blijft staan, want die zegt De Lijn. Op een dag met een planning blijft ook de dienst staan tot het einde van zijn deel, want zonder dienstopbouw weten we niet welke rit er nog volgt. Rijdt intussen een andere bus die dienst, dan krijgt die hem zodra de eerste klaar is, haar geplande einde een kwartier voorbij is en ze geen rit meer toont. Tot dan krijgt geen van beide hem.
- Staat dezelfde dienst bij twee bussen (een wissel van bus, of een bus die nog maar net klaar is met haar vorige rit), dan krijgt geen van beide hem. Rijden twee bussen dezelfde loop, dan staat er bij geen van beide een volgende of een laatste rit: we weten niet welke van de twee verder rijdt. Een bus die lang klaar is, of waarvan De Lijn geen uren geeft, telt daarbij niet mee: rijdt een andere bus de dienst, dan houdt die hem. Staan er twee zulke bussen op dezelfde dienst, dan krijgt geen van beide hem. Meldt De Lijn één bus op hetzelfde moment op twee ritten, dan staat ze er zonder rit.
- **Zien waarom er geen dienst staat:** hoogstens één keer per kwartier, en alleen als er iemand kijkt, schrijft de server een regel met aantallen (`Live voertuigen: 9 bussen, 8 met een leesbare rit, …`). `koppel` geeft daarvoor een reden mee (`waarom`), bijvoorbeeld "niet in de planning" als de dienst openstaat. Die reden staat niet in het antwoord, en in de regel staat nooit een busnummer, een loop, een dienst, een plaats of een naam.
- Mislukt het lezen van de diensten, dan staan de bussen er zonder dienst, ook als het alleen de dienstopbouw is die niet te lezen was. De fout blijft niet in het geheugen: de volgende keer ophalen leest opnieuw.

**Bij een nieuwe dienstregeling:** de planning en het dienstoverzicht wisselen vanzelf op hun datum, dus op een dag met een planning blijven de diensten kloppen. De dienstopbouw is versieloos. Staat ze nog op de oude, dan verdwijnen van, naar en de volgende rit bij elke rit die niet meer in de uren van haar dienst past. Dat vangt veel, niet alles. Zolang het oude bestand actief is, kan er bij een rit die wel nog past iets ouds staan:

- een andere bestemming, als dienst, loop en ritnummer gelijk bleven en de oude en de nieuwe uren elkaar overlappen;
- een volgende rit op haar oude uur, of een volgende of laatste rit terwijl er een nieuwe rit bijkwam.

Laat na een wissel dus geen oud bestand actief staan. Zonder bestand staan de geplande diensten er ook, alleen zonder van en naar.

## Ophalen bij De Lijn

- De sleutel staat in `DELIJN_REALTIME_KEY`, alleen op de server. Zonder sleutel zegt het scherm "Nog niet gekoppeld". De sleutel gaat mee in een kop, nooit in de URL, en een logregel draagt alleen de status of de soort fout, nooit de tekst van de fout.
- **Alleen als iemand kijkt.** Geen cron. Eén verzoek tegelijk per functie, hoogstens om de 15 seconden, met een limiet van 8 seconden. Bewust korter dan de 20 seconden van het scherm: bij gelijke tijden krijgt wie alleen kijkt om de andere keer dezelfde stand.
- **Het verzoek dat ophaalt, wacht tot het er is.** Antwoord nooit eerst om daarna op de achtergrond verder te halen: na het antwoord kan de functie stilvallen, en dan komt de stand nooit binnen. Wie intussen kijkt krijgt de stand die er is, als ze jonger is dan een minuut of als de vorige poging mislukte. Het scherm vraagt op de achtergrond, dus niemand ziet dat wachten.
- Een lezing uit de database krijgt 3 seconden (`LEES_LIMIET_MS`). Lukt het niet, dan gaan de bussen door zonder dienst. Na 15 seconden wacht niemand nog op een poging: de volgende lezer begint een nieuwe. Komt de oude alsnog binnen, dan telt ze alleen als ze niet ouder is dan wat er staat. Hetzelfde geldt voor een lezing uit de database.
- De `[traag]`-regel begint voor deze route pas boven 10 seconden (`EIGEN_DREMPEL` in `api/_lib/serverTiming.ts`): wachten op De Lijn is geen trage server.
- **Dit adres telt niet in de gedeelde teller** (`ALLEEN_GEHEUGEN` in `api/_lib/rateLimit.ts`), wel in die van de server zelf, met dezelfde grenzen. Elk verzoek kost daar vijf opdrachten, en dit scherm vraagt drie keer per minuut: één scherm dat elke werkdag openstaat zou het hele portaal over de gratis grens duwen. Alleen precies dit pad: elke andere schrijfwijze telt gewoon mee.
- **Een veld dat niet kan, raakt alleen die ene bus.** Een onmogelijk uur, een vertraging van dagen of een dienstdag die niet bestaat telt als ontbrekend (`feed.ts`). Zonder die grens viel het hele scherm weg.
- Lukt het niet, dan blijft de laatste stand vijf minuten staan, met haar uur. Daarna toont het scherm liever niets.
- Het antwoord is altijd 200 met een `staat`: een storing bij De Lijn is geen fout van het portaal en hoort niet in de foutgroepen.

## Uren en leeftijden

De grenzen staan op één plek, `shared/liveBussen.ts`: te laat vanaf 5 minuten, te vroeg vanaf 2, een plaats is oud na 3 minuten en weg na 15, een stand is oud na 1 minuut en weg na 5.

- Reken nooit met de klok van het toestel alleen: een telefoon die voorloopt zou elke bus als verouderd tonen. Het antwoord draagt het uur van de server (`nu`), het scherm telt daar alleen de verstreken tijd bij.
- Een rit na middernacht hoort bij de dienstdag van gisteren. `klokMinuutOpDag` (`shared/uurwissel.ts`) telt door voorbij 24:00.
- Er kunnen twee functies antwoorden, elk met een eigen stand. `nieuwsteStand` laat een oudere nooit een nieuwere vervangen, anders springen de bussen terug.

## Het scherm

- Verversen gaat via `startRustigePoll` om de 20 seconden, en nooit in een verborgen tabblad. Kijken naar dit scherm telt dus niet anders mee in *Tijd op portaal* dan kijken naar elk ander scherm.
- De lijst draagt alle informatie, in twee stappen (keuze van Jarno, 30-12). **Dicht** staat er het busnummer, de dienst als titel met de loop ernaast, en de stand (op tijd, +6 min, vertrekt 16:58). Daaronder alleen wat opvalt: "jouw dienst" of "jouw loop", en hoe oud een oude plaats is. **De rit staat er pas na een tik**: van en naar, en wat erna komt. Zet die niet terug op de dichte rij.
- Wat we niet zeker weten staat er in woorden, nooit als een gok: "Loop 9901" met "dienst onbekend", "Dienst onbekend" als ook de loop ontbreekt, en "Geen rit" voor een bus zonder rit.
- Volgorde: jouw dienst, jouw loop, te laat, dan op loop. Een bus zonder loop staat achteraan.
- **Een dichte rij blijft één regel, met speling.** De letters zijn niet op elk toestel even breed: op Linux ongeveer 5 % breder dan op een Mac of een iPhone. Paste het op een Mac net, dan sprong de loop daar naar een tweede regel. Daarom staat er geen grijs puntje voor "vertrekt 16:58" (grijs zegt niets), en slagen de proeven ook met letters die 5 % breder zijn (op een computer met een schuifbalk in de lijst erbij) en op een toestel van 375 breed. Komt er iets bij in die rij, dan moeten die proeven groen blijven.
- **Op een telefoon en een tablet krijgt de kaart de ruimte** (vraag van Jarno, 30-12). Ze is drie vijfde van wat er tussen de bovenbalk en de onderbalk te zien is (`KAART_HOOGTE` in `LiveBussenView.tsx`) en de rijen zijn er lager, met een tikvlak van minstens 44 en letters van minstens 12. Zonder schuiven staan er op 390 x 844 nog minstens twee rijen onder, op 375 x 667 minstens één. Liggend blijft er altijd een strook onder of naast de kaart om de pagina te schuiven: een veeg op de kaart zelf verschuift de kaart. Wie een bus op de kaart kiest ziet daaronder het begin van haar rij; de pagina schuift dan niet vanzelf, zodat de kaart blijft staan. Vanaf `lg` verandert dit niets.
- **De woorden "te laat" en "te vroeg" staan nergens in beeld** (keuze van Jarno, 30-12: de tijd is genoeg). Bij een bus staat alleen "+6 min" of "−3 min", met haar kleur, en bovenaan alleen hoeveel er onderweg zijn. "op tijd" en "vertrekt 16:58" blijven. Wie het scherm laat voorlezen hoort de woorden wel (`sr-only` in `BusRij.tsx`, `busNaam`): die ziet de kleur niet.
- Onder de lijst staan geen voertuigen zonder plaats (keuze van Jarno, 28-12). Is een plaats ouder dan een kwartier, dan verdwijnt de bus van de lijst en van de kaart, en komt ze nergens anders terug.
- **Alleen oude plaatsen is iets anders dan geen bus.** Staat er geen enkele bus van ons in de lijst van De Lijn, dan rijdt er niets: "Er rijdt nu geen bus" (bewuste keuze). Geeft De Lijn er wel door, maar is elke plaats ouder dan een kwartier, dan weten we het niet: er staat "Geen recente posities" met het moment van de jongste (`laatstGemeten`, hoogstens een jaar terug), zonder busnummer en zonder "0 onderweg".
- Een tik op een rij brengt altijd de kaart naar die bus, ook een tweede keer. Een bus die op de kaart gekozen is staat op een telefoon bovenaan de lijst (vlak onder de kaart); op een computer schuift de lijst naar haar rij en blijft de volgorde staan.

### Op een computer ligt de lijst op de kaart

Vanaf `lg` vult de kaart de breedte en de hoogte van het venster, en ligt de lijst er rechts op (Jarno 30-12). Op een telefoon en een tablet staat ze eronder, zoals altijd.

- *Verberg lijst* en *Toon lijst* is één knop die van naam wisselt, zodat de focus erop blijft staan. De keuze blijft op dat toestel (`vhb-live-lijst` in localStorage, zonder iets van de persoon). Kan het toestel niets bewaren, dan werkt de knop gewoon.
- **Een bus kiezen op de kaart terwijl de lijst dicht is, opent de lijst op die bus**: anders zijn haar gegevens nergens te lezen. Dat telt niet als keuze, een volgende keer is de lijst weer dicht.
- De lijst schuift in haar eigen vak (`data-live-lijst`), de pagina zelf niet. Wat over "de pagina schuift mee" staat, geldt op een computer dus voor dat vak (`schuifVak` in `LiveBussenView.tsx`).
- De volgorde met Tab is die van de pagina: de bussen op de kaart, haar knoppen, de bron, *Verberg lijst*, de rijen. Een dichte lijst staat niet in de pagina, dus ook niet voor wie ze laat voorlezen.

### Een aangeklikte bus staat open

De gekozen bus toont onder haar rij wat we nog over haar weten (Jarno 28-12). **Open is hetzelfde als gekozen**: er is geen tweede toestand, dus hoogstens één bus staat open. Wat we niet weten staat er niet, ook geen lege regel.

Bovenaan staat de rit (van en naar) met daaronder "daarna 17:25 naar …" of "laatste rit van deze loop". Daaronder deze gegevens (`busGegevens` in `src/lib/liveBussen.ts`):

| Regel | Waar het vandaan komt |
|---|---|
| Ritnummer | de ritcode van De Lijn, alleen op een rit van ons. Blijft de bus na haar rit aangemeld, dan blijft het staan, net als de loop |
| Lijn | de dienstopbouw, van de rit die daar gevonden is. **Nooit afgeleid uit de ritcode**: dat klopt niet voor elke lijn |
| Deze rit | vertrek en aankomst van die rit |
| Dienst rijdt | elk deel van de dienst met deze loop op die dag. Valt de dienst weg, dan vallen haar uren mee weg |
| Voertuig | *Voertuigen*: het merk, of zonder merk het type, met de aandrijving |
| Plaats van | wanneer de bus haar plaats doorgaf, met seconden, in Belgische tijd |

- **Van een voertuig gaat er verder niets mee**: geen nummerplaat, geen chassisnummer, geen opmerking (`voertuigTekst` in `bronnen.ts`). Dragen twee voertuigen dezelfde cijfers, ook als er een uit dienst is, dan staat er geen: we weten niet welk van de twee er rijdt.
- **De lijn kiest nooit mee.** Ze telt niet als twee ritten of twee lijsten met elkaar vergeleken worden. Noemt de dienstopbouw twee lijnen voor dezelfde rit, dan valt alleen de lijn weg en blijven de dienst, van en naar staan.
- **De velden mogen ontbreken** (`rit`, `lijn`, `dienstUren`, `voertuig` in `shared/liveBussen.ts`): tijdens een uitrol krijgt een nieuw scherm soms nog een antwoord van de vorige server.
- **De aangetikte rij blijft onder de vinger.** Klapt er hogerop een andere dicht, dan schuift de pagina even ver mee. Dat doet het scherm zelf, want Safari doet het niet. Past de open rij niet in beeld, dan schuift ze net ver genoeg op. Is het venster te laag voor de hele rij, dan staat ze vanaf haar begin. Daarom klapt ze zonder beweging in de hoogte open: haar plaats moet in dezelfde tik al kloppen.
- **Ook bij een verversing blijft de open rij staan waar je ze leest** (`metRijVast` in `LiveBussenView.tsx`). Wordt een bus te laat of weer op tijd, dan verandert haar plaats in de lijst; de pagina schuift dan even ver mee, zover ze kan. Is op een telefoon de kaart in beeld, dan schuift er niets.
- **Op een telefoon blijft de pagina bij de rij.** Vroeger schoof ze bij elke tik naar de kaart, en dan stond wat openklapt meestal buiten beeld. In de open rij staat daarom de knop *Toon op de kaart*; een tweede tik op dezelfde rij doet hetzelfde. Kon de kaart niet laden, dan brengt de knop naar het vak dat dat zegt. Op een computer staat de kaart ernaast en is er geen knop. Sluiten gaat op de kaart, met een tweede tik op de bus of een tik ernaast, of door een andere bus te kiezen.

### Defecten en keuring

Onder de gegevens van de open bus staan twee tegels: *Defecten* ("2 open" of "Geen") en *Keuring* ("vervalt za 9 jan", "vervallen sinds …", "In orde" of "geen datum"). De lijst met defecten komt pas na een tik op de tegel (Jarno 30-12): omschrijving, soort, de dag van de melding (met het jaar erbij als dat niet dit jaar is), en een weg naar de fiche van het voertuig.

- **Alleen admin en planner**, met een eigen lijst (`BUS_TECHNIEK_ROLLEN` in `src/lib/busTechniek.ts`), apart van wie het scherm ziet. Gaat het scherm later open voor de chauffeurs, dan staan de tegels er bij hen niet en vertrekt er geen enkele vraag. "Ook technieker" telt hier niet.
- **Nooit wie het defect meldde**, en geen nummerplaat. De routes geven dat aan planner en admin wel mee; `busTechniek.ts` neemt veld per veld over wat het scherm nodig heeft en laat de rest vallen. Een nieuw veld komt er dus alleen met opzet bij.
- **Nooit in `/api/live-bussen`.** Dat antwoord is voor iedereen die het scherm ziet hetzelfde. De tegels laden uit `/api/vehicles`, `/api/vehicle-expiries` en `/api/defecten`, op het moment dat iemand een bus openklapt.
- **Het voertuig wordt gezocht zoals de server dat doet**, met dezelfde functie (`zekerVoertuig` in `shared/liveBussen.ts`): alleen als er in de hele lijst, ook uit dienst, maar één voertuig met die cijfers is. Anders staan er geen tegels, want de defecten van een andere bus tonen is erger dan niets tonen.
- **Zuinig**: een antwoord geldt vijf minuten (`TECHNIEK_VERS_MS`), de verversing van 20 seconden vraagt niets. Een bus die open blijft staan toont dus wat er was bij het openklappen. Alleen als het bereik weg was en terugkomt, wordt er na die vijf minuten opnieuw gevraagd. Het geheugen is van het scherm en verdwijnt ermee.
- **Een laadfout zegt dat**, met *Opnieuw*. Er staat dan nooit "Geen", "In orde" of "geen datum", ook niet van een vorige lezing, en zolang het laadt ook niet.
- De keuring volgt de termijnen van *Voertuigen* en *Vervaldata* (`vervalToon`): tot 90 dagen vooraf staat de dag er, vanaf 30 dagen in amber, daarna rood. Langer dan 90 dagen is "In orde".

## De kaart

- **De kaart is extra, de lijst is volledig.** Laadt de kaart niet, dan zegt haar vak dat en werkt de lijst verder. Ze heeft met `metRetry` een eigen rem en herlaadt het portaal nooit.
- **Leaflet zit in een eigen stuk** (`src/components/livebussen/kaart.ts`) dat alleen `KaartVak` laadt, met een `import()`. Importeer het nergens anders: `scripts/check-bundle-size.mjs` faalt als het in de startbundel komt (`BUITEN_STARTBUNDEL`). Geen React-laag erbovenop en geen WebGL.
- **De ondergrond is een kaart in onze eigen kleuren** (Jarno 28-12: duidelijk en met kleur). OpenFreeMap levert de gegevens als vectortegels, `protomaps-leaflet` tekent ze bovenop Leaflet. Wat er vanaf welke zoomstap staat zit in `kaartStijl.ts`, de kleuren staan in `kaart.css` als `--kaart-…`, licht en donker (een test vergelijkt ze). Plaatsnamen staan er eerst in het Nederlands.
- **Het adres van de tegels staat nooit vast in de code.** Er zit een versie in die elke week verandert, dus de kaart vraagt het telkens eerst aan `https://tiles.openfreemap.org/planet`. Een adres van een andere site telt als mislukt.
- **Komt het adres niet, of mislukt het hele eerste beeld, dan komt één keer de uitwijkkaart**: de gewone tegels van OpenStreetMap (`kaartTegels.ts` telt mee, want de tekenaar zwijgt over een tegel die mislukt). Geen antwoord na zes seconden, een antwoord dat halverwege stilvalt en een webpagina in de plaats van een tegel tellen ook als mislukt. Is er al een tegel gelukt, dan wisselt de kaart niet meer: valt het bereik even weg, dan blijft dat stuk effen tot iemand de kaart verschuift. Dan vraagt ze alleen opnieuw wat ontbreekt. De bussen staan er in elk geval.
- **Drie dingen doet de tekenaar niet zelf, `kaartLaag.ts` vult ze aan.** Een vak dat nog laadt op een andere zoomstap ruimt hij niet op (na open- en dichtknijpen bleef het dan leeg), een mislukte tegel vraagt hij niet opnieuw, en hij onthoudt de namen van zestien stukken kaart, te weinig voor een groot scherm. Elk van de drie heeft een proef in `e2e/live-bussen.spec.ts`: draai die na een nieuwe versie van `protomaps-leaflet`.
- **De namen van de bronnen horen bij de kaart die er echt staat** (`KAART_BRONNEN` in `kaartBron.ts`) en zijn altijd zichtbaar met hun link: dat is de voorwaarde om de kaart te gebruiken. Voor de kaart in kleur zijn dat "© OpenMapTiles" en "© OpenStreetMap-bijdragers", voor de uitwijkkaart alleen de tweede. Past dat niet op één regel, dan komt er een tweede: op 320 en 1024 breed scheelt het met ons lettertype maar enkele pixels, en op een ander toestel valt een letter breder. De nummers van de bussen wijken ook dan voor dat vak.
- Geen tegels vooraf ophalen of opslaan, geen tussenserver van ons, en de `Referrer-Policy` in `vercel.json` blijft zo dat ze zien van welke site de vraag komt. Een ander adres = ook `connect-src` (kleur) of `img-src` (uitwijk) in `vercel.json` (`src/csp.test.ts` vergelijkt ze). De tekenaar heeft geen worker en geen script van elders nodig. De service worker laat de kaart ongemoeid.
- Een kaartdienst ziet dus het internetadres van wie kijkt en welk stuk kaart, nooit een bus, een dienst of wie het is.
- De kleuren zitten in het getekende beeld: bij een ander thema tekent `kaartLaag.ts` opnieuw. Het eerste beeld wacht hoogstens anderhalve seconde op onze lettertypes.
- **De kaart is scherp op een gewoon pc-scherm** (Jarno 29-12), en daar zijn twee dingen voor nodig. Ze wordt altijd dubbel getekend, ook op een scherm met één beeldpunt per punt, en nooit meer dan dat: scherper ziet niemand, en het kost geheugen. En met een muis of een trackpad (`pointer: fine`) staat ze alleen op een hele zoomstap: op een tussenstap rekt Leaflet het getekende beeld uit. De kaart past dan soms wat ruimer rond de bussen. Op een telefoon blijft de kwartstap, want daar is ze klein en zie je het verschil niet.
- **Het wiel is van ons** (`opWiel` in `kaart.ts`), alleen op een computer. Leaflet maakt van elk groepje tikken minstens een stap, en met hele stappen vliegt de kaart bij één veeg op een trackpad dan weg. Hier is de eerste tik een stap, en daarna telt pas een duidelijk stuk vegen. Na elke stap zit er een rem van een kwart seconde. Die hangt niet aan de animatie: wie op zijn toestel minder beweging vraagt heeft er geen, en dan schoot één veeg door tot de grens. Opzij vegen is geen zoomen.
- **De kaart beweegt nooit uit zichzelf** zodra iemand ze verschoof, inzoomde of een bus koos. Daarvóór past ze zich alleen aan als er een bus uit beeld rijdt, of als de lijst op de kaart dicht of open gaat. *Toon alle bussen* zet dat terug. De ene uitzondering: gaat de lijst open over de gekozen bus, dan schuift de kaart net genoeg op.
- **Wat de lijst van de kaart afdekt staat op één plek**, `bedekt` in `kaart.ts`, gemeten op het moment zelf. Alles wat de kaart beweegt gebruikt het: passend maken, *Toon alle bussen*, een bus in het midden, Tab, de knoppen voor dichterbij en verder weg. Een nieuwe beweging gaat er ook door, anders komt een bus onder de lijst te liggen.
- Een knop of een tik op een rij tijdens een zoomstap wacht tot die gedaan is (`naZoom` in `kaart.ts`): Leaflet laat zo'n vraag anders stil vallen.
- **De pagina schuift alleen bij de tik zelf**, nooit pas als de kaart er is of als het venster breder wordt. Wie intussen verder las, blijft staan waar die was.
- Valt de kaart even weg (geen gegevens, of geen enkele bus onderweg), dan onthoudt het scherm waar ze stond en welke tik ze al volgde (`KaartGeheugen`), alleen zolang het open is. Komt ze terug, dan verspringt er niets.
- Zet `autoPanOnFocus` van Leaflet nooit weer aan: een venster dat weer vooraan komt geeft de gekozen bus opnieuw focus, en dan verschuift de kaart zonder dat iemand ze aanraakt. Met Tab komt een bus buiten beeld wel in beeld.
- **Geen nummer over een ander nummer.** De pijl staat waar de bus is en blijft daar, het nummer schuift. `plaatsNummers` (`nummerPlaats.ts`) is zuiver rekenwerk met eigen proeven: de gekozen bus eerst, dan te laat, dan van boven naar onder. Tijdens een knijpbeweging schuiven de nummers mee; alleen in de kwart seconde dat de kaart zelf naar een zoomstap glijdt kunnen ze even over elkaar gaan. Een nummer houdt zijn plek zolang ze goed is, anders springt het bij elke verversing heen en weer. Is er naast de pijl geen plaats, dan staat het verder weg met een lijntje. De knoppen, de naamsvermelding en de lijst op de kaart zijn bezet gebied.
- Het raakvlak van een bus is 44 px, ook als de pijl kleiner is. Liggen er raakvlakken over elkaar, dan kiest `busOnderTik` de bus van het nummer of de pijl onder de vinger.
- De "+7" op de kaart is opmaak (`data-laat` in `kaart.css`), want de voorgelezen naam zegt het al voluit.
- Omlaag slepen op de kaart mag geen "trekken om te verversen" van de pagina starten: `kaart.ts` houdt daarom `touchstart` bij zich.
- Een plaats die niet kan (0,0 bij een toestel zonder ontvangst) komt er op de server al niet door, anders zoomt de kaart uit tot op de oceaan.
- Een proef vraagt nooit iets aan een kaartdienst: `seedPagina` (`scripts/audit-fixtures.mjs`) vangt beide op. Een lege tegel van de kaart in kleur is nul bytes, en geeft een effen vlak.
