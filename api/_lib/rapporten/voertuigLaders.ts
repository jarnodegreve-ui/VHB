import { getDefecten, getVehicleExpiries, getVehicles, getWerkprestaties, getWerkprestatiesBereik } from "../techniekStorage.js";
import type { RapportLader } from "../../../shared/rapporten/types.js";
import { vandaagInBelgie } from "./peildatumServer.js";
import { getRapportMedewerkers } from "./personeelBron.js";
import {
  bouwDefecten, bouwUitgevoerdeWerken, bouwVervaldataVoertuigen, bouwWagenparkLeeftijd, bouwWagenparkOverzicht,
  bouwWagenparkSamenvatting, bouwWagenparkTechnisch,
} from "./voertuigen.js";

/** De vorm van `vehicles.id`. Op een andere tekst antwoordt Postgres met een fout in plaats van geen rijen. */
const VOERTUIG_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/**
 * Het `bereik` moet zeggen van wanneer tot wanneer er gegevens zijn, ook buiten
 * de gevraagde periode. Het gele boek wordt daarvoor volledig gelezen (tot de
 * limiet van de opslaglaag) en pas in de pure functie op periode gefilterd.
 * De werkprestaties niet: daar leest de database alleen de gekozen periode,
 * bus en mecanicien, en komt het bereik uit een eigen vraag. Anders vallen
 * boven de limiet de oudste werken weg, en begint het bereik te laat.
 */
export const VOERTUIG_LADERS: Record<string, RapportLader> = {
  "wagenpark-overzicht": async (filters) => bouwWagenparkOverzicht(await getVehicles(), filters, vandaagInBelgie()),
  "wagenpark-leeftijd": async (filters) => bouwWagenparkLeeftijd(await getVehicles(), filters, vandaagInBelgie()),
  "wagenpark-technisch": async (filters) => bouwWagenparkTechnisch(await getVehicles(), filters, vandaagInBelgie()),
  "wagenpark-samenvatting": async (filters) => bouwWagenparkSamenvatting(await getVehicles(), filters, vandaagInBelgie()),
  "vervaldata-voertuigen": async (filters) => {
    const [voertuigen, vervaldata] = await Promise.all([getVehicles(), getVehicleExpiries()]);
    return bouwVervaldataVoertuigen({ voertuigen, vervaldata }, filters, vandaagInBelgie());
  },
  defecten: async (filters) => {
    const [defecten, users] = await Promise.all([getDefecten({ status: "alles", limit: 2000 }), getRapportMedewerkers()]);
    return bouwDefecten({ defecten, users }, filters, vandaagInBelgie());
  },
  "uitgevoerde-werken": async (filters) => {
    const { van, tot, voertuig, chauffeur } = filters;
    const [werken, users, bereik] = await Promise.all([
      // Een onmogelijk voertuig-id uit een link gaat niet mee: de pure functie houdt er dan geen enkele rij van over.
      getWerkprestaties({ van, tot, vehicleId: voertuig && VOERTUIG_ID.test(voertuig) ? voertuig : undefined, mecanicienId: chauffeur, limit: 5000 }),
      getRapportMedewerkers(),
      getWerkprestatiesBereik(),
    ]);
    return bouwUitgevoerdeWerken({ werken, users, bereik }, filters);
  },
};
