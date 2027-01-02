import { AlertTriangle, X } from 'lucide-react';
import { useState } from 'react';
import type { LeaveRequest, User } from '../../types';
import { limietVoorDag, type VerlofLimieten } from '../../../shared/schemas/verlofLimieten';
import { formatLeaveType, formatShortDay } from '../../lib/format';
import { verlofBalans, verlofDagen } from '../../lib/leaveBalance';
import { cn } from '../../lib/ui';
import { bezettingVanDag } from '../../lib/verlofBezetting';
import { bezettingCelTekst } from '../../lib/verlofDagStand';
import type { verlofVoorbeeld } from '../../lib/verlofVoorbeeld';
import { Card } from '../Card';
import { DateInput, Field, Select, Textarea } from '../Field';
import { Formulier } from '../Formulier';
import { MaandNavigatie } from '../MaandNavigatie';
import { Modal, SluitKnop } from '../Modal';
import { Badge, Button, MicroLabel } from '../primitives';
import { ModalHeader } from '../ui';
import { bevatVrijeDag } from '../VerlofBeoordeling';
import { VerlofBereikRaster } from '../VerlofBereikRaster';
import type { VerlofAanvraag } from './useVerlofAanvraag';
import type { VerlofMaand } from './useVerlofMaand';
import { DagenNietZeker } from './DagenNietZeker';
import { BEZETTING_STIP } from './VerlofKalenderKaart';

const VERLEDEN_MELDING = 'Je kan geen verlof aanvragen in het verleden.';

type Props = VerlofMaand & VerlofAanvraag & {
  user: User;
  users: User[];
  leaveRequests: LeaveRequest[];
  /** Zonder ziekte: die hoort niet bij wat er al vastligt. */
  verlofRequests: LeaveRequest[];
  isPlanner: boolean;
  today: string;
  limieten: VerlofLimieten;
  limietenGeladen: boolean;
  bezettingServer: Record<string, number>;
  requestPreview: ReturnType<typeof verlofVoorbeeld>;
};

/** Het venster om verlof aan te vragen, en voor planner en admin ook om verlof te registreren. Verplaatst uit
 *  LeaveManagementView.tsx. Het venster houdt zelf niets bij: alles wat ingevuld is, woont in useVerlofAanvraag, die
 *  het scherm aanroept. Zo staat een half ingevulde aanvraag er nog als iemand het venster sluit en weer opent. */
export function VerlofAanvraagVenster({
  viewMonth, toonMaand, monthName, naarMaand, goToPrevMonth, goToNextMonth, swipeHandlers,
  showRequestModal, setShowRequestModal, registratie, fouten, isSubmitting, formData, setFormData, voorWie, setVoorWie,
  aanvraagVuil, verwerpConcept, sluitAanvraag, handleRequestLeave, handleCalendarDateClick,
  namensIemandAnders, uitersteDag, grensMelding,
  user, users, leaveRequests, verlofRequests, isPlanner, today, limieten, limietenGeladen, bezettingServer, requestPreview,
}: Props) {
  // De kalender en Periode wissen zetten de twee datums samen, en bouwen de velden dan opnieuw op: anders blijft staan wat
  // er nog met een fout getypt stond, en telt het straks alsnog mee.
  const [gekozen, setGekozen] = useState(0);
  // Validatiefout bij de periode (fase C15): staat bij het veld, niet in een
  // toast (fouten.fouten.periode). Verdwijnt zodra de periode opnieuw gekozen
  // of gewist wordt.
  const periodeFout = fouten.fouten.periode ?? '';
  // Verlof achteraf vastleggen mag in het verleden (de chauffeur belde het
  // vorige week door, of het stond al op papier); een eigen aanvraag niet.
  // In registratie-modus ook vóór de chauffeur gekozen is: anders staan de
  // verleden-dagen grijs tot je de keuzelijst aanraakt, wat als kapot oogt.
  const magVerleden = namensIemandAnders || registratie;
  /** Stip en tekst van een dag voor het bereikraster van de aanvraag, zoals in de kalendercel; null = geen aantal of geen limieten van de server, geen stip. */
  const rasterBezetting = (dag: string) => {
    const afwezig = bezettingServer[dag];
    if (afwezig === undefined || !limietenGeladen) return null;
    const limiet = limietVoorDag(limieten, dag);
    const staat = bezettingVanDag(afwezig, limiet);
    return { staat, stip: BEZETTING_STIP[staat], tekst: bezettingCelTekst(afwezig, limiet) };
  };
  // Type en opmerking: wie verlof aanvraagt ziet eerst de uitkomst van zijn
  // periode (dagen, limiet, saldo) en dan deze twee; voor staf staan ze er
  // zoals altijd vóór.
  const typeEnOpmerking = (
    <>
      <Field label="Type verlof">
        {({ id }) => (
          <Select id={id} value={formData.type} onChange={(e) => setFormData({ ...formData, type: e.target.value as LeaveRequest['type'] })}>
            <option value="betaald_verlof">Betaald verlof</option>
            <option value="klein_verlet">Klein verlet</option>
          </Select>
        )}
      </Field>
      <Field label="Opmerking">
        {({ id }) => (
          <Textarea
            id={id}
            value={formData.comment}
            onChange={(e) => setFormData({ ...formData, comment: e.target.value })}
            onFocus={(e) => setTimeout(() => e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }), 250)}
            className="h-24"
            placeholder="Optionele toelichting…"
          />
        )}
      </Field>
    </>
  );

  return (
    <Modal open={showRequestModal} onClose={sluitAanvraag} vuil={aanvraagVuil} onNietBewaren={verwerpConcept} maxWidth="md" className="flex max-h-overlay flex-col !overflow-hidden !p-0">
            <ModalHeader
              title={registratie ? 'Verlof registreren' : 'Verlof aanvragen'}
              description={registratie ? 'Voor verlof dat al goedgekeurd is, bijvoorbeeld op papier. Wordt meteen als goedgekeurd vastgelegd, zonder mail naar de chauffeur.' : undefined}
              onClose={sluitAanvraag}
            />
            <Formulier onVerstuur={handleRequestLeave} noValidate className="p-8 space-y-5 overflow-y-auto flex-1">
              {/* Alleen planner/admin: verlof registreren dat een chauffeur
                  mondeling of telefonisch doorgaf. Kiest de planner een
                  collega, dan is het meteen goedgekeurd (hij ís de
                  beoordelaar) en rekenen saldo én dienstconflicten hieronder
                  op díe chauffeur. */}
              {isPlanner && (
                <Field label={registratie ? 'Chauffeur' : 'Voor wie'} required={registratie} error={fouten.fouten.voorWie}>
                  {({ id, describedBy, invalid }) => (
                    <>
                      <Select
                        id={id}
                        value={voorWie}
                        invalid={invalid}
                        aria-describedby={describedBy}
                        onChange={(e) => { setVoorWie(e.target.value); fouten.wisVeld('voorWie'); }}
                      >
                        {registratie
                          ? <option value="">Kies een medewerker…</option>
                          : <option value="">Mezelf ({user.name})</option>}
                        {/* Chauffeurs én techniekers (13-10, Jarno: het verlof van een
                            technieker was niet te registreren); een technieker telt
                            niet mee in de verlofbezetting (teltInVerlofbezetting). */}
                        {users
                          .filter((u) => (u.role === 'chauffeur' || u.role === 'technieker') && u.isActive !== false && u.name.trim().toLowerCase() !== 'beheerder')
                          .sort((a, b) => a.name.localeCompare(b.name, 'nl'))
                          .map((u) => (
                            <option key={u.id} value={String(u.id)}>{u.name}</option>
                          ))}
                      </Select>
                      {namensIemandAnders && !registratie && (
                        <p className="text-xs font-medium text-oker-700">
                          Wordt meteen als goedgekeurd verlof vastgelegd, je hoeft het daarna niet nog eens te beoordelen.
                        </p>
                      )}
                    </>
                  )}
                </Field>
              )}

              <Card tone="accent" padding="none" className="px-5 py-4 text-body text-slate-600">
                <MicroLabel className="text-oker-700">Periode kiezen</MicroLabel>
                <p className="mt-2 font-medium">
                  {!formData.startDate
                    ? 'Kies de startdatum.'
                    : !formData.endDate
                      ? 'Klik nu op de einddatum (of dezelfde dag voor één dag verlof).'
                      : 'Periode geselecteerd. Pas aan via “Periode wissen” of kies een nieuwe startdatum.'}
                </p>
              </Card>

              <Card padding="sm" className="space-y-3" {...swipeHandlers}>
                <MaandNavigatie className="justify-between" label={monthName} onVorige={goToPrevMonth} onVolgende={goToNextMonth} />
                {/* Echt raster met één tab-stop, pijltjes en volledige labels
                    (datumtranche PR 5); een keuze volgt dezelfde regels als
                    typen in Van/Tot hieronder (handleCalendarDateClick). */}
                <VerlofBereikRaster
                  maand={toonMaand}
                  start={formData.startDate}
                  eind={formData.endDate}
                  min={magVerleden ? undefined : today}
                  max={uitersteDag}
                  vandaag={today}
                  onKies={(dag) => { setGekozen((n) => n + 1); handleCalendarDateClick(dag); }}
                  onNaarMaand={naarMaand}
                  verledenTitel={VERLEDEN_MELDING}
                  laterTitel={grensMelding}
                  dagInfo={isPlanner ? undefined : rasterBezetting}
                />
              </Card>
              {/* Gekozen periode als selectieweergave, geen (nep-)invoervelden:
                  de datums komen uit de kalender hierboven. De aria-labels
                  "Startdatum"/"Einddatum" + data-datum zijn contract met
                  e2e/verlof.spec.ts. Fout bij het veld (fase C15). */}
              <div className="space-y-1.5" data-fout={periodeFout ? '' : undefined}>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-label">Gekozen periode</span>
                  {(formData.startDate || formData.endDate) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<X size={14} />}
                      onClick={() => { fouten.wisVeld('periode'); setGekozen((n) => n + 1); setFormData((current) => ({ ...current, startDate: '', endDate: '' })); }}
                    >
                      Periode wissen
                    </Button>
                  )}
                </div>
                {/* Typbaar (datumtranche PR 5): dezelfde parser en validatie als
                    elk datumveld; de namen "Startdatum"/"Einddatum" +
                    data-datum blijven het contract met e2e/verlof.spec.ts. Een
                    eigen aanvraag start niet in het verleden (ook de server
                    weigert dat, #623), het einde niet vóór de start en niet
                    na 31 december van volgend jaar (shared/verlofGrens.ts). */}
                <div key={gekozen} role="group" aria-label="Gekozen periode" aria-describedby={periodeFout ? 'verlof-periode-fout' : undefined} className="grid grid-cols-2 gap-3">
                  <Field label="Van" htmlFor="verlof-van">
                    <DateInput
                      id="verlof-van"
                      aria-label="Startdatum"
                      zonderKalender
                      invalid={!!periodeFout}
                      value={formData.startDate}
                      min={magVerleden ? undefined : today}
                      minMelding={magVerleden ? undefined : VERLEDEN_MELDING}
                      max={formData.endDate || uitersteDag}
                      maxMelding={formData.endDate ? undefined : grensMelding}
                      onChange={(v) => {
                        fouten.wisVeld('periode');
                        setFormData((current) => ({ ...current, startDate: v }));
                        if (v) naarMaand(v.slice(0, 7));
                      }}
                    />
                  </Field>
                  <Field label="Tot en met" htmlFor="verlof-tot">
                    <DateInput
                      id="verlof-tot"
                      aria-label="Einddatum"
                      zonderKalender
                      invalid={!!periodeFout}
                      value={formData.endDate}
                      min={formData.startDate || (magVerleden ? undefined : today)}
                      minMelding={!formData.startDate && !magVerleden ? VERLEDEN_MELDING : undefined}
                      max={uitersteDag}
                      maxMelding={grensMelding}
                      onChange={(v) => {
                        fouten.wisVeld('periode');
                        setFormData((current) => ({ ...current, endDate: v }));
                        if (v) naarMaand(v.slice(0, 7));
                      }}
                    />
                  </Field>
                </div>
                {periodeFout ? (
                  <p id="verlof-periode-fout" role="alert" className="text-xs font-medium text-red-700">{periodeFout}</p>
                ) : (
                  <p className="text-xs text-slate-500">Typ dd/mm/jjjj of kies in de kalender, dezelfde dag twee keer voor één dag verlof.</p>
                )}
              </div>
              {isPlanner && typeEnOpmerking}

              {/* Live impact-preview: budget + shift-conflicten. Wie verlof
                  aanvraagt ziet ze direct onder de gekozen periode, vóór
                  type en opmerking (ronde 6); voor staf staan ze erna. */}
              {requestPreview && (
                <div className="space-y-2">
                  {/* Budget-saldo */}
                  {formData.type === 'betaald_verlof' && (
                    <Card
                      tone={requestPreview.wouldExceed ? 'danger' : 'success'}
                      padding="none"
                      className={cn('px-4 py-3 text-xs font-medium', requestPreview.wouldExceed ? 'text-red-700' : 'text-emerald-700')}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-semibold">
                          {requestPreview.requestedDays} {requestPreview.requestedDays === 1 ? 'verlofdag' : 'verlofdagen'} {registratie ? 'vast te leggen' : 'aangevraagd'}
                        </span>
                        <span className="font-bold tabular-nums">
                          {requestPreview.gebruikt + requestPreview.requestedDays} / {requestPreview.budget}
                        </span>
                      </div>
                      <p className="mt-1 text-xs font-medium opacity-90">
                        {requestPreview.wouldExceed
                          ? `⚠ ${Math.abs(requestPreview.remainingAfter)} ${Math.abs(requestPreview.remainingAfter) === 1 ? 'dag' : 'dagen'} boven ${namensIemandAnders ? 'het' : 'je'} jaarbudget.${registratie ? ' Controleer het papier.' : namensIemandAnders ? '' : ' Planner moet beoordelen.'}`
                          : `${requestPreview.remainingAfter} ${requestPreview.remainingAfter === 1 ? 'dag' : 'dagen'} resterend na deze ${registratie ? 'periode' : 'aanvraag'}.`}
                        {bevatVrijeDag(formData.startDate, formData.endDate) ? ' Zondagen en feestdagen tellen niet mee.' : ''}
                      </p>
                    </Card>
                  )}
                  {formData.type === 'betaald_verlof' && <DagenNietZeker className="px-1" />}

                  {/* Verloflimiet: op welke dagen zijn er dan te veel chauffeurs tegelijk vrij? */}
                  {requestPreview.bovenLimiet.length > 0 && (
                    <Card tone="warning" padding="none" className="px-4 py-3 text-xs font-medium text-amber-800">
                      <div className="flex items-center gap-2">
                        <AlertTriangle size={14} className="shrink-0" />
                        <span className="font-semibold">
                          Boven de verloflimiet op {requestPreview.bovenLimiet.length} {requestPreview.bovenLimiet.length === 1 ? 'dag' : 'dagen'}
                        </span>
                      </div>
                      <p className="mt-1 text-xs font-medium opacity-90">
                        {requestPreview.bovenLimiet.slice(0, 3).map((d) => `${formatShortDay(d.dag)}: ${d.afwezig} van ${d.limiet}`).join(', ')}{requestPreview.bovenLimiet.length > 3 ? ', …' : ''}.{registratie ? ' Het staat al op papier, dus je kan het gewoon vastleggen.' : ''}
                      </p>
                    </Card>
                  )}

                  {/* Shift-conflict */}
                  {requestPreview.conflictingShifts.length > 0 && (
                    <Card tone="warning" padding="none" className="px-4 py-3 text-xs font-medium text-amber-800">
                      <div className="flex items-center gap-2">
                        <AlertTriangle size={14} className="shrink-0" />
                        <span className="font-semibold">
                          {requestPreview.conflictingShifts.length}{' '}
                          {requestPreview.conflictingShifts.length === 1 ? 'dienst staat' : 'diensten staan'} al ingepland in deze periode
                        </span>
                      </div>
                      <p className="mt-1 text-xs font-medium opacity-90">
                        De planner herverdeelt deze bij goedkeuring.
                      </p>
                    </Card>
                  )}
                </div>
              )}
              {!isPlanner && typeEnOpmerking}

              {/* Registratie: wat staat er al voor deze chauffeur in het jaar
                  van de getoonde maand? Zo vergelijk je meteen met het papier. */}
              {registratie && voorWie && (() => {
                const jaar = viewMonth.getFullYear();
                const doel = users.find((u) => String(u.id) === voorWie);
                const balans = verlofBalans(leaveRequests, voorWie, jaar, doel);
                const vast = verlofRequests
                  .filter((r) => String(r.userId) === voorWie && r.status === 'approved' && r.startDate <= `${jaar}-12-31` && r.endDate >= `${jaar}-01-01`)
                  .sort((a, b) => a.startDate.localeCompare(b.startDate));
                return (
                  <Card tone="muted" padding="sm" className="space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <MicroLabel className="text-slate-600">Al vastgelegd in {jaar}</MicroLabel>
                      <span className="text-xs font-semibold tabular-nums text-slate-700">
                        {balans.betaaldGebruikt} / {balans.betaaldBudget} betaald{balans.kleinVerletDagen > 0 ? ` · ${balans.kleinVerletDagen} klein verlet` : ''}
                      </span>
                    </div>
                    <DagenNietZeker />
                    {vast.length === 0 ? (
                      <p className="text-xs text-slate-500">Nog niets voor {doel?.name ?? 'deze chauffeur'} in {jaar}.</p>
                    ) : (
                      <ul className="space-y-1">
                        {vast.map((r) => (
                          <li key={r.id} className="flex items-center justify-between gap-3 text-xs">
                            <span className="tabular-nums text-slate-700">
                              {r.startDate === r.endDate ? formatShortDay(r.startDate) : `${formatShortDay(r.startDate)} tot ${formatShortDay(r.endDate)}`}
                              <span className="ml-1.5 text-slate-500">({verlofDagen(r.startDate, r.endDate)} {verlofDagen(r.startDate, r.endDate) === 1 ? 'dag' : 'dagen'})</span>
                            </span>
                            <Badge tone={r.type === 'betaald_verlof' ? 'oker' : 'slate'} stil>{formatLeaveType(r.type)}</Badge>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                );
              })()}

              <div className="space-y-2">
                <Button type="submit" variant="primary" size="lg" full bezig={isSubmitting} disabled={!formData.startDate || !formData.endDate}>
                  {registratie ? 'Vastleggen' : 'Aanvraag indienen'}
                </Button>
                {registratie && (
                  <SluitKnop onClose={() => { setShowRequestModal(false); setVoorWie(''); }} variant="secondary" size="lg" full disabled={isSubmitting}>Klaar</SluitKnop>
                )}
                {/* Reden waarom de knop nog uit staat — anders lijkt hij kapot. */}
                {(!formData.startDate || !formData.endDate) && !periodeFout && (
                  <p className="text-center text-xs text-slate-500">
                    {!formData.startDate ? 'Kies eerst een startdatum in de kalender.' : 'Kies nu de einddatum in de kalender.'}
                  </p>
                )}
              </div>
            </Formulier>
    </Modal>
  );
}
