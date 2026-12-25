import { useState } from 'react';
import { wachtwoordResetSchema } from '../../../shared/schemas/user';
import type { User } from '../../types';
import { notify } from '../../lib/ui';
import { apiFetch } from '../../lib/api';
import { useVeldfouten } from '../../lib/formulier';
import { meldSchrijffout } from '../../lib/fouten';
import { type Inloggegevens } from './gebruikersTypes';

export function useNieuwWachtwoord(setCredentialsModal: (gegevens: Inloggegevens) => void) {
  const [confirmResetUser, setConfirmResetUser] = useState<User | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const resetF = useVeldfouten();
  const sluitReset = () => { setConfirmResetUser(null); setResetPasswordValue(''); resetF.wis(); };
  const handleResetPassword = async () => {
    if (!confirmResetUser || isResettingPassword) return;
    // Zelfde schema als de server (WACHTWOORD_MIN uit shared): te kort = fout bij het veld.
    const invoer = resetF.controleer(wachtwoordResetSchema, { userId: String(confirmResetUser.id), password: resetPasswordValue });
    if (!invoer) return;
    try {
      setIsResettingPassword(true);
      const response = await apiFetch('/api/admin/users/reset-password', {
        method: 'POST',
        body: JSON.stringify(invoer),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 400 && resetF.vanServer(data)) return;
      // Geen "Opnieuw proberen": de server dedupliceert een reset niet.
      if (!response.ok) return meldSchrijffout('Resetten', { status: response.status, message: data.details || data.error });
      notify(`Wachtwoord voor ${confirmResetUser.name} is bijgewerkt.`, 'success');
      setCredentialsModal({
        title: `Wachtwoord reset voor ${confirmResetUser.name}`,
        email: confirmResetUser.email || '',
        password: resetPasswordValue,
      });
      sluitReset();
    } catch (error: any) {
      // fetch kan ook gooien (offline) — zonder catch leek de reset gelukt
      // terwijl het wachtwoord nooit gezet was.
      meldSchrijffout('Resetten', error);
    } finally {
      setIsResettingPassword(false);
    }
  };

  return {
    setConfirmResetUser, confirmResetUser, sluitReset, handleResetPassword, resetF, resetPasswordValue,
    setResetPasswordValue, isResettingPassword,
  };
}
