import { tijdvakTekst, type ImportDienstconflict } from '../../shared/importDienstconflict';
import { formatDatumDMJ } from '../lib/format';
import { ToonMeer, useToonMeer } from './ToonMeer';

/** Houd de periodekeuze bereikbaar, ook bij een bestand met veel conflicten. */
export function ImportDienstconflicten({ conflicten }: { conflicten: ImportDienstconflict[] }) {
  const lijst = useToonMeer(conflicten, { stap: 4 });
  return (
    <section aria-label="Dubbele diensten" className="mt-2 text-sm text-red-900">
      <ul className="divide-y divide-red-200">
        {lijst.zichtbaar.map(c => (
          <li key={c.date + ':' + c.driverId} className="py-2 break-words">
            <p className="font-semibold">{c.driverName} · {formatDatumDMJ(c.date)}</p>
            {c.diensten.length > 1 && <p>Dienstnummers {c.diensten.join(', ')}</p>}
            {c.dubbeleTijdvakken?.map(vak => (
              <p key={tijdvakTekst(vak)}>Twee keer {tijdvakTekst(vak)}</p>
            ))}
            {c.ruilen.map(r => (
              <p key={r.id + ':' + r.dienst}>Ruil van {r.dienst} · {r.van} → {r.naar}</p>
            ))}
          </li>
        ))}
      </ul>
      <ToonMeer getoond={lijst.getoond} totaal={lijst.totaal} volgende={lijst.volgende} onMeer={lijst.meer} />
      <p className="mt-1">Controleer de toewijzingen en de ruilen. Laad de verbeterde Excel opnieuw of kies een periode zonder conflict.</p>
    </section>
  );
}
