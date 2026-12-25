import { dagenBovenVerlofLimiet, dagenVan } from '../components/VerlofBeoordeling';
import { limietVoorDag, type VerlofLimieten } from '../../shared/schemas/verlofLimieten';
import { teltInVerlofbezetting } from '../types';
import type { LeaveRequest, Shift, User } from '../types';
import { shiftsConflictingWithLeave } from './conflicts';
import { verlofBalans, verlofDagen } from './leaveBalance';

/**
 * Het voorbeeld in de vensters "Verlof aanvragen" en "Verlof registreren": hoeveel verlofdagen de gekozen periode
 * telt, wat er dan van het jaarbudget overblijft, op welke dagen er te veel chauffeurs tegelijk vrij zouden zijn, en
 * welke diensten er al ingepland staan. Is de periode niet compleet of telt ze geen enkele verlofdag, dan is er geen
 * voorbeeld.
 *
 * Voor de verloflimiet zijn er twee wegen, en die mengen nooit. Planner en beheerder rekenen op de verlofrijen. Wie
 * geen van beide is, heeft het verlof van anderen niet (privacy) en rekent op de aantallen per dag van de server.
 * Voor wie niet meetelt in de bezetting, zoals een technieker of een flexi-jobber, is er geen limiet.
 *
 * Het scherm (src/views/LeaveManagementView.tsx) houdt de velden, haalt die aantallen op en toont het resultaat.
 */
export const verlofVoorbeeld = ({ startDate, endDate, type, isPlanner, user, users, aanvraagVoorId, leaveRequests, verlofRequests, shifts, limieten, bezettingServer }: {
  startDate: string;
  endDate: string;
  type: LeaveRequest['type'];
  /** Planner of beheerder. */
  isPlanner: boolean;
  /** Wie het venster openheeft. */
  user: User;
  users: User[];
  /** Over wie het voorbeeld gaat. Wie geen planner of beheerder is, vraagt altijd voor zichzelf aan. */
  aanvraagVoorId: string;
  leaveRequests: LeaveRequest[];
  /** Dezelfde aanvragen, zonder ziekte. */
  verlofRequests: LeaveRequest[];
  shifts: Shift[];
  limieten: VerlofLimieten;
  /** Hoeveel chauffeurs er per dag al vrij zijn, volgens de server. Bij planner en beheerder is dit leeg. */
  bezettingServer: Record<string, number>;
}) => {
  /** Telt het eigen goedgekeurde verlof van deze gebruiker op die dag mee in
   *  de servertelling? Dan niet dubbel rekenen bij "erbij deze aanvraag". */
  const eigenVerlofTeltOp = (dag: string) =>
    teltInVerlofbezetting(user) &&
    verlofRequests.some((r) => r.status === 'approved' && String(r.userId) === String(user.id) && r.startDate <= dag && r.endDate >= dag);

  /** Dagen van een periode waarop deze chauffeur erbij de verloflimiet
   *  overschrijdt (gedeeld met de beoordeling, src/components/VerlofBeoordeling.tsx).
   *  Een chauffeur heeft de verlofrijen van anderen niet (privacy) en rekent
   *  daarom op de aantallen van GET /api/leave/bezetting. */
  const dagenBovenLimiet = (van: string, tot: string, exclUserId: string) => {
    if (isPlanner) return dagenBovenVerlofLimiet({ verlofRequests, users, limieten }, van, tot, exclUserId);
    // Niet-staf vraagt altijd voor zichzelf aan (exclUserId = user.id). Telt
    // hij zelf niet in de bezetting (technieker, flexi), dan geen waarschuwing,
    // zelfde regel als dagenBovenVerlofLimiet.
    if (!teltInVerlofbezetting(user)) return [];
    return dagenVan(van, tot)
      .map((dag) => ({
        dag,
        afwezig: Math.max(0, (bezettingServer[dag] ?? 0) - (eigenVerlofTeltOp(dag) ? 1 : 0)) + 1,
        limiet: limietVoorDag(limieten, dag),
      }))
      .filter((d) => d.afwezig > d.limiet);
  };

  if (!startDate || !endDate) return null;
  const requestedYear = parseInt(startDate.slice(0, 4), 10);
  // DST-veilig tellen via UTC (zie leaveBalance.daysBetween) — lokale
  // middernacht + floor telde 1 dag te weinig over de lente-DST-zondag.
  // Zondagen tellen niet als verlofdag (regel Jarno 09-09).
  const requestedDays = verlofDagen(startDate, endDate);
  if (requestedDays <= 0) return null;

  // Saldo en conflicten van dégene voor wie je aanvraagt — anders keek een
  // planner naar zijn eigen saldo terwijl hij verlof van een chauffeur
  // invoert.
  const doelUser = users.find((u) => String(u.id) === aanvraagVoorId) ?? user;
  const currentBalance = verlofBalans(leaveRequests, aanvraagVoorId, requestedYear, doelUser);
  const wouldExceed =
    type === 'betaald_verlof' &&
    currentBalance.betaaldGebruikt + requestedDays > currentBalance.betaaldBudget;
  const remainingAfter = currentBalance.betaaldBudget - currentBalance.betaaldGebruikt - requestedDays;

  const conflictingShifts = shiftsConflictingWithLeave(shifts, {
    id: '__draft__',
    userId: aanvraagVoorId,
    startDate,
    endDate,
    type,
    status: 'pending',
    createdAt: new Date().toISOString(),
  });

  return {
    requestedDays,
    wouldExceed,
    remainingAfter,
    budget: currentBalance.betaaldBudget,
    gebruikt: currentBalance.betaaldGebruikt,
    conflictingShifts,
    bovenLimiet: dagenBovenLimiet(startDate, endDate, aanvraagVoorId),
  };
};
