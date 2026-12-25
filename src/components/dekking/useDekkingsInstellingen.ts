import { useMemo, useRef, useState } from 'react';
import { fetchCoverageConfig, type CoverageConfig, type CoverageDayType } from '../../lib/coverage';
import { kiesOpNaam, naamVanKeuze, type LijstKeuze } from '../../lib/dekkingRijen';

/** Lokale rijsleutel voor de bewerkbare lijsten (nooit opgeslagen). */
let sleutelTeller = 0;
export const sleutel = () => ++sleutelTeller;

/**
 * De dekkingsinstellingen van Openstaande diensten: wat er bewaard is, en de
 * kopie die de planner bewerkt. Het scherm roept deze hook aan en houdt zo de
 * toestand, ook met het paneel Instellen dicht. Wat het paneel ermee doet, staat
 * in `useInstellenActies`.
 */
export function useDekkingsInstellingen() {
  const [config, setConfig] = useState<CoverageConfig | null>(null);
  // Bewerkbare config-state.
  // Elke lokale rij draagt een sleutel `_k` (B5, ronde 5): met `key={i}`
  // nam kaart 3 na het verwijderen van kaart 2 diens DOM (focus, open
  // datumkiezer) over. De sleutel blijft lokaal; handleSave bouwt de
  // payload veld voor veld op en stuurt hem nooit mee.
  const [dayTypes, setDayTypes] = useState<(CoverageDayType & { _k: number })[]>([]);
  // Een weekdag, een periode en een uitzondering onthouden de RIJ van de
  // gekozen lijst (`LijstKeuze`): zo volgt een nieuwe naam overal vanzelf.
  // De rest van het scherm leest `weekdays`, `weekdayPeriods` en `overrides`,
  // met de namen van nu.
  const [weekdagKeuzes, setWeekdagKeuzes] = useState<LijstKeuze[]>(['', '', '', '', '', '', '']);
  const [periodeKeuzes, setPeriodeKeuzes] = useState<{ _k: number; vanaf: string; weekdays: LijstKeuze[] }[]>([]);
  const [uitzonderingKeuzes, setUitzonderingKeuzes] = useState<{ _k: number; from: string; to: string; dayType: LijstKeuze }[]>([]);
  const naamNu = (keuze: LijstKeuze) => naamVanKeuze(keuze, dayTypes);
  const weekdays = useMemo(() => weekdagKeuzes.map(naamNu), [weekdagKeuzes, dayTypes]);
  const weekdayPeriods = useMemo(() => periodeKeuzes.map((p) => ({ ...p, weekdays: p.weekdays.map(naamNu) })), [periodeKeuzes, dayTypes]);
  const overrides = useMemo(() => uitzonderingKeuzes.map((o) => ({ ...o, dayType: naamNu(o.dayType) })), [uitzonderingKeuzes, dayTypes]);

  // Instellingen één keer (de bewerkbare kopie leeft in state); pas als dat
  // lukte hoeft het niet meer, anders probeert de volgende laad het opnieuw.
  const configGeladen = useRef(false);
  const laadConfig = async () => {
    const c = await fetchCoverageConfig();
    // Twee laadbeurten tegelijk (een trage eerste en intussen een andere maand):
    // het eerste antwoord telt, het tweede zou wissen wat er al ingevuld is.
    if (configGeladen.current) return;
    setConfig(c);
    const lijsten = (c.dayTypes || []).map((dt) => ({ _k: sleutel(), name: dt.name, services: [...(dt.services || [])] }));
    const kies = (n: string) => kiesOpNaam(n, lijsten);
    setDayTypes(lijsten);
    const w = Array.isArray(c.weekdays) && c.weekdays.length === 7 ? c.weekdays : ['', '', '', '', '', '', ''];
    setWeekdagKeuzes(w.map(kies));
    setPeriodeKeuzes((c.weekdayPeriods || []).map((p) => ({ _k: sleutel(), vanaf: p.vanaf, weekdays: (p.weekdays || []).map(kies) })));
    setUitzonderingKeuzes((c.overrides || []).map((o) => ({ ...o, _k: sleutel(), dayType: kies(o.dayType) })));
    configGeladen.current = true;
  };

  const dayTypeNames = useMemo(
    () => Array.from(new Set(dayTypes.map((d) => d.name.trim()).filter(Boolean))),
    [dayTypes],
  );

  return { config, dayTypes, setDayTypes, dayTypeNames, setWeekdagKeuzes, setPeriodeKeuzes, setUitzonderingKeuzes, weekdays, weekdayPeriods, overrides, configGeladen, laadConfig };
}
