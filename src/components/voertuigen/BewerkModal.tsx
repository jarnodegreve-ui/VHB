import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import {
  AANDRIJVINGEN, AANDRIJVING_LABEL, VOERTUIG_CATEGORIEEN, VOERTUIG_CATEGORIE_LABEL, VOERTUIG_STATUSSEN, VOERTUIG_STATUS_LABEL, VOERTUIG_TYPES, VOERTUIG_TYPE_LABEL,
  voertuigNaam,
} from '../../../shared/techniek';
import { useVeldfouten, useVuil } from '../../lib/formulier';
import { meldSchrijffout } from '../../lib/fouten';
import { bewaarVoertuig, maakVoertuig, TechniekFout, verwijderVoertuig, type Vehicle, type VehicleBody } from '../../lib/techniek';
import { notify } from '../../lib/ui';
import { Card, CardHeader } from '../Card';
import { DateInput, Field, Input, Select } from '../Field';
import { Formulier } from '../Formulier';
import { Modal, SluitKnop } from '../Modal';
import { Button } from '../primitives';
import { ConfirmationModal } from '../ui';

const LEEG_FORM: VehicleBody = { busnr: '', kortNr: null, nummerplaat: '', chassisnr: '', merk: '', type: 'lijnbus', categorie: 'bus', aandrijving: 'elektrisch', status: 'actief', inDienst: '', uitDienst: '', zitplaatsen: null, opmerking: '' };

/** Een voertuig toevoegen (`voertuig` is dan null), of de fiche bewerken en het
 *  voertuig verwijderen. */
export function BewerkModal({ voertuig, onClose, onKlaar, onVerwijderd }: { voertuig: Vehicle | null; onClose: () => void; onKlaar: (v: Vehicle) => void; onVerwijderd: (id: string) => void }) {
  const [form, setForm] = useState<VehicleBody>(() => voertuig ? { busnr: voertuig.busnr, kortNr: voertuig.kortNr ?? null, nummerplaat: voertuig.nummerplaat ?? '', chassisnr: voertuig.chassisnr ?? '', merk: voertuig.merk ?? '', type: voertuig.type, categorie: voertuig.categorie ?? 'bus', aandrijving: voertuig.aandrijving ?? null, status: voertuig.status, inDienst: voertuig.inDienst ?? '', uitDienst: voertuig.uitDienst ?? '', zitplaatsen: voertuig.zitplaatsen ?? null, opmerking: voertuig.opmerking ?? '' } : LEEG_FORM);
  const fouten = useVeldfouten();
  const [bezig, setBezig] = useState(false);
  const { vuil } = useVuil(form);
  const zet = <K extends keyof VehicleBody>(k: K, v: VehicleBody[K]) => { setForm((f) => ({ ...f, [k]: v })); fouten.wisVeld(k); };
  const getal = (s: string): number | null => (s.trim() === '' ? null : Number(s));

  const opslaan = async () => {
    if (bezig) return;
    fouten.wis();
    setBezig(true);
    try {
      const v = voertuig ? await bewaarVoertuig(voertuig.id, form) : await maakVoertuig(form);
      notify(voertuig ? 'Voertuig bijgewerkt.' : 'Voertuig toegevoegd.', 'success');
      onKlaar(v);
    } catch (err) {
      // Veldfouten bij het veld; de rest één toast met vervolgstap. Opnieuw
      // alleen bij bijwerken (PUT op id), nooit bij toevoegen.
      if (err instanceof TechniekFout && err.veldfouten) fouten.zet(err.veldfouten);
      else meldSchrijffout('Opslaan', err, voertuig ? () => void opslaan() : undefined);
    } finally { setBezig(false); }
  };
  const [bevestigVerwijderen, setBevestigVerwijderen] = useState(false);
  // Pas na de bevestiging, server-confirmed: de dialoog toont `bezig` tot de
  // server antwoordt. Geen optimistische verwijdering en geen ongedaan maken:
  // de API kent geen zachte verwijdering (DELETE wist de rij, vervaldata gaan
  // mee via on delete cascade). Opnieuw is veilig: DELETE op een id.
  const verwijderen = async () => {
    if (!voertuig) return;
    setBezig(true);
    try {
      await verwijderVoertuig(voertuig.id);
      notify('Voertuig verwijderd.', 'success');
      onVerwijderd(voertuig.id);
    } catch (err) {
      meldSchrijffout('Verwijderen', err, () => void verwijderen());
    } finally { setBezig(false); }
  };

  return (
    <Modal open onClose={onClose} maxWidth="lg" ariaLabel={voertuig ? `Fiche van ${voertuigNaam(voertuig)} bewerken` : 'Voertuig toevoegen'} boven vuil={vuil}>
      <Formulier onVerstuur={opslaan} noValidate className="p-6">
        <CardHeader title={voertuig ? `${voertuigNaam(voertuig)}: fiche` : 'Nieuw voertuig'} />
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Field label="Busnummer" required hint="Zoals op de bus, bv. 613 026" error={fouten.fouten.busnr}><Input value={form.busnr} onChange={(e) => zet('busnr', e.target.value)} /></Field>
          <Field label="Kort nummer" hint="Zoals chauffeurs het zeggen, bv. 26" error={fouten.fouten.kortNr}><Input inputMode="numeric" value={form.kortNr ?? ''} onChange={(e) => zet('kortNr', getal(e.target.value))} /></Field>
          <Field label="Nummerplaat" error={fouten.fouten.nummerplaat}><Input value={form.nummerplaat ?? ''} onChange={(e) => zet('nummerplaat', e.target.value)} /></Field>
          <Field label="Chassisnummer" error={fouten.fouten.chassisnr}><Input value={form.chassisnr ?? ''} onChange={(e) => zet('chassisnr', e.target.value)} /></Field>
          <Field label="Merk en model" error={fouten.fouten.merk}><Input value={form.merk ?? ''} onChange={(e) => zet('merk', e.target.value)} /></Field>
          <Field label="Zitplaatsen" error={fouten.fouten.zitplaatsen}><Input inputMode="numeric" value={form.zitplaatsen ?? ''} onChange={(e) => zet('zitplaatsen', getal(e.target.value))} /></Field>
          <Field label="Categorie" error={fouten.fouten.categorie}><Select value={form.categorie} onChange={(e) => zet('categorie', e.target.value as VehicleBody['categorie'])}>{VOERTUIG_CATEGORIEEN.map((c) => <option key={c} value={c}>{VOERTUIG_CATEGORIE_LABEL[c]}</option>)}</Select></Field>
          <Field label="Type" error={fouten.fouten.type}><Select value={form.type} onChange={(e) => zet('type', e.target.value as VehicleBody['type'])}>{VOERTUIG_TYPES.map((t) => <option key={t} value={t}>{VOERTUIG_TYPE_LABEL[t]}</option>)}</Select></Field>
          <Field label="Aandrijving" error={fouten.fouten.aandrijving}><Select value={form.aandrijving ?? ''} onChange={(e) => zet('aandrijving', (e.target.value || null) as VehicleBody['aandrijving'])}><option value="">Onbekend</option>{AANDRIJVINGEN.map((a) => <option key={a} value={a}>{AANDRIJVING_LABEL[a]}</option>)}</Select></Field>
          <Field label="Status" error={fouten.fouten.status}><Select value={form.status} onChange={(e) => zet('status', e.target.value as VehicleBody['status'])}>{VOERTUIG_STATUSSEN.map((s) => <option key={s} value={s}>{VOERTUIG_STATUS_LABEL[s]}</option>)}</Select></Field>
          <Field label="In dienst sinds" error={fouten.fouten.inDienst}><DateInput value={form.inDienst ?? ''} onChange={(v) => zet('inDienst', v)} /></Field>
          <Field label="Uit dienst op" error={fouten.fouten.uitDienst}><DateInput value={form.uitDienst ?? ''} onChange={(v) => zet('uitDienst', v)} /></Field>
          <Field label="Opmerking" className="sm:col-span-2" error={fouten.fouten.opmerking}><Input value={form.opmerking ?? ''} maxLength={300} onChange={(e) => zet('opmerking', e.target.value)} /></Field>
        </div>
        {voertuig && (
          <Card tone="muted" padding="sm" className="mt-4 flex items-center justify-between gap-3 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5"><AlertTriangle size={14} /> Verwijderen kan alleen zonder meldingen of prestaties; anders zet je de status op “Uit dienst”.</span>
            <Button variant="danger" size="sm" onClick={() => setBevestigVerwijderen(true)} disabled={bezig}>Verwijderen</Button>
          </Card>
        )}
        <div className="mt-5 flex gap-3">
          <SluitKnop onClose={onClose} variant="ghost" className="flex-1" disabled={bezig}>Annuleren</SluitKnop>
          <Button type="submit" variant="primary" className="flex-1" bezig={bezig}>Opslaan</Button>
        </div>
      </Formulier>
      {voertuig && (
        <ConfirmationModal
          open={bevestigVerwijderen}
          onClose={() => setBevestigVerwijderen(false)}
          onConfirm={verwijderen}
          title="Voertuig verwijderen?"
          message={`Bus ${voertuig.busnr} verdwijnt uit het voertuigregister, samen met zijn vervaldata. Dit kan niet ongedaan worden gemaakt.`}
          confirmText="Verwijderen"
        />
      )}
    </Modal>
  );
}
