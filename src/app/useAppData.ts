import { useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { User, View } from '../types';
import { useDataKern, useStabieleActies, type BronMeting, type DataCtx, type ShowToast } from './data/kern';
import { useActiviteitData } from './data/activiteit';
import { usePlanningData } from './data/planning';
import { useVerlofData } from './data/verlof';
import { useRuilData } from './data/ruil';
import { useMensenData } from './data/mensen';
import { useCommunicatieData } from './data/communicatie';
import { useMeldingenData } from './data/meldingen';
import { UITGESTELD_PER_VIEW, uitgesteldVoor, type Collectie, type Uitgesteld } from './data/poort';
import { markeerGegevens } from '../lib/startMeting';

/**
 * De datalaag van het portaal — de compositiewortel. De collecties, hun
 * fetchers en savers wonen per domein in `src/app/data/*` (planning,
 * verlof, ruil, mensen, communicatie, activiteit); de gedeelde vangrails
 * (collectie pas beschrijfbaar na een geslaagde GET) en de revisie-
 * administratie voor optimistic-concurrency zitten in `data/kern.ts`.
 *
 * Deze hook plakt ze aan elkaar, beheert de eerste dataload
 * (`loadAppData`, `isInitialLoad`, `lastSyncedAt`) en geeft één plat object
 * terug — dezelfde vorm als vóór de opsplitsing, zodat App en de views er
 * niets van merken. Views lezen het via `useAppDataContext()`
 * (src/app/AppDataContext.tsx).
 *
 * Stabiel (punt 19, 15-09): het teruggegeven object verandert alleen van
 * referentie wanneer een dátaveld verandert. De acties hebben blijvende
 * identiteiten (`useStabieleActies`) en staan óók apart onder `acties`, voor
 * de acties-context. Vroeger was dit een vers object-literal per render van
 * App, en App rendert bij elke scroll (topbar-schaduw), toast-timer en
 * laadteller, dus elke context-lezer rekende dan mee.
 *
 * `showToast`/`meldLaadfout` komen als functies binnen zodat de meldingen
 * hun bundeling en sessie-onderdrukking in App behouden.
 */
export function useAppData({
  session,
  currentUser,
  dataKlaar,
  currentView,
  showToast,
  meldLaadfout,
}: {
  session: Session | null;
  currentUser: User | null;
  /** Zie DataBasis.dataKlaar (App.tsx berekent hem). */
  dataKlaar: boolean;
  currentView: View;
  showToast: ShowToast;
  meldLaadfout: (bron: string, fout?: unknown) => void;
}) {
  // Start leeg (geen mock-data): tot de eerste fetch klaar is gate't
  // isInitialLoad de skeleton-staat. Geen risico meer dat mock-diensten/
  // gebruikers stilletjes als echte data getoond worden.
  //
  // Volgorde: activiteit eerst (heeft de kern niet nodig, de kern heeft
  // fetchActivityLog wél — savers verversen het logboek van een admin),
  // dan de kern, dan de domeinen. Kruisverbanden lopen via de ctx:
  // verlof.reportSick → planning.refreshCoverageGaps, communicatie.
  // sendUrgentEmail → mensen.users.
  // De kern ontstaat pas ná activiteit (kruisverband), dus het log meldt zijn
  // laadstaat via een ref die hieronder op de kern wordt gezet.
  const kernRef = useRef<DataCtx>(null!);
  const activiteit = useActiviteitData({ session, currentUser, currentView, dataKlaar, kern: kernRef });
  const ctx = useDataKern({ session, currentUser, dataKlaar, showToast, meldLaadfout, fetchActivityLog: activiteit.fetchActivityLog });
  kernRef.current = ctx;
  const planning = usePlanningData(ctx);
  const verlof = useVerlofData({ ...ctx, refreshCoverageGaps: planning.refreshCoverageGaps });
  const ruil = useRuilData(ctx);
  const mensen = useMensenData(ctx);
  const communicatie = useCommunicatieData({ ...ctx, users: mensen.users });
  const meldingenData = useMeldingenData(ctx);

  // Eerste data-fetch nog niet rond? Views kunnen dit gebruiken om
  // skeleton-loaders te tonen i.p.v. lege/mock-data.
  const [isInitialLoad, setIsInitialLoad] = useState(true);

  // Tijdstip van de laatste geslaagde dataload — chauffeurs zien zo hoe vers
  // hun rooster/omleidingen zijn (vooral offline of na een tijd weg).
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  // Actueel scherm voor de uitgestelde laadbeurt: loadAppData loopt over
  // awaits heen en mag niet naar het scherm van bij zijn start kijken.
  const currentViewRef = useRef(currentView);
  currentViewRef.current = currentView;
  // Lopende uitgestelde fetches per collectie (één tegelijk) en of de
  // laadbeurt van deze sessie al begonnen is (pas dan mag een schermwissel
  // een uitgestelde collectie naar voren halen: vóór de 2FA-poort zou de
  // server ze weigeren).
  const uitgesteldBezigRef = useRef(new Map<Collectie, Promise<void>>());
  // Het token in de beurt dient alleen om in loadAppData dezelfde beurt te
  // herkennen; een latere herkansing (Foutkaart, schermwissel) vertrekt
  // zonder expliciet token, zodat de fetcher de live sessie neemt. Met het
  // token van het inlogmoment liep "Opnieuw proberen" uren later eerst tegen
  // een 401 (05-11).
  const laadbeurtRef = useRef<{ rol: User['role']; userId: string; accessToken: string } | null>(null);

  /** Chauffeur: enkel eigen shifts ophalen (50× minder data op mobile).
   *  Planner/admin: alle shifts (nodig voor beheer-views). */
  const haalPlanning = (accessToken?: string) => {
    const beurt = laadbeurtRef.current;
    return planning.fetchPlanning(accessToken, beurt?.rol === 'chauffeur' ? { driverId: String(beurt.userId) } : undefined);
  };

  /** Eén uitgestelde collectie ophalen; een tweede vraag terwijl ze loopt
   *  krijgt dezelfde belofte (boot-start en schermwissel botsen zo niet).
   *  `accessToken` alleen voor de laadbeurt zelf (vlak na het inloggen is de
   *  sessie-state nog niet bijgewerkt). */
  const haalCollectie = (sleutel: Collectie, userId: string, accessToken?: string): Promise<void> => {
    const laders: Record<Collectie, (accessToken?: string) => Promise<void>> = {
      services: planning.fetchServices,
      planningCodes: planning.fetchPlanningCodes,
      planningMatrix: planning.fetchPlanningMatrix,
      activityLog: activiteit.fetchActivityLog,
      users: mensen.fetchUsers,
      swaps: ruil.fetchSwaps,
      documenten: (token) => mensen.fetchUnseenDocuments(userId, token),
      diversions: communicatie.fetchDiversions,
      updates: communicatie.fetchUpdates,
      meldingen: meldingenData.fetchMeldingen,
      // Alleen vanuit een Foutkaart (26-12). De planning telt als een eigen
      // ronde: lukt ze, dan is "Bijgewerkt om" van nu.
      planning: (token) => boekSync(() => haalPlanning(token)),
      leave: verlof.fetchLeave,
      feestdagen: verlof.fetchFeestdagen,
      importHistoriek: planning.fetchPlanningMatrixHistory,
      notities: planning.fetchMyNotes,
      logins: activiteit.fetchLoginActivity,
      aanwezigheid: activiteit.fetchAanwezigheid,
    };
    return laders[sleutel](accessToken);
  };
  const laadUitgesteld = (sleutel: Collectie, accessToken?: string): Promise<void> => {
    const beurt = laadbeurtRef.current;
    if (!beurt) return Promise.resolve();
    const bezig = uitgesteldBezigRef.current.get(sleutel);
    if (bezig) return bezig;
    const belofte = haalCollectie(sleutel, beurt.userId, accessToken).finally(() => {
      uitgesteldBezigRef.current.delete(sleutel);
      // Intussen uitgelogd: het late antwoord mag geen data of vlag van de
      // vorige gebruiker achterlaten voor wie daarna inlogt.
      if (!laadbeurtRef.current) resetAll();
    });
    uitgesteldBezigRef.current.set(sleutel, belofte);
    return belofte;
  };

  /** Dataload ná het profiel, in twee trappen (ronde 3, 19-09).
   *
   *  1. De POORT: alleen wat het eerste scherm van de rol nodig heeft.
   *     `isInitialLoad` valt weg zodra dié calls rond zijn, de skeletons
   *     wachten dus niet langer op de traagste van 8-13 calls.
   *  2. UITGESTELD (`uitgesteldVoor`): de rest, direct ná de poort op de
   *     achtergrond. Staat de gebruiker al op een scherm dat zo'n collectie
   *     nodig heeft (deeplink, `UITGESTELD_PER_VIEW`), dan start ze meteen,
   *     naast de poort. Elke uitgestelde collectie heeft een `…Geladen`-vlag;
   *     lezers houden hun skelet aan tot die waar is.
   *
   *  `wachtOpAlles` (pull-to-refresh): de belofte lost pas op als ook de
   *  uitgestelde collecties binnen zijn. */
  const loadAppData = async (appUser: User, accessToken: string, opts?: { wachtOpAlles?: boolean }) => {
    const isStafRol = appUser.role === 'planner' || appUser.role === 'admin';
    laadbeurtRef.current = { rol: appUser.role, userId: appUser.id, accessToken };
    const uitgesteld = uitgesteldVoor(appUser.role);
    // Het activiteitenscherm haalt zijn log zelf op bij het openen
    // (data/activiteit.ts); niet dubbel starten.
    const zonderEigenLader = (k: Uitgesteld) => !(k === 'activityLog' && currentViewRef.current === 'activiteit');
    // Nu al nodig voor het open scherm: naast de poort starten.
    const nuNodig = (UITGESTELD_PER_VIEW[currentViewRef.current] ?? []).filter((k) => uitgesteld.includes(k));
    const vroeg = nuNodig.map((k) => laadUitgesteld(k, accessToken));
    let laat: Promise<void>[] = [];
    // Startmeting: of een antwoord van de poort uit de cache kwam; null = de
    // poort ging niet dicht (src/lib/startMeting.ts).
    let poortUitCache: boolean | null = null;
    try {
      ctx.beginBronMeting(true);
      await Promise.all([
        haalPlanning(accessToken),
        verlof.fetchLeave(accessToken),
        // Staf: de cockpit en de werkvoorraad rekenen op gebruikers, ruilen,
        // importgeschiedenis, dekking, updates ("x van y bevestigd") en de
        // bel. Chauffeur/technieker: alleen planning en verlof; omleidingen,
        // updates, meldingen, users, swaps en de documentenbadge laden
        // direct ná de poort (poort.ts). De omleidingen zitten sinds 15-10
        // voor niemand meer in de poort: in elke trage opstart was dat de
        // langste call en het eerste scherm wachtte erop.
        ...(isStafRol ? [
          communicatie.fetchUpdates(accessToken),
          meldingenData.fetchMeldingen(accessToken),
          mensen.fetchUsers(accessToken),
          ruil.fetchSwaps(accessToken),
          planning.fetchPlanningMatrixHistory(accessToken),
          planning.refreshCoverageGaps(),
        ] : []),
      ]);
      // Versheid: zie syncTijdNa (kwam er iets uit de SW-cache, dan telt de
      // datum van het oudste gecachte antwoord; kwam er niets, dan niets).
      const bron = ctx.sluitBronMeting();
      const nu = Date.now();
      setLastSyncedAt((vorige) => syncTijdNa(bron, vorige, nu));
      // De fetchers vangen hun fouten zelf: een mislukte poort zie je aan
      // planning en verlof die niet als geladen gemarkeerd zijn.
      if (ctx.isGeladen('planning') && ctx.isGeladen('leave')) poortUitCache = bron.uitCache > 0;
    } catch (error) {
      console.error('Error loading app data:', error);
      meldLaadfout('de gegevens', error);
    } finally {
      // Startmeting: `gegevens` vlak vóór de poort opengaat; alleen de eerste
      // laadbeurt telt, een latere doet niets.
      markeerGegevens(currentViewRef.current, poortUitCache);
      setIsInitialLoad(false);
      // Ná de poort: de rest op de achtergrond. De fetchers vangen hun eigen
      // fouten (laadfout-toast waar dat al zo was) en zetten hun vlag altijd.
      // Niet wanneer intussen is uitgelogd (resetAll wist de laadbeurt).
      if (laadbeurtRef.current?.accessToken === accessToken) {
        laat = uitgesteld.filter(zonderEigenLader).map((k) => laadUitgesteld(k, accessToken));
      }
    }
    if (opts?.wachtOpAlles) await Promise.allSettled([...vroeg, ...laat]);
  };

  // Schermwissel tijdens de poort naar een view die een uitgestelde collectie
  // nodig heeft: meteen starten i.p.v. wachten tot de poort dicht is ("wat
  // het eerst komt"). Na de poort is alles al gestart en doet dit niets.
  const geladenVlag: Record<Uitgesteld, boolean> = {
    services: planning.servicesGeladen,
    planningCodes: planning.planningCodesGeladen,
    planningMatrix: planning.planningMatrixGeladen,
    activityLog: activiteit.activityLogGeladen,
    users: mensen.usersGeladen,
    swaps: ruil.swapsGeladen,
    documenten: mensen.documentenGeladen,
    diversions: communicatie.diversionsGeladen,
    updates: communicatie.updatesGeladen,
    meldingen: meldingenData.meldingenGeladen,
  };
  useEffect(() => {
    const beurt = laadbeurtRef.current;
    if (!beurt) return;
    const toegestaan = uitgesteldVoor(beurt.rol);
    for (const k of UITGESTELD_PER_VIEW[currentView] ?? []) {
      if (toegestaan.includes(k) && !geladenVlag[k]) void laadUitgesteld(k);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentView]);

  const refreshAll = () =>
    currentUser && session?.access_token ? loadAppData(currentUser, session.access_token, { wachtOpAlles: true }) : Promise.resolve();

  /** Een stille verversing (de volledige catch-up na een socket-reconnect of
   *  terug online, useLiveUpdates) als synchronisatie boeken: de synctijd
   *  verschuift alleen als er echt een antwoord kwam. Tot 05-11 zette de
   *  online-catch-up in App.tsx de tijd ook als elke call mislukt was, en
   *  zei "gegevens van hh:mm" bij de volgende uitval dus het verkeerde uur. */
  const boekSync = async (werk: () => Promise<unknown>): Promise<void> => {
    ctx.beginBronMeting();
    try {
      await werk();
    } finally {
      const bron = ctx.sluitBronMeting();
      const nu = Date.now();
      setLastSyncedAt((vorige) => syncTijdNa(bron, vorige, nu));
    }
  };

  /** Alles leegmaken bij uitloggen (sessie verlopen / afgemeld). De poort
   *  gaat weer dicht: wie zich daarna in dezelfde pagina aanmeldt (afmelden
   *  zonder herlaad, src/lib/afmelden.ts), ziet skeletten tot zijn eigen
   *  gegevens binnen zijn, geen lege of vreemde lijsten. */
  const resetAll = () => {
    laadbeurtRef.current = null;
    setIsInitialLoad(true);
    ctx.clearLoadedCollections();
    mensen.resetMensen();
    planning.resetPlanning();
    communicatie.resetCommunicatie();
    ruil.resetRuil();
    verlof.resetVerlof();
    activiteit.resetActiviteit();
    meldingenData.resetMeldingen();
  };

  // Data: alleen een nieuwe referentie wanneer een van de velden wijzigt.
  const velden = {
    shifts: planning.shifts, users: mensen.users, diversions: communicatie.diversions, services: planning.services, updates: communicatie.updates,
    swaps: ruil.swaps, leaveRequests: verlof.leaveRequests, lastSeenLeaveDecisionAt: verlof.lastSeenLeaveDecisionAt,
    unseenDocuments: mensen.unseenDocuments, myNotes: planning.myNotes,
    planningMatrixRows: planning.planningMatrixRows, planningCodes: planning.planningCodes, planningMatrixHistory: planning.planningMatrixHistory,
    activityLog: activiteit.activityLog, loginActivity: activiteit.loginActivity, aanwezigheid: activiteit.aanwezigheid,
    aanwezigheidMigratie: activiteit.aanwezigheidMigratie, aanwezigheidLocatieMigratie: activiteit.aanwezigheidLocatieMigratie,
    coverageDays: planning.coverageDays, vervaldata: mensen.vervaldata, pendingDevices: mensen.pendingDevices,
    isInitialLoad, lastSyncedAt, feestdagenExtra: verlof.feestdagenExtra, meldingen: meldingenData.meldingen,
    ongelezenMeldingen: meldingenData.ongelezenMeldingen, planningTot: planning.planningTot, dekkingTot: planning.dekkingTot,
    servicesGeladen: planning.servicesGeladen, planningMatrixGeladen: planning.planningMatrixGeladen, planningCodesGeladen: planning.planningCodesGeladen,
    activityLogGeladen: activiteit.activityLogGeladen, usersGeladen: mensen.usersGeladen, swapsGeladen: ruil.swapsGeladen,
    documentenGeladen: mensen.documentenGeladen,
    diversionsGeladen: communicatie.diversionsGeladen, updatesGeladen: communicatie.updatesGeladen, meldingenGeladen: meldingenData.meldingenGeladen,
    collectieStaat: ctx.collectieStaat,
  };
  // De waarden zelf zijn de afhankelijkheden: altijd evenveel, altijd in deze volgorde.
  const data = useMemo(() => velden, Object.values(velden));

  // Acties: blijvende identiteiten die altijd de laatste implementatie aanroepen.
  const acties = useStabieleActies({
    setIsInitialLoad, setLastSyncedAt,
    // herlaadCollectie: retry vanuit een Foutkaart (useCollectieStaat), zelfde
    // lader en dezelfde bundeling van een lopend verzoek als de laadbeurt.
    loadAppData, refreshAll, resetAll, herlaadCollectie: laadUitgesteld, boekSync,
    fetchUpdates: communicatie.fetchUpdates, saveUpdates: communicatie.saveUpdates, sendUrgentEmail: communicatie.sendUrgentEmail,
    fetchSwaps: ruil.fetchSwaps, saveSwaps: ruil.saveSwaps, fetchLeave: verlof.fetchLeave, fetchUnseenDocuments: mensen.fetchUnseenDocuments,
    markDocumentsSeen: mensen.markDocumentsSeen,
    fetchPlanningMatrix: planning.fetchPlanningMatrix, fetchPlanningCodes: planning.fetchPlanningCodes,
    fetchPlanningMatrixHistory: planning.fetchPlanningMatrixHistory, refreshCoverageGaps: planning.refreshCoverageGaps,
    fetchActivityLog: activiteit.fetchActivityLog, fetchLoginActivity: activiteit.fetchLoginActivity,
    savePlanningCodes: planning.savePlanningCodes, markLeaveDecisionsSeen: verlof.markLeaveDecisionsSeen, saveLeave: verlof.saveLeave,
    reportSick: verlof.reportSick, decideLeave: verlof.decideLeave, decideSwap: ruil.decideSwap, confirmSwapSeen: ruil.confirmSwapSeen,
    fetchMyNotes: planning.fetchMyNotes,
    zetFeestdagenExtra: verlof.zetFeestdagenExtra,
    fetchServices: planning.fetchServices, saveServices: planning.saveServices, fetchUsers: mensen.fetchUsers, saveUsers: mensen.saveUsers,
    fetchPlanning: planning.fetchPlanning, savePlanning: planning.savePlanning, fetchDiversions: communicatie.fetchDiversions,
    saveDiversions: communicatie.saveDiversions,
    saveUser: mensen.saveUser, createUser: mensen.createUser, deleteUser: mensen.deleteUser, saveDiversion: communicatie.saveDiversion,
    createDiversion: communicatie.createDiversion, deleteDiversion: communicatie.deleteDiversion, saveUpdate: communicatie.saveUpdate,
    createUpdate: communicatie.createUpdate, deleteUpdate: communicatie.deleteUpdate,
    fetchMeldingen: meldingenData.fetchMeldingen, markeerMeldingenGelezen: meldingenData.markeerMeldingenGelezen,
    markeerMeldingenGelezenVoorScherm: meldingenData.markeerMeldingenGelezenVoorScherm, verwijderMelding: meldingenData.verwijderMelding,
    herstelMelding: meldingenData.herstelMelding, wisMeldingen: meldingenData.wisMeldingen,
  });

  return useMemo(() => ({ ...data, ...acties, acties }), [data, acties]);
}

/**
 * De synctijd na een laadronde, uit de herkomstmeting van de kern: alles vers
 * = nu; ook maar één antwoord uit de SW-cache (offline of buiten bereik) = de
 * datum van het oudste gecachte antwoord, nooit later dan wat er stond; geen
 * enkel antwoord (alles mislukt) = de vorige waarde blijft staan. Mislukte de
 * planning of het verlof, dan ook (26-12): een antwoord op iets anders maakt
 * het rooster niet vers.
 */
export function syncTijdNa(bron: BronMeting, vorige: number | null, nu: number): number | null {
  if (bron.uitCache === 0 && (bron.vers === 0 || bron.mislukt)) return vorige;
  if (bron.uitCache === 0) return nu;
  if (bron.oudste === null) return vorige;
  return vorige === null ? bron.oudste : Math.min(vorige, bron.oudste);
}

/** De platte vorm die App en de views (via de context) te zien krijgen. */
export type AppData = ReturnType<typeof useAppData>;
/** Alleen de acties (stabiel): voor de acties-context. */
export type AppActies = AppData['acties'];
