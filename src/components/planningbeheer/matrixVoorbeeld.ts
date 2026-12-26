import type { RefObject } from 'react';
import type { GedeeldeCodedienst, ImportDienstconflict } from '../../../shared/importDienstconflict';
import type { ImportCodeWijziging } from '../../../shared/importCodeWijziging';
import type { RuilNietToepasbaar } from '../../../shared/ruilNietToepasbaar';
import type { VerwachtingAfwijking } from '../../../shared/coverageGaps';
import type { HeropbouwPlanChauffeur } from '../../../shared/heropbouwPlan';
import type { VerlofBijCodedienst } from '../ImportVerlofBijCodediensten';
import type { ImportPlan } from '../ImportPlanChauffeurs';
import type { ZiekteReeks } from '../planningSignalen';
import type { ToonMeerStand } from '../ToonMeer';

/** Wat het scherm van een berekend voorbeeld onthoudt. */
export type MatrixVoorbeeld = {
  dienstConflicten: ImportDienstconflict[];
  gedeeldeCodediensten: GedeeldeCodedienst[];
  importedDays: number;
  detectedDrivers: number;
  generatedShifts: number;
  matchedServices: number;
  skippedAbsences: number;
  startDate: string | null;
  endDate: string | null;
  /** Volledig bereik van het bestand, vóór de periode-selectie. */
  fileStartDate: string | null;
  fileEndDate: string | null;
  importedDates: string[];
  /** Bereik van de matrix die nu al in het portaal staat (null = nog leeg). */
  existingStart: string | null;
  existingEnd: string | null;
  /** Bestaande matrixdagen binnen resp. buiten het importbereik. */
  replacedExistingDays: number;
  retainedDays: number;
  unknownCodes: string[];
  unmatchedDrivers: string[];
  verlofBijCodediensten: VerlofBijCodedienst[];
  verlofConflicts: Array<{ driverId: string; driverName: string; date: string; serviceNumber: string; leaveStart: string; leaveEnd: string }>;
  /** Diensten op ziek gemelde chauffeurs — informatief, blokkeert niet:
   *  ziekte is onvoorzien en de herverdeel-flow vangt dit na de import op. */
  ziekteDiensten: Array<{ driverId: string; driverName: string; date: string; serviceNumber: string; leaveStart: string; leaveEnd: string }>;
  controleMelding?: string;
  servicesWithoutSegments: string[];
  perDriver: Array<{
    driverName: string;
    driverId: string;
    daysWithCode: number;
    shiftsGenerated: number;
    servicesMatched: number;
    absences: number;
    servicesWithoutSegments: number;
  }>;
  /** Naamachtige kolommen ná de "aantal"-kolom: die leest de import niet. */
  parserWaarschuwingen: string[];
  /** Chauffeurs vergeleken met de planning vóór deze periode. */
  chauffeursNieuw: string[];
  chauffeursVerdwenen: Array<{ naam: string; laatste: string }>;
  /** "ziek" in de Excel zonder geregistreerde ziekteperiode in het portaal. */
  ziekTeRegistreren: ZiekteReeks[];
  /** Dag-type-lijsten die niet sporen met wat dit bestand echt rijdt. */
  verwachtingsCheck: VerwachtingAfwijking[];
  /** Doorgevoerde ruilen die na deze import met de planning in tegenspraak
   *  zijn: de dienst staat in de Excel bij iemand anders (06-11). */
  ruilenNietToepasbaar: RuilNietToepasbaar[];
  /** Per chauffeur de dagen die deze import verandert (ronde 6, punt 18);
   *  null = geen plan (geblokkeerd, niet te berekenen, onverwachte vorm). */
  plan: ImportPlan | null;
  codeWijzigingen: ImportCodeWijziging[] | null;
  /** De periode waarvoor dit voorbeeld berekend is. Het plan staat alleen in
   *  beeld zolang dat de periode is die de import zou versturen. */
  planPeriode: { van: string; tot: string };
};

/** Alles wat het venster met het voorbeeld toont en doet. `useMatrixImport`
 *  houdt de toestand bij, het scherm geeft dit in één keer door. */
export type ImportVoorbeeld = {
  matrixPreview: MatrixVoorbeeld | null;
  matrixPreviewOpen: boolean;
  setMatrixPreviewOpen: (open: boolean) => void;
  /** De schuifbare inhoud: een geweigerde import zet ze terug bovenaan. */
  voorbeeldInhoud: RefObject<HTMLDivElement | null>;
  dubbelIngepland: boolean;
  matrixPreviewHasIssues: boolean;
  matrixOverwriteSummary: null | {
    currentShiftCount: number;
    affectedExistingShifts: number;
    retainedExistingShifts: number;
    incomingShiftCount: number;
    currentStartDate: string | null;
    currentEndDate: string | null;
    gap: { van: string; tot: string; dagen: number } | null;
  };
  periodeVan: string;
  periodeTot: string;
  periodeIngevuld: boolean;
  periodeGekozen: boolean;
  handlePeriodeChange: (van: string, tot: string) => Promise<void>;
  isPreviewVerversen: boolean;
  isMatrixImporting: boolean;
  importPlan: ImportPlan | null;
  planLijst: ToonMeerStand<HeropbouwPlanChauffeur>;
  ziekteRegBusy: string | null;
  ziekteGeregistreerd: Set<string>;
  registreerZiekte: (reeks: ZiekteReeks) => Promise<void>;
  annuleerImport: () => void;
  confirmMatrixImport: () => Promise<void>;
};

/** Hetzelfde voor een onderdeel in het venster: daar is er altijd een voorbeeld. */
export type OpenImportVoorbeeld = ImportVoorbeeld & { matrixPreview: MatrixVoorbeeld };
