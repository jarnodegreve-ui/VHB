import { Fragment } from 'react';
import { cn } from '../../lib/ui';
import { Badge, MicroLabel } from '../primitives';
import { Td, Th } from '../TabelBasis';
import { InklapSectie } from './InklapSectie';
import type { OpenImportVoorbeeld } from './matrixVoorbeeld';

/** Onderaan het venster: onbekende codes en namen, diensten zonder uren, en de telling per chauffeur. */
export function ImportCodesEnChauffeurs({ matrixPreview }: Pick<OpenImportVoorbeeld, 'matrixPreview'>) {
  return (
    <>
      {/* Kleur volgt de zwaarste inhoud: rood alleen bij onbekende
          codes; alleen niet-gematchte chauffeurs = amber (zoals hun
          eigen kaart) — rode kop om amber inhoud gaf een gemengd
          signaal op precies het scherm waar rood "geblokkeerd" is. */}
      <InklapSectie
        title="Codes en chauffeurs"
        aantal={matrixPreview.unknownCodes.length + matrixPreview.unmatchedDrivers.length}
        tone={matrixPreview.unknownCodes.length > 0 ? 'red' : matrixPreview.unmatchedDrivers.length > 0 ? 'amber' : 'slate'}
        defaultOpen={matrixPreview.unknownCodes.length > 0 || matrixPreview.unmatchedDrivers.length > 0}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl bg-surface-white ring-1 ring-hairline p-4">
            <div className="flex items-center justify-between gap-3">
              <MicroLabel className={matrixPreview.unknownCodes.length > 0 ? 'text-red-700' : 'text-slate-500'}>Onbekende codes</MicroLabel>
              <Badge tone={matrixPreview.unknownCodes.length > 0 ? 'red' : 'emerald'} stil={matrixPreview.unknownCodes.length === 0} className="tabular-nums">{matrixPreview.unknownCodes.length}</Badge>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {matrixPreview.unknownCodes.length > 0 ? matrixPreview.unknownCodes.map((code) => (
                <Fragment key={code}><Badge tone="red">{code}</Badge></Fragment>
              )) : (
                <span className="text-sm text-slate-500">Geen onbekende codes.</span>
              )}
            </div>
          </div>

          <div className="rounded-2xl bg-surface-white ring-1 ring-hairline p-4">
            <div className="flex items-center justify-between gap-3">
              <MicroLabel className={matrixPreview.unmatchedDrivers.length > 0 ? 'text-amber-700' : 'text-slate-500'}>Niet-gematchte chauffeurs</MicroLabel>
              <Badge tone={matrixPreview.unmatchedDrivers.length > 0 ? 'amber' : 'emerald'} stil={matrixPreview.unmatchedDrivers.length === 0} className="tabular-nums">{matrixPreview.unmatchedDrivers.length}</Badge>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {matrixPreview.unmatchedDrivers.length > 0 ? matrixPreview.unmatchedDrivers.map((driver) => (
                <Fragment key={driver}><Badge tone="amber">{driver}</Badge></Fragment>
              )) : (
                <span className="text-sm font-medium text-slate-500">Alle chauffeurs werden herkend.</span>
              )}
            </div>
          </div>
        </div>
      </InklapSectie>

      {matrixPreview.servicesWithoutSegments.length > 0 && (
        <InklapSectie title="Services zonder geldige uren" aantal={matrixPreview.servicesWithoutSegments.length} tone="amber" defaultOpen>
          <p className="text-sm font-medium text-amber-900">
            Voor deze nummers ontbreken geldige uren. Er komen geen tijdregels in het rooster. Vul de uren aan in het Dienstoverzicht en controleer de ruilen van deze diensten.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {matrixPreview.servicesWithoutSegments.map((code) => (
              <Fragment key={code}><Badge tone="amber">{code}</Badge></Fragment>
            ))}
          </div>
        </InklapSectie>
      )}

      {matrixPreview.perDriver.length > 0 && (
        <InklapSectie title="Per chauffeur" aantal={matrixPreview.perDriver.length} tone="slate">
          <p className="text-xs font-medium text-slate-500">
            De kolom Codes telt onder meer afwezigheden, schoolritten, bureau en garage in de Excel. Shifts telt de roosterregels na de ruilen. Geen uren wijst op ontbrekende tijden in het dienstoverzicht.
          </p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr>
                  <Th className="px-2 py-2 pr-3">Chauffeur</Th>
                  <Th className="px-2 py-2 text-right">Dagen</Th>
                  <Th className="px-2 py-2 text-right">Diensten</Th>
                  <Th className="px-2 py-2 text-right">Shifts</Th>
                  <Th className="px-2 py-2 text-right">Codes</Th>
                  <Th className="px-2 py-2 pl-2 text-right">Geen uren</Th>
                </tr>
              </thead>
              <tbody>
                {matrixPreview.perDriver.map((d) => {
                  const hasWarn = d.servicesWithoutSegments > 0;
                  const noShifts = d.servicesMatched > 0 && d.shiftsGenerated === 0;
                  return (
                    <tr
                      key={d.driverId}
                      className={cn(
                        'border-t border-hairline-subtle transition-colors hover:bg-surface-soft-hover',
                        hasWarn || noShifts ? 'text-amber-900' : 'text-slate-700'
                      )}
                    >
                      <Td className="px-2 py-2 pr-3 text-xs font-semibold text-inherit">{d.driverName}</Td>
                      <Td className="px-2 py-2 text-right text-xs tabular-nums text-inherit">{d.daysWithCode}</Td>
                      <Td className="px-2 py-2 text-right text-xs tabular-nums text-inherit">{d.servicesMatched}</Td>
                      <Td className={cn('px-2 py-2 text-right text-xs tabular-nums font-semibold text-inherit', noShifts && 'text-amber-700')}>
                        {d.shiftsGenerated}
                      </Td>
                      <Td className="px-2 py-2 text-right text-xs tabular-nums text-slate-500">{d.absences}</Td>
                      <Td className={cn('px-2 py-2 pl-2 text-right text-xs tabular-nums', hasWarn ? 'font-semibold text-amber-700' : 'text-slate-300')}>
                        {d.servicesWithoutSegments || '—'}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </InklapSectie>
      )}
    </>
  );
}
