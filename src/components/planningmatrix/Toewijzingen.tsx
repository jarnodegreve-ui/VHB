import { Plus } from 'lucide-react';
import { celBadgeTone } from '../../lib/planningKind';
import { Chip, IconButton } from '../primitives';
import { StickyThead } from '../Table';
import { TableShell, Td, Th, Tabel } from '../TabelBasis';
import type { ResolvedPlanningAssignment } from '../../lib/planning';
import { dagKort, type MatrixActies, type MatrixRij } from './matrixControle';

/** Badge-tone per assignment-soort (presentatie van de matrixcodes). */
// Gedeelde kleurentaal met de Maandplanning (src/lib/planningKind.ts) —
// voorheen hadden beide views een tegenstrijdige legende.

/* Toewijzingen van de gekozen dag. Tabel vanaf md (vier korte
    kolommen, past in de kaart: `past`, dus de kop plakt onder de
    topbar bij een lange dag), op de telefoon een lijst met
    dezelfde gegevens én dezelfde actie (onbekende code toevoegen). */
export function tekenToewijzingen({ selectedRow, filteredAssignments, savePlanningCodes, openNieuweCode }: Pick<MatrixActies, 'savePlanningCodes' | 'openNieuweCode'> & {
  selectedRow: MatrixRij;
  filteredAssignments: ResolvedPlanningAssignment[];
}) {
  return (
    <TableShell className="mt-5" past label={`Toewijzingen op ${dagKort(selectedRow.source_date)}`}>
      <div className="hidden md:block">
        <Tabel>
          <StickyThead>
            <tr>
              <Th>Chauffeur</Th>
              <Th>Code</Th>
              <Th>Interpretatie</Th>
              <Th>Uren / status</Th>
            </tr>
          </StickyThead>
          <tbody>
            {filteredAssignments.map((assignment) => (
              <tr key={assignment.driver} className="border-b border-hairline-subtle last:border-b-0 transition-colors hover:bg-surface-soft-hover">
                <Th scope="row" className="py-3 text-sm font-semibold text-slate-800 whitespace-normal">{assignment.driver}</Th>
                <Td nowrap>
                  <span className="inline-flex items-center gap-0.5">
                    <Chip tone={celBadgeTone(assignment)} className="uppercase">
                      {assignment.code}
                    </Chip>
                    {assignment.kind === 'unknown' && savePlanningCodes && (
                      <IconButton label={`Voeg ${assignment.code} toe als planningscode`} variant="ghost" size="sm" onClick={() => openNieuweCode(assignment.code)}>
                        <Plus size={14} />
                      </IconButton>
                    )}
                  </span>
                </Td>
                <Td className="font-semibold text-slate-800">{assignment.label}</Td>
                <Td className="text-slate-500">{assignment.details}</Td>
              </tr>
            ))}
          </tbody>
        </Tabel>
      </div>

      <ul className="divide-y divide-hairline-subtle md:hidden">
        {filteredAssignments.map((assignment) => (
          <li key={assignment.driver} className="px-4 py-3">
            <p className="text-sm font-semibold text-slate-800">{assignment.driver}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-0.5">
                <Chip tone={celBadgeTone(assignment)} className="uppercase">
                  {assignment.code}
                </Chip>
                {/* Zelfde actie als in de tabel (was er op de telefoon niet). */}
                {assignment.kind === 'unknown' && savePlanningCodes && (
                  <IconButton label={`Voeg ${assignment.code} toe als planningscode`} variant="ghost" size="sm" onClick={() => openNieuweCode(assignment.code)}>
                    <Plus size={14} />
                  </IconButton>
                )}
              </span>
              <span className="text-xs font-semibold text-slate-500">{assignment.label}</span>
            </div>
            {assignment.details ? <p className="mt-1.5 text-body-sm text-slate-500">{assignment.details}</p> : null}
          </li>
        ))}
      </ul>
    </TableShell>
  );
}
