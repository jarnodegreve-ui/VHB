import { OMLEIDING_FASE } from '../../../shared/status';
import { Badge, TOON_NAAR_BADGE } from '../primitives';

/** Fase-chip in het paneel, uit OMLEIDING_FASE. Verlopen is een volle
 *  (grijze) chip, lopend en komend een stille. */
export function FaseChip({ fase }: { fase: keyof typeof OMLEIDING_FASE }) {
  const f = OMLEIDING_FASE[fase];
  return <Badge tone={TOON_NAAR_BADGE[f.toon]} stil={fase !== 'verlopen'}>{f.label}</Badge>;
}
