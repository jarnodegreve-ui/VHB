import { useEffect, useState } from 'react';
import { apiFetch } from '../../lib/api';
import { ziekteReeksSleutel, type ZiekteReeks } from '../planningSignalen';
import type { useZiekMelden } from './useZiekMelden';

/** Wie in de planning als ziek staat maar op het scherm Ziekte nog niet gemeld is, en dat alsnog registreren. */
export function useOntbrekendeRegistraties(onSickReport: Parameters<typeof useZiekMelden>[0]['onSickReport']) {
  // --- "ziek" in de planning-Excel zonder registratie hier ------------------
  // De Excel en dit blad kunnen uiteenlopen: een chauffeur die in de planning
  // als "ziek" staat maar hier nooit gemeld is (case 20-08: hele maand ziek in
  // de Excel, onbekend voor digest en advisor). Best-effort geladen; per reeks
  // is registreren één klik via dezelfde flow als "Ziek melden".
  const [excelZiekte, setExcelZiekte] = useState<ZiekteReeks[]>([]);
  const [excelZiekteBusy, setExcelZiekteBusy] = useState<string | null>(null);
  const laadExcelZiekte = async () => {
    try {
      const res = await apiFetch('/api/ziekte-zonder-registratie');
      if (!res.ok) return;
      const body = await res.json().catch(() => ({} as any));
      if (Array.isArray(body?.reeksen)) setExcelZiekte(body.reeksen);
    } catch { /* zonder data geen banner */ }
  };
  useEffect(() => { void laadExcelZiekte(); }, []);
  const registreerUitExcel = async (r: ZiekteReeks) => {
    if (!r.userId || excelZiekteBusy) return;
    setExcelZiekteBusy(ziekteReeksSleutel(r));
    const ok = await onSickReport({ userId: r.userId, startDate: r.van, endDate: r.tot, comment: 'Stond als "ziek" in de planning-Excel.' })
      .finally(() => setExcelZiekteBusy(null));
    if (ok) await laadExcelZiekte();
  };

  return { excelZiekte, excelZiekteBusy, registreerUitExcel };
}
