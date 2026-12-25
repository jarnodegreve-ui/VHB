import { useState } from 'react';
import type { User } from '../../types';
import { notify } from '../../lib/ui';
import { voegRijToe, type DagPrestatie } from '../../lib/loon';
import { useVuil } from '../../lib/formulier';
import { meldSchrijffout } from '../../lib/fouten';
import { Modal, SluitKnop } from '../Modal';
import { Formulier } from '../Formulier';
import { CardHeader } from '../Card';
import { Field, Select } from '../Field';
import { Button } from '../primitives';

/** Een rij erbij op deze dag, voor een chauffeur naar keuze. */
export function RijToevoegenModal({ datum, users, onClose, onKlaar }: { datum: string; users: User[]; onClose: () => void; onKlaar: (p: DagPrestatie) => void }) {
  const [userId, setUserId] = useState('');
  const [bezig, setBezig] = useState(false);
  const { vuil } = useVuil(userId);
  const doe = async () => {
    if (!userId || bezig) return;
    setBezig(true);
    // Geen "Opnieuw proberen": een rij toevoegen maakt iets aan.
    try { onKlaar(await voegRijToe(datum, userId, null)); notify('Rij toegevoegd.', 'success'); }
    catch (err) { meldSchrijffout('Toevoegen', err); }
    finally { setBezig(false); }
  };
  return (
    <Modal open onClose={onClose} vuil={vuil} maxWidth="sm" ariaLabel="Rij toevoegen">
      <Formulier onVerstuur={doe} noValidate className="p-6">
        <CardHeader title="Rij toevoegen" description="Een tweede rij voor iemand die twee codes op één dag heeft, of een chauffeur die niet in de planning stond." />
        <div className="mt-4">
          <Field label="Chauffeur" required><Select value={userId} onChange={(e) => setUserId(e.target.value)}><option value="">Kies een chauffeur</option>{[...users].sort((a, b) => a.name.localeCompare(b.name, 'nl')).map((u) => <option key={u.id} value={String(u.id)}>{u.name}</option>)}</Select></Field>
        </div>
        <div className="mt-5 flex gap-3">
          <SluitKnop onClose={onClose} variant="ghost" className="flex-1" disabled={bezig}>Annuleren</SluitKnop>
          <Button type="submit" variant="primary" className="flex-1" bezig={bezig} disabled={!userId}>Toevoegen</Button>
        </div>
      </Formulier>
    </Modal>
  );
}
