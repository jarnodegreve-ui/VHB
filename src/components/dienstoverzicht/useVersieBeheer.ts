import { useState } from 'react';
import { versieLabel } from '../../../shared/dienstregeling';
import { dienstoverzichtToast, type PlanningNaDienstoverzicht } from '../../lib/dienstoverzichtToast';
import { verwijderDienstregeling } from '../../lib/dienstregelingen';
import { notify } from '../../lib/ui';
import type { Dienstregeling } from '../../types';
import type { DienstregelingenStaat } from './useDienstregelingen';

/**
 * Een dienstregelingversie kiezen, maken, bewerken, vergelijken en verwijderen (fase 1,
 * 08-10): welk venster openstaat en wat er na het bewaren of verwijderen gebeurt.
 */
export function useVersieBeheer(versies: DienstregelingenStaat, sluitPaneel: () => void) {
  const [versieFormulier, setVersieFormulier] = useState<{ open: boolean; bewerk: Dienstregeling | null }>({ open: false, bewerk: null });
  const [vergelijkOpen, setVergelijkOpen] = useState(false);
  const [versieWeg, setVersieWeg] = useState<Dienstregeling | null>(null);

  const kiesVersie = (id: string) => { sluitPaneel(); versies.kies(id); };
  const planningMelding = (planning: PlanningNaDienstoverzicht | undefined) =>
    planning && planning.status !== 'niet-nodig' ? dienstoverzichtToast(planning) : null;
  const naVersieSave = async (versie: Dienstregeling, planning?: PlanningNaDienstoverzicht) => {
    await versies.laadVersies();
    versies.kies(versie.id);
    const melding = planningMelding(planning);
    if (melding) notify(melding.tekst, melding.toon);
    else notify(`Versie ${versieLabel(versie)} bewaard.`, 'success');
  };
  const bevestigVersieWeg = async () => {
    const doel = versieWeg;
    if (!doel) return;
    try {
      const uit = await verwijderDienstregeling(doel.id);
      setVersieWeg(null);
      sluitPaneel();
      versies.kies(versies.huidig?.id ?? '');
      await versies.laadVersies();
      const melding = planningMelding(uit.planning);
      notify(melding ? `Versie ${versieLabel(doel)} verwijderd. ${melding.tekst}` : `Versie ${versieLabel(doel)} verwijderd.`, melding?.toon === 'error' ? 'error' : 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Verwijderen is mislukt.', 'error');
    }
  };

  return { versieFormulier, setVersieFormulier, vergelijkOpen, setVergelijkOpen, versieWeg, setVersieWeg, kiesVersie, naVersieSave, bevestigVersieWeg };
}
