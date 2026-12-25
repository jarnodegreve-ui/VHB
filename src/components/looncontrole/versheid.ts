import { useEffect } from 'react';
import type { Versheid } from '../../lib/zelfLadend';

export type OnVersheid = (v: Versheid | null) => void;
/** Meldt de versheid van een tab aan de kop; bij unmount weer leeg. */
export function useVersheidOmhoog(versheid: Versheid, onVersheid: OnVersheid) {
  useEffect(() => { onVersheid(versheid); }, [versheid, onVersheid]);
  useEffect(() => () => onVersheid(null), [onVersheid]);
}
