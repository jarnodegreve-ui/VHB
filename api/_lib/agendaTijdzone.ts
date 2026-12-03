/**
 * De tijdzone van de agenda-feed (03-12, melding van een chauffeur: in Google
 * Agenda stond elke dienst een uur te laat).
 *
 * shared/ics.ts schrijft de uren zonder tijdzone ("floating": geen Z, geen
 * TZID). Apple Agenda leest zo'n uur als kloktijd op het toestel. Google
 * Agenda leest het in een abonnement als GMT en toont het daarna in de tijd
 * van de agenda. Gemeten in december op een echte feed, in een agenda op
 * Belgische tijd: een dienst die om 05:00 begint stond er om 06:00, en zo
 * voor elke dienst. In de zomer is dat verschil dan twee uur (afgeleid, niet
 * gemeten).
 *
 * Daarom krijgt elke dienst in de feed de zone van de dienstregeling mee
 * (`DTSTART;TZID=Europe/Brussels:…`) met het bijhorende VTIMEZONE-blok. De
 * cijfers wijzigen niet: het is dezelfde kloktijd, nu met de plaats erbij.
 * Een hele-dag-gebeurtenis (verlof, ziekte) heeft geen uur en blijft
 * `VALUE=DATE`.
 *
 * Wat de zone meebrengt: een agenda die zelf op een andere tijdzone staat,
 * rekent het uur om naar haar eigen tijd. En in de nacht van de uurwissel
 * bestaat een uur tussen 02:00 en 03:00 niet (maart) of twee keer (oktober);
 * hoe een agenda-app zo'n uur toont, beslist die app.
 *
 * Bewust hier en niet in shared/ics.ts: het rooster laadt die bouwer statisch
 * voor de eenmalige download, dus elke byte daar telt mee in de warmup van de
 * app. De eenmalige download blijft zoals hij was.
 */

/** De planning kent alleen Belgische kloktijd. */
export const AGENDA_TIJDZONE = "Europe/Brussels";

/**
 * Midden-Europese tijd met zomertijd, de regel van de EU: de laatste zondag
 * van maart gaat 02:00 naar 03:00, de laatste zondag van oktober 03:00 naar
 * 02:00. De twee DTSTART-regels hier zijn het begin van de regel, geen
 * dienst: ze horen kaal te blijven.
 */
export const VTIMEZONE_REGELS: readonly string[] = [
  "BEGIN:VTIMEZONE",
  `TZID:${AGENDA_TIJDZONE}`,
  `X-LIC-LOCATION:${AGENDA_TIJDZONE}`,
  "BEGIN:DAYLIGHT",
  "TZOFFSETFROM:+0100",
  "TZOFFSETTO:+0200",
  "TZNAME:CEST",
  "DTSTART:19700329T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
  "END:DAYLIGHT",
  "BEGIN:STANDARD",
  "TZOFFSETFROM:+0200",
  "TZOFFSETTO:+0100",
  "TZNAME:CET",
  "DTSTART:19701025T030000",
  "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
  "END:STANDARD",
  "END:VTIMEZONE",
];

/**
 * Precies de regel die `buildVevent` voor een dienst schrijft: de eigenschap,
 * een dubbelpunt en een datum met uur. Een hele dag (`DTSTART;VALUE=DATE:…`)
 * past er niet op, en een vervolgregel van een gevouwen omschrijving ook niet
 * (die begint met een spatie).
 */
const DIENST_TIJD = /^(DTSTART|DTEND):(\d{8}T\d{6})$/;

/**
 * Zet de zone in een kalender van `buildCalendar`: `X-WR-TIMEZONE` en het
 * VTIMEZONE-blok na de eigenschappen van de kalender en vóór de eerste
 * gebeurtenis (ook in een kalender zonder gebeurtenissen), en `TZID` op het
 * begin en het einde van elke dienst. Al de rest gaat regel voor regel
 * ongewijzigd door. Een kalender die het zoneblok al draagt komt ongewijzigd
 * terug: een tweede keer toepassen zou het blok verdubbelen en de zone op de
 * regels van het blok zelf zetten.
 */
export function metTijdzone(ics: string): string {
  const regels = ics.split("\r\n");
  if (regels.includes("BEGIN:VTIMEZONE")) return ics;
  const uit: string[] = [];
  let zoneGezet = false;
  for (const regel of regels) {
    if (!zoneGezet && (regel === "BEGIN:VEVENT" || regel === "END:VCALENDAR")) {
      uit.push(`X-WR-TIMEZONE:${AGENDA_TIJDZONE}`, ...VTIMEZONE_REGELS);
      zoneGezet = true;
    }
    uit.push(regel.replace(DIENST_TIJD, `$1;TZID=${AGENDA_TIJDZONE}:$2`));
  }
  return uit.join("\r\n");
}
