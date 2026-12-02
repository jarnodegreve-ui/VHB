import { useEffect, useState } from 'react';
import { parseVerlofToegang } from '../../shared/verlofToegang';
import { WIS_PRIVE_GEBEURTENIS } from './afmelden';
import { apiFetch } from './api';

/**
 * Staat het verlof dicht voor chauffeurs en techniekers? (02-12, vraag Jarno)
 * De stand in de browser, alleen voor het verlofscherm (VerlofPoort).
 *
 * Het eerste beeld leest de stand uit het profiel (`profielZegtVerlofDicht`,
 * het veld komt mee met /api/me): geen extra verzoek, geen skelet, niets dat verspringt.
 * Bij elk bezoek aan het verlofscherm kijkt één stil verzoek of de stand
 * intussen veranderd is (het profiel laadt alleen bij de start van de app, en
 * een PWA op een telefoon blijft dagen open). Wat dat verzoek leert, of wat
 * de beheerder zelf omzet, geldt daarna voor de rest van de sessie en wint
 * van het profiel. Zonder antwoord blijft de laatst gekende stand staan: de
 * server weigert zelf alles wat dicht hoort te zijn.
 */
let gekend: boolean | null = null;
/** Telt elke eigen wijziging: een lezing die ervoor vertrok, telt niet meer. */
let versie = 0;
let onderweg: Promise<void> | null = null;
const luisteraars = new Set<(dicht: boolean) => void>();

// Afmelden of een gebruikerswissel: de volgende sessie begint bij haar profiel.
if (typeof window !== 'undefined') {
  // Ook de lopende lezing loslaten: de eerste navraag van de volgende sessie
  // mag niet meeliften op een verzoek van de vorige.
  window.addEventListener(WIS_PRIVE_GEBEURTENIS, () => { gekend = null; versie += 1; onderweg = null; });
}

/** De stand zoals de beheerder ze net bewaarde, meteen voor elk open scherm. */
export function zetVerlofDichtLokaal(dicht: boolean): void {
  versie += 1;
  gekend = dicht;
  for (const l of luisteraars) l(dicht);
}

/** Eén stille lezing; hoogstens één tegelijk, en nooit een fout naar buiten. */
export function verversVerlofDicht(): Promise<void> {
  if (!onderweg) {
    const bij = versie;
    // `let lezing!`: de `finally` leest `lezing` pas na een `await`, wanneer
    // de toewijzing allang gebeurd is (zelfde patroon als swrCache.ts).
    let lezing!: Promise<void>;
    lezing = (async () => {
      try {
        const res = await apiFetch('/api/verlof/toegang', { cache: 'no-store' });
        if (!res.ok || versie !== bij) return;
        const { dicht } = parseVerlofToegang(await res.json());
        if (versie !== bij) return;
        gekend = dicht;
        for (const l of luisteraars) l(dicht);
      } catch {
        // Geen bereik of een serverfout: de laatst gekende stand blijft.
      } finally {
        if (onderweg === lezing) onderweg = null;
      }
    })();
    onderweg = lezing;
  }
  return onderweg;
}

/**
 * De stand voor het verlofscherm: wat deze sessie al leerde, anders het
 * profiel. `bijTerugkeer` (voor wie geen staf is): ook navragen wanneer het
 * tabblad of de app weer zichtbaar wordt, zodat een verlofscherm dat openstond
 * toen de beheerder dichtzette bij het hervatten sluit. Voor staf niet: daar
 * zou de strook boven het scherm inschuiven terwijl de planner al klikt.
 */
export function useVerlofDicht(uitProfiel: boolean, bijTerugkeer = false): boolean {
  const [stand, setStand] = useState<boolean | null>(gekend);
  useEffect(() => {
    luisteraars.add(setStand);
    // Tussen de eerste render en dit effect kan een ander scherm de stand al
    // geleerd hebben.
    if (gekend !== null) setStand(gekend);
    void verversVerlofDicht();
    const zichtbaar = () => { if (document.visibilityState === 'visible') void verversVerlofDicht(); };
    if (bijTerugkeer) document.addEventListener('visibilitychange', zichtbaar);
    return () => {
      luisteraars.delete(setStand);
      document.removeEventListener('visibilitychange', zichtbaar);
    };
  }, [bijTerugkeer]);
  return stand ?? uitProfiel;
}

/** Alleen voor tests: de module terug naar haar beginstand. */
export function resetVerlofDichtVoorTest(): void {
  gekend = null;
  versie += 1;
  onderweg = null;
  luisteraars.clear();
}
