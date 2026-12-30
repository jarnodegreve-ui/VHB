import { useRef, useState } from 'react';
import { useAppDataContext } from '../../app/AppDataContext';
import { apiFetch } from '../../lib/api';
import { openstaandeDienstenVanAfwezigen, type OpenstaandeDienst } from '../../lib/availability';
import { useBordCellen } from '../../lib/bordCellen';
import { serviceNumberOf } from '../../lib/format';
import { useVeldfouten, useVuil } from '../../lib/formulier';
import { meldSchrijffout } from '../../lib/fouten';
import { adviesSleutel, haalBatchAdvies, vulVervangersVoor, type BatchAdvies } from '../../lib/herverdeel';
import type { LeaveRequest } from '../../types';

/**
 * De ziekmelding op het dashboard van de staf: het formulier (stap 1) en het
 * overzetten van de diensten die daardoor open blijven (stap 2). Het scherm
 * roept deze hook aan, niet het venster: zo blijft de toestand op dezelfde
 * manier bestaan als het venster sluit. `todayKey` is altijd vandaag, de
 * schakelaar Vandaag of Morgen telt hier niet. Stond tot ronde 29E in
 * src/views/PlannerDashboardWidgets.tsx.
 */
export function useZiekmelding(todayKey: string, userNameById: (id: string) => string) {
  const {
    shifts, planningMatrixGeladen, reportSick: onSickReport,
    fetchPlanning, fetchSwaps, refreshCoverageGaps,
  } = useAppDataContext();
  /** Wissel vanuit de ziekmeld-flow: planning, ruilen en dekking meteen mee
   *  verversen zodat het dashboard niet een oude "nog te herverdelen"-rij
   *  blijft tonen. */
  const onShiftSwapped = async () => {
    await Promise.all([
      // Planner/admin-scherm: altijd de volledige planning.
      fetchPlanning(undefined, undefined, { silent: true }),
      fetchSwaps(),
      refreshCoverageGaps(),
    ]);
  };

  // Ziekmelding registreren (planner/admin). Komt telefonisch binnen, dus de
  // planner moet hem vanuit de cockpit kunnen invoeren zonder van scherm te
  // wisselen. De server maakt er een direct goedgekeurd 'ziekte'-verlof van.
  const [showSickModal, setShowSickModal] = useState(false);
  // Focus-herstel doet de Modal zelf (previouslyFocused in Modal.tsx) —
  // een eigen .focus() hier vocht daarmee en kon op een tussenliggende
  // renderstap de verkeerde knop pakken.
  const sickTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [sickForm, setSickForm] = useState({ userId: '', startDate: '', endDate: '', comment: '' });
  const [isSubmittingSick, setIsSubmittingSick] = useState(false);
  // Validatiefouten per veld (fase C15): bij het veld, niet onderaan of in
  // een toast. Server-/netwerkfouten blijven via onSickReport → notify.
  const sickFouten = useVeldfouten();
  // Stap 2 van de ziekmelding: de diensten die door de melding onbemand
  // achterblijven, meteen kunnen overzetten. Dít is de volgorde waarin het
  // echt gebeurt (chauffeur belt → registreren → wie rijdt het dan?), en het
  // scheelt een schermwissel op het drukste moment. De wissel zelf is
  // admin-only (POST /api/admin/shift-swap), planners zien alleen de lijst.
  const [ziekVervolg, setZiekVervolg] = useState<{ naam: string; diensten: OpenstaandeDienst[] } | null>(null);
  const [vervangerPerDienst, setVervangerPerDienst] = useState<Record<string, string>>({});
  const [wisselBezig, setWisselBezig] = useState<string | null>(null);
  const [afgehandeld, setAfgehandeld] = useState<Record<string, string>>({});
  // "Stel kandidaten voor" in stap 2 (ronde 6, punt 17): het bestaande
  // batch-advies (src/lib/herverdeel.ts, zoals in het Ziekte-detail) vult de
  // keuzelijsten in. Alleen op die klik: er staat vooraf niets ingevuld en
  // er wordt niets overgezet; elke keuze blijft te wijzigen.
  const [ziekAdvies, setZiekAdvies] = useState<Record<string, BatchAdvies>>({});
  const [adviesLaden, setAdviesLaden] = useState(false);
  // Het bord van de dagen in stap 2: de vervangerlijst leest dezelfde cellen
  // als de Maandplanning (een schoolrit via een wissel telt als dienst).
  const bordVan = useBordCellen(ziekVervolg ? ziekVervolg.diensten.map((d) => d.date) : []);
  // Geen kandidaten tot de matrix én het bord van die dag er zijn (of het
  // bord mislukte): anders stond iemand met een schoolrit even als vrij.
  const lijstKlaar = (datum: string) => planningMatrixGeladen && bordVan(datum) !== undefined;
  // Elke melding heeft haar eigen beurt, sluiten eindigt ze. Een antwoord dat daarna nog
  // komt, hoort bij de vorige melding en raakt de volgende niet meer aan.
  const beurt = useRef(0);
  const closeSickModal = () => { beurt.current += 1; setShowSickModal(false); setZiekVervolg(null); setVervangerPerDienst({}); setAfgehandeld({}); setZiekAdvies({}); setAdviesLaden(false); };
  // Onbewaarde invoer (tranche 3A): alleen in stap 1 (het formulier); in stap
  // 2 is de melding al geregistreerd en valt er niets te verliezen.
  const { vuil: sickVuil } = useVuil(sickForm, showSickModal && !ziekVervolg);

  /** Dienst uit de ziekmeld-vervolgstap overzetten naar de gekozen collega. */
  const zetDienstOver = async (d: OpenstaandeDienst) => {
    const naarId = vervangerPerDienst[d.id];
    if (!naarId || wisselBezig) return;
    const eigen = beurt.current;
    setWisselBezig(d.id);
    try {
      const res = await apiFetch('/api/admin/shift-swap', {
        method: 'POST',
        body: JSON.stringify({
          date: d.date,
          line: serviceNumberOf(d),
          fromDriverId: String(d.driverId),
          toDriverId: naarId,
          reason: d.reden,
        }),
      });
      const body = await res.json().catch(() => ({} as any));
      if (!res.ok) { meldSchrijffout('Overzetten', { status: res.status, message: body.error }); return; }
      if (beurt.current === eigen) setAfgehandeld((cur) => ({ ...cur, [d.id]: userNameById(naarId) }));
      await onShiftSwapped();
    } catch (err) {
      meldSchrijffout('Overzetten', err);
    } finally {
      setWisselBezig(null);
    }
  };

  /** Stap 2: het advies ophalen voor wat nog open staat en de lege keuzelijsten invullen. */
  const adviesVan = (d: OpenstaandeDienst) => ziekAdvies[adviesSleutel(d.date, serviceNumberOf(d))];
  const stelKandidatenVoor = async () => {
    const open = (ziekVervolg?.diensten ?? []).filter((d) => !afgehandeld[d.id]);
    if (open.length === 0 || adviesLaden) return;
    const eigen = beurt.current;
    setAdviesLaden(true);
    try {
      const per = await haalBatchAdvies(open.map((d) => ({ date: d.date, code: serviceNumberOf(d) })));
      if (beurt.current !== eigen) return;
      setZiekAdvies(per);
      // Alleen waar nog geen keuze staat, en dag-bewust: twee diensten op
      // dezelfde dag krijgen nooit dezelfde chauffeur.
      setVervangerPerDienst((cur) => vulVervangersVoor(open, {
        sleutelVan: (d) => d.id,
        dagVan: (d) => d.date,
        adviesVan: (d) => per[adviesSleutel(d.date, serviceNumberOf(d))],
        huidig: cur,
      }));
    } catch (e) {
      if (beurt.current === eigen) meldSchrijffout('Kandidaten voorstellen', e, () => { if (beurt.current === eigen) void stelKandidatenVoor(); });
    } finally {
      if (beurt.current === eigen) setAdviesLaden(false);
    }
  };

  /** De knop "Ziek melden" in de kop: een leeg formulier op vandaag. */
  const openSickModal = () => {
    setSickForm({ userId: '', startDate: todayKey, endDate: todayKey, comment: '' });
    sickFouten.wis();
    setShowSickModal(true);
  };

  /** Stap 1 versturen. */
  const verstuurZiekmelding = async () => {
    if (isSubmittingSick) return;
    const startDate = sickForm.startDate || todayKey;
    const endDate = sickForm.endDate || startDate;
    const fouten: { userId?: string; endDate?: string } = {};
    if (!sickForm.userId) fouten.userId = 'Kies de chauffeur die ziek is.';
    if (endDate < startDate) fouten.endDate = 'De einddatum ligt vóór de startdatum.';
    if (fouten.userId || fouten.endDate) { sickFouten.zet(fouten as Record<string, string>); return; }
    sickFouten.wis();
    const eigen = beurt.current;
    setIsSubmittingSick(true);
    const ok = await onSickReport({ userId: sickForm.userId, startDate, endDate, comment: sickForm.comment })
      .finally(() => setIsSubmittingSick(false));
    // Intussen gesloten: de melding zelf is bewaard, wat nu open staat is een andere.
    if (!ok || beurt.current !== eigen) return;
    // Blijven de diensten van deze chauffeur in die periode open staan?
    // Dan meteen doorschakelen naar het herverdelen; zo niet, sluiten.
    const open = openstaandeDienstenVanAfwezigen(
      shifts,
      // De verse leave-lijst is nog onderweg; reken met de zojuist
      // geregistreerde periode zodat stap 2 niet één render te laat komt.
      [{ id: 'net-gemeld', userId: sickForm.userId, startDate, endDate, type: 'ziekte', status: 'approved', createdAt: '' } as LeaveRequest],
      todayKey,
      { driverId: sickForm.userId, totIso: endDate },
    );
    if (open.length === 0) { closeSickModal(); return; }
    setZiekVervolg({ naam: userNameById(sickForm.userId), diensten: open });
  };

  return {
    showSickModal, sickTriggerRef, openSickModal, closeSickModal,
    sickForm, setSickForm, sickFouten, sickVuil, isSubmittingSick, verstuurZiekmelding,
    ziekVervolg, vervangerPerDienst, setVervangerPerDienst, wisselBezig, afgehandeld, zetDienstOver,
    adviesLaden, adviesVan, stelKandidatenVoor, bordVan, lijstKlaar,
  };
}

export type Ziekmelding = ReturnType<typeof useZiekmelding>;
