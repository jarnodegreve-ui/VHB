import { useEffect, useRef } from 'react';

/**
 * Automatisch afmelden op een gedeeld toestel (verbeterronde 07-09, nr. 12).
 * Schakelaar per toestel (localStorage), zodat de tablet in het lokaal na
 * een half uur zonder aanraking terug naar het loginscherm gaat en de
 * telefoon van een chauffeur er nooit last van heeft.
 *
 * Het half uur loopt door als de pagina dicht is (04-12): het moment van de
 * laatste activiteit staat ook in localStorage, en een start die er meer dan
 * een half uur na komt meldt eerst af (`startNaStilte`, gelezen door
 * useSessie). Vroeger stond de teller alleen in het geheugen: wie het
 * tabblad sloot of de app wegveegde, liet een sessie achter die bij de
 * volgende start gewoon weer openging.
 */
export const GEDEELD_TOESTEL_KEY = 'vhb-gedeeld-toestel';
export const GEDEELD_TOESTEL_EVENT = 'vhb-gedeeld-toestel';
export const INACTIVITEIT_MS = 30 * 60 * 1000;
/** localStorage-sleutel: het moment (ms) van de laatste activiteit op een
 *  gedeeld toestel. Eén schrijver: `useInactiviteitsUitlog`. */
export const LAATSTE_ACTIVITEIT_KEY = 'vhb-laatste-activiteit';
/** Hoogstens zo vaak gaat het moment naar de opslag; een start kan er dus
 *  hoogstens zoveel te vroeg door afmelden. */
export const BEWAAR_ELKE_MS = 10_000;

/**
 * Opende deze pagina met een aanmeldlink van Supabase (wachtwoordherstel)?
 * Dan staat er een verse, eenmalige sessie klaar en geldt een oud moment van
 * de vorige gebruiker niet. Gelezen bij het laden van de module: supabase-js
 * haalt de code daarna zelf uit het adres.
 */
const START_MET_AANMELDLINK = typeof window !== 'undefined' && /[#&]access_token=/.test(window.location.hash);

export const isGedeeldToestel = (): boolean => {
  try {
    return window.localStorage.getItem(GEDEELD_TOESTEL_KEY) === '1';
  } catch {
    return false;
  }
};

export const zetGedeeldToestel = (aan: boolean): void => {
  try {
    if (aan) window.localStorage.setItem(GEDEELD_TOESTEL_KEY, '1');
    else window.localStorage.removeItem(GEDEELD_TOESTEL_KEY);
  } catch {
    // privémodus: dan geen instelling
  }
  // Uit = geen bewaard moment meer; aan = de hook zet er meteen een nieuw.
  if (!aan) vergeetLaatsteActiviteit();
  window.dispatchEvent(new CustomEvent(GEDEELD_TOESTEL_EVENT, { detail: { aan } }));
};

/** Het bewaarde moment van de laatste activiteit, of null als er geen
 *  (leesbaar) moment staat. */
export const leesLaatsteActiviteit = (): number | null => {
  try {
    const ruw = window.localStorage.getItem(LAATSTE_ACTIVITEIT_KEY);
    const moment = ruw ? Number(ruw) : NaN;
    return Number.isFinite(moment) && moment > 0 ? moment : null;
  } catch {
    return null;
  }
};

const bewaarLaatsteActiviteit = (moment: number): void => {
  try {
    window.localStorage.setItem(LAATSTE_ACTIVITEIT_KEY, String(moment));
  } catch {
    // opslag geblokkeerd: dan telt alleen de teller in het geheugen
  }
};

/** Bij elke afmelding en bij een start zonder sessie: het moment hoort bij
 *  een sessie die er niet meer is. */
export const vergeetLaatsteActiviteit = (): void => {
  try {
    window.localStorage.removeItem(LAATSTE_ACTIVITEIT_KEY);
  } catch {
    // opslag geblokkeerd: er stond ook niets
  }
};

/** Is het half uur om? Zonder bewaard moment nooit: een toestel dat deze
 *  regel nog niet kende, of waar de schakelaar net aanging, start zoals
 *  vroeger. Een moment in de toekomst (klok verzet) telt ook als niet om. */
export const stilteVerlopen = (moment: number | null, nu: number, ms = INACTIVITEIT_MS): boolean =>
  moment !== null && nu - moment >= ms;

/**
 * Start van de pagina op een gedeeld toestel: was de laatste activiteit meer
 * dan een half uur geleden? Dan meldt useSessie eerst af, vóór er iets van
 * het account geladen wordt. Eén keer lezen, bij de start: de hook hieronder
 * zet het moment daarna zelf op nu.
 */
export const startNaStilte = (nu = Date.now()): boolean =>
  !START_MET_AANMELDLINK && isGedeeldToestel() && stilteVerlopen(leesLaatsteActiviteit(), nu);

const ACTIVITEIT: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart', 'scroll'];

/**
 * Roept `onUitlog` aan na `ms` zonder gebruikersactiviteit. Werkt ook als de
 * tab in de achtergrond stond: bij terugkomst wordt de verstreken tijd
 * vergeleken met de laatste activiteit (timers staan stil in een slapende
 * PWA). Alleen actief wanneer `enabled`. Bewaart het moment van de laatste
 * activiteit ook in localStorage (bij het aangaan en daarna hoogstens elke
 * `BEWAAR_ELKE_MS`), voor de start van een volgende pagina; binnen de pagina
 * blijft de teller in het geheugen de maat.
 */
export function useInactiviteitsUitlog(enabled: boolean, onUitlog: () => void, ms = INACTIVITEIT_MS): void {
  const cbRef = useRef(onUitlog);
  cbRef.current = onUitlog;
  useEffect(() => {
    if (!enabled) return;
    let laatste = Date.now();
    let bewaard = 0;
    const bewaar = () => {
      if (laatste - bewaard < BEWAAR_ELKE_MS) return;
      bewaard = laatste;
      bewaarLaatsteActiviteit(laatste);
    };
    bewaar();
    let timer: number | null = null;
    let gevuurd = false;
    const vuur = () => {
      if (gevuurd) return;
      gevuurd = true;
      cbRef.current();
    };
    const plan = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (Date.now() - laatste >= ms) vuur();
        else plan();
      }, Math.max(1000, ms - (Date.now() - laatste)));
    };
    const activiteit = () => {
      if (document.visibilityState === 'hidden') return;
      // Terug uit de achtergrond na een lange stilte: meteen afmelden.
      if (Date.now() - laatste >= ms) { vuur(); return; }
      laatste = Date.now();
      bewaar();
      plan();
    };
    for (const e of ACTIVITEIT) window.addEventListener(e, activiteit, { passive: true });
    document.addEventListener('visibilitychange', activiteit);
    plan();
    return () => {
      for (const e of ACTIVITEIT) window.removeEventListener(e, activiteit);
      document.removeEventListener('visibilitychange', activiteit);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [enabled, ms]);
}
