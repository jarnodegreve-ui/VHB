import { ArrowLeftRight, Phone } from 'lucide-react';
import { Button } from '../primitives';
import { navigeer } from '../../app/router';

/**
 * Uitweg bij een verlof-conflict (punt 15): "bel de planner" stond er als
 * zin zonder knop. Nu een belknop naar het planningsnummer (de eerste planner,
 * anders beheerder, met een nummer in de contacten) of, zonder nummer, de
 * weg naar Contacten, plus de dienstruil zodat een collega de dienst kan
 * overnemen.
 */
export function ConflictUitweg({ planningTel, onRuil }: { planningTel?: string; onRuil: () => void }) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {planningTel ? (
        <Button variant="secondary" size="sm" icon={<Phone size={14} />} onClick={() => { window.location.href = planningTel; }}>
          Bel de planning
        </Button>
      ) : (
        <Button variant="secondary" size="sm" icon={<Phone size={14} />} onClick={() => navigeer('contacten')}>
          Contacten
        </Button>
      )}
      <Button variant="ghost" size="sm" icon={<ArrowLeftRight size={14} />} onClick={onRuil}>
        Open dienstruil
      </Button>
    </div>
  );
}
