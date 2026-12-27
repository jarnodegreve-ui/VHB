import { useEffect, useMemo, useState } from 'react';
import { CalendarPlus, ChevronDown, FileText } from 'lucide-react';
import { useLaadfouten } from '../app/collectieStaat';
import { useEigenCodeDiensten, zonderUren } from '../lib/useEigenCodeDiensten';
import { isStaf, type LeaveRequest, type Shift, type SwapRequest, type User } from '../types';
import { serviceNumberOf } from '../lib/format';
import { geruildeDiensten, ruilSleutel } from '../lib/ruilBadge';
import { EmptyState, LijstSkelet, PageHeader, PageShell } from '../components/ui';
import { Button, Segmented } from '../components/primitives';
import { Uitklap, uitklapChevron } from '../components/Uitklap';
import { ToonMeer, useToonMeer } from '../components/ToonMeer';
import { Card } from '../components/Card';
import { CalendarSubscribeModal } from '../components/CalendarSubscribeModal';
import { ActieMenu } from '../components/ActieMenu';
import { cn } from '../lib/ui';
import { planningTelefoon } from '../lib/planningTelefoon';
import { shiftIdsWithConflict } from '../lib/conflicts';
import { isoDate } from '../lib/availability';
import { brusselseMinuten, dienstGereden } from '../../shared/dienstGereden';
import { berekenRoosterUren, formatUren } from '../lib/roosterUren';
import { spiegelStartscherm } from '../lib/dashboardVoorkeuren';
import { formatDatumDMJ, formatSyncedTime } from '../lib/format';
import { downloadRoosterIcs } from '../lib/roosterIcs';
import { openRitblad } from '../lib/ritblad';
import { useMinWidth } from '../lib/useMinWidth';
import { useRouteParam } from '../app/router';
import { LegeLijst } from '../components/illustraties';
import { maandUitParam } from '../components/rooster/roosterMaand';
import type { GroupedShift } from '../components/rooster/roosterDienst';
import { MonthCalendar } from '../components/rooster/MonthCalendar';
import { ShiftList } from '../components/rooster/ShiftList';

/**
 * Breekpunt als React-state (Tailwind `xl` = 1280 px). Onder `xl` kiest de
 * chauffeur lijst óf maand; daarboven staan ze naast elkaar. Lokaal — een
 * gedeelde useMediaQuery ontbreekt nog in src/lib.
 */

export function ScheduleView({ notes = [], user, shifts: allShifts, users = [], leaveRequests = [], swaps = [], isInitialLoad = false, lastSyncedAt = null, planningTot = null, onRequestSwap }: { user: User; shifts: Shift[]; users: User[]; notes?: Array<{ date: string; note: string }>; leaveRequests?: LeaveRequest[]; swaps?: SwapRequest[]; isInitialLoad?: boolean; lastSyncedAt?: number | null; /** Laatste dag waarvoor er planning in het portaal staat (ISO). */ planningTot?: string | null; onRequestSwap?: (shiftId: string) => void }) {
  const [showPast, setShowPast] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  // Lijst of maandgrid — de keuze blijft bewaard (localStorage kan in
  // privacy-modus geblokkeerd zijn, vandaar de try/catch).
  // Maand in de URL: een gedeelde link (`/rooster/2026-10`) opent meteen de
  // maandweergave op die maand, ook als de bewaarde keuze "lijst" is.
  const [maandParam, zetMaandParam] = useRouteParam(0);
  const [weergave, setWeergaveState] = useState<'lijst' | 'maand'>(() => {
    if (maandUitParam(maandParam)) return 'maand';
    try {
      return window.localStorage.getItem('vhb-rooster-weergave') === 'maand' ? 'maand' : 'lijst';
    } catch {
      return 'lijst';
    }
  });
  const setWeergave = (w: 'lijst' | 'maand') => {
    setWeergaveState(w);
    try { window.localStorage.setItem('vhb-rooster-weergave', w); } catch { /* niet erg */ }
  };
  // Vanaf xl staan lijst en maandkalender naast elkaar; de schakelaar is dan
  // overbodig (de bewaarde keuze blijft gelden zodra het scherm weer smaller is).
  const xl = useMinWidth(1280);
  const toonLijst = xl || weergave === 'lijst';
  const toonMaand = xl || weergave === 'maand';

  // Strict eigen diensten; voor het overzicht van alle chauffeurs gaat
  // planner/admin naar Beheer Roosters.
  const myShifts = useMemo(
    () => allShifts.filter((s) => s.driverId === user.id),
    [allShifts, user.id],
  );

  // Laadfout ≠ leeg (26-12): een planning die niet laadde is geen leeg rooster.
  const { mist, kaart } = useLaadfouten('planning', 'leave', 'notities');
  const zonderPlanning = mist('planning');
  const codes = useEigenCodeDiensten(isInitialLoad || zonderPlanning ? null : user, myShifts, leaveRequests, swaps);

  // Set van shift-IDs met een verlofconflict (chauffeur staat ingepland
  // op een dag waarop hij goedgekeurd verlof heeft). Rendert als rode flag.
  const conflictIds = useMemo(
    () => shiftIdsWithConflict(myShifts, leaveRequests),
    [myShifts, leaveRequests],
  );

  // Eigen openstaande ruilaanvragen per shift-id: de chauffeur ziet zo in het
  // rooster meteen welke dienst al "te ruil" staat (en de knop verdwijnt —
  // de server weigert een tweede verzoek voor dezelfde dienst toch met 409).
  const openSwapByShiftId = useMemo(() => {
    const map = new Map<string, SwapRequest>();
    for (const s of swaps) {
      if (s.requesterId !== user.id) continue;
      if (s.status !== 'pending' && s.status !== 'accepted') continue;
      map.set(s.shiftId, s);
    }
    return map;
  }, [swaps, user.id]);
  // Doorgevoerde ruilen per (datum, dienstnummer): de badge "Geruild met X"
  // op de dienst die je van een collega overnam (vraag Jarno 12-09). Bewust
  // op datum + dienst, niet op shift-id: die verandert bij elke import.
  const geruild = useMemo(() => geruildeDiensten(user.id, swaps, users), [swaps, users, user.id]);

  // Groepeer per (datum + dienstnummer) zodat multi-segment diensten
  // (bv. dienst 2304 met 3 blokken) als één kaart met meerdere
  // tijdsvensters tonen i.p.v. drie aparte cards.
  const grouped = useMemo<GroupedShift[]>(() => {
    const byKey = new Map<string, GroupedShift>();
    for (const s of myShifts) {
      const key = `${s.date}__${serviceNumberOf(s)}`;
      const hasConflict = conflictIds.has(s.id);
      const openSwap = openSwapByShiftId.get(s.id);
      const existing = byKey.get(key);
      if (existing) {
        existing.segments.push(s);
        if (s.startTime.localeCompare(existing.earliestStart) < 0) {
          existing.earliestStart = s.startTime;
        }
        if (hasConflict) existing.hasConflict = true;
        if (openSwap && !existing.openSwap) existing.openSwap = openSwap;
      } else {
        byKey.set(key, {
          key,
          date: s.date,
          line: serviceNumberOf(s),
          segments: [s],
          earliestStart: s.startTime,
          hasConflict,
          openSwap,
          geruild: geruild.get(ruilSleutel(s.date, serviceNumberOf(s))),
        });
      }
    }
    for (const dienst of codes.diensten) {
      const { date, code } = dienst;
      const key = ruilSleutel(date, code);
      byKey.set(key, {
        key, date, line: code, zonderUren: zonderUren(dienst),
        segments: [], earliestStart: '', hasConflict: false, geruild: geruild.get(key),
      });
    }
    // Sorteer segmenten chronologisch binnen elke groep
    for (const g of byKey.values()) {
      g.segments.sort((a, b) => a.startTime.localeCompare(b.startTime));
    }
    return Array.from(byKey.values()).sort(
      (a, b) =>
        a.date.localeCompare(b.date) || a.earliestStart.localeCompare(b.earliestStart),
    );
    // conflictIds zit in de body: zonder deze dep blijven de verlof-conflict-
    // vlaggen stale wanneer alleen leaveRequests (en dus conflictIds) wijzigt.
  }, [myShifts, conflictIds, openSwapByShiftId, geruild, codes.diensten]);

  // Splits toekomst / vandaag / verleden — chauffeur wil toekomst zien.
  // isoDate = lokale tijd; toISOString() gaf in BE 's nachts de UTC-dag
  // (off-by-one), waardoor 'vandaag' soms in 'verleden' belandde.
  const today = isoDate(new Date());
  // Een dienst van vandaag is gereden na het einde van haar laatste deel
  // (shared/dienstGereden.ts, J 24-09): dan hoort ze bij het verleden en is
  // er niets meer te ruilen; het dashboard telt haar dan ook niet als volgende.
  const nuMin = brusselseMinuten();
  const gereden = (g: GroupedShift) => dienstGereden({ date: g.date, delen: g.segments }, today, nuMin);
  const upcoming = grouped.filter((g) => !gereden(g));
  const past = grouped.filter(gereden).reverse();
  // Het verleden groeit elke dag aan: de jongste tien, dan tien per tik (15-10).
  const verleden = useToonMeer(past);

  // Geplande uren deze week/maand (punt 15): afgeleid uit de dienstvensters,
  // geen loonberekening (src/lib/roosterUren.ts); de strook zegt dat ook.
  // Alleen voor staf: chauffeurs zagen hier een weektotaal dat als
  // gepresteerde tijd gelezen werd, terwijl het de geplande dienstvensters
  // zijn. Planner/admin houden het (ook per chauffeur in Planning →
  // maandoverzicht).
  const uren = useMemo(() => berekenRoosterUren(myShifts, today), [myShifts, today]);
  const toonUren = isStaf(user.role);
  const planningTel = useMemo(() => planningTelefoon(users), [users]);
  // Startscherm-voorkeur naar de lokale kopie (router leest die bij de start).
  useEffect(() => { spiegelStartscherm(user); }, [user]);

  // Gedeelde export (src/lib/roosterIcs.ts) — ook gebruikt door Instellingen.
  const exportToICS = () => downloadRoosterIcs(user.name, myShifts);

  return (
    <PageShell>
      <PageHeader
        title="Rooster"
        description={
          /* Tot wanneer de planning loopt erbij (puntje Jarno 21-09): zonder
             die regel ziet "nog geen diensten in december" er hetzelfde uit
             als "de planning is nog niet zo ver". De horizon komt van de
             server (header x-planning-tot); ontbreekt hij, dan blijft de
             oude zin staan. */
          [
            upcoming.length > 0
              ? `${upcoming.length} ${upcoming.length === 1 ? 'aankomende dienst' : 'aankomende diensten'}.`
              : 'Persoonlijk overzicht van je komende diensten.',
            planningTot ? `Planning bijgewerkt t/m ${formatDatumDMJ(planningTot)}.` : '',
          ].filter(Boolean).join(' ')
        }
        actions={!zonderPlanning && (
          /* Geen kopknop voor de agenda-koppeling: dat is een eenmalige
             instelling, geen dagelijkse handeling — ze zit in het actiemenu,
             samen met het ritblad van vandaag (afwerking 04-09, nr. 7). */
          <ActieMenu
            label="Meer acties"
            // ml-auto: op mobiel staat de kop-actie links onder de titel en
            // klapte het menu (rechts uitgelijnd) buiten beeld.
            className="ml-auto"
            items={[

              ...(upcoming.some((g) => g.date === today && g.segments.length > 0)
                ? [{ label: 'Ritblad van vandaag', icon: <FileText size={16} />, onClick: () => void openRitblad(today, grouped.filter((g) => g.date === today).map((g) => g.line)) }]
                : []),
              { label: 'Aan agenda toevoegen', icon: <CalendarPlus size={16} />, onClick: () => setCalendarOpen(true) },
            ]}
          />
        )}
      />

      <div className="-mt-2 flex flex-wrap items-center justify-between gap-3 xl:justify-end">
        {/* Weergave-wissel: lijst (default) of persoonlijk maandgrid — alleen
            onder xl; daarboven staan beide naast elkaar. */}
        {/* Gedeelde .glass-segmented-rail, zoals Dienstoverzicht,
            Gebruikersbeheer en Planningscodes. Stond hier als eigen witte
            variant met een andere radius en padding — de enige toggle in de
            app die er anders uitzag. */}
        <Segmented
          label="Weergave"
          className="xl:hidden"
          itemClassName="capitalize"
          waarde={weergave}
          opties={[{ waarde: 'lijst' as const, label: 'lijst' }, { waarde: 'maand' as const, label: 'maand' }]}
          onChange={setWeergave}
        />
        {lastSyncedAt && (
          // Eén regel met de schakelaar ernaast (dichtheidsronde 22-09): met de
          // sleep-hint erbij brak dit op een telefoon naar een eigen regel en
          // stonden er vier lagen kop boven de eerste dienst. Omlaag slepen
          // blijft werken; de hint staat nog op de schermen zonder schakelaar.
          <p className="text-xs font-medium text-slate-500 tabular-nums">Bijgewerkt om {formatSyncedTime(lastSyncedAt)}</p>
        )}
      </div>

      {/* Stille urenstrook: geen kaart, één regel micro-tekst. Het label
          "geplande uren, geen loonberekening" is verplicht: dit zijn de
          dienstvensters uit de planning, geen gepresteerde of betaalde uren. */}
      {toonUren && !isInitialLoad && myShifts.length > 0 && (
        <p className="-mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-0.5" aria-label="Geplande uren">
          <span className="text-xs font-semibold text-slate-600 tabular-nums">
            deze week {formatUren(uren.weekMinuten)} · deze maand {formatUren(uren.maandMinuten)} · {uren.maandDienstdagen} {uren.maandDienstdagen === 1 ? 'dag' : 'dagen'} met dienst
          </span>
          <span className="sr-only">, </span>
          {/* Gewone metatekst: in hoofdletters schreeuwde deze voetnoot harder dan de uren zelf. */}
          <span className="text-xs font-medium text-slate-500">geplande uren, geen loonberekening</span>
        </p>
      )}

      <CalendarSubscribeModal open={calendarOpen} onClose={() => setCalendarOpen(false)} onDownload={exportToICS} />

      {codes.melding && <p role="status" className="text-body-sm text-slate-600">{codes.melding}</p>}
      {!isInitialLoad && kaart}
      {isInitialLoad ? (
        // Dezelfde lijstkaart als de terugval van dit scherm (skeletVoor
        // → ViewLoader): één rijvorm van terugval tot scherm.
        <LijstSkelet />
      ) : zonderPlanning || (grouped.length === 0 && !codes.bekend) ? null : grouped.length === 0 ? (
        <EmptyState illustratie={<LegeLijst />} title="Nog geen diensten gepland" message="Zodra de planner het rooster publiceert, verschijnen je diensten hier, je krijgt er een melding van." />
      ) : (
        /* xl+: lijst links, maandkalender rechts (elk 50 %). De lijst gebruikt
           dan de compacte kaartvorm — de brede tabel past niet in een halve
           kolom. Daaronder: één van beide, via de schakelaar hierboven. */
        <div className={cn(xl && 'grid grid-cols-2 items-start gap-5')}>
          {toonLijst && (
            <div>
              {/* Toekomst. Alleen diensten in het verleden (11-11): de lijst was
                  dan leeg op "Toon verleden" na, en dat las als een scherm dat
                  niet geladen was. Eén stille kaart, zoals "Geen dienst
                  ingepland" op Mijn dag, met de planningshorizon erbij als de
                  server die meegaf. */}
              {upcoming.length > 0 ? (
                <ShiftList shifts={upcoming} today={today} noteFor={(d) => notes.find((n) => n.date === d)?.note} onRequestSwap={onRequestSwap} compact={xl} planningTel={planningTel} />
              ) : codes.bekend && (
                <Card tone="muted" padding="sm">
                  <p className="text-md font-semibold text-slate-800">Geen komende diensten gepland.</p>
                  {planningTot && (
                    <p className="mt-0.5 text-body-sm text-slate-500">De planning loopt tot en met {formatDatumDMJ(planningTot)}.</p>
                  )}
                </Card>
              )}

              {/* Verleden — collapsed by default */}
              {past.length > 0 && (
                <div className="mt-6">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="-ml-3"
                    aria-expanded={showPast}
                    onClick={() => setShowPast((v) => !v)}
                    icon={<ChevronDown size={14} className={uitklapChevron(showPast)} />}
                  >
                    {showPast ? 'Verberg' : 'Toon'} verleden ({past.length})
                  </Button>
                  <Uitklap open={showPast}>
                    <div className="mt-4 opacity-60">
                      <ShiftList shifts={verleden.zichtbaar} today={today} compact={xl} planningTel={planningTel} />
                    </div>
                    <ToonMeer los woord="oudere" className="mt-3" getoond={verleden.getoond} totaal={verleden.totaal} volgende={verleden.volgende} onMeer={verleden.meer} />
                  </Uitklap>
                </div>
              )}
            </div>
          )}
          {toonMaand && (
            <MonthCalendar
              groups={grouped}
              codesBekend={codes.bekend && !mist('leave')}
              today={today}
              leaves={leaveRequests.filter((l) => l.userId === user.id)}
              noteFor={(d) => notes.find((n) => n.date === d)?.note}
              onRequestSwap={onRequestSwap}
              maandParam={maandParam}
              onMaandParam={zetMaandParam}
              planningTel={planningTel}
              planningTot={planningTot}
              detailVandaag={!(xl && toonLijst)}
            />
          )}
        </div>
      )}
    </PageShell>
  );
}
