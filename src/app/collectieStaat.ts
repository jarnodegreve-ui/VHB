import { createElement, useCallback, useState } from 'react';
import { Foutkaart } from '../components/ui';
import { isOnlineNu } from '../lib/useOnline';
import { useOptioneleAppData } from './AppDataContext';
import { COLLECTIE_ONBEKEND, type CollectieStaat } from './data/kern';
import type { Collectie } from './data/poort';

const GELADEN: CollectieStaat = { geslaagd: true, mislukt: false };

/** De boodschap van de Foutkaart per collectie (hier, niet in de startbundel). */
const BOODSCHAP: Record<Collectie, string> = {
  services: 'Het dienstoverzicht kon niet laden.',
  planningCodes: 'De planningscodes konden niet laden.',
  planningMatrix: 'De planningsmatrix kon niet laden.',
  activityLog: 'Het activiteitenlog kon niet laden.',
  users: 'De gebruikerslijst kon niet laden.',
  swaps: 'De dienstruilen konden niet laden.',
  documenten: 'De documenten konden niet laden.',
  diversions: 'De omleidingen konden niet laden.',
  updates: 'De updates konden niet laden.',
  meldingen: 'De meldingen konden niet laden.',
  planning: 'De planning kon niet laden.',
  leave: 'De verlofaanvragen konden niet laden.',
  feestdagen: 'De extra vrije dagen konden niet laden. Het aantal verlofdagen en het saldo zijn niet zeker.',
  importHistoriek: 'De importgeschiedenis kon niet laden.',
  notities: 'De notities konden niet laden.',
  logins: 'De aanmeldingen konden niet laden.',
  aanwezigheid: 'De aanwezigheid kon niet laden.',
};

/**
 * Hét patroon voor een scherm dat op een collectie uit de datalaag draait
 * (release-safety, 24-09). Vroeger wist een view alleen "geladen" (= de
 * eerste poging is voorbij) en toonde een mislukte laad zich als lege
 * staat: "Nog geen diensten" met een knop Nieuwe dienst, of een lege
 * codelijst met een actieve Opslaan. Dat nodigt uit tot dubbele records of
 * tot het opslaan van niets.
 *
 * - `foutZonderData`: de laad is mislukt en is nog nooit gelukt. Toon dan
 *   een Foutkaart met `opnieuw`, geen lege staat, geen create-acties.
 * - `geslaagd`: er is minstens één keer met succes geladen; opslaan mag.
 *   (De datalaag bewaakt dat zelf ook nog met `guardCollectionLoaded`.)
 * - `mislukt` mét `geslaagd`: een latere verversing mislukte; de gegevens zijn
 *   er nog, toon hooguit een compacte Foutkaart erboven.
 */
export function useCollectieStaat(sleutel: Collectie): CollectieStaat & {
  /** De boodschap voor de Foutkaart, alleen als de laatste laad mislukte. */
  fout: string | null;
  foutZonderData: boolean;
  bezig: boolean;
  opnieuw: () => Promise<void>;
} {
  // Buiten de app-schil (unit-tests, losse voorbeelden) is er geen datalaag:
  // dan telt de collectie als geladen, zoals vóór dit patroon.
  const app = useOptioneleAppData();
  const staat = app ? (app.collectieStaat[sleutel] ?? COLLECTIE_ONBEKEND) : GELADEN;
  const herlaad = app?.herlaadCollectie;
  const [bezig, setBezig] = useState(false);
  const opnieuw = useCallback(async () => {
    if (!herlaad) return;
    setBezig(true);
    try { await herlaad(sleutel); } finally { setBezig(false); }
  }, [herlaad, sleutel]);
  return { ...staat, fout: staat.mislukt ? BOODSCHAP[sleutel] : null, foutZonderData: staat.mislukt && !staat.geslaagd, bezig, opnieuw };
}

/**
 * Hetzelfde voor een scherm dat op meer dan één lijst draait (Mijn dag,
 * dashboards, Rooster, Verlof): `mist(sleutel)` = die lijst is nooit geladen,
 * dus toon er niets van dat als "vrij" of "geen" leest; `kaart` = één
 * Foutkaart die zegt wat er ontbreekt, met één knop die alles daarvan opnieuw
 * haalt, of null. De eerste sleutel is de hoofdlijst van het scherm: is die er
 * wel, dan is de kaart compact, want eronder staat nog iets om te lezen.
 */
export function useLaadfouten(...sleutels: Collectie[]) {
  const app = useOptioneleAppData();
  const stuk = sleutels.filter((k) => {
    // `collectieStaat` mag ontbreken: losse voorbeelden en tests geven alleen wat hun scherm leest.
    const staat = app?.collectieStaat?.[k];
    return staat?.mislukt && !staat.geslaagd;
  });
  return {
    mist: (sleutel: Collectie) => stuk.includes(sleutel),
    kaart: stuk.length > 0 ? createElement(Foutkaart, {
      titel: 'Dit kon niet laden',
      boodschap: stuk.map((k) => BOODSCHAP[k]).join(' '),
      compact: stuk[0] !== sleutels[0],
      offline: !isOnlineNu(),
      onOpnieuw: async () => { await Promise.all(stuk.map((k) => app!.herlaadCollectie(k))); },
    }) : null,
  };
}
