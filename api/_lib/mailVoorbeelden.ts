import { bouwUitnodigingMail, bouwVerlofBeslissingMail, bouwVervaldatumMail, bouwWelkomMail, portalUrl, type MailTekst } from "./email.js";
import { bouwBackupIntegriteitMail, bouwBackupWeekkopieMail, bouwDringendeUpdateMail, bouwOverzichtMail, bouwRestoreProefMail, bouwRuilaanvraagMail, bouwRuilBeslissingMail, bouwTestMail, bouwTweedeStapMail, bouwTweedeStapZonderFactorMail, bouwWachtwoordMail, bouwZiekmeldingMail } from "./mailTeksten.js";

/**
 * Voorbeeld van elke mailsoort voor Beheer › Mails: de échte bouwer van die
 * mail (api/_lib/email.ts en mailTeksten.ts), met vaste voorbeeldgegevens. Hier
 * staat dus geen mailtekst meer, alleen de gegevens; vroeger was dit een
 * handgeschreven spiegel van de echte teksten en liep die stil achter
 * (nr. 34). src/mailVoorbeelden.test.ts bewaakt dat het zo blijft.
 */
export const voorbeeldMail = (soort: string): MailTekst | null => {
  const url = portalUrl();
  switch (soort) {
    case "welkom":
      return bouwWelkomMail({ name: "Sofie", actionLink: url, geldigTot: "2026-10-07T14:05:00.000Z" });
    case "uitnodiging":
      return bouwUitnodigingMail({ naam: "Sofie Peeters", email: "sofie.peeters@voorbeeld.be", link: url, geldigTot: "2026-10-07T14:05:00.000Z" });
    case "wachtwoord":
      return bouwWachtwoordMail({ link: url });
    case "verlof-beslissing":
      return bouwVerlofBeslissingMail({
        recipientName: "Jan",
        decidedByName: "Els Goossens",
        typeLabel: "Betaald verlof",
        startDate: "2026-10-06",
        endDate: "2026-10-10",
        action: "rejected",
        reden: "Die week zijn er al te veel collega's vrij. Probeer de week erna.",
      });
    case "ziekmelding":
      return bouwZiekmeldingMail({ naam: "Dirk Maes", periode: "02/09/2026 t/m 03/09/2026", gemeldDoor: "Els Goossens", openDiensten: ["wo 2 sep, 4407", "do 3 sep, 4408"], doelPad: "/beheer/ziekte/voorbeeld" });
    case "ruilaanvraag":
      return bouwRuilaanvraagMail({
        aanvrager: "Dirk Maes",
        collega: "Jan Peeters",
        dienst: "dienst 2101 op 16/10/2026",
        tegenprestatie: "dienst 2306 op 18/10/2026",
        reden: "Trouwfeest van mijn zus.",
        overname: false,
        doelPad: "/dienstruil/voorbeeld",
      });
    case "ruil-beslissing":
      return bouwRuilBeslissingMail({
        uitkomst: "goedgekeurd",
        ontvanger: "Jan Peeters",
        zin: "Goedgekeurd: je rijdt dienst 2101 op vr 16 okt, Dirk Maes rijdt dienst 2306 op zo 18 okt.",
        aanvrager: "Dirk Maes",
        collega: "Jan Peeters",
        dienst: "dienst 2101 op 16/10/2026",
        tegenprestatie: "dienst 2306 op 18/10/2026",
        overname: false,
        doelPad: "/dienstruil/voorbeeld",
      });
    case "dringende-update":
      return bouwDringendeUpdateMail({
        titel: "Onderhoud aan boordcomputers",
        inhoud: "Alle bussen krijgen dit weekend een software-update. Laat de bus na je dienst aan de laadpaal staan.",
        doelPad: "/updates",
      });
    case "vervaldatum":
      return bouwVervaldatumMail({ name: "Dirk", soortLabel: "Code 95", validUntil: "2026-10-25", dagen: 30 });
    case "weekoverzicht":
      return bouwOverzichtMail({
        naam: "weekoverzicht",
        impact: "3 meldingen, 2 toestellen",
        toon: "aandacht",
        venster: "7 dagen",
        cijfers: [
          { label: "Actieve gebruikers", waarde: "31" },
          { label: "Verlof", waarde: "4 nieuw, 3 beslist, 2 open" },
          { label: "Dienstruil", waarde: "2 nieuw, 1 uitgevoerd, 1 open" },
        ],
        lijsten: [{ kop: "Documenten (binnen 60 dagen)", items: ["Dirk Maes, Code 95 verloopt over 12 dagen (07/10/2026)"] }],
        meldingen: ["2× [error-toast] Kon planning niet laden (/)", "1× [window.onerror] TypeError: x is undefined (/rooster)"],
        soorten: 2,
      });
    case "testmail":
      return bouwTestMail({ afzender: "\"VHB Portaal\" <noreply@vhbportaal.com>", verstuurdOp: "25/09/2026 14:02" });
    case "backup-integriteit":
      return bouwBackupIntegriteitMail({ filename: "vhb-backup-2026-09-25.json", bevindingen: ["collectie users is leeg", "geen admin-account in de export"] });
    case "backup-weekkopie":
      return bouwBackupWeekkopieMail({ filename: "vhb-backup-2026-09-27.json", exportedAt: "2026-09-27T01:30:00.000Z" });
    case "restore-proef":
      return bouwRestoreProefMail({ filename: "vhb-backup-2026-09-30.json", bevindingen: ["teruglezen mislukt: Unexpected end of JSON input"] });
    case "tweede-stap":
      return bouwTweedeStapMail({ inschrijvingen: [{ naam: "Els Goossens", rol: "planner", bevestigdOp: "2026-12-04T13:02:00.000Z", eerste: true }] });
    // Tweede mail van de soort tweede-stap (controle-ronde 09-12, nr. 2): geen
    // eigen regel in MAIL_SOORTEN, dus Beheer › Mails toont hem niet (de route
    // dient alleen de soorten uit die lijst). Hier staat hij voor wie de
    // bouwers naar HTML rendert, en src/mailVoorbeelden.test.ts eist elke bouwer.
    case "tweede-stap-zonder-factor":
      return bouwTweedeStapZonderFactorMail({ naam: "Els Goossens", rol: "planner", moment: "2026-12-09T08:14:00.000Z" });
    default:
      return null;
  }
};
