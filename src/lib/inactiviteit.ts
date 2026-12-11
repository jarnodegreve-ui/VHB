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
 * De sleutel waaronder supabase-js de sessie van dit project bewaart: de
 * standaard van supabase-js, `sb-<eerste deel van de host>-auth-token`
 * (src/lib/supabase.ts geeft geen eigen sleutel mee). Null zonder bruikbare
 * URL.
 */
export const sessieOpslagSleutel = (url: string | undefined = import.meta.env.VITE_SUPABASE_URL): string | null => {
  try {
    // De URL-parser laat witruimte aan de randen zelf vallen, zoals supabase-js.
    return `sb-${new URL(url ?? '').hostname.split('.')[0]}-auth-token`;
  } catch {
    return null;
  }
};

/** Het token in de opgeslagen Supabase-sessie, of null. Uit de sleutel van
 *  dit project; zonder URL (alleen in proeven) de eerste sleutel van die vorm,
 *  zoals `heeftOpgeslagenSessie`. */
const opgeslagenToken = (): string | null => {
  try {
    const sleutel = sessieOpslagSleutel() ?? Object.keys(window.localStorage).find((k) => k.startsWith('sb-') && k.endsWith('-auth-token'));
    return (sleutel && JSON.parse(window.localStorage.getItem(sleutel) ?? 'null')?.access_token) || null;
  } catch {
    return null;
  }
};

/**
 * Het token van de aanmeldlink van Supabase (wachtwoordherstel) waarmee deze
 * pagina opende, of null. Het eerste in het adres: de querystring staat vóór
 * de hash, en ook bij supabase-js wint ze. Een adres dat supabase-js anders
 * leest (de sleutel twee keer, tekens die decodering vragen) geeft hoogstens
 * een token dat niet bij de sessie past, en dan geldt de regel van het half
 * uur: de veilige kant. Een link met het token van de sessie die al op het
 * toestel stond, is geen nieuwe sessie. De opslag wordt alleen gelezen als
 * het adres een token draagt. Los te toetsen; de module leest het adres één
 * keer, hieronder.
 */
export const leesLinkToken = (adres: string, opgeslagen: () => string | null = opgeslagenToken): string | null => {
  const token = /[?&#]access_token=([^&#]+)/.exec(adres)?.[1];
  return token && token !== opgeslagen() ? token : null;
};

/**
 * Gelezen bij het laden van de module, vóór supabase-js het adres leest en
 * de code eruit haalt. Mislukt de aanmelding met de link (verlopen, al
 * gebruikt), dan houdt supabase-js de sessie die er al stond, met een ander
 * token: die valt gewoon onder de regel van het half uur.
 */
const AANMELDLINK_TOKEN = typeof window !== 'undefined' ? leesLinkToken(window.location.href) : null;

/**
 * Komt deze sessie uit de aanmeldlink waarmee de pagina opende? Dan is ze
 * vers en eenmalig, en geldt een oud moment van de vorige gebruiker niet.
 * Alleen een sessie met precies het token van de link: de link alleen zegt
 * niet wie er aangemeld is.
 */
export const komtUitAanmeldlink = (sessie: { access_token?: string } | null | undefined, linkToken = AANMELDLINK_TOKEN): boolean =>
  Boolean(linkToken) && sessie?.access_token === linkToken;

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
 * het account geladen wordt, tenzij de sessie uit de aanmeldlink komt
 * (`komtUitAanmeldlink`, per sessie nagekeken). Eén keer lezen, bij de start:
 * de hook hieronder zet het moment daarna zelf op nu.
 */
export const startNaStilte = (nu = Date.now()): boolean =>
  isGedeeldToestel() && stilteVerlopen(leesLaatsteActiviteit(), nu);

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
