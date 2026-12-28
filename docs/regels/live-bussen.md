# Live bussen

Het scherm *Live bussen* (`/live-bussen`, elke rol, 28-12-2026): waar de eigen bussen nu rijden, met de dienst en de loop.

De korte regels staan in `CLAUDE.md`. Dit is de volledige uitleg erbij, met de reden. Verandert een afspraak, werk dan allebei bij.

## Inhoud

- [Wat iedereen ziet, en wat nooit](#wat-iedereen-ziet-en-wat-nooit)
- [Welke bus is van ons](#welke-bus-is-van-ons)
- [De dienst: liever geen dan een foute](#de-dienst-liever-geen-dan-een-foute)
- [Ophalen bij De Lijn](#ophalen-bij-de-lijn)
- [Uren en leeftijden](#uren-en-leeftijden)
- [Het scherm](#het-scherm)

## Wat iedereen ziet, en wat nooit

- **Nooit een naam** (Jarno 28-12). Niet op het scherm en niet in het antwoord van de server: elke rol mag het adres lezen. Dienst en loop mogen wel. `naarLiveBus` (`api/_lib/liveBussen/stand.ts`) bouwt elke bus veld per veld op, nooit met een spread van een record. `src/apiIntegratie/liveBussen.test.ts` legt de volledige lijst van velden vast: komt er een veld bij, dan moet die proef mee veranderen.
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
3. Kent de dienstopbouw de loop, dan moet ze dezelfde dienst noemen voor deze rit op dit uur. Kent ze de loop niet, dan volstaat de dekking. Zeggen ze allebei niets, dan komt er geen dienst.
4. Van, naar en de volgende rit staan er alleen als de dienstopbouw en het dienstoverzicht het eens zijn.

**Precies één kandidaat is dus niet genoeg.** Nagerekend op een volledige dienstregeling gaf die eenvoudige regel op bijna elk dagtype diensten die niet klopten, telkens omdat de juiste dienst net buiten de lijst viel. Met de tweede bron erbij bleef er geen enkele foute over.

Verder:

- Het dagtype komt alleen uit de planningsmatrix of de dagtypekalender, nooit uit een gok op de weekdag. Spreken de rijen van de matrix elkaar tegen, dan is er die dag geen enkele dienst.
- Een loop die het dagtype zelf kent, wordt nooit in het gewone dagtype gezocht: daar hoort hetzelfde nummer bij een andere dienst.
- Staat dezelfde dienst bij twee bussen (een wissel van bus, of een bus die nog op haar vorige rit aangemeld is), dan krijgt geen van beide hem.
- Mislukt het lezen van de diensten, dan staan de bussen er zonder dienst. De fout blijft niet in het geheugen.

**Bij een nieuwe dienstregeling:** het dienstoverzicht wisselt vanzelf op zijn datum, de dienstopbouw is versieloos. Staat de dienstopbouw nog op de oude of al op de nieuwe, dan verdwijnen dienst en bestemming bij de loopnummers die ze anders kent. Dat is de veilige kant: het komt terug zodra de dienstopbouw van die dienstregeling actief is.

## Ophalen bij De Lijn

- De sleutel staat in `DELIJN_REALTIME_KEY`, alleen op de server. Zonder sleutel zegt het scherm "Nog niet gekoppeld". De sleutel gaat mee in een kop, nooit in de URL, en een logregel draagt alleen de status of de soort fout, nooit de tekst van de fout.
- **Alleen als iemand kijkt.** Geen cron. Eén verzoek tegelijk per functie, hoogstens om de 20 seconden, met een limiet van 8 seconden.
- Is er een stand van minder dan een minuut, of ging de vorige poging mis, dan wacht een lezer hoogstens 1,2 seconden. Zo houdt een storing niemand acht seconden op, en vult ze de `[traag]`-regels niet.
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
