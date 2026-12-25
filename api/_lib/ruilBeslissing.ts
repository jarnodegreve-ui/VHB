/**
 * De beslissing over één dienstruil: mag deze persoon dit, kan het nog, wat
 * verhuist er in de planning, en wie hoort ervan. Het adres, PATCH
 * /api/swaps/:id, staat in ruilRoutes.ts.
 *
 * De volgorde is de bescherming, dus dit blijft één geheel. Pas na alle
 * controles verhuist er iets in de planning, en pas daarna verandert de stand
 * van de ruil, op voorwaarde dat ze intussen niet wisselde. Logboek, melding
 * en mail komen als laatste.
 *
 * POST /api/swaps bewaart een hele lijst en beslist daarbij op een eigen
 * manier, in ruilRoutes.ts, ruilBewaarGoedkeuren.ts en ruilBewaarWissels.ts.
 */
import { RUIL_WEIGERING, STAF_BESLIS_STATUSSEN, beoordeelStafOvergang, magRuilOvergang, ruilLogStappen, ruilVoertDoor } from "../../shared/ruilOvergangen.js";
import { bordBenenVan } from "./codeDienst.js";
import { type BeslisActor, actorReq } from "./collectie.js";
import { DAG_KORT, isActieveStaf } from "./helpers.js";
import { recordUrl } from "./meldingen.js";
import { meldingenPerTekst, naamVoorMelding, ruilBeslisMelding, ruilValidatieMelding } from "./meldingTeksten.js";
import { sendPushToUsers } from "./push.js";
import { mailRuilBeslissing } from "./ruilBeslisMail.js";
import { bewegingVan, draaiHalveDoorvoerTerug, naVerlorenStatuswissel, planningVoorMelding, voerRuilDoor, type PlanningBeweging } from "./ruilDoorvoer.js";
import { TERMINAL_SWAP_STATES, describeSwapCarry, dubbeleDienstInRijen, dubbeleInplanningFout, ruilAfwezigheidsFout, staleApprovalError } from "./ruilRegels.js";
import { getSwapsData, getUsersData, logActivity, revertSwapFromPlanning, schrijfSwapAlsStatus, swapToestandInPlanning } from "./storage.js";
import { isStafRol } from "./types.js";

/** De ruil-beslissing zelf (rolregels, state-machine, planning-doorvoer,
 *  opslag, log en pushes) achter PATCH /api/swaps/:id. Gedrag identiek aan
 *  de oude route-body. */
export async function beslisRuilIntern(opts: { id: string; status: string; ifStatus: string | null; actor: BeslisActor }): Promise<
  { fout: { status: number; error: string; currentStatus?: string } } | { swap: any; melding: string }
> {
    const { id, status, ifStatus, actor } = opts;
    const all = await getSwapsData();
    const current = all.find((s) => String(s.id) === id);
    if (!current) {
      return { fout: { status: 404, error: "Deze dienstruil bestaat niet (meer), mogelijk net ingetrokken." } };
    }
    if (ifStatus && String(current.status) !== ifStatus) {
      return { fout: { status: 409, error: `Deze ruil is intussen al '${current.status}', de lijst is ververst.`, currentStatus: String(current.status) } };
    }

    // Wie welke overgang mag: één tabel per partij (shared/ruilOvergangen.ts),
    // dezelfde als de lijstroute.
    const role = actor.role;
    const selfId = String(actor.id);
    const staf = isStafRol(role);
    if (!staf) {
      // Alleen de aangezochte collega mag een openstaande ruil accepteren
      // of weigeren — zelfde regels als de array-route. Daarnaast mag de
      // AANVRAGER zijn eigen ruil intrekken zolang die nog open staat
      // (pending of accepted-maar-nog-niet-goedgekeurd): verlof kon dat al,
      // dienstruil dwong een belletje naar de planner af.
      const isTarget = String(current.targetDriverId ?? "") === selfId && String(current.requesterId) !== selfId;
      const isRequester = String(current.requesterId) === selfId;
      const toegestaan = (isTarget && magRuilOvergang("collega", current.status, status))
        || (isRequester && magRuilOvergang("aanvrager", current.status, status));
      if (!toegestaan) {
        return { fout: { status: 403, error: "Niet toegestaan: je mag een aan jou gerichte, openstaande ruil accepteren of weigeren, of je eigen openstaande aanvraag intrekken." } };
      }
    } else if (status !== String(current.status)) {
      // De redenen van een weigering, in de volgorde van vóór de tabel:
      //  - 'accepted' ís de instemming van de aangezochte collega: geen enkele
      //    stafrol schrijft hem. Zonder die regel kon een planner in twee
      //    stappen (pending → accepted → approved) instemming vervalsen,
      //    inclusief de push "<collega> accepteerde de ruil" naar de aanvrager;
      //  - goedkeuren zonder de instemming van de collega mag alleen een admin;
      //  - uit een afgehandelde status is geen overgang meer toegestaan;
      //  - afhandelen kan een planner alleen wat goedgekeurd is (01-10). Een
      //    admin mag een open ruil rechtstreeks afhandelen, en dat loopt dan
      //    als een echte goedkeuring (zie `voertDoor` hieronder).
      const oordeel = beoordeelStafOvergang(role === "admin" ? "admin" : "planner", current.status, status);
      if (!oordeel.ok) return { fout: { status: oordeel.status, error: oordeel.error } };
    } else if (!STAF_BESLIS_STATUSSEN.includes(status)) {
      // Geen wissel (zelfde status): deze route liet dat altijd door, behalve
      // voor een status die geen beslissing is.
      return { fout: { status: 400, error: RUIL_WEIGERING.ongeldig } };
    }

    // State-machine: uit een afgehandelde status (geweigerd/geannuleerd/
    // voltooid) is geen overgang meer toegestaan (rejected → approved was zo
    // mogelijk).
    if (status !== current.status && TERMINAL_SWAP_STATES.has(String(current.status))) {
      return { fout: { status: 409, error: "Deze dienstruil is al afgehandeld en kan niet meer van status veranderen." } };
    }

    // Halve doorvoer (planning al gewisseld, status nooit opgeslagen — DB-hik
    // tussen de twee writes): de checks hieronder zagen de dienst dan bij de
    // collega en gaven 409 op élke nieuwe poging, terwijl afwijzen niets
    // terugdraaide (controle-ronde 27-08, bevinding 8). Eén blik op de
    // planning maakt goedkeuren idempotent en afwijzen herstellend.
    //
    // Alleen voor een beslissing van de planning (01-10). Een chauffeur leest
    // en raakt de planning nooit: 'rejected' is ook wat de aangezochte collega
    // stuurt met de knop Weigeren, en stond de dienst intussen al bij hem
    // (de planner zette ze er via de import, of een andere ruil werd
    // goedgekeurd), dan schoof zijn weigering ze stil terug naar de aanvrager,
    // tegen de Excel in.
    //
    // `voertDoor`: de overgang die de wissel in de planning zet. Goedkeuren,
    // en het rechtstreeks afhandelen van een open ruil door een admin: dat is
    // een goedkeuring gevolgd door een afhandeling, met dezelfde controles,
    // dezelfde doorvoer, hetzelfde beslismoment, dezelfde logregel en dezelfde
    // melding. Geen enkele weg schrijft 'completed' zonder die doorvoer.
    const voertDoor = ruilVoertDoor(current.status, status);
    const stafWijstAf = staf && status === "rejected" && current.status !== "approved";
    const alDoorgevoerd = staf && (voertDoor || stafWijstAf)
      ? (await swapToestandInPlanning(current)) === "doorgevoerd"
      : false;

    if (voertDoor && alDoorgevoerd) {
      const dubbelFout = await dubbeleDienstInRijen(current);
      if (dubbelFout) return { fout: { status: 409, error: dubbelFout } };
    } else if (voertDoor) {
      // Exclusiviteit: de aanvrager moet de dienst nog hebben.
      const stale = await staleApprovalError(current, all);
      if (stale) return { fout: { status: 409, error: stale } };
      // Zelfde afwezigheids-hercheck als de array-route: wie ziek gemeld is
      // sinds het indienen, mag de dienst niet alsnog toegeschoven krijgen.
      const afwFout = await ruilAfwezigheidsFout(current);
      if (afwFout) return { fout: { status: 409, error: afwFout } };
      const dubbelFout = await dubbeleInplanningFout(current, { swaps: all });
      if (dubbelFout) return { fout: { status: 409, error: dubbelFout } };
    }

    // Planning-doorvoer VÓÓR de statuswijziging. movePlanningRows filtert op
    // de huidige eigenaar en is daardoor idempotent: een tweede poging
    // verplaatst niets extra. Andersom (eerst opslaan) liet een mislukte
    // tweede leg een hálve wissel achter terwijl de ruil al op 'approved'
    // stond — en dan blokkeerde de ifStatus-guard elke nieuwe poging, zodat
    // alleen handmatig sleutelen in de database het nog rechttrok.
    //
    // Terugdraaien geldt voor élke overgang die betekent "gaat toch niet
    // door": annuleren én afwijzen. Alleen 'completed' laat de wissel staan,
    // want dat betekent juist dat hij is uitgevoerd. Stond hier eerst enkel
    // 'cancelled', waardoor approved → rejected de dienst bij de collega liet
    // staan terwijl de replay hem bij de volgende import weer terugzette.
    //
    // `beweging`: wat deze beslissing zelf verplaatste, voor als de
    // statuswissel hieronder verliest van een gelijktijdige beslissing.
    let carry: string | undefined;
    let beweging: PlanningBeweging | null = null;
    if (voertDoor) {
      if (alDoorgevoerd) {
        carry = "wissel stond al in de planning (herstel na een eerdere halve doorvoer)";
      } else {
        const { r, aangebodenNietGevonden } = await voerRuilDoor(current);
        // Zelfde concurrency-vangnet als de array-route: 0 verplaatste rijen
        // mét dienst-info = planning wijzigde tussen check en doorvoer → 409
        // i.p.v. half goedkeuren met een logwaarschuwing. De terugdienst is
        // dan niet aangeraakt (voerRuilDoor): de planning staat zoals ervoor.
        if (aangebodenNietGevonden) {
          return { fout: { status: 409, error: "De planning is intussen gewijzigd, de dienst staat niet meer op naam van de aanvrager. Vernieuw de pagina en beoordeel opnieuw." } };
        }
        carry = describeSwapCarry(current, r, "doorgevoerd", await bordBenenVan(current, r));
        beweging = bewegingVan("doorgevoerd", r);
      }
    } else if (staf && (status === "cancelled" || status === "rejected")) {
      if (current.status === "approved") {
        const r = await revertSwapFromPlanning(current);
        carry = describeSwapCarry(current, r, "teruggedraaid", await bordBenenVan(current, r));
        beweging = bewegingVan("teruggedraaid", r);
      } else if (alDoorgevoerd) {
        // Afwijzen van een ruil die nooit goedgekeurd raakte maar al in de
        // rijen staat: alleen wat het bord niet zelf zo toont gaat terug.
        ({ carry, beweging } = await draaiHalveDoorvoerTerug(current, { swaps: all }));
      }
    }

    // 'accepted' is een tussenstap (collega akkoord), nog géén beslismoment —
    // decidedAt hoort pas bij een definitieve beslissing (zelfde semantiek
    // als de array-route/UI).
    //
    // 'completed' (knop Afhandelen) is evenmin een beslissing: de wissel is al
    // goedgekeurd en doorgevoerd, hij wordt alleen administratief weggezet.
    // Het beslismoment van de goedkeuring blijft dus staan. De heropbouw-
    // replay, de maandplanning-overlay, de dekking en de ruil-badge spelen
    // goedgekeurde én afgehandelde ruilen af in volgorde van decidedAt; een
    // overschreven moment zette de eerste schakel van een doorgeefketting
    // (A → B, daarna B → C) achteraan, waardoor de dienst na een heropbouw
    // terugviel op B. Het afhandelmoment zelf staat in het activiteitenlog
    // ("Dienstruil voltooid"). Een admin die een open ruil rechtstreeks
    // afhandelt keurt in dezelfde beweging goed: dat is wél een beslismoment.
    const behoudtBeslismoment = status === "accepted" || (status === "completed" && !voertDoor);
    const updated = behoudtBeslismoment
      ? { ...current, status }
      : { ...current, status, decidedAt: new Date().toISOString() };
    // Compare-and-set op de status die deze handler las (01-10): besliste
    // iemand anders intussen, dan raakt de schrijfactie geen rij, blijft de
    // rij zoals ze is en gaat de planning terug naar wat bij de werkelijke
    // status hoort. De `ifStatus`-controle hierboven zag alleen de
    // momentopname van het begin.
    if (!(await schrijfSwapAlsStatus(updated, String(current.status)))) {
      return { fout: await naVerlorenStatuswissel({ swap: current, beweging, logReq: actorReq(actor) }) };
    }

    const usersForLog = await getUsersData();
    const userName = (uid: string) => usersForLog.find((u) => String(u.id) === String(uid))?.name || `Onbekende gebruiker (${uid})`;
    const actionLabels: Record<string, string> = {
      accepted: "Dienstruil geaccepteerd",
      approved: "Dienstruil goedgekeurd",
      rejected: "Dienstruil afgewezen",
      cancelled: "Dienstruil geannuleerd",
      completed: "Dienstruil voltooid",
    };
    // De tekst van de meldingen (api/_lib/meldingTeksten.ts): per ontvanger wat
    // er voor hem verandert. Wie een melding krijgt, de soort en de url zijn
    // die van altijd; `action` blijft de logactie.
    const meldingNamen = { aanvrager: naamVoorMelding(usersForLog, current.requesterId), collega: naamVoorMelding(usersForLog, current.targetDriverId) };
    const meldingPlanning = planningVoorMelding(voertDoor && alDoorgevoerd, beweging);
    // Eén stap per overgang; rechtstreeks afhandelen zet er twee (goedkeuring,
    // daarna afhandeling), zie ruilLogStappen. De doorvoer hoort bij de eerste.
    let action = "Dienstruil bijgewerkt";
    for (const [i, stap] of ruilLogStappen(String(current.status), status).entries()) {
      action = actionLabels[stap.naar] ?? "Dienstruil bijgewerkt";
      await logActivity(actorReq(actor), "swaps", action, `${userName(String(current.requesterId))}, dienstruil (${stap.van} → ${stap.naar}).${carry && i === 0 ? ` ${carry}` : ""}`, { type: "swap", id });

      // 'completed' = de planning zet een doorgevoerde wissel administratief weg
      // (knop Afhandelen, Jarno 17-09). Voor de chauffeurs verandert er niets,
      // dus geen melding: dat zou een tweede "ruil goedgekeurd"-bericht zijn.
      const betrokkenen = stap.naar === "completed" ? [] : [String(current.requesterId), String(current.targetDriverId ?? "")]
        .filter((uid) => uid && uid !== selfId);
      // Dezelfde ontvangers, elk met zijn eigen tekst: wie dezelfde tekst
      // krijgt gaat samen in één verzending. Twee teksten vertrekken samen,
      // niet na elkaar: zoals vroeger (één verzending voor beide chauffeurs)
      // staat elke melding er dan op hetzelfde moment, en een verzending die
      // traag is of omvalt houdt die van de andere chauffeur niet tegen.
      const perTekst = meldingenPerTekst(betrokkenen, (uid) => ruilBeslisMelding(
        { ruil: current, namen: meldingNamen, van: stap.van, naar: stap.naar, doorStaf: staf, planning: i === 0 ? meldingPlanning : null },
        uid,
      ));
      await Promise.all(perTekst.map((melding) => sendPushToUsers(melding.userIds, {
        title: melding.titel,
        soort: "ruil",
        body: melding.body,
        url: recordUrl("ruil-verzoeken", current.id),
      })));
      // Besliste de planning, dan krijgen de aanvrager en de collega ook een
      // mail (27-11, vraag Jarno; soort ruil-beslissing, uit te zetten in
      // Beheer › Mails). Zelfde gegevens als de push hierboven; de mail houdt
      // de beslissing nooit tegen.
      await mailRuilBeslissing({
        ruil: current, namen: meldingNamen, van: stap.van, naar: stap.naar, doorStaf: staf,
        planning: i === 0 ? meldingPlanning : null, actorId: selfId, door: userName(selfId), users: usersForLog,
      });
    }
    // Geaccepteerd = validatie nodig → beslissers een seintje (zie array-route).
    if (status === "accepted") {
      const beslissers = usersForLog
        .filter((u) => isActieveStaf(u) && String(u.id) !== selfId)
        .map((u) => String(u.id));
      const validatie = ruilValidatieMelding(current, meldingNamen);
      await sendPushToUsers(beslissers, {
        title: validatie.titel,
        soort: "ruil",
        body: validatie.body,
        url: recordUrl("ruil-verzoeken", current.id),
      });
    }

    return { swap: updated, melding: `${action}, ${userName(String(current.requesterId))}${current.shiftLine ? ` · dienst ${current.shiftLine} op ${current.shiftDate ? DAG_KORT(String(current.shiftDate)) : "?"}` : ""}.` };
}
