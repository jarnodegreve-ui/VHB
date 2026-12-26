import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiJson } from '../../lib/api';
import { normalizePlanningToken } from '../../lib/planning';
import type { Service } from '../../types';
import type { MatrixRij } from './matrixControle';

/** De diensten die van `van` tot en met `tot` gelden, zoals de server ze per dienstregeling verdeelt. */
type Periode = { van: string; tot: string; services: Service[] };

/**
 * Welke diensten gelden er op een ingelezen dag? Niet die van vandaag: in december staat januari al in de planning, met de
 * dienstnummers van de volgende dienstregeling. De server verdeelt de dagen (api/_lib/dienstenPerPeriode.ts), hier wordt alleen
 * opgezocht. `services` (de lijst van vandaag) is het teken om opnieuw te kijken als het dienstoverzicht wijzigt. `geladen` = van
 * elke ingelezen dag zijn de diensten bekend: tot dan mag er nergens "onbekende code" staan. Bij een verversing blijft staan wat er stond.
 */
export function useDienstenPerDag(rijen: MatrixRij[], services: Service[]) {
  const [periodes, setPeriodes] = useState<Array<Periode & { nummers: Set<string> }>>([]);
  const [mislukt, setMislukt] = useState(false);
  const [poging, setPoging] = useState(0);
  useEffect(() => {
    const dagen = rijen.map((rij) => rij.source_date).filter(Boolean).sort();
    if (dagen.length === 0) return;
    let voorbij = false;
    setMislukt(false);
    apiJson<{ periodes: Periode[] }>(`/api/services?van=${dagen[0]}&tot=${dagen[dagen.length - 1]}`, { cache: 'no-store' })
      // Een antwoord zonder periodes (een oudere server geeft de lijst van vandaag) telt als mislukt, niet als oordeel over elke dag.
      .then(({ periodes: nieuw }) => {
        if (!voorbij) setPeriodes(nieuw.map((een) => ({ ...een, nummers: new Set(een.services.map((dienst) => normalizePlanningToken(dienst.serviceNumber))) })));
      })
      .catch((err) => { console.warn('Diensten per dag laden mislukte:', err); if (!voorbij) setMislukt(true); });
    return () => { voorbij = true; };
  }, [rijen, services, poging]);
  const opDag = useCallback((dag: string) => periodes.find((een) => een.van <= dag && dag <= een.tot), [periodes]);
  const geladen = useMemo(() => rijen.every((rij) => !rij.source_date || opDag(rij.source_date)), [rijen, opDag]);
  return { opDag, geladen, mislukt, opnieuw: () => setPoging((nr) => nr + 1) };
}

export type DienstenOpDag = ReturnType<typeof useDienstenPerDag>['opDag'];
