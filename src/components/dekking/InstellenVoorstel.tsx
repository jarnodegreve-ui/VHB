import { ChevronDown } from 'lucide-react';
import { aantal, MONTH_NAMES } from '../../lib/format';
import { Card } from '../Card';
import { Badge, Button, MicroLabel } from '../primitives';
import { Uitklap, uitklapChevron } from '../Uitklap';
import type { InstellenActies, InstellenStaat } from './InstellenPaneel';

/** Instellen, tweede deel: een voorstel voor de dienstenlijsten, uit wat er in de getoonde maand rijdt. */
export function InstellenVoorstel({ staat, acties }: { staat: InstellenStaat; acties: InstellenActies }) {
  const { dayTypes, voorstelOpen, voorstelLaden, voorstellen, year, monthIndex } = staat;
  const { setVoorstelOpen, haalVoorstelOp, pasVoorstelToe } = acties;
  return (
    <div className="border-t border-hairline-subtle pt-5">
      {/* rauw: accordeonkop over de volle breedte (micro-label + omschrijving + chevron) */}
      <button
        type="button"
        onClick={() => setVoorstelOpen((v) => !v)}
        aria-expanded={voorstelOpen}
        className="flex min-h-11 w-full items-center justify-between gap-3 text-left"
      >
        <div>
          <MicroLabel className="text-slate-500">Lijsten uit de planning</MicroLabel>
          <p className="text-xs font-medium text-slate-500 mt-0.5">Stel de dienstenlijsten voor op basis van wat er deze maand echt rijdt, de kortste weg na een dienstregelingswissel.</p>
        </div>
        <ChevronDown size={16} className={uitklapChevron(voorstelOpen, 180, 'shrink-0 text-slate-400')} />
      </button>
      <Uitklap open={voorstelOpen}>
      <div className="space-y-3 pt-3">
      <Button variant="secondary" size="sm" disabled={voorstelLaden} onClick={() => void haalVoorstelOp()}>
        {voorstelLaden ? 'Berekenen…' : `Haal voorstel op (${MONTH_NAMES[monthIndex].toLowerCase()} ${year})`}
      </Button>
      {voorstellen !== null && (voorstellen.length === 0 ? (
        <p className="text-sm text-slate-500">Geen voorstel mogelijk, te weinig dagen per dag-type in deze maand.</p>
      ) : (
        <div className="space-y-2">
          {voorstellen.map((v) => {
            const huidig = dayTypes.find((dt) => dt.name.trim().toLowerCase() === v.dayType.trim().toLowerCase())?.services ?? null;
            const lijstKloptAl = huidig !== null && huidig.length === v.codes.length
              && v.codes.every((c) => huidig.some((h) => h.trim().toLowerCase() === c.code.trim().toLowerCase()));
            return (
              <Card key={v.dayType} tone="muted" padding="sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-slate-700 capitalize">{v.dayType}</span>
                  <Badge tone="slate" className="tabular-nums">{aantal(v.codes.length, 'dienst', 'diensten')} · {aantal(v.dagen, 'dag', 'dagen')}</Badge>
                  {lijstKloptAl ? (
                    <Badge tone="emerald" stil className="ml-auto shrink-0">Lijst klopt al</Badge>
                  ) : (
                    <Button variant="secondary" size="sm" className="ml-auto shrink-0" onClick={() => pasVoorstelToe(v)}>
                      {huidig === null ? 'Maak dag-type met deze lijst' : `Vervang lijst (nu ${huidig.length})`}
                    </Button>
                  )}
                </div>
                <p className="mt-2 text-xs font-mono font-medium text-slate-500 tabular-nums">{v.codes.map((c) => c.code).join(' · ')}</p>
              </Card>
            );
          })}
        </div>
      ))}
      </div>
      </Uitklap>
    </div>
  );
}
