import React, { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { telDiensten } from '../../lib/dienstTelling';
import { aantal, formatDatumDMJ, formatDayLong, formatPeriodeDMJ, formatTijdstip } from '../../lib/format';
import { AanwezigOpScherm } from '../../components/AanwezigOpScherm';
import { AlertTriangle, ChevronDown, RotateCcw, Trash2, Upload } from 'lucide-react';
import type { PlanningMatrixImportHistory, Shift, User } from '../../types';
import { cn, notify, openPdfInNewTab } from '../../lib/ui';
import { isoDate } from '../../lib/availability';
import { ConfirmationModal, EmptyState, ModalHeader, PageHeader, PageShell } from '../../components/ui';
import { apiFetch } from '../../lib/api';
import { matrixVerzoek, pakBestandIn, teGrootFout, type IngepaktBestand } from '../../lib/bestandInpakken';
import { Modal } from '../../components/Modal';
import { HeropbouwPlanChauffeurs, HeropbouwPlanModal, type HeropbouwPlanStand } from '../../components/HeropbouwPlanModal';
import { ToonMeer, useToonMeer } from '../../components/ToonMeer';
import { ImportCodeWijzigingen, leesCodeWijzigingen } from '../../components/ImportCodeWijzigingen';
import type { ImportCodeWijziging } from '../../../shared/importCodeWijziging';
import { GedeeldeCodediensten, ImportDienstconflicten } from '../../components/ImportDienstconflicten';
import type { GedeeldeCodedienst, ImportDienstconflict } from '../../../shared/importDienstconflict';
import type { HeropbouwPlan, HeropbouwPlanChauffeur } from '../../../shared/heropbouwPlan';
import { Badge, Button, MicroLabel } from '../../components/primitives';
import { Uitklap, uitklapChevron } from '../../components/Uitklap';
import { Callout } from '../../components/Callout';
import { Stat } from '../../components/Stat';
import { Card, CardHeader } from '../../components/Card';
import { DateInput, Field, Select } from '../../components/Field';
import { InfoTip } from '../../components/InfoTip';
import type { VerwachtingAfwijking } from '../../../shared/coverageGaps';
import { type RuilNietToepasbaar, beschrijfRuilNietToepasbaar } from '../../../shared/ruilNietToepasbaar';
import { VerwachtingAfwijkingLijst, ZiekteReeksRij, ziekteReeksSleutel, type ZiekteReeks } from '../../components/planningSignalen';
import { meldSchrijffout } from '../../lib/fouten';
import { Td, Th } from '../../components/TabelBasis';
import { MaandInput } from '../../components/MaandInput';

/** Wat het import-voorbeeld van het plan toont: de totalen en per chauffeur
 *  de dagen die veranderen. */
type ImportPlan = Pick<HeropbouwPlan, 'totaal' | 'chauffeurs'>;

const geblokkeerdPlan = (data: { error?: unknown; unknownCodes?: unknown; unmatchedDrivers?: unknown }): HeropbouwPlanStand => ({
  status: 'geblokkeerd',
  melding: String(data.error ?? ''),
  unknownCodes: Array.isArray(data.unknownCodes) ? data.unknownCodes : [],
  unmatchedDrivers: Array.isArray(data.unmatchedDrivers) ? data.unmatchedDrivers : [],
});

const GEEN_CHAUFFEURS: HeropbouwPlanChauffeur[] = [];
const ISO_DAG = /^\d{4}-\d{2}-\d{2}$/;
const isTekstLijst = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string');

/**
 * Het plan uit het antwoord van het voorbeeld, of null. Niets raden: ontbreekt
 * het plan (oudere server, geblokkeerd, niet te berekenen) of heeft het een
 * onverwachte vorm, dan is er geen plan en zegt het scherm dat. De totalen
 * van de server moeten bij zijn lijst passen (aantal chauffeurs, dagen, en
 * per soort): "geen wijzigingen" staat er alleen als de server dat echt zei.
 */
function leesImportPlan(ruw: any): ImportPlan | null {
  const totaal = ruw?.totaal;
  const chauffeurs = ruw?.chauffeurs;
  if (!totaal || !Array.isArray(chauffeurs)) return null;
  const tel: Record<string, number> = { erbij: 0, weg: 0, gewijzigd: 0 };
  let dagen = 0;
  for (const c of chauffeurs) {
    if (typeof c?.id !== 'string' || typeof c.naam !== 'string' || !Array.isArray(c.dagen) || c.dagen.length === 0) return null;
    for (const d of c.dagen) {
      if (typeof d?.dag !== 'string' || !ISO_DAG.test(d.dag) || !isTekstLijst(d.was) || !isTekstLijst(d.wordt) || typeof tel[d.soort] !== 'number') return null;
      tel[d.soort] += 1;
      dagen += 1;
    }
  }
  if (totaal.chauffeurs !== chauffeurs.length || totaal.dagen !== dagen || Object.keys(tel).some((soort) => totaal[soort] !== tel[soort])) return null;
  return { totaal, chauffeurs };
}

/** Inklapbare preview-sectie: de import-preview groeide naar acht blokken —
 *  met een kop + teller per blok blijft het scanbaar en klap je alleen open
 *  wat je wilt nalezen. Blokken met een actiepunt staan standaard open. */
function InklapSectie({ title, aantal, tone, defaultOpen, children }: {
  title: string;
  aantal?: number;
  tone: 'amber' | 'slate' | 'red';
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const kader = tone === 'amber'
    ? 'border-amber-200/70 bg-amber-50/70'
    : tone === 'red'
      ? 'border-red-200/70 bg-red-50/80'
      : 'border-hairline bg-surface-field';
  const label = tone === 'amber' ? 'text-amber-700' : tone === 'red' ? 'text-red-700' : 'text-slate-600';
  return (
    <div className={cn('rounded-3xl border', kader)}>
      {/* rauw: hele sectiekop (eyebrow + teller + chevron) is de uitklapknop */}
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex min-h-11 w-full items-center justify-between gap-3 px-5 py-4 text-left">
        <span className="flex items-center gap-2">
          <MicroLabel className={label}>{title}</MicroLabel>
          {typeof aantal === 'number' && <Badge tone={tone === 'red' ? 'red' : tone === 'amber' ? 'amber' : 'slate'} className="tabular-nums">{aantal}</Badge>}
        </span>
        <ChevronDown size={16} className={uitklapChevron(open, 180, cn('shrink-0', label))} />
      </button>
      <Uitklap open={open}>
        <div className="px-5 pb-5">{children}</div>
      </Uitklap>
    </div>
  );
}

export function ManageSchedulesView({ shifts, onSave, users, history, canAdminOverride, onMatrixImported }: { shifts: Shift[], onSave: (s: Shift[]) => void | boolean | Promise<void | boolean>, users: User[], history: PlanningMatrixImportHistory[], canAdminOverride: boolean, onMatrixImported: () => Promise<void> }) {
  // De bevestiging van "Planning opnieuw opbouwen" toont eerst de droge run
  // (09-10); null = dicht.
  const [planStand, setPlanStand] = useState<HeropbouwPlanStand | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [isMatrixImporting, setIsMatrixImporting] = useState(false);
  const [matrixPreviewOpen, setMatrixPreviewOpen] = useState(false);
  // Het geüploade .xls/.xlsx-bestand, één keer ingepakt (gzip, zie
  // src/lib/bestandInpakken.ts). Blijft in state zodat een andere periode en
  // de bevestiging precies hetzelfde versturen, zonder opnieuw te uploaden.
  const [pendingMatrixBestand, setPendingMatrixBestand] = useState<IngepaktBestand | null>(null);
  const [pendingMatrixFilename, setPendingMatrixFilename] = useState('');
  // Terugzetten naar het herstelpunt van een import (admin-only): knop in de
  // historiek + expliciete bevestigmodal — dit vervangt de volledige planning.
  const [restoreEntry, setRestoreEntry] = useState<PlanningMatrixImportHistory | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);
  // Gekozen importperiode: leeg tot de planner zelf Van en Tot en met kiest
  // (22-11; vroeger voorgevuld met het volledige bestand). De planner maakt
  // de Excel vaak maanden vooruit; alleen de gekozen periode gaat het portaal
  // in, het nog-niet-vaststaande deel blijft erbuiten.
  const [periodeVan, setPeriodeVan] = useState('');
  const [periodeTot, setPeriodeTot] = useState('');
  const [isPreviewVerversen, setIsPreviewVerversen] = useState(false);
  // Volgnummer tegen out-of-order preview-antwoorden bij snel datum-klikken.
  const previewVolgnummerRef = useRef(0);
  const voorbeeldInhoud = useRef<HTMLDivElement>(null);
  const [matrixPreview, setMatrixPreview] = useState<null | {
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
    verlofBijCodediensten: Array<{ driverId: string; driverName: string; date: string; serviceNumber: string }>;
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
  }>(null);
  const dubbelIngepland = !!matrixPreview?.dienstConflicten.length;
  const nakijken = !!(matrixPreview?.controleMelding || matrixPreview?.servicesWithoutSegments.length
    || matrixPreview?.gedeeldeCodediensten.length
    || matrixPreview?.ruilenNietToepasbaar.length || matrixPreview?.verlofBijCodediensten.length || matrixPreview?.ziekteDiensten.length);
  const matrixPreviewHasIssues = !!matrixPreview && (dubbelIngepland || matrixPreview.unknownCodes.length > 0 || matrixPreview.unmatchedDrivers.length > 0 || matrixPreview.verlofConflicts.length > 0);

  // Wijzigingen sinds laatste matrix-import (in-app verlof + dienstruil
  // beslissingen die nog niet in Excel verwerkt zijn).
  const [changesSinceImport, setChangesSinceImport] = useState<null | {
    lastImport: { createdAt: string; importedDays: number } | null;
    approvedLeave: Array<{ id: string; userName: string | null; startDate: string; endDate: string; type: string; decidedAt?: string }>;
    approvedSwaps: Array<{ id: string; requesterName: string | null; targetName: string | null; decidedAt?: string; swapType?: string }>;
  }>(null);
  const [changesExpanded, setChangesExpanded] = useState(false);
  const [printDriverId, setPrintDriverId] = useState<string>('');
  const [printMonth, setPrintMonth] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });

  const fetchChangesSince = async () => {
    try {
      const response = await apiFetch('/api/planning-matrix/changes-since-import');
      if (!response.ok) return;
      const data = await response.json();
      // Shape-guard: een afwijkende respons (fout-object, oude API) mag het
      // hele beheerscherm niet laten crashen op .approvedLeave.length.
      if (!data || !Array.isArray(data.approvedLeave) || !Array.isArray(data.approvedSwaps)) return;
      setChangesSinceImport(data);
    } catch (err) {
      console.error('changes-since-import fetch error:', err);
    }
  };

  useEffect(() => {
    fetchChangesSince();
  }, []);
  const matrixOverwriteSummary = useMemo(() => {
    if (!matrixPreview) return null;

    const { startDate, endDate, existingStart, existingEnd } = matrixPreview;
    // Een import vervangt alléén zijn eigen datumbereik: regels binnen het
    // bereik worden vervangen, alles daarbuiten blijft staan.
    const inSpan = (date: string) => Boolean(startDate && endDate && date >= startDate && date <= endDate);
    const affectedExistingShifts = shifts.filter((shift) => shift.date && inSpan(shift.date)).length;

    // Gat tussen de bestaande matrix en dit bestand. Server-bereik gebruiken,
    // niet shifts: dagen met enkel afwezigheidscodes tellen daar wél mee.
    const dayMs = 24 * 60 * 60 * 1000;
    const gapDagen = (van: string, tot: string) => Math.round((Date.parse(tot) - Date.parse(van)) / dayMs) - 1;
    let gap: { van: string; tot: string; dagen: number } | null = null;
    if (startDate && endDate && existingStart && existingEnd) {
      if (startDate > existingEnd && gapDagen(existingEnd, startDate) > 0) {
        gap = { van: existingEnd, tot: startDate, dagen: gapDagen(existingEnd, startDate) };
      } else if (endDate < existingStart && gapDagen(endDate, existingStart) > 0) {
        gap = { van: endDate, tot: existingStart, dagen: gapDagen(endDate, existingStart) };
      }
    }

    return {
      currentShiftCount: shifts.length,
      affectedExistingShifts,
      retainedExistingShifts: shifts.length - affectedExistingShifts,
      incomingShiftCount: matrixPreview.generatedShifts,
      currentStartDate: existingStart,
      currentEndDate: existingEnd,
      gap,
    };
  }, [matrixPreview, shifts]);

  const [isSyncing, setIsSyncing] = useState(false);
  const [isClearingPlanning, setIsClearingPlanning] = useState(false);

  // Eén weg naar voorbeeld en import: dezelfde ingepakte body, eerst langs de
  // controle op de platformgrens (matrixVerzoek). Een 413 zonder JSON komt
  // van het platform zelf en krijgt dezelfde uitleg met de grens, niet alleen
  // "Maak het bestand kleiner".
  const verstuurMatrix = async (pad: string, bestand: IngepaktBestand, extra?: Record<string, unknown>) => {
    const response = await apiFetch(pad, { method: 'POST', body: matrixVerzoek(bestand, extra) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 413 && !data.error) throw teGrootFout(bestand);
      throw Object.assign(new Error(data.details || data.error || ''), {
        status: response.status, dienstConflicten: data.blocked ? data.dienstConflicten : undefined,
        gedeeldeCodediensten: data.gedeeldeCodediensten,
      });
    }
    return data;
  };

  const fetchMatrixPreview = (bestand: IngepaktBestand, periode?: { van: string; tot: string }) =>
    verstuurMatrix('/api/planning-matrix/preview', bestand, periode ? { periode } : undefined);

  const previewToState = (data: any, periode: { van: string; tot: string }) => ({
    dienstConflicten: Array.isArray(data.dienstConflicten) ? data.dienstConflicten : [],
    gedeeldeCodediensten: Array.isArray(data.gedeeldeCodediensten) ? data.gedeeldeCodediensten : [],
    importedDays: data.importedDays || 0,
    detectedDrivers: data.detectedDrivers || 0,
    generatedShifts: data.generatedShifts || 0,
    matchedServices: data.matchedServices || 0,
    skippedAbsences: data.skippedAbsences || 0,
    startDate: data.startDate || null,
    endDate: data.endDate || null,
    fileStartDate: data.fileStartDate || null,
    fileEndDate: data.fileEndDate || null,
    importedDates: Array.isArray(data.importedDates) ? data.importedDates : [],
    existingStart: data.existingStart || null,
    existingEnd: data.existingEnd || null,
    replacedExistingDays: data.replacedExistingDays || 0,
    retainedDays: data.retainedDays || 0,
    unknownCodes: Array.isArray(data.unknownCodes) ? data.unknownCodes : [],
    unmatchedDrivers: Array.isArray(data.unmatchedDrivers) ? data.unmatchedDrivers : [],
    verlofBijCodediensten: Array.isArray(data.verlofBijCodediensten) ? data.verlofBijCodediensten : [],
    verlofConflicts: Array.isArray(data.verlofConflicts) ? data.verlofConflicts : [],
    ziekteDiensten: Array.isArray(data.ziekteDiensten) ? data.ziekteDiensten : [],
    controleMelding: typeof data.controleMelding === 'string' ? data.controleMelding : undefined,
    servicesWithoutSegments: Array.isArray(data.servicesWithoutSegments) ? data.servicesWithoutSegments : [],
    perDriver: Array.isArray(data.perDriver) ? data.perDriver : [],
    parserWaarschuwingen: Array.isArray(data.parserWaarschuwingen) ? data.parserWaarschuwingen : [],
    chauffeursNieuw: Array.isArray(data.chauffeursNieuw) ? data.chauffeursNieuw : [],
    chauffeursVerdwenen: Array.isArray(data.chauffeursVerdwenen) ? data.chauffeursVerdwenen : [],
    ziekTeRegistreren: Array.isArray(data.ziekTeRegistreren) ? data.ziekTeRegistreren : [],
    verwachtingsCheck: Array.isArray(data.verwachtingsCheck) ? data.verwachtingsCheck : [],
    ruilenNietToepasbaar: Array.isArray(data.ruilenNietToepasbaar) ? data.ruilenNietToepasbaar : [],
    plan: leesImportPlan(data.plan),
    codeWijzigingen: leesCodeWijzigingen(data.codeWijzigingen, periode.van, periode.tot),
    planPeriode: periode,
  });

  // Het plan hoort bij één bestand en één periode. Het staat alleen in beeld
  // als het voorbeeld berekend is voor de periode die nu in de velden staat
  // (dezelfde die de import verstuurt): na een mislukte herberekening of een
  // leeggemaakt datumveld toont het scherm geen plan van een vorige periode.
  // De import mag pas vertrekken als beide datums zelf gekozen zijn en het
  // voorbeeld in beeld voor precies die periode berekend is.
  // `periodeIngevuld` zegt alleen dat beide velden een geldige periode dragen
  // (voor de woorden op het scherm: "kies eerst" tegenover "wordt berekend" of
  // "niet berekend"); de poort van de import is `periodeGekozen`.
  const periodeIngevuld = !!periodeVan && !!periodeTot && periodeVan <= periodeTot;
  const periodeGekozen = !!matrixPreview && periodeIngevuld
    && matrixPreview.planPeriode.van === periodeVan && matrixPreview.planPeriode.tot === periodeTot;
  const importPlan = matrixPreview && periodeGekozen ? matrixPreview.plan : null;
  // Waarover de cijfers in beeld gaan zolang er geen periode gekozen is: het
  // hele bestand na het kiezen van een bestand, of de vorige periode als een
  // veld daarna weer leeggemaakt is.
  const voorbeeldIsHeleBestand = !!matrixPreview
    && (!matrixPreview.planPeriode.van || !matrixPreview.planPeriode.tot
      || (matrixPreview.planPeriode.van === (matrixPreview.fileStartDate ?? matrixPreview.planPeriode.van)
        && matrixPreview.planPeriode.tot === (matrixPreview.fileEndDate ?? matrixPreview.planPeriode.tot)));
  // De eerste tien chauffeurs, de rest op vraag; een ander bestand of een
  // andere periode begint opnieuw bij tien.
  const planLijst = useToonMeer(importPlan?.chauffeurs ?? GEEN_CHAUFFEURS, {
    sleutel: `${pendingMatrixFilename}|${matrixPreview?.planPeriode.van ?? ''}|${matrixPreview?.planPeriode.tot ?? ''}`,
  });

  // Eén-klik ziekte-registratie vanuit de preview: de reeks komt uit de Excel
  // ("ziek"-cellen zonder ziekteperiode in het portaal), de registratie loopt
  // via dezelfde route als het Ziekte-blad. Geregistreerde reeksen blijven
  // zichtbaar met een vinkje zodat de lijst niet onder je muis verschuift.
  const [ziekteRegBusy, setZiekteRegBusy] = useState<string | null>(null);
  const [ziekteGeregistreerd, setZiekteGeregistreerd] = useState<Set<string>>(new Set());
  const registreerZiekte = async (reeks: ZiekteReeks) => {
    if (!reeks.userId || ziekteRegBusy) return;
    const sleutel = ziekteReeksSleutel(reeks);
    setZiekteRegBusy(sleutel);
    try {
      const res = await apiFetch('/api/leave/sick-report', {
        method: 'POST',
        body: JSON.stringify({
          userId: reeks.userId,
          startDate: reeks.van,
          endDate: reeks.tot,
          comment: 'Geregistreerd vanuit de import-preview (stond als "ziek" in de Excel).',
        }),
      });
      const body = await res.json().catch(() => ({} as any));
      if (!res.ok) {
        meldSchrijffout('Ziekte registreren', { status: res.status, message: body.error });
        return;
      }
      notify(`Ziekte geregistreerd voor ${reeks.naam} (${reeks.van}${reeks.tot !== reeks.van ? ` t/m ${reeks.tot}` : ''}).`, 'success');
      setZiekteGeregistreerd((cur) => new Set(cur).add(sleutel));
    } catch (err) {
      meldSchrijffout('Ziekte registreren', err);
    } finally {
      setZiekteRegBusy(null);
    }
  };

  const handleMatrixFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    // Een nieuw bestand: een herberekening van het vorige bestand die nog
    // onderweg is telt niet meer mee (ze zou het voorbeeld van dit bestand
    // anders overschrijven met de cijfers en het plan van het vorige).
    const volgnummer = ++previewVolgnummerRef.current;
    setIsPreviewVerversen(false);
    try {
      setIsMatrixImporting(true);
      const bestand = await pakBestandIn(file);
      const data = await fetchMatrixPreview(bestand);
      if (volgnummer !== previewVolgnummerRef.current) return;
      setPendingMatrixBestand(bestand);
      setPendingMatrixFilename(file.name);
      setZiekteGeregistreerd(new Set());
      setMatrixPreview(previewToState(data, { van: data.startDate || '', tot: data.endDate || '' }));
      // De periode start LEEG (Jarno 22-11: "zolang ik niet expliciet aanduid
      // … mag er niks geimporteerd worden, enkel de gekozen periode"). Tot
      // 22-11 stond hier het volledige bestand voorgevuld, en ging een Excel
      // die maanden vooruit loopt in haar geheel het portaal in als niemand
      // de velden aanraakte. Het voorbeeld hierboven is wel al over het hele
      // bestand berekend, zodat het scherm het bereik en de fouten kan tonen.
      setPeriodeVan('');
      setPeriodeTot('');
      setMatrixPreviewOpen(true);
    } catch (error) {
      meldSchrijffout('Excel-voorbeeld maken', error);
    } finally {
      setIsMatrixImporting(false);
      if (event.target) event.target.value = '';
    }
  };

  // Periode gewijzigd in de preview: voorbeeld opnieuw berekenen over de
  // geselecteerde dagen (aantallen, conflicten en bereik-info schuiven mee).
  const handlePeriodeChange = async (van: string, tot: string) => {
    setPeriodeVan(van);
    setPeriodeTot(tot);
    if (!pendingMatrixBestand || !van || !tot || van > tot) return;
    const volgnummer = ++previewVolgnummerRef.current;
    try {
      setIsPreviewVerversen(true);
      const data = await fetchMatrixPreview(pendingMatrixBestand, { van, tot });
      if (volgnummer !== previewVolgnummerRef.current) return;
      setMatrixPreview(previewToState(data, { van, tot }));
    } catch (error) {
      if (volgnummer === previewVolgnummerRef.current) {
        // "Opnieuw proberen" blijft tien seconden staan en draagt het bestand
        // van deze render. Kwam er intussen een ander bestand, een andere
        // periode of Annuleren (elk verhoogt het volgnummer), dan hoort de
        // knop bij een voorbeeld dat er niet meer is en doet hij niets: anders
        // zette hij cijfers en plan van het vorige bestand onder het nieuwe.
        meldSchrijffout('Voorbeeld bijwerken', error, () => {
          if (volgnummer === previewVolgnummerRef.current) void handlePeriodeChange(van, tot);
        });
      }
    } finally {
      if (volgnummer === previewVolgnummerRef.current) setIsPreviewVerversen(false);
    }
  };

  const restoreImportSnapshot = async () => {
    if (!restoreEntry) return;
    try {
      setIsRestoring(true);
      const response = await apiFetch('/api/planning-matrix/restore', {
        method: 'POST',
        body: JSON.stringify({ historyId: restoreEntry.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(data.error || ''), { status: response.status });
      notify(`Planning teruggezet naar de stand van vóór de import van ${formatTijdstip(restoreEntry.createdAt)}.`, 'success');
      setRestoreEntry(null);
      await onMatrixImported();
    } catch (error) {
      meldSchrijffout('Terugzetten', error);
    } finally {
      setIsRestoring(false);
    }
  };

  const confirmMatrixImport = async () => {
    if (matrixPreviewHasIssues || isPreviewVerversen || isMatrixImporting) return;
    if (!pendingMatrixBestand) {
      notify('Er is geen matrixbestand klaar om te importeren.', 'error');
      return;
    }
    // Nooit zonder een zelf gekozen periode, en nooit met een andere dan die
    // van het getoonde voorbeeld (de knop staat dan ook uit).
    if (!periodeGekozen) {
      notify('Kies eerst de periode die je wil importeren.', 'error');
      return;
    }

    const volgnummer = previewVolgnummerRef.current;
    try {
      setIsMatrixImporting(true);
      const data = await verstuurMatrix('/api/planning-matrix/import', pendingMatrixBestand, {
        // Bestandsnaam mee voor de historiek ("welk bestand was dit ook
        // alweer?") — puur informatief.
        ...(pendingMatrixFilename ? { filename: pendingMatrixFilename } : {}),
        // Zelfde periode als het getoonde voorbeeld — de import verwerkt
        // en vervangt alleen de geselecteerde dagen.
        periode: { van: periodeVan, tot: periodeTot },
      });

      const syncNotes: string[] = [];
      if (Array.isArray(data.unknownCodes) && data.unknownCodes.length > 0) {
        syncNotes.push(`${data.unknownCodes.length} onbekende code${data.unknownCodes.length === 1 ? '' : 's'}`);
      }
      if (Array.isArray(data.unmatchedDrivers) && data.unmatchedDrivers.length > 0) {
        syncNotes.push(`${data.unmatchedDrivers.length} niet-gematchte chauffeur${data.unmatchedDrivers.length === 1 ? '' : 's'}`);
      }

      const periode = data.startDate && data.endDate
        ? ` (${formatDatumDMJ(data.startDate)} t/m ${formatDatumDMJ(data.endDate)} vervangen)`
        : '';
      notify(
        `Matrixplanning geïmporteerd: ${data.importedDays || 0} dagen${periode}, ${data.generatedShifts || 0} roosterregels opgebouwd${syncNotes.length ? `, ${syncNotes.join(', ')}` : ''}.`,
        data.controleMelding || data.ruilenNietToepasbaar?.length || data.verlofBijCodediensten?.length || data.gedeeldeCodediensten?.length ? 'info' : 'success'
      );
      if (data.controleMelding) notify(data.controleMelding, 'info');
      if (data.gedeeldeCodediensten?.length) {
        const [eerste, ...rest]: GedeeldeCodedienst[] = data.gedeeldeCodediensten;
        notify(`Controleer na de ruil wie ${eerste.dienst} uitvoert op ${formatDatumDMJ(eerste.date)}. In Excel bij ${eerste.kolommen.join(', ')}.${rest.length ? ` Nog ${rest.length} te controleren.` : ''}`, 'info');
      }
      if (data.verlofBijCodediensten?.length) {
        const eerste = data.verlofBijCodediensten[0];
        const meer = data.verlofBijCodediensten.length - 1;
        notify(`Gepland verlof bij ${eerste.driverName} op ${formatDatumDMJ(eerste.date)} voor ${eerste.serviceNumber}.${meer ? ` Nog ${meer} te controleren.` : ''} Controleer de verdeling.`, 'info');
      }
      // De gemiste ruilen nog eens bij naam na het importeren: het voorbeeld
      // toonde ze al, het log draagt ze ook, maar wie doorklikte ziet zo
      // meteen wie vandaag een dienst van de verkeerde persoon heeft (06-11).
      const gemist: RuilNietToepasbaar[] = Array.isArray(data.ruilenNietToepasbaar) ? data.ruilenNietToepasbaar : [];
      if (gemist.length > 0) {
        notify(
          `Let op: ${gemist.length === 1 ? 'een doorgevoerde ruil past' : `${gemist.length} doorgevoerde ruilen passen`} niet in deze Excel. ${gemist.slice(0, 3).map((r) => beschrijfRuilNietToepasbaar(r, formatDatumDMJ)).join('; ')}${gemist.length > 3 ? `; en nog ${gemist.length - 3}` : ''}.`,
          'info',
          { opties: { duurMs: 20_000 } },
        );
      }
      setMatrixPreviewOpen(false);
      setPendingMatrixBestand(null);
      setPendingMatrixFilename('');
      setMatrixPreview(null);
      setPeriodeVan('');
      setPeriodeTot('');
      setZiekteGeregistreerd(new Set());
      await onMatrixImported();
      await fetchChangesSince();
    } catch (error) {
      // Een ruil kan sinds het voorbeeld zijn goedgekeurd. Houd de reden in
      // beeld en trek het verouderde plan in, ook nadat de melding verdwijnt.
      if (volgnummer === previewVolgnummerRef.current && error instanceof Error && 'dienstConflicten' in error) {
        const conflicten = error.dienstConflicten;
        if (Array.isArray(conflicten) && conflicten.length) {
          const gedeeld = 'gedeeldeCodediensten' in error && Array.isArray(error.gedeeldeCodediensten) ? error.gedeeldeCodediensten : [];
          setMatrixPreview(vorige => vorige && { ...vorige, dienstConflicten: conflicten, gedeeldeCodediensten: gedeeld, plan: null, codeWijzigingen: null });
          if (voorbeeldInhoud.current) voorbeeldInhoud.current.scrollTop = 0;
        }
      }
      meldSchrijffout('Excel-import', error);
    } finally {
      setIsMatrixImporting(false);
    }
  };

  // Droge run vóór de bevestiging: dezelfde route met ?droog=1 schrijft niets
  // en geeft per chauffeur de dagen die zouden veranderen.
  const openPlan = async () => {
    if (!canAdminOverride) {
      notify('Deze synchronisatie is alleen beschikbaar voor admins.', 'error');
      return;
    }
    setPlanStand({ status: 'laden' });
    try {
      const response = await apiFetch('/api/planning/sync-from-matrix?droog=1', { method: 'POST' });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.plan) {
        setPlanStand({ status: 'klaar', plan: data.plan });
      } else if (response.status === 400 && data?.blocked) {
        setPlanStand(geblokkeerdPlan(data));
      } else {
        setPlanStand({ status: 'fout', melding: String(data?.error ?? `De server antwoordde met ${response.status}.`) });
      }
    } catch (error) {
      setPlanStand({ status: 'fout', melding: error instanceof Error && error.message ? error.message : 'Geen verbinding met de server.' });
    }
  };

  const handleSync = async () => {
    if (!canAdminOverride) {
      notify('Deze synchronisatie is alleen beschikbaar voor admins.', 'error');
      return;
    }
    try {
      setIsSyncing(true);
      const response = await apiFetch('/api/planning/sync-from-matrix', {
        method: 'POST',
      });
      const text = await response.text();
      
      if (!response.ok && !text.startsWith('{')) {
        console.error('Sync: geen JSON-antwoord. Status:', response.status, text.slice(0, 200));
        throw Object.assign(new Error(''), { status: response.status });
      }

      let data;
      try {
        data = JSON.parse(text);
      } catch (e) {
        console.error('Failed to parse JSON. Response text:', text);
        throw Object.assign(new Error(''), { status: response.status });
      }

      // Een ruil kan na het voorbeeld zijn goedgekeurd. Trek het oude plan
      // dan in en houd de reden zichtbaar tot de gebruiker zelf sluit.
      if (response.status === 400 && data?.blocked) return geblokkeerdPlan(data);
      if (data.success) {
        const syncNotes: string[] = [];
        if (Array.isArray(data.unknownCodes) && data.unknownCodes.length > 0) {
          syncNotes.push(`${data.unknownCodes.length} onbekende code${data.unknownCodes.length === 1 ? '' : 's'}`);
        }
        if (Array.isArray(data.unmatchedDrivers) && data.unmatchedDrivers.length > 0) {
          syncNotes.push(`${data.unmatchedDrivers.length} niet-gematchte chauffeur${data.unmatchedDrivers.length === 1 ? '' : 's'}`);
        }
        notify(`Planning opnieuw opgebouwd: ${data.generatedShifts || 0} roosterregels${syncNotes.length ? `, ${syncNotes.join(', ')}` : ''}.`, data.controleMelding ? 'info' : 'success');
        if (data.controleMelding) notify(data.controleMelding, 'info');
        await onMatrixImported();
      } else {
        meldSchrijffout('Synchronisatie', { status: response.status, message: data.error });
      }
    } catch (error) {
      console.error('Sync error:', error);
      meldSchrijffout('Synchronisatie', error);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleClearPlanning = async () => {
    if (!canAdminOverride) {
      notify('Planning wissen is alleen beschikbaar voor admins.', 'error');
      return;
    }
    try {
      setIsClearingPlanning(true);
      // App toast zelf succes/fout — geen valse 'gewist'-melding meer
      // wanneer de server de wipe weigert.
      const ok = await Promise.resolve(onSave([]));
      if (ok !== false) setConfirmClearOpen(false);
    } catch (error) {
      meldSchrijffout('Planning wissen', error);
    } finally {
      setIsClearingPlanning(false);
    }
  };

  return (
    <PageShell>
      <PageHeader
        view="beheer-roosters"
        title="Beheer planning"
        actions={<AanwezigOpScherm />}
      />
      <div className="grid gap-4 xl:grid-cols-[1.4fr_minmax(0,0.9fr)]">
        <Card padding="lg">
          <CardHeader
            title="Excel-matrix importeren"
            description="Upload het originele .xls/.xlsx-bestand; je controleert eerst een preview."
            aside={(
              <InfoTip label="Uitleg bij de import" align="right">
                <p>De server leest de praktijk-tab van het hele bestand, geen CSV-export of conversie nodig.</p>
                <p className="mt-2">De preview toont dagen, diensten, onbekende codes, niet-gematchte chauffeurs en services zonder uren. Alleen de gekozen periode wordt vervangen; planning daarbuiten blijft staan.</p>
              </InfoTip>
            )}
          />

          {(() => {
            if (!changesSinceImport) {
              return null;
            }
            // Ziekte is geen verlof (scheiding sinds 15-08, #370): een
            // geregistreerde ziekteperiode staat wel in de leave-tabel maar
            // hoort hier een eigen naam en telling te krijgen — de melding
            // "1 verlof goedgekeurd" voor een ziekmelding verwarde (19-08).
            const verlofSinds = changesSinceImport.approvedLeave.filter((l) => l.type !== 'ziekte');
            const ziekteSinds = changesSinceImport.approvedLeave.filter((l) => l.type === 'ziekte');
            const totalChanges = verlofSinds.length + ziekteSinds.length + changesSinceImport.approvedSwaps.length;
            const hasChanges = totalChanges > 0;
            const lastImportLabel = changesSinceImport.lastImport
              ? formatTijdstip(changesSinceImport.lastImport.createdAt)
              : 'nog nooit';

            // Neutraal vlak; de betekenis zit in één badge (amber = nog te
            // controleren, emerald = in sync) — geen volledig gekleurd paneel.
            // In sync = één stille regel zonder eigen vlak (geen doos in de
            // kaart, P3); het ingezonken vlak alleen als er iets te openen is.
            return (
              <div className={cn('mt-5', hasChanges && 'surface-muted rounded-2xl p-4')}>
                <div className="flex items-start gap-2">
                  {/* rauw: hele kop (titel + samenvatting + chevron) klapt de lijst open */}
                  <button
                    type="button"
                    onClick={() => hasChanges && setChangesExpanded((v) => !v)}
                    disabled={!hasChanges}
                    aria-expanded={hasChanges ? changesExpanded : undefined}
                    className="flex min-w-0 flex-1 items-start justify-between gap-3 text-left disabled:cursor-default"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-subsection-title">
                          {hasChanges ? 'Wijzigingen sinds vorige import' : 'Geen wijzigingen sinds vorige import'}
                        </h3>
                        <Badge tone={hasChanges ? 'amber' : 'emerald'} dot stil={!hasChanges} className="tabular-nums">
                          {hasChanges ? `${totalChanges} te controleren` : 'In sync'}
                        </Badge>
                      </div>
                      <p className="mt-1 text-sm text-slate-500">
                        {hasChanges
                          ? `${verlofSinds.length} verlof${verlofSinds.length === 1 ? '' : 'en'} en ${changesSinceImport.approvedSwaps.length} dienstruil${changesSinceImport.approvedSwaps.length === 1 ? '' : 'en'} goedgekeurd${ziekteSinds.length > 0 ? `, ${ziekteSinds.length} ziekteperiode${ziekteSinds.length === 1 ? '' : 's'} geregistreerd` : ''}.`
                          : 'Geen verloven, dienstruilen of ziekmeldingen in de app sinds je laatste import.'}
                        {' '}Laatste import: {lastImportLabel}.
                      </p>
                    </div>
                    {hasChanges && (
                      <ChevronDown size={16} className={uitklapChevron(changesExpanded, 180, 'mt-0.5 shrink-0 text-slate-400')} />
                    )}
                  </button>
                  <InfoTip label="Wat betekent dit?" align="right">
                    <p>Dienstruilen voert het portaal automatisch door, ook na een import, dit lijstje is ter controle voor je Excel-archief. Verlof verwerk je wél in Excel.</p>
                    <p className="mt-2">Ziekte hoeft niet vooraf in je Excel: na de import staan die diensten als te herverdelen klaar.</p>
                  </InfoTip>
                </div>
                <Uitklap open={hasChanges && changesExpanded}>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <div>
                      <MicroLabel className="mb-2">Verlof</MicroLabel>
                      {verlofSinds.length > 0 ? (
                        <ul className="space-y-1.5 text-xs text-slate-700">
                          {verlofSinds.map((l) => (
                            <li key={l.id} className="flex items-start gap-2">
                              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                              <span>
                                <span className="font-semibold">{l.userName}</span>
                                {', '}
                                {formatPeriodeDMJ(l.startDate, l.endDate)}
                                {l.type ? ` (${l.type})` : ''}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-slate-500">Geen.</p>
                      )}
                      {ziekteSinds.length > 0 && (
                        <>
                          <MicroLabel className="mb-2 mt-4">Ziekte</MicroLabel>
                          <ul className="space-y-1.5 text-xs text-slate-700">
                            {ziekteSinds.map((l) => (
                              <li key={l.id} className="flex items-start gap-2">
                                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500" />
                                <span>
                                  <span className="font-semibold">{l.userName}</span>
                                  {', ziek '}
                                  {formatPeriodeDMJ(l.startDate, l.endDate)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </>
                      )}
                    </div>
                    <div>
                      <MicroLabel className="mb-2">Dienstruil</MicroLabel>
                      {changesSinceImport.approvedSwaps.length > 0 ? (
                        <ul className="space-y-1.5 text-xs text-slate-700">
                          {changesSinceImport.approvedSwaps.map((s) => (
                            <li key={s.id} className="flex items-start gap-2">
                              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                              <span>
                                <span className="font-semibold">{s.requesterName}</span>
                                {' → '}
                                <span className="font-semibold">{s.targetName || '?'}</span>
                                {s.swapType === 'overname' && (
                                  <span className="text-slate-500"> · overname (geen tegenprestatie)</span>
                                )}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-slate-500">Geen.</p>
                      )}
                    </div>
                  </div>
                </Uitklap>
              </div>
            );
          })()}

          {/* Label-als-knop voor het verborgen file-input (de native
              bestandskiezer opent via het label). Zelfde maten als Button md. */}
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <label
              className={cn(
                'ios-pressable inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold sm:w-auto',
                isMatrixImporting ? 'cursor-not-allowed bg-slate-200 text-slate-500' : 'btn-primary'
              )}
            >
              <Upload size={16} />
              {isMatrixImporting ? 'Importeren…' : 'Excel-matrix uploaden'}
              <input
                type="file"
                accept=".xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="hidden"
                onChange={handleMatrixFileUpload}
                disabled={isMatrixImporting}
              />
            </label>
            {pendingMatrixFilename && (
              <span className="min-w-0 truncate text-xs font-medium text-slate-500">Geladen: {pendingMatrixFilename}</span>
            )}
          </div>
        </Card>

        {canAdminOverride ? (
        <Card padding="lg">
          <CardHeader
            title="Actieve planning"
            description="Opnieuw opbouwen uit de laatst geïmporteerde matrix, of volledig wissen."
            aside={(
              <InfoTip label="Uitleg bij opnieuw opbouwen" align="right">
                <p>Opnieuw opbouwen gebruikt de matrix die al in het portaal staat, je Excel hoef je niet opnieuw te uploaden.</p>
                <p className="mt-2">Na een wijziging van tijden of loopnummers in het Dienstoverzicht werkt het portaal de planning zelf bij, je hoeft daarvoor niet meer hierheen. Deze knop blijft nodig wanneer het dienstoverzicht meldt dat dat niet lukte (onbekende codes, niet-gematchte chauffeurs, of een heropbouw die ook zou wijzigen wie welke dienst rijdt), en na een aanpassing van planningscodes of gebruikersnamen.</p>
                <p className="mt-2">Handmatige wijzigingen in de planning gaan bij opnieuw opbouwen verloren.</p>
              </InfoTip>
            )}
          />
          <div className="mt-5 space-y-4">
            {/* Secundair: de gouden knop van dit scherm is "Excel-matrix
                uploaden" (afwerking 04-09, nr. 5). */}
            <Button
              variant="secondary"
              className="w-full sm:w-auto"
              onClick={() => void openPlan()}
              disabled={isSyncing || planStand !== null}
              icon={<RotateCcw size={16} className={isSyncing ? 'animate-spin' : ''} />}
            >
              {isSyncing ? 'Opnieuw opbouwen…' : 'Planning opnieuw opbouwen'}
            </Button>

            {/* Gevarenzone: compact, één regel + knop. */}
            <Callout
              tone="danger"
              compact
              action={(
                <Button variant="danger" size="sm" onClick={() => setConfirmClearOpen(true)} disabled={isClearingPlanning} icon={<Trash2 size={14} />}>
                  {isClearingPlanning ? 'Wissen…' : 'Planning wissen'}
                </Button>
              )}
            >
              Wis alle actieve roosterregels uit het portaal.
            </Callout>
          </div>
        </Card>
        ) : null}
      </div>

      <Card padding="lg">
        <CardHeader
          title="Recente matriximports"
          description="Laatste importmomenten met hun controlecijfers."
          aside={history.length > 0 ? <Badge tone="slate" className="tabular-nums">{history.length} imports</Badge> : undefined}
        />

        <div className="mt-5 space-y-3">
          {history.length > 0 ? history.slice(0, 8).map((entry) => {
            const hasIssues = entry.unknownCodes.length > 0 || entry.unmatchedDrivers.length > 0;
            return (
              <Card key={entry.id} tone="muted" padding="sm">
                <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-slate-800 tabular-nums">
                        {formatTijdstip(entry.createdAt)}
                      </p>
                      <Badge tone={hasIssues ? 'amber' : 'emerald'} dot stil={!hasIssues}>
                        {hasIssues ? 'Controle nodig' : 'Volledig herkend'}
                      </Badge>
                    </div>
                    {(entry.filename || entry.importedBy || (entry.periodStart && entry.periodEnd)) && (
                      <p className="mt-1.5 max-w-sm truncate text-xs text-slate-500">
                        {[
                          entry.filename,
                          entry.importedBy,
                          entry.periodStart && entry.periodEnd ? `${entry.periodStart} t/m ${entry.periodEnd}` : null,
                        ].filter(Boolean).join(' · ')}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="slate" className="tabular-nums">{aantal(entry.importedDays, 'dag', 'dagen')}</Badge>
                    <Badge tone="slate" className="tabular-nums">{aantal(entry.generatedShifts, 'dienst', 'diensten')}</Badge>
                    <Badge tone={entry.unknownCodes.length > 0 ? 'red' : 'emerald'} stil={entry.unknownCodes.length === 0} className="tabular-nums">
                      {entry.unknownCodes.length} onbekend
                    </Badge>
                    <Badge tone={entry.unmatchedDrivers.length > 0 ? 'amber' : 'emerald'} stil={entry.unmatchedDrivers.length === 0} className="tabular-nums">
                      {entry.unmatchedDrivers.length} chauffeur
                    </Badge>
                    {canAdminOverride && entry.snapshotPath && (
                      <Button variant="secondary" size="sm" icon={<RotateCcw size={14} />} disabled={isRestoring} onClick={() => setRestoreEntry(entry)}>
                        Zet terug
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          }) : (
            <EmptyState
              kaal
              title="Nog geen importhistoriek"
              message="Na je eerste bevestigde matrix-import verschijnt hier automatisch een historiek."
            />
          )}
        </div>
      </Card>

      <ConfirmationModal
        open={restoreEntry !== null}
        onClose={() => { if (!isRestoring) setRestoreEntry(null); }}
        onConfirm={() => { if (!isRestoring) void restoreImportSnapshot(); }}
        title="Planning terugzetten?"
        message={restoreEntry ? `De volledige planning en matrix gaan terug naar de stand van vóór de import van ${formatTijdstip(restoreEntry.createdAt)}${restoreEntry.filename ? ` (${restoreEntry.filename})` : ''}. Alles wat je ná die import wijzigde (latere imports, toewijzingen, geregistreerde ziektes) verdwijnt uit de planning.` : undefined}
        confirmText={isRestoring ? 'Bezig…' : 'Zet terug'}
        variant="warning"
      />

      <Card padding="lg">
        <CardHeader
          title="Print maandrooster"
          description="Maandoverzicht per chauffeur, printklaar of als PDF."
          aside={(
            <InfoTip label="Uitleg bij printen" align="right">
              Opent in een nieuw tabblad met een printvriendelijke layout. De printdialoog van je browser opent automatisch, kies daar "Opslaan als PDF" of druk direct af.
            </InfoTip>
          )}
        />
        <div className="mt-5 grid gap-4 md:grid-cols-[1fr_auto_auto] items-end">
          <Field label="Chauffeur" htmlFor="print-chauffeur">
            <Select
              id="print-chauffeur"
              value={printDriverId}
              onChange={(e) => setPrintDriverId(e.target.value)}
            >
              <option value="">Kies een chauffeur…</option>
              <option value="alle">Alle chauffeurs (blad per chauffeur)</option>
              {users
                .filter((u) => u.isActive !== false && u.name.toLowerCase() !== 'beheerder')
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
            </Select>
          </Field>
          <Field label="Maand" htmlFor="print-maand">
            <MaandInput id="print-maand" value={printMonth} onChange={setPrintMonth} />
          </Field>
          <Button
            variant="secondary"
            disabled={!printDriverId || !printMonth}
            onClick={() => {
              const url = `${window.location.origin}${window.location.pathname}?print-driver=${encodeURIComponent(printDriverId)}&print-month=${encodeURIComponent(printMonth)}`;
              // openPdfInNewTab i.p.v. rauwe window.open: in iOS-standalone geeft
              // window.open geregeld null → dan navigeren we in hetzelfde venster.
              openPdfInNewTab(url);
            }}
          >
            Open print-weergave
          </Button>
        </div>
      </Card>

      <Card padding="lg">
        <CardHeader
          title="Huidige planning"
          description="De actieve planning zoals ze nu in het portaal staat, vanaf vandaag."
        />
        <div className="mt-5">
        {(() => {
          // All-chauffeurs-overzicht (ScheduleView is strikt per-chauffeur en
          // toonde met een synthetische admin altijd leeg). Toont de actieve
          // planning vanaf vandaag, gegroepeerd per dag.
          const today = isoDate(new Date());
          const nameById = new Map(users.map((u) => [String(u.id), u.name]));
          const upcoming = shifts
            .filter((s) => s.date && s.date >= today)
            .sort((a, b) => a.date.localeCompare(b.date) || String(a.startTime || '').localeCompare(String(b.startTime || '')));
          if (upcoming.length === 0) {
            return <EmptyState title="Geen actieve planning" message={shifts.length === 0 ? 'Er is nog geen planning geïmporteerd.' : 'Geen diensten vanaf vandaag, importeer of synchroniseer een planning.'} />;
          }
          const byDate = new Map<string, Shift[]>();
          for (const s of upcoming) {
            const list = byDate.get(s.date) ?? [];
            list.push(s);
            byDate.set(s.date, list);
          }
          const driverCount = new Set(upcoming.map((s) => String(s.driverId))).size;
          return (
            <>
              <div className="flex flex-wrap gap-2 mb-4">
                <Badge tone="oker" stil className="tabular-nums">{aantal(telDiensten(upcoming), 'dienst', 'diensten')} vanaf vandaag</Badge>
                <Badge tone="slate" stil className="tabular-nums">{aantal(byDate.size, 'dag', 'dagen')}</Badge>
                <Badge tone="slate" stil className="tabular-nums">{aantal(driverCount, 'chauffeur', 'chauffeurs')}</Badge>
              </div>
              <div className="space-y-4 max-h-[28rem] overflow-y-auto pr-1">
                {[...byDate.entries()].map(([date, daysShifts]) => (
                  <div key={date}>
                    <MicroLabel className="mb-1.5">
                      {formatDayLong(date)}
                      <span className="ml-2 text-slate-500">· {daysShifts.length}</span>
                    </MicroLabel>
                    <div className="rounded-2xl border border-hairline divide-y divide-hairline-subtle">
                      {daysShifts.map((s) => (
                        <div key={s.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                          <span className="font-semibold text-slate-800 min-w-0 flex-1 truncate">{nameById.get(String(s.driverId)) || `Chauffeur ${s.driverId}`}</span>
                          <span className="text-slate-500 tabular-nums">{s.line || '--'}</span>
                          <span className="text-slate-500 text-xs tabular-nums whitespace-nowrap">{s.startTime}–{s.endTime}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          );
        })()}
        </div>
      </Card>

      {canAdminOverride ? (
        <HeropbouwPlanModal
          open={planStand !== null}
          stand={planStand}
          bezig={isSyncing}
          onClose={() => { if (!isSyncing) setPlanStand(null); }}
          onOpnieuw={() => void openPlan()}
          onBevestig={async () => { setPlanStand((await handleSync()) ?? null); }}
        />
      ) : null}

      {canAdminOverride ? (
        <ConfirmationModal
          open={confirmClearOpen}
          onClose={() => setConfirmClearOpen(false)}
          onConfirm={handleClearPlanning}
          title="Planning wissen"
          message="Deze actie verwijdert alle actieve roosterregels uit het portaal. Gebruik dit alleen als je bewust met een lege planning wilt starten."
          confirmText={isClearingPlanning ? "Wissen…" : "Planning wissen"}
          variant="danger"
        />
      ) : null}

      {/* Gedeelde Modal: ESC, backdrop-tap, safe-area en dvh (verbeterronde 29/07 #3).
          dismissOnBackdrop uit: een half gecontroleerde import-preview mag niet
          per ongeluk wegklikken. */}
      <Modal open={Boolean(matrixPreviewOpen && matrixPreview)} onClose={() => setMatrixPreviewOpen(false)} maxWidth="2xl" dismissOnBackdrop={false} className="flex max-h-overlay flex-col !overflow-hidden !p-0">
        {matrixPreview && (
        <>
              <ModalHeader
                title="Controleer voor je deze periode vervangt"
                description="Deze stap schrijft nog niets weg. Alleen de periode die je kiest wordt vervangen, planning daarbuiten blijft staan."
              />

              <div ref={voorbeeldInhoud} className="p-6 md:p-7 space-y-6 overflow-y-auto flex-1">
                <Card tone={matrixPreviewHasIssues ? 'danger' : nakijken ? 'warning' : 'success'} padding="sm" className="flex items-start gap-3">
                  <span className={cn('mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full', matrixPreviewHasIssues ? 'bg-red-500' : nakijken ? 'bg-amber-500' : 'bg-emerald-500')} />
                  <div className="min-w-0 flex-1">
                    <p className={cn('text-sm font-semibold', matrixPreviewHasIssues ? 'text-red-700' : nakijken ? 'text-amber-800' : 'text-emerald-700')}>
                      {matrixPreviewHasIssues ? 'Import geblokkeerd' : nakijken ? 'Controle nodig vóór import' : 'Klaar voor import'}
                    </p>
                    <p className={cn('mt-0.5 text-sm', matrixPreviewHasIssues ? 'text-red-800' : nakijken ? 'text-amber-900' : 'text-emerald-800')}>
                      {matrixPreview.dienstConflicten.some(c => c.dubbeleSchoolritten?.length)
                        ? 'Na de ruil zou dezelfde schoolrit twee keer bij één chauffeur terechtkomen. Controleer de betrokken Excel-cellen.'
                        : dubbelIngepland
                        ? 'Een chauffeur mag per dag maar één dienstnummer hebben. Bij een gesplitste dienst moet elk tijdvak verschillend zijn.'
                        : matrixPreviewHasIssues
                        ? 'Los eerst de onbekende codes, niet-gematchte chauffeurs of verlofconflicten op (planningscodes toevoegen, naam corrigeren, Excel aanpassen of verlof annuleren).'
                        : nakijken ? 'Bekijk de waarschuwingen en controleer de toewijzingen voordat je de periode vervangt.'
                        : 'Geen onbekende codes, niet-gematchte chauffeurs of verlofconflicten.'}
                    </p>
                    {dubbelIngepland && (
                      <ImportDienstconflicten
                        key={matrixPreview.planPeriode.van + matrixPreview.planPeriode.tot}
                        conflicten={matrixPreview.dienstConflicten}
                      />
                    )}
                    {matrixPreview.controleMelding && <p className="mt-2 text-body-sm text-amber-900">{matrixPreview.controleMelding}</p>}
                    <p className="mt-2 text-body-sm text-slate-700">Ook schoolritten, bureau en garage tellen mee als ze als dienst zijn ingesteld. Controleer ontbrekende uren apart.</p>
                  </div>
                </Card>

                {matrixPreview.gedeeldeCodediensten.length > 0 && (
                  <InklapSectie title="Dezelfde code bij een ruil" aantal={matrixPreview.gedeeldeCodediensten.length} tone="amber" defaultOpen>
                    <GedeeldeCodediensten diensten={matrixPreview.gedeeldeCodediensten} />
                  </InklapSectie>
                )}

                {matrixPreview.verlofBijCodediensten.length > 0 && (
                  <InklapSectie title="Gepland verlof bij een codedienst" aantal={matrixPreview.verlofBijCodediensten.length} tone="amber" defaultOpen>
                    <p className="text-sm text-amber-900">Dit verlof houdt de import niet tegen. Controleer wie deze opdrachten uitvoert.</p>
                    <ul className="mt-2 space-y-1 text-sm text-amber-900">
                      {matrixPreview.verlofBijCodediensten.map(c => (
                        <li key={c.driverId + ':' + c.date + ':' + c.serviceNumber}>{c.driverName} · {formatDatumDMJ(c.date)} · {c.serviceNumber}</li>
                      ))}
                    </ul>
                  </InklapSectie>
                )}

                {matrixPreview.verlofConflicts.length > 0 && (
                  <Card tone="danger" padding="sm">
                    <div className="flex items-start gap-3">
                      <div className="rounded-2xl bg-red-100 p-2 text-red-700"><AlertTriangle size={18} /></div>
                      <div className="flex-1">
                        <MicroLabel className="text-red-700">Conflict met goedgekeurd verlof</MicroLabel>
                        <p className="mt-1 text-sm font-medium text-red-900">
                          De Excel zet {matrixPreview.verlofConflicts.length} dienst{matrixPreview.verlofConflicts.length === 1 ? '' : 'en'} op een chauffeur die voor die dag al goedgekeurd verlof heeft.
                        </p>
                        <ul className="mt-3 space-y-1 text-xs text-red-900">
                          {matrixPreview.verlofConflicts.slice(0, 8).map((c, i) => (
                            <li key={i} className="flex items-start gap-2">
                              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" />
                              <span>
                                <span className="font-semibold">{c.driverName}</span>
                                {', '}
                                {formatDatumDMJ(c.date)}, dienst {c.serviceNumber}
                                <span className="text-red-700"> · verlof {formatPeriodeDMJ(c.leaveStart, c.leaveEnd)}</span>
                              </span>
                            </li>
                          ))}
                          {matrixPreview.verlofConflicts.length > 8 && (
                            <li className="italic text-red-700">… en nog {matrixPreview.verlofConflicts.length - 8} meer.</li>
                          )}
                        </ul>
                      </div>
                    </div>
                  </Card>
                )}

                {/* Doorgevoerde ruilen die deze Excel tegenspreekt (06-11): de
                    dienst staat bij de gever noch de ontvanger. De import gaat
                    door (waarschuwing, geen blokkade), maar zonder dit vak
                    verdween zo'n wissel stil in "(n niet toepasbaar)" en bleef
                    de ruil "Goedgekeurd" terwijl een derde de dienst reed. */}
                {matrixPreview.ruilenNietToepasbaar.length > 0 && (
                  <InklapSectie title="Doorgevoerde ruilen die niet in deze Excel passen" aantal={matrixPreview.ruilenNietToepasbaar.length} tone="amber" defaultOpen>
                    <p className="text-xs font-medium text-amber-900/80">
                      Goedgekeurd en doorgevoerd in het portaal, maar met dit bestand komt de dienst bij iemand anders te staan. Importeer je toch, dan rijdt die andere chauffeur de dienst en blijft de ruil als goedgekeurd staan. Zet de dienst in de Excel bij wie hem volgens de ruil rijdt, of controleer eerst wie hem moet rijden. Alleen vandaag en later staan hier.
                    </p>
                    <ul className="mt-3 space-y-1.5 text-xs text-amber-900">
                      {matrixPreview.ruilenNietToepasbaar.map((r) => (
                        <li key={`${r.id}-${r.been}`} className="flex items-start gap-2">
                          <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                          <span>
                            {beschrijfRuilNietToepasbaar(r, formatDatumDMJ)}
                            {r.handmatig && <span className="text-amber-700"> · ingevoerd door de planner</span>}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </InklapSectie>
                )}

                {/* Kolommen die de import bewust niet leest (ná "aantal"):
                    een chauffeur die daar per ongeluk staat, verdween tot nu
                    geruisloos uit het portaal. */}
                {matrixPreview.parserWaarschuwingen.length > 0 && (
                  <InklapSectie title="Kolommen buiten de import" aantal={matrixPreview.parserWaarschuwingen.length} tone="amber" defaultOpen>
                    <ul className="space-y-1.5 text-xs font-medium text-amber-900">
                      {matrixPreview.parserWaarschuwingen.map((w, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                          <span>{w}</span>
                        </li>
                      ))}
                    </ul>
                  </InklapSectie>
                )}

                {/* Chauffeurs vergeleken met de planning vóór deze periode:
                    een weggevallen Excel-kolom (of een nieuwe collega) valt zo
                    op vóór je vervangt, niet weken later op de dekking. */}
                {(matrixPreview.chauffeursVerdwenen.length > 0 || matrixPreview.chauffeursNieuw.length > 0) && (
                  <InklapSectie
                    title="Chauffeurs veranderd t.o.v. de vorige planning"
                    aantal={matrixPreview.chauffeursVerdwenen.length + matrixPreview.chauffeursNieuw.length}
                    tone="amber"
                    defaultOpen
                  >
                    <p className="text-xs font-medium text-amber-900/80">
                      Klopt dit met de realiteit (vertrokken of nieuwe collega), dan is er niets aan de hand, staat hier iemand die nog gewoon rijdt, controleer dan zijn kolom in de Excel.
                    </p>
                    <div className="mt-3 space-y-2 text-xs text-amber-900">
                      {matrixPreview.chauffeursVerdwenen.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold">Niet meer in dit bestand:</span>
                          {/* Datum ín de badge: een title-tooltip bestaat niet op
                              touch, en juist "t/m wanneer?" stuurt de beoordeling. */}
                          {matrixPreview.chauffeursVerdwenen.map((c) => (
                            <Badge key={c.naam} tone="amber" className="tabular-nums">{c.naam} · t/m {formatDatumDMJ(c.laatste)}</Badge>
                          ))}
                        </div>
                      )}
                      {matrixPreview.chauffeursNieuw.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold">Nieuw in dit bestand:</span>
                          {matrixPreview.chauffeursNieuw.map((naam) => (
                            <Badge key={naam} tone="emerald" stil>{naam}</Badge>
                          ))}
                        </div>
                      )}
                    </div>
                  </InklapSectie>
                )}

                {/* "ziek" in de Excel zonder ziekteperiode in het portaal: het
                    Ziekte-blad, de digest en de advisor kennen die afwezigheid
                    dan niet. Registreren kan meteen hiervandaan. */}
                {matrixPreview.ziekTeRegistreren.length > 0 && (
                  <InklapSectie title="Ziekte nog niet geregistreerd" aantal={matrixPreview.ziekTeRegistreren.length} tone="amber" defaultOpen>
                    <p className="text-xs font-medium text-amber-900/80">
                      Deze chauffeurs staan in de Excel als "ziek", maar hebben geen ziekteperiode in het portaal, het Ziekte-blad en de meldingen kennen hen dan niet. Registreren kan meteen:
                    </p>
                    {/* Zelfde rij-component als het Ziekte-blad: één presentatie
                        (datumvorm, knoptekst, chips) op beide plekken. */}
                    <ul className="mt-3 space-y-2">
                      {matrixPreview.ziekTeRegistreren.map((r) => {
                        const sleutel = ziekteReeksSleutel(r);
                        return (
                          <ZiekteReeksRij
                            key={sleutel}
                            reeks={r}
                            bezig={ziekteRegBusy === sleutel}
                            klaar={ziekteGeregistreerd.has(sleutel)}
                            disabled={!!ziekteRegBusy}
                            onRegistreer={registreerZiekte}
                          />
                        );
                      })}
                    </ul>
                  </InklapSectie>
                )}

                {/* Dag-type-lijsten die niet sporen met wat dit bestand rijdt:
                    een dienstregelingswissel valt zo al hier op, niet pas als
                    fantoomgaten op de dekking (20-08). */}
                {matrixPreview.verwachtingsCheck.length > 0 && (
                  <InklapSectie title="Dekking-verwachtingen wijken af" aantal={matrixPreview.verwachtingsCheck.length} tone="amber" defaultOpen>
                    <p className="text-xs font-medium text-amber-900/80">
                      Vergelijking van de dag-type-lijsten (Openstaande diensten → Instellen) met wat dit bestand echt rijdt:
                    </p>
                    <VerwachtingAfwijkingLijst afwijkingen={matrixPreview.verwachtingsCheck} />
                  </InklapSectie>
                )}

                {/* Informatief, blokkeert niet: ziekte is onvoorzien — de Excel
                    wordt vooraf gemaakt. Na de import staan deze diensten als
                    "nog te herverdelen" op dashboard en maandplanning. */}
                {matrixPreview.ziekteDiensten.length > 0 && (
                  <InklapSectie title="Ziek gemelde chauffeurs in deze Excel" aantal={matrixPreview.ziekteDiensten.length} tone="amber">
                    <p className="text-sm font-medium text-amber-900">
                      {matrixPreview.ziekteDiensten.length} dienst{matrixPreview.ziekteDiensten.length === 1 ? ' staat' : 'en staan'} op een chauffeur die ziek gemeld is.
                      Ziekte op zich houdt de import niet tegen. Na een geslaagde import staan deze diensten als "nog te herverdelen" op het dashboard en in de maandplanning.
                    </p>
                    <ul className="mt-3 space-y-1 text-xs text-amber-900">
                      {matrixPreview.ziekteDiensten.slice(0, 6).map((c, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                          <span>
                            <span className="font-semibold">{c.driverName}</span>
                            {', '}
                            {formatDatumDMJ(c.date)}, dienst {c.serviceNumber}
                            <span className="opacity-75"> · ziek {formatPeriodeDMJ(c.leaveStart, c.leaveEnd)}</span>
                          </span>
                        </li>
                      ))}
                      {matrixPreview.ziekteDiensten.length > 6 && (
                        <li className="italic opacity-75">… en nog {matrixPreview.ziekteDiensten.length - 6} meer.</li>
                      )}
                    </ul>
                  </InklapSectie>
                )}

                <div className="grid gap-4 md:grid-cols-4">
                  <Stat label="Dagen" value={matrixPreview.importedDays} />
                  <Stat label="Chauffeurs" value={matrixPreview.detectedDrivers} />
                  <Stat label="Roosterregels" value={matrixPreview.generatedShifts} />
                  <Stat label="Afwezigheden" value={matrixPreview.skippedAbsences} />
                </div>

                <div className="grid gap-4 md:grid-cols-[1.3fr_1fr]">
                  <Card className="@container">
                    <div className="flex items-center justify-between gap-3">
                      <MicroLabel>Importperiode</MicroLabel>
                      {isPreviewVerversen && <MicroLabel className="text-oker-700">Bijwerken…</MicroLabel>}
                    </div>
                    <p className="mt-2 text-sm font-medium text-slate-500">
                      Het bestand loopt van {matrixPreview.fileStartDate ? formatDatumDMJ(matrixPreview.fileStartDate) : '?'} t/m {matrixPreview.fileEndDate ? formatDatumDMJ(matrixPreview.fileEndDate) : '?'}. Alleen de periode die je hieronder kiest wordt geïmporteerd en vervangen; latere maanden die nog niet vaststaan laat je erbuiten.
                    </p>
                    <div className="mt-3 grid gap-3 @xs:grid-cols-2">
                      <Field label="Van" htmlFor="import-periode-van">
                        <DateInput
                          id="import-periode-van"
                          disabled={isMatrixImporting}
                          value={periodeVan}
                          min={matrixPreview.fileStartDate ?? undefined}
                          max={periodeTot || matrixPreview.fileEndDate || undefined}
                          onChange={(v) => handlePeriodeChange(v, periodeTot)}
                        />
                      </Field>
                      <Field label="Tot en met" htmlFor="import-periode-tot">
                        <DateInput
                          id="import-periode-tot"
                          disabled={isMatrixImporting}
                          value={periodeTot}
                          min={periodeVan || matrixPreview.fileStartDate || undefined}
                          max={matrixPreview.fileEndDate ?? undefined}
                          onChange={(v) => handlePeriodeChange(periodeVan, v)}
                        />
                      </Field>
                    </div>
                    {periodeGekozen ? (
                      <p className="mt-3 text-sm font-medium text-slate-500">
                        {matrixPreview.importedDays} dag{matrixPreview.importedDays === 1 ? '' : 'en'} geselecteerd. Alleen dit bereik wordt vervangen{matrixPreview.retainedDays > 0
                          ? `, ${matrixPreview.retainedDays} bestaande dag${matrixPreview.retainedDays === 1 ? ' erbuiten blijft' : 'en erbuiten blijven'} staan.`
                          : '; er staat geen planning buiten dit bereik.'}
                      </p>
                    ) : !periodeIngevuld ? (
                      <p className="mt-3 text-sm font-semibold text-amber-800" role="status">
                        Nog geen periode gekozen. Kies Van en Tot en met: zonder periode wordt er niets geïmporteerd. De cijfers op dit scherm gelden tot dan voor {voorbeeldIsHeleBestand ? 'het hele bestand' : formatPeriodeDMJ(matrixPreview.planPeriode.van, matrixPreview.planPeriode.tot)}.
                      </p>
                    ) : isPreviewVerversen ? (
                      <p className="mt-3 text-sm font-medium text-slate-500" role="status">
                        Het voorbeeld voor deze periode wordt berekend…
                      </p>
                    ) : (
                      // Beide datums staan er, maar het voorbeeld in beeld is
                      // niet van deze periode: de herberekening is mislukt.
                      // Dezelfde datum opnieuw intikken geeft niets door, dus
                      // staat de weg terug hier (de toast is na tien seconden weg).
                      <div className="mt-3 flex flex-wrap items-center gap-3">
                        <p className="text-sm font-semibold text-amber-800" role="status">
                          Het voorbeeld voor deze periode is niet berekend. Tot dan wordt er niets geïmporteerd.
                        </p>
                        <Button variant="secondary" size="sm" onClick={() => { void handlePeriodeChange(periodeVan, periodeTot); }}>
                          Opnieuw berekenen
                        </Button>
                      </div>
                    )}
                  </Card>

                  <Card>
                    <MicroLabel>Impact op actieve planning</MicroLabel>
                    <p className="mt-2 text-lg font-semibold text-slate-900">
                      <span className="font-mono tabular-nums tracking-[-0.01em]">{matrixOverwriteSummary?.affectedExistingShifts || 0}</span> bestaande roosterregels geraakt
                    </p>
                    <p className="mt-2 text-sm font-medium text-slate-500">
                      {matrixOverwriteSummary?.currentShiftCount || 0} actieve regels in totaal; {matrixOverwriteSummary?.incomingShiftCount || 0} nieuwe komen binnen, {matrixOverwriteSummary?.retainedExistingShifts || 0} buiten het bereik blijven ongewijzigd.
                    </p>
                  </Card>
                </div>

                <Card tone="accent" padding="sm">
                  <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                    <div>
                      <MicroLabel className="text-oker-700">Wat wordt overschreven</MicroLabel>
                      <p className="mt-2 text-sm font-medium text-oker-900">
                        {matrixOverwriteSummary?.affectedExistingShifts || 0} bestaande roosterregels binnen het importbereik worden vervangen door {matrixPreview.generatedShifts} nieuw opgebouwde roosterregels. Alles buiten het bereik blijft staan.
                      </p>
                    </div>
                    <Badge tone="oker" className="tabular-nums">
                      {matrixOverwriteSummary?.currentStartDate
                        ? `Actief: ${formatDatumDMJ(matrixOverwriteSummary.currentStartDate)}${matrixOverwriteSummary.currentEndDate && matrixOverwriteSummary.currentEndDate !== matrixOverwriteSummary.currentStartDate ? ` t/m ${formatDatumDMJ(matrixOverwriteSummary.currentEndDate)}` : ''}`
                        : 'Nog geen actieve planning'}
                    </Badge>
                  </div>
                </Card>

                {/* De periodes sluiten niet aan: dagen zonder planning tussen de
                    bestaande matrix en dit bestand. Meestal een verkeerd of
                    onvolledig bestand — informatief, blokkeert niet. */}
                {matrixOverwriteSummary?.gap && (
                  <Card tone="warning" padding="sm">
                    <div className="flex items-start gap-3">
                      <div className="rounded-2xl bg-amber-100 p-2 text-amber-700"><AlertTriangle size={18} /></div>
                      <div>
                        <MicroLabel className="text-amber-700">De periodes sluiten niet aan</MicroLabel>
                        <p className="mt-1 text-sm font-medium text-amber-900">
                          Tussen {formatDatumDMJ(matrixOverwriteSummary.gap.van)} en {formatDatumDMJ(matrixOverwriteSummary.gap.tot)} {matrixOverwriteSummary.gap.dagen === 1 ? 'valt 1 dag' : `vallen ${matrixOverwriteSummary.gap.dagen} dagen`} zonder planning.
                          Controleer of je het juiste bestand uploadt. Een gat tussen periodes houdt de import op zich niet tegen.
                        </p>
                      </div>
                    </div>
                  </Card>
                )}

                {/* Wat de import voor wie verandert (ronde 6, punt 18): hetzelfde
                    soort plan als de droge run van de heropbouw, berekend met
                    de opbouw en de ruil-replay van de import zelf. Bij een
                    blokkade schrijft de import niets, dan staat hier niets.
                    Geen plan (niet te berekenen, onverwachte vorm, of van een
                    andere periode dan de velden hierboven) is één neutrale
                    regel, nooit "geen wijzigingen": de import blijft mogelijk.
                    De codediensten staan apart, omdat hun verdeling uit de
                    matrix komt en ook zonder de tijdregels bekend kan zijn. */}
                {!matrixPreviewHasIssues && (
                  <section aria-label="Wat verandert voor de chauffeurs">
                    <Card>
                      <MicroLabel>Wat verandert voor de chauffeurs</MicroLabel>
                      {isPreviewVerversen ? (
                        <p className="mt-2 text-body-sm text-slate-500" role="status">Het verschil per chauffeur wordt opnieuw berekend…</p>
                      ) : !periodeIngevuld ? (
                        <p className="mt-2 text-body-sm text-slate-500" role="status">Kies eerst de importperiode hierboven. Daarna staat hier wat er voor de chauffeurs verandert.</p>
                      ) : !importPlan ? (
                        <p className="mt-2 text-body-sm text-slate-500" role="status">Het verschil per chauffeur kon niet berekend worden.</p>
                      ) : importPlan.totaal.chauffeurs === 0 ? (
                        <p className="mt-2 text-body-sm text-slate-700" role="status">Geen wijzigingen in de diensten met uren.</p>
                      ) : (
                        <>
                          <p className="mt-2 text-body-sm text-slate-700" role="status">
                            {aantal(importPlan.totaal.chauffeurs, 'chauffeur', 'chauffeurs')}, {aantal(importPlan.totaal.dagen, 'dag', 'dagen')} {importPlan.totaal.dagen === 1 ? 'verandert' : 'veranderen'}
                            {' '}({[
                              importPlan.totaal.erbij > 0 ? `${importPlan.totaal.erbij} erbij` : '',
                              importPlan.totaal.weg > 0 ? `${importPlan.totaal.weg} weg` : '',
                              importPlan.totaal.gewijzigd > 0 ? `${importPlan.totaal.gewijzigd} gewijzigd` : '',
                            ].filter(Boolean).join(', ')}).
                          </p>
                          <div className="mt-3">
                            <HeropbouwPlanChauffeurs
                              chauffeurs={planLijst.zichtbaar}
                              voet={planLijst.volgende > 0 ? <ToonMeer getoond={planLijst.getoond} totaal={planLijst.totaal} volgende={planLijst.volgende} onMeer={planLijst.meer} /> : undefined}
                            />
                          </div>
                        </>
                      )}
                      {!isPreviewVerversen && importPlan && (
                        <p className="mt-3 text-body-sm text-slate-500">Schoolritten, bureau en garage zonder uren staan apart bij Codediensten.</p>
                      )}
                    </Card>
                  </section>
                )}

                {!matrixPreviewHasIssues && !isPreviewVerversen && periodeGekozen && (
                  <ImportCodeWijzigingen wijzigingen={matrixPreview.codeWijzigingen} />
                )}

                {/* Kleur volgt de zwaarste inhoud: rood alleen bij onbekende
                    codes; alleen niet-gematchte chauffeurs = amber (zoals hun
                    eigen kaart) — rode kop om amber inhoud gaf een gemengd
                    signaal op precies het scherm waar rood "geblokkeerd" is. */}
                <InklapSectie
                  title="Codes en chauffeurs"
                  aantal={matrixPreview.unknownCodes.length + matrixPreview.unmatchedDrivers.length}
                  tone={matrixPreview.unknownCodes.length > 0 ? 'red' : matrixPreview.unmatchedDrivers.length > 0 ? 'amber' : 'slate'}
                  defaultOpen={matrixPreview.unknownCodes.length > 0 || matrixPreview.unmatchedDrivers.length > 0}
                >
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="rounded-2xl bg-surface-white ring-1 ring-hairline p-4">
                      <div className="flex items-center justify-between gap-3">
                        <MicroLabel className={matrixPreview.unknownCodes.length > 0 ? 'text-red-700' : 'text-slate-500'}>Onbekende codes</MicroLabel>
                        <Badge tone={matrixPreview.unknownCodes.length > 0 ? 'red' : 'emerald'} stil={matrixPreview.unknownCodes.length === 0} className="tabular-nums">{matrixPreview.unknownCodes.length}</Badge>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {matrixPreview.unknownCodes.length > 0 ? matrixPreview.unknownCodes.map((code) => (
                          <Fragment key={code}><Badge tone="red">{code}</Badge></Fragment>
                        )) : (
                          <span className="text-sm text-slate-500">Geen onbekende codes.</span>
                        )}
                      </div>
                    </div>

                    <div className="rounded-2xl bg-surface-white ring-1 ring-hairline p-4">
                      <div className="flex items-center justify-between gap-3">
                        <MicroLabel className={matrixPreview.unmatchedDrivers.length > 0 ? 'text-amber-700' : 'text-slate-500'}>Niet-gematchte chauffeurs</MicroLabel>
                        <Badge tone={matrixPreview.unmatchedDrivers.length > 0 ? 'amber' : 'emerald'} stil={matrixPreview.unmatchedDrivers.length === 0} className="tabular-nums">{matrixPreview.unmatchedDrivers.length}</Badge>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {matrixPreview.unmatchedDrivers.length > 0 ? matrixPreview.unmatchedDrivers.map((driver) => (
                          <Fragment key={driver}><Badge tone="amber">{driver}</Badge></Fragment>
                        )) : (
                          <span className="text-sm font-medium text-slate-500">Alle chauffeurs werden herkend.</span>
                        )}
                      </div>
                    </div>
                  </div>
                </InklapSectie>

                {matrixPreview.servicesWithoutSegments.length > 0 && (
                  <InklapSectie title="Services zonder geldige uren" aantal={matrixPreview.servicesWithoutSegments.length} tone="amber" defaultOpen>
                    <p className="text-sm font-medium text-amber-900">
                      Voor deze nummers ontbreken geldige uren. Er komen geen tijdregels in het rooster. Vul de uren aan in het Dienstoverzicht en controleer de ruilen van deze diensten.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {matrixPreview.servicesWithoutSegments.map((code) => (
                        <Fragment key={code}><Badge tone="amber">{code}</Badge></Fragment>
                      ))}
                    </div>
                  </InklapSectie>
                )}

                {matrixPreview.perDriver.length > 0 && (
                  <InklapSectie title="Per chauffeur" aantal={matrixPreview.perDriver.length} tone="slate">
                    <p className="text-xs font-medium text-slate-500">
                      De kolom Codes telt onder meer afwezigheden, schoolritten, bureau en garage in de Excel. Shifts telt de roosterregels na de ruilen. Geen uren wijst op ontbrekende tijden in het dienstoverzicht.
                    </p>
                    <div className="mt-4 overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr>
                            <Th className="px-2 py-2 pr-3">Chauffeur</Th>
                            <Th className="px-2 py-2 text-right">Dagen</Th>
                            <Th className="px-2 py-2 text-right">Diensten</Th>
                            <Th className="px-2 py-2 text-right">Shifts</Th>
                            <Th className="px-2 py-2 text-right">Codes</Th>
                            <Th className="px-2 py-2 pl-2 text-right">Geen uren</Th>
                          </tr>
                        </thead>
                        <tbody>
                          {matrixPreview.perDriver.map((d) => {
                            const hasWarn = d.servicesWithoutSegments > 0;
                            const noShifts = d.servicesMatched > 0 && d.shiftsGenerated === 0;
                            return (
                              <tr
                                key={d.driverId}
                                className={cn(
                                  'border-t border-hairline-subtle transition-colors hover:bg-surface-soft-hover',
                                  hasWarn || noShifts ? 'text-amber-900' : 'text-slate-700'
                                )}
                              >
                                <Td className="px-2 py-2 pr-3 text-xs font-semibold text-inherit">{d.driverName}</Td>
                                <Td className="px-2 py-2 text-right text-xs tabular-nums text-inherit">{d.daysWithCode}</Td>
                                <Td className="px-2 py-2 text-right text-xs tabular-nums text-inherit">{d.servicesMatched}</Td>
                                <Td className={cn('px-2 py-2 text-right text-xs tabular-nums font-semibold text-inherit', noShifts && 'text-amber-700')}>
                                  {d.shiftsGenerated}
                                </Td>
                                <Td className="px-2 py-2 text-right text-xs tabular-nums text-slate-500">{d.absences}</Td>
                                <Td className={cn('px-2 py-2 pl-2 text-right text-xs tabular-nums', hasWarn ? 'font-semibold text-amber-700' : 'text-slate-300')}>
                                  {d.servicesWithoutSegments || '—'}
                                </Td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </InklapSectie>
                )}
              </div>

              <div className="p-5 md:p-6 bg-slate-50 flex gap-3 shrink-0">
                <Button
                  variant="ghost"
                  size="lg"
                  className="flex-1"
                  onClick={() => {
                    // Een herberekening die nog onderweg is hoort bij het
                    // bestand dat hier wegvalt: haar antwoord telt niet meer.
                    previewVolgnummerRef.current += 1;
                    setIsPreviewVerversen(false);
                    setMatrixPreviewOpen(false);
                    setPendingMatrixBestand(null);
                    setPendingMatrixFilename('');
                    setMatrixPreview(null);
                    setPeriodeVan('');
                    setPeriodeTot('');
                    setZiekteGeregistreerd(new Set());
                  }}
                >
                  Annuleren
                </Button>
                <Button
                  variant="success"
                  size="lg"
                  className={cn('flex-1', matrixPreviewHasIssues && 'bg-slate-400 hover:bg-slate-400 shadow-none')}
                  onClick={confirmMatrixImport}
                  disabled={isMatrixImporting || isPreviewVerversen || matrixPreviewHasIssues || !periodeGekozen}
                  title={matrixPreviewHasIssues ? 'Los eerst de gemelde conflicten of fouten op.' : undefined}
                >
                  {isMatrixImporting ? 'Importeren…' : matrixPreviewHasIssues ? 'Eerst fouten oplossen' : !periodeIngevuld ? 'Kies eerst de periode' : 'Vervang deze periode'}
                </Button>
              </div>
        </>
        )}
      </Modal>
    </PageShell>
  );
}
