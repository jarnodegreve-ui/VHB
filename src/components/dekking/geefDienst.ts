import { normalizeCode, type Uitval } from '../../../shared/coverageGaps';
import { apiFetch } from '../../lib/api';
import { fetchCoverageGaps } from '../../lib/coverage';

/**
 * Eén openstaande dienst aan een chauffeur geven. Meestal wijst de planning hem
 * toe. Heeft iemand die er niet is hem nog (`van.id`), dan zet een admin hem
 * over, langs dezelfde weg als Beheer › Ziekte. De reden gaat als melding naar
 * beide chauffeurs en zegt daarom nooit waarom iemand er niet is.
 *
 * De server kijkt bij het overzetten niet of de houder nog altijd weg is. Vlak
 * ervoor wordt dat dus nagevraagd: is de afwezigheid intussen ingetrokken, dan
 * houdt die chauffeur zijn dienst.
 */
export const geefDienst = async (date: string, code: string, naar: string, van?: Uitval) => {
  if (!van?.id) {
    return apiFetch('/api/planning/assign-service', { method: 'POST', body: JSON.stringify({ date, serviceNumber: code, driverId: naar }) });
  }
  const { days } = await fetchCoverageGaps(date, date);
  if (days.find((d) => d.date === date)?.uitval?.[normalizeCode(code)]?.id !== van.id) {
    return new Response(JSON.stringify({ error: `Dienst ${code} staat niet meer open op naam van ${van.name}, vernieuw de pagina.` }), { status: 409 });
  }
  return apiFetch('/api/admin/shift-swap', { method: 'POST', body: JSON.stringify({ date, line: code, fromDriverId: van.id, toDriverId: naar, reason: 'Afwezig' }) });
};

/**
 * Waarom kan wie kijkt deze dienst hier niet geven? Leeg als het wel kan. De
 * server laat alleen een admin een dienst overzetten, en van een houder die
 * `vast` zit kan niemand dat; de server geeft dan mee wat er eerst moet.
 */
export const waaromNiet = (van: Uitval | undefined, isAdmin: boolean): string => {
  if (!van?.vast && (!van?.id || isAdmin)) return '';
  return `Deze dienst staat nog op naam van ${van.name} (${van.reason}). ${van.vast ?? 'Een admin kan de dienst overzetten.'}`;
};
