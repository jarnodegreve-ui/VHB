import { Plus } from 'lucide-react';
import { Button, Chip, FilterChip, StatusBadge } from '../primitives';
import { BulkBar, CelKnop, Checkbox, Paginering, SortTh, StickyThead, TableToolbar, rijKlik, type useSort } from '../Table';
import { Tabel, TableShell, Td, Th } from '../TabelBasis';
import { VervalPil } from '../VervalPil';
import { notify } from '../../lib/ui';
import { Sectie, RIJEN, Rij } from './Bouwstenen';

export function TabelSectie({ zoek, setZoek, rijen, filter, setFilter, gekozen, setGekozen, sort, pagina, setPagina }: {
  zoek: string;
  setZoek: (waarde: string) => void;
  rijen: typeof RIJEN;
  filter: 'alle' | 'open';
  setFilter: (waarde: 'alle' | 'open') => void;
  gekozen: Set<string>;
  setGekozen: React.Dispatch<React.SetStateAction<Set<string>>>;
  sort: ReturnType<typeof useSort<'naam' | 'dienst'>>;
  pagina: number;
  setPagina: (waarde: number) => void;
}) {
  return (
    <Sectie id="tabel" titel="Tabel" uitleg="TableShell is het kader: label (toegankelijke naam), kop (toolbar, filters, bulkbalk) en de overloop (standaard schuiven, sticky vanaf xl, past = de kop plakt altijd). Tabel is de table erin, Th is standaard een kolomkop (scope col). Een rij die iets opent draagt een CelKnop in de hoofdcel (Tab en Enter werken) en rijKlik op de rij als muisgemak, geen apart potlood. Td num = cijfer rechts, Td nowrap = datum, tijd of code op één regel. Op de telefoon (onder md) een kaartlijst, geen verkleinde tabel.">
      <TableShell
        label="Voorbeeldtabel"
        past
        kop={(
          <div className="space-y-2.5">
            <TableToolbar
              zoek={zoek}
              onZoek={setZoek}
              placeholder="Zoek op naam…"
              telling={`${rijen.length} van ${RIJEN.length}`}
              filters={<><FilterChip active={filter === 'alle'} onClick={() => setFilter('alle')}>Alle</FilterChip><FilterChip active={filter === 'open'} onClick={() => setFilter('open')}>Open</FilterChip></>}
              acties={<Button variant="primary" size="sm"><Plus size={16} />Nieuw</Button>}
            />
            <BulkBar aantal={gekozen.size} onWis={() => setGekozen(new Set())}>
              <Button variant="secondary" size="sm">Exporteren</Button>
              <Button variant="danger" size="sm">Verwijderen</Button>
            </BulkBar>
          </div>
        )}
      >
        <Tabel>
          <StickyThead>
            <tr>
              <Th className="w-10"><Checkbox checked={gekozen.size === rijen.length && rijen.length > 0} indeterminate={gekozen.size > 0 && gekozen.size < rijen.length} onChange={(v) => setGekozen(v ? new Set(rijen.map((r) => r.id)) : new Set())} label="Alles selecteren" /></Th>
              <SortTh kolom="naam" sort={sort}>Naam</SortTh>
              <SortTh kolom="dienst" sort={sort} align="right">Dienst</SortTh>
              <Th>Geldig tot</Th>
              <Th>Status</Th>
            </tr>
          </StickyThead>
          <tbody>
            {rijen.map((r) => (
              <tr key={r.id} onClick={rijKlik(() => notify(`${r.naam} geopend.`, 'success'))} className="cursor-pointer border-t border-hairline-subtle transition-colors hover:bg-surface-soft-hover">
                <Td><Checkbox checked={gekozen.has(r.id)} onChange={(v) => setGekozen((s) => { const n = new Set(s); if (v) n.add(r.id); else n.delete(r.id); return n; })} label={`Selecteer ${r.naam}`} /></Td>
                <Td><CelKnop onClick={() => notify(`${r.naam} geopend.`, 'success')} label={`${r.naam} openen`} className="font-semibold text-slate-800">{r.naam}</CelKnop></Td>
                <Td num><Chip>{r.dienst}</Chip></Td>
                <Td nowrap><VervalPil datum={r.geldig} dagen={r.dagen} /></Td>
                <Td><StatusBadge status={r.status} /></Td>
              </tr>
            ))}
          </tbody>
        </Tabel>
      </TableShell>
      <Paginering totaal={48} perPagina={20} pagina={pagina} onPagina={setPagina} />
      <Rij label="VervalPil">
        <VervalPil datum="2025-12-01" dagen={-12} />
        <VervalPil datum="2026-10-10" dagen={17} />
        <VervalPil datum="2026-12-01" dagen={69} />
        <VervalPil datum="2027-11-27" dagen={430} />
        <VervalPil datum={null} label="Code 95" />
      </Rij>
    </Sectie>
  );
}
