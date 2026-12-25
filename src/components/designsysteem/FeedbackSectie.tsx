import { VersheidRegel } from '../ui';
import { Button } from '../primitives';
import { Skeleton, SkeletonRow, SkeletonTile } from '../Skeleton';
import { notify } from '../../lib/ui';
import { Sectie, Rij } from './Bouwstenen';

export function FeedbackSectie() {
  return (
    <Sectie id="feedback" titel="Feedback" uitleg="Laadindicatoren, de laatste ververstijd en korte bevestigingen bij een actie.">
      <Rij label="Skeleton">
        <div className="w-full space-y-2"><SkeletonRow /><SkeletonRow /></div>
        <SkeletonTile className="w-40" />
        <Skeleton className="h-4 w-32" />
      </Rij>
      <Rij label="Versheid">
        <span className="rounded-lg bg-surface-muted px-2.5 py-1"><VersheidRegel laatstGeladen={Date.now()} verversen={false} online /></span>
        <span className="rounded-lg bg-surface-muted px-2.5 py-1"><VersheidRegel laatstGeladen={Date.now()} verversen online /></span>
        <span className="rounded-lg bg-surface-muted px-2.5 py-1"><VersheidRegel laatstGeladen={Date.now()} verversen={false} online={false} /></span>
      </Rij>
      <Rij label="Toast">
        <Button variant="secondary" size="sm" onClick={() => notify('Opgeslagen.', 'success')}>Succes</Button>
        <Button variant="secondary" size="sm" onClick={() => notify('Dat is niet gelukt. Probeer opnieuw.', 'error')}>Fout</Button>
        <Button variant="secondary" size="sm" onClick={() => notify('Even geduld, de import loopt.', 'info')}>Info</Button>
        <Button variant="secondary" size="sm" onClick={() => notify('Omleiding ‘Lijn 12 · Werken Stationsstraat’ verwijderd.', 'info', { action: { label: 'Ongedaan maken', run: () => notify('Omleiding hersteld.', 'success') }, opties: { ongedaan: true } })}>Ongedaan maken</Button>
      </Rij>
    </Sectie>
  );
}
