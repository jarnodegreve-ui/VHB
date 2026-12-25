import { urenMetEenheid, urenTekst } from '../../lib/techniek';
import { EmptyState } from '../ui';
import { StickyThead } from '../Table';
import { Td, Th, Tabel, TableShell } from '../TabelBasis';

/** Een rij van een Access-kruistabel: uren per kwartaal, totaal en aantal prestaties. */
type KruisRij = { label: string; uren: number; aantal: number; perKwartaal: number[] };

/**
 * Een kruistabel (per bus, per technieker). Tabel of lijst volgt de breedte
 * van het kader (container query, bewust geen md): op lg staan twee kaarten
 * naast elkaar en is elke kaart op 1280 px smaller dan de zeven kolommen
 * (label + Q1-Q4 + Uren + Aantal, samen ±30 rem). Onder 32 rem wordt het een
 * lijst: label met uren en aantal op regel 1, de vier kwartalen eronder. Zo
 * schuift er op de telefoon niets horizontaal (tranche 3B.2). `past`: de
 * tabel verschijnt pas als ze past, dus geen scrollcontainer.
 */
export function KruisTabel({ titel, kolom, rijen }: { titel: string; kolom: string; rijen: KruisRij[] }) {
  return (
    <TableShell className="@container" label={titel} past kop={<h2 className="text-card-title">{titel}</h2>}>
      {rijen.length === 0 ? <div className="p-5"><EmptyState compact title="Geen prestaties" message="Niets geregistreerd in dit jaar." /></div> : (
        <>
          <div className="hidden @[32rem]:block">
            <Tabel>
              <StickyThead>
                <tr>
                  <Th>{kolom}</Th>
                  {['Q1', 'Q2', 'Q3', 'Q4'].map((k) => <Th key={k} num className="px-3">{k}</Th>)}
                  <Th num className="px-3">Uren</Th>
                  <Th num className="px-3">Aantal</Th>
                </tr>
              </StickyThead>
              <tbody>
                {rijen.map((r) => (
                  <tr key={r.label} className="border-b border-hairline-subtle last:border-b-0">
                    <Td className="font-semibold text-slate-800">{r.label}</Td>
                    {r.perKwartaal.map((k, i) => <Td key={i} num className="px-3 text-slate-600">{k ? urenTekst(k) : '—'}</Td>)}
                    <Td num className="px-3 font-semibold">{urenTekst(r.uren)}</Td>
                    <Td num className="px-3 text-slate-600">{r.aantal}</Td>
                  </tr>
                ))}
              </tbody>
            </Tabel>
          </div>
          <ul className="divide-y divide-hairline-subtle @[32rem]:hidden">
            {rijen.map((r) => (
              <li key={r.label} className="px-4 py-3">
                <div className="flex items-baseline gap-3">
                  <p className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-800">{r.label}</p>
                  <span className="shrink-0 whitespace-nowrap text-sm font-semibold text-slate-800">{urenMetEenheid(r.uren)}</span>
                  <span className="w-10 shrink-0 whitespace-nowrap text-right text-xs text-slate-500">{r.aantal}×</span>
                </div>
                <dl className="mt-1.5 grid grid-cols-4 gap-2 text-xs">
                  {r.perKwartaal.map((k, i) => (
                    <div key={i} className="flex items-baseline gap-1.5">
                      <dt className="text-slate-500">Q{i + 1}</dt>
                      <dd className="font-medium text-slate-700">{k ? urenTekst(k) : '—'}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </TableShell>
  );
}
