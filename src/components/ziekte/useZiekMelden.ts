import { useEffect, useState } from 'react';
import type { LeaveRequest } from '../../types';
import { useVuil } from '../../lib/formulier';

/** Hoe lang de zoekopdracht naar een net geregistreerde melding geldt (zie `netGemeld`). */
const NET_GEMELD_HOUDBAAR_MS = 10_000;

/**
 * Iemand ziek melden op het scherm Ziekte: het formulier van
 * `ZiekMeldenVenster`, en na een geslaagde melding `netGemeld`, waarmee
 * `useZiekteDetail` het detail van de nieuwe melding opent.
 */
export function useZiekMelden({ leaveRequests, today, onSickReport }: {
  leaveRequests: LeaveRequest[];
  today: string;
  onSickReport: (payload: { userId: string; startDate?: string; endDate?: string; comment?: string }) => Promise<boolean>;
}) {
  // --- Ziek melden (zelfde flow als het dashboard: onSickReport) ------------
  const [meldOpen, setMeldOpen] = useState(false);
  const [meldForm, setMeldForm] = useState({ userId: '', startDate: '', endDate: '', comment: '' });
  // Validatiefouten per veld (fase C15): bij het veld, niet onderaan of in
  // een toast. Server-/netwerkfouten blijven via onSickReport → notify.
  const [meldFouten, setMeldFouten] = useState<{ userId?: string; endDate?: string }>({});
  const [isMelden, setIsMelden] = useState(false);
  // Onbewaarde invoer: sluiten vraagt eerst bevestiging (tranche 3A).
  const { vuil: meldVuil } = useVuil(meldForm, meldOpen);
  const sluitMelden = () => { setMeldOpen(false); setMeldForm({ userId: '', startDate: '', endDate: '', comment: '' }); setMeldFouten({}); };
  // Doorschakelen (ronde 6, punt 17): na een geslaagde melding opent het
  // detail van de nieuwe melding, zodat herverdelen de volgende stap is en de
  // planner ze niet moet terugzoeken. `onSickReport` zegt alleen of het lukte,
  // dus onthouden we wat we zoeken (chauffeur, periode, de id's van vóór de
  // melding) en herkennen we het nieuwe record zodra de verse lijst er is;
  // de server maakt per melding precies één nieuw record met die periode.
  // De zoekopdracht vervalt zodra ze gebruikt is, zodra de planner iets
  // anders opent, of na `NET_GEMELD_HOUDBAAR_MS`: komt het record dan pas in
  // de lijst (de herlaad mislukte, realtime brengt het later), dan springt
  // er geen detail meer open midden in ander werk en blijft het scherm op de
  // lijst.
  const [netGemeld, setNetGemeld] = useState<{ userId: string; startDate: string; endDate: string; bekend: Set<string> } | null>(null);
  useEffect(() => {
    if (!netGemeld) return;
    const timer = window.setTimeout(() => setNetGemeld(null), NET_GEMELD_HOUDBAAR_MS);
    return () => window.clearTimeout(timer);
  }, [netGemeld]);
  const openMelden = () => { setNetGemeld(null); setMeldOpen(true); };
  const verstuurMelding = async () => {
    if (isMelden) return;
    const startDate = meldForm.startDate || today;
    const endDate = meldForm.endDate || startDate;
    const fouten: { userId?: string; endDate?: string } = {};
    if (!meldForm.userId) fouten.userId = 'Kies de chauffeur die ziek is.';
    if (endDate < startDate) fouten.endDate = 'De einddatum ligt vóór de startdatum.';
    setMeldFouten(fouten);
    if (fouten.userId || fouten.endDate) return;
    setIsMelden(true);
    const userId = meldForm.userId;
    const bekend = new Set(leaveRequests.map((r) => r.id));
    const ok = await onSickReport({ userId, startDate, endDate, comment: meldForm.comment })
      .finally(() => setIsMelden(false));
    // Mislukt: het venster blijft open met de invoer, zoals altijd.
    if (!ok) return;
    sluitMelden();
    setNetGemeld({ userId, startDate, endDate, bekend });
  };

  return { meldOpen, meldForm, setMeldForm, meldFouten, setMeldFouten, isMelden, meldVuil, sluitMelden, netGemeld, setNetGemeld, openMelden, verstuurMelding };
}
