import { useEffect, useState } from 'react';
import type { PlanningCode, PlanningMatrixImportHistory, PlanningMatrixRow, Service, Shift } from '../../types';
import { apiFetch, apiLijst, foutUitAntwoord } from '../../lib/api';
import { fetchCoverageGaps, type DayGap } from '../../lib/coverage';
import { addDays, isoDate } from '../../lib/availability';
import { isRevisieConflict, useCollectieState, type DataCtx } from './kern';
import { laatSchrijffout } from '../../lib/foutenLui';
import { navigeer } from '../router';
import { dienstoverzichtToast } from '../../lib/dienstoverzichtToast';

/**
 * Planning: de shifts, het dienstoverzicht (services), de planningsmatrix
 * met codes en importgeschiedenis, de dekkingsgaten voor de cockpit en de
 * dienstnotities van de ingelogde chauffeur.
 */
export function usePlanningData(ctx: DataCtx) {
  const { session, currentUser, showToast, meldLaadfout, fetchActivityLog } = ctx;
  // Collecties via useCollectieState: een GET met ongewijzigde inhoud slaat
  // de setState (en dus de tree-render) over, zie kern.ts.
  const [shifts, setShifts, zetShiftsUitAntwoord] = useCollectieState<Shift[]>([]);
  const [services, setServices, zetServicesUitAntwoord] = useCollectieState<Service[]>([]);
  const [myNotes, setMyNotes, zetMyNotesUitAntwoord] = useCollectieState<Array<{ date: string; note: string }>>([]);
  const [planningMatrixRows, setPlanningMatrixRows, zetMatrixUitAntwoord] = useCollectieState<PlanningMatrixRow[]>([]);
  const [planningCodes, setPlanningCodes, zetCodesUitAntwoord] = useCollectieState<PlanningCode[]>([]);
  const [planningMatrixHistory, setPlanningMatrixHistory, zetHistoryUitAntwoord] = useCollectieState<PlanningMatrixImportHistory[]>([]);
  // Dekkingsgaten (vandaag + 6 dagen = 7-daags venster) voor het Operations
  // Center van planner/admin. null = (nog) niet geladen — de cockpit toont
  // dan 'onbekend' i.p.v. een vals-groen 'volledig gedekt'.
  const [coverageDays, , zetCoverageUitAntwoord] = useCollectieState<DayGap[] | null>(null);
  // Tot wanneer die dagen lopen (24-11): `planningTot` uit hetzelfde antwoord
  // van /api/coverage-gaps, samen met de dagen gezet. Niet x-planning-tot
  // hieronder: dat is een ander verzoek op een ander moment, en de dagen en
  // hun grens komen nooit uit twee antwoorden. null = niet afgekapt.
  const [dekkingTot, setDekkingTot] = useState<string | null>(null);
  // Uitgestelde collecties (staf laadt ze ná de poort, zie useAppData): de
  // vlag gaat aan zodra de eerste laadpoging rond is, ook als ze mislukte
  // (dan toont de view leeg + de laadfout, zoals vroeger in de poort). Views
  // houden hun skelet aan tot de vlag waar is, zodat "leeg" nooit "nog niet
  // geladen" betekent.
  // Tot wanneer loopt de planning? Komt als header mee met /api/planning (de
  // chauffeur ziet alleen zijn eigen rijen en kan het er niet uit afleiden).
  const [planningTot, setPlanningTot] = useState<string | null>(null);
  const [servicesGeladen, setServicesGeladen] = useState(false);
  const [planningMatrixGeladen, setPlanningMatrixGeladen] = useState(false);
  const [planningCodesGeladen, setPlanningCodesGeladen] = useState(false);

  // `opts.silent` bestaat nog voor de aanroepers, maar sinds fase 2 (22-09)
  // is er geen schermvullende laadstaat meer om te onderdrukken.
  const fetchPlanning = async (accessToken = session?.access_token, filters?: { driverId?: string; month?: string }, opts?: { silent?: boolean }) => {
    try {
      // Chauffeurs krijgen alleen hun eigen shifts — 50x minder data
      // dan het volledige rooster. Planner/admin krijgt alles.
      const params = new URLSearchParams();
      if (filters?.driverId) params.set('driverId', filters.driverId);
      if (filters?.month) params.set('month', filters.month);
      const qs = params.toString();
      const url = qs ? `/api/planning?${qs}` : '/api/planning';
      const response = await apiFetch(url, { accessToken });
      const data = response.ok ? await response.json() : null;
      // Een fout van de server is geen lege lijst (26-12). Tot dan ging ze
      // stil voorbij: de planning leek leeg ("Vrij vandaag") en de synctijd
      // schoof op alsof ze vers was.
      if (!Array.isArray(data)) throw await foutUitAntwoord(response);
      ctx.noteerAntwoord(response);
      // Revisie alleen bij een ongefilterde fetch (de server zet 'm ook
      // alleen dan) — een subset-revisie zou valse conflicten geven.
      if (!qs) ctx.captureRevision('planning', response);
      const tot = response.headers.get('x-planning-tot');
      if (tot && /^\d{4}-\d{2}-\d{2}$/.test(tot)) setPlanningTot(tot);
      // Een lege lijst is een geldig resultaat (chauffeur zonder diensten, of
      // planning gewist) → die moet ook écht leeg tonen. Vroeger hield
      // `length > 0` de oude/mock-data staan; nu enkel guarden op array-vorm.
      zetShiftsUitAntwoord(response, data, data);
      ctx.noteerCollectie('planning', true);
    } catch (error) {
      ctx.noteerLaadfout('planning', error, 'de planning');
    }
  };

  const savePlanning = async (newShifts: Shift[]): Promise<boolean> => {
    if (!ctx.guardCollectionLoaded('planning', 'De planning is')) return false;
    try {
      const response = await apiFetch('/api/planning', {
        method: 'POST',
        headers: ctx.revisionHeader('planning'),
        body: JSON.stringify(newShifts),
      });
      if (response.ok) {
        setShifts(newShifts);
        ctx.captureRevision('planning', response);
        // Logboek stil op de achtergrond: de overlay wacht er niet op.
        if (currentUser?.role === 'admin') void fetchActivityLog();
        showToast('Planning succesvol opgeslagen.', 'success');
        return true;
      }
      const err = await response.json().catch(() => ({} as any));
      // Alleen een echt revisieconflict ververst en vraagt opnieuw (zie
      // isRevisieConflict in kern.ts); een 409 met een reden (dubbele
      // inplanning, massa-verwijder-rem) toont die reden.
      if (isRevisieConflict(response.status, err)) {
        showToast('De planning is intussen door iemand anders gewijzigd, ik ververs ze, probeer je wijziging opnieuw.', 'info');
        await fetchPlanning();
        return false;
      }
      laatSchrijffout('Opslaan van planning', { status: response.status, message: err.details || err.error }, (tekst) => showToast(tekst, 'error'));
      return false;
    } catch (error) {
      console.error('Error saving planning:', error);
      laatSchrijffout('Opslaan van planning', error, (tekst) => showToast(tekst, 'error'));
      return false;
    }
  };

  const fetchServices = async (accessToken = session?.access_token) => {
    try {
      const { response, data } = await apiLijst('/api/services', { accessToken });
      if (Array.isArray(data)) {
        zetServicesUitAntwoord(response, data, data);
        ctx.captureRevision('services', response);
        ctx.noteerCollectie('services', true);
      }
    } catch (error) {
      meldLaadfout('het dienstoverzicht', error);
      ctx.noteerLaadfout('services', error);
    } finally {
      setServicesGeladen(true);
    }
  };

  // Promise<boolean> zodat het beheerformulier pas sluit/wist ná succes —
  // dit was de enige mutatie-view die fire-and-forget opsloeg (controleronde).
  // `actie` = hoe een mislukking heet in de foutmelding ("Verwijderen van dienst 2515").
  // `versie` (08-10): een andere dienstregelingversie dan die van vandaag
  // opslaan. Die lijst is geen collectie van de app (het scherm laadt ze
  // apart, mét haar revisie), dus de app-state blijft hier onaangeroerd en
  // het scherm laadt de versie na afloop opnieuw.
  // `voorVersie` (26-12): de versie die het scherm bij de lijst van vandaag toont.
  // Geldt er intussen een andere, dan weigert de server en zegt hij waarom.
  const saveServices = async (newServices: Service[], opts?: { bulkReplace?: boolean; actie?: string; voorVersie?: string; versie?: { id: string; revisie: string | null } }): Promise<boolean> => {
    const versie = opts?.versie;
    if (!versie && !ctx.guardCollectionLoaded('services', 'Het dienstoverzicht is')) return false;
    try {
      const response = await apiFetch(versie ? `/api/services?versie=${encodeURIComponent(versie.id)}` : '/api/services', {
        method: 'POST',
        // Import vervangt legitiem de hele collectie; de header laat de
        // server z'n bulk-wipe-vangrail voor deze save overslaan. De revisie
        // gaat altijd mee: ook een import bouwt voort op de lijst op het scherm.
        headers: {
          ...(opts?.bulkReplace && { 'x-bulk-replace': '1' }),
          ...(versie ? versie.revisie && { 'x-collection-revision': versie.revisie } : ctx.revisionHeader('services')),
          ...(opts?.voorVersie && { 'x-dienstregeling': opts.voorVersie }),
        } as Record<string, string>,
        body: JSON.stringify(newServices),
      });
      if (response.ok) {
        if (!versie) {
          setServices(newServices);
          ctx.captureRevision('services', response);
        }
        // Logboek stil op de achtergrond: de overlay wacht er niet op.
        if (currentUser?.role === 'admin') void fetchActivityLog();
        // De server werkt de planning zelf bij na een inhoudelijke wijziging
        // (api/_lib/planningHeropbouw.ts). De save is hoe dan ook geslaagd; de
        // toast zegt wat er met de planning gebeurde.
        const antwoord = await response.json().catch(() => null);
        const melding = dienstoverzichtToast(antwoord?.planning);
        showToast(
          melding.tekst,
          melding.toon,
          melding.naarRoosters ? { label: 'Naar Beheer planning', run: () => navigeer('beheer-roosters') } : undefined,
          // Lang genoeg om te lezen: de reden van een overgeslagen heropbouw
          // is een instructie, de gewone bevestiging mag snel weg.
          melding.naarRoosters ? { duurMs: 15000 } : melding.tekst.length > 60 ? { duurMs: 8000 } : undefined,
        );
        // Bijgewerkte planning meteen ophalen, stil: de schermen van deze
        // gebruiker hoeven niet op het realtime-signaal te wachten.
        if (antwoord?.planning?.status === 'bijgewerkt') void fetchPlanning(undefined, undefined, { silent: true });
        return true;
      }
      const err = await response.json().catch(() => ({} as any));
      // Zelfde onderscheid als bij de planning: alleen een echt
      // revisieconflict ververst; de massa-verwijder-rem (409 met details)
      // en een dienstregel tonen hun reden.
      if (isRevisieConflict(response.status, err)) {
        showToast('Het dienstoverzicht is intussen door iemand anders gewijzigd, ik ververs het, probeer je wijziging opnieuw.', 'info');
        if (!versie) await fetchServices();
        return false;
      }
      laatSchrijffout(opts?.actie ?? 'Opslaan van diensten', { status: response.status, message: err.details || err.error }, (tekst) => showToast(tekst, 'error'));
      return false;
    } catch (error) {
      console.error('Error saving services:', error);
      laatSchrijffout(opts?.actie ?? 'Opslaan van diensten', error, (tekst) => showToast(tekst, 'error'));
      return false;
    }
  };

  const fetchPlanningMatrix = async (accessToken = session?.access_token) => {
    try {
      const { response, data } = await apiLijst('/api/planning-matrix', { accessToken });
      if (Array.isArray(data)) { zetMatrixUitAntwoord(response, data, data); ctx.noteerCollectie('planningMatrix', true); }
    } catch (error) {
      ctx.noteerLaadfout('planningMatrix', error);
    } finally {
      setPlanningMatrixGeladen(true);
    }
  };

  const fetchPlanningCodes = async (accessToken = session?.access_token) => {
    try {
      const { response, data } = await apiLijst('/api/planning-codes', { accessToken });
      if (Array.isArray(data)) {
        zetCodesUitAntwoord(response, data, data);
        ctx.captureRevision('planningCodes', response);
        ctx.noteerCollectie('planningCodes', true);
      }
    } catch (error) {
      ctx.noteerLaadfout('planningCodes', error);
    } finally {
      setPlanningCodesGeladen(true);
    }
  };

  const fetchPlanningMatrixHistory = async (accessToken = session?.access_token) => {
    try {
      const { response, data } = await apiLijst('/api/planning-matrix/history', { accessToken });
      if (Array.isArray(data)) {
        zetHistoryUitAntwoord(response, data, data);
        ctx.noteerCollectie('importHistoriek', true);
      }
    } catch (error) {
      // Zonder bereik blijft het stil, zoals bij de notities: deze lijst staat niet op het toestel.
      if ((error as { status?: number }).status) ctx.noteerLaadfout('importHistoriek', error);
    }
  };

  const savePlanningCodes = async (newCodes: PlanningCode[]) => {
    if (!ctx.guardCollectionLoaded('planningCodes', 'De planningscodes zijn')) return false;
    try {
      const response = await apiFetch('/api/planning-codes', {
        method: 'POST',
        headers: ctx.revisionHeader('planningCodes'),
        body: JSON.stringify(newCodes),
      });
      const data = await response.json().catch(() => ({} as any));
      if (!response.ok) {
        // Alleen een echt revisieconflict ververst (isRevisieConflict); een
        // 409 met een reden gaat als fout naar de beheerder.
        if (isRevisieConflict(response.status, data)) {
          showToast('De planningscodes zijn intussen door iemand anders gewijzigd, ik ververs ze, probeer je wijziging opnieuw.', 'info');
          await fetchPlanningCodes();
          return false;
        }
        throw Object.assign(new Error(data?.details || data?.error || 'Opslaan mislukt.'), { status: response.status });
      }
      setPlanningCodes(newCodes);
      ctx.captureRevision('planningCodes', response);
      // Logboek stil op de achtergrond: de overlay wacht er niet op.
      if (currentUser?.role === 'admin') void fetchActivityLog();
      showToast('Planningscodes succesvol opgeslagen.', 'success');
      return true;
    } catch (error: any) {
      console.error('Error saving planning codes:', error);
      laatSchrijffout('Opslaan van planningscodes', error, (tekst) => showToast(tekst, 'error'));
      return false;
    }
  };

  const refreshCoverageGaps = async () => {
    try {
      const from = isoDate(new Date());
      const to = isoDate(addDays(new Date(), 6));
      const res = await fetchCoverageGaps(from, to);
      // fetchCoverageGaps geeft de geparste body terug (geen Response): de
      // vergelijking valt terug op de payload.
      zetCoverageUitAntwoord(null, res.days, res.days);
      // Altijd zetten: de regel hierboven slaat over als de dagen gelijk bleven.
      setDekkingTot(typeof res.planningTot === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(res.planningTot) ? res.planningTot : null);
    } catch (error) {
      // State blijft null (of houdt de vorige succesvolle fetch) — de
      // cockpit toont dan 'onbekend' i.p.v. vals-groen.
      console.error('Error fetching coverage gaps:', error);
    }
  };

  // Dienstnotities van de ingelogde chauffeur (planner leest ze in het
  // Maandrooster zelf). Venster: gisteren t/m +45 dagen.
  const fetchMyNotes = async (accessToken = session?.access_token) => {
    try {
      // Notities zijn per rijdende chauffeur; staf leest ze in het maandrooster.
      if (currentUser?.role !== 'chauffeur') return;
      const nu = new Date();
      const { response, data } = await apiLijst(`/api/planning-notes?from=${isoDate(addDays(nu, -1))}&to=${isoDate(addDays(nu, 45))}`, { accessToken });
      ctx.noteerAntwoord(response);
      if (Array.isArray(data)) {
        zetMyNotesUitAntwoord(response, data, data.map((n: any) => ({ date: String(n.date), note: String(n.note) })));
        ctx.noteerCollectie('notities', true);
      }
    } catch (error) {
      // Zonder bereik blijft het stil, zoals vroeger. Antwoordt de server met
      // een fout (die draagt een status), dan zegt het scherm dat er een
      // notitie kan zijn die het niet toont.
      if ((error as { status?: number }).status) ctx.noteerCollectie('notities', false);
    }
  };

  useEffect(() => {
    // Pas zodra er met de API gepraat mag worden (DataBasis.dataKlaar).
    if (ctx.dataKlaar && currentUser?.role === 'chauffeur') void fetchMyNotes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.dataKlaar, currentUser?.id, currentUser?.role]);

  /** Bij uitloggen: de collecties leeg. Ook de persoonlijke dienstnotities:
   *  MijnDagView zoekt ze enkel op datum, dus zonder wissen zag de volgende
   *  chauffeur op een gedeeld toestel de notitie van de vorige tot zijn eigen
   *  fetch slaagde (security-audit 07-09, bevinding 11). Coverage blijft. */
  const resetPlanning = () => {
    setShifts([]);
    setServices([]);
    setMyNotes([]);
    setPlanningMatrixRows([]);
    setPlanningCodes([]);
    setPlanningMatrixHistory([]);
    setPlanningTot(null);
    setServicesGeladen(false);
    setPlanningMatrixGeladen(false);
    setPlanningCodesGeladen(false);
  };

  return {
    shifts, services, myNotes, planningMatrixRows, planningCodes, planningMatrixHistory, coverageDays, dekkingTot,
    planningTot,
    servicesGeladen, planningMatrixGeladen, planningCodesGeladen,
    fetchPlanning, savePlanning, fetchServices, saveServices,
    fetchPlanningMatrix, fetchPlanningCodes, fetchPlanningMatrixHistory, savePlanningCodes,
    refreshCoverageGaps, fetchMyNotes, resetPlanning,
  };
}
