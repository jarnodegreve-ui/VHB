import { addDagen } from '../../lib/datum';
import { formatDayLong, formatShortDay, formatTijdstip, hoofdletter } from '../../lib/format';

/** Het tijdstip ("do 8 okt, 14:02") in Brusselse tijd. */
const moment = formatTijdstip;
const dagKop = (dag: string, vandaag: string): string => {
  if (dag === vandaag) return 'Vandaag';
  if (dag === addDagen(vandaag, -1)) return 'Gisteren';
  return hoofdletter(formatDayLong(dag));
};
const dagKort = (dag: string, vandaag: string): string => {
  if (dag === vandaag) return 'vandaag';
  if (dag === addDagen(vandaag, -1)) return 'gisteren';
  return formatShortDay(dag);
};

export { moment, dagKop, dagKort };
