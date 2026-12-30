/**
 * Een ziekmelding registreren: de controles, het record, het logboek, welke
 * diensten er openvallen, en wie van de planning het hoort. Het adres, POST
 * /api/leave/sick-report, staat in verlofRoutes.ts.
 *
 * De volgorde ligt vast: eerst wat er ingevuld is, dan de persoon, dan een
 * melding die er al staat. Pas daarna wordt er bewaard, en de planning hoort
 * het als laatste. Een ziekmelding aanpassen, intrekken of verwijderen gaat via
 * de andere adressen in verlofRoutes.ts.
 */
import crypto from "node:crypto";
import { uitersteVerlofdag } from "../../shared/verlofGrens.js";
import { type BeslisActor, actorReq, viewUrl } from "./collectie.js";
import { sendEmail } from "./email.js";
import { DAG_DMJ, PERIODE_DMJ, brusselsDay, isActieveStaf } from "./helpers.js";
import { bouwZiekmeldingMail } from "./mailTeksten.js";
import { recordUrl } from "./meldingen.js";
import { sendPushToUsers } from "./push.js";
import { getLeaveData, getPlanningData, getUsersData, logActivity, saveLeaveData } from "./storage.js";
import type { AppUser } from "./types.js";
import { MAX_TOELICHTING } from "./verlofControle.js";

/** De periode van de melding: zonder startdatum vandaag, zonder einddatum één
 *  dag. Of waarom ze niet kan. */
const leesZiekteperiode = (invoer: { startDate?: unknown; endDate?: unknown }): { fout: { status: number; error: string } } | { startDate: string; endDate: string } => {
  // Echte kalendercheck, niet alleen het patroon: "2026-02-31" past in de
  // regex maar bestaat niet, en Date maakt er stilletjes 3 maart van — dan
  // klopt geen enkele vergelijking meer.
  const isoDay = (v: unknown): string | null => {
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
    const d = new Date(`${v}T00:00:00`);
    return Number.isFinite(d.getTime()) && d.toLocaleDateString("en-CA") === v ? v : null;
  };
  // brusselsDay, niet de UTC-dag: een ziekmelding zonder expliciete datum
  // om 00:30 Brusselse tijd hoort op vandáág te landen — met de UTC-dag
  // belandde ze op gisteren en bleef de dienst van vandaag ingevuld staan.
  const todayLocal = brusselsDay(new Date().toISOString()); // yyyy-mm-dd, Brusselse dag
  if (invoer.startDate != null && !isoDay(invoer.startDate)) {
    return { fout: { status: 400, error: "Ongeldige startdatum." } };
  }
  if (invoer.endDate != null && !isoDay(invoer.endDate)) {
    return { fout: { status: 400, error: "Ongeldige einddatum." } };
  }
  const startDate = isoDay(invoer.startDate) ?? todayLocal;
  const endDate = isoDay(invoer.endDate) ?? startDate;
  if (endDate < startDate) return { fout: { status: 400, error: "Einddatum ligt vóór de startdatum." } };
  // Cap op de periode: één tikfout in het jaartal ("2027" i.p.v. "2026")
  // zette iemand anders permanent ziek in het hele rooster. Een jaar is
  // ruim genoeg voor langdurige ziekte; langer kan altijd via verlengen.
  const spanDagen = Math.round((new Date(`${endDate}T00:00:00`).getTime() - new Date(`${startDate}T00:00:00`).getTime()) / 86400000);
  if (spanDagen > 366) {
    return { fout: { status: 400, error: "Ziekteperiode is langer dan een jaar, controleer de datums (tikfout in het jaartal?)." } };
  }
  // Zelfde uiterste einddatum als elk verlof (regel Jarno 02-10): tot en met
  // 31 december van volgend jaar. Langer ziek = later verlengen.
  if (endDate > uitersteVerlofdag(todayLocal)) {
    return { fout: { status: 400, error: `Een ziekmelding kan tot en met ${DAG_DMJ(uitersteVerlofdag(todayLocal))} lopen.` } };
  }
  return { startDate, endDate };
};

// Welke diensten vallen door deze ziekte open? Per dag van de periode de
// ingeplande dienst(en) van de chauffeur — dat is wat de planner meteen
// wil weten (verzoek Jarno 04-08). Gesplitste diensten = meerdere
// planning-rijen met hetzelfde nummer → dedupliceren per dag.
// ÁLLE maanden van de periode enumereren, niet alleen start- en eindmaand:
// bij een ziekte over drie maanden verzweeg de mail anders de middelste
// maand — zonder enige aanwijzing dat er iets ontbrak.
const openvallendeDiensten = async (forUserId: string, startDate: string, endDate: string): Promise<Map<string, string[]>> => {
  const zichtMaanden: string[] = [];
  for (let m = startDate.slice(0, 7); m <= endDate.slice(0, 7); ) {
    zichtMaanden.push(m);
    const [jr, mnd] = m.split("-").map(Number);
    m = mnd === 12 ? `${jr + 1}-01` : `${jr}-${String(mnd + 1).padStart(2, "0")}`;
  }
  const planningChunks = await Promise.all(zichtMaanden.map((m) => getPlanningData({ driverId: forUserId, monthIso: m })));
  const dagDiensten = new Map<string, string[]>(); // datum → dienstnummers
  for (const s of planningChunks.flat() as any[]) {
    // Zelf óók op chauffeur filteren, niet alleen op het storage-filter
    // vertrouwen — een dienst van een collega in deze mail zet de planner
    // op het verkeerde been.
    if (String(s.driverId ?? "") !== forUserId) continue;
    const d = String(s.date ?? "");
    if (d < startDate || d > endDate) continue;
    const nummer = String(s.line ?? "").trim();
    if (!nummer) continue;
    const lijst = dagDiensten.get(d) ?? [];
    if (!lijst.includes(nummer)) dagDiensten.set(d, [...lijst, nummer]);
  }
  return dagDiensten;
};

// De hele planning waarschuwen. Push gaat niet naar wie het zelf
// registreerde (een melding over je eigen klik is ruis), maar de mail
// wél — die dient als vastlegging in de mailbox, en de registrerende
// planner wil hem juist óók (verzoek Jarno 04-08).
const verwittigPlanning = async ({ actor, users, forUserId, target, period, dagDiensten, leaveId }: {
  actor: BeslisActor; users: AppUser[]; forUserId: string; target: AppUser; period: string; dagDiensten: Map<string, string[]>; leaveId: string;
}): Promise<void> => {
  const selfId = String(actor.id);
  const dagLabel = (iso: string) =>
    new Date(`${iso}T00:00:00`).toLocaleDateString("nl-BE", { weekday: "short", day: "numeric", month: "short" });
  const openDiensten = [...dagDiensten.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([d, nummers]) => ({ label: dagLabel(d), nummers: nummers.join(" / ") }));

  const planningRollen = users.filter(isActieveStaf);
  const beslissers = planningRollen.filter((u) => String(u.id) !== selfId);
  await sendPushToUsers(beslissers.map((u) => String(u.id)), {
    title: "Ziekmelding",
    soort: "verlof",
    body: `${target.name} is ziek gemeld voor ${period}.`,
    url: viewUrl("ziekte"),
  });
  // Per planner een eigen mail, rechtstreeks geadresseerd — géén BCC-batch.
  // sendEmail zet meerdere ontvangers in BCC (met noreply als To), en
  // Microsoft 365 filterde precies die vorm stilletjes weg: de testmail
  // (direct in To) kwam wél aan op hetzelfde adres (04-08). De BCC-vorm is
  // er tegen adressenlekken bij bulk naar alle chauffeurs; voor een handvol
  // planners die elkaars adres kennen is los versturen veiliger én leest de
  // mail normaal. Volgorde: één voor één, fouten loggen maar niet blokkeren.
  // Alleen admins krijgen de mail (Jarno 06-10: "ziektemelding mag
  // algemeen uitstaan, behalve voor admin"); planners houden de push.
  // De mailsoort moet in Beheer › Mails aanstaan.
  const recipients = planningRollen.filter((u) => u.role === "admin" && u.email).map((u) => u.email as string);
  // Openstaande diensten in de mail (zelfde term als het scherm): "do 6 aug, 4407". Geen diensten in
  // de periode (ziek op vrije dagen) → dat óók gewoon zeggen, dan hoeft de
  // planner het rooster niet open te doen om niets te vinden.
  // De toelichting gaat BEWUST niet mee (mailtranche 25-09): dat is
  // medische informatie die niet in mailboxen hoort; ze staat in het portaal.
  const actorNaam = actor.name || "Planning";
  const { onderwerp, html, text } = bouwZiekmeldingMail({
    naam: target.name,
    periode: period,
    gemeldDoor: actorNaam,
    openDiensten: openDiensten.map((o) => `${o.label}, ${o.nummers}`),
    // De melding zelf op het scherm Ziekte, daar staan de knoppen om de
    // diensten te herverdelen (tot 30-12 was dit het scherm Vandaag).
    doelPad: recordUrl("ziekte", leaveId),
  });
  for (const adres of recipients) {
    await sendEmail({
      to: [adres],
      context: `sick:${forUserId}`,
      soort: "ziekmelding",
      door: actorNaam,
      subject: onderwerp,
      text,
      html,
    });
  }
};

// Ziekmelding: aparte, directe flow (géén goedkeuring — de chauffeur ís al
// ziek). Maakt een reeds-goedgekeurd 'ziekte'-verlofrecord zodat de dag
// meteen als onbeschikbaar telt in Maandplanning/Dekking, en waarschuwt de
// planning via push + mail. BEWUST alleen planner/admin: ziekmelding komt
// telefonisch bij de planning binnen, die registreert het — een chauffeur
// mag zichzelf niet ziek (in)plannen.
/** De ziekmelding-kern (validatie, dedupe, record, log, openvallende
 *  diensten, pushes en mails) achter POST /api/leave/sick-report. */
export async function registreerZiekmeldingIntern(
  invoer: { userId: unknown; startDate?: unknown; endDate?: unknown; comment?: unknown },
  actor: BeslisActor,
): Promise<{ fout: { status: number; error: string } } | { leave: any; period: string; targetName: string; openDienstenIso: Array<{ date: string; nummers: string[] }> }> {
    const forUserId = String(invoer.userId ?? "");
    if (!forUserId) return { fout: { status: 400, error: "Kies de chauffeur die ziek is." } };

    const periode = leesZiekteperiode(invoer);
    if ("fout" in periode) return periode;
    const { startDate, endDate } = periode;
    const comment = String(invoer.comment ?? "").slice(0, MAX_TOELICHTING);

    const users = await getUsersData();
    const target = users.find((u) => String(u.id) === forUserId);
    if (!target) return { fout: { status: 400, error: "Onbekende gebruiker." } };
    // Alleen actieve chauffeurs: een admin, planner of ex-medewerker ziek
    // melden registreert gezondheidsdata op de verkeerde plek.
    if (target.role !== "chauffeur" || target.isActive === false) {
      return { fout: { status: 400, error: "Ziek melden kan alleen voor een actieve chauffeur." } };
    }

    const previousLeave = await getLeaveData();
    // Duplicaat-/overlapcheck: een tweede ziekmelding over (deels) dezelfde
    // periode maakt geen extra record maar verwijst naar het bestaande —
    // verlengen of corrigeren gaat via Beheer › Ziekte.
    const overlappend = previousLeave.find((l: any) =>
      l?.status === "approved" && l?.type === "ziekte" && String(l.userId) === forUserId &&
      String(l.startDate) <= endDate && startDate <= String(l.endDate),
    );
    if (overlappend) {
      const p = PERIODE_DMJ(overlappend.startDate, overlappend.endDate);
      return { fout: { status: 409, error: `${target.name} staat al ziek gemeld voor ${p}. Pas die melding aan via Beheer › Ziekte.` } };
    }

    const record = {
      id: crypto.randomUUID(),
      userId: forUserId,
      startDate,
      endDate,
      type: "ziekte" as const,
      status: "approved" as const,
      comment,
      createdAt: new Date().toISOString(),
      decidedAt: new Date().toISOString(),
    };
    // Alleen het nieuwe record schrijven — géén snapshot-herschrijf van de
    // hele tabel: die draaide een gelijktijdige verlofbeslissing van een
    // collega-planner stil terug naar de stand van dit request.
    await saveLeaveData([record]);

    const period = PERIODE_DMJ(startDate, endDate);
    await logActivity(actorReq(actor), "leave", "Ziekmelding", `${target.name} ziek gemeld voor ${period} (door ${actor.name}).`, { type: "leave", id: record.id });

    const dagDiensten = await openvallendeDiensten(forUserId, startDate, endDate);
    await verwittigPlanning({ actor, users, forUserId, target, period, dagDiensten, leaveId: record.id });

    return {
      leave: record,
      period,
      targetName: target.name,
      // ISO-variant van de openvallende diensten (rauwe datum); de
      // label-variant leeft alleen intern (mail). Sinds 22-11 zonder lezer.
      openDienstenIso: [...dagDiensten.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([d, nummers]) => ({ date: d, nummers })),
    };
}
