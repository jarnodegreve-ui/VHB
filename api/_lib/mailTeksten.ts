import { mailOpbouw, portalUrl, type MailTekst } from "./email.js";
import { DAG_DMJ, brusselsDay } from "./helpers.js";
import { MAIL_KLEUR, type MailStatusToon } from "./mailLayout.js";

/**
 * De teksten van de mails die een route of een cron opbouwt (nr. 34, 29-09):
 * één bouwer per mail, gebruikt door de route die hem verstuurt én door het
 * voorbeeld in Beheer › Mails (mailVoorbeelden.ts). Vroeger stond elke tekst
 * twee keer, in de route en als handgeschreven kopie in de voorbeelden, en
 * liepen die stil uit elkaar. De drie mails met een eigen verzendfunctie
 * (verlofbeslissing, welkom, vervaldatum) hebben hun bouwer in api/_lib/email.ts;
 * src/mailVoorbeelden.test.ts bewaakt dat geen route of voorbeeld nog zelf
 * een mail opbouwt.
 *
 * Een bouwer is puur: hij krijgt de gegevens en geeft onderwerp, HTML en
 * tekst terug. Ontvangers, logregel en verzending blijven in de route.
 */

/** Ziekmelding aan planners en admins. De medische toelichting gaat bewust
 *  niet mee (mailtranche 25-09); `openDiensten` = "do 6 aug, 4407" en
 *  `doelPad` = de melding zelf op het scherm Ziekte. */
export const bouwZiekmeldingMail = (o: { naam: string; periode: string; gemeldDoor: string; openDiensten: string[]; doelPad: string }): MailTekst => {
  const { html, text } = mailOpbouw({
    kicker: "Ziekmelding",
    titel: `${o.naam} is ziek gemeld`,
    status: { label: "Afwezig", toon: "aandacht" },
    alineas: o.openDiensten.length > 0
      ? ["De diensten hieronder staan nu als onbeschikbaar in de Maandplanning en Dekking."]
      : ["Geen ingeplande diensten in deze periode."],
    feiten: [
      { label: "Chauffeur", waarde: o.naam },
      { label: "Periode", waarde: o.periode },
      { label: "Gemeld door", waarde: o.gemeldDoor },
    ],
    ...(o.openDiensten.length > 0 ? { lijst: { kop: "Openstaande dienst(en)", items: o.openDiensten } } : {}),
    knop: { tekst: "Open de ziekmelding", url: `${portalUrl()}${o.doelPad}` },
  });
  return { onderwerp: `Ziekmelding, ${o.naam} (${o.periode})`, html, text };
};

/** Een nieuwe dienstruil of overname (13-10, vraag Jarno): de admins krijgen
 *  per aanvraag een mail, uit te zetten in Beheer › Mails. De collega krijgt
 *  de push zoals voorheen; wat de planner moet doen staat in de knop. */
export const bouwRuilaanvraagMail = (o: {
  aanvrager: string;
  collega: string | null;
  dienst: string;
  tegenprestatie: string;
  reden: string;
  overname: boolean;
  doelPad: string;
}): MailTekst => {
  const soort = o.overname ? "overname" : "dienstruil";
  const { html, text } = mailOpbouw({
    kicker: "Dienstruil",
    titel: `${o.aanvrager} vraagt een ${soort} aan`,
    status: { label: "Wacht op de collega", toon: "aandacht" },
    alineas: [
      o.collega
        ? `${o.collega} moet de aanvraag eerst accepteren; daarna wacht ze op jouw goedkeuring.`
        : "De aanvraag staat open voor elke collega; zodra iemand accepteert wacht ze op jouw goedkeuring.",
    ],
    feiten: [
      { label: "Aanvrager", waarde: o.aanvrager },
      { label: "Collega", waarde: o.collega ?? "Nog geen collega (open overname)" },
      { label: "Dienst", waarde: o.dienst },
      { label: "Tegenprestatie", waarde: o.tegenprestatie },
      ...(o.reden ? [{ label: "Reden", waarde: o.reden }] : []),
    ],
    knop: { tekst: "Open de dienstruil", url: `${portalUrl()}${o.doelPad}` },
  });
  return { onderwerp: `Dienstruil aangevraagd, ${o.aanvrager} (${o.dienst})`, html, text };
};

/** Wat de planning over een aangevraagde ruil besliste, zoals de mail het zegt. */
export type RuilUitkomst = "goedgekeurd" | "afgewezen" | "geannuleerd" | "teruggedraaid";

const RUIL_UITKOMST: Record<RuilUitkomst, { toon: MailStatusToon; label: string }> = {
  goedgekeurd: { toon: "goed", label: "Goedgekeurd" },
  afgewezen: { toon: "fout", label: "Afgewezen" },
  geannuleerd: { toon: "neutraal", label: "Geannuleerd" },
  teruggedraaid: { toon: "aandacht", label: "Teruggedraaid" },
};

/** De planning besliste over een aangevraagde dienstruil of overname (27-11,
 *  vraag Jarno): de aanvrager en de collega krijgen elk een mail, op het
 *  sjabloon van de aanvraagmail, uit te zetten in Beheer › Mails. `zin` is
 *  de tekst van de pushmelding voor deze ontvanger (`ruilBeslisMelding`): wat
 *  er voor hem verandert, één bron voor push en mail. */
export const bouwRuilBeslissingMail = (o: {
  uitkomst: RuilUitkomst;
  ontvanger: string;
  zin: string;
  aanvrager: string;
  collega: string | null;
  dienst: string;
  tegenprestatie: string;
  overname: boolean;
  doelPad: string;
}): MailTekst => {
  const soort = o.overname ? "overname" : "dienstruil";
  const u = RUIL_UITKOMST[o.uitkomst];
  const { html, text } = mailOpbouw({
    kicker: "Dienstruil",
    titel: `De ${soort} is ${o.uitkomst}`,
    status: { label: u.label, toon: u.toon },
    voorbeeld: o.zin,
    aanhef: `Hallo ${o.ontvanger},`,
    alineas: [o.zin],
    feiten: [
      { label: "Aanvrager", waarde: o.aanvrager },
      { label: "Collega", waarde: o.collega ?? "Geen collega" },
      { label: "Dienst", waarde: o.dienst },
      { label: "Tegenprestatie", waarde: o.tegenprestatie },
    ],
    knop: { tekst: "Open de dienstruil", url: `${portalUrl()}${o.doelPad}` },
  });
  const kop = soort.charAt(0).toUpperCase() + soort.slice(1);
  return { onderwerp: `${kop} ${o.uitkomst}, ${o.dienst}`, html, text };
};

/** Dringende update aan alle actieve gebruikers; `doelPad` = het bericht zelf
 *  zodra er een id is (begint met een schuine streep). */
export const bouwDringendeUpdateMail = (o: { titel: string; inhoud: string; doelPad: string }): MailTekst => {
  const { html, text } = mailOpbouw({
    kicker: "Dringende update",
    titel: o.titel,
    status: { label: "Dringend, lees dit vandaag", toon: "aandacht" },
    // Regeleinden uit het bericht blijven alinea's.
    alineas: o.inhoud.split(/\n{2,}/).map((a) => a.trim()).filter(Boolean),
    knop: { tekst: "Open de update", url: `${portalUrl()}${o.doelPad}` },
  });
  return { onderwerp: `Dringende update: ${o.titel}`, html, text };
};

/** Week- of dagoverzicht (de digest). Neutrale toon, bewust zonder
 *  waarschuwingsteken (verzoek Jarno, 02-08): dit is een overzicht dat élke
 *  week komt, geen alarm. `impact` staat in de onderwerpregel en als pil.
 *  Volgorde naar belang: de cijfers van de week in een vlak, dan wat een
 *  mens moet doen (documenten, voertuigen, openstaande diensten), de
 *  technische meldingen onderaan in een vaste letter. */
export const bouwOverzichtMail = (o: {
  naam: "weekoverzicht" | "dagoverzicht";
  impact: string;
  toon: MailStatusToon;
  /** Het venster van de meldingen, bv. "7 dagen". */
  venster: string;
  /** Weekcijfers als label en waarde (alleen het weekoverzicht). */
  cijfers?: Array<{ label: string; waarde: string }>;
  /** Documenten, voertuigen, openstaande diensten. */
  lijsten: Array<{ kop?: string; items: string[] }>;
  /** Foutmeldingen van toestellen, gegroepeerd ("2× [bron] bericht"). */
  meldingen: string[];
  /** Aantal unieke foutsoorten. */
  soorten: number;
  /** Uitleg bij wat niet meetelde (ruis), klein onderaan. */
  ruis?: string;
}): MailTekst => {
  const Overzicht = `${o.naam[0].toUpperCase()}${o.naam.slice(1)}`;
  const cijfers = o.cijfers ?? [];
  const { html, text } = mailOpbouw({
    kicker: "Systeem",
    titel: `${Overzicht} van het portaal`,
    status: { label: o.impact, toon: o.toon },
    voorbeeld: cijfers.length > 0 ? cijfers.map((c) => `${c.label}: ${c.waarde}`).join(" · ") : `${o.impact[0].toUpperCase()}${o.impact.slice(1)} in de afgelopen ${o.venster}.`,
    ...(cijfers.length > 0 ? { feitenKop: `Afgelopen ${o.venster}`, feiten: cijfers } : {}),
    lijsten: [
      ...o.lijsten,
      ...(o.meldingen.length > 0 ? [{ kop: `Meldingen, ${o.soorten} ${o.soorten === 1 ? "soort" : "soorten"}`, items: o.meldingen, technisch: true }] : []),
    ],
    alineas: o.meldingen.length === 0 && o.lijsten.length === 0 && cijfers.length === 0 ? [`Geen meldingen in de afgelopen ${o.venster}.`] : [],
    volgorde: ["feiten", "lijsten", "alineas"],
    // Zelfde vorm als viewUrl("beheer-debug") in collectie.ts; hier
    // uitgeschreven zodat de bouwers niets van de routes hoeven te laden.
    knop: { tekst: "Open Systeemstatus", url: `${portalUrl()}/?view=beheer-debug` },
    voet: [o.ruis, "Details staan in het portaal onder Systeemstatus en in de Vercel-logs."].filter(Boolean).join(" "),
    doelgroep: "beheer",
  });
  return { onderwerp: `${Overzicht} portaal: ${o.impact}`, html, text };
};

/** Testmail naar de admin zelf; toont de gebruikte afzender. */
export const bouwTestMail = (o: { afzender: string; antwoordadres?: string; verstuurdOp: string }): MailTekst => {
  const { html, text } = mailOpbouw({
    kicker: "Systeem",
    titel: "Testmail van het portaal",
    doelgroep: "beheer",
    status: { label: "Mailinstellingen werken", toon: "goed" },
    alineas: ["Deze testmail bevestigt dat het portaal mails kan versturen. Komt ze in je spam-map terecht, controleer dan de domeinverificatie bij de mailprovider."],
    feiten: [
      { label: "Afzender", waarde: o.afzender },
      { label: "Antwoordadres", waarde: o.antwoordadres ?? "geen (niet beantwoorden)" },
      { label: "Verstuurd op", waarde: o.verstuurdOp },
    ],
  });
  return { onderwerp: "Testmail van het VHB Portaal", html, text };
};

/** De nachtelijke back-up haalde de integriteitscheck niet. */
export const bouwBackupIntegriteitMail = (o: { filename: string; bevindingen: string[] }): MailTekst => {
  const { html, text } = mailOpbouw({
    kicker: "Back-up",
    titel: "Back-up faalde de integriteitscheck",
    doelgroep: "beheer",
    status: { label: "Controleer de portaal-data", toon: "fout" },
    alineas: [`De back-up ${o.filename} is opgeslagen, maar de integriteitscheck vond problemen. Controleer of de portaal-data compleet is.`],
    lijst: { kop: "Bevindingen", items: o.bevindingen },
  });
  return { onderwerp: `Back-up-integriteit: controleer ${o.filename}`, html, text };
};

/** Wekelijkse off-site kopie, versleuteld als bijlage. De dag van de export
 *  (`exportedAt`, ISO) staat als dd/mm/jjjj in titel en onderwerp (nr. 24:
 *  "2026-09-27" las Jarno als jaar/maand/dag); de bestandsnaam en het
 *  commando houden de ISO-vorm, die zijn machineleesbaar. */
export const bouwBackupWeekkopieMail = (o: { filename: string; exportedAt: string }): MailTekst => {
  const dag = DAG_DMJ(o.exportedAt);
  const commando = `openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in ${o.filename}.enc -out ${o.filename}`;
  const { html, text } = mailOpbouw({
    kicker: "Back-up",
    titel: `Wekelijkse back-up ${dag}`,
    doelgroep: "beheer",
    status: { label: "Versleuteld, bewaar buiten Supabase en Vercel", toon: "neutraal" },
    alineas: [
      "In bijlage de wekelijkse off-site kopie van de portaal-back-up, AES-256-versleuteld. Bewaar deze mail buiten Supabase en Vercel.",
      "Ontsleutelen (vraagt om de wachtwoordzin uit je wachtwoordmanager):",
      { html: `<pre style="margin: 0 0 14px; padding: 12px 14px; background-color: ${MAIL_KLEUR.vlak}; border: 1px solid ${MAIL_KLEUR.hairline}; border-radius: 10px; font-size: 12px; line-height: 18px; color: ${MAIL_KLEUR.inkt}; white-space: pre-wrap;">${commando.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>`, tekst: `  ${commando}` },
      "Zie ook docs/RESTORE.md in de repo.",
    ],
  });
  return { onderwerp: `Wekelijkse back-up ${dag}, versleuteld`, html, text };
};

/** De maandelijkse restore-proef vond problemen. */
export const bouwRestoreProefMail = (o: { filename: string | null | undefined; bevindingen: string[] }): MailTekst => {
  const { html, text } = mailOpbouw({
    kicker: "Back-up",
    titel: "Restore-proef gefaald",
    doelgroep: "beheer",
    status: { label: "Controleer de back-ups zo snel mogelijk", toon: "fout" },
    alineas: [`De maandelijkse restore-proef${o.filename ? ` van ${o.filename}` : ""} vond problemen. Dit is je herstelpad, dus controleer de back-ups zo snel mogelijk.`],
    lijst: { kop: "Bevindingen", items: o.bevindingen },
  });
  return { onderwerp: `Restore-proef gefaald${o.filename ? `, ${o.filename}` : ""}`, html, text };
};

/** Een ISO-moment als "04/12/2026 om 14:02" in Belgische tijd, voor de twee
 *  mails van de tweede stap hieronder. */
const momentInBrussel = (iso: string | null): string => {
  const t = iso ? Date.parse(iso) : NaN;
  if (!iso || !Number.isFinite(t)) return "moment onbekend";
  return `${DAG_DMJ(brusselsDay(iso))} om ${new Date(t).toLocaleTimeString("nl-BE", { timeZone: "Europe/Brussels", hour: "2-digit", minute: "2-digit" })}`;
};

/** Op het account van een planner of admin is een twee-stapsverificatie
 *  bevestigd die er bij de vorige lezing niet was (05-12,
 *  api/_lib/tweedeStapBewaking.ts). `bevestigdOp` is een ISO-moment, of null
 *  als Supabase er geen gaf; `eerste` = het account had er nog geen. */
export const bouwTweedeStapMail = (o: { inschrijvingen: Array<{ naam: string; rol: string; bevestigdOp: string | null; eerste: boolean }> }): MailTekst => {
  const aantal = o.inschrijvingen.length;
  const een = aantal === 1 ? o.inschrijvingen[0]! : null;
  const { html, text } = mailOpbouw({
    kicker: "Beveiliging",
    titel: een ? `Twee-stapsverificatie ingeschreven: ${een.naam}` : `Twee-stapsverificatie ingeschreven op ${aantal} accounts`,
    doelgroep: "beheer",
    status: { label: "Kijk na of dit klopt", toon: "aandacht" },
    alineas: [
      een
        ? `Op het account van ${een.naam} (${een.rol}) is een twee-stapsverificatie bevestigd.`
        : `Op ${aantal} accounts van planners of admins is een twee-stapsverificatie bevestigd.`,
      "Verwacht je dit (een nieuwe collega, een nieuwe telefoon, een reset door een admin), dan hoef je niets te doen. Herken je het niet, pauzeer het account dan meteen in Gebruikers, reset daar de twee-stapsverificatie en geef een nieuw tijdelijk wachtwoord.",
    ],
    ...(een
      ? {
        feiten: [
          { label: "Account", waarde: een.naam },
          { label: "Rol", waarde: een.rol },
          { label: "Bevestigd", waarde: momentInBrussel(een.bevestigdOp) },
          { label: "Soort", waarde: een.eerste ? "Eerste twee-stapsverificatie van dit account" : "Extra twee-stapsverificatie, het account had er al een" },
        ],
      }
      : { lijst: { kop: "Accounts", items: o.inschrijvingen.map((i) => `${i.naam} (${i.rol}), ${momentInBrussel(i.bevestigdOp)}, ${i.eerste ? "eerste" : "extra"} twee-stapsverificatie`) } }),
    knop: { tekst: "Open Gebruikers", url: `${portalUrl()}/beheer/gebruikers${een ? `?zoek=${encodeURIComponent(een.naam)}` : ""}` },
  });
  return { onderwerp: een ? `Twee-stapsverificatie ingeschreven, ${een.naam}` : `Twee-stapsverificatie ingeschreven op ${aantal} accounts`, html, text };
};

/** Een planner of admin werkt met een sessie die met de code bevestigd is
 *  (aal2), terwijl de aanmelding van dat account op dat moment geen
 *  bevestigde twee-stapsverificatie heeft (controle-ronde 09-12, nr. 2,
 *  api/_lib/tweedeStapZonderFactor.ts). Zelfde soort en ontvangers als de
 *  mail hierboven, hoogstens één per aanmelding per dag en vijf per account.
 *  `moment` = het verzoek
 *  waarbij het gezien is (ISO). De knoppen in de tekst zijn die van het
 *  portaal: Gebruiker pauzeren en Nieuw tijdelijk wachtwoord in Gebruikers,
 *  Blokkeer in Toestellen. */
export const bouwTweedeStapZonderFactorMail = (o: { naam: string; rol: string; moment: string }): MailTekst => {
  const { html, text } = mailOpbouw({
    kicker: "Beveiliging",
    titel: `Twee-stapsverificatie ontbreekt: ${o.naam}`,
    doelgroep: "beheer",
    status: { label: "Kijk na of dit klopt", toon: "aandacht" },
    alineas: [
      `${o.naam} (${o.rol}) werkte in het portaal met een sessie die met een code van de twee-stapsverificatie bevestigd is, maar het account heeft nu geen bevestigde twee-stapsverificatie.`,
      "Dit gebeurt ook vlak nadat een admin de twee-stapsverificatie van dit account resette: een sessie die toen al openstond, blijft nog even bevestigd. Weet je dat het zo ging, dan hoef je niets te doen.",
      "Herken je het niet, log het account dan uit op al zijn toestellen en laat het wachtwoord wijzigen: pauzeer het account in Gebruikers (dat blokkeert al zijn toestellen en beëindigt hun sessies), geef het daar een nieuw tijdelijk wachtwoord en activeer het pas weer als alles klopt. Daarna keur je de toestellen opnieuw goed in Toestellen. Gaat het om één toestel dat je niet kent, blokkeer dat dan in Toestellen.",
      "Je krijgt hierover hoogstens één mail per aanmelding per dag, en hoogstens vijf per account per dag.",
    ],
    feiten: [
      { label: "Account", waarde: o.naam },
      { label: "Rol", waarde: o.rol },
      { label: "Gezien", waarde: momentInBrussel(o.moment) },
    ],
    knop: { tekst: "Open Gebruikers", url: `${portalUrl()}/beheer/gebruikers?zoek=${encodeURIComponent(o.naam)}` },
  });
  return { onderwerp: `Twee-stapsverificatie ontbreekt, ${o.naam}`, html, text };
};

/** Wachtwoord vergeten: Supabase verstuurt hem (scripts/auth-mails.mjs bouwt
 *  de template, `recovery`); dit is dezelfde tekst voor het voorbeeld.
 *  src/mailVoorbeelden.test.ts houdt de twee tegen elkaar. */
export const bouwWachtwoordMail = (o: { link: string }): MailTekst => {
  const { html, text } = mailOpbouw({
    kicker: "Wachtwoord",
    titel: "Nieuw wachtwoord instellen",
    aanhef: "Hallo,",
    alineas: ["Je vroeg een nieuw wachtwoord aan voor het VHB Portaal. Kies er hieronder een; je huidige wachtwoord blijft werken tot je dat doet."],
    knop: { tekst: "Nieuw wachtwoord kiezen", url: o.link, actie: true },
    voet: "De link werkt één uur en is eenmalig. Vroeg je dit niet aan? Dan kun je deze mail negeren, er verandert niets aan je account.",
  });
  return { onderwerp: "VHB Portaal: nieuw wachtwoord instellen", html, text };
};
