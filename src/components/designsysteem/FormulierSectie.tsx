import { ModalHeader } from '../ui';
import { Button } from '../primitives';
import { DateInput, Field, Input, Select, Textarea } from '../Field';
import { Formulier } from '../Formulier';
import { useModalSluiten } from '../Modal';
import { type useVeldfouten } from '../../lib/formulier';
import { meldSchrijffout } from '../../lib/fouten';
import { Modal } from '../Modal';
import { Checkbox } from '../Table';
import { notify } from '../../lib/ui';
import { MaandInput } from '../MaandInput';
import { Sectie, Rij } from './Bouwstenen';

/** Annuleren-knop die door de sluitpoort van de Modal gaat (useModalSluiten). */
function VuilAnnuleren({ onClose }: { onClose: () => void }) {
  const sluitVia = useModalSluiten();
  return <Button variant="secondary" full onClick={() => sluitVia(onClose)}>Annuleren</Button>;
}

export function FormulierSectie({
  demoVerstuur, demoFouten, demoNaam, setDemoNaam, demoEmail, setDemoEmail, datum, setDatum, maand,
  setMaand, aan, setAan, setVuilOpen, vuilOpen, setVuilTekst, vuilTekst,
}: {
  demoVerstuur: () => void;
  demoFouten: ReturnType<typeof useVeldfouten>;
  demoNaam: string;
  setDemoNaam: (waarde: string) => void;
  demoEmail: string;
  setDemoEmail: (waarde: string) => void;
  datum: string;
  setDatum: (waarde: string) => void;
  maand: string;
  setMaand: (waarde: string) => void;
  aan: boolean;
  setAan: (waarde: boolean) => void;
  setVuilOpen: (waarde: boolean) => void;
  vuilOpen: boolean;
  setVuilTekst: (waarde: string) => void;
  vuilTekst: string;
}) {
  return (
    <Sectie id="formulier" titel="Formulier" uitleg="Formulier is een echte <form>: Enter dient in en de focus gaat naar het eerste ongeldige veld. Field zorgt voor label, hint en fout; Input, Select, Textarea en DateInput erven id, aria-describedby en invalid vanzelf. Validatie via useVeldfouten met het gedeelde zod-schema; fouten staan bij het veld, nooit in een toast.">
      <Formulier onVerstuur={demoVerstuur} noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Naam" required hint="Voornaam en achternaam." error={demoFouten.fouten.naam}>
            <Input value={demoNaam} onChange={(e) => { setDemoNaam(e.target.value); demoFouten.wisVeld('naam'); }} placeholder="Bart Peeters" />
          </Field>
          <Field label="E-mailadres" required error={demoFouten.fouten.email}>
            <Input type="email" value={demoEmail} onChange={(e) => { setDemoEmail(e.target.value); demoFouten.wisVeld('email'); }} placeholder="bart@vhb.be" />
          </Field>
          <Field label="Rol">
            <Select defaultValue="chauffeur">
              <option value="chauffeur">Chauffeur</option>
              <option value="planner">Planner</option>
              <option value="admin">Beheerder</option>
            </Select>
          </Field>
          <Field label="Startdatum" hint="Typ dd/mm/jjjj of kies in de kalender; op mobiel opent de kalender onderaan.">
            <DateInput value={datum} onChange={setDatum} min="2026-01-01" />
          </Field>
          <Field label="Maand" htmlFor="ds-maand" hint="Typ mm/jjjj of kies in het maandraster.">
            <MaandInput id="ds-maand" value={maand} onChange={setMaand} />
          </Field>
          <Field label="Opmerking" hint="Optioneel.">
            <Textarea rows={2} placeholder="Korte toelichting…" />
          </Field>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary">Opslaan (of Enter)</Button>
          <Button variant="secondary" onClick={() => { setDemoNaam(''); setDemoEmail(''); demoFouten.wis(); }}>Leegmaken</Button>
          <span className="text-body-sm text-slate-500">Leeg laten en indienen: de focus springt naar het eerste veld met een fout.</span>
        </div>
      </Formulier>
      <Rij label="Checkbox">
        <Checkbox checked={aan} onChange={setAan} label="Ik ga akkoord" />
        <Checkbox checked={false} indeterminate onChange={() => {}} label="Gedeeltelijk" />
      </Rij>
      <Rij label="Onbewaarde invoer">
        <Button variant="secondary" onClick={() => setVuilOpen(true)}>Modal met dirty-bescherming</Button>
        <span className="text-body-sm text-slate-500">Typ iets en sluit met Escape, de backdrop of het kruisje: eerst “Wijzigingen niet bewaren?”.</span>
      </Rij>
      <Rij label="Foutcopy met vervolgstap">
        <Button variant="secondary" onClick={() => meldSchrijffout('Opslaan', new TypeError('Failed to fetch'), () => notify('Opnieuw geprobeerd.', 'info'))}>Netwerkfout</Button>
        <Button variant="secondary" onClick={() => meldSchrijffout('Verwijderen', Object.assign(new Error('Je bent geen beheerder van deze lijst'), { status: 403 }))}>Geen rechten (403)</Button>
        <Button variant="secondary" onClick={() => meldSchrijffout('Bewaren')}>Onbekende oorzaak</Button>
      </Rij>
      <Modal open={vuilOpen} onClose={() => { setVuilOpen(false); setVuilTekst(''); }} vuil={vuilTekst !== ''} maxWidth="sm" ariaLabel="Notitie">
        <ModalHeader title="Notitie" description="Sluiten met tekst in het veld vraagt eerst bevestiging." onClose={() => { setVuilOpen(false); setVuilTekst(''); }} />
        <div className="space-y-4 p-6">
          <Field label="Tekst">
            <Textarea rows={3} value={vuilTekst} onChange={(e) => setVuilTekst(e.target.value)} placeholder="Typ iets…" />
          </Field>
          <VuilAnnuleren onClose={() => { setVuilOpen(false); setVuilTekst(''); }} />
        </div>
      </Modal>
    </Sectie>
  );
}
