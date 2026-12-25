import { WACHTWOORD_MIN } from '../../lib/wachtwoord';
import { ModalHeader } from '../ui';
import { Button } from '../primitives';
import { Field, Input } from '../Field';
import { Modal, SluitKnop } from '../Modal';
import { Formulier } from '../Formulier';
import { type useNieuwWachtwoord } from './useNieuwWachtwoord';

export function NieuwWachtwoord({
  confirmResetUser, sluitReset, handleResetPassword, resetF, resetPasswordValue, setResetPasswordValue,
  isResettingPassword,
}: ReturnType<typeof useNieuwWachtwoord>) {
  return (
    <Modal open={!!confirmResetUser} onClose={sluitReset} className="flex flex-col !p-0">
      {confirmResetUser && (
        <>
          <ModalHeader title="Wachtwoord resetten" description={`Stel een nieuw tijdelijk wachtwoord in voor ${confirmResetUser.name}.`} />
          <Formulier onVerstuur={handleResetPassword} className="p-6 md:p-7 space-y-4">
            <Field label="Tijdelijk wachtwoord" htmlFor="reset-wachtwoord" hint="De gebruiker logt daarna in met dit nieuwe wachtwoord." error={resetF.fouten.password}>
              <Input id="reset-wachtwoord" type="password" autoComplete="new-password" value={resetPasswordValue} onChange={(e) => { setResetPasswordValue(e.target.value); resetF.wisVeld('password'); }} placeholder={`Minstens ${WACHTWOORD_MIN} tekens`} autoFocus />
            </Field>
            <div className="flex gap-3 pt-2"><SluitKnop onClose={sluitReset} variant="ghost" className="flex-1" disabled={isResettingPassword}>Annuleren</SluitKnop><Button type="submit" variant="primary" className="flex-1" bezig={isResettingPassword}>Resetten</Button></div>
          </Formulier>
        </>
      )}
    </Modal>
  );
}
