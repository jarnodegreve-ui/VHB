import { motion } from 'motion/react';
import { ChevronRight as ChevronRightSmall, Plus, X } from 'lucide-react';
import { isRijdend, teltInVerlofbezetting } from '../../types';
import type { LeaveRequest, User } from '../../types';
import { limietVoorDag, type VerlofLimieten } from '../../../shared/schemas/verlofLimieten';
import { formatDateHuman, formatLeaveType, formatPeriodeDMJ, WEEKDAY_SHORT_MON } from '../../lib/format';
import { cn } from '../../lib/ui';
import { bezettingVanDag } from '../../lib/verlofBezetting';
import { bezettingCelTekst, verlofDagStand } from '../../lib/verlofDagStand';
import { Avatar } from '../Avatar';
import { Card } from '../Card';
import { MaandNavigatie, MaandWissel } from '../MaandNavigatie';
import { Badge, Button, IconButton, microLabelClass } from '../primitives';
import type { VerlofBeslissen } from './useVerlofBeslissen';
import type { VerlofMaand } from './useVerlofMaand';

// De bezetting per dag (vrij, deels vrij, volzet, geen verlof mogelijk) staat
// in src/lib/verlofBezetting.ts; de legende hieronder volgt dezelfde vier.
// De stip in de dagcel is één kleur per staat, met de tekst in aria-label
// en title, zodat de staat nooit alleen aan de kleur te lezen is.
export const BEZETTING_STIP: Record<ReturnType<typeof bezettingVanDag>, string> = {
  geen: 'bg-slate-400', vrij: 'bg-emerald-500', deels: 'bg-amber-500', volzet: 'bg-red-500',
};

type Props = VerlofMaand & Pick<VerlofBeslissen, 'setReviewLeave' | 'handleCancel'> & {
  user: User;
  users: User[];
  /** Zonder ziekte: die telt in de kalender nergens mee. */
  verlofRequests: LeaveRequest[];
  isPlanner: boolean;
  today: string;
  limieten: VerlofLimieten;
  limietenGeladen: boolean;
  bezettingServer: Record<string, number>;
  /** De aanvraag die iemand aan het invullen is: haar periode staat ook in deze kalender getekend. */
  showRequestModal: boolean;
  formData: { startDate: string; endDate: string };
  uitersteDag: string;
  handleCalendarDateClick: (dateStr: string) => void;
  openAanvraagVanaf: (dag: string) => void;
};

/** De kalender van Verlof met eronder de kaart van de gekozen dag. Verplaatst uit LeaveManagementView.tsx. Deze kaart
 *  houdt zelf niets bij: het aanvraagvenster gebruikt dezelfde maand en dezelfde periode, dus die wonen in het scherm. */
export function VerlofKalenderKaart({
  selectedDate, setSelectedDate, viewMonth, toonMaand, monthName, veeg, goToCurrentMonth, setReviewLeave, handleCancel,
  user, users, verlofRequests, isPlanner, today, limieten, limietenGeladen, bezettingServer,
  showRequestModal, formData, uitersteDag, handleCalendarDateClick, openAanvraagVanaf,
}: Props) {
  const isCurrentMonth = (() => {
    const now = new Date();
    return viewMonth.getFullYear() === now.getFullYear() && viewMonth.getMonth() === now.getMonth();
  })();

  const isDateWithinDraftRange = (dateStr: string) => {
    if (!showRequestModal || !formData.startDate) return false;
    if (!formData.endDate) return dateStr === formData.startDate;
    return dateStr >= formData.startDate && dateStr <= formData.endDate;
  };

  const isDraftBoundary = (dateStr: string) =>
    showRequestModal && (dateStr === formData.startDate || dateStr === formData.endDate);

  const getRequestsForDate = (dateStr: string) =>
    verlofRequests.filter((r) => {
      const start = new Date(r.startDate);
      const end = new Date(r.endDate);
      const current = new Date(dateStr);
      if (r.status !== 'approved' || current < start || current > end) return false;
      const requester = users.find((u) => u.id === r.userId);
      const isBeheerder = requester?.name.toLowerCase() === 'beheerder';
      const isMe = r.userId === user.id;
      if (isBeheerder && !isMe) return false;
      // De bezetting gaat over rijdend personeel: een technieker vraagt wel
      // verlof aan, maar telt niet mee in de limiet (Jarno 09-09).
      if (requester && !isRijdend(requester.role) && !isMe) return false;
      return true;
    });
  /** Bezetting van een dag voor de verloflimiet: de verlofrijen van die dag
   *  zonder de flexi-jobs (Jarno 14-09). Een flexi staat wél in de daglijst
   *  (hij is écht afwezig), maar maakt de dag niet voller: hij vult in en
   *  bezet geen vaste dienst. */
  const bezettingOp = (dateStr: string) => {
    // Niet-staf heeft de verlofrijen van anderen niet (privacy in GET
    // /api/leave) en gebruikt de aantallen van GET /api/leave/bezetting;
    // lokaal rekenen zou hier altijd op "Vrij" uitkomen.
    if (!isPlanner) return bezettingServer[dateStr] ?? 0;
    return getRequestsForDate(dateStr).filter((r) => {
      const requester = users.find((u) => u.id === r.userId);
      return !requester || teltInVerlofbezetting(requester);
    }).length;
  };

  // === Voor wie verlof aanvraagt (geen staf): de dag zegt of het kan (ronde 6, punt 13) ===
  // De stand van de gekozen dag in woorden, met dezelfde twee getallen als de
  // stip in de cel. Gaf de server voor die dag geen aantal (nog niet geladen,
  // laden mislukt) of zijn de limieten niet van de server gekomen, dan is er
  // geen stand: geen van de twee getallen wordt geraden.
  const dagStand = !isPlanner && selectedDate && limietenGeladen
    ? verlofDagStand(bezettingServer[selectedDate], limietVoorDag(limieten, selectedDate))
    : null;
  // Aanvragen vanaf de gekozen dag kan waar het bereikraster de dag ook laat
  // kiezen: vanaf vandaag, tot en met de uiterste verlofdag. Een volzette dag
  // hoort daarbij, verlof wordt niet geblokkeerd. Alleen op een dag met limiet
  // 0 staat de knop er niet: "Geen verlof mogelijk op deze dag" met eronder
  // "Verlof aanvragen vanaf deze dag" spreekt zichzelf tegen. In het venster
  // blijft ook die dag kiesbaar (een periode mag over een zondag lopen).
  // Op de limiet zelf en niet op de stand: die is er pas als de telling binnen
  // is, en de knop mag niet eerst verschijnen en dan verdwijnen. Om dezelfde
  // reden wacht hij op de echte limieten: met de standaard van 2 stond hij
  // even onder een zondag en verdween dan. Komen de limieten niet, dan blijft
  // "Verlof aanvragen" bovenaan de weg.
  const magVanafDag = !isPlanner && limietenGeladen && !!selectedDate && selectedDate >= today && selectedDate <= uitersteDag && limietVoorDag(limieten, selectedDate) > 0;

  const daysInMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 0).getDate();
  const firstDayOfMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), 1).getDay();
  const calendarDays = [];
  const startOffset = firstDayOfMonth === 0 ? 6 : firstDayOfMonth - 1;
  for (let i = 0; i < startOffset; i++) calendarDays.push(null);
  for (let i = 1; i <= daysInMonth; i++) calendarDays.push(i);

  return (
    <>
      <Card padding="lg">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
          <MaandNavigatie label={monthName} labelClassName="min-w-36" veeg={veeg}>
            {!isCurrentMonth && (
              <Button variant="secondary" size="sm" className="ml-1" onClick={goToCurrentMonth}>
                Vandaag
              </Button>
            )}
          </MaandNavigatie>
          {/* Legende als stille chips — zelfde puntjes als in de dagcellen
              (kleuren en titels: Jarno 08-09). */}
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="emerald" stil>Vrij</Badge>
            <Badge tone="amber" stil>Deels vrij</Badge>
            <Badge tone="red" stil>Volzet</Badge>
            <Badge tone="slate" stil>Geen verlof mogelijk</Badge>
            {isPlanner && (
              <span className="text-xs font-medium text-slate-500">
                Limiet {limieten.standaard} tegelijk{limieten.periodes.length > 0 ? `, ${limieten.periodes.length} uitzonderingsperiode${limieten.periodes.length === 1 ? '' : 's'}` : ''}
              </span>
            )}
          </div>
        </div>
        {/* Het raster wisselt van maand met richting en volgt op touch de
            vinger (MaandWissel, zoals het Rooster). Geen eigen bovenmarge:
            de knip van MaandWissel heft zijn 4 px speling zelf op, zodat het
            raster staat waar het stond. Onderaan dezelfde speling (marge +
            padding, samen nul): waar de browser `overflow-clip-margin` niet
            kent, knipte de knip anders de focusring van de onderste rij af.
            De vertrekkende maand blijft ±150 ms aanklikbaar: haar dagen
            openen alleen het dagdetail hieronder. */}
        <MaandWissel sleutel={toonMaand} veeg={veeg} className="-mb-1 pb-1">
        <div className="grid grid-cols-7 gap-3" data-verlofmaand={toonMaand}>
          {WEEKDAY_SHORT_MON.map((d) => <div key={d} className={cn(microLabelClass, 'text-center mb-2')}>{d}</div>)}
          {calendarDays.map((day, i) => {
            if (day === null) return <div key={`empty-${i}`} />;
            const dateStr = `${viewMonth.getFullYear()}-${(viewMonth.getMonth() + 1).toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`;
            const occupancyCount = bezettingOp(dateStr);
            const limiet = limietVoorDag(limieten, dateStr);
            const bezetting = bezettingVanDag(occupancyCount, limiet);
            const statusColor = BEZETTING_STIP[bezetting];
            const bezettingTekst = bezettingCelTekst(occupancyCount, limiet);
            const isSelected = selectedDate === dateStr;
            const isInDraftRange = isDateWithinDraftRange(dateStr);
            const isDraftEdge = isDraftBoundary(dateStr);
            return (
              // rauw: kalender-dagcel (eigen selectie-/bereik-stijl)
              <button
                key={day}
                onClick={() => handleCalendarDateClick(dateStr)}
                aria-label={`${day}: ${bezettingTekst}`}
                title={bezettingTekst}
                className={cn(
                  'aspect-square rounded-2xl border transition-colors flex flex-col items-center justify-center relative group',
                  // Gekozen dag en getekend bereik = neutraal (punt 4): gedempt vlak, hairline-ladder, carbon cijfer.
                  isSelected && 'border-hairline-strong bg-surface-muted',
                  !isSelected && !isInDraftRange && 'border-hairline-subtle hover:border-hairline bg-surface-white',
                  isInDraftRange && 'border-hairline bg-surface-muted',
                  isDraftEdge && 'border-hairline-strong bg-surface-muted ring-1 ring-hairline-strong'
                )}
              >
                <span className={cn('text-sm font-semibold tabular-nums transition-colors', (isSelected || isInDraftRange) ? 'text-slate-900' : 'text-slate-500 group-hover:text-slate-600')}>{day}</span>
                <div className={cn('w-1.5 h-1.5 rounded-full mt-1.5', statusColor)} aria-hidden="true" />
              </button>
            );
          })}
        </div>
        </MaandWissel>
      </Card>

      {selectedDate && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
          <Card padding="lg">
            {/* Bewust geen CardHeader: die zet de aside op mobiel ónder de
                titel, en een sluitknop hoort rechts naast de kop te blijven. */}
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-card-title">Verlof op {formatDateHuman(selectedDate)}</h3>
              <IconButton label="Sluiten" variant="ghost" size="sm" onClick={() => setSelectedDate(null)}><X size={18} /></IconButton>
            </div>
            <div className="space-y-3">
              {/* Wie geen staf is ziet geen namen van collega's, wel de stand
                  van de dag: dezelfde bron als de stip in de cel, in woorden.
                  Zonder aantal van de server geen stand, nooit "vrij" raden. */}
              {dagStand && (
                <p data-dagstand={dagStand.bezetting} className="flex items-center gap-2 text-md font-semibold text-slate-800">
                  <span className={cn('h-2 w-2 shrink-0 rounded-full', BEZETTING_STIP[dagStand.bezetting])} aria-hidden="true" />
                  {dagStand.tekst}
                </p>
              )}
              {!isPlanner && !dagStand && <p className="text-body-sm text-slate-500">De bezetting van deze dag is niet geladen.</p>}
              {getRequestsForDate(selectedDate).length > 0 ? getRequestsForDate(selectedDate).map((req) => {
                const requester = users.find((u) => u.id === req.userId);
                return (
                  <Card key={req.id} tone="muted" padding="none" className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                    {/* rauw: rij-inhoud (naam + type + periode + chevron) als knop naast de snelle actie — opent het detailpaneel */}
                    <button
                      type="button"
                      onClick={() => setReviewLeave(req)}
                      className="group flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <Avatar naam={requester?.name ?? 'Onbekend'} size="lg" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-md font-semibold text-slate-800">{requester?.name}</p>
                        <p className="text-xs font-medium text-slate-500 tabular-nums">{formatLeaveType(req.type)} · {formatPeriodeDMJ(req.startDate, req.endDate)}</p>
                      </div>
                      <ChevronRightSmall size={14} className="shrink-0 text-slate-300 transition-colors group-hover:text-slate-600" />
                    </button>
                    {isPlanner && (
                      <Button variant="danger" size="sm" onClick={() => handleCancel(req.id)}>
                        Annuleren
                      </Button>
                    )}
                  </Card>
                );
              }) : isPlanner && <p className="text-center py-4 text-body-sm text-slate-500">Geen afwezigen op deze dag.</p>}
              {magVanafDag && (
                <Button variant="secondary" full icon={<Plus size={16} />} onClick={() => openAanvraagVanaf(selectedDate)}>
                  Verlof aanvragen vanaf deze dag
                </Button>
              )}
            </div>
          </Card>
        </motion.div>
      )}
    </>
  );
}
