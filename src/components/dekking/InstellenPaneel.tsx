/**
 * Het paneel "Dekkingsinstellingen" van Openstaande diensten (14-12-2026):
 * dag-types met hun verwachte diensten, het lijstenvoorstel, de weekdagen met
 * hun periodes, de uitzonderingen en de kalender-voorzet.
 *
 * Alleen de opmaak woont hier. Alle toestand en elke schrijfactie staan in
 * `useDekkingsInstellingen.ts` en `useInstellenActies.ts`, die het scherm
 * aanroept, en komen binnen als `staat` en `acties`: zo overleeft een
 * onbewaarde bewerking het sluiten van het paneel, zoals vóór de verhuizing.
 * De JSX is regel voor regel dezelfde als toen ze in de view stond.
 * De vijf delen staan elk in een eigen bestand in deze map. Ze horen bij dezelfde
 * chunk: wat hieronder over importeren staat, geldt ook daar.
 *
 * Het paneel is een eigen chunk die pas laadt als het scherm openstaat
 * (`laadInstellenPaneel` in `InstellenPlek.tsx`), zodat het niet meer in de
 * warmup van de staf zit. **Importeer hier niets wat alleen in de chunk van het scherm
 * leeft** (die twee hooks, `src/lib/dekkingRijen.ts`, `schoolkalender.ts`, `advisor.ts`,
 * `shared/coverageGaps.ts` als waarde): dan leest het paneel uit de chunk van
 * het scherm, verliest dat scherm zijn plaats in de chunk-kaart van de warmup
 * en faalt `scripts/check-bundle-size.mjs` ("staat niet in de chunk-kaart").
 * Wat het paneel daaruit nodig heeft komt als prop (`rijSleutel`); een
 * `import type` mag altijd.
 */
import type { Dispatch, Ref, SetStateAction } from 'react';
import type { useVeldfouten } from '../../lib/formulier';
import type { rijSleutel as rijSleutelHulp } from '../../lib/dekkingRijen';
import { Skeleton } from '../Skeleton';
import { EmptyState } from '../ui';
import { Button } from '../primitives';
import { Card, CardHeader } from '../Card';
import type { CoverageConfig, CoverageDayType, CoverageOverride, CoverageWeekdayPeriod } from '../../lib/coverage';
import type { VerwachtingVoorstel } from '../../../shared/coverageGaps';
import { InstellenDagTypes } from './InstellenDagTypes';
import { InstellenKalender } from './InstellenKalender';
import { InstellenUitzonderingen } from './InstellenUitzonderingen';
import { InstellenVoorstel } from './InstellenVoorstel';
import { InstellenWeekdagen } from './InstellenWeekdagen';

// Het venster voor een hele dag reist mee in deze chunk: het scherm haalt haar
// op zodra het openstaat (`AllesToewijzenPlek`), en zo weegt het niet in de warmup van de staf.
export { AllesToewijzenVenster } from './AllesToewijzenVenster';

export { voorrangVoor } from './voorrang';

/** Een bewerkbare rij draagt een lokale sleutel `_k` (nooit opgeslagen). */
type DagTypeRij = CoverageDayType & { _k: number };
type PeriodeRij = CoverageWeekdayPeriod & { _k: number };
type UitzonderingRij = CoverageOverride & { _k: number };

/** Wat het paneel toont: de toestand uit `useInstellenActies`, onveranderd doorgegeven. */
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

/** Wat het paneel kan doen: de handlers en setters uit `useInstellenActies`. */
export type InstellenActies = {
  addDayType: () => void;
  updateDayTypeName: (i: number, name: string) => void;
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
  setKalFeest: (naam: string) => void;
  setKalMaDiWo: (naam: string) => void;
  setKalDo: (naam: string) => void;
  setKalVr: (naam: string) => void;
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
  const { config, saving, instellingenRef } = staat;
  const { handleSave } = acties;
  return (
        <Card ref={instellingenRef} padding="md" className="space-y-6">
          <CardHeader
            title="Dekkingsinstellingen"
            description="Beheer je dag-types, de verwachte diensten per type, welk type elke weekdag is, en uitzonderingen."
            aside={(
              // Zonder geladen instellingen (nog onderweg, of het laden mislukte) zou Opslaan alles leegmaken.
              <Button variant="primary" size="md" className="shrink-0" disabled={saving || !config} onClick={handleSave}>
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
              <InstellenDagTypes staat={staat} acties={acties} config={config} />

              {/* 1b. Lijsten uit de planning: voorstel per dag-type uit wat er
                  deze maand echt gereden wordt (verbeterronde 22-08, nr. 2). */}
              <InstellenVoorstel staat={staat} acties={acties} />

              {/* 2. Standaard dag-type per weekdag */}
              <InstellenWeekdagen staat={staat} acties={acties} />

              {/* 3. Uitzonderingen */}
              <InstellenUitzonderingen staat={staat} acties={acties} />

              {/* 4. Kalender-voorzet: feestdagen + schoolvakanties in één klik */}
              <InstellenKalender staat={staat} acties={acties} />

              <p className="text-xs font-medium text-slate-500">Vergeet niet op <span className="font-bold">Opslaan</span> te klikken.</p>
            </>
          )}
        </Card>
  );
}
