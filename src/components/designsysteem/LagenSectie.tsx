import { Chip } from '../primitives';
import { Tabel, TableShell, Td, Th } from '../TabelBasis';
import { Sectie, Rij, ELEVATIE, Z_LADDER } from './Bouwstenen';

export function LagenSectie() {
  return (
    <Sectie id="lagen" titel="Lagen" uitleg="Twee ladders: elevation (schaduw en rand per oppervlak, tokens --elev-0…4) en z (welke laag boven welke ligt, utilities z-sticky … z-skiplink). Nieuwe overlay = een trede uit deze tabel, geen eigen getal.">
      <Rij label="Elevation">
        {ELEVATIE.map(([klasse, uitleg]) => (
          <div key={klasse} className={`flex h-16 w-36 flex-col justify-center rounded-2xl bg-paper px-3 ring-1 ring-hairline ${klasse}`}>
            <span className="text-xs font-semibold text-slate-800">{klasse}</span>
            <span className="text-xs text-slate-500">{uitleg}</span>
          </div>
        ))}
      </Rij>
      <TableShell label="Z-ladder">
        <Tabel>
          <thead><tr><Th>Utility</Th><Th num>z</Th><Th>Voor</Th></tr></thead>
          <tbody>
            {Z_LADDER.map(([klasse, z, uitleg]) => (
              <tr key={klasse} className="border-t border-hairline-subtle"><Td><Chip>{klasse}</Chip></Td><Td num>{z}</Td><Td className="text-sm text-slate-600">{uitleg}</Td></tr>
            ))}
          </tbody>
        </Tabel>
      </TableShell>
    </Sectie>
  );
}
