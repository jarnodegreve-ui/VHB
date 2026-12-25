import { CalendarOff, Pause, Send, UserX } from 'lucide-react';
import { hoofdletter } from '../../lib/format';
import { ModalHeader } from '../ui';
import { Button } from '../primitives';
import { Field, Input } from '../Field';
import { Modal, SluitKnop } from '../Modal';
import { Formulier } from '../Formulier';
import { Callout } from '../Callout';
import { type useUitDienst } from './useUitDienst';

export function UitDienst({
  uitDienstUser, sluitUitDienst, uitDienstVuil, handleUitDienst, uitDienstToestellen, uitDienstToekomst,
  uitDienstReden, setUitDienstReden, isUitDienstBezig,
}: ReturnType<typeof useUitDienst>) {
  return (
    <Modal open={!!uitDienstUser} onClose={sluitUitDienst} vuil={uitDienstVuil} className="flex flex-col !p-0" ariaLabel="Uit dienst">
      {uitDienstUser && (
        <>
          <ModalHeader title="Uit dienst" description={`${uitDienstUser.name} gaat uit dienst. Dit gebeurt in één keer:`} />
          <Formulier onVerstuur={handleUitDienst} className="p-6 md:p-7 space-y-5">
            <ul className="space-y-2 text-sm text-slate-700">
              <li className="flex items-start gap-2.5"><Pause size={16} className="mt-0.5 shrink-0 text-slate-500" /><span>Account deactiveren, inloggen is niet meer mogelijk.</span></li>
              <li className="flex items-start gap-2.5">
                <UserX size={16} className="mt-0.5 shrink-0 text-slate-500" />
                <span>
                  {uitDienstToestellen === null
                    ? 'Toestellen tellen…'
                    : uitDienstToestellen === 0
                      ? 'Geen toestellen om in te trekken.'
                      : `${uitDienstToestellen} toestel${uitDienstToestellen === 1 ? '' : 'len'} intrekken.`}
                </span>
              </li>
              <li className="flex items-start gap-2.5"><Send size={16} className="mt-0.5 shrink-0 text-slate-500" /><span>Pushmeldingen stoppen.</span></li>
              <li className="flex items-start gap-2.5"><CalendarOff size={16} className="mt-0.5 shrink-0 text-slate-500" /><span>De agenda-koppeling vervalt.</span></li>
            </ul>
            {uitDienstToekomst && <Callout tone="warning" compact>{hoofdletter(uitDienstToekomst)}</Callout>}
            <Field label="Reden (optioneel)" htmlFor="uitdienst-reden" hint="Komt in het activiteitenlogboek.">
              <Input id="uitdienst-reden" value={uitDienstReden} onChange={(e) => setUitDienstReden(e.target.value)} placeholder="Bv. einde contract" maxLength={200} />
            </Field>
            <p className="text-micro text-slate-500">Terugdraaien kan via “Gebruiker activeren”; toestellen keur je daarna opnieuw goed.</p>
            <div className="flex gap-3 pt-1">
              <SluitKnop onClose={sluitUitDienst} variant="ghost" className="flex-1" disabled={isUitDienstBezig}>Annuleren</SluitKnop>
              <Button type="submit" variant="primary" className="flex-1" bezig={isUitDienstBezig}>Uit dienst zetten</Button>
            </div>
          </Formulier>
        </>
      )}
    </Modal>
  );
}
