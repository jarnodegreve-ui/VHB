import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { Toast } from '../components/ToastStack';
import type { DashboardVoorkeuren, User, View } from '../types';
import { supabase } from '../lib/supabase';
import { UITNODIGING_HASH } from '../../shared/uitnodigingHash';
import { heeftOpgeslagenSessie } from './AppSkeleton';
import { haalAanmeldscherm } from './AanmeldScherm';
import { neemStartDoel } from './router';
import { prefetchView } from './viewLoaders';
import { antwoordUitCache } from './data/kern';
import { beslisTweeStaps, leesTweeStapsStatus, type TweeStapsStatus } from '../lib/tweeStaps';
import { GEDEELD_TOESTEL_EVENT, isGedeeldToestel, komtUitAanmeldlink, startNaStilte, useInactiviteitsUitlog, vergeetLaatsteActiviteit } from '../lib/inactiviteit';
import { naOpruimen } from '../lib/lagen';
import { LOGIN_MELDING_KEY, vergeetEffectiefThema } from '../lib/ui';
import { AFGEMELD, type AfmeldBereik, bereikVanAfmelding, bevestigGebruiker, borgGebruiker, kanHerladen, magProfiel, meldAfBijSupabase, onthoudGebruiker, wisPriveCaches } from '../lib/afmelden';
import { apiFetch, isToestelGeblokkeerd, vernieuwSessie } from '../lib/api';
import { setMonitoringUser } from '../lib/monitoring';
import { isPushSupported, unsubscribeFromPush } from '../lib/push';
import { deriveDeviceName, deviceHeaders } from '../lib/device';
import { isOnlineNu } from '../lib/useOnline';
import { ververRealtimeToken } from '../lib/realtime';
import { markeerProfiel, markeerSessie, startOnderbroken, vorigeStart } from '../lib/startMeting';

/** Rol van de vorige geslaagde start op dit toestel: alleen een hint voor
 *  wát er bij de boot parallel mag starten (2FA-status), nooit voor toegang. */
const LAST_ROLE_KEY = 'vhb-last-role';

type ShowToast = (message: string, tone?: Toast['tone'], action?: Toast['action']) => void;

/**
 * Wat de sessiehook van de rest van App nodig heeft. App zet dit elke render
 * op de ref; de hook leest het pas op het moment van gebruik, zodat de
 * volgorde van de hooks in App (sessie vóór toasts, push en datalaag) geen
 * verouderde functies vasthoudt.
 */
export type SessieKoppelingen = {
  showToast: ShowToast;
  wisToasts: () => void;
  wisFouten: () => void;
  resetPush: () => void;
  resetAll: () => void;
  setIsInitialLoad: (v: boolean) => void;
  loadAppData: (appUser: User, accessToken: string) => Promise<unknown>;
  fetchUsers: (accessToken?: string) => Promise<void>;
  setCurrentView: (view: View) => void;
  /** De view bij het opstarten (voor de prefetch van de landingsview). */
  currentView: View;
};

export type Sessie = ReturnType<typeof useSessie>;

/**
 * De sessie- en aanmeldketen van het portaal: bootstrap en auth-events van
 * Supabase, het profiel, de toestel-whitelist, de tweede stap, afmelden
 * (knop, gedwongen, door Supabase zelf) en het gedeeld toestel. Tot 07-10
 * stond dit in App.tsx (stap 6 van de splitsing); de code is verplaatst,
 * niet herschreven. De toasts lezen de twee vlaggen `sessieBeeindigdRef` en
 * `toestelGeblokkeerdRef` die hier wonen.
 */
/** Werkt de voorkeuren van de aangemelde gebruiker bij (zie werkVoorkeurenBij). */
export type WerkVoorkeurenBij = (userId: string, wijzig: (huidig: DashboardVoorkeuren | undefined) => DashboardVoorkeuren) => void;

export function useSessie(koppelingen: { readonly current: SessieKoppelingen | null }) {
  const k = (): SessieKoppelingen => {
    const c = koppelingen.current;
    if (!c) throw new Error('useSessie: de koppelingen zijn nog niet gezet.');
    return c;
  };
  const showToast: ShowToast = (message, tone, action) => k().showToast(message, tone, action);
  const wisToasts = () => k().wisToasts();
  const wisFouten = () => k().wisFouten();
  const resetPush = () => k().resetPush();
  const resetAll = () => k().resetAll();
  const setIsInitialLoad = (v: boolean) => k().setIsInitialLoad(v);
  const loadAppData = (appUser: User, accessToken: string) => k().loadAppData(appUser, accessToken);
  const fetchUsers = (accessToken?: string) => k().fetchUsers(accessToken);
  const setCurrentView = (view: View) => k().setCurrentView(view);

  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  // Eén keer bij het opstarten bepaald: warme start = er is al een sessie.
  const [warmeStart] = useState(() => typeof window !== 'undefined' && heeftOpgeslagenSessie());
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  // De gebruiker op het moment van gebruik (de init loopt in de closure van de
  // eerste render, zie de auth-listener): staat hij er al wanneer /api/me
  // faalt, dan hoort de laadbeurt alsnog te starten.
  const currentUserRef = useRef<User | null>(null);
  currentUserRef.current = currentUser;
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  // Uitnodiging uit de mail (#uitnodiging=<code>, shared/uitnodiging.ts). De
  // code blijft in de adresbalk tot de landing geladen is (die haalt haar
  // weg): herlaadt lazyRetry na een mislukte chunk, dan is ze er nog. Wie al
  // aangemeld is, laat ze liggen (zie de bootstrap).
  const [uitnodiging, setUitnodiging] = useState<string | null>(() => {
    const { hash } = window.location;
    return hash.startsWith(UITNODIGING_HASH) ? hash.slice(UITNODIGING_HASH.length) || null : null;
  });
  const isPasswordRecoveryRef = useRef(false);
  // Staat de sessie op uitloggen? Dan zijn alle lopende calls gedoemd en
  // onderdrukken we hun individuele fout-toasts (zie showToast/forceSignOut).
  const sessieBeeindigdRef = useRef(false);
  // Staat het toestel-wachtscherm (device_pending/revoked)? Dan faalt elke
  // call met een toestel-403 en is dat scherm de melding: geen laadfout- of
  // fout-toasts die zich opstapelen en na de goedkeuring verschijnen.
  const toestelGeblokkeerdRef = useRef(false);
  // Toestel-whitelist: 'pending'/'revoked' → geblokkeerd-scherm i.p.v. de app.
  const [deviceBlocked, zetDeviceBlockedState] = useState<'pending' | 'revoked' | null>(null);
  // Eén setter voor state én ref (de ref lezen showToast/meldLaadfout
  // synchroon, ook in listeners van de eerste render). Blokkeren wist wat er
  // al aan laadfouten klaarstond.
  const setDeviceBlocked = (status: 'pending' | 'revoked' | null) => {
    toestelGeblokkeerdRef.current = status !== null;
    // Het wachtscherm verscheen: deze start telt niet voor de startmeting.
    if (status !== null) { wisFouten(); startOnderbroken(); }
    zetDeviceBlockedState(status);
  };
  // Reden van een gedwongen uitlog, door te geven aan het inlogscherm.
  const [uitlogMelding, setUitlogMelding] = useState<'sessie' | 'account' | 'inactief' | ''>('');
  // Dubbele-init-guard: bootstrap én het INITIAL_SESSION/SIGNED_IN-event
  // proberen allebei te initialiseren; per gebruiker doen we het één keer.
  // `initialized` = klaar (blijft na succes); `initializing` = nú bezig, en
  // wordt SYNCHROON bij binnenkomst gezet. Zonder die tweede vlag passeerden
  // bij een koude start beide aanroepers de check vóór de vlag ná de awaits
  // gezet was → alles dubbel gefetcht (toestel-registratie, profiel, ±10
  // loadAppData-calls, aanwezigheids-ping).
  const initializedUserIdRef = useRef<string | null>(null);
  const initializingUserIdRef = useRef<string | null>(null);
  // Lopende toestelregistratie tijdens de parallelle start (punt 19): de
  // 403-listener wacht hierop i.p.v. meteen het wachtscherm te tonen.
  const registratieRef = useRef<Promise<'approved' | 'pending' | 'revoked' | null> | null>(null);
  // Is er in deze pagina een profiel geladen? Alleen dan herlaadt een
  // afmelding de pagina (zie rondAfmeldingAf): zonder profiel is er niets van
  // een account in het geheugen, en zo kan een herlaad nooit de volgende
  // uitlokken.
  const profielGeladenRef = useRef(false);
  // De lopende afronding van een afmelding: knop, gedwongen uitlog en het
  // SIGNED_OUT-event komen bij dezelfde afmelding alle drie langs.
  const afmeldingRef = useRef<Promise<void> | null>(null);
  const setRecoveryMode = (v: boolean) => {
    isPasswordRecoveryRef.current = v;
    setIsPasswordRecovery(v);
  };
  // Twee-stapsverificatie (staf): tussenscherm vóór de app, zie initializeAuthenticatedApp.
  const [tweeStaps, setTweeStaps] = useState<{ stap: 'code' | 'inschrijven'; factorId: string | null } | null>(null);
  // Gedeeld toestel (Instellingen › Beveiliging): automatisch afmelden na een half uur stilte.
  const [gedeeldToestel, setGedeeldToestel] = useState<boolean>(() => (typeof window !== 'undefined' ? isGedeeldToestel() : false));
  // Start van de pagina na dat half uur (beveiligingstest 03-12, punt 7): de
  // sessie die er nog staat wordt eerst afgemeld, vóór er iets van het account
  // geladen is. Eén keer gelezen, bij de eerste render: daarna zet de
  // inactiviteitshook het bewaarde moment zelf op nu. De vlag valt weg zodra
  // die afmelding rond is of er geen sessie bleek te staan; wie zich daarna op
  // dezelfde pagina aanmeldt, start gewoon.
  const startVerlopenRef = useRef<boolean | null>(null);
  startVerlopenRef.current ??= typeof window !== 'undefined' && startNaStilte();
  const startAfmeldingRef = useRef<Promise<void> | null>(null);
  // Bij de start stond er een sessie in de opslag die niet te verversen was
  // (geen bereik) en het half uur was nog niet om: ze kan later alsnog
  // binnenkomen, zie de auth-luisteraar.
  const hangendeSessieRef = useRef(false);
  /** Moet deze sessie eruit omdat de pagina na een half uur stilte startte?
   *  Niet als ze uit de aanmeldlink komt waarmee de pagina opende: die is
   *  vers, en vanaf dan geldt de start als gewoon (een latere verversing
   *  draagt een ander token). Elke andere sessie wel, ook met een link in
   *  het adres. */
  const naStilteAfmelden = (s: Session | null): boolean => {
    if (!s || !startVerlopenRef.current) return false;
    if (!komtUitAanmeldlink(s)) return true;
    startVerlopenRef.current = false;
    return false;
  };

  useEffect(() => {
    let isMounted = true;

    // Zonder client géén listener registreren: de destructure hieronder zou
    // op undefined crashen vóór het config-foutscherm ooit rendert.
    if (!supabase) {
      setAuthReady(true);
      return;
    }

    const bootstrap = async () => {
      if (!supabase) {
        setAuthReady(true);
        return;
      }

      // try/finally: wat er ook misgaat (netwerk, Supabase-lock-hang in een
      // ander tabblad, API-fout), de app mag NOOIT eeuwig op 'Sessie
      // laden…' blijven staan — dan liever terugvallen op het loginscherm.
      try {
        const { data } = await supabase.auth.getSession();
        if (!isMounted) return;

        // Gedeeld toestel, meer dan een half uur stil: eerst afmelden. Vóór
        // setSession, zodat er van deze sessie niets in de state komt.
        if (naStilteAfmelden(data.session)) {
          await meldAfNaStilte();
          return;
        }

        setSession(data.session);
        if (data.session) {
          markeerSessie();
          // Al aangemeld: een uitnodigingslink opent dan gewoon de app, met
          // een woord uitleg (op een gedeeld toestel eerst afmelden).
          if (uitnodiging) {
            setUitnodiging(null);
            window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
            showToast('Uitnodiging niet geopend: je bent al aangemeld. Is ze voor iemand anders, meld dan eerst af.', 'info');
          }
          // Chunk van de landingsview alvast ophalen, parallel met /api/me —
          // anders begon die download pas ná het profiel (prestatiebudget
          // 09-2026). Niet op het loginscherm: daar zou hij het kritieke pad
          // beconcurreren. currentView = de view bij het opstarten (lege deps).
          prefetchView(k().currentView);
          await initializeAuthenticatedApp(data.session.access_token, data.session.user.id);
        }
      } catch (error) {
        console.error('Auth bootstrap error:', error);
      } finally {
        if (isMounted) setAuthReady(true);
      }
    };

    bootstrap();

    // Watchdog: mocht getSession() tóch blijven hangen (bekend Supabase-
    // fenomeen met meerdere open tabbladen), forceer dan na 8s een render
    // zodat de gebruiker kan inloggen i.p.v. naar een spinner te staren.
    const watchdog = window.setTimeout(() => {
      // Niet tijdens de afronding van een afmelding: die houdt het
      // laadscherm zelf vast tot de herlaad (en heeft haar eigen vangnet).
      if (isMounted && !afmeldingRef.current) setAuthReady(true);
    }, 8000);

    const { data: authListener } = supabase?.auth.onAuthStateChange(async (event, nextSession) => {
      if (!isMounted) return;

      if (event === 'PASSWORD_RECOVERY') {
        // Ook het herstelscherm alleen voor een sessie uit de link van deze
        // start (zie naStilteAfmelden).
        if (naStilteAfmelden(nextSession)) {
          void meldAfNaStilte();
          return;
        }
        setRecoveryMode(true);
        setSession(nextSession);
        setAuthReady(true);
        return;
      }

      // While user is completing a password reset, skip the normal profile
      // bootstrap — the recovery form handles sign-out itself when done.
      if (isPasswordRecoveryRef.current && nextSession) {
        setSession(nextSession);
        setAuthReady(true);
        return;
      }

      // Start na een half uur stilte op een gedeeld toestel (zie de
      // bootstrap). Elke gebeurtenis met een sessie, niet alleen
      // INITIAL_SESSION: supabase-js stuurt bij het herstellen van een sessie
      // ook SIGNED_IN of TOKEN_REFRESHED, en die mogen de sessie die net
      // afgemeld wordt niet alsnog opstarten.
      if (naStilteAfmelden(nextSession)) {
        void meldAfNaStilte();
        return;
      }
      // De sessie die bij de start niet te verversen was, komt binnen nu het
      // bereik terug is, terwijl hier nog niemand aangemeld is. Is het half
      // uur intussen om, dan gaat ze eruit zoals bij een start. Alleen
      // TOKEN_REFRESHED: zo meldt supabase-js een verlopen sessie die het
      // alsnog kon verversen; een aanmelding via het formulier is SIGNED_IN.
      if (nextSession && event === 'TOKEN_REFRESHED' && hangendeSessieRef.current && startNaStilte()) {
        void meldAfNaStilte();
        return;
      }

      setSession(nextSession);
      // TOKEN_REFRESHED/USER_UPDATED: alleen de sessie verversen — een
      // volledige her-init (12 fetches + overlay) elk uur is onnodig en
      // stoort de gebruiker midden in z'n werk.
      if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        setAuthReady(true);
        return;
      }
      if (nextSession) {
        // Al ingelogd bij het openen: de link is gewoon geopend, er valt na
        // een latere login niets meer naar terug te keren (tranche 3C).
        if (event === 'INITIAL_SESSION') neemStartDoel();
        // Verse sessie: de onderdrukking van fout-toasts en de eenmalige
        // uitlog-guard weer vrijgeven, anders blijft de app na opnieuw
        // inloggen stil bij échte fouten.
        sessieBeeindigdRef.current = false;
        forceSignOutRef.current = false;
        hangendeSessieRef.current = false;
        await initializeAuthenticatedApp(nextSession.access_token, nextSession.user.id);
      } else if (event === 'INITIAL_SESSION') {
        // Koude start zonder sessie: geen afmelding, dus niets wissen en
        // nooit herladen. De URL blijft staan (een link naar /verlof/<id>
        // blijft dus ook na een herlaad van het inlogscherm bewaard) en
        // handleLogin gaat er na het inloggen heen (tranche 3C, 23-09). Het
        // browser-push-abonnement gaat wel uit: liep de sessie af terwijl de
        // app dicht was, dan erft een volgende gebruiker op dit toestel geen
        // meldingen van het vorige account. Staat er nog een sessie in de
        // opslag die nu niet te verversen is (geen bereik), dan blijft de
        // markering van push staan: komt die gebruiker terug, dan hoort hij dat
        // zijn meldingen uit staan (controle 09-12, nr. 3).
        if (isPushSupported()) void unsubscribeFromPush({}, { houdMarkering: heeftOpgeslagenSessie() }).catch(() => {});
        wisAccountStaat();
        // Gedeeld toestel (beveiligingstest 03-12, punt 7). Staat er nog een
        // sessie in de opslag die nu niet te verversen is (geen bereik), dan
        // blijft alles staan, tenzij het half uur om is: dan gaat ze weg zoals
        // hierboven (ook als ze pas later binnenkomt, `hangendeSessieRef`).
        // Staat er geen sessie meer (ze verliep terwijl de app
        // dicht was), dan gaat de privé-cache van de vorige gebruiker weg; die
        // bleef vroeger staan tot iemand anders zich aanmeldde.
        if (isGedeeldToestel()) {
          if (heeftOpgeslagenSessie()) {
            if (startVerlopenRef.current) {
              void meldAfNaStilte();
              return;
            }
            hangendeSessieRef.current = true;
          } else {
            vergeetLaatsteActiviteit();
            onthoudGebruiker(AFGEMELD);
            void wisPriveCaches();
          }
        }
        startVerlopenRef.current = false;
      } else {
        // Een echte afmelding, ook als Supabase ze zelf afkondigt (sessie
        // verlopen, elders afgemeld): zelfde afronding als de knop. Terug naar
        // het dashboard, zodat de volgende gebruiker daar start. Kwam ze niet
        // van de knop of van een gedwongen uitlog en volgt er een herlaad, dan
        // is dit het moment om de uitleg klaar te zetten: de 401 die er
        // vroeger voor zorgde, komt na de herlaad niet meer aan.
        setCurrentView('dashboard');
        if (!forceSignOutRef.current && magHerladen()) {
          forceSignOutRef.current = true;
          noteerUitlogReden('sessie');
        }
        void rondAfmeldingAf();
        return;
      }
      setAuthReady(true);
    });

    return () => {
      isMounted = false;
      window.clearTimeout(watchdog);
      authListener?.subscription.unsubscribe();
    };
  }, []);

  // Terug uit de achtergrond: de ververs-timer van Supabase staat stil zolang
  // de PWA in de app-switcher hangt, dus na een paar uur is het token bij
  // hervatten verlopen en liep de eerstvolgende call tegen een 401 — precies
  // het patroon achter de trosjes fouten in de log. Hier vernieuwen we vóór er
  // iets geladen wordt; de 401-retry in apiFetch blijft het vangnet.
  useEffect(() => {
    if (!supabase || !session) return;
    const controleer = () => {
      if (document.visibilityState !== 'visible') return;
      const verlooptOp = session.expires_at ? session.expires_at * 1000 : 0;
      // Marge van een minuut: een net-niet-verlopen token is tegen de tijd dat
      // de eerste fetch aankomt alsnog te oud.
      if (verlooptOp && verlooptOp - Date.now() > 60_000) return;
      void vernieuwSessie();
    };
    document.addEventListener('visibilitychange', controleer);
    return () => document.removeEventListener('visibilitychange', controleer);
  }, [session]);

  // Auth-events uit apiFetch (src/lib/api.ts) — die heeft geen toegang tot
  // deze React-state, dus een verlopen sessie, gedeactiveerd account of
  // geblokkeerd toestel komt via window-events hierheen; één plek voor álle
  // API-calls, ook die van App zelf.
  useEffect(() => {
    // De uitleg staat op het inlogscherm (reden 'sessie'). De reden uit het
    // event ging hier al niet mee naar forceSignOut; dat is zo gelaten.
    const onExpired = () => { void forceSignOut(); };
    const onDeviceBlocked = (event: Event) => {
      const code = (event as CustomEvent<{ code?: string }>).detail?.code;
      const blokkeer = (status: 'pending' | 'revoked') => {
        setDeviceBlocked(status);
        void wisPriveCaches(); // ingetrokken/wachtend toestel: geen offline rooster of ritblad meer
      };
      // Parallelle start (punt 19): /api/me en de toestelregistratie lopen
      // tegelijk. Op een gloednieuw toestel geeft /api/me dan 403
      // device_unknown vóórdat de registratie het als eerste toestel heeft
      // goedgekeurd; het oordeel van de registratie wint, dus geen wachtscherm
      // dat meteen weer verdwijnt. Buiten de start (registratie klaar) telt
      // de 403 zoals altijd meteen.
      const lopend = registratieRef.current;
      if (lopend) {
        void lopend.then((status) => { if (status === 'pending' || status === 'revoked') blokkeer(status); });
        return;
      }
      blokkeer(code === 'device_revoked' ? 'revoked' : 'pending');
    };
    // Server zegt 403 mfa_required (staf zonder code in deze sessie): naar het
    // codescherm, of naar inschrijven als er nog geen authenticator is.
    const onMfaRequired = () => {
      startOnderbroken();
      void leesTweeStapsStatus().then((status) => {
        setTweeStaps(status?.factorId ? { stap: 'code', factorId: status.factorId } : { stap: 'inschrijven', factorId: null });
      });
    };
    const onGedeeldToestel = (event: Event) => {
      setGedeeldToestel(!!(event as CustomEvent<{ aan: boolean }>).detail?.aan);
    };
    window.addEventListener('vhb-auth-expired', onExpired);
    window.addEventListener('vhb-device-blocked', onDeviceBlocked as EventListener);
    window.addEventListener('vhb-mfa-required', onMfaRequired);
    window.addEventListener(GEDEELD_TOESTEL_EVENT, onGedeeldToestel);
    return () => {
      window.removeEventListener('vhb-auth-expired', onExpired);
      window.removeEventListener('vhb-device-blocked', onDeviceBlocked as EventListener);
      window.removeEventListener('vhb-mfa-required', onMfaRequired);
      window.removeEventListener(GEDEELD_TOESTEL_EVENT, onGedeeldToestel);
    };
  }, []);

  // Idempotente harde logout vanuit een API-respons (verlopen sessie /
  // gedeactiveerd account). Eén keer per sessie: onAuthStateChange(SIGNED_OUT)
  // wist verder alle state en toont LoginView.
  const forceSignOutRef = useRef(false);
  const forceSignOut = async (reden: 'sessie' | 'inactief' = 'sessie', metUitleg = true) => {
    if (forceSignOutRef.current) return;
    forceSignOutRef.current = true;
    // Vanaf hier is élke lopende fetch gedoemd: hun catch-blokken mogen geen
    // eigen fout-toast meer tonen (dat waren er vijf tegelijk) en ook niets
    // meer naar de foutenlog sturen. showToast leest deze vlag.
    sessieBeeindigdRef.current = true;
    if (metUitleg) noteerUitlogReden(reden);
    await meldAf();
  };

  /** De afmelding bij een start na een half uur stilte op een gedeeld toestel:
   *  één keer, wie er ook om vraagt (bootstrap en de auth-gebeurtenissen).
   *  Zonder profiel in deze pagina herlaadt ze niet: het inlogscherm komt op
   *  zijn plaats, met de uitleg. Opende de pagina met een uitnodiging, dan
   *  komt daarna de landing van die uitnodiging en blijft de uitleg weg (ze
   *  zou anders pas bij een latere afmelding opduiken). */
  const meldAfNaStilte = (): Promise<void> => (startAfmeldingRef.current ??= forceSignOut('inactief', !uitnodiging)
    .finally(() => { startVerlopenRef.current = false; hangendeSessieRef.current = false; }));

  /** De melding hoort thuis op het inlogscherm, niet in een toast die meteen
   *  daarna achter LoginView verdwijnt. Via state (LoginView kan al
   *  gemonteerd zijn) én sessionStorage (overleeft de herlaad). */
  const noteerUitlogReden = (reden: 'sessie' | 'inactief') => {
    setUitlogMelding(reden);
    try { sessionStorage.setItem(LOGIN_MELDING_KEY, reden); } catch { /* privémodus */ }
  };

  /** Herlaadt een afmelding de pagina? Alleen als er in deze pagina een
   *  profiel geladen was, en niet tijdens een wachtwoordherstel: dat scherm
   *  meldt zelf af en gaat door op zijn plaats. */
  const magHerladen = () => profielGeladenRef.current && !isPasswordRecoveryRef.current;

  /** Wat er van het account in de React-state staat, weg. Op zijn plaats:
   *  dit is ook de terugval wanneer herladen niet kan. */
  const wisAccountStaat = () => {
    startOnderbroken();
    setRecoveryMode(false);
    setSession(null);
    setCurrentUser(null);
    setMonitoringUser(null);
    resetPush();
    setDeviceBlocked(null);
    setTweeStaps(null);
    initializedUserIdRef.current = null;
    initializingUserIdRef.current = null;
    resetAll();
  };

  /**
   * Eén afronding voor elke afmelding (beveiligingsscan 01-10): de knop, de
   * gedwongen uitlog en de sessie die Supabase zelf beëindigt. Daarna staat er
   * niets van het vorige account meer in het geheugen of in de privé-caches
   * (src/lib/afmelden.ts).
   *
   *  1. State en toasts weg (een toast kan een gedownload bestand vasthouden).
   *  2. De privé-caches weg. Dit loopt ná de laatste netwerkaanroep van de
   *     afmelding (signOut roept de listener pas na zijn eigen verzoek), zodat
   *     een laat antwoord ze niet opnieuw vult.
   *  3. De pagina herladen: alleen dat haalt lopende verzoeken en hun
   *     closures echt weg. Alleen als er in deze pagina een profiel geladen
   *     was, niet tijdens een wachtwoordherstel (dat scherm meldt zelf af en
   *     gaat door), en alleen als de schil er daarna nog is (`kanHerladen`).
   *     Tot de herlaad staat het laadscherm er, niet het inlogscherm: dat
   *     zou anders de melding uit sessionStorage al verbruiken, en wat iemand
   *     er intikt ging met de herlaad verloren.
   *
   * Geen lus: herladen vraagt een profiel dat in déze pagina geladen is. Na
   * de herlaad is er geen sessie meer (signOut haalde ze uit de opslag), dus
   * ook geen profiel; een start zonder profiel herlaadt nooit.
   */
  const rondAfmeldingAf = (): Promise<void> => (afmeldingRef.current ??= (async () => {
    const herlaad = magHerladen();
    haalAanmeldscherm(); // nodig als er niet herladen wordt; nooit op gewacht
    // Wat nog onderweg is, strandt: geen fout-toasts meer.
    sessieBeeindigdRef.current = true;
    setAuthReady(!herlaad);
    wisAccountStaat();
    wisToasts();
    vergeetEffectiefThema();
    // De privé-caches gaan weg en zijn van niemand meer: wie hierna start,
    // doorloopt de volledige controle (zie AFGEMELD).
    onthoudGebruiker(AFGEMELD);
    // Het moment van de laatste activiteit hoorde bij deze sessie.
    vergeetLaatsteActiviteit();
    // Het lokale push-abonnement moet weg zijn vóór de herlaad het afbreekt.
    await Promise.all([wisPriveCaches(), isPushSupported() ? unsubscribeFromPush({}).catch(() => {}) : null]);
    if (herlaad && await kanHerladen(isOnlineNu())) {
      // Via de lagenstapel: stond er een menu, paneel of venster open, dan
      // ruimt dat bij het sluiten zijn stap in de historiek op, en zo'n
      // terugstap breekt een herlaad die al onderweg is weer af.
      naOpruimen(() => window.location.reload());
      // Vangnet: blijft de herlaad uit, dan komt het inlogscherm alsnog op
      // zijn plaats; bij een herlaad sterft deze wachttijd met de pagina.
      await new Promise((klaar) => window.setTimeout(klaar, 5000));
      // Kwam de nette herlaad niet (de opruiming van de lagen bleef hangen),
      // dan toch herladen zolang er bereik is. Anders blijft hij in de wachtrij
      // staan en vuurt hij later alsnog, midden in het werk van wie zich hierna
      // op dezelfde pagina aanmeldt: werkplaats-pc 19-10, 40 s na de afmelding,
      // tijdens het opslaan van een werkprestatie (opgeslagen, maar de toast
      // zei 'mislukt'). Zonder bereik blijft het inlogscherm het vangnet.
      // Geen lus: na de herlaad is er geen sessie en dus geen profiel.
      if (isOnlineNu()) window.location.reload();
    }
    afmeldingRef.current = null;
    setAuthReady(true);
  })());

  /** Afmelden bij Supabase, daarna de afronding. De push-afmelding gaat
   *  voor: die heeft nog een geldig token nodig. Alles best-effort, het
   *  afmelden mag nooit blijven hangen. `bereik`: alleen dit toestel of elke
   *  sessie van het account (src/lib/afmelden.ts); de gedwongen uitlog blijft
   *  bij elke sessie. */
  const meldAf = async (bereik: AfmeldBereik = 'global') => {
    haalAanmeldscherm();
    try {
      if (session?.access_token && isPushSupported()) {
        await unsubscribeFromPush({ Authorization: `Bearer ${session.access_token}`, ...deviceHeaders() });
      }
    } catch { /* best-effort */ }
    // Ook als signOut faalt, is de sessie hierna uit de opslag.
    await meldAfBijSupabase(supabase?.auth, bereik);
    // signOut vuurt SIGNED_OUT en de listener rondt al af; faalt signOut
    // zelf, dan blijft dat event uit en doet deze aanroep het werk.
    await rondAfmeldingAf();
  };

  // apiFetch + vernieuwSessie staan in src/lib/api.ts: één implementatie voor
  // App én de losse views/lib-helpers (controle-ronde 27-08, bevinding 19).
  // Verlopen sessie / gedeactiveerd account / geblokkeerd toestel komen via
  // window-events terug (zie de listener hierboven).

  /** Beveiligingsstatus die /api/me voor staf meestuurt (punt 19); ontbreekt
   *  bij een oudere server of de e2e-mock, dan valt de init terug op
   *  /api/me/beveiliging. */
  type ProfielBeveiliging = { mfaVerplicht?: boolean; aal?: 'aal1' | 'aal2' };

  // Eén statuslezing van de tweede stap per token (07-10): bij een aanmelding
  // lopen handleLogin en de init via het auth-event tegelijk en lazen ze de
  // status elk apart (twee keer twee calls naar de aanmelddienst). `vers`
  // dwingt een nieuwe lezing af (de herkansing bij een onleesbare status).
  const tweeStapsLezingRef = useRef<{ token: string; belofte: Promise<TweeStapsStatus | null> } | null>(null);
  const leesStatusGedeeld = (token: string, vers = false): Promise<TweeStapsStatus | null> => {
    const lopend = tweeStapsLezingRef.current;
    if (!vers && lopend && lopend.token === token) return lopend.belofte;
    const belofte = leesTweeStapsStatus();
    tweeStapsLezingRef.current = { token, belofte };
    return belofte;
  };

  const fetchCurrentUser = async (accessToken: string, cacheMag: boolean): Promise<{ appUser: User; beveiliging: ProfielBeveiliging | null; uitCache: boolean }> => {
    const response = await apiFetch('/api/me', { accessToken });
    const uitCache = antwoordUitCache(response);
    // Zonder deze checks werd een JSON-errorbody ({error: ...}) als
    // gebruiker gezet → crash op currentUser.name verderop. Een profiel uit
    // de cache van de service worker telt niet voor iemand anders dan de
    // vorige gebruiker van dit toestel: dan is het het profiel van die vorige.
    if (!response.ok || !magProfiel(uitCache, cacheMag)) {
      throw new Error('Profiel kon niet geladen worden.');
    }
    const data = await response.json();
    if (!data?.id || !data?.role) {
      throw new Error('Ongeldig profiel-antwoord van de server.');
    }
    // /api/me draagt sinds punt 19 ook `toestel` (oordeel over dit toestel)
    // en, voor staf, `beveiliging`; die horen niet in het User-object.
    const { toestel: _toestel, beveiliging, ...appUser } = data as User & { toestel?: unknown; beveiliging?: ProfielBeveiliging };
    // De gebruiker komt pas in de state ná de poort van de tweede stap
    // (initializeAuthenticatedApp): de datalaag en de hooks laden zodra er een
    // gebruiker is, en dat mag niet vóór aal2 (07-10).
    profielGeladenRef.current = true;
    setMonitoringUser(String(appUser.id), appUser.role);
    forceSignOutRef.current = false; // geldige sessie → her-arm de auto-logout
    return { appUser, beveiliging: beveiliging && typeof beveiliging === 'object' ? beveiliging : null, uitCache };
  };

  /** Meldt dit toestel aan bij de server (toestel-whitelist). Faalt stil:
   *  bij een netwerk-/serverfout laten we de app gewoon door — de server-gate
   *  in de API blijft sowieso de autoriteit. */
  const registerThisDevice = async (accessToken: string): Promise<'approved' | 'pending' | 'revoked' | null> => {
    try {
      const res = await fetch('/api/devices/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}`, ...deviceHeaders() },
        body: JSON.stringify({ name: deriveDeviceName() }),
      });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      return data?.status === 'approved' || data?.status === 'pending' || data?.status === 'revoked' ? data.status : null;
    } catch {
      return null;
    }
  };

  const initializeAuthenticatedApp = async (accessToken: string, authUserId?: string) => {
    // Progressieve boot: alleen het profiel (één snelle call) blokkeert de
    // eerste render; alle overige data streamt op de achtergrond binnen.
    if (authUserId && (initializedUserIdRef.current === authUserId || initializingUserIdRef.current === authUserId)) return;
    // Synchroon markeren dat we bezig zijn — vóór de eerste await, zodat een
    // vrijwel gelijktijdige tweede aanroeper meteen terugkeert.
    if (authUserId) initializingUserIdRef.current = authUserId;
    try {
      // Gedeeld toestel: is dit iemand anders dan de vorige keer, dan gaan de
      // privé-caches eerst weg en telt een profiel uit de cache niet.
      // Vergeleken op het auth-id van de sessie, vóór het profiel: het id in
      // een profiel uit de cache bewijst niets.
      const cacheMag = await borgGebruiker(authUserId);
      // Toestelregistratie en profiel tegelijk (punt 19, 15-09). Vroeger
      // serieel: register → /api/me → (staf) beveiliging → data, drie
      // roundtrips vóór de eerste inhoud. De server-gate op /api/me blijft
      // de autoriteit: slaagt /api/me, dan is dit toestel goedgekeurd (of
      // staf/schakelaar uit) en hoeven we het registratie-antwoord niet af
      // te wachten; de registratie werkt intussen last_seen bij. Faalt
      // /api/me (403 device_* op een nieuw of geblokkeerd toestel), dan
      // beslist het registratie-oordeel: eerste toestel = 'approved' → één
      // keer opnieuw; pending/revoked → wachtscherm. De 403 van de eerste
      // poging komt óók als window-event binnen; de listener wacht dan op
      // hetzelfde oordeel (registratieRef), dus geen flits van het
      // wachtscherm op een gloednieuw toestel.
      const registratie = registerThisDevice(accessToken);
      registratieRef.current = registratie;
      // 2FA-status tegelijk met het profiel (ronde 3, 19-09): listFactors doet
      // intern een netwerk-getUser en stond voor staf serieel ná /api/me. De
      // poort zelf verandert niet: het resultaat wordt pas gelezen als de rol
      // staf blijkt. De rol-hint van de vorige start bespaart chauffeurs de
      // overbodige call; zonder hint (nieuw toestel) starten we hem wel. De
      // hint stuurt alleen het moment, nooit de beslissing. Verwerpt nooit
      // (leesTweeStapsStatus vangt zelf af), dus een ongelezen belofte is veilig.
      let rolHint: string | null = null;
      try { rolHint = window.localStorage.getItem(LAST_ROLE_KEY); } catch { /* opslag geblokkeerd */ }
      const vroegeTweeStaps = rolHint === 'chauffeur' || rolHint === 'technieker' ? null : leesStatusGedeeld(accessToken);
      let profiel: Awaited<ReturnType<typeof fetchCurrentUser>>;
      try {
        profiel = await fetchCurrentUser(accessToken, cacheMag);
      } catch (eersteFout) {
        const deviceStatus = await registratie;
        // De toestel-403 van apiFetch draagt de servermelding ("Dit toestel
        // is niet geregistreerd…", "…wacht op goedkeuring…", "…geblokkeerd…").
        const toestelFout = isToestelGeblokkeerd(eersteFout) || (eersteFout instanceof Error && /toestel/i.test(eersteFout.message));
        if (deviceStatus === 'pending' || deviceStatus === 'revoked' || (deviceStatus === null && toestelFout)) {
          // Registratie mislukt (null) terwijl /api/me een toestelreden gaf:
          // dezelfde uitkomst als vroeger, het wachtscherm met "Opnieuw controleren".
          setDeviceBlocked(deviceStatus === 'revoked' ? 'revoked' : 'pending');
          void wisPriveCaches();
          setIsInitialLoad(false);
          initializingUserIdRef.current = null; // "Opnieuw controleren" moet opnieuw kunnen initialiseren
          return; // dedup-vlag (initialized) bewust niet zetten
        }
        // Geen toestelreden en geen registratie-oordeel: een gewone hik, de
        // algemene foutafhandeling hieronder. Met 'approved' (zojuist als
        // eerste toestel goedgekeurd) één herkansing.
        if (deviceStatus === null) throw eersteFout;
        profiel = await fetchCurrentUser(accessToken, cacheMag);
      } finally {
        registratieRef.current = null;
      }
      setDeviceBlocked(null);
      const { appUser, beveiliging, uitCache } = profiel;
      markeerProfiel(appUser.role);
      // Twee-stapsverificatie (staf): ingeschreven maar nog geen code in deze
      // sessie = codescherm; geen authenticator terwijl de server hem eist =
      // inschrijfscherm. Chauffeurs slaan dit over. Fail-open: lukt de status
      // niet (mock-Supabase, oude sessie), dan gaat de app gewoon door en
      // vangt de 403 mfa_required van de server het alsnog. `mfaVerplicht`
      // komt sinds punt 19 mee in /api/me (geen aparte roundtrip meer);
      // alleen een oudere server zonder dat veld vraagt het nog apart.
      // Niets laden vóór aal2 (07-10): de server zegt in `beveiliging` ook
      // op welk niveau de sessie staat. Eist hij de code terwijl de status
      // van de client niet leesbaar is, dan was dat vroeger "geen stap" en
      // vertrok de hele laadronde met het aal1-token (verzoek voor verzoek
      // geweigerd); nu is de stap zeker en leest het codescherm de status
      // zelf, na één herkansing hier (beslisTweeStaps).
      if (appUser.role === 'planner' || appUser.role === 'admin') {
        const [status, bev] = await Promise.all([
          vroegeTweeStaps ?? leesStatusGedeeld(accessToken),
          beveiliging
            ? Promise.resolve(beveiliging)
            : (apiFetch('/api/me/beveiliging', { accessToken }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as Promise<ProfielBeveiliging | null>),
        ]);
        let besluit = beslisTweeStaps(status, bev);
        if (besluit.onzeker) besluit = beslisTweeStaps(await leesStatusGedeeld(accessToken, true), bev);
        if (besluit.stap !== 'geen') {
          startOnderbroken();
          setTweeStaps({ stap: besluit.stap, factorId: besluit.factorId });
          setIsInitialLoad(false);
          initializingUserIdRef.current = null; // na de code opnieuw initialiseren
          return;
        }
      }
      setTweeStaps(null);
      setCurrentUser(appUser);
      // Een profiel van de server: vanaf hier zijn de privé-caches van deze
      // gebruiker (borgGebruiker hierboven wiste ze als het iemand anders was).
      if (!uitCache) await bevestigGebruiker(authUserId, String(appUser.id));
      try {
        window.localStorage.setItem(LAST_ROLE_KEY, appUser.role);
      } catch {
        // localStorage geblokkeerd, geen blocker voor de boot
      }
      // Pas NA een geslaagd profiel de dedup-vlag zetten — anders blijft de
      // gebruiker bij een transiente /api/me-fout vasthangen op 'Profiel
      // laden…' (een volgend auth-event werd door de vlag kortgesloten).
      if (authUserId) { initializedUserIdRef.current = authUserId; initializingUserIdRef.current = null; }
      // Aanwezigheids-ping: wie de app opent met een nog geldige sessie logt
      // niet opnieuw in en was daardoor onzichtbaar in "Actieve gebruikers
      // per dag". De server dedupliceert per dag. Best-effort, fire-and-forget.
      // De startmeting van de vorige start reist mee (`start`, geen extra
      // verzoek) en gaat na een 2xx weg (src/lib/startMeting.ts).
      const vorige = vorigeStart();
      void apiFetch('/api/auth/session', {
        method: 'POST',
        body: JSON.stringify({ action: 'resume', start: vorige?.start }),
        accessToken,
      }).then((r) => { if (r.ok) vorige?.wis(); }).catch(() => {});
      void loadAppData(appUser, accessToken);
    } catch (error) {
      console.error('Error initializing app:', error);
      startOnderbroken();
      if (authUserId) { initializedUserIdRef.current = null; initializingUserIdRef.current = null; } // her-init toestaan bij een volgend auth-event
      // Zette handleLogin de gebruiker al (hij loopt gelijk met deze init),
      // dan stond de app tot 05-11 half open: geen gegevens, geen Foutkaart,
      // en "Opnieuw proberen" deed niets omdat de laadbeurt nooit begon. Dan
      // de laadbeurt alsnog starten met dat profiel (hetzelfde als /api/me
      // geeft), zodat de gewone laadfout het overneemt: de toast met
      // "Opnieuw proberen" en de Foutkaarten met hun herkansing.
      const alAangemeld = currentUserRef.current;
      if (alAangemeld) { void loadAppData(alAangemeld, accessToken); return; }
      setIsInitialLoad(false);
      showToast('Kon je profiel niet laden. Vernieuw de pagina of log opnieuw in.', 'error');
    }
  };

  const handleLogin = async (accessToken?: string) => {
    // Aanmelden via het formulier: geen gewone warme start.
    startOnderbroken();
    const token = accessToken || session?.access_token;
    if (!token) return;

    const response = await apiFetch('/api/auth/session', {
      method: 'POST',
      body: JSON.stringify({ action: 'start' }),
      accessToken: token,
    });
    const text = await response.text();
    let user;
    try {
      user = JSON.parse(text);
    } catch {
      throw new Error('De server gaf geen geldig antwoord terug. Controleer of de nieuwste backend deploy actief is.');
    }
    if (!response.ok || !user?.id || !user?.role) {
      throw new Error(user?.error || 'Sessie kon niet gestart worden. Probeer opnieuw.');
    }
    // Terug naar de oorspronkelijke bestemming (src/app/terugNaLogin.ts, lui
    // geladen), vóór setCurrentUser: zo beslist de rol-guard één keer over
    // het echte doel. Geen (geldig) doel = het dashboard zoals vroeger.
    const ruwDoel = neemStartDoel();
    const terug = ruwDoel ? await import('./terugNaLogin').then((m) => m.naarStartDoel(ruwDoel), () => false) : false;
    // `beveiliging` hoort niet in het User-object (zie fetchCurrentUser).
    const { beveiliging, ...profiel } = user as User & { beveiliging?: ProfielBeveiliging };
    profielGeladenRef.current = true;
    // Tweede stap vóór alles (07-10, "niets laden vóór aal2"): een planner of
    // admin die de code nog moet geven krijgt eerst het codescherm, en de
    // gebruiker komt pas in de state ná de code (via de init met de
    // aal2-sessie, naTweeStaps), want de datalaag en de hooks laden zodra er
    // een gebruiker is. Vroeger stond de gebruiker hier al en vertrok
    // /api/users met het aal1-token, dat de server weigerde (laadfout-toast
    // tot #712).
    if (profiel.role === 'planner' || profiel.role === 'admin') {
      const bev = beveiliging ?? null;
      let besluit = beslisTweeStaps(await leesStatusGedeeld(token), bev);
      if (besluit.onzeker) besluit = beslisTweeStaps(await leesStatusGedeeld(token, true), bev);
      if (besluit.stap !== 'geen') {
        setTweeStaps({ stap: besluit.stap, factorId: besluit.factorId });
        if (!terug) setCurrentView('dashboard');
        return;
      }
    }
    setCurrentUser(profiel);
    await fetchUsers(token);
    if (!terug) setCurrentView('dashboard');
  };

  const handleLogout = async () => {
    // Een eigen afmelding is geen verlopen sessie: wat intussen een 401
    // krijgt, mag die uitleg niet op het inlogscherm zetten.
    forceSignOutRef.current = true;
    sessieBeeindigdRef.current = true;
    try {
      if (session?.access_token) {
        await apiFetch('/api/auth/session', {
          method: 'POST',
          body: JSON.stringify({ action: 'end' }),
        });
      }
    } catch (error) {
      console.error('Error ending session:', error);
    }
    // Push-abonnement, Supabase en de afronding (privé-caches, herlaad):
    // dezelfde weg als de gedwongen uitlog. Alleen dit toestel, behalve op
    // een gedeeld toestel (05-10): afmelden op de computer liet tot dan ook de
    // eigen telefoon zonder sessie achter.
    await meldAf(bereikVanAfmelding(gedeeldToestel));
  };

  /** Na de tweede stap: challengeAndVerify gaf een nieuwe (aal2-)sessie; die
   *  opnieuw ophalen en de app alsnog initialiseren. */
  const naTweeStaps = async () => {
    // challengeAndVerify gaf een nieuwe (aal2-)sessie; die opnieuw
    // ophalen en de app alsnog initialiseren.
    const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
    const verse = data.session ?? session;
    // Het scherm van de tweede stap bestaat alleen met een sessie; dit is de
    // typevernauwing voor TypeScript, geen nieuw pad.
    if (!verse) return;
    // De socket meteen het aal2-token geven (zie ververRealtimeToken).
    ververRealtimeToken(verse.access_token);
    setSession(verse);
    setTweeStaps(null);
    initializedUserIdRef.current = null;
    initializingUserIdRef.current = null;
    void initializeAuthenticatedApp(verse.access_token, verse.user?.id);
  };

  /** "Opnieuw controleren" op het toestel-wachtscherm. */
  const controleerToestelOpnieuw = async () => {
    if (!session?.access_token) return;
    const status = await registerThisDevice(session.access_token);
    if (status === 'approved' || status === null) {
      setDeviceBlocked(null);
      initializedUserIdRef.current = null;
      initializingUserIdRef.current = null;
      void initializeAuthenticatedApp(session.access_token, session.user?.id);
    } else {
      setDeviceBlocked(status);
      showToast('Nog niet goedgekeurd, vraag de planning om dit toestel goed te keuren.', 'info');
    }
  };

  // Gedeeld toestel: na 30 minuten zonder aanraking terug naar het
  // loginscherm, met uitleg (verbeterronde 07-09, nr. 12).
  useInactiviteitsUitlog(gedeeldToestel && (!!currentUser || !!tweeStaps), () => {
    void forceSignOut('inactief');
  });

  // Eigen voorkeuren bijwerken zonder /api/me opnieuw te laden: de eigen
  // onderbalk van een admin (14-12) verschijnt meteen in de balk. Alleen de
  // voorkeuren, en alleen voor dezelfde gebruiker: een laat antwoord na het
  // afmelden of voor een ander account schrijft niets in die sessie.
  const werkVoorkeurenBij: WerkVoorkeurenBij = useCallback((userId, wijzig) => {
    setCurrentUser((u) => (u && String(u.id) === userId ? { ...u, dashboardVoorkeuren: wijzig(u.dashboardVoorkeuren) } : u));
  }, []);

  return {
    session, setSession, authReady, warmeStart, currentUser,
    isPasswordRecovery, setRecoveryMode, uitnodiging, setUitnodiging,
    deviceBlocked, setDeviceBlocked, uitlogMelding, tweeStaps, setTweeStaps, gedeeldToestel,
    sessieBeeindigdRef, toestelGeblokkeerdRef, profielGeladenRef,
    forceSignOut, handleLogin, handleLogout, naTweeStaps, controleerToestelOpnieuw, werkVoorkeurenBij,
  };
}
