import { createElement, lazy, useState, type ComponentProps, type ComponentType, type ReactElement } from 'react';
import { pingBereik } from './useOnline';

const RELOAD_FLAG = 'vhb-chunk-reload';

/** De vlag tegen een herlaadlus, in sessionStorage. Safari met geblokkeerde
 *  opslag gooit al bij het aanraken van `sessionStorage`, dus elke stap in
 *  try/catch; zonder werkende opslag telt de vlag als gezet, want dan is er
 *  geen rem op de lus en mag er niet herladen worden (05-11). */
export const herlaadVlag = (sleutel: string) => ({
  staat(): boolean {
    try { return sessionStorage.getItem(sleutel) !== null; } catch { return true; }
  },
  zet(): boolean {
    try { sessionStorage.setItem(sleutel, '1'); return true; } catch { return false; }
  },
  wis(): void {
    try { sessionStorage.removeItem(sleutel); } catch { /* geen opslag: niets te wissen */ }
  },
});

/**
 * React.lazy met vangnet voor mislukte chunk-imports. Twee scenario's die in
 * een PWA anders in het hele-app-crashscherm eindigen:
 * - haperend netwerk onderweg: één stille retry na korte pauze;
 * - verlopen chunk-hash na een deploy (oude index.html verwijst naar een
 *   asset dat niet meer bestaat): een reload op de vérse shell. De
 *   sessionStorage-vlag voorkomt een reload-lus.
 *
 * Waarom een gewone reload niet volstaat (melding Jarno 09-09, "beheer-tabs
 * openen niet meer op mobiel"): een verdwenen asset geeft géén 404. De
 * SPA-rewrite van Vercel beantwoordt élk onbekend pad met 200 + index.html,
 * dus de dynamische import krijgt HTML terug en klapt op het parsen. De
 * service worker serveert navigaties network-first mét een timeout van 3 s;
 * op een traag mobiel netwerk komt daarna dezelfde oude shell uit de cache en
 * blijft de app in exact dezelfde fout hangen — stil, want alleen de lazy
 * schermen (Gebruikers, Activiteit, …) breken; de hoofdbundel werkt door.
 * Daarom eerst de wachtende service worker activeren en de shell-cache
 * weggooien, en pas dán herladen.
 */

/** Nieuwe versie laten aantreden en de oude shell weggooien. Best-effort:
 *  elke stap mag falen, de reload erna is wat telt. */
async function forceerVerseShell(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      await reg.update().catch(() => {});
      // Staat de nieuwe versie te wachten (de gebruiker klikte "Vernieuw"
      // niet weg of zag de melding nooit), laat hem nú aantreden.
      reg.waiting?.postMessage({ type: 'SKIP_WAITING' });
    }
  } catch {
    // geen service worker of geen toegang — geeft niet
  }
  try {
    // Alleen de app-shell-caches (per build gestempeld). De ritbladen-cache
    // is build-onafhankelijk en blijft staan, zodat offline ritbladen niet
    // sneuvelen door een deploy-hik.
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('vhb-portaal-')).map((k) => caches.delete(k)));
  } catch {
    // Cache API geblokkeerd (privémodus) — de reload haalt dan gewoon vers op
  }
}

/** Laatste redmiddel: melding met een knop die alsnog vers herlaadt, zodat
 *  een leeg scherm nooit het eindstation is. */
function meldVastgelopenVersie(): void {
  try {
    window.dispatchEvent(new CustomEvent('vhb-toast', {
      detail: {
        message: 'Dit scherm hoort bij een oudere versie van het portaal. Vernieuw om verder te gaan.',
        tone: 'error',
        action: {
          label: 'Vernieuwen',
          run: () => { void forceerVerseShell().then(() => window.location.reload()); },
        },
        opties: { duurMs: 30_000 },
      },
    }));
  } catch {
    // geen window/CustomEvent — dan blijft alleen de fout over
  }
}

type RetryOpties = {
  /** Mag het vangnet de verse shell ophalen en herladen? Zonder bereik
   *  neemt een herlaad de hele app weg (de shell-cache gaat eerst weg), en
   *  een lui onderdeel zoals de pdf-lezer laat zich dan beter met een
   *  gewone foutstaat afhandelen. Standaard altijd. */
  magHerladen?: () => boolean;
  /** Een eigen herlaadvlag, voor een onderdeel dat nog mag herladen als een
   *  ander scherm dat in dit tabblad al deed (het aanmeldscherm). Zo'n
   *  onderdeel toont zijn fout zelf: de melding met "Vernieuwen" blijft weg. */
  eigenVlag?: ReturnType<typeof herlaadVlag>;
};

/**
 * De factory met het vangnet eromheen: één stille retry, dan de verse shell,
 * dan een melding. Los van React, zodat de tests hem rechtstreeks kunnen
 * aanroepen (ze grepen vroeger in het privéveld `_payload` van React.lazy).
 */
export function metRetry<M>(
  factory: () => Promise<M>,
  opties: RetryOpties = {},
): () => Promise<M> {
  const vlag = opties.eigenVlag ?? herlaadVlag(RELOAD_FLAG);
  return async () => {
    try {
      const mod = await factory();
      vlag.wis();
      return mod;
    } catch (err) {
      try {
        // Safari (gezien op iOS 27.2) vraagt een onderdeel dat vooraf gevraagd
        // werd en mislukte nooit meer op, ook niet na een herlaad. Eén gewone
        // vraag ernaar verhelpt dat.
        document.querySelectorAll<HTMLLinkElement>('link[rel=modulepreload]').forEach((l) => { fetch(l.href).catch(() => {}); });
        await new Promise((resolve) => setTimeout(resolve, 800));
        const mod = await factory();
        vlag.wis();
        return mod;
      } catch {
        // Zonder bereik nooit: de bewaarde versie gaat eerst weg, en dan is
        // het hele portaal weg tot er weer bereik is.
        if (!(await pingBereik()) || (opties.magHerladen && !opties.magHerladen())) throw err;
        if (!vlag.staat() && vlag.zet()) {
          await forceerVerseShell();
          window.location.reload();
          // Reload is onderweg — laat de Suspense-fallback staan i.p.v. te crashen.
          return new Promise<M>(() => {});
        }
        // Tweede keer mis (of geen opslag voor de vlag): niet nog eens
        // herladen (lus), wel uitleggen wat er aan de hand is in plaats van
        // een leeg scherm achter te laten.
        if (!opties.eigenVlag) meldVastgelopenVersie();
        throw err;
      }
    }
  };
}

/** Hoe vaak een foutgrens al een fout toonde (ErrorBoundary telt mee). */
let foutenGetoond = 0;
export const telFoutGetoond = (): void => { foutenGetoond += 1; };

// `ComponentType<any>`, zoals React.lazy zelf: props zijn contravariant, dus
// onder `strict` past geen enkele component met eigen props in
// `ComponentType<unknown>` (dat gaf 89 van de 130 strict-fouten, 21-09).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  /** Geeft de component terug als zijn module al geladen is (anders null).
   *  Dan rendert hij meteen, zonder Suspense: een eenmaal getoonde fallback
   *  houdt React ±300 ms vast, ook als de code er allang is (gemeten 21-09).
   *  De schermen geven hier hun geladen module door, zie src/app/lazyViews.tsx. */
  direct?: () => T | null,
  opties?: RetryOpties,
): (props: ComponentProps<T>) => ReactElement {
  const laad = metRetry(factory, opties);
  // React.lazy onthoudt een mislukking voor altijd. Pas als een foutgrens ze
  // toonde, begint de volgende opening met een verse. Vroeger wisselen kan
  // niet: React bouwt het scherm na de mislukking zelf nog eens op en zou dan
  // eindeloos opnieuw laden, zonder ooit een fout te tonen.
  let misluktBij = -1;
  const maak = () => lazy(() => laad().catch((err) => { misluktBij = foutenGetoond; throw err; }));
  let Lui = maak();
  // De tak wordt één keer per mount gekozen (useState-initialisatie). Beide
  // takken renderen dezelfde component, maar als elementtype zijn ze voor
  // React verschillend: wisselt de tak bij een latere render (de module is
  // intussen geladen), dan zou React het hele scherm unmounten en opnieuw
  // mounten, met verlies van state en een flits.
  return function Scherm(props: ComponentProps<T>) {
    const [Gekozen] = useState<ComponentType<ComponentProps<T>>>(() => {
      if (misluktBij >= 0 && misluktBij < foutenGetoond) { misluktBij = -1; Lui = maak(); }
      return (direct?.() ?? Lui) as ComponentType<ComponentProps<T>>;
    });
    return createElement(Gekozen, props);
  };
}
