import { WISSEL_EERST_TERUG } from "../../shared/coverageGaps.js";
import { dagtypeVanDag } from "../../shared/dagtype.js";
import { bordVanDag } from "./codeDienst.js";
import { type BeslisActor, ISO_DAY_RE, actorReq, viewUrl } from "./collectie.js";
import { dubbeleInplanningen, onbekendeCodeFout } from "./dubbeleInplanning.js";
import { DAG_DMJ, afwezigOp, brusselsDay, isTakeoverCode, sortedNameToken, toLookupToken } from "./helpers.js";
import { dienstToegewezenTekst } from "./meldingTeksten.js";
import { sendPushToUsers } from "./push.js";
import { ruilAfwezigheidsFout } from "./ruilRegels.js";
import { getLeaveData, getPlanningCodesData, getPlanningMatrixRows, getServiceSegments, getServicesData, getShiftsOnDate, getSwapsData, getUsersData, insertPlanningRows, laadDagtypeKalender, logActivity, saveMatrixRowAssignments } from "./storage.js";

// --- Onbemande dienst toewijzen (vanuit Dekking) ----------------------------
//
// Een gat in de dekking = een verwachte dienst die op die dag op níémand
// staat. De dienstwissel kan daar niets mee (die verplaatst een bestaande
// rij); tot nu kon zo'n gat alleen via een nieuwe Excel-upload gevuld worden.
// Deze route schrijft de toewijzing in de planning-matrix (de bron waaruit
// elke heropbouw genereert — zo overleeft ze "opnieuw opbouwen") én zet de
// dienstblokken direct in de planning. Een nieuwe Excel-import vervangt de
// matrix en dus ook deze toewijzing: bewust, de Excel is dan de waarheid en
// het gat verschijnt gewoon weer in de dekking.
/** Onbemande dienst toewijzen (matrix + planning + log + push) achter
 *  POST /api/planning/assign-service.
 *  Gedrag identiek aan de oude route-body. */
export async function wijsDienstToeIntern(invoer: { date: unknown; serviceNumber: unknown; driverId: unknown }, actor: BeslisActor): Promise<
  { fout: { status: number; error: string } } | { rows: number; serviceNumber: string; driverName: string; date: string }
> {
    const date = String(invoer.date ?? "").trim();
    const serviceNumber = String(invoer.serviceNumber ?? "").trim();
    const driverId = String(invoer.driverId ?? "").trim();
    if (!ISO_DAY_RE.test(date)) return { fout: { status: 400, error: "Ongeldige datum (JJJJ-MM-DD verwacht)." } };
    if (!serviceNumber || !driverId) return { fout: { status: 400, error: "Kies de dienst én de chauffeur." } };

    // De planningscodes en de ruilen gaan mee voor het bord van die dag (zie
    // de bordcontrole verderop); in dezelfde beweging, dus geen extra ronde.
    const [users, services, matrixRows, dayRows, codes, swaps, kalender] = await Promise.all([
      getUsersData(),
      // Het dienstoverzicht zoals het op díe dag geldt (versies, 08-10).
      getServicesData({ datum: date }),
      getPlanningMatrixRows(),
      getShiftsOnDate(date),
      getPlanningCodesData(),
      getSwapsData(),
      laadDagtypeKalender(),
    ]);
    const matrixRow = (matrixRows as any[]).find((r) => String(r.source_date) === date);
    const driver = users.find((u) => String(u.id) === driverId);
    if (!driver || driver.isActive === false) return { fout: { status: 400, error: "De gekozen chauffeur bestaat niet (meer) of is inactief." } };

    const dienstToken = toLookupToken(serviceNumber);
    const service = (services as any[]).find((s) => toLookupToken(s.serviceNumber) === dienstToken);
    if (!service) return { fout: { status: 400, error: `Dienst ${serviceNumber} staat niet in het dienstoverzicht.` } };
    // De tijden van dát dagtype (10-10): een afwijking per dagtype geldt ook hier.
    const segments = getServiceSegments(service, dagtypeVanDag(date, matrixRow?.day_type, kalender).code);
    if (segments.length === 0) return { fout: { status: 400, error: `Dienst ${service.serviceNumber} heeft geen tijdsblokken in het dienstoverzicht, vul die eerst aan.` } };

    // De dienst moet écht onbemand zijn (tussen openen en klikken kan een
    // collega hem al ingevuld hebben) en de chauffeur mag die dag niets rijden.
    const houders = dayRows.filter((r) => toLookupToken(r.line) === dienstToken).map((r) => r.driverId);
    if (houders.length > 0) {
      return { fout: { status: 409, error: await alBemandFout({ dienst: String(service.serviceNumber), date, houders, users }) } };
    }
    // DE regel (api/_lib/dubbeleInplanning.ts): wie een dienst krijgt, mag die
    // dag geen andere hebben. Eerst wat in de planning-rijen staat, dan de
    // afwezigheid, dan de matrixcel en wat alleen het bord toont (zie verderop).
    const bord = bordVanDag(date, { rows: matrixRow ? [matrixRow] : [], users: users as any[], services: services as any[], codes: codes as any[], leave: [], swaps: swaps as any[], kalender });
    const conflicten = dubbeleInplanningen(() => ({ rijen: dayRows, bord }), [{ driverId, date, krijgt: service.serviceNumber }]);
    const heeftAl = conflicten.find((c) => c.bron === "rijen");
    if (heeftAl) return { fout: { status: 409, error: `${driver.name} rijdt op ${DAG_DMJ(date)} al dienst ${heeftAl.dienst}, dubbele inplanning kan niet.` } };
    const afwFout = await ruilAfwezigheidsFout({ requesterId: "", targetDriverId: driverId, swapType: "overname", shiftDate: date });
    if (afwFout) return { fout: { status: 409, error: afwFout } };

    // Matrix-rij van die dag: sleutel is de chauffeursnáám zoals de Excel die
    // schrijft — hergebruik een bestaande naamvariant van deze chauffeur als
    // die er is (accenten/volgorde), anders de naam uit gebruikersbeheer.
    if (!matrixRow) return { fout: { status: 409, error: `Er is geen geïmporteerde planning voor ${date}, importeer eerst de Excel.` } };
    const assignments: Record<string, string> = { ...(matrixRow.assignments ?? {}) };
    const eigenToken = toLookupToken(driver.name);
    const eigenSorted = sortedNameToken(driver.name);
    const bestaandeKey = Object.keys(assignments).find((k) => toLookupToken(k) === eigenToken || sortedNameToken(k) === eigenSorted);
    const huidigeCode = bestaandeKey ? String(assignments[bestaandeKey] ?? "").trim() : "";
    // Alleen een lege cel of een overneembare code (vrij/bv/tk/ta) mag
    // overschreven worden — zelfde regel als de overname bij dienstruil.
    if (huidigeCode && !isTakeoverCode(huidigeCode)) {
      return { fout: { status: 409, error: `${driver.name} staat op ${date} al op '${huidigeCode}' in de planning, die cel kan niet stil overschreven worden.` } };
    }
    // De matrixcel is vrij, maar wat zegt het BORD (controle 29-09)? Wie via
    // een wissel een code-dienst kreeg (schoolrit, bureau, garage) heeft geen
    // rijen in de planning en staat in de matrix nog op 'vrij': de cel werd
    // dan overschreven, de chauffeur reed twee diensten en het bord schoof de
    // nieuwe dienst door naar wie de wissel gaf. Zonder de afwezigheden, die
    // zijn hierboven al getoetst.
    const opBord = conflicten[0];
    if (opBord) {
      return { fout: { status: 409, error: opBord.bron === "onbekend"
        ? onbekendeCodeFout(driver.name, opBord)
        : `${driver.name} rijdt op ${DAG_DMJ(date)} al dienst ${opBord.dienst}, dubbele inplanning kan niet.` } };
    }
    assignments[bestaandeKey ?? driver.name] = String(service.serviceNumber);

    const nieuweRijen = segments.map((segment: any) => ({
      id: `${date}-${driver.id}-${service.serviceNumber}-${segment.segment}`,
      date,
      startTime: segment.startTime,
      endTime: segment.endTime,
      line: String(service.serviceNumber),
      busNumber: "",
      loopnr: segment.loopnr ?? "",
      driverId: String(driver.id),
    }));
    // Eerst de matrix (de bron), dan de planning-rijen. Faalt de tweede stap,
    // dan zet de eerstvolgende heropbouw de planning alsnog goed vanuit de
    // matrix — nooit andersom een rij zonder bron.
    await saveMatrixRowAssignments(String(matrixRow.id), assignments);
    await insertPlanningRows(nieuweRijen as any);

    await logActivity(
      actorReq(actor),
      "planning",
      "Dienst toegewezen",
      `Dienst ${service.serviceNumber} op ${DAG_DMJ(date)} toegewezen aan ${driver.name} (was onbemand). ${nieuweRijen.length} rij(en) toegevoegd; matrix bijgewerkt.`,
    );
    await sendPushToUsers([driverId], {
      title: "Dienst toegewezen",
      soort: "planning",
      // Weekdag, datum en de uren van elk deel: de rijen die hierboven op naam
      // van de chauffeur in de planning gezet zijn (meldingTeksten.ts).
      body: dienstToegewezenTekst({ dienst: service.serviceNumber, datum: date, delen: nieuweRijen }),
      url: viewUrl("rooster"),
    });
    return { rows: nieuweRijen.length, serviceNumber: String(service.serviceNumber), driverName: driver.name, date };
}

/**
 * Waarom een dienst die al op iemands naam staat niet toegewezen wordt. Rijdt
 * de houder echt, dan was iemand anders sneller en helpt vernieuwen. Is de
 * houder afwezig of uit dienst, dan toont de dekking de dienst als open en
 * blijft ze dat na het vernieuwen doen: dan zegt de melding wie wat moet doen.
 * Dezelfde regel als de dekking: alleen goedgekeurd, en niet op een voorbije dag.
 */
async function alBemandFout({ dienst, date, houders, users }: {
  dienst: string; date: string; houders: unknown[]; users: { id: string; name: string; isActive?: boolean }[];
}): Promise<string> {
    const leave = date < brusselsDay(new Date().toISOString()) ? []
      : (await getLeaveData({ endOnOrAfter: date })) as any[];
    const wie = houders.map((id) => {
      const account = users.find((u) => String(u.id) === String(id));
      return {
        naam: account?.name,
        // Een rij zonder chauffeur is geen verwijderd account: die blijft "iemand".
        weg: !!id && (!account || account.isActive === false),
        afwezig: !!id && !!afwezigOp(leave, String(id), date),
      };
    });
    const rijdt = wie.find((h) => !h.weg && !h.afwezig);
    if (rijdt) return `Dienst ${dienst} is op ${date} intussen al ingevuld door ${rijdt.naam ?? "iemand"}, vernieuw de pagina.`;
    const { naam, weg } = wie[0];
    const staatOp = `Dienst ${dienst} op ${DAG_DMJ(date)} staat nog op naam van`;
    return naam
      ? `${staatOp} ${naam}, die ${weg ? "uit dienst" : "er dan niet"} is. Een admin kan hem overzetten in Openstaande diensten, vernieuw daar eerst de pagina.`
      : `${staatOp} een verwijderd account. ${WISSEL_EERST_TERUG}`;
}
