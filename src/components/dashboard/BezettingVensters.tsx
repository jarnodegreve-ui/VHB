import { Bus, CalendarClock, Phone, UserCheck, Users } from 'lucide-react';
import { telHref } from '../../lib/ui';
import type { View } from '../../types';
import { formatTelefoon } from '../../../shared/tekst';
import { Button, Chip } from '../primitives';
import type { Bezetting } from './bezetting';
import { DashboardListModal } from './DashboardListModal';
import { DriverShiftRows } from './DriverShiftRows';

/** Welk venster achter een tegel open is. De toestand woont in het scherm. */
export type TegelVensters = {
  showAvailable: boolean;
  setShowAvailable: (open: boolean) => void;
  showAbsent: boolean;
  setShowAbsent: (open: boolean) => void;
  showScheduled: boolean;
  setShowScheduled: (open: boolean) => void;
  showDriving: boolean;
  setShowDriving: (open: boolean) => void;
};

/**
 * De vier vensters achter de tegels: wie is vrij, wie is afwezig, wie staat
 * ingepland en wie rijdt nu. Stond tot ronde 29E in
 * src/views/PlannerDashboardWidgets.tsx.
 */
export function BezettingVensters({
  showAvailable, setShowAvailable, showAbsent, setShowAbsent, showScheduled, setShowScheduled, showDriving, setShowDriving,
  peilDag, peilLabel, formatDay, onNavigate, availableToday, todayAbsent, scheduledToday, drivingNow,
}: Bezetting & TegelVensters & {
  peilDag: string;
  peilLabel: string;
  formatDay: (iso: string) => string;
  onNavigate: (view: View) => void;
}) {
  return (
    <>
      {/* === Popup: wie is er vandaag beschikbaar === */}
      <DashboardListModal
        open={showAvailable}
        onClose={() => setShowAvailable(false)}
        icon={<UserCheck size={16} />}
        iconClassName="bg-surface-muted text-slate-600"
        title="Beschikbare chauffeurs"
        subtitle={`${formatDay(peilDag)} · ${availableToday.length} ${availableToday.length === 1 ? 'chauffeur' : 'chauffeurs'}`}
      >
        {availableToday.length === 0 ? (
          <p className="px-3 py-6 text-center text-body-sm font-medium text-slate-500">
            Niemand beschikbaar {peilLabel.toLowerCase()}, iedereen rijdt of is afwezig.
          </p>
        ) : (
          <ul className="space-y-0.5">
            {availableToday.map((u) => {
              // Naam + nummer als tel:-link: op iPhone opent dit meteen het
              // belscherm — beschikbare vervanger in één tik aan de lijn.
              const href = telHref(u.phone);
              const inner = (
                <>
                  <span className="inline-flex h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-md font-semibold text-slate-800">{u.name}</span>
                    <span className="block text-xs font-mono font-medium text-slate-500 tabular-nums">
                      {u.phone ? formatTelefoon(u.phone) : 'geen nummer bekend'}
                    </span>
                  </span>
                  {href && <Phone size={16} className="shrink-0 text-emerald-700" />}
                </>
              );
              return (
                <li key={u.id}>
                  {href ? (
                    <a
                      href={href}
                      aria-label={`Bel ${u.name}`}
                      className="ios-pressable flex items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-surface-soft-hover active:bg-slate-100"
                    >
                      {inner}
                    </a>
                  ) : (
                    <span className="flex items-center gap-3 rounded-xl px-3 py-2.5">{inner}</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </DashboardListModal>

      {/* === Popup: wie is er vandaag afwezig (ziek/verlof) === */}
      <DashboardListModal
        open={showAbsent}
        onClose={() => setShowAbsent(false)}
        icon={<CalendarClock size={16} />}
        iconClassName="bg-surface-muted text-slate-600"
        title={`${peilLabel} afwezig`}
        subtitle={`${formatDay(peilDag)} · ${todayAbsent.length} ${todayAbsent.length === 1 ? 'collega' : "collega's"}`}
      >
        {todayAbsent.length === 0 ? (
          <p className="px-3 py-6 text-center text-body-sm font-medium text-slate-500">Iedereen inzetbaar {peilLabel.toLowerCase()}.</p>
        ) : (
          <ul className="space-y-0.5">
            {todayAbsent.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 rounded-xl px-3 py-2.5">
                <span className="min-w-0 truncate text-md font-semibold text-slate-800">{a.name}</span>
                <Chip mono={false} tone={a.isSick ? 'rose' : 'slate'}>{a.label}</Chip>
              </li>
            ))}
          </ul>
        )}
        <Button variant="secondary" size="md" full className="mt-2" onClick={() => { setShowAbsent(false); onNavigate('verlof-kalender'); }}>
          Volledige kalender openen
        </Button>
      </DashboardListModal>

      {/* === Popup: wie is er vandaag ingepland, met hun dienst(en) === */}
      <DashboardListModal
        open={showScheduled}
        onClose={() => setShowScheduled(false)}
        icon={<Users size={16} />}
        iconClassName="bg-surface-muted text-slate-600"
        title={`${peilLabel} ingepland`}
        subtitle={`${formatDay(peilDag)} · ${scheduledToday.length} ${scheduledToday.length === 1 ? 'chauffeur' : 'chauffeurs'}`}
      >
        <DriverShiftRows items={scheduledToday} emptyText={`Niemand ingepland ${peilLabel.toLowerCase()}.`} />
      </DashboardListModal>

      {/* === Popup: wie rijdt er op dit moment === */}
      <DashboardListModal
        open={showDriving}
        onClose={() => setShowDriving(false)}
        icon={<Bus size={16} />}
        iconClassName="bg-surface-muted text-slate-600"
        title="Chauffeurs actief"
        subtitle={`nu aan het rijden · ${drivingNow.length} ${drivingNow.length === 1 ? 'chauffeur' : 'chauffeurs'}`}
      >
        <DriverShiftRows items={drivingNow} emptyText="Niemand aan het rijden op dit moment." />
      </DashboardListModal>
    </>
  );
}
