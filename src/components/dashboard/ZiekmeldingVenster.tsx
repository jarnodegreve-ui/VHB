import { AlertTriangle, CalendarDays, CheckCircle2, Mail } from 'lucide-react';
import { useAppDataContext } from '../../app/AppDataContext';
import { navigeer } from '../../app/router';
import { formatDatumDMJ, serviceNumberOf } from '../../lib/format';
import { cn } from '../../lib/ui';
import { adminMailto, maandplanningParams, ziekmeldMailTekst } from '../../lib/uitweg';
import { kandidaatLabel, nietBeschikbaarUitMatrix, rangschikKandidaten, vrijOpDatum } from '../../lib/vervangers';
import { Card } from '../Card';
import { DateInput, Field, Select, Textarea } from '../Field';
import { Formulier } from '../Formulier';
import { Modal } from '../Modal';
import { Button, microLabelClass } from '../primitives';
import { ModalHeader } from '../ui';
import type { Ziekmelding } from './useZiekmelding';

/**
 * Het venster van de ziekmelding op het dashboard van de staf: stap 1 het
 * formulier, stap 2 de diensten die nog op naam staan. De toestand en de
 * schrijfacties komen uit useZiekmelding, in één keer doorgegeven. Stond tot
 * ronde 29E in src/views/PlannerDashboardWidgets.tsx.
 */
export function ZiekmeldingVenster({
  showSickModal, closeSickModal, sickForm, setSickForm, sickFouten, sickVuil, isSubmittingSick, verstuurZiekmelding,
  ziekVervolg, vervangerPerDienst, setVervangerPerDienst, wisselBezig, afgehandeld, zetDienstOver,
  adviesLaden, adviesVan, stelKandidatenVoor, bordVan, lijstKlaar,
  isAdmin, werkdagen, formatDay,
}: Ziekmelding & {
  isAdmin: boolean;
  werkdagen: Map<string, Set<string>>;
  formatDay: (iso: string) => string;
}) {
  const { users, shifts, planningMatrixRows } = useAppDataContext();
  return (
    <Modal
      open={showSickModal}
      onClose={closeSickModal}
      vuil={sickVuil}
      maxWidth="sm"
      className="flex max-h-[80dvh] flex-col !overflow-hidden !p-0"
    >
      <ModalHeader
        leading={
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-700">
            <AlertTriangle size={16} />
          </span>
        }
        eyebrow={ziekVervolg ? 'Ziekmelding geregistreerd' : 'Meteen onbeschikbaar'}
        title={ziekVervolg ? 'Wie neemt de dienst over?' : 'Ziekmelding registreren'}
        onClose={closeSickModal}
      />
      {ziekVervolg ? (
        <div className="p-6 md:p-7 space-y-4 overflow-y-auto overscroll-contain flex-1">
          <p className="text-body-sm font-medium text-slate-600">
            {ziekVervolg.naam} is afgemeld, maar {ziekVervolg.diensten.length === 1
              ? 'deze dienst staat'
              : `deze ${ziekVervolg.diensten.length} diensten staan`} nog op naam.
            {isAdmin ? ' Zet ze meteen over.' : ' Een admin kan ze overzetten.'}
          </p>
          {/* Uitweg voor een planner zonder adminrecht (punt 17): één mail
              naar de admins met de open diensten en hun deeplink; het
              probleem-meldpad zit in de schil en is hier niet bereikbaar. */}
          {!isAdmin && (() => {
            const open = ziekVervolg.diensten.filter((d) => !afgehandeld[d.id]);
            const href = open.length ? adminMailto(users, `Diensten overzetten na ziekmelding ${ziekVervolg.naam}`, ziekmeldMailTekst(ziekVervolg.naam, open.map((d) => ({ date: d.date, nummer: serviceNumberOf(d) })), window.location.origin)) : undefined;
            return href ? (
              <Button variant="secondary" size="sm" icon={<Mail size={16} />} onClick={() => { window.location.href = href; }}>Vraag een admin</Button>
            ) : null;
          })()}
          {/* Voortgang expliciet: bij een langere ziekte staat de lijst vol en
              scrol je makkelijk over de laatste heen — dan lijkt het klaar
              terwijl er nog diensten open staan (melding Jarno 14-08). */}
          {isAdmin && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className={cn(microLabelClass, 'tabular-nums')}>
                {Object.keys(afgehandeld).length} van {ziekVervolg.diensten.length} overgezet
                {Object.keys(afgehandeld).length < ziekVervolg.diensten.length
                  ? ` · nog ${ziekVervolg.diensten.length - Object.keys(afgehandeld).length} te doen`
                  : ' · alles rond'}
              </p>
              {/* Het voorstel vult de keuzelijsten in, overzetten blijft een
                  klik per dienst. Uit tot elke lijst haar kandidaten heeft:
                  een voorstel in een lijst die het nog niet kan tonen zou
                  "Zet over" aanzetten zonder zichtbare naam. */}
              {Object.keys(afgehandeld).length < ziekVervolg.diensten.length && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={adviesLaden || !!wisselBezig || !ziekVervolg.diensten.every((d) => afgehandeld[d.id] || lijstKlaar(d.date))}
                  onClick={() => void stelKandidatenVoor()}
                >
                  {adviesLaden ? 'Advies berekenen…' : 'Stel kandidaten voor'}
                </Button>
              )}
            </div>
          )}
          <div className="space-y-3">
            {ziekVervolg.diensten.map((d) => {
              const klaar = afgehandeld[d.id];
              return (
                <Card key={d.id} tone="muted" padding="none" className="px-3.5 py-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-semibold text-slate-800 tabular-nums">
                      Dienst {serviceNumberOf(d)}
                    </span>
                    <span className="flex items-center gap-2">
                      <span className={cn(microLabelClass, 'tabular-nums')}>{formatDay(d.date)}</span>
                      {/* Admin: rechtstreeks naar die dag in de Maandplanning
                          (/maandplanning/<maand>/<dag>; zonder dagparameter
                          opent de maand). */}
                      {isAdmin && !klaar && (
                        <Button variant="ghost" size="sm" icon={<CalendarDays size={14} />} onClick={() => { closeSickModal(); navigeer('bezetting', { params: maandplanningParams(d.date) }); }}>
                          Maandplanning
                        </Button>
                      )}
                    </span>
                  </div>
                  {/* De collega-zin van het advies ("Pascal past, 9u rust …"),
                      zodat een leeg gebleven lijst niet zonder uitleg blijft. */}
                  {isAdmin && !klaar && adviesVan(d)?.samenvatting && (
                    <p className="text-xs font-medium text-slate-500">{adviesVan(d)?.samenvatting}</p>
                  )}
                  {klaar ? (
                    <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                      <CheckCircle2 size={14} /> Overgezet naar {klaar}
                    </p>
                  ) : isAdmin ? (
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Select
                        aria-label={`Vervanger voor dienst ${serviceNumberOf(d)} op ${formatDatumDMJ(d.date)}`}
                        value={vervangerPerDienst[d.id] ?? ''}
                        onChange={(e) => setVervangerPerDienst((cur) => ({ ...cur, [d.id]: e.target.value }))}
                        className="min-w-0 flex-1"
                        disabled={!lijstKlaar(d.date)}
                      >
                        {/* De matrix (wie is die dag niet beschikbaar) laadt
                            ná de poort, het bord bij het openen: tot ze er
                            zijn geen kandidaten tonen, anders stond een
                            afwezige even als vrij in de lijst. */}
                        <option value="">{lijstKlaar(d.date) ? 'Kies een chauffeur…' : 'Kandidaten laden…'}</option>
                        {/* Vrij die dag bovenaan, daarbinnen minst gewerkt
                            die week — zelfde criteria als de advisor
                            (keuze Jarno 19-08). */}
                        {lijstKlaar(d.date) && rangschikKandidaten(
                          users.filter((u) => u.role === 'chauffeur' && u.isActive !== false && String(u.id) !== String(d.driverId)),
                          vrijOpDatum(shifts, d.date, nietBeschikbaarUitMatrix(planningMatrixRows, users, d.date), bordVan(d.date)),
                          werkdagen,
                          d.date,
                        ).map((k) => <option key={k.user.id} value={String(k.user.id)}>{kandidaatLabel(k)}</option>)}
                      </Select>
                      {/* Secundair per rij: er staan er zoveel als er
                          diensten open zijn; de ene primaire van dit
                          venster is "Klaar" zodra alles overgezet is. */}
                      <Button
                        variant="secondary"
                        size="md"
                        disabled={!vervangerPerDienst[d.id] || wisselBezig === d.id}
                        onClick={() => void zetDienstOver(d)}
                      >

                        {wisselBezig === d.id ? 'Bezig…' : 'Zet over'}
                      </Button>
                    </div>
                  ) : null}
                </Card>
              );
            })}
          </div>
          <Button
            variant={Object.keys(afgehandeld).length === ziekVervolg.diensten.length ? 'primary' : 'secondary'}
            size="lg"
            full
            onClick={closeSickModal}
          >
            {Object.keys(afgehandeld).length === ziekVervolg.diensten.length
              ? 'Klaar'
              : `Later doen (${ziekVervolg.diensten.length - Object.keys(afgehandeld).length} blijven open)`}
          </Button>
        </div>
      ) : (
      <Formulier
        noValidate
        onVerstuur={verstuurZiekmelding}
        className="p-6 md:p-7 space-y-4 overflow-y-auto overscroll-contain flex-1"
      >
        <Field label="Chauffeur" required error={sickFouten.fouten.userId}>
          <Select
            value={sickForm.userId}
            onChange={(e) => { setSickForm({ ...sickForm, userId: e.target.value }); sickFouten.wisVeld('userId'); }}
          >
            <option value="">Kies een chauffeur…</option>
            {users
              .filter((u) => u.role === 'chauffeur' && u.isActive !== false)
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Van">
            <DateInput
              value={sickForm.startDate}
              onChange={(v) => { setSickForm({ ...sickForm, startDate: v, endDate: sickForm.endDate < v ? v : sickForm.endDate }); sickFouten.wisVeld('endDate'); }}
            />
          </Field>
          <Field label="Tot en met" error={sickFouten.fouten.endDate}>
            <DateInput
              value={sickForm.endDate}
              min={sickForm.startDate}
              onChange={(v) => { setSickForm({ ...sickForm, endDate: v }); sickFouten.wisVeld('endDate'); }}
            />
          </Field>
        </div>
        <Field label="Opmerking (optioneel)">
          <Textarea
            value={sickForm.comment}
            onChange={(e) => setSickForm({ ...sickForm, comment: e.target.value })}
            className="h-20"
            placeholder="bv. gemeld via telefoon om 6u"
          />
        </Field>
        <p className="text-xs font-medium text-slate-500">
          De dag(en) komen meteen als onbeschikbaar in de planning; de andere planners krijgen een melding.
        </p>
        <Button type="submit" variant="primary" size="lg" full bezig={isSubmittingSick}>
          Ziekmelding registreren
        </Button>
      </Formulier>
      )}
    </Modal>
  );
}
