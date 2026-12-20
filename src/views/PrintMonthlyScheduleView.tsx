import { useEffect, useMemo, useState } from 'react';
import { telDiensten } from '../lib/dienstTelling';
import type { Shift, User } from '../types';
import { isoWeekNumber } from '../lib/week';
import { MONTH_NAMES, serviceNumberOf, tijdvak } from '../lib/format';
import { apiFetch } from '../lib/api';
import type { MonthCell } from '../lib/monthPlanning';
import { PrintLaden } from '../app/PreAppScreens';
import { PrintBlad } from '../components/PrintBlad';

const WEEKDAY_FULL = ['Zondag', 'Maandag', 'Dinsdag', 'Woensdag', 'Donderdag', 'Vrijdag', 'Zaterdag'];

export const minutesBetween = (start: string, end: string) => {
  const s = start.split(':').map(Number);
  const e = end.split(':').map(Number);
  if (s.length < 2 || e.length < 2) return 0;
  const startMin = s[0] * 60 + s[1];
  let endMin = e[0] * 60 + e[1];
  // Impliciete nachtdienst (eind ≤ start, bv. 22:00–06:00) = +24u — zelfde
  // regel als buildVevent/isShiftActiveAt. Zonder dit telde de maandprint
  // zo'n dienst als 0 uur en klopte geen enkel urenoverzicht van een
  // nachtchauffeur (controleronde 30/07). Busvak-notatie (26:16) telde al goed.
  if (endMin <= startMin) endMin += 1440;
  return endMin - startMin;
};

const formatHours = (totalMinutes: number) => {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${h}u${m > 0 ? ` ${m}m` : ''}`;
};

type BordDag = Pick<MonthCell, 'code' | 'label' | 'codeDienst'> & { date: string };

/**
 * Maandrooster op papier. Wordt geopend in een nieuw tabblad via
 * query-params (`?print-driver=&print-month=`); kop, printdialoog en
 * paginavoet zijn van `PrintBlad` (sinds 03-10, daarvoor eigen opmaak). Twee
 * standen: één chauffeur (`driver`) of álle chauffeurs in één stapel
 * (`drivers`, met een paginawissel per chauffeur, verbeterronde 30/07: geen
 * 39 losse print-tabs meer). De inhoud per vel is identiek: weekgroepering,
 * weektotalen, afwezigheidscode per dag. Geen handtekeningstrook meer: het
 * blad is ter info, niet om te ondertekenen (Jarno 03-10).
 */
export function PrintMonthlyScheduleView({
  driver,
  drivers,
  monthIso, // 'YYYY-MM'
  shifts,
  door,
}: {
  driver?: User | null;
  /** Bulk-stand: overschrijft `driver`; chauffeurs zonder diensten én zonder
   *  afwezigheden in de maand worden overgeslagen (met teller in de balk). */
  drivers?: User[];
  monthIso: string;
  shifts: Shift[];
  /** Naam van wie afdrukt (voor de regel "Afgedrukt op … door …"). */
  door: string;
}) {
  const bulk = Array.isArray(drivers);
  const targets = useMemo(
    () => (bulk ? (drivers as User[]) : driver ? [driver] : []),
    [bulk, drivers, driver],
  );

  // Eén lezing van het maandbord voor het hele pakket, inclusief codediensten.
  const [antwoord, zetAntwoord] = useState<{ maand: string; bord: Record<string, BordDag[]> | null }>();
  const bordPerChauffeur = antwoord?.maand === monthIso ? antwoord.bord : undefined;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch(`/api/month-planning?month=${monthIso}`);
        if (!res.ok) throw new Error('Maandplanning ontbreekt');
        const { cells }: { cells: Record<string, Record<string, MonthCell>> } = await res.json();
        if (cancelled) return;
        const all: Record<string, BordDag[]> = {};
        for (const [id, dagen] of Object.entries(cells)) {
          all[id] = Object.entries(dagen)
            .filter(([, c]) => c.kind === 'service' ? c.codeDienst : c.kind !== 'unknown')
            .map(([date, c]) => ({ date, code: c.code, label: c.label, codeDienst: c.codeDienst }));
        }
        zetAntwoord({ maand: monthIso, bord: all });
      } catch {
        // Geen automatische afdruk zonder de afwezigheden en codediensten.
        if (!cancelled) zetAntwoord({ maand: monthIso, bord: null });
      }
    })();
    return () => { cancelled = true; };
  }, [monthIso]);

  const [yearStr, monthStr] = monthIso.split('-');
  const maandNaam = `${(MONTH_NAMES[parseInt(monthStr, 10) - 1] || monthStr).toLowerCase()} ${yearStr}`;

  // Bulk: een chauffeur zonder één dienst of afwezigheid levert een leeg blad
  // op — overslaan, met het aantal zichtbaar in de werkbalk (geen stille
  // inkorting).
  const printable = useMemo(() => {
    if (!bulk) return targets;
    return targets.filter((t) => {
      const hasShift = shifts.some((s) => s.driverId === t.id && s.date.startsWith(`${yearStr}-${monthStr}`));
      const heeftBordDag = (bordPerChauffeur?.[t.id] ?? []).some((a) => a.date.startsWith(`${yearStr}-${monthStr}`));
      return hasShift || heeftBordDag;
    });
  }, [bulk, targets, shifts, bordPerChauffeur, yearStr, monthStr]);
  const skipped = bulk ? targets.length - printable.length : 0;

  if (bordPerChauffeur === null) return (
    <p role="alert" className="p-8 text-slate-700">
      De maandplanning kon niet laden. Vernieuw dit tabblad om het volledige rooster af te drukken.
    </p>
  );
  if (targets.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface-white text-slate-700 font-bold p-8">
        Chauffeur niet gevonden. Sluit dit tabblad.
      </div>
    );
  }

  if (!bordPerChauffeur) return <PrintLaden />;
  const chauffeurWoord = bulk ? 'Chauffeur: alle' : `Chauffeur: ${targets[0].name}`;

  return (
    <PrintBlad
      titel="Maandrooster"
      filters={[chauffeurWoord, `Maand: ${maandNaam}`]}
      door={door}
      tabbladTitel={`VHB Maandrooster ${bulk ? 'alle chauffeurs' : targets[0].name} ${maandNaam}`}
      balk={bulk
        ? `${printable.length} ${printable.length === 1 ? 'chauffeur' : 'chauffeurs'}${skipped > 0 ? `, ${skipped} zonder diensten of afwezigheden overgeslagen` : ''}`
        : undefined}
    >
      {bulk && printable.length === 0 ? (
        <p className="text-center py-16 text-slate-400 italic">
          Geen enkele chauffeur heeft diensten of afwezigheden in deze maand.
        </p>
      ) : (
        printable.map((t, i) => (
          <DriverMonthSheet
            key={t.id}
            driver={t}
            monthIso={monthIso}
            shifts={shifts}
            bordDagen={bordPerChauffeur[t.id] ?? []}
            newSheet={i > 0}
          />
        ))
      )}
    </PrintBlad>
  );
}

/** Eén vel voor één chauffeur: koptitel met totalen, dan de weken. In een
 *  stapel begint elk volgend vel op een nieuwe pagina (`printblad-nieuw-vel`). */
function DriverMonthSheet({
  driver,
  monthIso,
  shifts,
  bordDagen,
  newSheet,
}: {
  driver: User;
  monthIso: string;
  shifts: Shift[];
  bordDagen: BordDag[];
  newSheet: boolean;
}) {
  const [yearStr, monthStr] = monthIso.split('-');
  const year = parseInt(yearStr, 10);
  const monthIndex = parseInt(monthStr, 10) - 1;
  const monthName = MONTH_NAMES[monthIndex] || monthStr;

  const monthShifts = useMemo(() => {
    return shifts
      .filter((s) => s.driverId === driver.id && s.date.startsWith(`${yearStr}-${monthStr}`))
      .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
  }, [driver, shifts, yearStr, monthStr]);

  // Groepeer per datum (diensten multi-segment + eventuele afwezigheid) en
  // daarna per ISO-week. Een dag met een afwezigheidscode heeft geen diensten.
  const weeks = useMemo(() => {
    type Day = { date: string; shifts: Shift[]; minutes: number; absence?: BordDag; opdracht?: BordDag };
    const byDate = new Map<string, Day>();
    for (const s of monthShifts) {
      if (!byDate.has(s.date)) byDate.set(s.date, { date: s.date, shifts: [], minutes: 0 });
      byDate.get(s.date)!.shifts.push(s);
    }
    for (const a of bordDagen) {
      if (!a.date.startsWith(`${yearStr}-${monthStr}`)) continue;
      const existing = byDate.get(a.date);
      if (a.codeDienst) {
        if (!existing) byDate.set(a.date, { date: a.date, shifts: [], minutes: 0, opdracht: a });
        continue;
      }
      if (existing) {
        // Afwezigheid wint van de dienst. Sinds de leave-overlay kan een dag
        // én planning-rijen én een afwezigheidscode hebben (ziek gemeld ná de
        // Excel-import) — die dienst wordt niet gereden, dus niet printen en
        // niet meetellen in de uren- en dagtotalen. Voorheen werd de
        // afwezigheid hier stilzwijgend weggegooid en stond de zieke met
        // dienst + uren op zijn maandblad.
        existing.shifts = [];
        existing.absence = a;
      } else {
        byDate.set(a.date, { date: a.date, shifts: [], minutes: 0, absence: a });
      }
    }
    for (const day of byDate.values()) {
      day.minutes = day.shifts.reduce((sum, s) => sum + minutesBetween(s.startTime, s.endTime), 0);
    }
    type WeekGroup = { weekNumber: number; days: Day[]; totalMinutes: number; totalDays: number };
    // Bucketen op de maandag-DATUM van de week, niet op het kale weeknummer:
    // rond de jaargrens (dec: week 1 van het nieuwe jaar; jan: week 52/53 van
    // het oude) sorteerde het nummer de weekblokken anders in verkeerde
    // volgorde. Het nummer blijft alleen het label.
    const mondayOf = (d: Date) => {
      const copy = new Date(d);
      copy.setDate(copy.getDate() - ((copy.getDay() + 6) % 7));
      return `${copy.getFullYear()}-${String(copy.getMonth() + 1).padStart(2, '0')}-${String(copy.getDate()).padStart(2, '0')}`;
    };
    const weekMap = new Map<string, WeekGroup>();
    for (const day of byDate.values()) {
      const d = new Date(`${day.date}T00:00:00`);
      const week = isoWeekNumber(d);
      const key = mondayOf(d);
      let group = weekMap.get(key);
      if (!group) {
        group = { weekNumber: week, days: [], totalMinutes: 0, totalDays: 0 };
        weekMap.set(key, group);
      }
      group.days.push(day);
      group.totalMinutes += day.minutes;
      if (day.shifts.length > 0 || day.opdracht) group.totalDays += 1; // weektotaal telt enkel werkdagen
    }
    return Array.from(weekMap.values())
      .map((w) => ({ ...w, days: w.days.sort((a, b) => a.date.localeCompare(b.date)) }))
      .sort((a, b) => a.days[0].date.localeCompare(b.days[0].date));
  }, [monthShifts, bordDagen, yearStr, monthStr]);

  // Kop-totalen uit dezelfde bron als de weekblokken: `weeks` heeft de
  // diensten op afwezigheidsdagen al weggestreept. Rechtstreeks uit
  // monthShifts tellen liet het blad zichzelf tegenspreken — de kop telde de
  // uren van een zieke dag mee terwijl het weekblok hem op 0 zette.
  const totalMinutes = weeks.reduce((sum, w) => sum + w.totalMinutes, 0);
  const totalDaysWorked = weeks.reduce((sum, w) => sum + w.totalDays, 0);
  // Echte diensten, geen delen: een gesplitste dienst telt één keer (zelfde
  // regel als het dashboard sinds #514/telDiensten).
  const dagen = weeks.flatMap(w => w.days);
  const zonderUren = dagen.filter(d => d.opdracht).length;
  const afwezig = dagen.filter(d => d.absence).length;
  const totalShiftsPrinted = telDiensten(dagen.flatMap(d => d.shifts)) + zonderUren;
  const weekUren = (week: typeof weeks[number]) => {
    if (!week.days.some(d => d.opdracht)) return formatHours(week.totalMinutes);
    return week.totalMinutes ? formatHours(week.totalMinutes) + ' bekend' : '—';
  };


  return (
    <div className={newSheet ? 'printblad-nieuw-vel' : 'mt-6'}>
      {/* Koptitel van het vel: naam en maand, met de totalen als strip met hairline-scheiders. */}
      <header className="printblad-bij-volgende border-b-2 border-slate-900 pb-4 mb-6">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          <div>
            <h2 className="text-3xl font-black tracking-tight">{driver.name}</h2>
            <p className="mt-1 text-lg font-bold text-slate-600">{monthName} {year}</p>
            {driver.employeeId && (
              <p className="mt-1.5 text-xs font-medium text-slate-400">
                Personeelsnummer: {driver.employeeId}
              </p>
            )}
          </div>
          <div className="flex items-stretch divide-x divide-hairline">
            <div className="pr-5">
              <p className="text-[9px] font-bold uppercase tracking-[0.08em] text-slate-400">Diensten</p>
              <p className="mt-1 text-xl font-black text-slate-900 tabular-nums leading-none">{totalShiftsPrinted}</p>
            </div>
            <div className="px-5">
              <p className="text-[9px] font-bold uppercase tracking-[0.08em] text-slate-400">{zonderUren ? 'Bekende uren' : 'Totaal uren'}</p>
              <p className="mt-1 text-xl font-black text-slate-900 tabular-nums leading-none">{zonderUren && !totalMinutes ? '—' : formatHours(totalMinutes)}</p>
            </div>
            <div className="px-5">
              <p className="text-[9px] font-bold uppercase tracking-[0.08em] text-slate-400">Werkdagen</p>
              <p className="mt-1 text-xl font-black text-slate-900 tabular-nums leading-none">{totalDaysWorked}</p>
            </div>
            {afwezig > 0 && (
              <div className="pl-5">
                <p className="text-[9px] font-bold uppercase tracking-[0.08em] text-slate-400">Afwezig</p>
                <p className="mt-1 text-xl font-black text-slate-900 tabular-nums leading-none">{afwezig}</p>
              </div>
            )}
          </div>
        </div>
      </header>

      {monthShifts.length === 0 && bordDagen.length === 0 ? (
        <p className="text-center py-16 text-slate-400 italic">
          Geen diensten of afwezigheden geregistreerd in {monthName} {year}.
        </p>
      ) : (
        <div className="space-y-5">
          {weeks.map((week) => (
            <section key={week.weekNumber} className="printblad-bijeen">
              {/* Week-header */}
              <div className="printblad-bij-volgende flex items-center justify-between gap-3 mb-2 pb-1.5 border-b border-slate-300">
                <h3 className="text-sm font-black uppercase tracking-[0.16em] text-slate-500">
                  Week {week.weekNumber}
                </h3>
                <div className="flex items-center gap-3 text-[11px] font-bold text-slate-500">
                  <span>{week.totalDays} {week.totalDays === 1 ? 'dag' : 'dagen'}</span>
                  <span className="inline-block h-3 w-px bg-slate-300" />
                  <span className="tabular-nums">{weekUren(week)}</span>
                </div>
              </div>

              {/* Dagen: een weekenddag staat op een zacht vlak met de dagnaam in zwart, een
                  afwezigheid als omlijnde code; lijnen en gewicht, geen kleur (het blad is vaak zwart-wit). */}
              <div className="space-y-2">
                {week.days.map(({ date, shifts: dayShifts, minutes, absence, opdracht }) => {
                  const d = new Date(`${date}T00:00:00`);
                  const dayName = WEEKDAY_FULL[d.getDay()];
                  const dayLabel = d.toLocaleDateString('nl-BE', { day: '2-digit', month: 'long' });
                  const isWeekend = d.getDay() === 0 || d.getDay() === 6;

                  return (
                    <div
                      key={date}
                      className={`printblad-bijeen grid grid-cols-[6rem_minmax(0,1fr)_4.5rem] items-start gap-4 rounded-lg border border-slate-200 px-4 py-3 ${
                        isWeekend ? 'bg-surface-soft' : ''
                      }`}
                    >
                      {/* Datum */}
                      <div>
                        <p className={`text-xs font-black uppercase tracking-[0.08em] ${isWeekend ? 'text-slate-900' : 'text-slate-400'}`}>
                          {dayName.slice(0, 3)}
                        </p>
                        <p className="mt-0.5 text-sm font-black text-slate-900 tabular-nums">{dayLabel}</p>
                      </div>

                      {/* Diensten of afwezigheid */}
                      <div className="space-y-1">
                        {absence ? (
                          <div className="flex items-baseline gap-2">
                            <span className="inline-block rounded border border-slate-900 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-[0.08em] text-slate-900">
                              {absence.code.toUpperCase()}
                            </span>
                            <span className="text-sm font-bold text-slate-700">{absence.label}</span>
                          </div>
                        ) : opdracht ? (
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="text-sm font-black text-slate-900">Dienst {opdracht.code}</span>
                            <span className="text-sm font-bold text-slate-700">Zonder uren</span>
                          </div>
                        ) : dayShifts.map((s, i) => {
                          return (
                            <div key={i} className="flex items-baseline justify-between gap-3">
                              <div className="flex items-baseline gap-2 min-w-0">
                                <span className="text-sm font-black text-slate-900">
                                  Dienst {serviceNumberOf(s)}
                                </span>
                              </div>
                              <span className="text-sm font-mono font-bold text-slate-700 tabular-nums whitespace-nowrap">
                                {tijdvak(s.startTime, s.endTime)}
                              </span>
                            </div>
                          );
                        })}
                      </div>

                      {/* Dagtotaal */}
                      <div className="text-right">
                        <p className="text-[9px] font-black uppercase tracking-[0.08em] text-slate-400">Totaal</p>
                        <p className="mt-0.5 text-sm font-black text-slate-900 tabular-nums">{absence || opdracht ? '—' : formatHours(minutes)}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
