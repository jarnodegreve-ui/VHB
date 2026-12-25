import { useEffect, useMemo, useState } from 'react';
import type { User } from '../../types';
import { WERKCODES, WERKCODE_LABEL, WERK_OMSCHRIJVING_MAX, voertuigNaam, type Werkcode } from '../../../shared/techniek';
import { notify } from '../../lib/ui';
import { bewaarWerkprestatie, maakWerkprestatie, TechniekFout, urenTekst, urenTussen, vandaagIso, type Vehicle, type Werkprestatie, type WerkprestatieBody } from '../../lib/techniek';
import { Modal, SluitKnop } from '../Modal';
import { Formulier } from '../Formulier';
import { useVeldfouten, useVuil } from '../../lib/formulier';
import { meldSchrijffout } from '../../lib/fouten';
import { CardHeader } from '../Card';
import { DateInput, Field, Input, Select, Textarea } from '../Field';
import { Button } from '../primitives';

export function PrestatieModal({ prestatie, standaardDatum, standaardBegin = '', voertuigen, techniekers = [], currentUser, staf, onClose, onKlaar }: {
  prestatie: Werkprestatie | null; standaardDatum: string;
  /** Alleen voor een nieuwe taak: waar Begin op staat bij het openen (het dagboek geeft het einde van de vorige taak). */
  standaardBegin?: string;
  voertuigen: Vehicle[]; techniekers?: User[]; currentUser: User; staf: boolean; onClose: () => void; onKlaar: (w: Werkprestatie) => void;
}) {
  const [datum, setDatum] = useState(prestatie?.datum ?? standaardDatum);
  const [vehicleId, setVehicleId] = useState(prestatie?.vehicleId ?? '');
  const [werkcode, setWerkcode] = useState<Werkcode>(prestatie?.werkcode ?? 'H');
  const [omschrijving, setOmschrijving] = useState(prestatie?.omschrijving ?? '');
  // Een bestaande taak houdt wat ze had, ook een leeg Begin: het voorstel is
  // alleen de beginwaarde van een nieuwe taak en blijft gewoon te overschrijven.
  const [beginTijd, setBeginTijd] = useState(prestatie ? (prestatie.beginTijd ?? '') : standaardBegin);
  const [eindeTijd, setEindeTijd] = useState(prestatie?.eindeTijd ?? '');
  const [werkuren, setWerkuren] = useState(prestatie ? urenTekst(prestatie.werkuren) : '');
  const [mecanicienId, setMecanicienId] = useState(prestatie?.mecanicienId ?? String(currentUser.id));
  const fouten = useVeldfouten();
  const [bezig, setBezig] = useState(false);

  // Begin en einde ingevuld → uren automatisch (kwartieren), maar handmatig
  // overschrijven blijft mogelijk (Access had alleen de duur).
  const afgeleid = beginTijd && eindeTijd ? urenTussen(beginTijd, eindeTijd) : null;
  useEffect(() => { if (afgeleid !== null) setWerkuren(urenTekst(afgeleid)); }, [afgeleid]);
  // Afgeleide uren tellen niet als eigen wijziging (begin en einde wel).
  const { vuil } = useVuil({ datum, vehicleId, werkcode, omschrijving, beginTijd, eindeTijd, mecanicienId, werkuren: afgeleid !== null && werkuren === urenTekst(afgeleid) ? 'afgeleid' : werkuren });

  const keuzes = useMemo(() => [...voertuigen].filter((v) => v.status !== 'uit_dienst' || v.id === vehicleId).sort((a, b) => (a.kortNr ?? 99999) - (b.kortNr ?? 99999)), [voertuigen, vehicleId]);

  const opslaan = async () => {
    if (bezig) return;
    fouten.wis();
    const uren = Number(werkuren.replace(',', '.'));
    if (!Number.isFinite(uren)) { fouten.zet({ werkuren: 'Vul een getal in.' }); return; }
    setBezig(true);
    // Het voorstel in Begin telt pas als de technieker er iets mee deed (een
    // einde erbij, of een ander uur). Vult hij bij een nieuwe taak alleen Uren
    // in, zoals vroeger, dan blijft Begin leeg in plaats van een uur dat hij
    // nooit koos, zonder einde.
    const alleenVoorstel = !prestatie && !eindeTijd && beginTijd === standaardBegin;
    const body: WerkprestatieBody = {
      datum, vehicleId: vehicleId || null, werkcode, omschrijving: omschrijving.trim(),
      beginTijd: alleenVoorstel ? null : beginTijd || null, eindeTijd: eindeTijd || null, werkuren: uren,
      // Kilometerstand staat niet meer in het formulier (Jarno 18-09, overbodig);
      // wat er bij een oude prestatie in staat, blijft staan.
      kmstand: prestatie?.kmstand ?? null, defectId: prestatie?.defectId ?? null,
      mecanicienId: staf ? mecanicienId : undefined,
    };
    try {
      const w = prestatie ? await bewaarWerkprestatie(prestatie.id, body) : await maakWerkprestatie(body);
      notify(prestatie ? 'Taak bijgewerkt.' : 'Taak geregistreerd.', 'success');
      onKlaar(w);
    } catch (err) {
      // Veldfouten bij het veld; de rest één toast met vervolgstap. Opnieuw
      // alleen bij bewerken (PUT op id), nooit bij registreren.
      if (err instanceof TechniekFout && err.veldfouten) fouten.zet(err.veldfouten);
      else meldSchrijffout('Opslaan', err, prestatie ? () => void opslaan() : undefined);
    } finally { setBezig(false); }
  };

  const titel = staf
    ? (prestatie ? 'Werkprestatie bewerken' : 'Werkprestatie registreren')
    : (prestatie ? 'Taak aanpassen' : 'Taak toevoegen');

  return (
    <Modal open onClose={onClose} vuil={vuil} maxWidth="lg" ariaLabel={titel}>
      <Formulier onVerstuur={opslaan} noValidate className="p-6">
        <CardHeader title={titel} description="Wat heb je aan welke bus gedaan en hoelang duurde het?" />
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Field label="Datum" required error={fouten.fouten.datum}>
            <DateInput
              value={datum}
              max={staf ? undefined : vandaagIso()}
              onChange={(v) => {
                setDatum(v);
                fouten.wisVeld('datum');
                // Het voorstel in Begin hoort bij de dag waarop het venster
                // openging: bij een andere datum gaat het weg, zolang de
                // technieker er nog niets mee deed.
                if (!prestatie && v !== datum && standaardBegin && beginTijd === standaardBegin && !eindeTijd) setBeginTijd('');
              }}
            />
          </Field>
          {staf && (
            <Field label="Technieker" error={fouten.fouten.mecanicienId}><Select value={mecanicienId} onChange={(e) => { setMecanicienId(e.target.value); fouten.wisVeld('mecanicienId'); }}>{techniekers.map((u) => <option key={u.id} value={String(u.id)}>{u.name}</option>)}{!techniekers.some((u) => String(u.id) === mecanicienId) && <option value={mecanicienId}>{currentUser.name}</option>}</Select></Field>
          )}
          <Field label="Bus" error={fouten.fouten.vehicleId}>
            <Select value={vehicleId} onChange={(e) => { setVehicleId(e.target.value); fouten.wisVeld('vehicleId'); }}>
                <option value="">Garage / algemeen</option>
                {keuzes.map((v) => <option key={v.id} value={v.id}>{voertuigNaam(v)}{v.kortNr !== null && v.kortNr !== undefined ? ` (${v.busnr})` : ''}</option>)}
            </Select>
          </Field>
          <Field label="Soort werk" required error={fouten.fouten.werkcode}><Select value={werkcode} onChange={(e) => { setWerkcode(e.target.value as Werkcode); fouten.wisVeld('werkcode'); }}>{WERKCODES.map((c) => <option key={c} value={c}>{c} · {WERKCODE_LABEL[c]}</option>)}</Select></Field>
          <Field label="Wat is er gedaan?" required className="sm:col-span-2" error={fouten.fouten.omschrijving}>
            <Textarea value={omschrijving} rows={3} maxLength={WERK_OMSCHRIJVING_MAX} onChange={(e) => { setOmschrijving(e.target.value); fouten.wisVeld('omschrijving'); }} placeholder="Bijvoorbeeld: remblokken vooraan vervangen, olie ververst" />
          </Field>
          <Field label="Begin" error={fouten.fouten.beginTijd}><Input type="time" value={beginTijd} onChange={(e) => { setBeginTijd(e.target.value); fouten.wisVeld('beginTijd'); }} /></Field>
          <Field label="Einde" error={fouten.fouten.eindeTijd}><Input type="time" value={eindeTijd} onChange={(e) => { setEindeTijd(e.target.value); fouten.wisVeld('eindeTijd'); }} /></Field>
          <Field label="Uren" required hint="Bijvoorbeeld 1,5" error={fouten.fouten.werkuren}><Input inputMode="decimal" value={werkuren} onChange={(e) => { setWerkuren(e.target.value); fouten.wisVeld('werkuren'); }} /></Field>
        </div>
        <div className="mt-5 flex gap-3">
          <SluitKnop onClose={onClose} variant="ghost" className="flex-1" disabled={bezig}>Annuleren</SluitKnop>
          <Button type="submit" variant="primary" className="flex-1" bezig={bezig}>Opslaan</Button>
        </div>
      </Formulier>
    </Modal>
  );
}
