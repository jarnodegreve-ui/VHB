import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { notify } from '../../lib/ui';
import { formatDayLong } from '../../lib/format';
import { heropenDag, LoonFout } from '../../lib/loon';
import { useVeldfouten, useVuil } from '../../lib/formulier';
import { meldSchrijffout } from '../../lib/fouten';
import { Modal, SluitKnop } from '../Modal';
import { Formulier } from '../Formulier';
import { CardHeader } from '../Card';
import { Field, Textarea } from '../Field';
import { Button } from '../primitives';

/** Een afgesloten dag opnieuw openzetten. Daar hoort altijd een reden bij. */
export function HeropenModal({ datum, onClose, onKlaar }: { datum: string; onClose: () => void; onKlaar: (dag: Awaited<ReturnType<typeof heropenDag>>) => void }) {
  const [reden, setReden] = useState('');
  const fouten = useVeldfouten();
  const [bezig, setBezig] = useState(false);
  const { vuil } = useVuil(reden);
  const doe = async () => {
    if (bezig) return;
    fouten.wis();
    setBezig(true);
    try { onKlaar(await heropenDag(datum, reden.trim())); notify('Dag heropend.', 'success'); }
    catch (err) {
      // De reden-fout bij het veld; de rest één toast met vervolgstap.
      if (err instanceof LoonFout && err.veldfouten?.reden) fouten.zet({ reden: err.veldfouten.reden });
      else meldSchrijffout('Heropenen', err);
    }
    finally { setBezig(false); }
  };
  return (
    <Modal open onClose={onClose} vuil={vuil} maxWidth="sm" ariaLabel="Dag heropenen">
      <Formulier onVerstuur={doe} noValidate className="p-6">
        <CardHeader title={`${formatDayLong(datum)} heropenen`} description="Geef een reden; die komt in het activiteitenlog." />
        <div className="mt-4"><Field label="Reden" required error={fouten.fouten.reden}><Textarea value={reden} rows={3} onChange={(e) => { setReden(e.target.value); fouten.wisVeld('reden'); }} /></Field></div>
        <div className="mt-5 flex gap-3">
          <SluitKnop onClose={onClose} variant="ghost" className="flex-1" disabled={bezig}>Annuleren</SluitKnop>
          <Button type="submit" variant="primary" className="flex-1" icon={<RotateCcw size={16} />} bezig={bezig}>Heropenen</Button>
        </div>
      </Formulier>
    </Modal>
  );
}
