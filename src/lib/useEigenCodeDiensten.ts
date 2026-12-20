import { useEffect, useMemo, useState } from 'react';
import { antwoordUitCache } from '../app/data/kern';
import type { LeaveRequest, Shift, SwapRequest, User } from '../types';
import { apiLijst } from './api';

export type CodeDienst = { date: string; code: string; label: string };
type Antwoord = { sleutel: string; diensten: CodeDienst[] | null; offline?: boolean };
const leeg: CodeDienst[] = [];

export function zonderUren({ code, label }: Pick<CodeDienst, 'code' | 'label'>) {
  return label && label.toLowerCase() !== code.toLowerCase() ? label + ' · Zonder uren' : 'Zonder uren';
}

// Alleen na de eerste lading op de twee persoonlijke schermen. Anders haalt
// het binnenkomende verlof dezelfde opdrachten opnieuw op. Urenrijen blijven
// voorbehouden aan echte dienstvensters (ruilen, kalender, urentelling).
export function useEigenCodeDiensten(user: User | null, shifts: Shift[], verlof: LeaveRequest[] = [], ruilen: SwapRequest[] = [], wachtOpRuilen = false) {
  const id = user?.role === 'chauffeur' ? user.id : null;
  const [antwoord, zetAntwoord] = useState<Antwoord>();
  const afwezig = useMemo(() => verlof.filter(l => l.userId === id && l.status === 'approved'), [id, verlof]);
  // Opnieuw lezen na een beslissing, ook als die geen enkele uurregel wijzigt.
  // Een gewone verversing met dezelfde inhoud vraagt het bord niet opnieuw op.
  const sleutel = JSON.stringify([id, afwezig.map(l => [l.startDate, l.endDate]),
    ruilen.filter(r => r.status === 'approved' || r.status === 'completed').map(r => [r.id, r.decidedAt])]);

  useEffect(() => {
    // Bij Mijn dag volgt de eerste ruilenlijst direct op de uren en het
    // verlof. Ook na een mislukte eerste poging gaat deze vlag uit.
    if (!id || wachtOpRuilen) return;
    let lopend: AbortController | undefined;
    const laad = async () => {
      lopend?.abort();
      lopend = new AbortController();
      const { signal } = lopend;
      zetAntwoord(undefined);
      try {
        const { response, data } = await apiLijst<CodeDienst[]>('/api/planning/codediensten?driverId=' + encodeURIComponent(id), { signal });
        if (!Array.isArray(data) || data.some(d => !d?.date || !d.code || typeof d.label !== 'string')) throw new Error('Onverwacht antwoord');
        if (!signal.aborted) zetAntwoord({ sleutel, diensten: data, offline: antwoordUitCache(response) });
      } catch {
        if (!signal.aborted) zetAntwoord({ sleutel, diensten: null });
      }
    };
    void laad();
    window.addEventListener('vhb-planning-changed', laad);
    return () => {
      lopend?.abort();
      window.removeEventListener('vhb-planning-changed', laad);
    };
  }, [id, sleutel, wachtOpRuilen]);

  const eigen = antwoord?.sleutel === sleutel ? antwoord : undefined;
  const bekend = !id || !!eigen?.diensten;
  const melding = !bekend
    ? eigen ? 'Opdrachten zonder uren konden niet laden. Controleer de maandplanning.' : 'Opdrachten zonder uren laden…'
    : eigen?.offline ? 'Opdrachten zonder uren uit de laatst bewaarde planning.' : null;

  // De twee lezingen kunnen bij een verversing of offline uit verschillende
  // versies komen. Nooit twee opdrachten tonen of goedgekeurd verlof negeren.
  const diensten = useMemo(() => {
    if (!eigen?.diensten?.length) return leeg;
    const metUren = new Set(shifts.map(s => s.date));
    return eigen.diensten.filter(d => !metUren.has(d.date)
      && !afwezig.some(l => l.startDate <= d.date && d.date <= l.endDate));
  }, [eigen, shifts, afwezig]);
  return { diensten, bekend, melding };
}
