import { History, Mail, Plus, Trash2, X } from 'lucide-react';
import { isAlleLijnen, lijnLabel } from '../../../shared/lijnen';
import { cn } from '../../lib/ui';
import { omleidingsFase } from '../../lib/diversions';
import { ActieMenu } from '../ActieMenu';
import { DetailPaneel } from '../DetailPaneel';
import { DateInput, Field, Input, Textarea } from '../Field';
import { Formulier } from '../Formulier';
import { LijnTegel } from '../LijnTegel';
import { SluitKnop } from '../Modal';
import { OmleidingBijlagen } from '../OmleidingBijlagen';
import { Badge, Button, IconButton } from '../primitives';
import { FaseChip } from './FaseChip';
import type { OmleidingenBeheer } from './useOmleidingenBeheer';

const FORM_ID = 'omleiding-form';

/** Het paneel om een omleiding toe te voegen of te bewerken: desktop naast de lijst, mobiel als SlideOver. Verplaatst
 *  uit ManageDiversionsView.tsx. Het paneel houdt zelf niets bij: alles wat ingevuld is, woont in useOmleidingenBeheer. */
export function OmleidingBewerkPaneel({
  paneelOpen, editingId, bewerkte, sluitPaneel, annuleer, handleOpenAdd, vuil, poort, setHistoryDiversion, setMailDiversion,
  formData, setFormData, veld, fouten, lijnen, lijnDraft, setLijnDraft, voegLijnToe, verwijderLijn, wachtrij, setWachtrij,
  bezig, isUploading, handleSubmit, handleDelete, onHerlaad,
}: OmleidingenBeheer & { onHerlaad?: () => void }) {
  return (
    <DetailPaneel
      open={paneelOpen}
      onClose={sluitPaneel}
      title={editingId ? 'Omleiding bewerken' : 'Nieuwe omleiding'}
      subtitle={bewerkte ? `${bewerkte.title}, ${lijnLabel(bewerkte.line).toLowerCase()}` : 'Vul de details in en voeg eventueel een PDF toe.'}
      sleutel={editingId ?? 'nieuw'}
      vuil={vuil}
      poort={poort}
      leegTekst="Kies een omleiding om te bewerken, of maak een nieuwe."
      leegActie={<Button variant="secondary" size="sm" icon={<Plus size={16} />} onClick={handleOpenAdd}>Nieuwe omleiding</Button>}
      chip={bewerkte ? <FaseChip fase={omleidingsFase(bewerkte)} /> : undefined}
      acties={bewerkte ? (
        <ActieMenu
          size="sm"
          label="Meer acties"
          items={[
            { label: 'Mailen…', icon: <Mail size={16} />, onClick: () => setMailDiversion(bewerkte) },
            { label: 'Wijzigingsgeschiedenis', icon: <History size={16} />, onClick: () => setHistoryDiversion(bewerkte) },
            { label: 'Verwijderen', icon: <Trash2 size={16} />, gevaarlijk: true, scheiding: true, onClick: () => { void handleDelete(bewerkte.id); } },
          ]}
        />
      ) : undefined}
      footer={(
        <div className="flex items-center gap-2">
          <SluitKnop onClose={annuleer} variant="secondary" size="lg" className="flex-1" disabled={bezig}>
            Annuleren
          </SluitKnop>
          <Button type="submit" form={FORM_ID} variant="primary" size="lg" className="flex-1" bezig={bezig}>
            {isUploading ? 'PDF uploaden…' : editingId ? 'Opslaan' : 'Toevoegen'}
          </Button>
        </div>
      )}
    >
      {/* De opslaan-knop staat in de footer (buiten het formulier) en koppelt
          via form={FORM_ID}; Enter in een veld dient dus ook gewoon in. */}
      <Formulier id={FORM_ID} onVerstuur={handleSubmit} className="space-y-5">
        {/* Lijnen als chips: één per keer toevoegen met Enter of een komma,
            verwijderen met het kruisje. Opgeslagen als "883, 884" (zie
            shared/lijnen.ts), dus bestaande omleidingen blijven werken.
            Leeg = alle lijnen (zoals voorheen). */}
        <Field label="Lijn(en)" htmlFor="omleiding-lijn" error={fouten.line} hint={lijnen.length === 0 ? 'Leeg laten betekent: geldt voor alle lijnen.' : undefined}>
          <div className={cn('flex min-h-11 flex-wrap items-center gap-1.5 rounded-xl border bg-surface-white px-2 py-1.5 focus-within:focus-ring', fouten.line ? 'border-red-400' : 'border-hairline')}>
            {lijnen.map((l) => (
              <span key={l} className="inline-flex items-center gap-0.5">
                {isAlleLijnen(l) ? <Badge tone="slate">Alle lijnen</Badge> : <LijnTegel line={l} size="sm" />}
                <IconButton label={`Lijn ${l} verwijderen`} size="sm" variant="ghost" onClick={() => verwijderLijn(l)}>
                  <X size={12} />
                </IconButton>
              </span>
            ))}
            {/* rauw: kaal invoerveld binnen de chip-rand (de rand zit op de wrapper, anders een dubbele kader) */}
            <input
              id="omleiding-lijn"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              enterKeyHint="done"
              value={lijnDraft}
              onChange={(e) => {
                // Een komma typen sluit de lijn meteen af.
                if (/[,;]/.test(e.target.value)) voegLijnToe(e.target.value);
                else setLijnDraft(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === 'Tab') {
                  if (lijnDraft.trim()) { e.preventDefault(); voegLijnToe(lijnDraft); }
                } else if (e.key === 'Backspace' && !lijnDraft && lijnen.length > 0) {
                  verwijderLijn(lijnen[lijnen.length - 1]);
                }
              }}
              onBlur={() => { if (lijnDraft.trim()) voegLijnToe(lijnDraft); }}
              placeholder={lijnen.length === 0 ? 'bv. 883, dan Enter' : 'nog een lijn…'}
              className="focus-stil min-w-[7rem] flex-1 bg-transparent px-1.5 py-1 text-base text-slate-900 placeholder:text-slate-400 sm:text-sm"
            />
          </div>
        </Field>

        <Field label="Plaats" hint="Gemeente of plek, bv. Eeklo of Zottegem Markt. Staat vet vóór de titel in de chauffeurslijst." htmlFor="omleiding-plaats" error={fouten.location}>
          <Input
            id="omleiding-plaats"
            invalid={!!fouten.location}
            type="text"
            maxLength={80}
            value={formData.location ?? ''}
            onChange={(e) => { setFormData({...formData, location: e.target.value}); veld.wisVeld('location'); }}
            placeholder="bv. Eeklo"
          />
        </Field>

        <Field label="Titel" htmlFor="omleiding-titel" error={fouten.title}>
          <Input
            id="omleiding-titel"
            invalid={!!fouten.title}
            type="text"
            required
            value={formData.title}
            onChange={(e) => { setFormData({...formData, title: e.target.value}); veld.wisVeld('title'); }}
            placeholder="bv. Wegwerkzaamheden N70"
          />
        </Field>

        <Field label="Omschrijving" htmlFor="omleiding-omschrijving" error={fouten.description}>
          <Textarea
            id="omleiding-omschrijving"
            invalid={!!fouten.description}
            required
            rows={3}
            value={formData.description}
            onChange={(e) => { setFormData({...formData, description: e.target.value}); veld.wisVeld('description'); }}
            placeholder="Beschrijf de omleiding…"
          />
        </Field>

        <div className="grid grid-cols-2 gap-4">
          <Field label="Startdatum" htmlFor="omleiding-start" error={fouten.startDate}>
            <DateInput
              invalid={Boolean(fouten.startDate)}
              id="omleiding-start"
              required
              value={formData.startDate ?? ''}
              max={formData.endDate || undefined}
              onChange={(v) => { setFormData({...formData, startDate: v}); veld.wisVeld('startDate'); }}
            />
          </Field>
          <Field label="Einddatum" hint="Leeg = tot hij verwijderd wordt." htmlFor="omleiding-eind" error={fouten.endDate}>
            <DateInput
              invalid={Boolean(fouten.endDate)}
              id="omleiding-eind"
              value={formData.endDate || ''}
              min={formData.startDate || undefined}
              onChange={(v) => { setFormData({...formData, endDate: v}); veld.wisVeld('endDate'); }}
            />
          </Field>
        </div>

        <OmleidingBijlagen
          diversion={bewerkte}
          wachtrij={wachtrij}
          onWachtrij={setWachtrij}
          onGewijzigd={() => onHerlaad?.()}
        />
      </Formulier>
    </DetailPaneel>
  );
}
