import { ChevronDown, Plus, X } from 'lucide-react';
import { DateInput, Select } from '../Field';
import { Badge, Button, IconButton, MicroLabel } from '../primitives';
import { Uitklap, uitklapChevron } from '../Uitklap';
import type { InstellenActies, InstellenStaat } from './InstellenPaneel';
import { voorrangVoor } from './voorrang';

/** Instellen, vierde deel: de uitzonderingen op de weekdag-standaard, op datum. */
export function InstellenUitzonderingen({ staat, acties }: { staat: InstellenStaat; acties: InstellenActies }) {
  const { dayTypeNames, overrides, gesorteerdeOverrides, verlopenAantal, uitzonderingenOpen, rijFouten, rijSleutel } = staat;
  const { addOverride, updateOverride, removeOverride, ruimVerlopenOp, setUitzonderingenOpen } = acties;
  return (
    <div className="border-t border-hairline-subtle pt-5">
      {/* rauw: accordeonkop over de volle breedte (micro-label + omschrijving + chevron) */}
      <button
        type="button"
        onClick={() => setUitzonderingenOpen((v) => !v)}
        aria-expanded={uitzonderingenOpen}
        className="flex min-h-11 w-full items-center justify-between gap-3 text-left"
      >
        <div>
          <MicroLabel className="text-slate-500">Uitzonderingen</MicroLabel>
          <p className="text-xs font-medium text-slate-500 mt-0.5 tabular-nums">
            {overrides.length === 0 ? 'Nog geen uitzonderingen' : `${overrides.length} ingesteld${verlopenAantal > 0 ? ` · ${verlopenAantal} verlopen` : ''}`}, een periode die afwijkt van de weekdag-standaard.
          </p>
        </div>
        <ChevronDown size={16} className={uitklapChevron(uitzonderingenOpen, 180, 'shrink-0 text-slate-400')} />
      </button>
      {/* id: zo vindt handleSave de sectie van een foute datum */}
      <Uitklap id="instellen-uitzonderingen" open={uitzonderingenOpen}>
      <div className="space-y-3 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 text-xs font-medium text-slate-500">Bv. een schoolvakantie of feestdag (van = tot voor één dag). Chronologisch gesorteerd; verlopen uitzonderingen doen niets meer.</p>
        <div className="flex shrink-0 gap-2">
          {verlopenAantal > 0 && (
            <Button variant="ghost" size="sm" onClick={ruimVerlopenOp}>
              Ruim {verlopenAantal} verlopen op
            </Button>
          )}
          <Button variant="secondary" size="sm" icon={<Plus size={14} />} onClick={addOverride}>
            Uitzondering
          </Button>
        </div>
      </div>
      {overrides.length === 0 ? (
        <p className="text-sm text-slate-500">Geen uitzonderingen, elke dag volgt de weekdag-standaard.</p>
      ) : (
        <div className="space-y-2">
          {gesorteerdeOverrides.map(({ o, i, verlopen }) => {
            // Onvolledig blokkeert Opslaan en staat dan hier (tranche
            // 3A); omgekeerde datums zegt de rij meteen.
            const onvolledig = rijFouten.fouten[rijSleutel.uitzondering(o._k)];
            const omgekeerd = !!o.from && !!o.to && o.to < o.from;
            const rijFout = omgekeerd ? 'Tot en met ligt vóór Van.' : onvolledig ?? '';
            const foutId = rijFout ? `${rijSleutel.uitzondering(o._k)}-fout` : undefined;
            const voorrang = !rijFout && !verlopen ? voorrangVoor(o, i, gesorteerdeOverrides) : '';
            return (
              <div key={o._k} className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <DateInput size="sm" value={o.from} max={o.to || undefined} onChange={(v) => updateOverride(i, 'from', v)} aria-label="Van" aria-describedby={foutId} invalid={(Boolean(onvolledig) && !o.from) || omgekeerd} />
                  <span className="text-label">t/m</span>
                  <DateInput size="sm" value={o.to} min={o.from || undefined} onChange={(v) => updateOverride(i, 'to', v)} aria-label="Tot en met" aria-describedby={foutId} invalid={(Boolean(onvolledig) && !o.to) || omgekeerd} />
                  <span className="text-slate-400 font-semibold">→</span>
                  <Select value={o.dayType} onChange={(e) => updateOverride(i, 'dayType', e.target.value)} aria-label="Dag-type" aria-describedby={foutId} invalid={Boolean(onvolledig) && !dayTypeNames.includes(o.dayType)} className="w-auto">
                    <option value="">kies type</option>
                    {dayTypeNames.map((n) => <option key={n} value={n}>{n}</option>)}
                  </Select>
                  {verlopen && <Badge tone="slate">Verlopen</Badge>}
                  <IconButton label="Uitzondering verwijderen" variant="danger" size="sm" onClick={() => removeOverride(i)}><X size={16} /></IconButton>
                </div>
                {rijFout && <p id={foutId} className="text-xs font-medium text-red-700">{rijFout}</p>}
                {voorrang && <p className="text-xs font-medium text-slate-500">{voorrang}</p>}
              </div>
            );
          })}
        </div>
      )}
      </div>
      </Uitklap>
    </div>
  );
}
