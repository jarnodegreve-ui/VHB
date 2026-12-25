import { useCallback, useEffect, useState } from 'react';
import type { LeaveRequest } from '../../types';
import { parseVerlofLimieten, STANDAARD_VERLOF_LIMIETEN, verlofLimietenSchema, type VerlofLimieten } from '../../../shared/schemas/verlofLimieten';
import { apiJson } from '../../lib/api';
import { isoDate } from '../../lib/availability';

/**
 * De verloflimieten en de bezetting per dag, zoals de server ze geeft. Verplaatst uit LeaveManagementView.tsx, regel
 * voor regel dezelfde toestand en dezelfde verzoeken. Het zijn twee hooks omdat het scherm ze op een andere plaats
 * aanroept: de limieten als eerste, de bezetting pas na de maand en de aanvraag. Zo lopen de effecten in dezelfde
 * volgorde als toen alles nog in het scherm stond.
 */
export function useVerlofLimieten() {
  const [limieten, setLimieten] = useState<VerlofLimieten>(STANDAARD_VERLOF_LIMIETEN);
  // Zijn de limieten echt van de server gekomen? Tot dan (nog onderweg, een
  // fout, of een antwoord dat het schema niet haalt) staat `limieten` op de
  // standaard van 2. De kalendercel kleurt daar zoals altijd mee; de stand in
  // woorden, de stippen in het bereikraster en de knop "vanaf deze dag"
  // (ronde 6, punt 13) wachten op de echte limiet: een zin als "Nog 1 plaats"
  // mag niet op een geraden getal steunen.
  const [limietenGeladen, setLimietenGeladen] = useState(false);
  useEffect(() => {
    let weg = false;
    void (async () => {
      try {
        // parse: rommel of een oud antwoord mag de kalender niet laten crashen.
        const data = await apiJson<unknown>('/api/verlof/limieten');
        if (weg) return;
        setLimieten(parseVerlofLimieten(data));
        setLimietenGeladen(verlofLimietenSchema.safeParse(data).success);
      } catch {
        // standaard blijft staan; de kalender werkt gewoon
      }
    })();
    return () => { weg = true; };
  }, []);

  return { limieten, setLimieten, limietenGeladen };
}

export function useVerlofBezetting({ isPlanner, viewMonth, leaveRequests, formData }: {
  isPlanner: boolean;
  viewMonth: Date;
  leaveRequests: LeaveRequest[];
  formData: { startDate: string; endDate: string };
}) {
  // Bezetting per dag van de server (alleen niet-staf): GET /api/leave geeft
  // een chauffeur bewust enkel eigen verlof (privacy), dus lokaal rekenen
  // kleurde bij hem elke dag "Vrij" en kwam de limietwaarschuwing bij het
  // aanvragen nooit. GET /api/leave/bezetting geeft uitsluitend datum +
  // aantal + limiet (geen namen), met dezelfde telregels als de planner-kant.
  const [bezettingServer, setBezettingServer] = useState<Record<string, number>>({});
  const laadBezetting = useCallback(async (van: string, tot: string, weg?: () => boolean) => {
    try {
      const data = await apiJson<{ dagen: Array<{ datum: string; aantal: number }> }>(
        `/api/leave/bezetting?van=${van}&tot=${tot}`,
      );
      if (weg?.()) return;
      // Vorm valideren vóór de state-updater: die draait tijdens de render,
      // buiten deze try/catch, en een 404-body ({}) crashte daar de view
      // ("dagen is not iterable", e2e 15-09).
      const dagen = Array.isArray((data as any)?.dagen) ? (data as any).dagen : [];
      setBezettingServer((cur) => {
        const next = { ...cur };
        // Een dag staat hier alleen in als de server er een aantal voor gaf:
        // het dagdetail en het bereikraster tonen zonder dat aantal geen
        // stand (ronde 6). De kalendercel valt zoals vroeger terug op 0.
        for (const d of dagen) {
          const n = d?.aantal == null || d.aantal === '' ? Number.NaN : Number(d.aantal);
          if (Number.isFinite(n)) next[String(d.datum)] = n;
        }
        return next;
      });
    } catch {
      // Zonder antwoord blijft de kalender op "Vrij" staan; hij blijft werken.
      // Het dagdetail en het bereikraster tonen dan geen stand.
    }
  }, []);
  // De getoonde maand (en bij een wissel van verlofdata: opnieuw, want een
  // ingetrokken of pas goedgekeurd verlof verandert de aantallen).
  useEffect(() => {
    if (isPlanner) return;
    let weg = false;
    const van = `${viewMonth.getFullYear()}-${String(viewMonth.getMonth() + 1).padStart(2, '0')}-01`;
    const tot = isoDate(new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 0));
    void laadBezetting(van, tot, () => weg);
    return () => { weg = true; };
  }, [isPlanner, viewMonth, leaveRequests, laadBezetting]);
  // De gekozen aanvraagperiode kan buiten de getoonde maand vallen; haal die
  // dagen apart op zodat de limiet-preview ook dan klopt.
  useEffect(() => {
    if (isPlanner || !formData.startDate || !formData.endDate || formData.endDate < formData.startDate) return;
    let weg = false;
    void laadBezetting(formData.startDate, formData.endDate, () => weg);
    return () => { weg = true; };
  }, [isPlanner, formData.startDate, formData.endDate, laadBezetting]);

  return bezettingServer;
}
