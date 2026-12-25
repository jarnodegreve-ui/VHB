import { type Shift, type SwapRequest } from '../../types';
import { type RuilBadge } from '../../lib/ruilBadge';
import { formatDayLong } from '../../lib/format';

type GroupedShift = {
  key: string;
  date: string;
  line: string;
  segments: Shift[];
  zonderUren?: string;
  earliestStart: string;
  hasConflict: boolean;
  /** Eigen openstaande ruilaanvraag (pending/accepted) voor deze dienst. */
  openSwap?: SwapRequest;
  /** Doorgevoerde ruil die deze dienst bij de chauffeur bracht ("Geruild met X"). */
  geruild?: RuilBadge;
};

/** Datum in de tabel en het dagdetail: de kop met jaar, "donderdag 8 oktober 2026". */
const formatShiftDate = (date: string) => formatDayLong(date, true);


/** Badge-tekst voor een dienst waarvoor een eigen ruilaanvraag loopt. */
const openSwapLabel = (swap: SwapRequest) => {
  if (swap.status === 'accepted') return 'Collega akkoord, wacht op de planner';
  return swap.swapType === 'overname' ? 'Overname aangevraagd' : 'Ruil aangevraagd';
};

/**
 * Toon van diezelfde badge, volgens de kleurtaal van StatusBadge: amber =
 * wacht op de collega, blauw = collega akkoord en wacht op de planner.
 * Stond hardgecodeerd op amber, waardoor één en dezelfde ruil hier amber was
 * en in de ruillijst blauw. Amber betekent elders "wacht op collega", dus de
 * chauffeur las de verkeerde fase.
 */
const openSwapTone = (swap: SwapRequest) => (swap.status === 'accepted' ? 'blue' : 'amber');

export { type GroupedShift, formatShiftDate, openSwapLabel, openSwapTone };
