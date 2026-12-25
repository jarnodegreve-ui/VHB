import { formatDatumDMJ } from '../lib/format';
import { Badge } from './primitives';

/** Wie wel in de planning van vlak ervoor staat en niet in deze Excel, en wie er nieuw in is. De server vergelijkt. */
export function ImportChauffeursVeranderd({ verdwenen, nieuw }: { verdwenen: Array<{ naam: string; laatste: string }>; nieuw: string[] }) {
  return (
    <>
      <p className="text-xs font-medium text-amber-900/80">
        Klopt dit met de realiteit (vertrokken of nieuwe collega), dan is er niets aan de hand, staat hier iemand die nog gewoon rijdt, controleer dan zijn kolom in de Excel.
      </p>
      <div className="mt-3 space-y-2 text-xs text-amber-900">
        {verdwenen.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold">Niet meer in dit bestand:</span>
            {/* Datum ín de badge: een title-tooltip bestaat niet op
                touch, en juist "t/m wanneer?" stuurt de beoordeling. */}
            {verdwenen.map((c) => (
              <Badge key={c.naam} tone="amber" className="tabular-nums">{c.naam} · t/m {formatDatumDMJ(c.laatste)}</Badge>
            ))}
          </div>
        )}
        {nieuw.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold">Nieuw in dit bestand:</span>
            {nieuw.map((naam) => (
              <Badge key={naam} tone="emerald" stil>{naam}</Badge>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
