import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeftRight, Clock, FileText } from 'lucide-react';
import { RuilIcoon } from '../RuilIcoon';
import { type LeaveRequest } from '../../types';
import { isoWeekOf } from '../../lib/week';
import { typedagLabel } from '../../lib/typedag';
import { leaveChip, leaveDayTint, leaveDot } from '../../lib/statusColors';
import { formatLeaveType, hoofdletter, tijdvak } from '../../lib/format';
import { ruilBadgeLabel } from '../../lib/ruilBadge';
import { Badge, Button, Chip, MicroLabel, microLabelClass } from '../primitives';
import { Card } from '../Card';
import { MaandNavigatie, MaandWissel } from '../MaandNavigatie';
import { useMaandVeeg } from '../../lib/useMaandVeeg';
import { cn } from '../../lib/ui';
import { isoDate } from '../../lib/availability';
import { formatDuration } from '../../lib/shiftTime';
import { brusselseMinuten, dienstGereden } from '../../../shared/dienstGereden';
import { minutenPerDag } from '../../lib/roosterUren';
import { formatDatumDMJ, formatDayLong, formatMaand, WEEKDAY_SHORT_MON } from '../../lib/format';
import { openRitblad } from '../../lib/ritblad';
import { navigeer } from '../../app/router';
import { type GroupedShift, formatShiftDate, openSwapLabel, openSwapTone } from './roosterDienst';
import { ConflictUitweg } from './ConflictUitweg';
import { maandUitParam, maandNaarParam } from './roosterMaand';

// --- Subcomponent: persoonlijk maandgrid (diensten + verlof + typedagen) ---

export function MonthCalendar({
  groups,
  codesBekend,
  today,
  leaves,
  noteFor,
  onRequestSwap,
  maandParam,
  onMaandParam,
  planningTel,
  planningTot = null,
  detailVandaag = true,
}: {
  groups: GroupedShift[];
  codesBekend: boolean;
  today: string;
  /** Het dagdetail ook voor vandaag tonen. Op xl staat de lijst ernaast en is
   *  vandaag daar al de eerste kaart (L, 24-09); een andere gekozen dag krijgt
   *  zijn detail wel. */
  detailVandaag?: boolean;
  leaves: LeaveRequest[];
  noteFor: (date: string) => string | undefined;
  onRequestSwap?: (shiftId: string) => void;
  /** Maand uit de URL (`YYYY-MM` of null) en de schrijver ervan (replace). */
  maandParam: string | null;
  onMaandParam: (waarde: string | null) => void;
  /** tel:-link naar de planning voor de verlof-conflict-uitweg. */
  planningTel?: string;
  /** Laatste dag met planning in het portaal (ISO, van de server), of null zolang onbekend. */
  planningTot?: string | null;
}) {
  const [viewMonth, setViewMonth] = useState(() => {
    const now = new Date();
    return maandUitParam(maandParam) ?? new Date(now.getFullYear(), now.getMonth(), 1);
  });
  // Maand → URL (replace, geen extra history-entry); de state blijft de bron.
  // De huidige maand geeft een schone URL zonder parameter.
  const monthParam = maandNaarParam(viewMonth);
  useEffect(() => {
    const gewenst = monthParam === maandNaarParam(new Date()) ? null : monthParam;
    if ((maandParam ?? null) !== gewenst) onMaandParam(gewenst);
  }, [monthParam, maandParam, onMaandParam]);
  const [selected, setSelected] = useState<string>(today);

  // Planning-horizon: de periode waarvoor er überhaupt planning voor deze
  // chauffeur is ingelezen. Daarbuiten weten we niets — een maand die nog niet
  // geïmporteerd is mag er niet uitzien als één grote vrije maand, dus daar
  // markeren we niets. Bínnen de horizon betekent "geen dienst en geen verlof"
  // gewoon vrij, precies zoals het bord in het chauffeurslokaal het toont.
  const planningRange = useMemo(() => {
    if (groups.length === 0) return null;
    let van = groups[0].date;
    let tot = groups[0].date;
    for (const g of groups) {
      if (g.date < van) van = g.date;
      if (g.date > tot) tot = g.date;
    }
    return { van, tot };
  }, [groups]);
  const isVrijeDag = (iso: string) => codesBekend && !!planningRange && iso >= planningRange.van && iso <= planningRange.tot;

  // Grens vooruit (Jarno 22-11: "na 3 januari kan er wel gebladerd worden
  // omdat er verlof instaat"): voorbij de laatste dag met planning is er niets
  // te tonen, en verlof op zo'n dag las als "er is planning". De grens is
  // alleen `planningTot` van de server, voor iedereen dezelfde dag en dezelfde
  // als in de kop van het scherm; zolang die onbekend is blijft alles
  // bereikbaar zoals vroeger. Er wordt geen grens uit de eigen diensten
  // afgeleid. Eén uitzondering, per dag en niet op de grens: een dag ná
  // `planningTot` waarop een eigen dienst staat (met de hand toegewezen) blijft
  // zichtbaar en te kiezen, want een echte dienst verdwijnt hier nooit. De
  // dagen ernaast blijven leeg, ook als er verlof op staat.
  const grens = planningTot || null;
  const naGrens = (iso: string) => !!grens && iso > grens;
  const laatsteEigen = grens && planningRange && planningRange.tot > grens ? planningRange.tot : null;
  // De laatste maand waarin je kan staan: die van de grens, maar nooit vóór de
  // lopende maand (loopt de planning achter, dan blijft vandaag bereikbaar) en
  // nooit vóór de maand van zo'n late eigen dienst (die moet bereikbaar zijn).
  const eindMaand = grens ? [grens.slice(0, 7), today.slice(0, 7), (laatsteEigen ?? grens).slice(0, 7)].sort()[2] : null;
  const kanVolgende = !eindMaand || monthParam < eindMaand;
  // Een maand voorbij de grens (uit het adres, of een grens die later
  // binnenkomt of terugschuift) valt terug op die laatste maand.
  useEffect(() => {
    if (eindMaand && monthParam > eindMaand) setViewMonth(new Date(Number(eindMaand.slice(0, 4)), Number(eindMaand.slice(5, 7)) - 1, 1));
  }, [eindMaand, monthParam]);
  // Veeg en pijltjes wisselen de maand met richting (golf 4, punt 11): het
  // raster beweegt op touch met de vinger mee en de nieuwe maand schuift in
  // van de kant waar hij vandaan komt (MaandWissel hieronder). Op de grens
  // veert een veeg vooruit mee en komt terug, zonder wissel.
  const veeg = useMaandVeeg({
    onVorige: () => setViewMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1)),
    onVolgende: () => setViewMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1)),
    kanVolgende,
  });

  const year = viewMonth.getFullYear();
  const monthIndex = viewMonth.getMonth();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const monthName = formatMaand(isoDate(viewMonth));
  const dateIso = (day: number) => `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  // Maandag-eerst: JS-zondag (0) wordt kolom 7.
  const leadingBlanks = (new Date(year, monthIndex, 1).getDay() + 6) % 7;

  const groupsByDate = useMemo(() => {
    const map = new Map<string, GroupedShift[]>();
    for (const g of groups) {
      const list = map.get(g.date);
      if (list) list.push(g);
      else map.set(g.date, [g]);
    }
    return map;
  }, [groups]);
  // Geplande minuten per dag voor de tooltip van de dagcel en het detail.
  const minutenOpDag = useMemo(() => minutenPerDag(groups.flatMap((g) => g.segments)), [groups]);

  // Verlof per dag; goedgekeurd wint van aangevraagd als beide de dag raken.
  const leaveFor = (iso: string): LeaveRequest | undefined => {
    const hits = leaves.filter(
      (l) => (l.status === 'approved' || l.status === 'pending') && l.startDate <= iso && l.endDate >= iso,
    );
    return hits.find(l => l.status === 'approved' && l.type === 'ziekte')
      ?? hits.find(l => l.status === 'approved') ?? hits[0];
  };

  const selectedGroups = groupsByDate.get(selected) ?? [];
  const metUren = selectedGroups.filter(g => g.segments.length > 0);
  const selectedLeave = leaveFor(selected);
  const selectedNote = noteFor(selected);
  const selectedTypedag = typedagLabel(selected);

  return (
    <div className="space-y-4">
      {/* p-3 op mobiel i.p.v. p-4: op 375px kwamen de dagcellen anders op ~41px
          breed uit — hoog genoeg (52px) maar te smal voor een betrouwbare tik
          met een duim, en net boven de 40px-drempel van het auditscript, dus
          het glipte er structureel doorheen. Met de kleinere gap erbij zitten
          ze op ~44px. */}
      <Card padding="none" className="p-3 md:p-4">
        <MaandNavigatie
          className="justify-between"
          label={monthName}
          veeg={veeg}
          volgendeUit={!kanVolgende}
          volgendeTitel={!kanVolgende && grens ? `De planning loopt tot en met ${formatDatumDMJ(grens)}` : undefined}
        />

        {/* Grid: wisselt van maand met richting en veegt op touch (MaandWissel;
            mt-2 + de 4 px speling van de knip = de oude mt-3). */}
        <MaandWissel sleutel={monthParam} veeg={veeg} className="mt-2">
        <div className="grid grid-cols-7 gap-0.5 md:gap-1">
          {WEEKDAY_SHORT_MON.map((d) => (
            <div key={d} className={cn(microLabelClass, 'py-1 text-center')}>
              {d}
            </div>
          ))}
          {Array.from({ length: leadingBlanks }).map((_, i) => (
            <div key={`blank-${i}`} />
          ))}
          {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => {
            const iso = dateIso(day);
            // Na de laatste dag met planning: geen dienst, geen verlof, niet te
            // kiezen. Alleen het dagcijfer en een wettelijke feestdag (een
            // kalenderfeit, geen planning) blijven staan.
            const buiten = naGrens(iso) && !groupsByDate.has(iso);
            // Vandaag blijft te kiezen, ook leeg en gedempt: loopt de planning
            // achter, dan moet je na een tik op een andere dag terug kunnen
            // naar het dagdetail van vandaag (het Rooster heeft geen knop Vandaag).
            const uit = buiten && iso !== today;
            const dayGroups = buiten ? [] : groupsByDate.get(iso) ?? [];
            const leave = buiten ? undefined : leaveFor(iso);
            const td = typedagLabel(iso);
            const isSelected = iso === selected;
            const isToday = iso === today;
            const dagUren = dayGroups[0]?.zonderUren ?? `${formatDuration(minutenOpDag.get(iso) ?? 0)} gepland`;
            const conflict = dayGroups.some((g) => g.hasConflict);

            return (
              /* rauw: kalender-dagcel (dagnummer + dienst/verlof-markering) */
              <button
                key={day}
                type="button"
                disabled={uit}
                onClick={() => setSelected(iso)}
                // Geen aria-label: de naam komt uit de inhoud (dagnummer, code)
                // plus de sr-only toelichting onderaan, zodat de zichtbare tekst
                // vooraan in de naam staat (WCAG 2.5.3, axe 4.14) en niemand nog
                // een ISO-datum hoort.
                title={buiten ? 'Nog geen planning' : dayGroups.length > 0 ? dagUren : undefined}
                className={cn(
                  'flex min-h-[52px] flex-col items-center gap-0.5 rounded-xl px-0.5 py-1.5 transition-colors',
                  buiten && 'opacity-40',
                  uit && 'cursor-not-allowed',
                  !isSelected && !uit && 'hover:bg-surface-soft-hover',
                  // Gekozen dag = neutraal (punt 4); "vandaag" houdt de gouden ring, ook als hij gekozen is.
                  // De gouden labels in de cel staan op oker-800: op het neutrale
                  // vlak haalt oker-700 de 4,5 niet (het haalde die op het oude
                  // gouden vlak trouwens ook niet, axe kon het daar alleen niet
                  // meten door de transparantie).
                  isSelected && 'bg-surface-muted ring-1 ring-hairline-strong',
                  isToday && 'ring-1 ring-oker-300',
                  !isSelected && leave && leaveDayTint(leave.status, leave.type),
                )}
              >
                <span className={cn('text-xs font-semibold tabular-nums leading-none', isToday ? 'text-oker-800' : 'text-slate-700')}>
                  {day}
                </span>
                {/* Witruimte tussen de tekstknopen: zo heet de cel "1 2515" en
                    niet "12515"; in een flex-kolom tekent ze niets. */}
                {' '}
                {td && td.kort === 'F' && (
                  <>
                    <span className="text-xs font-bold leading-none text-oker-800" title={td.titel}>
                      {td.kort}
                    </span>
                    {' '}
                  </>
                )}
                {dayGroups.length > 0 ? (
                  <span className={cn('max-w-full truncate text-xs font-mono font-bold tabular-nums leading-none', conflict ? 'text-red-700' : 'text-slate-800')}>
                    {dayGroups[0].line}
                    {dayGroups.length > 1 && '+'}
                  </span>
                ) : leave ? (
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      leaveDot(leave.status, leave.type),
                    )}
                  />
                ) : isVrijeDag(iso) ? (
                  <span className="text-xs font-bold lowercase leading-none text-slate-500" title="Vrij, geen dienst ingepland">
                    v
                  </span>
                ) : null}
                {/* De rest van de naam, onzichtbaar: datum voluit en toelichting
                    ná de zichtbare tekst. */}
                <span className="sr-only">
                  {`, ${formatDayLong(iso)}${dayGroups.length > 0 ? `, dienst, ${dagUren}` : ''}${leave ? ', verlof' : ''}${td && td.kort === 'F' ? `, ${td.titel}` : ''}${buiten ? ', nog geen planning' : ''}`}
                </span>
              </button>
            );
          })}
        </div>
        </MaandWissel>

        {/* Legende */}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-hairline-subtle pt-3 text-xs font-medium text-slate-500">
          <span className="inline-flex items-center gap-1.5"><span className="text-xs font-mono font-bold tabular-nums text-slate-800">2101</span> dienst</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> verlof</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-amber-400" /> aangevraagd</span>
          <span className="inline-flex items-center gap-1.5"><span className="text-xs font-bold text-oker-800">F</span> feestdag</span>
          <span className="inline-flex items-center gap-1.5"><span className="text-xs font-bold text-slate-500">v</span> vrij</span>
        </div>
      </Card>

      {/* Detail van de geselecteerde dag */}
      {(detailVandaag || selected !== today) && <Card padding="sm">
        <MicroLabel className={cn('tabular-nums', selected === today && 'text-oker-700')}>
          {selected === today ? 'Vandaag' : `Wk ${isoWeekOf(selected)}`}
        </MicroLabel>
        <p className="mt-0.5 text-md font-semibold text-slate-900">{hoofdletter(formatShiftDate(selected))}</p>
        {selectedTypedag && (
          <p className={cn('mt-0.5 text-xs font-semibold', selectedTypedag.kort === 'F' ? 'text-oker-700' : 'text-slate-500')}>
            {selectedTypedag.titel}
          </p>
        )}

        {selectedLeave && (
          <p
            className={cn(
              'mt-2.5 rounded-xl px-3 py-2 text-xs font-semibold',
              leaveChip(selectedLeave.status, selectedLeave.type),
            )}
          >
            {formatLeaveType(selectedLeave.type)}
            {selectedLeave.status === 'pending' && ', aangevraagd, wacht op de planner'}
          </p>
        )}

        {selectedGroups.length === 0 && !selectedLeave && codesBekend ? (
          <p className="mt-2.5 text-body-sm text-slate-500">Geen dienst gepland.</p>
        ) : (
          selectedGroups.map((g) => (
            <div key={g.key} className="mt-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-mono font-semibold tabular-nums text-slate-900">{g.line}</span>
                {g.hasConflict && (
                  <Badge tone="red" icon={<AlertTriangle size={12} />}>Verlof-conflict</Badge>
                )}
                {g.openSwap && (
                  <Badge tone={openSwapTone(g.openSwap)} stil icon={<RuilIcoon size={12} overname={g.openSwap.swapType === 'overname'} />}>{openSwapLabel(g.openSwap)}</Badge>
                )}
                {g.geruild && (
                  <Badge tone="amber" stil icon={<RuilIcoon size={12} overname={g.geruild.soort === 'overname'} />}>{ruilBadgeLabel(g.geruild)}</Badge>
                )}
              </div>
              <div className="mt-1.5 space-y-1.5 pl-1">
                {g.zonderUren && <p className="text-sm font-medium text-slate-700">{g.zonderUren}</p>}
                {g.segments.map((s) => (
                  <div key={s.id} className="flex items-center gap-2 text-sm">
                    <Clock size={12} className="shrink-0 text-slate-400" />
                    <span className="font-mono font-medium tabular-nums text-slate-700">
                      {tijdvak(s.startTime, s.endTime)}
                    </span>
                    {s.loopnr && <Chip>loop {s.loopnr}</Chip>}
                  </div>
                ))}
              </div>
              {g.hasConflict && (
                <ConflictUitweg planningTel={planningTel} onRuil={() => (onRequestSwap ? onRequestSwap(g.segments[0].id) : navigeer('ruil-verzoeken'))} />
              )}
            </div>
          ))
        )}
        {metUren.length > 0 && (
          <p className="mt-2 text-xs font-medium text-slate-500 tabular-nums">{formatDuration(minutenOpDag.get(selected) ?? 0)} gepland</p>
        )}

        {selectedNote && (
          <p className="mt-2.5 rounded-xl bg-surface-muted px-3 py-2 text-xs font-medium leading-snug text-slate-700">
            {selectedNote}
          </p>
        )}

        {/* Sinds 13-10 hoort de bundel bij een dag (de dienstregelingversie
            die dan geldt), dus ook een dienst van volgende week heeft zijn blad.
            Het dienstnummer gaat mee (11-11): de viewer opent op de pagina's
            van die dienst, de volledige bundel blijft één tik verder. */}
        {metUren.length > 0 && (
          <Button variant="secondary" size="sm" className="mt-3" onClick={() => void openRitblad(selected, metUren.map((g) => g.line))} icon={<FileText size={14} />}>
            {selected === today ? 'Ritblad van vandaag' : 'Ritblad'}
          </Button>
        )}
        {onRequestSwap && selected >= today && metUren.length > 0 && !metUren.some((g) => g.hasConflict || g.openSwap || dienstGereden({ date: g.date, delen: g.segments }, today, brusselseMinuten())) && (
          <Button variant="secondary" size="sm" className="mt-3" onClick={() => onRequestSwap(metUren[0].segments[0].id)} icon={<ArrowLeftRight size={14} />}>
            Deze dienst ruilen
          </Button>
        )}
      </Card>}
    </div>
  );
}
