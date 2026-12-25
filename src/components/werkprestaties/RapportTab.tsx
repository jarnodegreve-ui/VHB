import { WERKCODE_LABEL, type Werkcode } from '../../../shared/techniek';
import { cn } from '../../lib/ui';
import { urenMetEenheid, urenTekst, type WerkRapport } from '../../lib/techniek';
import { EmptyState } from '../ui';
import { SkeletonRow } from '../Skeleton';
import { Card } from '../Card';
import { Chip, FilterChip } from '../primitives';
import { StickyThead } from '../Table';
import { Td, Th, Tabel, TableShell } from '../TabelBasis';
import { KruisTabel } from './KruisTabel';

export function RapportTab({ rapport, laden, jaar, onJaar }: { rapport: WerkRapport | null; laden: boolean; jaar: number; onJaar: (j: number) => void }) {
  const jaren = [0, 1, 2].map((n) => new Date().getFullYear() - n);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {jaren.map((j) => <FilterChip key={j} active={jaar === j} onClick={() => onJaar(j)}>{j}</FilterChip>)}
        {rapport && <span className="ml-auto text-xs font-medium text-slate-500">{urenMetEenheid(rapport.totaalUren)} in {rapport.aantal} prestaties</span>}
      </div>
      {laden || !rapport ? <Card padding="none" className="divide-y divide-hairline-subtle overflow-hidden" aria-busy="true"><SkeletonRow className="px-5 py-4" /><SkeletonRow className="px-5 py-4" /></Card> : (
        <div className={cn('grid gap-4', 'lg:grid-cols-2')}>
          <KruisTabel titel="Per bus" kolom="Bus" rijen={rapport.perBus} />
          <KruisTabel titel="Per technieker" kolom="Technieker" rijen={rapport.perMecanicien} />
          {/* Drie kolommen passen ook op 375 px (de omschrijving mag afbreken),
              dus een echte tabel: aantal en uren staan cijfer onder cijfer. */}
          <TableShell className="lg:col-span-2" label="Per werkcode" past kop={<h2 className="text-card-title">Per werkcode</h2>}>
            {rapport.perWerkcode.length === 0 ? <div className="p-5"><EmptyState compact title="Geen prestaties" message="Niets geregistreerd in dit jaar." /></div> : (
              <Tabel>
                <StickyThead>
                  <tr>
                    <Th>Werkcode</Th>
                    <Th num className="px-3">Aantal</Th>
                    <Th num className="px-3">Uren</Th>
                  </tr>
                </StickyThead>
                <tbody>
                  {rapport.perWerkcode.map((r) => (
                    <tr key={r.werkcode} className="border-b border-hairline-subtle last:border-b-0">
                      <Td>
                        <span className="flex min-w-0 items-center gap-3">
                          <Chip mono={false}>{r.werkcode}</Chip>
                          <span className="min-w-0 text-slate-700">{WERKCODE_LABEL[r.werkcode as Werkcode] ?? r.werkcode}</span>
                        </span>
                      </Td>
                      <Td num className="px-3 text-slate-600">{r.aantal}</Td>
                      <Td num className="px-3 font-semibold text-slate-800">{urenTekst(r.uren)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Tabel>
            )}
          </TableShell>
        </div>
      )}
    </div>
  );
}
