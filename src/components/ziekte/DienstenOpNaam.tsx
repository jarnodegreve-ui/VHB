import { CalendarDays, Mail } from 'lucide-react';
import type { LeaveRequest, PlanningMatrixRow, Shift, User } from '../../types';
import { navigeer } from '../../app/router';
import type { useBordCellen } from '../../lib/bordCellen';
import { formatDatumDMJ, formatShortDay, serviceNumberOf } from '../../lib/format';
import { cn } from '../../lib/ui';
import { adminMailto, maandplanningParams, ziekmeldMailTekst } from '../../lib/uitweg';
import { kandidaatLabel, nietBeschikbaarUitMatrix, rangschikKandidaten, vrijOpDatum, werkdagenUitShifts } from '../../lib/vervangers';
import { Card } from '../Card';
import { Select } from '../Field';
import { Button, MicroLabel, microLabelClass } from '../primitives';
import type { useHerverdelen } from './useHerverdelen';

/** De diensten die in een ziekteperiode nog op naam staan: een admin zet ze over, een planner vraagt het een admin. */
export function DienstenOpNaam({
  vervangerPerDienst, setVervangerPerDienst, wisselBezig, zetOver, batchAdvies, batchLaden, verdeelBezig, setVerdeelConfirm, verdeelFouten, adviesSleutelVan, haalKandidatenVoorstel,
  detail, users, shifts, planningMatrixRows, isAdmin, naamVan, openDienstenLijst, bordVan, lijstKlaar, netOpen,
}: ReturnType<typeof useHerverdelen> & {
  detail: LeaveRequest;
  users: User[];
  shifts: Shift[];
  planningMatrixRows: PlanningMatrixRow[];
  isAdmin: boolean;
  naamVan: (id: string) => string;
  openDienstenLijst: (r: LeaveRequest) => Shift[];
  bordVan: ReturnType<typeof useBordCellen>;
  lijstKlaar: (datum: string) => boolean;
  netOpen: boolean;
}) {
  const werkdagen = werkdagenUitShifts(shifts);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <MicroLabel className="ml-1 tabular-nums">
          Nog op naam ({openDienstenLijst(detail).length})
        </MicroLabel>
        {/* Wizard: batch-advies vult per gat de beste passende
            kandidaat voor; "Verdeel alles" voert de gekozen
            wissels in één keer door (met bevestiging). */}
        {/* Planner zonder adminrecht: één mail naar de admins
            met de open diensten en hun deeplink (punt 17). */}
        {!isAdmin && (() => {
          const open = openDienstenLijst(detail);
          const href = open.length ? adminMailto(users, `Diensten overzetten na ziekmelding ${naamVan(detail.userId)}`, ziekmeldMailTekst(naamVan(detail.userId), open.map((d) => ({ date: d.date, nummer: serviceNumberOf(d) })), window.location.origin)) : undefined;
          return href ? (
            <Button variant="secondary" size="sm" className="shrink-0" icon={<Mail size={16} />} onClick={() => { window.location.href = href; }}>Vraag een admin</Button>
          ) : null;
        })()}
        {/* "Stel kandidaten voor" ook bij één dienst (ronde 6, punt
            17): na een ziekmelding is dat het gewone geval. Het
            voorstel vult alleen de keuzelijst in, overzetten
            blijft een eigen klik. "Verdeel alles" blijft vanaf
            twee diensten; bij één doet "Zet over" hetzelfde. */}
        {isAdmin && (() => {
          const open = openDienstenLijst(detail);
          const teVerdelen = open.filter((d) => vervangerPerDienst[d.id]).length;
          return (
            <div className="flex shrink-0 flex-wrap gap-2">
              {/* Uit tot de keuzelijsten hun kandidaten hebben: een
                  voorstel in een lijst die het nog niet kan tonen
                  zou "Zet over" aanzetten zonder zichtbare naam. */}
              <Button variant="secondary" size="sm" disabled={batchLaden || verdeelBezig || !open.every((d) => lijstKlaar(d.date))} onClick={() => void haalKandidatenVoorstel(detail)}>
                {batchLaden ? 'Advies berekenen…' : 'Stel kandidaten voor'}
              </Button>
              {/* Secundair: de enige gouden knop in dit detail is "Opslaan"
                  bij de einddatum (afwerking 04-09, nr. 5). */}
              {(open.length > 1 || verdeelBezig) && (
                <Button variant="secondary" size="sm" disabled={verdeelBezig || batchLaden || teVerdelen === 0} onClick={() => setVerdeelConfirm(true)}>
                  {verdeelBezig ? 'Bezig…' : `Verdeel alles (${teVerdelen})`}
                </Button>
              )}
            </div>
          );
        })()}
      </div>
      <div className="space-y-2.5">
        {openDienstenLijst(detail).map((dienst) => {
          return (
            <Card key={dienst.id} tone="muted" padding="none" className="px-3.5 py-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm font-semibold text-slate-800 tabular-nums">Dienst {serviceNumberOf(dienst)}</span>
                <span className="flex flex-wrap items-center gap-2">
                  <span className={cn(microLabelClass, 'tabular-nums')}>{formatShortDay(dienst.date)}</span>
                  {/* Admin: rechtstreeks naar die dag in de Maandplanning. */}
                  {isAdmin && (
                    <Button variant="ghost" size="sm" icon={<CalendarDays size={14} />} onClick={() => navigeer('bezetting', { params: maandplanningParams(dienst.date) })}>
                      Maandplanning
                    </Button>
                  )}
                </span>
              </div>
              {isAdmin ? (
                <>
                {batchAdvies[adviesSleutelVan(dienst)]?.samenvatting && (
                  <p className="text-xs font-medium text-slate-500">{batchAdvies[adviesSleutelVan(dienst)].samenvatting}</p>
                )}
                {verdeelFouten[dienst.id] && (
                  // red, niet rose: rose is hier de zíekte-statuskleur;
                  // dit is een fout en hoort de fouttaal te spreken.
                  <p role="alert" className="text-xs font-semibold text-red-700">{verdeelFouten[dienst.id]}</p>
                )}
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Select
                    aria-label={`Vervanger voor dienst ${serviceNumberOf(dienst)} op ${formatDatumDMJ(dienst.date)}`}
                    value={vervangerPerDienst[dienst.id] ?? ''}
                    onChange={(e) => setVervangerPerDienst((cur) => ({ ...cur, [dienst.id]: e.target.value }))}
                    className="min-w-0 flex-1"
                    disabled={!lijstKlaar(dienst.date)}
                  >
                    {/* Zonder matrix en bord geen kandidaten: een
                        afwezige stond anders even als vrij in de lijst. */}
                    <option value="">{lijstKlaar(dienst.date) ? 'Kies een chauffeur…' : 'Kandidaten laden…'}</option>
                    {lijstKlaar(dienst.date) && rangschikKandidaten(
                      users.filter((u) => u.role === 'chauffeur' && u.isActive !== false && String(u.id) !== String(dienst.driverId)),
                      vrijOpDatum(shifts, dienst.date, nietBeschikbaarUitMatrix(planningMatrixRows, users, dienst.date), bordVan(dienst.date)),
                      werkdagen,
                      dienst.date,
                    ).map((k) => <option key={k.user.id} value={String(k.user.id)}>{kandidaatLabel(k)}</option>)}
                  </Select>
                  {/* De gekozen vervanger blijft staan als het venster dichtgaat:
                      na het heropenen kan deze knop dus meteen schrijven. */}
                  <Button variant="secondary" size="md" disabled={!vervangerPerDienst[dienst.id] || wisselBezig === dienst.id || verdeelBezig} inert={netOpen} onClick={() => void zetOver(detail, dienst)}>
                    {wisselBezig === dienst.id ? 'Bezig…' : 'Zet over'}
                  </Button>
                </div>
                </>
              ) : (
                <p className="text-xs font-medium text-slate-500">Nog niet herverdeeld, een admin kan deze dienst overzetten.</p>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
