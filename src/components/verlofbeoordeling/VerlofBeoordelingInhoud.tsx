import { type ReactNode } from 'react';
import { telDiensten } from '../../lib/dienstTelling';
import { AlertTriangle } from 'lucide-react';
import type { LeaveRequest, Shift, User } from '../../types';
import { cn } from '../../lib/ui';
import { verlofBalans, verlofDagen } from '../../lib/leaveBalance';
import { shiftsConflictingWithLeave } from '../../lib/conflicts';
import { aantal, formatLeaveType, formatPeriodeDMJ, formatShortDay } from '../../lib/format';
import { type VerlofLimieten } from '../../../shared/schemas/verlofLimieten';
import { Avatar } from '../Avatar';
import { Card } from '../Card';
import { Badge, MicroLabel, StatusBadge } from '../primitives';
import { DagenNietZeker } from '../verlof/DagenNietZeker';
import { afwezigenInPeriode, aanvragerNaam, bevatVrijeDag, dagenBovenVerlofLimiet, dagenVan, zonderZiekte } from './verlofDagen';

/** Zoveel namen toont "Dekking deze periode", daarna "+ n anderen". */
const DEKKING_NAMEN_MAX = 6;

export type VerlofBeoordelingContext = {
  users: User[];
  shifts: Shift[];
  /** Volledige lijst (mét ziekte): het saldo rekent op alles, de dekking filtert zelf. */
  leaveRequests: LeaveRequest[];
  limieten: VerlofLimieten;
};

/** De context van de aanvraag: badges, periode, saldo, dekking, limiet, conflicten, toelichting.
 *  `wachtrij` = een blok van het scherm zelf tussen de limiet en de conflicten
 *  (Verlof: "Ook aangevraagd voor deze periode"); het wisselt mee met de aanvraag. */
export function VerlofBeoordelingInhoud({ aanvraag, users, shifts, leaveRequests, limieten, wachtrij }: VerlofBeoordelingContext & { aanvraag: LeaveRequest; wachtrij?: ReactNode }) {
  const reviewLeave = aanvraag;
  const verlofRequests = zonderZiekte(leaveRequests);
  const requester = users.find((u) => u.id === reviewLeave.userId);
  const conflictShifts = shiftsConflictingWithLeave(shifts, reviewLeave);
  // Geen Math.max(1, …): een periode van alleen zondagen is écht 0
  // verlofdagen, en dat moet de beoordelaar ook zo zien.
  const dayCount = verlofDagen(reviewLeave.startDate, reviewLeave.endDate);
  const requestYear = parseInt(reviewLeave.startDate.slice(0, 4), 10);
  const balance = verlofBalans(leaveRequests, reviewLeave.userId, requestYear, requester);
  const exceeds = reviewLeave.type === 'betaald_verlof'
    && balance.betaaldGebruikt + dayCount > balance.betaaldBudget;
  // Eén uitkomst voor de badge bovenaan en de kaart met de dagen verderop.
  const bovenLimiet = dagenBovenVerlofLimiet({ verlofRequests, users, limieten }, reviewLeave.startDate, reviewLeave.endDate, String(reviewLeave.userId));
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={reviewLeave.status} stil />
        <Badge tone="slate">{formatLeaveType(reviewLeave.type)}</Badge>
        {conflictShifts.length > 0 && (() => {
          // Diensten tellen, geen delen: een gesplitste dienst is één dienst.
          const n = telDiensten(conflictShifts);
          return (
            <Badge tone="red" icon={<AlertTriangle size={12} />}>
              {n} {n === 1 ? 'dienst' : 'diensten'} ingepland
            </Badge>
          );
        })()}
        {/* De beslisknoppen staan altijd in beeld, de limietkaart staat onder
            de namen van Dekking en dus vaak onder de vouw van het paneel: het
            signaal zelf staat daarom ook hier, zonder scrollen te zien. */}
        {bovenLimiet.length > 0 && (
          <Badge tone="red" icon={<AlertTriangle size={12} />}>Boven de limiet</Badge>
        )}
      </div>

      <Card tone="muted" padding="sm">
        <MicroLabel className="text-slate-600">Periode</MicroLabel>
        <p className="mt-1.5 text-sm font-semibold text-slate-800 tabular-nums">
          {formatPeriodeDMJ(reviewLeave.startDate, reviewLeave.endDate)}
          <span className="ml-2 font-medium text-slate-500">({dayCount} {dayCount === 1 ? 'verlofdag' : 'verlofdagen'})</span>
        </p>
        {bevatVrijeDag(reviewLeave.startDate, reviewLeave.endDate) && (
          <p className="mt-1 text-xs font-normal text-slate-500">Zondagen en feestdagen tellen niet mee als verlofdag.</p>
        )}
        <DagenNietZeker className="mt-1" />
      </Card>

      {/* Saldo-context van de aanvrager: beslis met het budget in beeld. */}
      {/* Rood alleen als het budget overschreden wordt; een saldo dat
          klopt is informatie en blijft neutraal (afwerking 04-09, nr. 6). */}
      {reviewLeave.type === 'betaald_verlof' && (
        <Card tone={exceeds ? 'danger' : 'muted'} padding="none" className="px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <MicroLabel className={exceeds ? 'text-red-700' : 'text-slate-600'}>
              Verlofsaldo {requestYear}
            </MicroLabel>
            <span className={cn('text-sm font-semibold tabular-nums', exceeds ? 'text-red-700' : 'text-slate-800')}>
              {balance.betaaldGebruikt + dayCount} / {balance.betaaldBudget}
            </span>
          </div>
          <p className="mt-1 text-xs font-normal text-slate-600">
            {exceeds
              ? `Deze aanvraag gaat ${balance.betaaldGebruikt + dayCount - balance.betaaldBudget} ${balance.betaaldGebruikt + dayCount - balance.betaaldBudget === 1 ? 'dag' : 'dagen'} over het jaarbudget.`
              : `Na goedkeuring resteren ${balance.betaaldBudget - balance.betaaldGebruikt - dayCount} dagen.`}
          </p>
        </Card>
      )}

      {/* Dekkingsimpact: hoeveel andere chauffeurs hebben deze periode al
          goedgekeurd verlof (ziekte telt bewust niet mee). */}
      {(() => {
        // Eén bron voor het aantal en voor de namen eronder (ronde 6).
        const personen = afwezigenInPeriode(verlofRequests, reviewLeave);
        const overlap = personen.flat();
        const uniqueOthers = personen.length;
        if (uniqueOthers === 0) return null;
        let peak = 0;
        for (const iso of dagenVan(reviewLeave.startDate, reviewLeave.endDate)) {
          const c = overlap.filter((r) => r.startDate <= iso && r.endDate >= iso).length;
          if (c > peak) peak = c;
        }
        const meer = uniqueOthers - DEKKING_NAMEN_MAX;
        return (
          <Card tone="muted" padding="none" className="px-4 py-3">
            <MicroLabel className="text-slate-600">Dekking deze periode</MicroLabel>
            <p className="mt-1 text-xs font-normal text-slate-600">
              {uniqueOthers === 1 ? 'Er is al 1 andere chauffeur' : `Er zijn al ${uniqueOthers} andere chauffeurs`} met goedgekeurd verlof in deze periode{peak > 1 ? `, tot ${peak} tegelijk op de drukste dag` : ''}.
            </p>
            {/* Wie dat zijn, met hun periode: de beslisser moest ze anders in
                de kalender eronder gaan opzoeken. */}
            <ul className="mt-2.5 space-y-2">
              {personen.slice(0, DEKKING_NAMEN_MAX).map((periodes) => {
                const naam = aanvragerNaam(users, periodes[0]);
                return (
                  <li key={periodes[0].userId} className="flex items-center gap-2.5">
                    <Avatar naam={naam} size="sm" />
                    <div className="min-w-0">
                      <p className="truncate text-body-sm font-semibold text-slate-800">{naam}</p>
                      <p className="text-xs font-normal text-slate-500 tabular-nums">{periodes.map((r) => formatPeriodeDMJ(r.startDate, r.endDate)).join(', ')}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
            {meer > 0 && <p className="mt-2 text-xs font-medium text-slate-500">+ {aantal(meer, 'andere', 'anderen')}</p>}
          </Card>
        );
      })()}

      {/* Verloflimiet (instelbaar sinds 09-09): rood zodra goedkeuren
          ergens in de periode te veel chauffeurs tegelijk vrij zet. */}
      {(() => {
        const boven = bovenLimiet;
        if (boven.length === 0) return null;
        return (
          <Card tone="danger" padding="none" className="px-4 py-3">
            <MicroLabel className="text-red-700">Boven de verloflimiet</MicroLabel>
            <p className="mt-1 text-xs font-normal text-red-700">
              Na goedkeuring zitten er op {boven.length} {boven.length === 1 ? 'dag' : 'dagen'} te veel chauffeurs tegelijk vrij: {boven.slice(0, 3).map((d) => `${formatShortDay(d.dag)} ${d.afwezig} van ${d.limiet}`).join(', ')}{boven.length > 3 ? ', …' : ''}.
            </p>
          </Card>
        );
      })()}

      {wachtrij}

      {conflictShifts.length > 0 && (
        <div>
          <MicroLabel className="text-red-700">Conflict met planning</MicroLabel>
          <div className="mt-2 space-y-1.5">
            {conflictShifts.slice(0, 5).map((s) => (
              <div key={s.id} className="flex items-center justify-between rounded-lg bg-red-50 border border-red-100 px-3 py-2 text-xs">
                <span className="font-semibold text-slate-800 tabular-nums">{formatShortDay(s.date)}</span>
                <span className="font-medium text-slate-600 tabular-nums">Dienst {s.line} · {s.startTime}–{s.endTime}</span>
              </div>
            ))}
            {conflictShifts.length > 5 && (
              <p className="text-xs font-medium text-slate-500">+ {conflictShifts.length - 5} andere diensten in deze periode.</p>
            )}
          </div>
          <p className="mt-2 text-xs font-normal text-slate-500">Bij goedkeuring moeten deze diensten herverdeeld worden.</p>
        </div>
      )}

      {reviewLeave.comment && (
        <div>
          <MicroLabel>Toelichting van de aanvrager</MicroLabel>
          <p className="mt-2 whitespace-pre-wrap rounded-xl bg-surface-soft border border-hairline-subtle px-4 py-3 text-body font-normal text-slate-700">
            {reviewLeave.comment}
          </p>
        </div>
      )}

      {/* Reden van de beslisser bij een afwijzing (wens Jarno 22-09). */}
      {reviewLeave.status === 'rejected' && reviewLeave.beslisReden && (
        <div>
          <MicroLabel className="text-red-700">Reden van afwijzing</MicroLabel>
          <p className="mt-2 whitespace-pre-wrap rounded-xl bg-red-50 border border-red-100 px-4 py-3 text-body font-normal text-slate-700">
            {reviewLeave.beslisReden}
          </p>
        </div>
      )}
    </div>
  );
}
