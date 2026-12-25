import { formatRemaining, formatStartsIn, isValidBusvakTime, minutesUntilShiftEnd, minutesUntilShiftStart } from '../../lib/shiftTime';
import type { LeaveRequest, Shift, User } from '../../types';
import type { AftelTone } from './DriverShiftRows';

/**
 * De bezetting achter de tegels van het dashboard van de staf: wie rijdt er, wie
 * staat ingepland, wie is afwezig en wie is vrij. Alleen rekenwerk, geen hooks:
 * het scherm roept dit bij elke weergave aan, na het laadskelet. Stond tot ronde
 * 29E in src/views/PlannerDashboardWidgets.tsx.
 */
export function berekenBezetting({
  users, leaveRequests, now, peilDag, dagOffset, todayShifts, actieveShifts, afwezigheidPerChauffeur, matrix, userNameById,
}: {
  users: User[];
  leaveRequests: LeaveRequest[];
  now: Date;
  /** De gekozen dag; `dagOffset` 1 = morgen. */
  peilDag: string;
  dagOffset: 0 | 1;
  /** De diensten van de peildag. */
  todayShifts: Shift[];
  /** De diensten die nu lopen, ook een nachtdienst van gisteren. */
  actieveShifts: Shift[];
  afwezigheidPerChauffeur: Map<string, LeaveRequest[]>;
  matrix: { absent: { name: string; label: string; isSick: boolean }[]; busyNames: string[] };
  userNameById: (id: string) => string;
}) {
  const matrixAbsent = matrix.absent;

  // Goedgekeurde afwezigheid, getoetst per DIENSTDAG (niet per kalender-
  // vandaag): wie om 01:30 nog de nachtdienst van gisteren rijdt maar pas
  // vanaf vandaag ziek gemeld is, rijdt op dat moment gewoon — de dienstdag
  // (gisteren) valt buiten de ziekteperiode. Ziekte wint bij overlappende
  // records (verlof mag een ziekmelding nooit maskeren); kapotte of
  // omgekeerde datums tellen niet mee. Zelfde regels als afwezigOp op de
  // server. Stuurt het label in "Vandaag ingepland", het wegfilteren uit
  // "Chauffeurs actief" en de afwezig-tegel verderop.
  const ABSENCE_LABEL: Record<string, string> = { betaald_verlof: 'Verlof', klein_verlet: 'Klein verlet', ziekte: 'Ziek' };
  const ABSENCE_TONE: Record<string, AftelTone> = { ziekte: 'ziek', betaald_verlof: 'verlof', klein_verlet: 'verlet' };
  const isoDagRe = /^\d{4}-\d{2}-\d{2}$/;
  const afwezigOpDag = (driverId: string, date: string): { label: string; tone: AftelTone; isSick: boolean } | null => {
    let gevonden: { label: string; tone: AftelTone; isSick: boolean } | null = null;
    // Alleen de goedgekeurde, geldige aanvragen van déze chauffeur (index (d)).
    for (const l of afwezigheidPerChauffeur.get(driverId) ?? []) {
      if (l.startDate <= date && date <= l.endDate) {
        const kandidaat = { label: ABSENCE_LABEL[l.type] ?? l.type, tone: ABSENCE_TONE[l.type] ?? ('verlof' as AftelTone), isSick: l.type === 'ziekte' };
        if (kandidaat.isSick) return kandidaat;
        gevonden = kandidaat;
      }
    }
    return gevonden;
  };

  // === Operationele kerncijfers (alles uit echte data; de bezetting volgt
  // de Vandaag|Morgen-peildag, live cijfers blijven op nu) ===
  const ingeplandeIds = new Set(todayShifts.map((s) => String(s.driverId)));
  const driversActiveToday = ingeplandeIds.size;
  // Hoeveel van de ingeplanden zijn intussen afwezig gemeld? De tegel telt ze
  // bewust mee in het hoofdcijfer (ze stáán ingepland; de popup labelt ze),
  // maar de sub-regel maakt het gat meteen zichtbaar — anders las "30 / 45"
  // alsof er niets aan de hand was terwijl er drie ziek thuis zitten.
  const ingeplandAfwezig = [...ingeplandeIds].filter((id) => afwezigOpDag(id, peilDag)).length;
  // Wie zit er nú effectief op de bus? Actuele tijd vs. de segmenttijden
  // (incl. nachtdiensten van gisteren die nog lopen); de 60s-klok hierboven
  // houdt dit cijfer live. Gesplitste diensten: pauze telt niet mee, en wie
  // vandaag afwezig gemeld is telt níét als rijdend.
  const driversDrivingNow = new Set(
    actieveShifts
      .filter((s) => !afwezigOpDag(String(s.driverId), s.date))
      .map((s) => String(s.driverId)),
  ).size;
  // Noemer van "Vandaag ingepland X / N": alleen inzetbare chauffeurs, zelfde
  // afbakening als /api/availability en de Beschikbaar-tegel — anders telt
  // "ingepland + beschikbaar" zichtbaar niet op tot N.
  const isRealDriver = (u: User) =>
    u.role === 'chauffeur' && u.isActive !== false && u.name.trim().toLowerCase() !== 'beheerder';
  const totalDrivers = users.filter(isRealDriver).length;

  // Wie is er vandaag afwezig? Twee bronnen: goedgekeurde aanvragen uit de
  // verlof-module + de afwezigheidscodes uit de geïmporteerde matrix
  // (gededuped op naam — module-aanvraag wint, die heeft het rijkere label).
  // Zelfde regels als afwezigOpDag: kapotte/omgekeerde datums tellen niet
  // mee, en per collega wint ziekte — de popup ernaast deed dat al, deze
  // tegel liep nog op de oude losse filter.
  const moduleAbsentByUser = new Map<string, { id: string; name: string; label: string; isSick: boolean }>();
  for (const l of leaveRequests) {
    if (l.status !== 'approved') continue;
    if (!isoDagRe.test(l.startDate) || !isoDagRe.test(l.endDate) || l.startDate > l.endDate) continue;
    if (!(l.startDate <= peilDag && peilDag <= l.endDate)) continue;
    const kandidaat = { id: l.id, name: userNameById(l.userId), label: ABSENCE_LABEL[l.type] ?? l.type, isSick: l.type === 'ziekte' };
    const bestaand = moduleAbsentByUser.get(String(l.userId));
    if (!bestaand || (kandidaat.isSick && !bestaand.isSick)) moduleAbsentByUser.set(String(l.userId), kandidaat);
  }
  const moduleAbsent = [...moduleAbsentByUser.values()];
  const seenNames = new Set(moduleAbsent.map((a) => a.name.trim().toLowerCase()));
  const todayAbsent = [
    ...moduleAbsent,
    ...matrixAbsent
      .filter((m) => !seenNames.has(m.name.trim().toLowerCase()))
      .map((m, i) => ({ id: `matrix-${i}`, ...m })),
  ].sort((a, b) => {
    // Eerst op soort afwezigheid (ziek bovenaan — daar moet de planner op
    // reageren; daarna de overige soorten alfabetisch), binnen elke soort
    // op naam (verzoek Jarno 30/07).
    if (a.isSick !== b.isSick) return a.isSick ? -1 : 1;
    const byLabel = a.label.localeCompare(b.label, 'nl');
    if (byLabel !== 0) return byLabel;
    return a.name.localeCompare(b.name, 'nl');
  });

  // Wie is er vandaag beschikbaar (vrij en inzetbaar als vervanging)?
  // Actieve chauffeurs die vandaag géén dienst hebben, niet afwezig zijn,
  // in de matrix geen bezette cel hebben (opleiding, dienst zonder tijden,
  // onbekende code) én niet op dit moment nog een dienst van gisteren
  // rijden. Matrix-namen matchen op naam (de matrix kent geen user-ids).
  const nameKey = (n: string) => n.trim().toLowerCase();
  const busyNameKeys = new Set([
    ...todayAbsent.map((a) => nameKey(a.name)),
    ...matrix.busyNames.map(nameKey),
  ]);
  // Eerste dienst van de peildag (voor de morgen-variant van de actief-tegel):
  // vroegste starttijd, afwezig gemelde chauffeurs uitgesloten.
  const eersteStartMorgen = (() => {
    // timeMin staat verderop (const) — eigen mini-parser i.p.v. TDZ.
    const minuten = (t: string) => { const [h, m] = String(t).split(':'); return (Number(h) || 0) * 60 + (Number(m) || 0); };
    const kandidaten = todayShifts
      .filter((s) => isValidBusvakTime(String(s.startTime ?? '')) && !afwezigOpDag(String(s.driverId), s.date))
      .sort((a, b) => minuten(a.startTime) - minuten(b.startTime));
    const eerste = kandidaten[0];
    return eerste ? { tijd: eerste.startTime, naam: userNameById(String(eerste.driverId)), dienst: String(eerste.line || '—') } : null;
  })();
  const workingTodayIds = new Set(todayShifts.map((s) => String(s.driverId)));
  // Ook wie nú nog op de bus zit met een dienst van gisteren is niet vrij.
  const drivingNowIds = new Set(
    actieveShifts.map((s) => String(s.driverId)),
  );

  // Popups "Vandaag ingepland" + "Chauffeurs actief": per chauffeur de
  // dienst(en) met tijden. Segmenten van een gesplitste dienst zijn aparte
  // planning-rijen → groepeer per chauffeur, dienstnummers gededuped,
  // segmenten op starttijd. Eindtijden kunnen busvak-notatie zijn
  // ("26:16" = 02:16) — bewust zo getoond, dat is de notatie die de
  // planning zelf hanteert. Gesorteerd op dienstnummer oplopend (Jarno:
  // overzichtelijker dan op naam).
  const timeMin = (t: string) => {
    const [h, m] = String(t).split(':');
    return (Number(h) || 0) * 60 + (Number(m) || 0);
  };
  const lineNum = (lines: string) => Number((/\d+/.exec(lines) || ['0'])[0]);
  // Busvak-notatie mag: "26:16" is een geldige eindtijd (= 02:16 de nacht
  // erna). Zelfde grens als parseHHMM (t/m 47:59) — een eigen, lossere regex
  // liet "50:00" door en toonde dan "afgelopen" waar niets tonen de afspraak is.
  const tijdGeldig = (t: string) => isValidBusvakTime(String(t ?? ''));
  // Beide popups tellen af, maar "Vandaag ingepland" staat vol chauffeurs die
  // nog moeten beginnen of al klaar zijn. Vandaar drie toestanden per chauffeur
  // i.p.v. één: bezig → "nog 2u 36min", nog niet begonnen → "over 1u 20min",
  // klaar → "afgelopen". In "Chauffeurs actief" is per definitie iedereen
  // bezig, dus daar levert dezelfde berekening gewoon overal "nog …".
  const groupShiftsByDriver = (list: Shift[]) => {
    const byDriver = [...list]
      .sort((a, b) => timeMin(a.startTime) - timeMin(b.startTime))
      .reduce((acc, s) => {
        const id = String(s.driverId);
        let entry = acc.get(id);
        if (!entry) {
          entry = {
            id, name: userNameById(id), lineSet: new Set<string>(), segs: [] as string[],
            restMin: null as number | null, startMin: null as number | null, geldig: false,
          };
          acc.set(id, entry);
        }
        if (s.line) entry.lineSet.add(String(s.line));
        if (s.startTime && s.endTime) entry.segs.push(`${s.startTime}–${s.endTime}`);
        // Resterende rijtijd van het segment dat nú loopt. Bij een gesplitste
        // dienst is dat er hooguit één; de langste wint zodat een randgeval
        // (twee overlappende rijen) niet te vroeg afloopt.
        const rest = minutesUntilShiftEnd(s, now);
        if (rest !== null && (entry.restMin === null || rest > entry.restMin)) entry.restMin = rest;
        // Het eerstvolgende segment dat nog moet beginnen. Bij een gesplitste
        // dienst telt in de pauze dus af naar het tweede deel — precies wat je
        // op dat moment wil weten.
        const tot = minutesUntilShiftStart(s, now);
        if (tot !== null && (entry.startMin === null || tot < entry.startMin)) entry.startMin = tot;
        // "afgelopen" zeggen we alleen als er minstens één leesbaar tijdvak is;
        // bij rommel in de tijden weten we het niet en tonen we niets.
        if (tijdGeldig(s.startTime) && tijdGeldig(s.endTime)) entry.geldig = true;
        return acc;
      }, new Map<string, { id: string; name: string; lineSet: Set<string>; segs: string[]; restMin: number | null; startMin: number | null; geldig: boolean }>());
    return [...byDriver.values()]
      .map((d) => {
        const aftelling: { remaining: string; remainingTone: AftelTone } | undefined =
          d.restMin !== null ? { remaining: formatRemaining(d.restMin), remainingTone: 'bezig' }
          : d.startMin !== null ? { remaining: formatStartsIn(d.startMin), remainingTone: 'straks' }
          : d.geldig ? { remaining: 'afgelopen', remainingTone: 'klaar' }
          : undefined;
        return {
          id: d.id,
          name: d.name,
          phone: users.find((u) => String(u.id) === d.id)?.phone || undefined,
          lines: [...d.lineSet].join(' / ') || '•',
          // De losse blokken, niet één samengevoegde string: bij een dienst van
          // drie delen liep die tot tegen de dienstchip aan en las hij als één
          // grijze sliert. De rij zet ze nu apart met een scheidingsstip.
          segs: d.segs,
          ...aftelling,
        };
      })
      .sort((a, b) => lineNum(a.lines) - lineNum(b.lines) || a.lines.localeCompare(b.lines));
  };
  // Wie ná de import afwezig gemeld is, staat in de matrix (en dus in de
  // planning) nog op zijn dienst. De aftelling zou dan doodleuk "nog 2u"
  // tonen voor iemand die ziek thuis zit — vervang die door het afwezig-label.
  const scheduledToday = groupShiftsByDriver(todayShifts).map((d) => {
    // Morgen: geen live-aftelling — die telt vanaf "nu" en zou voor morgen
    // onzinnige uren tonen. Het afwezig-label blijft wél (dat is per dag).
    const basis = dagOffset === 1 ? { ...d, remaining: undefined, remainingTone: undefined } : d;
    const afwezig = afwezigOpDag(d.id, peilDag);
    if (!afwezig) return basis;
    return { ...basis, remaining: afwezig.label.toLowerCase(), remainingTone: afwezig.tone };
  });
  // Wie rijdt er nú? Zelfde filter als de teller op de tegel — over álle
  // shifts, want een nachtdienst van gisteren kan nu nog bezig zijn. De
  // tijden tonen alleen de segmenten die op dit moment lopen.
  const drivingNow = groupShiftsByDriver(
    actieveShifts.filter((s) => !afwezigOpDag(String(s.driverId), s.date)),
  );
  const availableToday = users
    .filter(isRealDriver)
    .filter((u) =>
      !workingTodayIds.has(String(u.id)) &&
      // "Zit nú nog op de bus" telt alleen voor vandaag — morgen zegt de
      // actuele rit niets over beschikbaarheid.
      (dagOffset === 1 || !drivingNowIds.has(String(u.id))) &&
      !busyNameKeys.has(nameKey(u.name)))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    totalDrivers, driversActiveToday, ingeplandAfwezig, driversDrivingNow, todayAbsent,
    eersteStartMorgen, scheduledToday, drivingNow, availableToday,
  };
}

export type Bezetting = ReturnType<typeof berekenBezetting>;
