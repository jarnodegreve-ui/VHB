import { teltInVerlofbezetting } from '../../types';
import type { LeaveRequest, User } from '../../types';
import { isVerlofdag } from '../../lib/leaveBalance';
import { limietVoorDag, type VerlofLimieten } from '../../../shared/schemas/verlofLimieten';

/** Alle kalenderdagen van een periode ('YYYY-MM-DD'), begrensd op 400. */
export const dagenVan = (van: string, tot: string): string[] => {
  const uit: string[] = [];
  const cur = new Date(`${van}T00:00:00`);
  const end = new Date(`${tot}T00:00:00`);
  for (let guard = 0; cur <= end && guard < 400; guard++) {
    uit.push(`${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`);
    cur.setDate(cur.getDate() + 1);
  }
  return uit;
};

/** Bevat de periode een zondag of feestdag? Zo ja, dan verschilt het aantal
 *  verlofdagen van het aantal kalenderdagen en zetten we dat er expliciet
 *  bij, anders oogt een week van 5 of 6 dagen als een telfout. */
export const bevatVrijeDag = (van: string, tot: string) => dagenVan(van, tot).some((d) => !isVerlofdag(d));

/** Verlofrijen (geen ziekte): ziekmeldingen staan in dezelfde tabel maar
 *  tellen in de verlofbezetting nergens mee (Jarno 08-09). */
export const zonderZiekte = (leaveRequests: LeaveRequest[]) => leaveRequests.filter((r) => r.type !== 'ziekte');

/** Andere chauffeurs (niet `exclUserId`) met goedgekeurd verlof op deze dag;
 *  alleen rijdend personeel telt, een flexi-job niet. */
export const anderenAfwezigOp = (verlofRequests: LeaveRequest[], users: User[], dag: string, exclUserId: string) =>
  verlofRequests.filter((r) => {
    if (r.status !== 'approved' || String(r.userId) === String(exclUserId)) return false;
    if (!(r.startDate <= dag && r.endDate >= dag)) return false;
    const u = users.find((x) => String(x.id) === String(r.userId));
    return !u || teltInVerlofbezetting(u);
  }).length;

/** Dagen van een periode waarop deze chauffeur erbij de verloflimiet overschrijdt. */
export const dagenBovenVerlofLimiet = (
  ctx: { verlofRequests: LeaveRequest[]; users: User[]; limieten: VerlofLimieten },
  van: string,
  tot: string,
  exclUserId: string,
) => {
  // Een technieker bezet geen dienst en een flexi-job vult in, dus hun
  // verlof kan de limiet niet overschrijden, geen waarschuwing tonen.
  const doel = ctx.users.find((u) => String(u.id) === String(exclUserId));
  if (doel && !teltInVerlofbezetting(doel)) return [];
  return dagenVan(van, tot)
    .map((dag) => ({ dag, afwezig: anderenAfwezigOp(ctx.verlofRequests, ctx.users, dag, exclUserId) + 1, limiet: limietVoorDag(ctx.limieten, dag) }))
    .filter((d) => d.afwezig > d.limiet);
};

/** Wie heeft in de periode van `aanvraag` al goedgekeurd verlof? Per persoon
 *  zijn periodes (twee periodes van dezelfde chauffeur zijn één regel), de
 *  vroegste eerst. "Dekking deze periode" haalt hier het aantal én de namen
 *  uit, zodat die twee elkaar nooit tegenspreken. */
export const afwezigenInPeriode = (verlofRequests: LeaveRequest[], aanvraag: LeaveRequest): LeaveRequest[][] => {
  const perPersoon = new Map<string, LeaveRequest[]>();
  const anderen = verlofRequests.filter((r) => r.status === 'approved' && String(r.userId) !== String(aanvraag.userId) && r.startDate <= aanvraag.endDate && r.endDate >= aanvraag.startDate);
  for (const r of anderen.sort((a, b) => a.startDate.localeCompare(b.startDate))) {
    const eerder = perPersoon.get(String(r.userId));
    if (eerder) eerder.push(r);
    else perPersoon.set(String(r.userId), [r]);
  }
  return [...perPersoon.values()];
};

/** Naam van de aanvrager (kop van het paneel). */
export const aanvragerNaam = (users: User[], aanvraag: LeaveRequest) => users.find((u) => u.id === aanvraag.userId)?.name ?? 'Onbekend';
