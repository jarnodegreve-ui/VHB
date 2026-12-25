import { ChevronRight as ChevronRightSmall } from 'lucide-react';
import type { LeaveRequest, Shift, User } from '../../types';
import type { VerlofLimieten } from '../../../shared/schemas/verlofLimieten';
import { formatPeriodeDMJ } from '../../lib/format';
import { ookAangevraagd, volgendeWachtende } from '../../lib/verlofWachtrij';
import { Avatar } from '../Avatar';
import { MicroLabel, Pressable } from '../primitives';
import { aanvragerNaam, VerlofBeoordeling } from '../VerlofBeoordeling';
import type { VerlofBeslissen } from './useVerlofBeslissen';

type Props = VerlofBeslissen & {
  users: User[];
  shifts: Shift[];
  leaveRequests: LeaveRequest[];
  limieten: VerlofLimieten;
  today: string;
  isPlanner: boolean;
};

/** Beoordeling in het gedeelde DetailPaneel (src/components/VerlofBeoordeling.tsx):
 *  volledige context (saldo, dekking, conflicten, toelichting) + beslissing
 *  zonder paginawissel. Op desktop bovenaan de linkerkolom, op mobiel een
 *  SlideOver. De verlofkalender toont sinds punt 16 dezelfde beoordeling. */
export function VerlofBeoordelingPaneel({
  link, reviewLeave, setReviewLeave, plannerPending, beslist, wachtendRef, getoondRef, hierRef,
  handleStatusUpdate, handleCancel, setHistoryLeave, users, shifts, leaveRequests, limieten, today, isPlanner,
}: Props) {
  // Wie voor dezelfde periode nog op een antwoord wacht (ronde 6): wie hier
  // goedkeurt, beslist mee over hen. Uit dezelfde lijst als "Wachtend op
  // goedkeuring", de oudste aanvraag eerst. Elke regel wisselt het paneel
  // via de recordnavigatie (replace, geen extra stap in de historiek); de
  // beslisknoppen zijn daarna even inert (VerlofBeoordelingKnoppen).
  const ook = reviewLeave ? ookAangevraagd(plannerPending, reviewLeave) : [];
  return (
    <VerlofBeoordeling
      aanvraag={reviewLeave}
      users={users}
      shifts={shifts}
      leaveRequests={leaveRequests}
      limieten={limieten}
      today={today}
      isPlanner={isPlanner}
      wachtrij={ook.length > 0 && (
        <div>
          <MicroLabel className="text-slate-600">Ook aangevraagd voor deze periode</MicroLabel>
          <ul className="mt-2 space-y-1.5">
            {ook.map((r) => {
              const naam = aanvragerNaam(users, r);
              return (
                <li key={r.id}>
                  {/* Zelfde rij als in "Wachtend op goedkeuring": het is dezelfde aanvraag. */}
                  <Pressable
                    onClick={() => link.open(r.id)}
                    className="group flex w-full items-center gap-3 rounded-xl bg-surface-row ring-1 ring-hairline px-3.5 py-2.5 hover:bg-surface-row-hover hover:ring-hairline-strong"
                  >
                    <Avatar naam={naam} size="md" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-md font-semibold text-slate-800">{naam}</span>
                      <span className="mt-px block truncate text-xs font-normal text-slate-500 tabular-nums">{formatPeriodeDMJ(r.startDate, r.endDate)}</span>
                    </span>
                    <ChevronRightSmall size={14} className="shrink-0 text-slate-300 transition-colors group-hover:text-slate-600" />
                  </Pressable>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      onClose={() => setReviewLeave(null)}
      // Het paneel beweegt pas ná het antwoord (fase 2): de knop toont
      // intussen `bezig`. Geslaagd = door naar de volgende wachtende in de
      // volgorde van de lijst zoals ze bij de klik stond (ronde 6); was dit
      // de laatste, mislukte de beslissing (fout, 409), koos de beslisser
      // intussen zelf een andere aanvraag of verliet hij het scherm, dan
      // sluit het paneel zoals altijd.
      //
      // En alleen waar de bevestiging ("Verlof goedgekeurd: …") de kop van
      // het paneel vrijlaat, anders ligt ze 4,2 s over de naam van de
      // VOLGENDE aanvraag terwijl Goedkeuren alweer werkt. Gemeten op 11-11
      // (Chromium en WebKit, zelfde cijfers): onder 768 px staat de toast
      // onderaan, ver van de kop; van 768 tot 1023 px ligt hij over naam,
      // datum en sluitknop van de SlideOver; van 1024 tot 1194 px overlapt
      // hij de kaart nog horizontaal (toast vanaf venster − 400, kaart tot
      // 695 + 7/12 × (venster − 1024)) en raakt hij de kop op een gescrolde
      // pagina; vanaf 1195 px staat hij ernaast, waar de pagina ook staat
      // en hoeveel toasts er ook zijn. Tussen 768 en 1194 px sluit het
      // paneel dus na elke beslissing, zoals vroeger. Gelezen ná het
      // antwoord, niet bij het laden: een venster kan versleept zijn. Wijzigt
      // de zijbalk, het raster of de toast, meet dan opnieuw
      // (e2e/deeplinks-verlof-beslissen.spec.ts faalt eerst).
      onDecide={async (id, status, seenStatus, reden) => {
        const volgorde = plannerPending.map((r) => r.id);
        const ok = await handleStatusUpdate(id, status, seenStatus, reden);
        // Dezelfde tik als de nieuwe collectie: de rij staat nog even met
        // haar nieuwe status in de lijst. De klik viel in het paneel, dus
        // alleen de tijd telt.
        if (ok === true) beslist.houdVast(id);
        const breed = (px: number) => window.matchMedia(`(min-width: ${px}px)`).matches;
        const kopVrij = !breed(768) || breed(1195);
        const volgende = ok === true && hierRef.current && getoondRef.current === id && kopVrij
          ? volgendeWachtende(volgorde, id, wachtendRef.current.map((r) => r.id))
          : null;
        if (volgende) link.open(volgende);
        else setReviewLeave(null);
      }}
      onCancel={handleCancel}
      onHistoriek={setHistoryLeave}
    />
  );
}
