import { ChevronDown, Plus, X } from 'lucide-react';
import type { CoverageConfig } from '../../lib/coverage';
import { Card } from '../Card';
import { Input } from '../Field';
import { Badge, Button, FilterChip, IconButton, MicroLabel } from '../primitives';
import { Uitklap, uitklapChevron } from '../Uitklap';
import type { InstellenActies, InstellenStaat } from './InstellenPaneel';

/** Instellen, eerste deel: de dag-types en welke diensten er dan rijden. */
export function InstellenDagTypes({ staat, acties, config }: { staat: InstellenStaat; acties: InstellenActies; config: CoverageConfig }) {
  const { dayTypes, openDayTypes, rijFouten, rijSleutel, firstNameRef } = staat;
  const { addDayType, updateDayTypeName, toggleService, toggleDayTypeOpen, removeDayType } = acties;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <MicroLabel className="text-slate-500">Dag-types &amp; verwachte diensten</MicroLabel>
        <Button variant="secondary" size="sm" icon={<Plus size={14} />} onClick={addDayType}>
          Dag-type
        </Button>
      </div>
      {dayTypes.length === 0 ? (
        <p className="text-sm text-slate-500">Nog geen dag-types. Kies “Dag-type” om er een toe te voegen (bv. schooldag, vakantie, zaterdag, zondag).</p>
      ) : (
        <div className="space-y-3">
          {dayTypes.map((dt, i) => {
            const selected = new Set(dt.services);
            const fout = rijFouten.fouten[rijSleutel.dagtype(dt._k)];
            const foutId = fout ? `${rijSleutel.dagtype(dt._k)}-fout` : undefined;
            return (
              <Card key={dt._k} tone="muted" padding="sm">
                <div className="flex items-center gap-2">
                  <IconButton
                    label={openDayTypes.has(i) ? `Dag-type ${dt.name || ''} inklappen` : `Dag-type ${dt.name || ''} uitklappen`}
                    variant="ghost"
                    size="sm"
                    aria-expanded={openDayTypes.has(i)}
                    onClick={() => toggleDayTypeOpen(i)}
                  >
                    <ChevronDown size={16} className={uitklapChevron(openDayTypes.has(i))} />
                  </IconButton>
                  <Input
                    ref={i === 0 ? firstNameRef : undefined}
                    value={dt.name}
                    onChange={(e) => updateDayTypeName(i, e.target.value)}
                    placeholder="Naam dag-type"
                    aria-label="Naam dag-type"
                    aria-describedby={foutId}
                    invalid={Boolean(fout)}
                    className="flex-1 font-semibold"
                  />
                  <Badge tone="slate" className="shrink-0 tabular-nums">{dt.services.length} {dt.services.length === 1 ? 'dienst' : 'diensten'}</Badge>
                  <IconButton label="Dag-type verwijderen" variant="danger" size="sm" onClick={() => removeDayType(i)}><X size={16} /></IconButton>
                </div>
                {fout && <p id={foutId} className="mt-2 text-xs font-medium text-red-700">{fout}</p>}
                <Uitklap open={openDayTypes.has(i)}>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {config.services.map((svc) => {
                    const on = selected.has(svc);
                    return (
                      <FilterChip key={svc} active={on} onClick={() => toggleService(i, svc)} className="font-mono tabular-nums">
                        {svc}
                      </FilterChip>
                    );
                  })}
                </div>
                </Uitklap>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
