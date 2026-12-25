import { useEffect, useState } from 'react';
import { apiFetch } from '../../lib/api';
import { fetchCoverageAdvies, type CoverageAdvies } from '../../lib/advisor';
import { meldSchrijffout } from '../../lib/fouten';
import { notify } from '../../lib/ui';

/**
 * Eén openstaande dienst toewijzen (Openstaande diensten): het gekozen gat,
 * het advies met de vrije chauffeurs en de toewijzing zelf. Het scherm roept
 * deze hook aan en houdt zo de toestand; het venster is
 * `DienstToewijzenVenster`. `refetchGaps` ververst daarna de open diensten.
 */
export function useDienstToewijzen(refetchGaps: () => Promise<void>) {
  // Klik op een ontbrekende dienst → advies: wie is vrij én bij wie past dit?
  const [pick, setPick] = useState<{ date: string; code: string } | null>(null);
  const [advies, setAdvies] = useState<CoverageAdvies | null>(null);
  const [adviesError, setAdviesError] = useState('');
  // Toewijzen van het gat aan een vrije chauffeur (POST /api/planning/assign-service).
  const [assignBusy, setAssignBusy] = useState<string | null>(null);
  // redenen ≠ leeg = bewust overrulen van het advies → waarschuwing in de bevestiging.
  const [assignConfirm, setAssignConfirm] = useState<{ id: string; name: string; redenen: string[] } | null>(null);
  const [pickLoading, setPickLoading] = useState(false);

  /** Wijs het gekozen gat toe aan een vrije chauffeur — de matrix én de
   *  planning worden server-side bijgewerkt, daarna verdwijnt het gat hier. */
  const wijsToe = async (kandidaat: { id: string; name: string }) => {
    if (!pick || assignBusy) return;
    setAssignBusy(kandidaat.id);
    try {
      const res = await apiFetch('/api/planning/assign-service', {
        method: 'POST',
        body: JSON.stringify({ date: pick.date, serviceNumber: pick.code, driverId: kandidaat.id }),
      });
      const body = await res.json().catch(() => ({} as any));
      if (!res.ok) { meldSchrijffout('Toewijzen', { status: res.status, message: body.error }); return; }
      notify(`Dienst ${pick.code} toegewezen aan ${kandidaat.name}, de chauffeur krijgt een melding.`, 'success');
      setPick(null);
      await refetchGaps();
    } catch (err) {
      meldSchrijffout('Toewijzen', err);
    } finally {
      setAssignBusy(null);
    }
  };

  // Advies ophalen voor het gekozen gat: vrije chauffeurs, beoordeeld op
  // rusttijd (≥ 8u t.o.v. de aansluitende werkdagen) en de 6-dagenregel,
  // gesorteerd op wie dit jaar het minst inviel.
  useEffect(() => {
    if (!pick) { setAdvies(null); setAdviesError(''); return; }
    let cancelled = false;
    setPickLoading(true);
    setAdvies(null);
    setAdviesError('');
    fetchCoverageAdvies(pick.date, pick.code)
      .then((res) => { if (!cancelled) setAdvies(res); })
      .catch((e) => { if (!cancelled) setAdviesError(e?.message || 'Kon het advies niet laden.'); })
      .finally(() => { if (!cancelled) setPickLoading(false); });
    return () => { cancelled = true; };
  }, [pick]);

  return { pick, setPick, advies, adviesError, assignBusy, assignConfirm, setAssignConfirm, pickLoading, wijsToe };
}
