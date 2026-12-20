import type { ImportCodeWijziging } from '../../shared/importCodeWijziging';
import { formatDatumDMJ } from '../lib/format';
import { Card } from './Card';
import { MicroLabel } from './primitives';
import { ToonMeer, useToonMeer } from './ToonMeer';

const isNaam = (s: unknown): s is string => typeof s === 'string' && !!s.trim();
const namen = (v: unknown): v is string[] => Array.isArray(v) && v.every(isNaam);

/** Een ontbrekend of onvolledig antwoord is geen lege vergelijking. */
export function leesCodeWijzigingen(data: unknown, van: string, tot: string): ImportCodeWijziging[] | null {
  if (!Array.isArray(data)) return null;
  for (const rij of data) {
    if (!isNaam(rij?.dag) || !/^\d{4}-\d{2}-\d{2}$/.test(rij.dag) || rij.dag < van || rij.dag > tot
      || !isNaam(rij.code) || !namen(rij.nu) || !namen(rij.straks) || !(rij.nu.length || rij.straks.length)) return null;
  }
  return data;
}

export function ImportCodeWijzigingen({ wijzigingen }: { wijzigingen: ImportCodeWijziging[] | null }) {
  const lijst = useToonMeer(wijzigingen ?? [], { stap: 6 });
  return (
    <section aria-label="Codediensten">
      <Card>
        <MicroLabel>Codediensten</MicroLabel>
        {wijzigingen === null ? (
          <p role="status" className="mt-2 text-body-sm text-slate-600">De codediensten konden niet vergeleken worden. Controleer de verdeling op het maandbord en in de Excel.</p>
        ) : !wijzigingen.length ? (
          <p role="status" className="mt-2 text-body-sm text-slate-700">Geen wijzigingen in de codediensten.</p>
        ) : (
          <>
            <p className="mt-2 text-body-sm text-slate-600">Alle chauffeurs per gewijzigde code, na de goedgekeurde ruilen. Ook bij ziekte of verlof blijft de toewijzing hier staan.</p>
            <ul className="mt-2 divide-y divide-hairline-subtle">
              {lijst.zichtbaar.map(({ dag, code, nu, straks }) => (
                <li key={dag + '/' + code} className="py-3 text-body-sm text-slate-900">
                  <p className="break-words font-semibold">
                    {formatDatumDMJ(dag)} · {code} · {!nu.length ? 'Toegevoegd' : !straks.length ? 'Verwijderd' : 'Verdeling gewijzigd'}
                  </p>
                  <dl className="mt-1 grid grid-cols-2 gap-3">
                    <div className="min-w-0">
                      <dt className="text-slate-500">Nu</dt>
                      <dd className="break-words">{nu.join(', ') || 'Niemand'}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-slate-500">Na import</dt>
                      <dd className="break-words font-medium">{straks.join(', ') || 'Niemand'}</dd>
                    </div>
                  </dl>
                </li>
              ))}
            </ul>
            <ToonMeer getoond={lijst.getoond} totaal={lijst.totaal} volgende={lijst.volgende} onMeer={lijst.meer} />
          </>
        )}
      </Card>
    </section>
  );
}
