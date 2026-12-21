import { tijdvakTekst, type GedeeldeCodedienst, type ImportDienstconflict } from '../../shared/importDienstconflict';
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
            {c.dubbeleSchoolritten?.map(rit => (
              <p key={rit.dienst}>Schoolrit {rit.dienst} staat in Excel bij {rit.kolommen.join(', ')}.</p>
            ))}
            <Ruilen ruilen={c.ruilen} />
          </li>
        ))}
      </ul>
      <ToonMeer getoond={lijst.getoond} totaal={lijst.totaal} volgende={lijst.volgende} onMeer={lijst.meer} />
      <p className="mt-1">Controleer de toewijzingen en de ruilen. Laad de verbeterde Excel opnieuw of kies een periode zonder conflict.</p>
    </section>
  );
}

function Ruilen({ ruilen }: Pick<ImportDienstconflict, 'ruilen'>) {
  return ruilen.map(r => (
    <p key={r.id + ':' + r.dienst}>Ruil van {r.dienst} · {r.van} → {r.naar}</p>
  ));
}

export function GedeeldeCodediensten({ diensten }: { diensten: GedeeldeCodedienst[] }) {
  const lijst = useToonMeer(diensten, { stap: 4 });
  return (
    <div className="text-sm text-amber-900">
      <p>Controleer wie deze opdrachten uitvoert. Deze melding houdt de import niet tegen.</p>
      <ul className="divide-y divide-amber-200">
        {lijst.zichtbaar.map(c => (
          <li key={JSON.stringify([c.date, c.dienst, c.kolommen])} className="py-2 break-words">
            <p className="font-semibold">{c.dienst} · {formatDatumDMJ(c.date)}</p>
            <p>In Excel bij {c.kolommen.join(', ')}.</p>
            <Ruilen ruilen={c.ruilen} />
          </li>
        ))}
      </ul>
      <ToonMeer getoond={lijst.getoond} totaal={lijst.totaal} volgende={lijst.volgende} onMeer={lijst.meer} />
    </div>
  );
}
