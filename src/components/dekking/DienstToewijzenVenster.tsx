import { UserCheck, UserX } from 'lucide-react';
import { isUitDienstReden } from '../../../shared/coverageGaps';
import { kandidaatMeta, segmentenLabel } from '../../lib/advisor';
import { formatShortDay as dayLabel } from '../../lib/format';
import { BrandSpinner } from '../BrandSpinner';
import { Card } from '../Card';
import { Modal } from '../Modal';
import { Badge, Button, MicroLabel } from '../primitives';
import { ConfirmationModal, ModalHeader } from '../ui';
import type { useDienstToewijzen } from './useDienstToewijzen';

/** Het venster met de kandidaten voor één openstaande dienst, en de bevestiging vóór het toewijzen. */
export function DienstToewijzenVenster({ pick, setPick, advies, adviesError, assignBusy, assignConfirm, setAssignConfirm, pickLoading, wijsToe, over, waarom }: ReturnType<typeof useDienstToewijzen>) {
  return (
    <>
      {/* Advies voor het gekozen gat: wie is vrij én bij wie past de dienst? */}
      <Modal open={!!pick} onClose={() => setPick(null)} maxWidth="sm" className="flex max-h-overlay flex-col !overflow-hidden !p-0">
        {pick && (
          <>
          <ModalHeader
            eyebrow={`Kandidaten voor dienst ${pick.code}`}
            title={dayLabel(pick.date).replace(/^./, (c) => c.toUpperCase())}
            description={advies && advies.segmenten.length > 0 ? <span className="tabular-nums">{segmentenLabel(advies.segmenten)}</span> : undefined}
            onClose={() => setPick(null)}
          />
          <div className="flex-1 overflow-y-auto overscroll-contain p-6">
            {waarom && <p className="text-xs font-semibold text-amber-800">{waarom}</p>}
            {pickLoading ? (
              <div className="mt-5 flex items-center gap-3 text-slate-500">
                <BrandSpinner size={16} />
                <span className="text-sm font-bold">Advies berekenen…</span>
              </div>
            ) : adviesError ? (
              <p className="mt-5 text-sm font-semibold text-red-700">{adviesError}</p>
            ) : !advies || advies.kandidaten.length === 0 ? (
              <p className="mt-5 text-sm text-slate-500">Niemand is vrij op deze dag (geen dienst én geen verlof).</p>
            ) : (() => {
              const passend = advies.kandidaten.filter((k) => k.past);
              const nietPassend = advies.kandidaten.filter((k) => !k.past);
              return (
                <div className="mt-4 space-y-4">
                  {/* De collega-zin: zelfde feiten als de lijst, maar dan zoals
                      je ze tegen elkaar zegt — server-side opgebouwd. */}
                  <Card tone="accent" padding="none" className="px-4 py-3">
                    <MicroLabel className="text-oker-700">Advies</MicroLabel>
                    <p className="mt-1 text-sm font-semibold leading-snug text-slate-800">{advies.samenvatting}</p>
                  </Card>

                  {advies.tijdenOnbekend && (
                    <p className="text-xs font-semibold text-amber-800">
                      Dienst {pick.code} heeft geen tijden in het dienstoverzicht, de rustcheck kon niet, alleen de 6-dagenregel is toegepast.
                    </p>
                  )}

                  {passend.length > 0 ? (
                    <div>
                      <MicroLabel className="tabular-nums">Voorstel, {passend.length} passend</MicroLabel>
                      {/* Neutrale rijen met een groen icoon: een passende kandidaat is
                          informatie, het advies-label draagt de nadruk. */}
                      <div className="mt-2 flex flex-col gap-1.5">
                        {passend.map((k, i) => (
                          <div key={k.id} className="flex min-h-11 items-center gap-2 rounded-xl bg-surface-row ring-1 ring-hairline px-3 py-2">
                            <UserCheck size={16} className="text-emerald-700 shrink-0" />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="min-w-0 truncate text-sm font-bold text-slate-800">{k.name}</span>
                                {i === 0 && <Badge tone="oker" className="shrink-0">Advies</Badge>}
                              </div>
                              <p className="truncate text-xs font-medium text-slate-500 tabular-nums">{kandidaatMeta(k)}</p>
                            </div>
                            {!waarom && (
                              <Button
                                variant="secondary"
                                size="sm"
                                className="shrink-0"
                                disabled={!!assignBusy}
                                onClick={() => setAssignConfirm({ id: k.id, name: k.name, redenen: [] })}
                              >
                                {assignBusy === k.id ? 'Bezig…' : over ? 'Zet over' : 'Wijs toe'}
                              </Button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm font-medium text-slate-500">
                      Niemand bij wie deze dienst zonder meer past, hieronder wie wél vrij is, met wat er wringt.
                    </p>
                  )}

                  {/* Ruil in één stap — alleen berekend als niemand direct past.
                      Bewust advies-zonder-knop: de planner voert de ruil zelf
                      uit (Maandplanning) en wijst daarna het gat toe. */}
                  {passend.length === 0 && advies.kettingen.length > 0 && (
                    <div>
                      <MicroLabel className="text-oker-700 tabular-nums">Via een ruil, {advies.kettingen.length} {advies.kettingen.length === 1 ? 'optie' : 'opties'}</MicroLabel>
                      <div className="mt-2 flex flex-col gap-1.5">
                        {advies.kettingen.map((k) => (
                          <div key={`${k.vanId}-${k.naarId}`} className="rounded-xl bg-surface-field ring-1 ring-hairline px-3 py-2.5 text-sm font-medium text-slate-700">
                            <span className="font-bold">{k.naarNaam}</span> neemt dienst <span className="font-bold tabular-nums">{k.viaCode}</span> <span className="text-slate-500 tabular-nums">({k.viaTijden})</span> over van <span className="font-bold">{k.vanNaam}</span>, dan kan {k.vanNaam} dienst <span className="font-bold tabular-nums">{pick.code}</span> rijden. Beide schakels voldoen aan alle regels.
                          </div>
                        ))}
                      </div>
                      <p className="mt-1.5 text-xs font-medium text-slate-500">Uitvoeren: zet de dienst over via de cel in de Maandplanning en wijs daarna dienst {pick.code} hier toe.</p>
                    </div>
                  )}

                  {nietPassend.length > 0 && (
                    <div>
                      <MicroLabel className="text-rose-700 tabular-nums">Vrij, maar past niet, {nietPassend.length}</MicroLabel>
                      <div className="mt-2 flex flex-col gap-1.5">
                        {nietPassend.map((k) => (
                          <div key={k.id} className="flex min-h-11 items-center gap-2 rounded-xl bg-rose-50/60 ring-1 ring-rose-100 px-3 py-2">
                            <UserX size={16} className="text-rose-500 shrink-0" />
                            <div className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-bold text-slate-800">{k.name}</span>
                              <p className="text-xs font-medium text-rose-700">{k.redenen.join(' · ')}</p>
                            </div>
                            {!waarom && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="shrink-0"
                                disabled={!!assignBusy}
                                onClick={() => setAssignConfirm({ id: k.id, name: k.name, redenen: k.redenen })}
                              >
                                {assignBusy === k.id ? 'Bezig…' : over ? 'Toch overzetten' : 'Toch toewijzen'}
                              </Button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <p className="text-xs font-medium text-slate-500">
                    Passend = die dag vrij, minstens {advies.minRustUren}u rust t.o.v. de aansluitende werkdagen, maximaal {advies.maxDagenNaElkaar} werkdagen na elkaar en geen schoolvervoerchauffeur. Kortste reeks werkdagen bovenaan, daarna wie dit jaar het minst inviel; toewijzen zet de dienst meteen in de planning en meldt het aan de chauffeur.
                  </p>
                </div>
              );
            })()}
          </div>
          </>
        )}
      </Modal>

      <ConfirmationModal
        open={!!assignConfirm}
        onClose={() => setAssignConfirm(null)}
        onConfirm={() => { const k = assignConfirm; setAssignConfirm(null); if (k) void wijsToe(k); }}
        title={over ? 'Dienst overzetten?' : 'Dienst toewijzen?'}
        message={pick && assignConfirm
          ? `Dienst ${pick.code} op ${dayLabel(pick.date)} ${over ? `gaat van ${over.name} naar` : 'wordt toegewezen aan'} ${assignConfirm.name}.${assignConfirm.redenen.length > 0 ? ` Let op, dit wijkt af van het advies: ${assignConfirm.redenen.join(', en ')}.` : ''} De planning wordt meteen bijgewerkt en ${over && !isUitDienstReden(over.reason) ? 'beide chauffeurs krijgen' : 'de chauffeur krijgt'} een melding.`
          : ''}
        confirmText={over ? 'Overzetten' : 'Toewijzen'}
        cancelText="Annuleren"
        variant="warning"
      />
    </>
  );
}
