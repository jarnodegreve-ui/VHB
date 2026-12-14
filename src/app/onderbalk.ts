import type { View } from '../types';
import type { Toegang } from '../../shared/toegang';
import { bekendeView, magView, routeVan } from './routes';

/**
 * Eigen onderbalk van een admin (14-12, keuze Jarno). Dashboard staat vast
 * links en Meer vast rechts; daartussen kiest hij vier schermen uit zijn
 * menu. De keuze staat als losse view-sleutels in de voorkeuren
 * (users.dashboardvoorkeuren, sleutel `onderbalk`); hier wordt ze een balk.
 * Planners, chauffeurs en techniekers houden de balk van hun rol, en "Bekijk
 * als chauffeur" toont die van de chauffeur.
 */

/** Plekken tussen Dashboard en Meer: evenveel als in de standaardbalk. */
export const ONDERBALK_VRIJ = 4;

/** De standaardbalk van planner en admin, tussen Dashboard en Meer. Vandaag
 *  i.p.v. Open diensten (Jarno 22-09): de dagbriefing bevat de open diensten
 *  van de dag én afwezigen, ruilen en omleidingen. */
export const STANDAARD_ONDERBALK_STAF: readonly View[] = ['vandaag', 'verlof', 'ruil-verzoeken', 'vervaldata'];

/** Kan dit scherm op een vrije plek? Alles uit het menu van de persoon,
 *  behalve Dashboard (dat staat al vast links). */
export const kiesbaarInOnderbalk = (view: View, wie: Toegang): boolean =>
  view !== 'dashboard' && !routeVan(view).verborgen && magView(wie, view);

/**
 * Opgeslagen keuze → de schermen op de vrije plekken, of null voor de
 * standaardbalk. Een sleutel die niet (meer) bestaat, niet in het menu staat,
 * dubbel staat of te veel is, valt stil weg: een hernoemd of verdwenen scherm
 * maakt de balk zo nooit stuk. Hernoemde sleutels volgen hun opvolger.
 */
export const eigenOnderbalk = (keuze: unknown, wie: Toegang): View[] | null => {
  if (!Array.isArray(keuze)) return null;
  const plekken: View[] = [];
  for (const sleutel of keuze) {
    const view = typeof sleutel === 'string' ? bekendeView(sleutel) : null;
    if (!view || plekken.includes(view) || !kiesbaarInOnderbalk(view, wie)) continue;
    plekken.push(view);
    if (plekken.length === ONDERBALK_VRIJ) break;
  }
  return plekken.length > 0 ? plekken : null;
};
