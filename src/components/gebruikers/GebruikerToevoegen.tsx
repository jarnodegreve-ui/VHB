import { WACHTWOORD_MIN } from '../../lib/wachtwoord';
import { ROLLEN, ROL_LABELS } from '../../../shared/schemas/constanten';
import type { User } from '../../types';
import { vindNaamBotsingen } from '../../lib/planning';
import { ModalHeader } from '../ui';
import { Button } from '../primitives';
import { Field, Input, Select } from '../Field';
import { Modal, SluitKnop } from '../Modal';
import { Formulier } from '../Formulier';
import type { useVeldfouten, Veldfouten } from '../../lib/formulier';

type NieuweGebruiker = Record<'name' | 'role' | 'employeeId' | 'password' | 'phone' | 'email', string>;

export function GebruikerToevoegen({
  showAddModal, setShowAddModal, nieuwVuil, handleAddUser, nieuwFouten, newUser, users, setNewUser, nieuwF,
  isSubmittingUser,
}: {
  showAddModal: boolean;
  setShowAddModal: (open: boolean) => void;
  nieuwVuil: boolean;
  handleAddUser: () => Promise<void>;
  nieuwFouten: Veldfouten;
  newUser: NieuweGebruiker;
  users: User[];
  setNewUser: (user: NieuweGebruiker) => void;
  nieuwF: ReturnType<typeof useVeldfouten>;
  isSubmittingUser: boolean;
}) {
  return (
    <Modal open={showAddModal} onClose={() => setShowAddModal(false)} vuil={nieuwVuil} className="flex flex-col !p-0">
      <ModalHeader title="Nieuwe gebruiker" description="Voeg handmatig een medewerker toe." />
      <Formulier onVerstuur={handleAddUser} className="p-6 md:p-7 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Volledige naam"
            htmlFor="nieuw-naam"
            className="sm:col-span-2"
            error={nieuwFouten.name}
            hint={vindNaamBotsingen(newUser.name, users).length > 0 ? <span className="font-medium text-amber-700">Er bestaat al een account met deze naam, een tweede maakt de naam onkoppelbaar in de planning.</span> : undefined}
          >
            <Input id="nieuw-naam" type="text" autoComplete="name" required value={newUser.name} onChange={(e) => { setNewUser({ ...newUser, name: e.target.value }); nieuwF.wisVeld('name'); }} placeholder="bv. Jan Janssen" />
          </Field>
          <Field label="Rol" htmlFor="nieuw-rol" error={nieuwFouten.role}><Select id="nieuw-rol" value={newUser.role} onChange={(e) => { setNewUser({ ...newUser, role: e.target.value }); nieuwF.wisVeld('role'); }}>{ROLLEN.map((r) => <option key={r} value={r}>{ROL_LABELS[r]}</option>)}</Select></Field>
          <Field label="Personeelsnummer" htmlFor="nieuw-personeelsnr" error={nieuwFouten.employeeId}><Input id="nieuw-personeelsnr" invalid={!!nieuwFouten.employeeId} type="text" autoComplete="off" value={newUser.employeeId} onChange={(e) => { setNewUser({ ...newUser, employeeId: e.target.value }); nieuwF.wisVeld('employeeId'); }} placeholder="Optioneel" /></Field>
          <Field label="E-mailadres" htmlFor="nieuw-email" className="sm:col-span-2" error={nieuwFouten.email}><Input id="nieuw-email" invalid={!!nieuwFouten.email} type="email" autoComplete="email" inputMode="email" required value={newUser.email} onChange={(e) => { setNewUser({ ...newUser, email: e.target.value }); nieuwF.wisVeld('email'); }} placeholder="bv. jan@voorbeeld.be" /></Field>
          <Field label="Tijdelijk wachtwoord" htmlFor="nieuw-wachtwoord" error={nieuwFouten.password}><Input id="nieuw-wachtwoord" invalid={!!nieuwFouten.password} type="password" autoComplete="new-password" value={newUser.password} onChange={(e) => { setNewUser({ ...newUser, password: e.target.value }); nieuwF.wisVeld('password'); }} placeholder={`Minstens ${WACHTWOORD_MIN} tekens`} /></Field>
          <Field label="GSM-nummer" htmlFor="nieuw-gsm" error={nieuwFouten.phone}><Input id="nieuw-gsm" invalid={!!nieuwFouten.phone} type="tel" autoComplete="tel" inputMode="tel" value={newUser.phone} onChange={(e) => { setNewUser({ ...newUser, phone: e.target.value }); nieuwF.wisVeld('phone'); }} placeholder="Optioneel" /></Field>
        </div>
        <div className="flex gap-3 pt-2">
          <SluitKnop onClose={() => setShowAddModal(false)} variant="ghost" className="flex-1" disabled={isSubmittingUser}>Annuleren</SluitKnop>
          <Button type="submit" variant="primary" className="flex-1" bezig={isSubmittingUser}>Toevoegen</Button>
        </div>
      </Formulier>
    </Modal>
  );
}
