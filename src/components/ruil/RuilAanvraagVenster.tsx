import type { ReactNode } from 'react';
import { ArrowLeftRight, Check, ChevronRight, Handshake, Phone } from 'lucide-react';
import type { LeaveRequest, Shift, User } from '../../types';
import { citaat } from '../../../shared/tekst';
import { navigeer } from '../../app/router';
import { formatDateHuman, formatShortDay, hoofdletter, serviceNumberOf, tijdvak } from '../../lib/format';
import { eigenDienstOp } from '../../lib/ruilWizard';
import { Card } from '../Card';
import { Field, SearchField, Textarea } from '../Field';
import { Formulier } from '../Formulier';
import { Modal } from '../Modal';
import { Badge, Button, IconButton, MicroLabel } from '../primitives';
import { ModalHeader } from '../ui';
import { CollegaKaart } from './CollegaKaart';
import { cnCard } from './keuzekaart';
import type { useRuilAanvraag } from './useRuilAanvraag';

type Props = ReturnType<typeof useRuilAanvraag> & {
  user: User;
  shifts: Shift[];
  users: User[];
  leaveRequests: LeaveRequest[];
  isPlanner: boolean;
  bordUren: (persoonId: string | undefined, datum: string, code: string) => string[] | null;
  urenStukken: (uren: string[] | null, na?: boolean) => ReactNode;
};

/** Het venster om een dienstruil aan te vragen, in drie stappen. De toestand
 *  komt van useRuilAanvraag, de uren van een collega (`bordUren`) van het
 *  scherm. Het scherm rendert dit venster altijd, ook als het dicht is: stap 3
 *  noteert tijdens het tekenen van welke maand de uren nodig zijn. */
export function RuilAanvraagVenster({
  user, shifts, users, leaveRequests, isPlanner, bordUren, urenStukken,
  showOfferModal, setShowOfferModal, isSubmitting,
  selectedShift, setSelectedShift, selectedShiftDate, selectedTargetDriver, setSelectedTargetDriver,
  reason, setReason, wizardStep, setWizardStep, wizardScrollRef, wizardFouten, wizardVuil,
  showAllReturns, setShowAllReturns, showAllShifts, setShowAllShifts, collegaZoek, setCollegaZoek,
  freeForDate, linesForDate, redenForDate, matchLoading,
  swapType, setSwapType, returnPick, setReturnPick, returnOptions, returnLoading,
  planningTel, myShifts, heeftLopendeRuil, takeoverCodeFor,
  zoekTerm, kiesbareCollegas, nietBeschikbareCollegas, freeCount,
  handleOfferShift,
}: Props) {
  // Gedeelde compacte dag-vorm ('vr 18 jul') — gelijk aan Dekking, i.p.v. de
  // eigen 'vr 18/07'-variant (datum-consolidatie).
  const fmtShort = formatShortDay;
  /** Keuzekaart van stap 2, met wat een tik erop beslist. */
  const collegaKnop = (u: User, context: string | null) => (
    <CollegaKaart
      key={u.id}
      naam={u.name}
      context={context}
      gekozen={selectedTargetDriver === u.id}
      onKies={() => {
        setSelectedTargetDriver(u.id);
        setReturnPick('');
        wizardFouten.wis();
        setShowAllReturns(false);
        // Terug naar de standaardvorm als deze collega geen overname toelaat.
        if (!takeoverCodeFor(u.id)) setSwapType('ruil');
        setWizardStep(3);
      }}
    />
  );
  return (
    /* Gedeelde Modal i.p.v. eigen portal: ESC, backdrop-tap, safe-area en
        dvh-begrenzing komen daar vandaan (verbeterronde 29/07 #3). */
    <Modal open={showOfferModal} onClose={() => setShowOfferModal(false)} vuil={wizardVuil} maxWidth="md" className="flex max-h-overlay flex-col !overflow-hidden !p-0">
            {/* 44x44 op de terugknop (het kruisje van ModalHeader is dat op
                touch ook): dit zijn de enige twee uitwegen uit een
                driestapswizard op een telefoon. Ze stonden op 36 resp. 38px
                — onder de norm, en buiten het bereik van
                scripts/mobile-audit.mjs, dat nooit een modal opent. */}
            <ModalHeader
              leading={wizardStep > 1 ? (
                <IconButton label="Vorige stap" variant="secondary" size="md" onClick={() => setWizardStep((s) => (s === 3 ? 2 : 1))}>
                  <ChevronRight size={18} className="rotate-180" />
                </IconButton>
              ) : undefined}
              eyebrow={`Stap ${wizardStep} van 3`}
              title={wizardStep === 1 ? 'Welke dienst wil je ruilen?' : wizardStep === 2 ? 'Met welke collega?' : 'Hoe wil je ruilen?'}
              onClose={() => setShowOfferModal(false)}
            />
            <Formulier ref={wizardScrollRef} onVerstuur={handleOfferShift} noValidate className="p-6 md:p-7 space-y-4 overflow-y-auto flex-1">
              {/* ── Stap 1: kies je eigen (komende) dienst ── */}
              {wizardStep === 1 && (
                myShifts.length === 0 ? (
                  <Card tone="warning" padding="none" className="space-y-2.5 px-4 py-3 text-sm font-medium text-amber-800">
                    <p>Je hebt geen komende diensten om te ruilen. {isPlanner ? 'Via Systeemstatus kan je een fictieve testdienst aanmaken om de flow te proberen.' : 'Vraag de planning om hulp.'}</p>
                    {/* Dezelfde uitweg als bij een verlof-conflict in het rooster: bellen
                        als een planner een nummer heeft, anders de weg naar Contacten. */}
                    {!isPlanner && (planningTel
                      ? <Button variant="secondary" size="sm" icon={<Phone size={14} />} onClick={() => { window.location.href = planningTel; }}>Bel de planning</Button>
                      : <Button variant="secondary" size="sm" icon={<Phone size={14} />} onClick={() => navigeer('contacten')}>Contacten</Button>)}
                  </Card>
                ) : (
                  <div className="space-y-2" data-fout={wizardFouten.fouten.dienst ? '' : undefined}>
                    {wizardFouten.fouten.dienst && <p role="alert" className="text-xs font-medium text-red-700">{wizardFouten.fouten.dienst}</p>}
                    {(showAllShifts ? myShifts : myShifts.slice(0, 8)).map((s) => {
                      const bezet = heeftLopendeRuil(s);
                      return (
                      /* rauw: wizard-keuzekaart (datum + dienst + chevron), eigen layout via cnCard */
                      <button
                        key={s.id}
                        type="button"
                        disabled={bezet}
                        onClick={() => { setSelectedShift(s.id); setSelectedTargetDriver(''); setReturnPick(''); setCollegaZoek(''); wizardFouten.wis(); setWizardStep(2); }}
                        className={`${cnCard(selectedShift === s.id)} disabled:cursor-not-allowed disabled:opacity-60`}
                      >
                        <span className="min-w-0">
                          <span className="block text-sm font-bold text-slate-800">{hoofdletter(formatDateHuman(s.date))}</span>
                          <span className="block text-xs font-medium text-slate-500 tabular-nums">Dienst {serviceNumberOf(s)} · {tijdvak(s.startTime, s.endTime)}{s.delen > 1 ? ` · in ${s.delen} delen` : ''}</span>
                        </span>
                        {bezet ? (
                          <Badge tone="blue" stil className="shrink-0 whitespace-nowrap">Ruil loopt al</Badge>
                        ) : (
                          <ChevronRight size={16} className="shrink-0 text-slate-300" />
                        )}
                      </button>
                      );
                    })}
                    {!showAllShifts && myShifts.length > 8 && (
                      <Button variant="ghost" size="sm" full onClick={() => setShowAllShifts(true)}>
                        Meer tonen ({myShifts.length - 8} extra)
                      </Button>
                    )}
                  </div>
                )
              )}

              {/* ── Stap 2: kies de collega (vrije eerst) ── */}
              {wizardStep === 2 && (
                <>
                  <p className="text-xs font-medium text-slate-500">
                    Jouw dienst: <span className="font-bold text-slate-800">Dienst {serviceNumberOf(shifts.find((s) => s.id === selectedShift))}</span>
                    {selectedShiftDate && <span> · {formatDateHuman(selectedShiftDate)}</span>}
                  </p>
                  {matchLoading ? (
                    <p className="text-sm font-medium text-slate-500 py-6 text-center">Beschikbaarheid laden…</p>
                  ) : (
                    <>
                      {/* Enter (de zoektoets van de iPhone) mag het formulier
                          niet indienen: dit is het enige veld van de stap, en
                          wie van stap 3 terugkwam heeft al een collega en een
                          tegenprestatie gekozen. De toets sluit het klavier. */}
                      <SearchField
                        value={collegaZoek}
                        onChange={setCollegaZoek}
                        label="Zoek een collega"
                        placeholder="Zoek op naam…"
                        enterKeyHint="search"
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }}
                      />
                      {zoekTerm && kiesbareCollegas.length + nietBeschikbareCollegas.length === 0 && (
                        <p role="status" className="text-xs font-medium text-slate-500">Geen collega gevonden met die naam.</p>
                      )}
                      <div className="space-y-2" data-fout={wizardFouten.fouten.collega ? '' : undefined}>
                        {wizardFouten.fouten.collega && <p role="alert" className="text-xs font-medium text-red-700">{wizardFouten.fouten.collega}</p>}
                        {kiesbareCollegas.map((u) => {
                          const free = freeForDate?.has(u.id);
                          // Planningcode ('bv', 'tk', 'ta') leest preciezer dan
                          // "vrij" — en zegt meteen of een overname kan.
                          const code = takeoverCodeFor(u.id);
                          // Collega met een dienst: toon ze — bij een 1-op-1
                          // ruil op dezelfde dag is dát de collega die je zoekt.
                          const rijdt = linesForDate[u.id];
                          // Eén korte contextcode onder de naam (Jarno 23-09): BV/TK/TA,
                          // Vrij, of het dienstnummer; geen badge of kleur, de naam
                          // is waaraan je kiest.
                          const context = !freeForDate ? null
                            : code && code !== 'vrij' ? code.toUpperCase()
                              : free || code ? 'Vrij'
                                : rijdt ? `Dienst ${rijdt}` : 'Niet beschikbaar';
                          return collegaKnop(u, context);
                        })}
                      </div>
                      {nietBeschikbareCollegas.length > 0 && (
                        // Apart onder de lijst (Jarno 07-10), met de reden van de
                        // server (verlof, ziek, opleiding…) in plaats van "Bezet".
                        <div className="space-y-2">
                          <MicroLabel className="ml-1 pt-2">Niet beschikbaar op {selectedShiftDate ? formatDateHuman(selectedShiftDate) : 'die dag'}</MicroLabel>
                          {nietBeschikbareCollegas.map((u) => collegaKnop(u, redenForDate[u.id] ?? 'Niet beschikbaar'))}
                        </div>
                      )}
                      {freeForDate && freeCount === 0 && (
                        <p className="text-xs font-medium text-slate-500 text-center">Niemand is vrij op {formatDateHuman(selectedShiftDate)}, je kan wel met een collega die rijdt 1-op-1 ruilen.</p>
                      )}
                      <p className="text-xs font-medium text-slate-500">{citaat('Vrij')} = geen dienst en geen verlof op {selectedShiftDate ? formatDateHuman(selectedShiftDate) : 'die dag'}. Bij vrij/bv/tk/ta kan je de dienst ook zonder tegenprestatie doorgeven; met een collega die die dag rijdt, ruil je 1-op-1.</p>
                    </>
                  )}
                </>
              )}

              {/* ── Stap 3: tegenprestatie + samenvatting + indienen ── */}
              {wizardStep === 3 && (() => {
                const target = users.find((u) => u.id === selectedTargetDriver);
                const offered = shifts.find((s) => s.id === selectedShift);
                // Conflict-check op dienst-niveau: alle delen van de aangeboden
                // dienst tellen niet mee (die geeft de aanvrager net weg), een
                // ándere eigen dienst op die dag wel. Zo kan een 1-op-1 ruil op
                // dezelfde dag ook met een gesplitste dienst. Ook eigen
                // goedgekeurd verlof blokkeert een tegenprestatie.
                const ownConflictOn = (date: string): string | undefined => {
                  const andereDienst = eigenDienstOp(shifts, user.id, date, offered);
                  if (andereDienst) return `dienst ${andereDienst}`;
                  const ownLeave = leaveRequests.find(
                    (l) => l.userId === user.id && l.status === 'approved' && l.startDate <= date && date <= l.endDate,
                  );
                  if (ownLeave) return 'verlof';
                  return undefined;
                };
                const enriched = (returnOptions ?? []).map((o) => ({
                  ...o,
                  ownDuty: ownConflictOn(o.date),
                }));
                const pickable = enriched.filter((o) => !o.ownDuty);
                const conflicted = enriched.filter((o) => !!o.ownDuty);
                const visiblePickable = showAllReturns ? pickable : pickable.slice(0, 8);
                const pick = returnPick ? { date: returnPick.slice(0, returnPick.indexOf('|')), code: returnPick.slice(returnPick.indexOf('|') + 1) } : null;
                const voornaam = target?.name?.split(' ')[0] ?? 'de collega';
                // Overname kan alleen als de collega die dag vrij/bv/tk/ta
                // staat — de server weigert het anders alsnog.
                const takeoverCode = takeoverCodeFor(selectedTargetDriver);
                const isTakeover = swapType === 'overname';
                return (
                  <>
                    <p className="text-xs font-medium text-slate-500">
                      Jij geeft <span className="font-bold text-slate-800">dienst {serviceNumberOf(offered)}</span>
                      {selectedShiftDate && <span> ({fmtShort(selectedShiftDate)})</span>} aan <span className="font-bold text-slate-800">{target?.name ?? '—'}</span>.
                    </p>

                    {/* Vorm van de aanvraag: 1-op-1 of zonder tegenprestatie.
                        Bij een fout springt de focus naar deze keuze. */}
                    <div className="space-y-2" data-fout={wizardFouten.fouten.tegenprestatie ? '' : undefined}>
                      {/* rauw: keuzekaart ruilvorm (icoon + titel + uitleg + radio-vinkje), eigen layout via cnCard */}
                      <button
                        type="button"
                        onClick={() => { setSwapType('ruil'); wizardFouten.wisVeld('tegenprestatie'); }}
                        className={cnCard(!isTakeover)}
                      >
                        <span className="min-w-0 flex items-start gap-2.5">
                          <ArrowLeftRight size={16} className="mt-0.5 shrink-0 text-slate-500" />
                          <span className="min-w-0">
                            <span className="block text-sm font-bold text-slate-800">Ruilen (1-op-1)</span>
                            <span className="block text-xs font-medium text-slate-500">Jij neemt een dienst of vrije dag van {voornaam} over</span>
                          </span>
                        </span>
                        {!isTakeover ? <Check size={16} className="shrink-0 text-slate-900" /> : <span className="shrink-0 h-4 w-4 rounded-full border border-hairline-strong" />}
                      </button>
                      {/* rauw: keuzekaart ruilvorm (icoon + titel + uitleg + radio-vinkje), eigen layout via cnCard */}
                      <button
                        type="button"
                        disabled={!takeoverCode}
                        onClick={() => { setSwapType('overname'); setReturnPick(''); wizardFouten.wisVeld('tegenprestatie'); }}
                        className={`${cnCard(isTakeover)} disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-surface-row-hover`}
                      >
                        <span className="min-w-0 flex items-start gap-2.5">
                          <Handshake size={16} className="mt-0.5 shrink-0 text-blue-500" />
                          <span className="min-w-0">
                            <span className="block text-sm font-bold text-slate-800">Zonder tegenprestatie</span>
                            <span className="block text-xs font-medium text-slate-500">
                              {takeoverCode
                                ? <>{voornaam} neemt je dienst over ({takeoverCode} die dag), jij geeft niets terug.</>
                                : <>Kan niet: {voornaam} staat op {selectedShiftDate ? formatDateHuman(selectedShiftDate) : 'die dag'} niet op vrij/bv/tk/ta</>}
                            </span>
                          </span>
                        </span>
                        {isTakeover ? <Check size={16} className="shrink-0 text-slate-900" /> : <span className="shrink-0 h-4 w-4 rounded-full border border-hairline-strong" />}
                      </button>
                    </div>

                    {!isTakeover && (
                      <p className="text-xs font-medium text-slate-500 pt-1">Wat neem je van {voornaam} over?</p>
                    )}
                    {isTakeover ? null : returnLoading ? (
                      <p className="text-sm font-medium text-slate-500 py-6 text-center">Diensten laden…</p>
                    ) : pickable.length === 0 && conflicted.length === 0 ? (
                      <p className="text-sm text-slate-500 py-4 text-center">Geen diensten of vrije dagen van {target?.name ?? 'deze collega'} gevonden in de komende 8 weken.</p>
                    ) : (
                      <>
                        <div className="space-y-2">
                          {visiblePickable.map((o) => {
                            const val = `${o.date}|${o.code}`;
                            const selected = returnPick === val;
                            return (
                              /* rauw: wizard-keuzekaart (datum + dienst/vrij + radio-vinkje), eigen layout via cnCard */
                              <button
                                key={val}
                                type="button"
                                onClick={() => { setReturnPick(selected ? '' : val); wizardFouten.wisVeld('tegenprestatie'); }}
                                className={cnCard(selected)}
                              >
                                <span className="min-w-0">
                                  <span className="block text-sm font-bold text-slate-800">{hoofdletter(formatDateHuman(o.date))}</span>
                                  <span className="block text-xs font-medium text-slate-500 tabular-nums">{o.isFree ? 'Vrije dag van de collega' : <>Dienst {o.code}{urenStukken(bordUren(selectedTargetDriver, o.date, o.code), true)}</>}</span>
                                </span>
                                {selected ? <Check size={16} className="shrink-0 text-slate-900" /> : <span className="shrink-0 h-4 w-4 rounded-full border border-hairline-strong" />}
                              </button>
                            );
                          })}
                        </div>
                        {!showAllReturns && (pickable.length > 8 || conflicted.length > 0) && (
                          <Button variant="ghost" size="sm" full onClick={() => setShowAllReturns(true)}>
                            Meer tonen{pickable.length > 8 ? ` (${pickable.length - 8} extra)` : ''}
                          </Button>
                        )}
                        {showAllReturns && conflicted.length > 0 && (
                          <div className="space-y-2">
                            <MicroLabel>Niet mogelijk, jij bent die dag al ingepland</MicroLabel>
                            {conflicted.map((o) => (
                              <Card key={`${o.date}|${o.code}`} tone="muted" padding="none" className="flex items-center justify-between gap-3 px-4 py-3 opacity-60">
                                <span className="min-w-0">
                                  <span className="block text-sm font-semibold text-slate-500">{hoofdletter(formatDateHuman(o.date))}</span>
                                  <span className="block text-xs font-medium text-slate-500 tabular-nums">{o.isFree ? "Vrije dag van de collega" : <>Dienst {o.code}{urenStukken(bordUren(selectedTargetDriver, o.date, o.code), true)}</>}, {o.ownDuty === "verlof" ? "jij hebt die dag verlof" : `jij rijdt al ${o.ownDuty}`}</span>
                                </span>
                              </Card>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                    <Field label="Info voor je collega (optioneel)" className="pt-1">
                      {({ id }) => (
                        /* onFocus: houd het veld boven het iOS-toetsenbord —
                           zonder scroll verdween de verstuurknop erachter. */
                        <Textarea
                          id={id}
                          rows={2}
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          onFocus={(e) => setTimeout(() => e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }), 250)}
                          className="h-14"
                          placeholder="Waarom wil je ruilen?"
                        />
                      )}
                    </Field>
                    {isTakeover ? (
                      <Card tone="accent" padding="none" className="px-4 py-3 text-sm font-medium text-slate-800">
                        Jij geeft <strong>dienst {serviceNumberOf(offered)}</strong> ({selectedShiftDate ? fmtShort(selectedShiftDate) : '—'}) aan <strong>{target?.name}</strong>, <strong>zonder tegenprestatie</strong>.
                      </Card>
                    ) : pick && (
                      <Card tone="accent" padding="none" className="px-4 py-3 text-sm font-medium text-slate-800">
                        Jij geeft <strong>dienst {serviceNumberOf(offered)}</strong> ({selectedShiftDate ? fmtShort(selectedShiftDate) : '—'}) aan <strong>{target?.name}</strong>, jij neemt {pick.code.toLowerCase() === 'vrij' ? <>zijn <strong>vrije dag</strong></> : <>zijn <strong>dienst {pick.code}</strong></>} ({fmtShort(pick.date)}).
                      </Card>
                    )}
                    <div className="space-y-2">
                      <Button
                        type="submit"
                        variant="primary"
                        size="lg"
                        full
                        bezig={isSubmitting}
                        disabled={!selectedShift || !selectedTargetDriver || (isTakeover ? !takeoverCode : !returnPick)}
                      >
                        {isTakeover ? 'Vraag om over te nemen' : 'Ruilverzoek versturen'}
                      </Button>
                      {/* Reden waarom de knop nog uit staat, bij de knop —
                          niet als toast na een klik die niets doet. */}
                      {wizardFouten.fouten.tegenprestatie ? (
                        <p role="alert" className="text-center text-xs font-medium text-red-700">{wizardFouten.fouten.tegenprestatie}</p>
                      ) : !isTakeover && !returnPick && !returnLoading ? (
                        <p className="text-center text-xs text-slate-500">Kies eerst wat je van {voornaam} overneemt.</p>
                      ) : (
                        <p className="text-xs font-medium text-slate-500 text-center">{voornaam} moet eerst accepteren; daarna keurt de planner goed.</p>
                      )}
                    </div>
                  </>
                );
              })()}
            </Formulier>
    </Modal>
  );
}
