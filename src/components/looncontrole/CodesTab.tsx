import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { DIENST_TYPE_LABEL } from '../../../shared/loon';
import { notify } from '../../lib/ui';
import { useZelfLadend } from '../../lib/zelfLadend';
import { laadLoonCodes, verwijderLoonCode, type LoonCode, type LoonCodeBody } from '../../lib/loon';
import { ConfirmationModal, EmptyState, Foutkaart } from '../ui';
import { meldSchrijffout } from '../../lib/fouten';
import { SkeletonRow } from '../Skeleton';
import { Badge, Button, FilterChip, IconButton } from '../primitives';
import { Tabel, TableShell, Td, Th } from '../TabelBasis';
import { CelKnop, SortTh, StickyThead, TableToolbar, rijKlik, useSort } from '../Table';
import { useVersheidOmhoog, type OnVersheid } from './versheid';
import { CodeModal } from './CodeModal';

/** De tiktijden van een code: elke tijd op één regel, de reeks mag tussen twee tijden afbreken. */
function Tiktijden({ c }: { c: LoonCode }) {
  const tijden = [c.tik1, c.tik2, c.tik3, c.tik4, c.tik5, c.tik6].filter(Boolean);
  if (tijden.length === 0) return <>—</>;
  return <>{tijden.map((t, i) => <span key={i}>{i > 0 ? ' · ' : ''}<span className="whitespace-nowrap">{t}</span></span>)}</>;
}

const LEEG_CODE: LoonCodeBody & { code: string } = { code: '', codeWeergave: '', omschrijving: '', dienstType: 'lijn', inExport: true, easypayActiviteit: 'LIJN', easypayTypePrest: 40140, tik1: '', tik2: '', tik3: '', tik4: '', tik5: '', tik6: '', lbRijtijd: null, lbStat100At: null, lbStat100Nat: null, lbStat50Nat: null, lbOnd: null, lbAndWrk: null, lbNacht: null };

/** Het beheer van de looncodes. */
export function CodesTab({ onVersheid }: { onVersheid: OnVersheid }) {
  const [codes, setCodes] = useState<LoonCode[]>([]);
  const [zoek, setZoek] = useState('');
  const [filter, setFilter] = useState<'alles' | 'lijn' | 'varia' | 'ander'>('alles');
  const [bewerk, setBewerk] = useState<(LoonCodeBody & { code: string; nieuw?: boolean }) | null>(null);
  const sort = useSort<string>('code');
  const zl = useZelfLadend(async () => { setCodes(await laadLoonCodes()); }, { boodschap: (err) => (err instanceof Error && err.message ? err.message : 'Kon de looncodes niet laden.') });
  useVersheidOmhoog(zl.versheid, onVersheid);
  const zoekTerm = zoek.trim().toLowerCase();
  const lijst = sort.sorteer(
    codes.filter((c) => filter === 'alles' || c.dienstType === filter).filter((c) => !zoekTerm || `${c.code} ${c.omschrijving ?? ''} ${c.easypayTypePrest}`.toLowerCase().includes(zoekTerm)),
    (c, k) => (k === 'code' ? c.code : k === 'type' ? c.dienstType : k === 'prest' ? c.easypayTypePrest : k === 'hd' ? (c.tik1 ?? c.tik3 ?? '') : c.code),
  );
  const bewerkCode = (c: LoonCode) => setBewerk({ ...c, omschrijving: c.omschrijving ?? '', tik1: c.tik1 ?? '', tik2: c.tik2 ?? '', tik3: c.tik3 ?? '', tik4: c.tik4 ?? '', tik5: c.tik5 ?? '', tik6: c.tik6 ?? '' });
  // Een looncode heeft geen veilige herstelweg (harde delete, geen
  // soft-delete; de parameters zijn daarna weg): expliciete, server-confirmed
  // bevestiging en géén undo (CLAUDE.md, Verwijderen, uitzondering 23-09).
  const [teVerwijderen, setTeVerwijderen] = useState<LoonCode | null>(null);
  const verwijder = async (c: LoonCode) => {
    try { await verwijderLoonCode(c.code); setCodes((l) => l.filter((x) => x.code !== c.code)); notify(`Looncode ${c.codeWeergave} verwijderd.`, 'success'); }
    catch (err) { meldSchrijffout('Verwijderen', err, () => void verwijder(c)); }
  };
  return (
    <div className="space-y-3">
      {/* Vanaf md een tabel die in haar kader schuift (acht kolommen, de
          tiktijden zijn lang); onder md een lijst met dezelfde rijen. */}
      <TableShell
        label="Looncodes"
        kop={(
          <TableToolbar
            zoek={zoek} onZoek={setZoek} placeholder="Zoek code of typenummer…" telling={`${lijst.length} van ${codes.length}`}
            filters={(<>{(['alles', 'lijn', 'varia', 'ander'] as const).map((f) => <FilterChip key={f} active={filter === f} onClick={() => setFilter(f)}>{f === 'alles' ? 'Alles' : DIENST_TYPE_LABEL[f]}</FilterChip>)}</>)}
            acties={<Button variant="primary" size="sm" icon={<Plus size={14} />} onClick={() => setBewerk({ ...LEEG_CODE, nieuw: true })}>Code toevoegen</Button>}
          />
        )}
      >
        {zl.fout && codes.length === 0 ? <div className="p-6"><Foutkaart boodschap={zl.fout} offline={!zl.online} onOpnieuw={zl.opnieuw} bezig={zl.laden} /></div> : zl.laden && codes.length === 0 ? <div className="divide-y divide-hairline-subtle"><SkeletonRow className="px-5 py-4" /><SkeletonRow className="px-5 py-4" /></div> : lijst.length === 0 ? (
          <div className="p-6"><EmptyState title="Geen looncodes" message={codes.length ? 'Pas de zoekterm of het filter aan.' : 'Draai de migratie met de seed of voeg codes toe.'} /></div>
        ) : (
          <>
            <div className="hidden md:block">
              <Tabel>
                <StickyThead>
                  <tr>
                    <SortTh kolom="code" sort={sort}>Code</SortTh>
                    <SortTh kolom="type" sort={sort}>Type</SortTh>
                    <Th>Activiteit</Th>
                    <SortTh kolom="prest" sort={sort} align="right">Typeprest.</SortTh>
                    <SortTh kolom="hd" sort={sort}>Tiktijden</SortTh>
                    <Th num>Rijtijd</Th>
                    <Th>Export</Th>
                    <Th className="text-right">Acties</Th>
                  </tr>
                </StickyThead>
                <tbody>
                  {lijst.map((c) => (
                    // De code is de knop (Tab + Enter opent het bewerkvenster);
                    // een klik ergens in de rij doet hetzelfde voor de muis.
                    <tr key={c.code} onClick={rijKlik(() => bewerkCode(c))} className="cursor-pointer border-b border-hairline-subtle last:border-b-0 transition-colors hover:bg-surface-soft-hover">
                      <Td>
                        <CelKnop onClick={() => bewerkCode(c)} label={`${c.codeWeergave} bewerken`}>
                          <span className="block whitespace-nowrap font-semibold text-slate-800">{c.codeWeergave}</span>
                          {c.omschrijving && <span className="block text-xs text-slate-500">{c.omschrijving}</span>}
                        </CelKnop>
                      </Td>
                      <Td nowrap>{DIENST_TYPE_LABEL[c.dienstType]}</Td>
                      <Td nowrap>{c.easypayActiviteit}</Td>
                      <Td num>{c.easypayTypePrest}</Td>
                      <Td><Tiktijden c={c} /></Td>
                      <Td num className="text-slate-600">{c.lbRijtijd ?? '—'}</Td>
                      <Td nowrap><Badge tone={c.inExport ? 'emerald' : 'slate'} kaal>{c.inExport ? 'ja' : 'nee'}</Badge></Td>
                      <Td className="text-right">
                        <IconButton label={`${c.codeWeergave} verwijderen`} size="sm" onClick={() => setTeVerwijderen(c)}><Trash2 size={16} /></IconButton>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Tabel>
            </div>
            <ul className="divide-y divide-hairline-subtle md:hidden">
              {lijst.map((c) => (
                <li key={c.code} className="flex items-start gap-2 px-4 py-3">
                  <CelKnop onClick={() => bewerkCode(c)} label={`${c.codeWeergave} bewerken`} className="min-w-0 flex-1 mx-0 my-0 space-y-1">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate text-sm font-semibold text-slate-800">{c.codeWeergave}</span>
                      <Badge tone={c.inExport ? 'emerald' : 'slate'} kaal className="shrink-0">{c.inExport ? 'in export' : 'niet in export'}</Badge>
                    </span>
                    {c.omschrijving && <span className="block text-xs text-slate-500">{c.omschrijving}</span>}
                    <span className="block text-xs text-slate-600">
                      <span className="whitespace-nowrap">{DIENST_TYPE_LABEL[c.dienstType]}</span>
                      {' · '}<span className="whitespace-nowrap">{c.easypayActiviteit}</span>
                      {' · '}<span className="whitespace-nowrap">typeprest. {c.easypayTypePrest}</span>
                      {c.lbRijtijd != null && <>{' · '}<span className="whitespace-nowrap">rijtijd {c.lbRijtijd}</span></>}
                    </span>
                    <span className="block text-xs text-slate-600"><Tiktijden c={c} /></span>
                  </CelKnop>
                  <IconButton label={`${c.codeWeergave} verwijderen`} size="sm" onClick={() => setTeVerwijderen(c)}><Trash2 size={16} /></IconButton>
                </li>
              ))}
            </ul>
          </>
        )}
      </TableShell>
      {teVerwijderen && (
        <ConfirmationModal
          open
          onClose={() => setTeVerwijderen(null)}
          onConfirm={() => verwijder(teVerwijderen)}
          title="Looncode verwijderen?"
          message={`Looncode ${teVerwijderen.codeWeergave} en haar Easypay-parameters (activiteit, typeprestatie, tiktijden) verdwijnen. Dagrijen die deze code al hebben houden haar, maar Dagafsluiting en de Easypay-export melden haar dan als onbekende code, en de export blokkeert tot de code weer bestaat. Dit kan niet ongedaan worden gemaakt.`}
          confirmText="Verwijderen"
        />
      )}
      {bewerk && <CodeModal init={bewerk} onClose={() => setBewerk(null)} onKlaar={(c) => { setCodes((l) => (l.some((x) => x.code === c.code) ? l.map((x) => (x.code === c.code ? c : x)) : [...l, c])); setBewerk(null); }} />}
    </div>
  );
}
