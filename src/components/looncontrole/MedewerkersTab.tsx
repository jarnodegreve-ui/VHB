import { useState } from 'react';
import { notify } from '../../lib/ui';
import { useZelfLadend } from '../../lib/zelfLadend';
import { bewaarMedewerker, importeerMedewerkers, laadMedewerkers, type LoonMedewerkerRij } from '../../lib/loon';
import { EmptyState, Foutkaart } from '../ui';
import { Modal, SluitKnop } from '../Modal';
import { Formulier } from '../Formulier';
import { useVuil } from '../../lib/formulier';
import { meldSchrijffout } from '../../lib/fouten';
import { SkeletonRow } from '../Skeleton';
import { Card, CardHeader } from '../Card';
import { Avatar } from '../Avatar';
import { Field, Textarea } from '../Field';
import { Button, Switch } from '../primitives';
import { Tabel, TableShell, Td, Th } from '../TabelBasis';
import { StickyThead, TableToolbar } from '../Table';
import { useVersheidOmhoog, type OnVersheid } from './versheid';
import { MatriculeCel } from './MatriculeCel';

/** De matricules van de medewerkers, en wie in de export zit. */
export function MedewerkersTab({ onVersheid }: { onVersheid: OnVersheid }) {
  const [rijen, setRijen] = useState<LoonMedewerkerRij[]>([]);
  const [zoek, setZoek] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importTekst, setImportTekst] = useState('');
  const [bezig, setBezig] = useState(false);
  const { vuil: importVuil } = useVuil(importTekst, importOpen);
  const zl = useZelfLadend(async () => { setRijen(await laadMedewerkers()); }, { boodschap: (err) => (err instanceof Error && err.message ? err.message : 'Kon de medewerkers niet laden.') });
  useVersheidOmhoog(zl.versheid, onVersheid);
  const load = () => zl.ververs();
  const zoekTerm = zoek.trim().toLowerCase();
  const lijst = rijen.filter((r) => !zoekTerm || `${r.naam} ${r.employeeId ?? ''} ${r.easypayNr ?? ''}`.toLowerCase().includes(zoekTerm));
  const zonder = rijen.filter((r) => r.inExport && !r.easypayNr).length;
  const bewaar = async (r: LoonMedewerkerRij, body: { easypayNr: number | null; inExport: boolean }) => {
    try { const m = await bewaarMedewerker(r.userId, body); setRijen((l) => l.map((x) => (x.userId === r.userId ? { ...x, easypayNr: m.easypayNr ?? null, inExport: m.inExport } : x))); }
    catch (err) { meldSchrijffout('Bewaren', err, () => void bewaar(r, body)); }
  };
  const importeer = async () => {
    if (bezig || !importTekst.trim()) return;
    setBezig(true);
    try { const r = await importeerMedewerkers(importTekst); notify(`${r.gekoppeld} matricules gekoppeld${r.onbekend.length ? `, niet gevonden: ${r.onbekend.join(', ')}` : ''}.`, r.onbekend.length ? 'info' : 'success'); setImportOpen(false); setImportTekst(''); await load(); }
    catch (err) { meldSchrijffout('Importeren', err); }
    finally { setBezig(false); }
  };
  return (
    <div className="space-y-3">
      {zonder > 0 && <Card tone="warning" padding="sm" className="text-xs text-amber-800">{zonder} {zonder === 1 ? 'chauffeur' : 'chauffeurs'} in de export zonder Easypay-matricule.</Card>}
      {/* Drie kolommen passen ook op 375 px (de naam mag afbreken), dus één
          tabel op elke breedte: `past`, de kolomkop plakt. Eén rij per
          medewerker, sleutel = userId: de matricule is een autosave-cel en
          mag nooit geremount worden terwijl ze bewaart (tranche 3A). */}
      <TableShell
        label="Medewerkers"
        past
        kop={<TableToolbar zoek={zoek} onZoek={setZoek} placeholder="Zoek chauffeur…" telling={`${lijst.length} van ${rijen.length}`} acties={<Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>Lijst plakken</Button>} />}
      >
        {zl.fout && rijen.length === 0 ? <div className="p-6"><Foutkaart boodschap={zl.fout} offline={!zl.online} onOpnieuw={zl.opnieuw} bezig={zl.laden} /></div> : zl.laden && rijen.length === 0 ? <div className="divide-y divide-hairline-subtle"><SkeletonRow className="px-5 py-4" /><SkeletonRow className="px-5 py-4" /></div> : rijen.length === 0 ? (
          <div className="p-6"><EmptyState title="Nog geen medewerkers" message="Zodra er chauffeurs in het systeem staan, verschijnen ze hier." /></div>
        ) : lijst.length === 0 ? (
          <div className="p-6"><EmptyState title={`Geen chauffeurs voor “${zoek.trim()}”`} message="Pas de zoekterm aan." action={<Button variant="secondary" onClick={() => setZoek('')}>Zoekterm wissen</Button>} /></div>
        ) : (
          <Tabel>
            <StickyThead><tr><Th className="px-3 md:px-4">Chauffeur</Th><Th num className="px-3 md:px-4">Matricule</Th><Th className="px-3 md:px-4">In export</Th></tr></StickyThead>
            <tbody>
              {lijst.map((r) => (
                <tr key={r.userId} className="border-b border-hairline-subtle last:border-b-0">
                  <Td className="px-3 md:px-4"><span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-800"><Avatar naam={r.naam} size="sm" />{r.naam}</span>{r.employeeId && <p className="text-xs text-slate-500">{r.employeeId}</p>}</Td>
                  <Td num className="px-3 md:px-4">
                    <MatriculeCel r={r} onBewaard={(m) => setRijen((l) => l.map((x) => (x.userId === r.userId ? { ...x, easypayNr: m.easypayNr ?? null, inExport: m.inExport } : x)))} />
                  </Td>
                  <Td className="px-3 md:px-4"><Switch checked={r.inExport} label={`${r.naam} in de export`} onChange={(v) => void bewaar(r, { easypayNr: r.easypayNr, inExport: v })} /></Td>
                </tr>
              ))}
            </tbody>
          </Tabel>
        )}
      </TableShell>
      <Modal open={importOpen} onClose={() => setImportOpen(false)} vuil={importVuil} maxWidth="md" ariaLabel="Matricules plakken">
        <Formulier onVerstuur={importeer} noValidate className="p-6">
          <CardHeader title="Matricules plakken" description="Eén regel per persoon: naam;matricule (uit Access of Excel). Namen worden zoals bij de planning-import gematcht, in beide volgordes." />
          <div className="mt-4"><Field label="Lijst"><Textarea rows={8} value={importTekst} onChange={(e) => setImportTekst(e.target.value)} placeholder={'Janssen Jan;42\nPeeters An;43'} /></Field></div>
          <div className="mt-5 flex gap-3">
            <SluitKnop onClose={() => setImportOpen(false)} variant="ghost" className="flex-1" disabled={bezig}>Annuleren</SluitKnop>
            <Button type="submit" variant="primary" className="flex-1" bezig={bezig} disabled={!importTekst.trim()}>Importeren</Button>
          </div>
        </Formulier>
      </Modal>
    </div>
  );
}
