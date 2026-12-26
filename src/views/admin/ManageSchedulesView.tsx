import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AanwezigOpScherm } from '../../components/AanwezigOpScherm';
import type { PlanningMatrixImportHistory, Shift, User } from '../../types';
import { notify } from '../../lib/ui';
import { PageHeader, PageShell } from '../../components/ui';
import { apiFetch } from '../../lib/api';
import { pakBestandIn, type IngepaktBestand } from '../../lib/bestandInpakken';
import { useToonMeer } from '../../components/ToonMeer';
import type { HeropbouwPlanChauffeur } from '../../../shared/heropbouwPlan';
import { ziekteReeksSleutel, type ZiekteReeks } from '../../components/planningSignalen';
import { meldSchrijffout } from '../../lib/fouten';
import { ActievePlanning } from '../../components/planningbeheer/ActievePlanning';
import { ExcelImportKaart } from '../../components/planningbeheer/ExcelImportKaart';
import { HuidigePlanning } from '../../components/planningbeheer/HuidigePlanning';
import { ImportGeschiedenis } from '../../components/planningbeheer/ImportGeschiedenis';
import { ImportVoorbeeldVenster } from '../../components/planningbeheer/ImportVoorbeeldVenster';
import { PrintMaandrooster } from '../../components/planningbeheer/PrintMaandrooster';
import type { WijzigingenSinds } from '../../components/planningbeheer/WijzigingenSindsImport';
import { berekenOverschrijving, previewToState } from '../../components/planningbeheer/leesMatrixVoorbeeld';
import type { ImportVoorbeeld, MatrixVoorbeeld } from '../../components/planningbeheer/matrixVoorbeeld';
import { meldImport } from '../../components/planningbeheer/meldImport';
import { fetchMatrixPreview, verstuurMatrix } from '../../components/planningbeheer/verstuurMatrix';

const GEEN_CHAUFFEURS: HeropbouwPlanChauffeur[] = [];

export function ManageSchedulesView({ shifts, onSave, users, history, canAdminOverride, onMatrixImported }: { shifts: Shift[], onSave: (s: Shift[]) => void | boolean | Promise<void | boolean>, users: User[], history: PlanningMatrixImportHistory[], canAdminOverride: boolean, onMatrixImported: () => Promise<void> }) {
  const [isMatrixImporting, setIsMatrixImporting] = useState(false);
  const [matrixPreviewOpen, setMatrixPreviewOpen] = useState(false);
  // Het geüploade .xls/.xlsx-bestand, één keer ingepakt (gzip, zie
  // src/lib/bestandInpakken.ts). Blijft in state zodat een andere periode en
  // de bevestiging precies hetzelfde versturen, zonder opnieuw te uploaden.
  const [pendingMatrixBestand, setPendingMatrixBestand] = useState<IngepaktBestand | null>(null);
  const [pendingMatrixFilename, setPendingMatrixFilename] = useState('');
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
  const [matrixPreview, setMatrixPreview] = useState<null | MatrixVoorbeeld>(null);
  const dubbelIngepland = !!matrixPreview?.dienstConflicten.length;
  const matrixPreviewHasIssues = !!matrixPreview && (dubbelIngepland || matrixPreview.unknownCodes.length > 0 || matrixPreview.unmatchedDrivers.length > 0 || matrixPreview.verlofConflicts.length > 0);

  // Wijzigingen sinds laatste matrix-import (in-app verlof + dienstruil
  // beslissingen die nog niet in Excel verwerkt zijn).
  const [changesSinceImport, setChangesSinceImport] = useState<null | WijzigingenSinds>(null);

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
  const matrixOverwriteSummary = useMemo(() => berekenOverschrijving(matrixPreview, shifts), [matrixPreview, shifts]);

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
      meldImport(data);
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

  const annuleerImport = () => {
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
  };

  // Alles wat het venster toont en doet, in één keer doorgegeven.
  const voorbeeld: ImportVoorbeeld = {
    matrixPreview, matrixPreviewOpen, setMatrixPreviewOpen, voorbeeldInhoud,
    dubbelIngepland, matrixPreviewHasIssues, matrixOverwriteSummary,
    periodeVan, periodeTot, periodeIngevuld, periodeGekozen, handlePeriodeChange,
    isPreviewVerversen, isMatrixImporting, importPlan, planLijst,
    ziekteRegBusy, ziekteGeregistreerd, registreerZiekte, annuleerImport, confirmMatrixImport,
  };

  return (
    <PageShell>
      <PageHeader
        view="beheer-roosters"
        title="Beheer planning"
        actions={<AanwezigOpScherm />}
      />
      <div className="grid gap-4 xl:grid-cols-[1.4fr_minmax(0,0.9fr)]">
        <ExcelImportKaart
          changesSinceImport={changesSinceImport}
          isMatrixImporting={isMatrixImporting}
          pendingMatrixFilename={pendingMatrixFilename}
          handleMatrixFileUpload={handleMatrixFileUpload}
        />
        <ActievePlanning canAdminOverride={canAdminOverride} onSave={onSave} onMatrixImported={onMatrixImported} />
      </div>

      <ImportGeschiedenis history={history} canAdminOverride={canAdminOverride} onMatrixImported={onMatrixImported} />

      <PrintMaandrooster users={users} />

      <HuidigePlanning shifts={shifts} users={users} />

      <ImportVoorbeeldVenster {...voorbeeld} />
    </PageShell>
  );
}
