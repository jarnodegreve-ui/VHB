import { useRef } from 'react';
import { Camera } from 'lucide-react';
import { cn } from '../lib/ui';
import { Field } from './Field';
import { Button } from './primitives';

/**
 * Het fotoveld in *Defect melden*: nemen of kiezen, bekijken, weghalen. Een
 * gewone bestandskiezer: de telefoon vraagt zelf of het de camera of de
 * bibliotheek wordt. `onOpen` loopt vlak vóór die keuze, zodat het venster de
 * tekst nog kan bewaren.
 *
 * De kiezer zelf blijft altijd staan (met en zonder foto, ook tijdens het
 * verkleinen): zo verliest een toetsenbord of schermlezer zijn plaats niet.
 */
export function FotoVeld({ url, bezig, fout, onOpen, onKies, onWeg }: {
  url: string | null;
  bezig: boolean;
  fout?: string;
  onOpen: () => void;
  onKies: (bestand: File) => void;
  onWeg: () => void;
}) {
  const kiezer = useRef<HTMLInputElement>(null);
  const knop = cn(
    'ios-pressable control-button-soft group-has-[input:focus-visible]/foto:focus-ring inline-flex min-h-11 items-center justify-center gap-2 rounded-xl font-semibold text-slate-700',
    bezig ? 'opacity-60' : 'cursor-pointer',
  );
  return (
    <Field label="Foto" error={fout} hint={url ? undefined : 'Hoeft niet. Alleen de schade, liever geen mensen in beeld.'}>
      {({ id, describedBy, invalid }) => (
        <div className={cn('group/foto relative', url && 'flex flex-wrap items-center gap-3 rounded-2xl border border-hairline p-2')}>
          <input
            ref={kiezer}
            id={id}
            type="file"
            accept="image/*"
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            aria-disabled={bezig || undefined}
            className="sr-only"
            onClick={(e) => { if (bezig) e.preventDefault(); else onOpen(); }}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f && !bezig) onKies(f); }}
          />
          {url ? (
            <>
              <img src={url} alt="De gekozen foto" className="h-16 w-16 shrink-0 rounded-xl object-cover ring-1 ring-hairline" />
              <div className="min-w-0 flex-1 basis-40">
                <p className="mb-1 text-body-sm font-semibold text-slate-800">Gaat mee met je melding</p>
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor={id} className={cn(knop, 'px-3 text-xs sm:pointer-fine:min-h-8')}>{bezig ? 'Bezig…' : 'Andere foto'}</label>
                  <Button variant="ghost" size="sm" disabled={bezig} onClick={() => { onWeg(); kiezer.current?.focus({ preventScroll: true }); }}>Weghalen</Button>
                </div>
              </div>
            </>
          ) : (
            <label htmlFor={id} className={cn(knop, 'w-full px-4 py-2.5 text-sm')}>
              <Camera size={16} aria-hidden="true" />{bezig ? 'Bezig…' : 'Foto toevoegen'}
            </label>
          )}
        </div>
      )}
    </Field>
  );
}
