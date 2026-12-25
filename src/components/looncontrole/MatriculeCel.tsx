import { bewaarMedewerker, type LoonMedewerkerRij } from '../../lib/loon';
import { useAutosaveCel } from '../../lib/autosave';
import { AutosaveFout, AutosaveTeken } from '../AutosaveStatus';
import { Input } from '../Field';

/**
 * Matricule met autosave (tranche 3A): bewaart bij het verlaten, toont
 * bezig/bewaard, en een mislukte of ongeldige waarde blijft staan met de
 * reden erbij (src/lib/autosave.ts). Leeg = geen matricule.
 */
export function MatriculeCel({ r, onBewaard }: { r: LoonMedewerkerRij; onBewaard: (m: { easypayNr: number | null; inExport: boolean }) => void }) {
  const cel = useAutosaveCel<string, Awaited<ReturnType<typeof bewaarMedewerker>>>({
    actie: `Matricule van ${r.naam} bewaren`,
    bewaar: (tekst) => bewaarMedewerker(r.userId, { easypayNr: tekst === '' ? null : Number(tekst), inExport: r.inExport }),
    opGelukt: onBewaard,
  });
  const foutId = `${r.userId}-matricule-fout`;
  return (
    <div className="inline-flex flex-col items-end">
      <div className="inline-flex items-center gap-1">
        <AutosaveTeken staat={cel.staat} />
        <Input
          aria-label={`Matricule van ${r.naam}`}
          inputMode="numeric"
          defaultValue={r.easypayNr ?? ''}
          invalid={cel.staat.status === 'fout'}
          aria-describedby={cel.staat.status === 'fout' ? foutId : undefined}
          className="w-24 px-2 py-1 text-right text-sm"
          onBlur={(e) => {
            const tekst = e.target.value.trim();
            if (tekst !== '' && !Number.isInteger(Number(tekst))) { cel.ongeldig(tekst, 'Een matricule bestaat alleen uit cijfers.'); return; }
            cel.verander(tekst, r.easypayNr == null ? '' : String(r.easypayNr), (a, b) => (a === '' ? null : Number(a)) === (b === '' ? null : Number(b)));
          }}
        />
      </div>
      <AutosaveFout staat={cel.staat} id={foutId} />
    </div>
  );
}
