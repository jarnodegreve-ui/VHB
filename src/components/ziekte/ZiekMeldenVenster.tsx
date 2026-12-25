import type { User } from '../../types';
import { DateInput, Field, Select, Textarea } from '../Field';
import { Formulier } from '../Formulier';
import { Modal } from '../Modal';
import { Button } from '../primitives';
import { ModalHeader } from '../ui';
import type { useZiekMelden } from './useZiekMelden';

/** Het venster Ziekmelding registreren van het scherm Ziekte. */
export function ZiekMeldenVenster({ meldOpen, meldForm, setMeldForm, meldFouten, setMeldFouten, isMelden, meldVuil, sluitMelden, verstuurMelding, users }: ReturnType<typeof useZiekMelden> & { users: User[] }) {
  return (
    <Modal open={meldOpen} onClose={sluitMelden} vuil={meldVuil} maxWidth="md" className="flex max-h-overlay flex-col !overflow-hidden !p-0">
      <ModalHeader title="Ziekmelding registreren" description="De dag(en) staan meteen als onbeschikbaar in de planning; de andere planners krijgen een melding." onClose={sluitMelden} />
      <Formulier onVerstuur={verstuurMelding} noValidate className="flex-1 space-y-4 overflow-y-auto overscroll-contain p-6">
        <Field label="Chauffeur" required error={meldFouten.userId}>
          {({ id, describedBy, invalid }) => (
            <Select
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              value={meldForm.userId}
              onChange={(e) => { setMeldForm({ ...meldForm, userId: e.target.value }); setMeldFouten((f) => ({ ...f, userId: undefined })); }}
            >
              <option value="">Kies een chauffeur…</option>
              {users
                .filter((u) => u.role === 'chauffeur' && u.isActive !== false)
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((d) => <option key={d.id} value={String(d.id)}>{d.name}</option>)}
            </Select>
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Van" hint="Leeg = vandaag.">
            {({ id, describedBy }) => (
              <DateInput
                id={id}
                aria-describedby={describedBy}
                value={meldForm.startDate}
                onChange={(v) => { setMeldForm({ ...meldForm, startDate: v, endDate: meldForm.endDate && meldForm.endDate < v ? v : meldForm.endDate }); setMeldFouten((f) => ({ ...f, endDate: undefined })); }}
              />
            )}
          </Field>
          <Field label="Tot en met" error={meldFouten.endDate} hint="Leeg = één dag.">
            {({ id, describedBy, invalid }) => (
              <DateInput
                id={id}
                aria-describedby={describedBy}
                invalid={invalid}
                value={meldForm.endDate}
                min={meldForm.startDate || undefined}
                onChange={(v) => { setMeldForm({ ...meldForm, endDate: v }); setMeldFouten((f) => ({ ...f, endDate: undefined })); }}
              />
            )}
          </Field>
        </div>
        <Field label="Opmerking (optioneel)">
          {({ id }) => (
            <Textarea
              id={id}
              value={meldForm.comment}
              onChange={(e) => setMeldForm({ ...meldForm, comment: e.target.value })}
              placeholder="bv. gemeld via telefoon om 6u"
              className="h-20"
            />
          )}
        </Field>
        <Button type="submit" variant="primary" size="lg" full bezig={isMelden}>
          Ziekmelding registreren
        </Button>
      </Formulier>
    </Modal>
  );
}
