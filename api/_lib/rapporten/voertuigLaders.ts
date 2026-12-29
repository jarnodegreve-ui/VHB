import { getDefecten, getDefectenBereik, getVehicleExpiries, getVehicles, getWerkprestaties, getWerkprestatiesBereik } from "../techniekStorage.js";
import { dagPlus } from "../../../shared/rapporten/periode.js";
import type { RapportLader } from "../../../shared/rapporten/types.js";
import { vandaagInBelgie } from "./peildatumServer.js";
import { getRapportMedewerkers } from "./personeelBron.js";
import {
  bouwDefecten, bouwUitgevoerdeWerken, bouwVervaldataVoertuigen, bouwWagenparkLeeftijd, bouwWagenparkOverzicht,
  bouwWagenparkSamenvatting, bouwWagenparkTechnisch,
} from "./voertuigen.js";

const VOERTUIG_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/**
 * Het voertuig dat naar de database mag. De kolom is een uuid: op een andere
 * tekst (een oude of verkeerde link) antwoordt Postgres met een fout. Zo'n
 * keuze gaat niet mee, de pure functie houdt er dan geen enkele rij van over.
 */
const echtVoertuig = (id: string | undefined): string | undefined => (id && VOERTUIG_ID.test(id) ? id : undefined);

/**
 * Defecten en Uitgevoerde werken lezen alleen de gekozen periode en het gekozen
 * voertuig, zodat de limiet van de opslaglaag per opvraging geldt: over de hele
 * tabel vielen boven de limiet de oudste rijen weg. Het `bereik` moet zeggen
 * van wanneer tot wanneer er gegevens zijn, ook buiten de gevraagde periode, en
 * komt daarom uit een eigen vraag. De pure functie filtert daarna zoals altijd.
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
    const { van, tot, voertuig } = filters;
    const [defecten, users, bereik] = await Promise.all([
      // Aan elke kant een dag ruimer: `gemeld_op` is een tijdstip, en het rapport rekent in Belgische dagen.
      getDefecten({ status: "alles", sinds: van && dagPlus(van, -1), totEnMet: tot && dagPlus(tot, 1), vehicleId: echtVoertuig(voertuig), limit: 2000 }),
      getRapportMedewerkers(),
      getDefectenBereik(),
    ]);
    return bouwDefecten({ defecten, users, bereik }, filters, vandaagInBelgie());
  },
  "uitgevoerde-werken": async (filters) => {
    const { van, tot, voertuig, chauffeur } = filters;
    const [werken, users, bereik] = await Promise.all([
      getWerkprestaties({ van, tot, vehicleId: echtVoertuig(voertuig), mecanicienId: chauffeur, limit: 5000 }),
      getRapportMedewerkers(),
      getWerkprestatiesBereik(),
    ]);
    return bouwUitgevoerdeWerken({ werken, users, bereik }, filters);
  },
};
