import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { formatPeriodeDMJ, formatTijdstip } from '../../lib/format';
import { cn } from '../../lib/ui';
import { InfoTip } from '../InfoTip';
import { Badge, MicroLabel } from '../primitives';
import { Uitklap, uitklapChevron } from '../Uitklap';

export type WijzigingenSinds = {
  lastImport: { createdAt: string; importedDays: number } | null;
  approvedLeave: Array<{ id: string; userName: string | null; startDate: string; endDate: string; type: string; decidedAt?: string }>;
  approvedSwaps: Array<{ id: string; requesterName: string | null; targetName: string | null; decidedAt?: string; swapType?: string }>;
};

/** In de kaart van de import: welk verlof, welke ruilen en welke ziekte er sinds de vorige import bijkwamen. */
export function WijzigingenSindsImport({ changesSinceImport }: { changesSinceImport: WijzigingenSinds | null }) {
  const [changesExpanded, setChangesExpanded] = useState(false);

  if (!changesSinceImport) {
    return null;
  }
  // Ziekte is geen verlof (scheiding sinds 15-08, #370): een
  // geregistreerde ziekteperiode staat wel in de leave-tabel maar
  // hoort hier een eigen naam en telling te krijgen — de melding
  // "1 verlof goedgekeurd" voor een ziekmelding verwarde (19-08).
  const verlofSinds = changesSinceImport.approvedLeave.filter((l) => l.type !== 'ziekte');
  const ziekteSinds = changesSinceImport.approvedLeave.filter((l) => l.type === 'ziekte');
  const totalChanges = verlofSinds.length + ziekteSinds.length + changesSinceImport.approvedSwaps.length;
  const hasChanges = totalChanges > 0;
  const lastImportLabel = changesSinceImport.lastImport
    ? formatTijdstip(changesSinceImport.lastImport.createdAt)
    : 'nog nooit';

  // Neutraal vlak; de betekenis zit in één badge (amber = nog te
  // controleren, emerald = in sync) — geen volledig gekleurd paneel.
  // In sync = één stille regel zonder eigen vlak (geen doos in de
  // kaart, P3); het ingezonken vlak alleen als er iets te openen is.
  return (
    <div className={cn('mt-5', hasChanges && 'surface-muted rounded-2xl p-4')}>
      <div className="flex items-start gap-2">
        {/* rauw: hele kop (titel + samenvatting + chevron) klapt de lijst open */}
        <button
          type="button"
          onClick={() => hasChanges && setChangesExpanded((v) => !v)}
          disabled={!hasChanges}
          aria-expanded={hasChanges ? changesExpanded : undefined}
          className="flex min-w-0 flex-1 items-start justify-between gap-3 text-left disabled:cursor-default"
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-subsection-title">
                {hasChanges ? 'Wijzigingen sinds vorige import' : 'Geen wijzigingen sinds vorige import'}
              </h3>
              <Badge tone={hasChanges ? 'amber' : 'emerald'} dot stil={!hasChanges} className="tabular-nums">
                {hasChanges ? `${totalChanges} te controleren` : 'In sync'}
              </Badge>
            </div>
            <p className="mt-1 text-sm text-slate-500">
              {hasChanges
                ? `${verlofSinds.length} verlof${verlofSinds.length === 1 ? '' : 'en'} en ${changesSinceImport.approvedSwaps.length} dienstruil${changesSinceImport.approvedSwaps.length === 1 ? '' : 'en'} goedgekeurd${ziekteSinds.length > 0 ? `, ${ziekteSinds.length} ziekteperiode${ziekteSinds.length === 1 ? '' : 's'} geregistreerd` : ''}.`
                : 'Geen verloven, dienstruilen of ziekmeldingen in de app sinds je laatste import.'}
              {' '}Laatste import: {lastImportLabel}.
            </p>
          </div>
          {hasChanges && (
            <ChevronDown size={16} className={uitklapChevron(changesExpanded, 180, 'mt-0.5 shrink-0 text-slate-400')} />
          )}
        </button>
        <InfoTip label="Wat betekent dit?" align="right">
          <p>Dienstruilen voert het portaal automatisch door, ook na een import, dit lijstje is ter controle voor je Excel-archief. Verlof verwerk je wél in Excel.</p>
          <p className="mt-2">Ziekte hoeft niet vooraf in je Excel: na de import staan die diensten als te herverdelen klaar.</p>
        </InfoTip>
      </div>
      <Uitklap open={hasChanges && changesExpanded}>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <MicroLabel className="mb-2">Verlof</MicroLabel>
            {verlofSinds.length > 0 ? (
              <ul className="space-y-1.5 text-xs text-slate-700">
                {verlofSinds.map((l) => (
                  <li key={l.id} className="flex items-start gap-2">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                    <span>
                      <span className="font-semibold">{l.userName}</span>
                      {', '}
                      {formatPeriodeDMJ(l.startDate, l.endDate)}
                      {l.type ? ` (${l.type})` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-slate-500">Geen.</p>
            )}
            {ziekteSinds.length > 0 && (
              <>
                <MicroLabel className="mb-2 mt-4">Ziekte</MicroLabel>
                <ul className="space-y-1.5 text-xs text-slate-700">
                  {ziekteSinds.map((l) => (
                    <li key={l.id} className="flex items-start gap-2">
                      <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500" />
                      <span>
                        <span className="font-semibold">{l.userName}</span>
                        {', ziek '}
                        {formatPeriodeDMJ(l.startDate, l.endDate)}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <div>
            <MicroLabel className="mb-2">Dienstruil</MicroLabel>
            {changesSinceImport.approvedSwaps.length > 0 ? (
              <ul className="space-y-1.5 text-xs text-slate-700">
                {changesSinceImport.approvedSwaps.map((s) => (
                  <li key={s.id} className="flex items-start gap-2">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                    <span>
                      <span className="font-semibold">{s.requesterName}</span>
                      {' → '}
                      <span className="font-semibold">{s.targetName || '?'}</span>
                      {s.swapType === 'overname' && (
                        <span className="text-slate-500"> · overname (geen tegenprestatie)</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-slate-500">Geen.</p>
            )}
          </div>
        </div>
      </Uitklap>
    </div>
  );
}
