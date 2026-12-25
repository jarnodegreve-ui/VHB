import { useEffect, useMemo, useRef, useState } from 'react';
import type { DashboardVoorkeuren, User } from '../../types';
import type { WerkVoorkeurenBij } from '../../app/useSessie';
import { bewaarVoorkeurDeel } from '../../lib/dashboardVoorkeuren';
import { meldSchrijffout } from '../../lib/fouten';

/** Zelfde voorkeuren met een andere lijst "telt niet mee"; null = iedereen telt mee. */
const metTijdNietMee = (huidig: DashboardVoorkeuren | undefined, lijst: string[] | null | undefined): DashboardVoorkeuren => {
  const { tijdNietMee: _vorige, ...rest } = huidig ?? { verborgen: [], volgorde: [] };
  return lijst?.length ? { ...rest, tijdNietMee: lijst } : rest;
};

/**
 * Wie niet meetelt in "Tijd op portaal" (15-12), bewaard in de voorkeuren van
 * het account (sleutel `tijdNietMee`), dus op elk toestel van de admin.
 * Optimistisch zoals de eigen onderbalk (OnderbalkAanpassen): een vinkje telt
 * meteen, de keuzes gaan gebundeld naar de server (400 ms), alleen het
 * antwoord op de laatste keuze zet het profiel gelijk met de server. Mislukt
 * bewaren, dan gaat de keuze terug naar wat de server het laatst bevestigde
 * en meldt een toast de fout, met opnieuw proberen. Zonder gebruiker (een
 * voorbeeld in het designsysteem) telt de keuze alleen zolang het scherm open is.
 */
export function useTijdNietMee(user: User | undefined, werkVoorkeurenBij: WerkVoorkeurenBij | undefined) {
  const userId = user ? String(user.id) : '';
  const [lokaal, setLokaal] = useState<string[] | null>(null);
  const opgeslagen = user ? user.dashboardVoorkeuren?.tijdNietMee : lokaal ?? undefined;
  const nietMee = useMemo(() => new Set(opgeslagen ?? []), [opgeslagen]);
  const bevestigd = useRef<{ nr: number; waarde: string[] | undefined }>({ nr: 0, waarde: opgeslagen });
  const teller = useRef(0);
  const wacht = useRef<{ nr: number; waarde: string[] | null } | null>(null);
  const timer = useRef<number | null>(null);

  const zet = (waarde: string[] | null | undefined) => {
    if (user && werkVoorkeurenBij) werkVoorkeurenBij(userId, (huidig) => metTijdNietMee(huidig, waarde));
    else setLokaal(waarde ?? null);
  };

  const bewaarNu = async () => {
    if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null; }
    const stuk = wacht.current;
    if (!stuk || !user || !werkVoorkeurenBij) return;
    wacht.current = null;
    try {
      const server = await bewaarVoorkeurDeel({ tijdNietMee: stuk.waarde });
      if (stuk.nr > bevestigd.current.nr) bevestigd.current = { nr: stuk.nr, waarde: server ? server.tijdNietMee : stuk.waarde ?? undefined };
      if (stuk.nr === teller.current && server) werkVoorkeurenBij(userId, () => server);
    } catch (err) {
      // Een nieuwere keuze is al onderweg: die bewaart de eindstand en meldt zelf een fout.
      if (stuk.nr !== teller.current) return;
      zet(bevestigd.current.waarde);
      meldSchrijffout('Keuze bewaren', err, () => {
        if (stuk.nr !== teller.current) return;
        stuur(stuk.waarde);
        void bewaarNu();
      });
    }
  };

  const stuur = (waarde: string[] | null) => {
    zet(waarde);
    teller.current += 1;
    wacht.current = { nr: teller.current, waarde };
  };

  const kies = (nieuw: ReadonlySet<string>) => {
    stuur(nieuw.size > 0 ? [...nieuw].sort() : null);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { void bewaarNu(); }, 400);
  };

  // Weg van Activiteit terwijl er nog iets wacht: meteen bewaren.
  const bewaarNuRef = useRef(bewaarNu);
  bewaarNuRef.current = bewaarNu;
  useEffect(() => () => { void bewaarNuRef.current(); }, []);

  return { nietMee, kies };
}
