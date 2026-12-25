import { History, Trash2 } from 'lucide-react';
import { versieLabel } from '../../../shared/dienstregeling';
import type { Dienstregeling, Service } from '../../types';
import { Field, Input } from '../Field';
import { Formulier } from '../Formulier';
import { SluitKnop } from '../Modal';
import { Button, IconButton } from '../primitives';
import { SlideOver } from '../SlideOver';
import { DienstVariantenVelden } from './DienstVariantenVelden';
import { TIJD_TITEL, tijdenUitFormulier } from './dienstVarianten';
import type { DienstFormulierData, useDienstFormulier } from './useDienstFormulier';

/** Eén dienst bekijken, bewerken of toevoegen; in een verlopen versie alleen lezen. */
export function DienstDetailPaneel({
  nieuw, bewerkte, paneelOpen, formData, setFormData, fouten, vuil, isSaving, sluitPaneel, handleSubmit,
  gekozenVersie, andereVersie, alleenLezen, canAdminOverride, setHistoryService, handleDelete,
}: ReturnType<typeof useDienstFormulier> & {
  gekozenVersie: Dienstregeling | null;
  andereVersie: Dienstregeling | null;
  alleenLezen: boolean;
  canAdminOverride: boolean;
  setHistoryService: (s: Service) => void;
  handleDelete: (s: Service) => void;
}) {
  const tijdVeld = (veld: Exclude<keyof DienstFormulierData, 'varianten'>, id: string, label: string, opts: { verplicht?: boolean; placeholder: string }) => (
    <Field label={label} htmlFor={id} error={fouten.fouten[veld]}>
      <Input
        id={id}
        type="text" required={opts.verplicht} inputMode="numeric" placeholder={opts.placeholder} pattern="\d{1,2}[:.]?\d{2}" title={TIJD_TITEL} value={formData[veld]}
        onChange={(e) => { setFormData({ ...formData, [veld]: e.target.value }); fouten.wisVeld(veld); }}
        className="tabular-nums"
      />
    </Field>
  );
  const loopVeld = (veld: 'loopnr' | 'loopnr2' | 'loopnr3', id: string, label: string) => (
    <Field label={label} htmlFor={id}>
      <Input
        id={id}
        type="text" inputMode="numeric" value={formData[veld]}
        onChange={(e) => setFormData({ ...formData, [veld]: e.target.value })}
        placeholder="bv. 12"
        className="tabular-nums"
      />
    </Field>
  );

  return (
    <SlideOver
      open={paneelOpen}
      onClose={sluitPaneel}
      vuil={vuil}
      title={nieuw || !bewerkte ? 'Nieuwe dienst' : `Dienst ${bewerkte.serviceNumber}`}
      subtitle={alleenLezen ? `Verlopen versie ${gekozenVersie ? versieLabel(gekozenVersie) : ''}, alleen lezen.` : andereVersie ? `Versie ${versieLabel(andereVersie)}: tijden en loopnummers per deel.` : nieuw || !bewerkte ? 'Tijden en loopnummers per deel.' : 'Bekijk of bewerk de tijden en loopnummers.'}
      width="lg"
      footer={(
        <div className="flex gap-3">
          <SluitKnop onClose={sluitPaneel} variant="secondary" size="lg" className="flex-1" disabled={isSaving}>Annuleren</SluitKnop>
          {!alleenLezen && (
            <Button type="submit" form="dienst-formulier" variant="primary" size="lg" className="flex-1" bezig={isSaving}>
              {nieuw || !bewerkte ? 'Dienst toevoegen' : 'Dienst bijwerken'}
            </Button>
          )}
        </div>
      )}
    >
      {bewerkte && !nieuw && (
        <div className="mb-5 flex items-center justify-end gap-1">
          <IconButton label="Wijzigingsgeschiedenis" size="sm" onClick={() => setHistoryService(bewerkte)}><History size={16} /></IconButton>
          {canAdminOverride && !alleenLezen && (
            <IconButton label={`Dienst ${bewerkte.serviceNumber} verwijderen`} size="sm" variant="danger" onClick={() => handleDelete(bewerkte)}><Trash2 size={16} /></IconButton>
          )}
        </div>
      )}
      <Formulier id="dienst-formulier" onVerstuur={handleSubmit} className="space-y-5">
        <fieldset disabled={alleenLezen} className="min-w-0 space-y-5">
        <Field label="Dienstnummer" htmlFor="dienst-nummer">
          <Input
            id="dienst-nummer"
            type="text" required value={formData.serviceNumber}
            onChange={(e) => setFormData({ ...formData, serviceNumber: e.target.value })}
            className="font-semibold"
          />
        </Field>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
          {tijdVeld('startTime', 'dienst-start1', 'Starttijd (deel 1)', { verplicht: true, placeholder: '04:36' })}
          {tijdVeld('endTime', 'dienst-eind1', 'Eindtijd (deel 1)', { verplicht: true, placeholder: '26:16' })}
          {loopVeld('loopnr', 'dienst-loop1', 'Loopnummer (deel 1)')}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
          {tijdVeld('startTime2', 'dienst-start2', 'Starttijd (deel 2)', { placeholder: '—' })}
          {tijdVeld('endTime2', 'dienst-eind2', 'Eindtijd (deel 2)', { placeholder: '—' })}
          {loopVeld('loopnr2', 'dienst-loop2', 'Loopnummer (deel 2)')}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
          {tijdVeld('startTime3', 'dienst-start3', 'Starttijd (deel 3)', { placeholder: '—' })}
          {tijdVeld('endTime3', 'dienst-eind3', 'Eindtijd (deel 3)', { placeholder: '—' })}
          {loopVeld('loopnr3', 'dienst-loop3', 'Loopnummer (deel 3)')}
        </div>
        <DienstVariantenVelden
          varianten={formData.varianten}
          basis={tijdenUitFormulier(formData)}
          onChange={(varianten) => setFormData({ ...formData, varianten })}
          fouten={fouten.fouten}
          wisVeld={fouten.wisVeld}
          disabled={alleenLezen}
        />
        </fieldset>
      </Formulier>
    </SlideOver>
  );
}
