import { ChevronDown, Plus, X } from 'lucide-react';
import { Card } from '../Card';
import { DateInput, Select } from '../Field';
import { Button, IconButton, MicroLabel } from '../primitives';
import { Uitklap, uitklapChevron } from '../Uitklap';
import type { InstellenActies, InstellenStaat } from './InstellenPaneel';

// Weergave-volgorde maandag-eerst; dow = JS getUTCDay (0=zondag..6=zaterdag).
const WEEKDAY_ORDER: { dow: number; label: string }[] = [
  { dow: 1, label: 'Maandag' },
  { dow: 2, label: 'Dinsdag' },
  { dow: 3, label: 'Woensdag' },
  { dow: 4, label: 'Donderdag' },
  { dow: 5, label: 'Vrijdag' },
  { dow: 6, label: 'Zaterdag' },
  { dow: 0, label: 'Zondag' },
];

/** Instellen, derde deel: welk dag-type elke weekdag is, en vanaf welke datum dat verandert. */
export function InstellenWeekdagen({ staat, acties }: { staat: InstellenStaat; acties: InstellenActies }) {
  const { dayTypeNames, weekdays, weekdayPeriods, weekdagenOpen, rijFouten, rijSleutel } = staat;
  const { setWeekday, addWeekdayPeriod, setPeriodVanaf, setPeriodWeekday, removeWeekdayPeriod, setWeekdagenOpen } = acties;
  return (
    <div className="border-t border-hairline-subtle pt-5">
      {/* rauw: accordeonkop over de volle breedte (micro-label + omschrijving + chevron) */}
      <button
        type="button"
        onClick={() => setWeekdagenOpen((v) => !v)}
        aria-expanded={weekdagenOpen}
        className="flex min-h-11 w-full items-center justify-between gap-3 text-left"
      >
        <div>
          <MicroLabel className="text-slate-500">Standaard per weekdag</MicroLabel>
          <p className="text-xs font-medium text-slate-500 mt-0.5 tabular-nums">{weekdayPeriods.length > 0 ? `Basis + ${weekdayPeriods.length} ${weekdayPeriods.length === 1 ? 'periode' : 'periodes'}` : 'Basis-toewijzing'}, welk dag-type elke weekdag standaard is.</p>
        </div>
        <ChevronDown size={16} className={uitklapChevron(weekdagenOpen, 180, 'shrink-0 text-slate-400')} />
      </button>
      {/* id: zo vindt handleSave de sectie van een foute datum */}
      <Uitklap id="instellen-weekdagen" open={weekdagenOpen}>
      <div className="space-y-3 pt-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {WEEKDAY_ORDER.map(({ dow, label }) => (
          <div key={dow} className="flex items-center justify-between gap-3 rounded-xl bg-surface-white ring-1 ring-hairline px-3 py-2">
            <span className="text-label">{label}</span>
            <Select
              value={weekdays[dow] || ''}
              onChange={(e) => setWeekday(dow, e.target.value)}
              aria-label={`Dag-type voor ${label}`}
              className="w-auto max-w-[55%]"
            >
              <option value="">geen</option>
              {dayTypeNames.map((n) => <option key={n} value={n}>{n}</option>)}
            </Select>
          </div>
        ))}
      </div>

      {/* Weekdag-periodes: bij een dienstregelingswissel (bv. schooljaar
          vanaf 1 september) verandert wat elke weekdag is — zonder
          ingangsdatum bleef de dekking eeuwig het oude regime
          verwachten (melding Jarno 19-08). */}
      <div className="mt-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <p className="text-xs font-medium text-slate-500">
            Vanaf een datum kan een ándere toewijzing gelden, bv. het schooljaar-regime vanaf 1 september. De recentste ingangsdatum vóór een dag wint; uitzonderingen hieronder gaan altijd voor.
          </p>
          <Button variant="secondary" size="sm" icon={<Plus size={14} />} className="shrink-0" onClick={addWeekdayPeriod}>
            Periode
          </Button>
        </div>
        {weekdayPeriods.map((p, i) => {
          const fout = rijFouten.fouten[rijSleutel.periode(p._k)];
          const foutId = fout ? `${rijSleutel.periode(p._k)}-fout` : undefined;
          return (
          <Card key={p._k} tone="muted" padding="sm" className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <MicroLabel className="text-slate-600">Vanaf</MicroLabel>
              <DateInput
                size="sm"
                value={p.vanaf}
                onChange={(v) => setPeriodVanaf(i, v)}
                aria-label="Ingangsdatum van deze weekdag-toewijzing"
                aria-describedby={foutId}
                invalid={Boolean(fout)}
              />
              {fout && <span id={foutId} className="text-xs font-medium text-red-700">{fout}</span>}
              <IconButton label="Periode verwijderen" variant="danger" size="sm" className="ml-auto" onClick={() => removeWeekdayPeriod(i)}><X size={16} /></IconButton>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {WEEKDAY_ORDER.map(({ dow, label }) => (
                <div key={dow} className="flex items-center justify-between gap-3 rounded-xl bg-surface-white ring-1 ring-hairline px-3 py-2">
                  <span className="text-label">{label}</span>
                  <Select
                    value={p.weekdays[dow] || ''}
                    onChange={(e) => setPeriodWeekday(i, dow, e.target.value)}
                    aria-label={`Dag-type voor ${label} vanaf ${p.vanaf || 'de ingangsdatum'}`}
                    className="w-auto max-w-[55%]"
                  >
                    <option value="">geen</option>
                    {dayTypeNames.map((n) => <option key={n} value={n}>{n}</option>)}
                  </Select>
                </div>
              ))}
            </div>
          </Card>
          );
        })}
      </div>
      </div>
      </Uitklap>
    </div>
  );
}
