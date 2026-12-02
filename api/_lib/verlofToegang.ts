import { getAppSetting } from "./storage.js";
import { isMissingTableError } from "./deviceGate.js";
import { VERLOF_TOEGANG_KEY, parseVerlofToegang, VERLOF_OPEN, type VerlofToegang } from "../../shared/verlofToegang.js";
import { bijUsersCacheWissel, epochStand, invalidateUsersCache } from "./userCache.js";
import { maakSwrCache, SWR_STALE_MS } from "./swrCache.js";
import { isStafRol } from "./types.js";

/**
 * Staat het verlof dicht voor chauffeurs en techniekers? (02-12, vraag Jarno)
 * Uit app_settings, kort gecacht zoals de onderhoudsmodus (onderhoud.ts): de
 * verlofroutes en het profiel raadplegen het bij elk verzoek van wie geen
 * staf is. Een wijziging via de API verhoogt de gedeelde epoch, zodat elke
 * instantie binnen ±2 s volgt.
 *
 * Ontbreekt de tabel of de rij, dan staat het verlof open (de sleutel is er
 * pas nadat de beheerder het een eerste keer dichtzette). Een andere leesfout
 * is GEEN "open": de lezer gooit, en de route antwoordt met een fout in
 * plaats van een aanvraag door te laten terwijl het dicht hoort te staan.
 * Een fout wordt nooit gecacht.
 */
const cache = maakSwrCache<VerlofToegang>(
  async () => {
    try {
      return parseVerlofToegang(await getAppSetting(VERLOF_TOEGANG_KEY));
    } catch (err) {
      if (isMissingTableError(err)) return VERLOF_OPEN;
      throw err;
    }
  },
  { ttlMs: 30_000, staleMs: SWR_STALE_MS, epoch: epochStand },
);

export const getVerlofToegang = (): Promise<VerlofToegang> => cache.get();

/** Geldt de sluiting voor deze rol? Planner en admin werken altijd door. */
export const verlofDichtVoor = async (rol: string): Promise<boolean> =>
  !isStafRol(rol) && (await getVerlofToegang()).dicht;

/**
 * Het veld voor het eigen profiel: `verlofDicht: true` zolang het dicht
 * staat, anders niets. Voor ELKE route waarvan de client het antwoord als
 * profiel gebruikt: /api/me én de sessiestart (POST /api/auth/session), want
 * na een aanmelding via het inlogformulier is dát antwoord het profiel
 * (tegenlezing 02-12: zonder het veld daar zag een chauffeur het echte
 * verlofscherm tot de stille navraag antwoordde). Informatief: een leesfout
 * mag het profiel niet blokkeren, de verlofroutes beslissen zelf.
 */
export const verlofDichtVeld = async (): Promise<{ verlofDicht?: true }> => {
  try {
    return (await getVerlofToegang()).dicht ? { verlofDicht: true } : {};
  } catch (err) {
    console.error("Verloftoegang voor het profiel mislukt:", err);
    return {};
  }
};

/** Alleen de lokale cache wissen (tests, epoch-wissel). */
export const invalidateVerlofToegangCache = () => { cache.invalidate(); };
// Een epoch-wissel (elders omgezet) wist ook deze cache.
bijUsersCacheWissel(invalidateVerlofToegangCache);
/** Na een wijziging via de API: lokaal meteen de nieuwe waarde, en de
 *  gedeelde epoch omhoog zodat de andere instanties binnen ±2 s volgen. */
export const meldVerlofToegangWijziging = () => {
  invalidateVerlofToegangCache();
  invalidateUsersCache();
};
