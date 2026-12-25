import { CalendarPlus, ChevronDown } from 'lucide-react';
import { cn } from '../../lib/ui';
import { Select } from '../Field';
import { Button, MicroLabel } from '../primitives';
import { Uitklap, uitklapChevron } from '../Uitklap';
import type { InstellenActies, InstellenStaat } from './InstellenPaneel';

/** Instellen, vijfde deel: feestdagen en schoolvakanties voorzetten als uitzonderingen. */
export function InstellenKalender({ staat, acties }: { staat: InstellenStaat; acties: InstellenActies }) {
  const { dayTypeNames, kalenderOpen, kalFeest, kalMaDiWo, kalDo, kalVr, kalFout } = staat;
  const { voegKalenderToe, setKalFeest, setKalMaDiWo, setKalDo, setKalVr, setKalFout, setKalenderOpen } = acties;
  return (
    <div className="border-t border-hairline-subtle pt-5">
      {/* rauw: accordeonkop over de volle breedte (micro-label + omschrijving + chevron) */}
      <button
        type="button"
        onClick={() => setKalenderOpen((v) => !v)}
        aria-expanded={kalenderOpen}
        className="flex min-h-11 w-full items-center justify-between gap-3 text-left"
      >
        <div>
          <MicroLabel className="text-slate-500">Kalender 2026–2027</MicroLabel>
          <p className="text-xs font-medium text-slate-500 mt-0.5">Feestdagen en schoolvakanties in één klik voorzetten als uitzonderingen.</p>
        </div>
        <ChevronDown size={16} className={uitklapChevron(kalenderOpen, 180, 'shrink-0 text-slate-400')} />
      </button>
      <Uitklap open={kalenderOpen}>
      <div className="space-y-3 pt-3">
      <p className="text-xs font-medium text-slate-500">
        Zet de Belgische feestdagen (zondagsdienst) en de Vlaamse schoolvakanties (herfst, kerst, krokus, Pasen) in één keer voor als uitzonderingen. Je kiest hieronder welk dag-type elke groep krijgt; daarna gewoon controleren en opslaan. De zomervakantie stel je in via een weekdagperiode, zoals vanaf 1 september.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {([
          { label: 'Feestdagen', waarde: kalFeest, zet: setKalFeest },
          { label: 'Vakantie ma/di/wo', waarde: kalMaDiWo, zet: setKalMaDiWo },
          { label: 'Vakantie donderdag', waarde: kalDo, zet: setKalDo },
          { label: 'Vakantie vrijdag', waarde: kalVr, zet: setKalVr },
        ] as const).map(({ label, waarde, zet }) => (
          <div key={label} className={cn('flex items-center justify-between gap-3 rounded-xl bg-surface-white ring-1 px-3 py-2', kalFout && !waarde ? 'ring-red-200' : 'ring-hairline')}>
            <span className="text-label">{label}</span>
            <Select
              value={waarde}
              onChange={(e) => { zet(e.target.value); setKalFout(''); }}
              aria-label={`Dag-type voor ${label.toLowerCase()}`}
              aria-describedby={kalFout ? 'kalender-fout' : undefined}
              invalid={!!kalFout && !waarde}
              className="w-auto max-w-[55%]"
            >
              <option value="">overslaan</option>
              {dayTypeNames.map((n) => <option key={n} value={n}>{n}</option>)}
            </Select>
          </div>
        ))}
      </div>
      {kalFout && (
        <p id="kalender-fout" role="alert" className="text-xs font-medium text-red-700">{kalFout}</p>
      )}
      <Button variant="secondary" size="sm" icon={<CalendarPlus size={14} />} onClick={voegKalenderToe}>
        Zet voor in de lijst
      </Button>
      </div>
      </Uitklap>
    </div>
  );
}
