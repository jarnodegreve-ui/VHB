/**
 * Het paneel "Dekkingsinstellingen" van Openstaande diensten (14-12-2026):
 * dag-types met hun verwachte diensten, het lijstenvoorstel, de weekdagen met
 * hun periodes, de uitzonderingen en de kalender-voorzet.
 *
 * Alleen de opmaak woont hier. Alle toestand en elke schrijfactie blijven in
 * `src/views/CoverageView.tsx` en komen binnen als `staat` en `acties`: zo
 * overleeft een onbewaarde bewerking het sluiten van het paneel, zoals vóór
 * de verhuizing. De JSX is regel voor regel dezelfde als toen ze in de view
 * stond.
 *
 * Het paneel is een eigen chunk die pas laadt als het scherm openstaat
 * (`laadInstellenPaneel` in de view), zodat het niet meer in de warmup van de
 * staf zit. **Importeer hier niets wat alleen in de chunk van het scherm
 * leeft** (`src/lib/dekkingRijen.ts`, `schoolkalender.ts`, `advisor.ts`,
 * `shared/coverageGaps.ts` als waarde): dan leest het paneel uit de chunk van
 * het scherm, verliest dat scherm zijn plaats in de chunk-kaart van de warmup
 * en faalt `scripts/check-bundle-size.mjs` ("staat niet in de chunk-kaart").
 * Wat het paneel daaruit nodig heeft komt als prop (`rijSleutel`); een
 * `import type` mag altijd.
 */
import type { Dispatch, Ref, SetStateAction } from 'react';
import type { useVeldfouten } from '../../lib/formulier';
import type { rijSleutel as rijSleutelHulp } from '../../lib/dekkingRijen';
import { CalendarPlus, ChevronDown, X, Plus } from 'lucide-react';
import { cn } from '../../lib/ui';
import { Skeleton } from '../Skeleton';
import { EmptyState } from '../ui';
import { Badge, Button, FilterChip, IconButton, MicroLabel } from '../primitives';
import { Uitklap, uitklapChevron } from '../Uitklap';
import { Card, CardHeader } from '../Card';
import { DateInput, Input, Select } from '../Field';
import { aantal, formatDatumDMJ, MONTH_NAMES } from '../../lib/format';
import type { CoverageConfig, CoverageDayType, CoverageOverride, CoverageWeekdayPeriod } from '../../lib/coverage';
import type { VerwachtingVoorstel } from '../../../shared/coverageGaps';

// Weergave-volgorde maandag-eerst; dow = JS getUTCDay (0=zondag..6=zaterdag).
const WEEKDAY_ORDER: { dow: number; label: string }[] = [
  { dow: 1, label: 'Maandag' },
  { dow: 2, label: 'Dinsdag' },
  { dow: 3, label: 'Woensdag' },
  { dow: 4, label: 'Donderdag' },
  { dow: 5, label: 'Vrijdag' },
  { dow: 6, label: 'Zaterdag' },
  { dow: 0, label: 'Zondag' },
];

/**
 * Twee uitzonderingen op dezelfde dag (14-12): de dekking neemt de eerste in
 * de bewaarde volgorde (`resolveDayTypeMetBron`), dus de regel met de laagste
 * index `i`. Dat is NIET de bovenste op het scherm, want de lijst hier staat
 * op datum. De regel die op een dag verliest zegt het zelf: Jarno voegde op
 * 14-12 een tweede uitzondering voor 17/12 toe onder een bestaande en zag
 * niets veranderen. De kalender-voorzet maakt zulke overlap ook met opzet (een
 * feestdag vóór zijn vakantieweek), daarom is het een rustige regel en geen
 * fout: opslaan blijft altijd mogelijk. Verlopen en onvolledige regels doen
 * niet mee.
 *
 * Gerekend per dag, zoals de dekking zelf (tegenlezing 14-12: met twee
 * eerdere regels op één dag noemde de eerste versie de verkeerde): op elke dag
 * van deze regel wint de eerst bewaarde eerdere regel die de dag dekt. Kiest
 * die dezelfde lijst, dan krijgt de dag wat deze regel zegt en valt er niets
 * te melden.
 *
 * Bewust hier en niet in een gedeelde module: het paneel is een eigen chunk
 * en mag niets uit de chunk van het scherm lezen.
 */
const ISO_DAG = /^\d{4}-\d{2}-\d{2}$/;
/** De dag na een ISO-datum; leeg als het geen datum is. */
const dagNa = (iso: string): string => {
  if (!ISO_DAG.test(iso)) return '';
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
/** Een langere regel wordt niet per dag nagerekend: dan liever geen zin dan een halve. */
const VOORRANG_MAX_DAGEN = 400;

export function voorrangVoor(
  o: CoverageOverride,
  i: number,
  alle: ReadonlyArray<{ o: CoverageOverride; i: number; verlopen: boolean }>,
): string {
  if (!o.from || !o.to || !o.dayType || o.to < o.from) return '';
  // De eerder bewaarde regels die deze raken, in de bewaarde volgorde. Een
  // omgekeerde periode telt zoals de dekking ze leest (`parseOverrides` in
  // shared/coverageGaps.ts draait ze om).
  const eerder = alle
    .filter((x) => x.i < i && !x.verlopen && x.o.from && x.o.to && x.o.dayType)
    .map((x) => ({ i: x.i, van: x.o.from <= x.o.to ? x.o.from : x.o.to, tot: x.o.from <= x.o.to ? x.o.to : x.o.from, dayType: x.o.dayType }))
    .filter((x) => x.van <= o.to && o.from <= x.tot)
    .sort((a, b) => a.i - b.i);
  if (eerder.length === 0) return '';
  const stukken: Array<{ van: string; tot: string; dayType: string }> = [];
  let overal = true;
  let dag = o.from;
  for (let n = 0; dag && dag <= o.to && n < VOORRANG_MAX_DAGEN; n += 1, dag = dagNa(dag)) {
    const wint = eerder.find((x) => x.van <= dag && dag <= x.tot);
    if (!wint || wint.dayType === o.dayType) { overal = false; continue; }
    const vorig = stukken[stukken.length - 1];
    if (vorig && vorig.dayType === wint.dayType && dagNa(vorig.tot) === dag) vorig.tot = dag;
    else stukken.push({ van: dag, tot: dag, dayType: wint.dayType });
  }
  // Niet tot de laatste dag geraakt (geen datum, of te lang): niets zeggen.
  if (!(dag > o.to) || stukken.length === 0) return '';
  const dagen = (b: { van: string; tot: string }) => (b.van === b.tot ? formatDatumDMJ(b.van) : `${formatDatumDMJ(b.van)} t/m ${formatDatumDMJ(b.tot)}`);
  // Wat te doen hangt af van wat de planner wil (de kalender-voorzet zet zo'n
  // regel soms met opzet): beide wegen noemen, geen van beide opleggen.
  const advies = ' Pas de eerdere aan of haal deze weg.';
  if (stukken.length === 1) {
    const zin = `op ${dagen(stukken[0])} gaat de eerder toegevoegde uitzondering naar “${stukken[0].dayType}” voor.`;
    return overal ? `Deze regel doet niets: ${zin}${advies}` : `O${zin.slice(1)}`;
  }
  const delen = stukken.map((b) => `${dagen(b)} (“${b.dayType}”)`);
  const reeks = `${delen.slice(0, -1).join(', ')} en ${delen[delen.length - 1]}`;
  return overal
    ? `Deze regel doet niets: eerder toegevoegde uitzonderingen gaan voor op ${reeks}.${advies}`
    : `Eerder toegevoegde uitzonderingen gaan voor op ${reeks}.`;
}

/** Een bewerkbare rij draagt een lokale sleutel `_k` (nooit opgeslagen). */
type DagTypeRij = CoverageDayType & { _k: number };
type PeriodeRij = CoverageWeekdayPeriod & { _k: number };
type UitzonderingRij = CoverageOverride & { _k: number };

/** Wat het paneel toont: de toestand van de view, onveranderd doorgegeven. */
export type InstellenStaat = {
  config: CoverageConfig | null;
  dayTypes: DagTypeRij[];
  dayTypeNames: string[];
  weekdays: string[];
  weekdayPeriods: PeriodeRij[];
  overrides: UitzonderingRij[];
  gesorteerdeOverrides: { o: UitzonderingRij; i: number; verlopen: boolean }[];
  verlopenAantal: number;
  openDayTypes: Set<number>;
  weekdagenOpen: boolean;
  uitzonderingenOpen: boolean;
  kalenderOpen: boolean;
  kalFeest: string;
  kalMaDiWo: string;
  kalDo: string;
  kalVr: string;
  kalFout: string;
  voorstelOpen: boolean;
  voorstelLaden: boolean;
  voorstellen: VerwachtingVoorstel[] | null;
  saving: boolean;
  rijFouten: ReturnType<typeof useVeldfouten>;
  /** Als prop en niet als import: zie de kop van dit bestand. */
  rijSleutel: typeof rijSleutelHulp;
  year: number;
  monthIndex: number;
  instellingenRef: Ref<HTMLElement>;
  firstNameRef: Ref<HTMLInputElement>;
};

/** Wat het paneel kan doen: de handlers en setters van de view. */
export type InstellenActies = {
  addDayType: () => void;
  updateDayTypeName: (i: number, name: string) => void;
  beginDayTypeNameEdit: (i: number) => void;
  finishDayTypeNameEdit: (i: number) => void;
  toggleService: (i: number, svc: string) => void;
  toggleDayTypeOpen: (i: number) => void;
  removeDayType: (i: number) => void;
  setWeekday: (dow: number, name: string) => void;
  addWeekdayPeriod: () => void;
  setPeriodVanaf: (i: number, vanaf: string) => void;
  setPeriodWeekday: (i: number, dow: number, name: string) => void;
  removeWeekdayPeriod: (i: number) => void;
  addOverride: () => void;
  updateOverride: (i: number, field: keyof CoverageOverride, value: string) => void;
  removeOverride: (i: number) => void;
  ruimVerlopenOp: () => void;
  voegKalenderToe: () => void;
  setKalFeest: Dispatch<SetStateAction<string>>;
  setKalMaDiWo: Dispatch<SetStateAction<string>>;
  setKalDo: Dispatch<SetStateAction<string>>;
  setKalVr: Dispatch<SetStateAction<string>>;
  setKalFout: Dispatch<SetStateAction<string>>;
  setKalenderOpen: Dispatch<SetStateAction<boolean>>;
  setWeekdagenOpen: Dispatch<SetStateAction<boolean>>;
  setUitzonderingenOpen: Dispatch<SetStateAction<boolean>>;
  setVoorstelOpen: Dispatch<SetStateAction<boolean>>;
  haalVoorstelOp: () => Promise<void>;
  pasVoorstelToe: (v: VerwachtingVoorstel) => void;
  handleSave: () => Promise<void>;
};

export function InstellenPaneel({ staat, acties }: { staat: InstellenStaat; acties: InstellenActies }) {
  const {
    config, dayTypes, dayTypeNames, weekdays, weekdayPeriods, overrides, gesorteerdeOverrides, verlopenAantal, openDayTypes, weekdagenOpen, uitzonderingenOpen, kalenderOpen, kalFeest, kalMaDiWo, kalDo, kalVr, kalFout, voorstelOpen, voorstelLaden, voorstellen, saving, rijFouten, rijSleutel, year, monthIndex, instellingenRef, firstNameRef,
  } = staat;
  const {
    addDayType, updateDayTypeName, beginDayTypeNameEdit, finishDayTypeNameEdit, toggleService, toggleDayTypeOpen, removeDayType, setWeekday, addWeekdayPeriod, setPeriodVanaf, setPeriodWeekday, removeWeekdayPeriod, addOverride, updateOverride, removeOverride, ruimVerlopenOp, voegKalenderToe, setKalFeest, setKalMaDiWo, setKalDo, setKalVr, setKalFout, setKalenderOpen, setWeekdagenOpen, setUitzonderingenOpen, setVoorstelOpen, haalVoorstelOp, pasVoorstelToe, handleSave,
  } = acties;
  return (
        <Card ref={instellingenRef} padding="md" className="space-y-6">
          <CardHeader
            title="Dekkingsinstellingen"
            description="Beheer je dag-types, de verwachte diensten per type, welk type elke weekdag is, en uitzonderingen."
            aside={(
              <Button variant="primary" size="md" className="shrink-0" disabled={saving} onClick={handleSave}>
                {saving ? 'Opslaan…' : 'Opslaan'}
              </Button>
            )}
          />

          {!config ? (
            <div className="space-y-2.5">
              <Skeleton className="h-9 w-full" rounded="2xl" />
              <Skeleton className="h-9 w-4/5" rounded="2xl" />
              <Skeleton className="h-9 w-3/5" rounded="2xl" />
            </div>
          ) : config.services.length === 0 ? (
            <EmptyState kaal title="Geen diensten in het dienstoverzicht om uit te kiezen." />
          ) : (
            <>
              {/* 1. Dag-types + verwachte diensten */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <MicroLabel className="text-slate-500">Dag-types &amp; verwachte diensten</MicroLabel>
                  <Button variant="secondary" size="sm" icon={<Plus size={14} />} onClick={addDayType}>
                    Dag-type
                  </Button>
                </div>
                {dayTypes.length === 0 ? (
                  <p className="text-sm text-slate-500">Nog geen dag-types. Kies “Dag-type” om er een toe te voegen (bv. schooldag, vakantie, zaterdag, zondag).</p>
                ) : (
                  <div className="space-y-3">
                    {dayTypes.map((dt, i) => {
                      const selected = new Set(dt.services);
                      const fout = rijFouten.fouten[rijSleutel.dagtype(dt._k)];
                      const foutId = fout ? `${rijSleutel.dagtype(dt._k)}-fout` : undefined;
                      return (
                        <Card key={dt._k} tone="muted" padding="sm">
                          <div className="flex items-center gap-2">
                            <IconButton
                              label={openDayTypes.has(i) ? `Dag-type ${dt.name || ''} inklappen` : `Dag-type ${dt.name || ''} uitklappen`}
                              variant="ghost"
                              size="sm"
                              aria-expanded={openDayTypes.has(i)}
                              onClick={() => toggleDayTypeOpen(i)}
                            >
                              <ChevronDown size={16} className={uitklapChevron(openDayTypes.has(i))} />
                            </IconButton>
                            <Input
                              ref={i === 0 ? firstNameRef : undefined}
                              value={dt.name}
                              onChange={(e) => updateDayTypeName(i, e.target.value)}
                              onFocus={() => beginDayTypeNameEdit(i)}
                              onBlur={() => finishDayTypeNameEdit(i)}
                              placeholder="Naam dag-type"
                              aria-label="Naam dag-type"
                              aria-describedby={foutId}
                              invalid={Boolean(fout)}
                              className="flex-1 font-semibold"
                            />
                            <Badge tone="slate" className="shrink-0 tabular-nums">{dt.services.length} {dt.services.length === 1 ? 'dienst' : 'diensten'}</Badge>
                            <IconButton label="Dag-type verwijderen" variant="danger" size="sm" onClick={() => removeDayType(i)}><X size={16} /></IconButton>
                          </div>
                          {fout && <p id={foutId} className="mt-2 text-xs font-medium text-red-700">{fout}</p>}
                          <Uitklap open={openDayTypes.has(i)}>
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {config.services.map((svc) => {
                              const on = selected.has(svc);
                              return (
                                <FilterChip key={svc} active={on} onClick={() => toggleService(i, svc)} className="font-mono tabular-nums">
                                  {svc}
                                </FilterChip>
                              );
                            })}
                          </div>
                          </Uitklap>
                        </Card>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 1b. Lijsten uit de planning: voorstel per dag-type uit wat er
                  deze maand echt gereden wordt (verbeterronde 22-08, nr. 2). */}
              <div className="border-t border-hairline-subtle pt-5">
                {/* rauw: accordeonkop over de volle breedte (micro-label + omschrijving + chevron) */}
                <button
                  type="button"
                  onClick={() => setVoorstelOpen((v) => !v)}
                  aria-expanded={voorstelOpen}
                  className="flex min-h-11 w-full items-center justify-between gap-3 text-left"
                >
                  <div>
                    <MicroLabel className="text-slate-500">Lijsten uit de planning</MicroLabel>
                    <p className="text-xs font-medium text-slate-500 mt-0.5">Stel de dienstenlijsten voor op basis van wat er deze maand echt rijdt, de kortste weg na een dienstregelingswissel.</p>
                  </div>
                  <ChevronDown size={16} className={uitklapChevron(voorstelOpen, 180, 'shrink-0 text-slate-400')} />
                </button>
                <Uitklap open={voorstelOpen}>
                <div className="space-y-3 pt-3">
                <Button variant="secondary" size="sm" disabled={voorstelLaden} onClick={() => void haalVoorstelOp()}>
                  {voorstelLaden ? 'Berekenen…' : `Haal voorstel op (${MONTH_NAMES[monthIndex].toLowerCase()} ${year})`}
                </Button>
                {voorstellen !== null && (voorstellen.length === 0 ? (
                  <p className="text-sm text-slate-500">Geen voorstel mogelijk, te weinig dagen per dag-type in deze maand.</p>
                ) : (
                  <div className="space-y-2">
                    {voorstellen.map((v) => {
                      const huidig = dayTypes.find((dt) => dt.name.trim().toLowerCase() === v.dayType.trim().toLowerCase())?.services ?? null;
                      const lijstKloptAl = huidig !== null && huidig.length === v.codes.length
                        && v.codes.every((c) => huidig.some((h) => h.trim().toLowerCase() === c.code.trim().toLowerCase()));
                      return (
                        <Card key={v.dayType} tone="muted" padding="sm">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-slate-700 capitalize">{v.dayType}</span>
                            <Badge tone="slate" className="tabular-nums">{aantal(v.codes.length, 'dienst', 'diensten')} · {aantal(v.dagen, 'dag', 'dagen')}</Badge>
                            {lijstKloptAl ? (
                              <Badge tone="emerald" stil className="ml-auto shrink-0">Lijst klopt al</Badge>
                            ) : (
                              <Button variant="secondary" size="sm" className="ml-auto shrink-0" onClick={() => pasVoorstelToe(v)}>
                                {huidig === null ? 'Maak dag-type met deze lijst' : `Vervang lijst (nu ${huidig.length})`}
                              </Button>
                            )}
                          </div>
                          <p className="mt-2 text-xs font-mono font-medium text-slate-500 tabular-nums">{v.codes.map((c) => c.code).join(' · ')}</p>
                        </Card>
                      );
                    })}
                  </div>
                ))}
                </div>
                </Uitklap>
              </div>

              {/* 2. Standaard dag-type per weekdag */}
              <div className="border-t border-hairline-subtle pt-5">
                {/* rauw: accordeonkop over de volle breedte (micro-label + omschrijving + chevron) */}
                <button
                  type="button"
                  onClick={() => setWeekdagenOpen((v) => !v)}
                  aria-expanded={weekdagenOpen}
                  className="flex min-h-11 w-full items-center justify-between gap-3 text-left"
                >
                  <div>
                    <MicroLabel className="text-slate-500">Standaard per weekdag</MicroLabel>
                    <p className="text-xs font-medium text-slate-500 mt-0.5 tabular-nums">{weekdayPeriods.length > 0 ? `Basis + ${weekdayPeriods.length} ${weekdayPeriods.length === 1 ? 'periode' : 'periodes'}` : 'Basis-toewijzing'}, welk dag-type elke weekdag standaard is.</p>
                  </div>
                  <ChevronDown size={16} className={uitklapChevron(weekdagenOpen, 180, 'shrink-0 text-slate-400')} />
                </button>
                <Uitklap open={weekdagenOpen}>
                <div className="space-y-3 pt-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {WEEKDAY_ORDER.map(({ dow, label }) => (
                    <div key={dow} className="flex items-center justify-between gap-3 rounded-xl bg-surface-white ring-1 ring-hairline px-3 py-2">
                      <span className="text-label">{label}</span>
                      <Select
                        value={weekdays[dow] || ''}
                        onChange={(e) => setWeekday(dow, e.target.value)}
                        aria-label={`Dag-type voor ${label}`}
                        className="w-auto max-w-[55%]"
                      >
                        <option value="">geen</option>
                        {dayTypeNames.map((n) => <option key={n} value={n}>{n}</option>)}
                      </Select>
                    </div>
                  ))}
                </div>

                {/* Weekdag-periodes: bij een dienstregelingswissel (bv. schooljaar
                    vanaf 1 september) verandert wat elke weekdag is — zonder
                    ingangsdatum bleef de dekking eeuwig het oude regime
                    verwachten (melding Jarno 19-08). */}
                <div className="mt-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-xs font-medium text-slate-500">
                      Vanaf een datum kan een ándere toewijzing gelden, bv. het schooljaar-regime vanaf 1 september. De recentste ingangsdatum vóór een dag wint; uitzonderingen hieronder gaan altijd voor.
                    </p>
                    <Button variant="secondary" size="sm" icon={<Plus size={14} />} className="shrink-0" onClick={addWeekdayPeriod}>
                      Periode
                    </Button>
                  </div>
                  {weekdayPeriods.map((p, i) => {
                    const fout = rijFouten.fouten[rijSleutel.periode(p._k)];
                    const foutId = fout ? `${rijSleutel.periode(p._k)}-fout` : undefined;
                    return (
                    <Card key={p._k} tone="muted" padding="sm" className="space-y-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <MicroLabel className="text-slate-600">Vanaf</MicroLabel>
                        <DateInput
                          size="sm"
                          value={p.vanaf}
                          onChange={(v) => setPeriodVanaf(i, v)}
                          aria-label="Ingangsdatum van deze weekdag-toewijzing"
                          aria-describedby={foutId}
                          invalid={Boolean(fout)}
                        />
                        {fout && <span id={foutId} className="text-xs font-medium text-red-700">{fout}</span>}
                        <IconButton label="Periode verwijderen" variant="danger" size="sm" className="ml-auto" onClick={() => removeWeekdayPeriod(i)}><X size={16} /></IconButton>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {WEEKDAY_ORDER.map(({ dow, label }) => (
                          <div key={dow} className="flex items-center justify-between gap-3 rounded-xl bg-surface-white ring-1 ring-hairline px-3 py-2">
                            <span className="text-label">{label}</span>
                            <Select
                              value={p.weekdays[dow] || ''}
                              onChange={(e) => setPeriodWeekday(i, dow, e.target.value)}
                              aria-label={`Dag-type voor ${label} vanaf ${p.vanaf || 'de ingangsdatum'}`}
                              className="w-auto max-w-[55%]"
                            >
                              <option value="">geen</option>
                              {dayTypeNames.map((n) => <option key={n} value={n}>{n}</option>)}
                            </Select>
                          </div>
                        ))}
                      </div>
                    </Card>
                    );
                  })}
                </div>
                </div>
                </Uitklap>
              </div>

              {/* 3. Uitzonderingen */}
              <div className="border-t border-hairline-subtle pt-5">
                {/* rauw: accordeonkop over de volle breedte (micro-label + omschrijving + chevron) */}
                <button
                  type="button"
                  onClick={() => setUitzonderingenOpen((v) => !v)}
                  aria-expanded={uitzonderingenOpen}
                  className="flex min-h-11 w-full items-center justify-between gap-3 text-left"
                >
                  <div>
                    <MicroLabel className="text-slate-500">Uitzonderingen</MicroLabel>
                    <p className="text-xs font-medium text-slate-500 mt-0.5 tabular-nums">
                      {overrides.length === 0 ? 'Nog geen uitzonderingen' : `${overrides.length} ingesteld${verlopenAantal > 0 ? ` · ${verlopenAantal} verlopen` : ''}`}, een periode die afwijkt van de weekdag-standaard.
                    </p>
                  </div>
                  <ChevronDown size={16} className={uitklapChevron(uitzonderingenOpen, 180, 'shrink-0 text-slate-400')} />
                </button>
                <Uitklap open={uitzonderingenOpen}>
                <div className="space-y-3 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="min-w-0 text-xs font-medium text-slate-500">Bv. een schoolvakantie of feestdag (van = tot voor één dag). Chronologisch gesorteerd; verlopen uitzonderingen doen niets meer.</p>
                  <div className="flex shrink-0 gap-2">
                    {verlopenAantal > 0 && (
                      <Button variant="ghost" size="sm" onClick={ruimVerlopenOp}>
                        Ruim {verlopenAantal} verlopen op
                      </Button>
                    )}
                    <Button variant="secondary" size="sm" icon={<Plus size={14} />} onClick={addOverride}>
                      Uitzondering
                    </Button>
                  </div>
                </div>
                {overrides.length === 0 ? (
                  <p className="text-sm text-slate-500">Geen uitzonderingen, elke dag volgt de weekdag-standaard.</p>
                ) : (
                  <div className="space-y-2">
                    {gesorteerdeOverrides.map(({ o, i, verlopen }) => {
                      // Onvolledig blokkeert Opslaan en staat dan hier (tranche
                      // 3A); omgekeerde datums zegt de rij meteen.
                      const onvolledig = rijFouten.fouten[rijSleutel.uitzondering(o._k)];
                      const omgekeerd = !!o.from && !!o.to && o.to < o.from;
                      const rijFout = omgekeerd ? 'Tot en met ligt vóór Van.' : onvolledig ?? '';
                      const foutId = rijFout ? `${rijSleutel.uitzondering(o._k)}-fout` : undefined;
                      const voorrang = !rijFout && !verlopen ? voorrangVoor(o, i, gesorteerdeOverrides) : '';
                      return (
                        <div key={o._k} className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <DateInput size="sm" value={o.from} max={o.to || undefined} onChange={(v) => updateOverride(i, 'from', v)} aria-label="Van" aria-describedby={foutId} invalid={(Boolean(onvolledig) && !o.from) || omgekeerd} />
                            <span className="text-label">t/m</span>
                            <DateInput size="sm" value={o.to} min={o.from || undefined} onChange={(v) => updateOverride(i, 'to', v)} aria-label="Tot en met" aria-describedby={foutId} invalid={(Boolean(onvolledig) && !o.to) || omgekeerd} />
                            <span className="text-slate-400 font-semibold">→</span>
                            <Select value={o.dayType} onChange={(e) => updateOverride(i, 'dayType', e.target.value)} aria-label="Dag-type" aria-describedby={foutId} invalid={Boolean(onvolledig) && !dayTypeNames.includes(o.dayType)} className="w-auto">
                              <option value="">kies type</option>
                              {dayTypeNames.map((n) => <option key={n} value={n}>{n}</option>)}
                            </Select>
                            {verlopen && <Badge tone="slate">Verlopen</Badge>}
                            <IconButton label="Uitzondering verwijderen" variant="danger" size="sm" onClick={() => removeOverride(i)}><X size={16} /></IconButton>
                          </div>
                          {rijFout && <p id={foutId} className="text-xs font-medium text-red-700">{rijFout}</p>}
                          {voorrang && <p className="text-xs font-medium text-slate-500">{voorrang}</p>}
                        </div>
                      );
                    })}
                  </div>
                )}
                </div>
                </Uitklap>
              </div>

              {/* 4. Kalender-voorzet: feestdagen + schoolvakanties in één klik */}
              <div className="border-t border-hairline-subtle pt-5">
                {/* rauw: accordeonkop over de volle breedte (micro-label + omschrijving + chevron) */}
                <button
                  type="button"
                  onClick={() => setKalenderOpen((v) => !v)}
                  aria-expanded={kalenderOpen}
                  className="flex min-h-11 w-full items-center justify-between gap-3 text-left"
                >
                  <div>
                    <MicroLabel className="text-slate-500">Kalender 2026–2027</MicroLabel>
                    <p className="text-xs font-medium text-slate-500 mt-0.5">Feestdagen en schoolvakanties in één klik voorzetten als uitzonderingen.</p>
                  </div>
                  <ChevronDown size={16} className={uitklapChevron(kalenderOpen, 180, 'shrink-0 text-slate-400')} />
                </button>
                <Uitklap open={kalenderOpen}>
                <div className="space-y-3 pt-3">
                <p className="text-xs font-medium text-slate-500">
                  Zet de Belgische feestdagen (zondagsdienst) en de Vlaamse schoolvakanties (herfst, kerst, krokus, Pasen) in één keer voor als uitzonderingen. Je kiest hieronder welk dag-type elke groep krijgt; daarna gewoon controleren en opslaan. De zomervakantie stel je in via een weekdagperiode, zoals vanaf 1 september.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {([
                    { label: 'Feestdagen', waarde: kalFeest, zet: setKalFeest },
                    { label: 'Vakantie ma/di/wo', waarde: kalMaDiWo, zet: setKalMaDiWo },
                    { label: 'Vakantie donderdag', waarde: kalDo, zet: setKalDo },
                    { label: 'Vakantie vrijdag', waarde: kalVr, zet: setKalVr },
                  ] as const).map(({ label, waarde, zet }) => (
                    <div key={label} className={cn('flex items-center justify-between gap-3 rounded-xl bg-surface-white ring-1 px-3 py-2', kalFout && !waarde ? 'ring-red-200' : 'ring-hairline')}>
                      <span className="text-label">{label}</span>
                      <Select
                        value={waarde}
                        onChange={(e) => { zet(e.target.value); setKalFout(''); }}
                        aria-label={`Dag-type voor ${label.toLowerCase()}`}
                        aria-describedby={kalFout ? 'kalender-fout' : undefined}
                        invalid={!!kalFout && !waarde}
                        className="w-auto max-w-[55%]"
                      >
                        <option value="">overslaan</option>
                        {dayTypeNames.map((n) => <option key={n} value={n}>{n}</option>)}
                      </Select>
                    </div>
                  ))}
                </div>
                {kalFout && (
                  <p id="kalender-fout" role="alert" className="text-xs font-medium text-red-700">{kalFout}</p>
                )}
                <Button variant="secondary" size="sm" icon={<CalendarPlus size={14} />} onClick={voegKalenderToe}>
                  Zet voor in de lijst
                </Button>
                </div>
                </Uitklap>
              </div>

              <p className="text-xs font-medium text-slate-500">Vergeet niet op <span className="font-bold">Opslaan</span> te klikken.</p>
            </>
          )}
        </Card>
  );
}
