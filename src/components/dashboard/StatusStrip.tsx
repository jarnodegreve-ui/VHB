import { Fragment, type ReactNode } from 'react';
import { Bus, CalendarClock, MapPin, UserCheck, Users } from 'lucide-react';
import { useAppDataContext } from '../../app/AppDataContext';
import type { stripKlassen, TegelDef } from '../../lib/dashboardVoorkeuren';
import { lopendeDiversions as lopendeDiversionsOf } from '../../lib/diversions';
import type { View } from '../../types';
import { OpsStat } from '../ops';
import type { Bezetting } from './bezetting';
import type { TegelVensters } from './BezettingVensters';

/**
 * De tegels bovenaan het dashboard van de staf. Het scherm bepaalt welke er
 * staan en in welke volgorde (`stripZichtbaar`). Een nieuwe tegel is een id in
 * PLANNER_TEGELS (src/lib/dashboardVoorkeuren.ts) en een ingang in STRIP_TEGEL
 * hieronder. Stond tot ronde 29E in src/views/PlannerDashboardWidgets.tsx.
 */
export function StatusStrip({
  strip, stripZichtbaar, dagOffset, peilLabel, onNavigate,
  setShowAvailable, setShowAbsent, setShowScheduled, setShowDriving,
  eersteStartMorgen, driversDrivingNow, driversActiveToday, totalDrivers, ingeplandAfwezig, availableToday, todayAbsent,
}: Bezetting & TegelVensters & {
  strip: ReturnType<typeof stripKlassen>;
  stripZichtbaar: readonly TegelDef[];
  dagOffset: 0 | 1;
  peilLabel: string;
  onNavigate: (view: View) => void;
}) {
  const { diversions, diversionsGeladen } = useAppDataContext();
  // Verlopen én nog niet gestarte omleidingen tellen niet mee: de tegel
  // zegt "actieve omleidingen" en moet dat dan ook zijn (gedeelde helper,
  // het chauffeursdashboard gebruikt dezelfde).
  const activeDiversions = lopendeDiversionsOf(diversions).length;

  // Status-strip: elke tegel als functie van zijn rasterklassen, zodat de
  // gat-vrije verdeling (stripKlassen, hierboven) per aantal zichtbare tegels klopt.
  const STRIP_TEGEL: Record<string, (className: string) => ReactNode> = {
    'chauffeurs-actief': (className) => dagOffset === 1 ? (
      // Morgen: "nu aan het rijden" is een vandaag-cijfer — het bleef staan
      // en las als "morgen zijn er al mensen actief" (melding Jarno 03-09).
      // Toon in plaats daarvan de eerste start van morgen.
      <OpsStat
        className={className}
        icon={<Bus size={16} />}
        tone="slate"
        label="Eerste start morgen"
        text={eersteStartMorgen ? eersteStartMorgen.tijd : '—'}
        mono={!!eersteStartMorgen}
        sub={eersteStartMorgen ? `${eersteStartMorgen.naam} · dienst ${eersteStartMorgen.dienst}` : 'nog geen diensten ingepland'}
        onClick={() => setShowScheduled(true)}
      />
    ) : (
      <OpsStat
        className={className}
        icon={<Bus size={16} />}
        // Oker = er rijdt nú iemand (het enige merk-accent in de strip);
        // een lege ochtend is rusttoestand en blijft slate.
        tone={driversDrivingNow > 0 ? 'oker' : 'slate'}
        label="Chauffeurs actief"
        value={driversDrivingNow}
        sub="nu aan het rijden"
        onClick={() => setShowDriving(true)}
      />
    ),
    ingepland: (className) => (
      <OpsStat
        className={className}
        icon={<Users size={16} />}
        tone="slate"
        label={`${peilLabel} ingepland`}
        value={driversActiveToday}
        suffix={totalDrivers > 0 ? ` / ${totalDrivers}` : undefined}
        sub={ingeplandAfwezig > 0 ? `waarvan ${ingeplandAfwezig} afwezig gemeld` : 'chauffeurs met dienst'}
        onClick={() => setShowScheduled(true)}
      />
    ),
    beschikbaar: (className) => (
      <OpsStat
        className={className}
        icon={<UserCheck size={16} />}
        tone="slate"
        label="Beschikbaar"
        value={availableToday.length}
        sub={`vrij en inzetbaar ${peilLabel.toLowerCase()}`}
        onClick={() => setShowAvailable(true)}
      />
    ),
    afwezig: (className) => (
      <OpsStat
        className={className}
        icon={<CalendarClock size={16} />}
        tone={todayAbsent.some((a) => a.isSick) ? 'rose' : 'slate'}
        label={`${peilLabel} afwezig`}
        value={todayAbsent.length}
        sub={todayAbsent.length === 0
          ? 'iedereen inzetbaar'
          : `${todayAbsent.filter((a) => a.isSick).length} ziek · ${todayAbsent.filter((a) => !a.isSick).length} verlof`}
        onClick={() => setShowAbsent(true)}
      />
    ),
    omleidingen: (className) => (
      <OpsStat
        className={className}
        icon={<MapPin size={16} />}
        tone="slate"
        label="Omleidingen"
        value={diversionsGeladen ? activeDiversions : undefined}
        text={diversionsGeladen ? undefined : '–'}
        sub={!diversionsGeladen ? 'omleidingen laden' : activeDiversions === 1 ? 'actieve omleiding' : 'actieve omleidingen'}
        onClick={() => onNavigate('omleidingen')}
      />
    ),
  };

  return (
    <div className={strip.raster}>
      {stripZichtbaar.map((t, i) => (
        <Fragment key={t.id}>
          {STRIP_TEGEL[t.id]?.(strip.tegels[i])}
        </Fragment>
      ))}
    </div>
  );
}
