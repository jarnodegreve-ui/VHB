import type { ReactNode } from 'react';
import type { SwapRequest, User } from '../../types';
import type { ToonMeerMetArchief } from '../../lib/archief';
import { Card } from '../Card';
import { Select } from '../Field';
import { MicroLabel } from '../primitives';
import { ToonMeer } from '../ToonMeer';

type Props = {
  afgehandeld: ToonMeerMetArchief<SwapRequest>;
  personen: Pick<User, 'id' | 'name'>[];
  persoon: string;
  onPersoon: (id: string) => void;
  children: ReactNode;
};

export function AfgehandeldeRuilen({ afgehandeld, personen, persoon, onPersoon, children }: Props) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <MicroLabel className="ml-1">Afgehandeld</MicroLabel>
        <Select aria-label="Afgehandeld van" value={persoon} onChange={(e) => onPersoon(e.target.value)} className="w-auto min-w-0 px-2.5 py-1.5 text-xs">
          <option value="">Iedereen</option>
          {personen.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </Select>
      </div>
      {afgehandeld.getoond === 0 ? (
        // Een laadfout is nooit "geen wissels": de knop vraagt opnieuw.
        afgehandeld.leeg === 'fout' ? (
          <ToonMeer los woord="oudere" getoond={0} totaal={null} volgende={afgehandeld.volgende} onMeer={afgehandeld.meer} bezig={afgehandeld.bezig} fout />
        ) : (
          <p className="px-1 text-body-sm text-slate-500">{afgehandeld.leeg === 'laden' ? 'Laden…' : 'Geen afgehandelde wissels voor deze persoon.'}</p>
        )
      ) : (
        <Card padding="none" className="divide-y divide-hairline-subtle">
          {children}
          <ToonMeer woord="oudere" getoond={afgehandeld.getoond} totaal={afgehandeld.totaal} volgende={afgehandeld.volgende} onMeer={afgehandeld.meer} bezig={afgehandeld.bezig} fout={afgehandeld.fout} />
        </Card>
      )}
    </div>
  );
}
