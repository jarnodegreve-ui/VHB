import { WERKCODE_LABEL, type Werkcode } from '../../../shared/techniek';
import { urenTekst, type WerkRapport } from '../../lib/techniek';
import { Chip } from '../primitives';
import { StickyThead } from '../Table';
import { Td, Th, Tabel, TableShell } from '../TabelBasis';
import { KruisTabel, LEEG_JAAR } from './KruisTabel';

/** De cijfers van het hele jaar als tabel, los van wat er in de statistiek gekozen is. */
export function RapportTabellen({ rapport }: { rapport: WerkRapport }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <KruisTabel titel="Per bus" kolom="Bus" rijen={rapport.perBus} />
      <KruisTabel titel="Per technieker" kolom="Technieker" rijen={rapport.perMecanicien} />
      {/* Drie kolommen passen ook op 375 px (de omschrijving mag afbreken),
          dus een echte tabel: aantal en uren staan cijfer onder cijfer. */}
      <TableShell className="lg:col-span-2" label="Per werkcode" past kop={<h2 className="text-card-title">Per werkcode</h2>}>
        {rapport.perWerkcode.length === 0 ? LEEG_JAAR : (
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
  );
}
