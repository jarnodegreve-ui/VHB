import { Fragment } from 'react';
import { MapPin } from 'lucide-react';
import { omleidingsPeriode, omleidingsTijdshint } from '../../lib/diversions';
import type { Diversion, View } from '../../types';
import { LijnTegel } from '../LijnTegel';
import { OpsPanel, OpsRow } from '../ops';
import { SkeletonRow } from '../Skeleton';

/**
 * Het paneel "Omleidingen" van het dashboard van de chauffeur: de eerste
 * omleidingen, met een tik naar het detail. Welke omleiding open staat, houdt
 * het scherm bij. Stond tot ronde 31I in src/views/DashboardView.tsx.
 */
export function OmleidingenPaneel({ className, aside, newestDiversions, diversionsGeladen, onNavigate, setOpenDiversion }: {
  className?: string;
  aside?: string;
  newestDiversions: Diversion[];
  diversionsGeladen: boolean;
  onNavigate?: (view: View) => void;
  setOpenDiversion: (diversion: Diversion) => void;
}) {
  return (
    <OpsPanel
      className={className}
      icon={<MapPin size={16} />}
      title="Omleidingen"
      aside={aside}
      onSeeAll={onNavigate ? () => onNavigate('omleidingen') : undefined}
    >
      {!diversionsGeladen ? (
        <SkeletonRow />
      ) : newestDiversions.length === 0 ? (
        <div className="flex items-center gap-3 rounded-xl bg-surface-row px-4 py-3.5 ring-1 ring-hairline">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-500/12 text-slate-500">
            <MapPin size={16} />
          </span>

          <div>
            <p className="text-md font-semibold text-slate-800">Vrije baan</p>
            <p className="text-xs font-normal text-slate-500">Geen omleidingen op het netwerk.</p>
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          {newestDiversions.map((div) => (
            <Fragment key={div.id}>
              <OpsRow
                tone="amber"
                badges={<LijnTegel line={div.line} size="sm" layout="rij" />}
                primary={[div.location, div.title].filter(Boolean).join(' · ')}
                secondary={[omleidingsPeriode(div), omleidingsTijdshint(div)].filter(Boolean).join(' · ')}
                onClick={() => setOpenDiversion(div)}
              />
            </Fragment>
          ))}
        </div>
      )}
    </OpsPanel>
  );
}
