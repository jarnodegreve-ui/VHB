/**
 * De tekst van de meldingen over een dienstruil en een toegewezen dienst
 * (ronde 6, punt 11): titel en tekst van de push, en dus ook van de rij in
 * het meldingencentrum, want `sendPushToUsers` bewaart elke push als melding.
 *
 * Tot nu toe zei een ruilmelding niet waarover ze ging ("X wil een dienst met
 * je ruilen."), las een beslissing als "Dienstruil van X: accepted → approved."
 * en heette een weigering van de collega "afgewezen". Hier staat per ontvanger
 * wat er voor hem op het spel staat: welke dienst, welke dag, wie rijdt.
 *
 * Puur: geen opslag en geen verzending. De routes beslissen wie een melding
 * krijgt, met welke soort en naar welk scherm; dit bestand alleen wat erin
 * staat. Drie regels:
 *
 *  1. Wie wat krijgt komt uit het verloop per persoon (`persoonsVerloop`,
 *     shared/ruilVerloop.ts), dezelfde lezing als "Krijgt dienst 4101 op
 *     wo 11 nov" in het scherm. Dat is het VOORSTEL van de ruil: bij een vrije
 *     dag als tegenprestatie verhuist er op die dag niets in de planning
 *     (`swapHasReturnShift`), dus dat gegeven staat alleen in de aanvraag.
 *  2. "Je rijdt dienst X op dag Y" staat er alleen bij wie dat na de
 *     beslissing aantoonbaar waar is: de route geeft mee welke benen ze in de
 *     planning verplaatste (of er al zo vond). Niets aangetoond (een oude
 *     ruil zonder dienst-info, een terugdienst die niet verhuisde) = een
 *     kortere zin die naar het rooster verwijst. Dat iemand vrij is staat er
 *     nooit: de routes tonen aan welke dienst verhuisde, niet wat iemand die
 *     dag verder op zijn naam heeft (een tweede dienst uit de Excel, een
 *     schoolrit op het bord), en de regel tegen dubbele inplanning toetst
 *     alleen wie een dienst krijgt. Wie zijn dienst afgeeft leest wie ze rijdt.
 *  3. Ontbreekt een dienstnummer, een dag of een naam, dan valt de zin terug
 *     op een kortere, juiste vorm. Deze bouwers lopen ná de geschreven
 *     beslissing en gooien dus nooit: een fout in de tekst geeft de algemene
 *     vorm, geen mislukte beslissing.
 *
 * Geen "hij" of "zijn": de tekst kent het geslacht van de collega niet.
 * Statuswoorden volgen shared/status.ts: de planning wijst af, de collega
 * weigert. Een wissel die de planning zelf in de planning zette
 * (`isHandmatigeRuil`) heet "de wissel": niemand vroeg er een ruil of een
 * overname voor aan en niemand keurde iets goed.
 */
export {
  type MeldingTekst, type RuilVoorMelding, type RuilNamen, naamVoorMelding, type RuilPlanningStand, dagKort,
  schoon, opsomming, tijdvakken, veilig,
} from "./meldingteksten/bouwstenen.js";
export { ruilAanvraagMelding, ruilValidatieMelding } from "./meldingteksten/ruilAanvraag.js";
export { ruilBeslisser, type RuilBeslissing, ruilBeslisMelding } from "./meldingteksten/ruilBeslissing.js";
export { meldingenPerTekst, dienstToegewezenTekst } from "./meldingteksten/groepenEnDiensten.js";
