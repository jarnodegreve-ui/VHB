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

- **Nooit een naam** (Jarno 28-12). Niet op het scherm en niet in het antwoord van de server, ook niet nu alleen planner en admin het zien: het scherm is bedoeld voor iedereen. Dienst en loop mogen wel. `naarLiveBus` (`api/_lib/liveBussen/stand.ts`) bouwt elke bus veld per veld op, nooit met een spread van een record. `src/apiIntegratie/liveBussen.test.ts` legt de volledige lijst van velden vast: komt er een veld bij, dan moet die proef mee veranderen.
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

De ritcode van De Lijn bevat de loop en het ritnummer. Een loopnummer alleen zegt niets: hetzelfde nummer hoort op een schooldag bij een andere dienst dan in de vakantie, en rijdt in de voormiddag soms bij een andere dienst dan in de namiddag. `koppel` (`api/_lib/liveBussen/dienst.ts`) rekent daarom altijd met het dagtype en het geplande uur:

1. De kandidaten zijn de diensten met een deel met deze loop, waarin het geplande uur valt, op de tijden van dat dagtype (`tijdenOpDag`).
2. Weet de dekking welke diensten die dag rijden (`dekkingDagtypeVanDag`), dan vallen de andere weg. Er moet er precies één overblijven.
3. Kent de dienstopbouw de loop, dan moet ze voor deze rit op dit uur dezelfde dienst noemen, en maar één. Kent ze de loop niet, dan telt een dienst alleen als hij de enige kandidaat is én de dekking hem verwacht. Zegt de dekking niets, dan komt er zonder dienstopbouw geen dienst.
4. Van, naar en de volgende rit staan er alleen als de dienstopbouw en het dienstoverzicht het eens zijn over de dienst, de loop, de rit en het uur.

**Precies één kandidaat is dus niet genoeg.** Nagerekend op een volledige dienstregeling gaf die eenvoudige regel op bijna elk dagtype diensten die niet klopten, telkens omdat de juiste dienst net buiten de lijst viel.

**De dekking kiest nooit alleen tussen twee diensten.** Sommige ritten staan onder twee of drie dienstnummers: dezelfde dienst met een extra rit draagt een eigen nummer. Welke van de twee vandaag rijdt, weet de dekking pas zeker als ze de dag herkent uit de bezetting (`dekkingNamen`), en die lezen we hier bewust niet, want daar staan namen in. Wat we hier hebben is de voorspelde lijst. Zo'n rit toont daarom geen dienst, wel haar loop, van en naar. Op een volledige dienstregeling zijn dat acht tot tien ritten per schooldag, en geen op woensdag, in het weekend of in de vakantie.

**Een ander nummer op het basisdagtype telt daarbij niet mee.** Op woensdag draagt een derde van de ritten een eigen woensdagnummer, terwijl dezelfde rit op maandag een ander nummer heeft. Noemt het dagtype zelf één dienst voor de rit, en zeggen het dienstoverzicht en de dekking hetzelfde, dan zijn dat drie bronnen en staat de dienst er. Rijdt er die dag toch het maandagnummer, dan klopt dat niet. Dat kan alleen als alle drie verouderd zijn: bij een nieuwe dienstregeling valt een nummer dat verdwijnt al weg uit het dienstoverzicht van die datum.

Verder:

- Het dagtype komt alleen uit de planningsmatrix of de dagtypekalender, nooit uit een gok op de weekdag. Spreken de rijen van de matrix elkaar tegen, of staat er in kolom B een tekst die geen code is en geen lijst van de dekking, dan is er die dag geen enkele dienst.
- **Klopt het dagtype in de planning zelf niet, dan kan er toch een foute dienst staan.** Dat ziet deze code niet.
- De volgende rit staat er alleen als we zeker weten dat ze rijdt: de dienst van nu rijdt haar, of de dekking verwacht de dienst die overneemt. Staat de rit van nu onder twee nummers, dan moeten ze haar allebei rijden. Is ze door De Lijn geschrapt, of rijdt de dienst nog een rit waarvoor de dienstopbouw geen loopnummer heeft, dan staat er niets, ook geen latere rit.
- "Laatste rit van deze loop" staat er alleen als er zeker geen meer volgt (`laatsteRit`).
- **Een bus kan lang na haar laatste rit aangemeld blijven.** Is de rit gedaan, dan stopt de dienst op het einde van zijn deel. Een kwartier na de rit, en na het uur waarop de volgende had moeten vertrekken, vallen ook van, naar en de volgende rit weg (`RIT_OUD_MIN`). De loop blijft staan, want die zegt De Lijn.
- Een loop die het dagtype zelf kent, wordt nooit in het gewone dagtype gezocht: daar hoort hetzelfde nummer bij een andere dienst.
- Staat dezelfde dienst bij twee bussen (een wissel van bus, of een bus die nog op haar vorige rit aangemeld is), dan krijgt geen van beide hem. Rijden twee bussen dezelfde loop, dan staat er bij geen van beide een volgende of een laatste rit: we weten niet welke van de twee verder rijdt. Meldt De Lijn één bus op hetzelfde moment op twee ritten, dan staat ze er zonder rit.
- **Zien waarom er geen dienst staat:** hoogstens één keer per kwartier, en alleen als er iemand kijkt, schrijft de server een regel met aantallen (`Live voertuigen: 9 bussen, 8 met een leesbare rit, …`). `koppel` geeft daarvoor een reden mee (`waarom`). Die reden staat niet in het antwoord, en in de regel staat nooit een busnummer, een loop, een dienst of een plaats.
- Mislukt het lezen van de diensten, dan staan de bussen er zonder dienst. De fout blijft niet in het geheugen.

**Bij een nieuwe dienstregeling:** het dienstoverzicht wisselt vanzelf op zijn datum, de dienstopbouw is versieloos. Staat de dienstopbouw nog op de oude of al op de nieuwe, dan verdwijnen dienst en bestemming bij de loopnummers die ze anders kent. Ook een loop die ze nog niet kent, krijgt meestal geen dienst. Dat is de veilige kant: het komt terug zodra de dienstopbouw van die dienstregeling actief is. Eén ding vangt dat niet: verandert van een rit alleen de bestemming, en blijven dienst, loop, ritnummer en uur gelijk, dan staat de oude bestemming er tot de nieuwe dienstopbouw actief is.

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
- De lijst draagt alle informatie. Wat we niet zeker weten staat er in woorden ("dienst onbekend", "Bestemming onbekend"), nooit als een gok.
- Volgorde: jouw dienst, jouw loop, te laat, dan op loop. Een bus zonder loop staat achteraan.
- Een tik op een rij brengt altijd de kaart naar die bus, ook een tweede keer. Een bus die op de kaart gekozen is staat op een telefoon bovenaan de lijst (vlak onder de kaart); op een computer schuift de lijst naar haar rij en blijft de volgorde staan.

## De kaart

- **De kaart is extra, de lijst is volledig.** Laadt de kaart niet, dan zegt haar vak dat en werkt de lijst verder. Ze heeft met `metRetry` een eigen rem en herlaadt het portaal nooit.
- **Leaflet zit in een eigen stuk** (`src/components/livebussen/kaart.ts`) dat alleen `KaartVak` laadt, met een `import()`. Importeer het nergens anders: `scripts/check-bundle-size.mjs` faalt als het in de startbundel komt (`BUITEN_STARTBUNDEL`). Geen React-laag erbovenop en geen WebGL.
- **De ondergrond is OpenStreetMap.** Het adres en de naamsvermelding staan op één plek (`kaartBron.ts`). Hun voorwaarden: "© OpenStreetMap-bijdragers" is altijd zichtbaar met de link, geen tegels vooraf ophalen of opslaan, geen tussenserver van ons, en de `Referrer-Policy` in `vercel.json` blijft zo dat ze zien van welke site de vraag komt. Een ander adres = ook `img-src` in `vercel.json` (`src/csp.test.ts` vergelijkt ze). De service worker laat de tegels ongemoeid.
- OpenStreetMap ziet dus het internetadres van wie kijkt en welk stuk kaart, nooit een bus, een dienst of wie het is.
- **De kaart beweegt nooit uit zichzelf** zodra iemand ze verschoof, inzoomde of een bus koos. Daarvóór past ze zich alleen aan als er een bus uit beeld rijdt. *Toon alle bussen* zet dat terug.
- Een knop of een tik op een rij tijdens een zoomstap wacht tot die gedaan is (`naZoom` in `kaart.ts`): Leaflet laat zo'n vraag anders stil vallen.
- **De pagina schuift alleen bij de tik zelf**, nooit pas als de kaart er is of als het venster breder wordt. Wie intussen verder las, blijft staan waar die was.
- Valt de kaart even weg (geen gegevens, of geen enkele bus onderweg), dan onthoudt het scherm waar ze stond en welke tik ze al volgde (`KaartGeheugen`), alleen zolang het open is. Komt ze terug, dan verspringt er niets.
- Zet `autoPanOnFocus` van Leaflet nooit weer aan: een venster dat weer vooraan komt geeft de gekozen bus opnieuw focus, en dan verschuift de kaart zonder dat iemand ze aanraakt. Met Tab komt een bus buiten beeld wel in beeld.
- **Geen nummer over een ander nummer.** De pijl staat waar de bus is en blijft daar, het nummer schuift. `plaatsNummers` (`nummerPlaats.ts`) is zuiver rekenwerk met eigen proeven: de gekozen bus eerst, dan te laat, dan van boven naar onder. Tijdens een knijpbeweging schuiven de nummers mee; alleen in de kwart seconde dat de kaart zelf naar een zoomstap glijdt kunnen ze even over elkaar gaan. Een nummer houdt zijn plek zolang ze goed is, anders springt het bij elke verversing heen en weer. Is er naast de pijl geen plaats, dan staat het verder weg met een lijntje. De knoppen en de naamsvermelding zijn bezet gebied.
- Het raakvlak van een bus is 44 px, ook als de pijl kleiner is. Liggen er raakvlakken over elkaar, dan kiest `busOnderTik` de bus van het nummer of de pijl onder de vinger.
- De "+7" op de kaart is opmaak (`data-laat` in `kaart.css`), want de voorgelezen naam zegt het al voluit.
- Omlaag slepen op de kaart mag geen "trekken om te verversen" van de pagina starten: `kaart.ts` houdt daarom `touchstart` bij zich.
- Een plaats die niet kan (0,0 bij een toestel zonder ontvangst) komt er op de server al niet door, anders zoomt de kaart uit tot op de oceaan.
- Een proef vraagt nooit iets aan de kaartdienst: `seedPagina` (`scripts/audit-fixtures.mjs`) vangt de tegels op.
