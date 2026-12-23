import { useState } from 'react';
import type { SwapRequest } from '../../types';
import { apiFetch, apiLijst } from '../../lib/api';
import { notify } from '../../lib/ui';
import { isRevisieConflict, useCollectieState, type DataCtx } from './kern';
import { laatSchrijffout } from '../../lib/foutenLui';

/**
 * Dienstruil: de verzoeken, beslissen (PATCH met seenStatus-guard) en de
 * 'gezien'-bevestiging van de chauffeur.
 */
export function useRuilData(ctx: DataCtx) {
  const { session, currentUser, showToast, meldLaadfout, fetchActivityLog } = ctx;
  const [swaps, setSwaps, zetSwapsUitAntwoord] = useCollectieState<SwapRequest[]>([]);
  // Chauffeur laadt de ruilen ná de poort (useAppData): waar zodra de eerste
  // laadpoging rond is; voor staf zit swaps in de poort.
  const [swapsGeladen, setSwapsGeladen] = useState(false);

  const fetchSwaps = async (accessToken = session?.access_token) => {
    try {
      const { response, data } = await apiLijst('/api/swaps', { accessToken });
      ctx.noteerAntwoord(response);
      ctx.captureRevision('swaps', response);
      if (data && Array.isArray(data)) {
        zetSwapsUitAntwoord(response, data, data);
        ctx.markCollectionLoaded('swaps');
        ctx.noteerCollectie('swaps', true);
      }
    } catch (error) {
      console.error('Error fetching swaps:', error);
      meldLaadfout('de dienstruilen', error);
      ctx.noteerCollectie('swaps', false);
    } finally {
      setSwapsGeladen(true);
    }
  };

  /** Bewaart de lijst. Een functie krijgt de lijst zoals de server ze nu geeft,
   *  en het resultaat vertrekt met het nummer van datzelfde antwoord (wissen,
   *  23-12-2026). De server verwijdert namelijk wat in de lijst ontbreekt, en
   *  alleen dat nummer verraadt een oude lijst. De lijst van het scherm kan
   *  ouder zijn dan het nummer hier: het antwoord op een eigen beslissing draagt
   *  het nummer van de volle lijst terwijl het scherm maar één ruil bijwerkt, en
   *  de bevestiging van wissen hield vroeger de lijst van bij het openen vast.
   *  Zo verdween een nieuwe aanvraag mee en viel een akkoord terug. */
  const saveSwaps = async (newSwaps: SwapRequest[] | ((vers: SwapRequest[]) => SwapRequest[])): Promise<boolean> => {
    if (!ctx.guardCollectionLoaded('swaps', 'De dienstruilen zijn')) return false;
    // Nieuw verzoek vs. wijziging: andere boodschap, zodat de aanvrager weet
    // dat de collega eerst moet accepteren (anders lijkt de ruil al rond).
    const isNewRequest = typeof newSwaps !== 'function' && newSwaps.length > swaps.length;
    try {
      let headers = ctx.revisionHeader('swaps');
      if (typeof newSwaps === 'function') {
        const vers = await apiLijst<SwapRequest[]>('/api/swaps');
        headers = { 'x-collection-revision': vers.response.headers.get('x-collection-revision') ?? '' };
        newSwaps = newSwaps(vers.data);
      }
      const response = await apiFetch('/api/swaps', {
        method: 'POST',
        headers,
        body: JSON.stringify(newSwaps),
      });
      if (response.ok) {
        // Bewust opnieuw ophalen i.p.v. setSwaps(newSwaps): de server vult bij
        // het opslaan shiftDate/shiftLine aan — de dienst-info die de
        // ruilkaarten tonen zodra de dienst niet (meer) in de eigen planning
        // zit. Schreven we de client-array terug, dan bleef het dienstlabel
        // leeg tot de volgende fetch. fetchSwaps legt zelf de revisie vast.
        await fetchSwaps();
        // Logboek stil op de achtergrond: de overlay wacht er niet op.
        if (currentUser?.role === 'admin') void fetchActivityLog();
        showToast(isNewRequest ? 'Ruilverzoek verstuurd, je collega moet eerst accepteren.' : 'Dienstruil bijgewerkt.', 'success');
        return true;
      }
      const err = await response.json().catch(() => ({} as any));
      // Alleen een echt revisieconflict (de lijst van staf is verouderd) is
      // "iemand anders was je voor": dan verversen en opnieuw laten proberen.
      // Elke andere 409 is een regel van de server over déze aanvraag (de
      // dienst loopt al, de collega staat die dag niet vrij of is afwezig) en
      // die reden moet de chauffeur lezen, anders probeert hij eindeloos
      // hetzelfde (03-11-2026).
      if (isRevisieConflict(response.status, err)) {
        showToast('De dienstruilen zijn intussen door iemand anders gewijzigd, ik ververs ze, probeer je wijziging opnieuw.', 'info');
        await fetchSwaps();
        return false;
      }
      laatSchrijffout('Opslaan van dienstruilen', { status: response.status, message: err.details || err.error }, (tekst) => showToast(tekst, 'error'));
      return false;
    } catch (error) {
      console.error('Error saving swaps:', error);
      laatSchrijffout('Opslaan van dienstruilen', error, (tekst) => showToast(tekst, 'error'));
      return false;
    }
  };

  const decideSwap = (id: string, status: SwapRequest['status'], seenStatus?: string): Promise<boolean> => {
    const current = swaps.find((s) => s.id === id);
    if (!current) { void fetchSwaps(); return Promise.resolve(false); }
    // Zelfde seenStatus-principe als decideLeave.
    return ctx.decideViaPatch('swaps', id, status, seenStatus ?? current.status, fetchSwaps, (updated) => {
      setSwaps((curr) => curr.map((s) => (s.id === id ? { ...s, ...updated } : s)));
    });
  };

  // Chauffeur bevestigt een doorgevoerde wissel ("gezien") — eigen endpoint,
  // want targetSeenAt is bewust niet schrijfbaar via de array-route.
  const confirmSwapSeen = async (id: string): Promise<boolean> => {
    try {
      const response = await apiFetch(`/api/swaps/${id}/gezien`, { method: 'POST' });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        laatSchrijffout('Bevestigen', { status: response.status, message: data?.error }, (tekst) => notify(tekst, 'error'));
        void fetchSwaps();
        return false;
      }
      // Endpoint geeft { success: true } terug; lokaal direct markeren en de
      // echte timestamp via de refresh binnenhalen.
      setSwaps((curr) => curr.map((s) => (s.id === id ? { ...s, targetSeenAt: new Date().toISOString() } : s)));
      void fetchSwaps();
      notify('Bevestigd, de planner ziet dat je de wissel gezien hebt.', 'success');
      return true;
    } catch (error) {
      laatSchrijffout('Bevestigen', error, (tekst) => notify(tekst, 'error'));
      return false;
    }
  };

  const resetRuil = () => {
    setSwaps([]);
    setSwapsGeladen(false);
  };

  return { swaps, swapsGeladen, fetchSwaps, saveSwaps, decideSwap, confirmSwapSeen, resetRuil };
}
