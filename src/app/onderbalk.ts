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

/** De standaardbalk van planner en admin, tussen Dashboard en Meer. Live
 *  voertuigen staat er sinds 30-12 (Jarno), op de plek van het verdwenen
 *  scherm Vandaag. De balk tonen laadt niets van dat scherm: de kaart en de
 *  stand van de bussen komen pas als iemand het opent. */
export const STANDAARD_ONDERBALK_STAF: readonly View[] = ['live-bussen', 'verlof', 'ruil-verzoeken', 'vervaldata'];

/** Kan dit scherm op een vrije plek? Alles uit het menu van de persoon,
 *  behalve Dashboard (dat staat al vast links). */
export const kiesbaarInOnderbalk = (view: View, wie: Toegang): boolean =>
  view !== 'dashboard' && !routeVan(view).verborgen && magView(wie, view);

/**
 * Opgeslagen keuze → de schermen op de vrije plekken, of null voor de
 * standaardbalk. Een sleutel die niet (meer) bestaat, niet in het menu staat,
 * dubbel staat of te veel is, valt stil weg: een hernoemd of verdwenen scherm
 * maakt de balk zo nooit stuk. Hernoemde sleutels volgen hun opvolger.
 *
 * Een bewaarde plek van het verdwenen scherm Vandaag wordt Live voertuigen
 * (30-12, Jarno), zoals in de standaardbalk; staat dat er al, dan valt de plek
 * weg. Een oude link naar Vandaag gaat wel naar het Overzicht (OUDE_VIEWS in
 * routes.tsx).
 */
export const eigenOnderbalk = (keuze: unknown, wie: Toegang): View[] | null => {
  if (!Array.isArray(keuze)) return null;
  const plekken: View[] = [];
  for (const sleutel of keuze) {
    if (sleutel === 'vandaag' && keuze.includes('live-bussen')) continue;
    const view = sleutel === 'vandaag' ? 'live-bussen' : typeof sleutel === 'string' ? bekendeView(sleutel) : null;
    if (!view || plekken.includes(view) || !kiesbaarInOnderbalk(view, wie)) continue;
    plekken.push(view);
    if (plekken.length === ONDERBALK_VRIJ) break;
  }
  return plekken.length > 0 ? plekken : null;
};
