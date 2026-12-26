import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Clock, Users } from 'lucide-react';
import type { PlanningCode, PlanningMatrixRow, Service, User } from '../../types';
import { notify } from '../../lib/ui';
import { EmptyState, Foutkaart, PageHeader, PageShell } from '../../components/ui';
import { Button, MicroLabel } from '../../components/primitives';
import { Card } from '../../components/Card';
import { OpsStat } from '../../components/ops';
import { useVeldfouten, useVuil } from '../../lib/formulier';
import { useOptioneleAppData } from '../../app/AppDataContext';
import { navigeer } from '../../app/router';
import { skeletVoor } from '../../app/skeletten';
import { normalizePlanningToken, resolvePlanningAssignment } from '../../lib/planning';
import { tekenControlepunten } from '../../components/planningmatrix/Controlepunten';
import { exporteerProblemen } from '../../components/planningmatrix/exporteerProblemen';
import { tekenGekozenDag } from '../../components/planningmatrix/GekozenDag';
import { tekenGeuploadeDagen } from '../../components/planningmatrix/GeuploadeDagen';
import { berekenControle, veiligeRijen, type MatrixActies } from '../../components/planningmatrix/matrixControle';
import { tekenNieuweCodeVenster, type NieuweCode } from '../../components/planningmatrix/NieuweCodeVenster';
import { useDienstenPerDag } from '../../components/planningmatrix/useDienstenPerDag';

export function PlanningMatrixView({
  rows,
  services,
  planningCodes,
  users,
  canOpenUserManagement,
  onOpenPlanningCodes,
  onOpenServiceOverview,
  onOpenUserManagement,
}: {
  rows: PlanningMatrixRow[];
  services: Service[];
  planningCodes: PlanningCode[];
  users: User[];
  canOpenUserManagement: boolean;
  onOpenPlanningCodes: () => void;
  onOpenServiceOverview: () => void;
  onOpenUserManagement: () => void;
}) {
  const [selectedDate, setSelectedDate] = useState<string | null>(rows[0]?.source_date || null);
  const [showOnlyIssues, setShowOnlyIssues] = useState(false);
  const [highlightedCode, setHighlightedCode] = useState<string | null>(null);
  const [visibleDayCount, setVisibleDayCount] = useState(60);

  // Doe-scherm (punt 16): een onbekende code meteen als planningscode
  // vastleggen (zelfde schrijfpad als Planningscodes: savePlanningCodes uit
  // de datalaag, met revisie-header en conflict-toast) en vanuit een
  // niet-gematchte naam in één klik op de juiste gebruiker landen. Buiten de
  // app-schil (geen context) verdwijnt de toevoegknop gewoon.
  const savePlanningCodes = useOptioneleAppData()?.savePlanningCodes;
  const [nieuweCode, setNieuweCode] = useState<NieuweCode | null>(null);
  const [codeBezig, setCodeBezig] = useState(false);
  const codeFouten = useVeldfouten();
  const { vuil: codeVuil } = useVuil(nieuweCode, !!nieuweCode);
  const openNieuweCode = (code: string) => { codeFouten.wis(); setNieuweCode({ code: normalizePlanningToken(code), description: '', category: 'unknown' }); };
  const bewaarNieuweCode = async () => {
    if (!nieuweCode || !savePlanningCodes || codeBezig) return;
    const code = nieuweCode.code.trim().toLowerCase();
    if (!code) { codeFouten.zet({ code: 'De code mag niet leeg zijn.' }); return; }
    if (planningCodes.some((c) => normalizePlanningToken(c.code) === normalizePlanningToken(code))) {
      codeFouten.zet({ code: 'Deze code staat al bij de planningscodes.' });
      return;
    }
    codeFouten.wis();
    setCodeBezig(true);
    // Vinkjes (telt als dienst, betaald, vrije dag) blijven uit, zoals een
    // nieuwe rij in Planningscodes; daar stel je ze bij.
    let ok: boolean;
    try {
      ok = await savePlanningCodes([...planningCodes, { code, category: nieuweCode.category, description: nieuweCode.description.trim(), countsAsShift: false, isPaidAbsence: false, isDayOff: false }]);
    } finally {
      setCodeBezig(false);
    }
    if (!ok) return; // de datalaag meldt de fout of het conflict zelf
    notify(`Code ${code.toUpperCase()} toegevoegd als planningscode.`, 'success');
    setNieuweCode(null);
    setHighlightedCode((cur) => (cur === normalizePlanningToken(code) ? null : cur));
  };

  const safeRows = useMemo(() => veiligeRijen(rows), [rows]);
  const deferredRows = useDeferredValue(safeRows);
  const { opDag, geladen, mislukt, opnieuw } = useDienstenPerDag(deferredRows, services);

  useEffect(() => {
    if (!selectedDate && safeRows[0]?.source_date) {
      setSelectedDate(safeRows[0].source_date);
    }
    if (selectedDate && !safeRows.some((row) => row.source_date === selectedDate) && safeRows[0]?.source_date) {
      setSelectedDate(safeRows[0].source_date);
    }
  }, [safeRows, selectedDate]);

  useEffect(() => {
    setVisibleDayCount(60);
  }, [showOnlyIssues]);

  // Nog geen enkele geüploade dag (de view wacht op planningMatrixGeladen,
  // dus leeg is hier echt leeg, niet "nog niet geladen").
  const geenImport = rows.length === 0;

  // NB: de useMemo-hooks staan bewust BUITEN de try/catch verderop —
  // React-hooks mogen niet binnen een try/catch draaien (Rules of Hooks):
  // als de eerste hook gooit wordt de tweede overgeslagen → "rendered
  // fewer hooks than expected" en een crash op de volgende render.
  const derived = useMemo(() => berekenControle(deferredRows, opDag, planningCodes, users), [deferredRows, opDag, planningCodes, users]);

  const selectedRow = deferredRows.find((row) => row.source_date === selectedDate) || null;
  const assignments = useMemo(
    () => selectedRow
      ? ((Object.entries(selectedRow.assignments) as Array<[string, string]>)
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([driver, code]) => resolvePlanningAssignment(driver, code, opDag(selectedRow.source_date)?.services ?? [], planningCodes)))
      : [],
    [selectedRow, opDag, planningCodes]
  );

  // Vanaf hier: geen hooks meer → veilig om in try/catch te wikkelen als
  // render-vangnet (de catch toont een nette schermfout i.p.v. een crash).
  try {
    // Zonder de diensten van die dagen is een code niet onbekend maar nog niet nagekeken.
    if (!geenImport && !geladen) return mislukt ? (
      <PageShell breed>
        <PageHeader view="planning-matrix" title="Planningsoverzicht" />
        <Foutkaart boodschap="De diensten van deze dagen konden niet laden. De codes in de planning zijn dus nog niet nagekeken." onOpnieuw={opnieuw} />
      </PageShell>
    ) : skeletVoor('planning-matrix');

    const visibleRows = showOnlyIssues ? derived.rowsWithIssues : deferredRows;
    const serviceAssignments = assignments.filter((assignment) => assignment.kind === 'service').length;
    const unknownAssignments = assignments.filter((assignment) => assignment.kind === 'unknown').length;
    const unmatchedDriversForSelectedDay = selectedRow ? (derived.daySummaryByDate.get(selectedRow.source_date)?.unmatchedDrivers || []) : [];
    const filteredAssignments = highlightedCode
      ? assignments.filter((assignment) => normalizePlanningToken(assignment.code) === highlightedCode)
      : assignments;
    const visibleDayRows = visibleRows.slice(0, visibleDayCount);

    const exportProblemReport = () => exporteerProblemen(deferredRows, derived);
    const acties: MatrixActies = { savePlanningCodes, openNieuweCode, canOpenUserManagement, onOpenPlanningCodes, onOpenServiceOverview, onOpenUserManagement };

    // De stukken uit src/components/planningmatrix zijn gewone functies en geen
    // componenten: zo tekenen ze binnen deze try, en geeft een fout in een stuk
    // hetzelfde schermfout-vlak.
    return (
    <PageShell breed>
      <PageHeader
        view="planning-matrix"
        title="Planningsoverzicht"
      />
      {/* OpsStat i.p.v. StatCard (vaste regel voor KPI-strips): vaste
          twee-regel-labelzone, dus cijfers en subteksten op één lijn. */}
      {/* Zonder import is niets herkend of gekoppeld: onbekend is geen "alles
          goed" (P3), dus een streepje en "nog geen import". */}
      <div className="kpi-raster grid grid-cols-2 gap-3 md:grid-cols-3">
        <OpsStat
          icon={<Clock size={16} />}
          tone={geenImport ? 'slate' : 'emerald'}
          label="Gegenereerde diensten"
          {...(geenImport ? { text: '—' } : { value: derived.totalGeneratedServices })}
          sub={geenImport ? 'nog geen import' : 'gematcht vanuit Dienstoverzicht'}
        />
        <OpsStat
          icon={<AlertTriangle size={16} />}
          tone={derived.globalUnknownCodes.length > 0 ? 'amber' : 'slate'}
          label="Onbekende codes"
          {...(geenImport ? { text: '—' } : { value: derived.globalUnknownCodes.length })}
          sub={geenImport ? 'nog geen import' : derived.globalUnknownCodes.length === 0 ? 'alles herkend' : derived.globalUnknownCodes.slice(0, 3).join(' · ')}
        />
        <OpsStat
          icon={<Users size={16} />}
          tone={derived.globalUnmatchedDrivers.length > 0 ? 'amber' : 'slate'}
          label="Niet-gematchte chauffeurs"
          {...(geenImport ? { text: '—' } : { value: derived.globalUnmatchedDrivers.length })}
          sub={geenImport ? 'nog geen import' : derived.globalUnmatchedDrivers.length === 0 ? 'alles gekoppeld' : derived.globalUnmatchedDrivers.slice(0, 2).join(' · ')}
        />
      </div>

      {geenImport ? (
        // Eén lege staat voor het hele scherm i.p.v. vier (controlepunten,
        // dagen, detail): zonder matrix valt er niets te controleren.
        <EmptyState
          title="Nog geen matrixplanning"
          message="Upload eerst een Excel-matrix via Beheer planning om hier een overzicht te zien."
          action={<Button variant="secondary" onClick={() => navigeer('beheer-roosters')}>Naar Beheer planning</Button>}
        />
      ) : (<>

      {tekenControlepunten({ ...acties, derived, users, exportProblemReport, showOnlyIssues, setShowOnlyIssues, highlightedCode, setHighlightedCode })}

      <div className="grid gap-6 xl:grid-cols-[320px_minmax(0,1fr)]">
        {tekenGeuploadeDagen({ derived, deferredRows, visibleRows, visibleDayRows, showOnlyIssues, selectedDate, setSelectedDate, setVisibleDayCount })}

        {tekenGekozenDag({ ...acties, selectedRow, assignments, serviceAssignments, unknownAssignments, unmatchedDriversForSelectedDay, highlightedCode, filteredAssignments })}
      </div>
      </>)}

      {tekenNieuweCodeVenster({ nieuweCode, setNieuweCode, codeVuil, codeFouten, codeBezig, bewaarNieuweCode })}
    </PageShell>
    );
  } catch (error) {
    console.error('Planningsoverzicht renderfout:', error);
    return (
      <Card tone="danger">
        <MicroLabel className="text-red-700">Schermfout</MicroLabel>
        <h3 className="mt-2 text-card-title">Planningsoverzicht kon niet geladen worden</h3>
        <p className="mt-1.5 text-sm text-slate-600">
          {error instanceof Error ? error.message : 'Onbekende renderfout'}
        </p>
      </Card>
    );
  }
}
