import { useEffect, useState } from 'react';
import { apiJson } from '../../lib/api';
import { parseVerlofLimieten, STANDAARD_VERLOF_LIMIETEN, type VerlofLimieten } from '../../../shared/schemas/verlofLimieten';

/** De verloflimieten (standaard + uitzonderingsperiodes) van de server; de
 *  standaard blijft staan als het ophalen mislukt, het scherm werkt gewoon. */
export function useVerlofLimieten(): VerlofLimieten {
  const [limieten, setLimieten] = useState<VerlofLimieten>(STANDAARD_VERLOF_LIMIETEN);
  useEffect(() => {
    let weg = false;
    void (async () => {
      try {
        // parse: rommel of een oud antwoord mag de kalender niet laten crashen.
        const data = await apiJson<unknown>('/api/verlof/limieten');
        if (!weg) setLimieten(parseVerlofLimieten(data));
      } catch {
        // standaard blijft staan
      }
    })();
    return () => { weg = true; };
  }, []);
  return limieten;
}
