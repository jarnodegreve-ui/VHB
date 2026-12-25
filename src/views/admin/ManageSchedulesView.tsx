import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatDatumDMJ } from '../../lib/format';
import { AanwezigOpScherm } from '../../components/AanwezigOpScherm';
import type { PlanningMatrixImportHistory, Shift, User } from '../../types';
import { notify } from '../../lib/ui';
import { PageHeader, PageShell } from '../../components/ui';
import { apiFetch } from '../../lib/api';
import { matrixVerzoek, pakBestandIn, teGrootFout, type IngepaktBestand } from '../../lib/bestandInpakken';
import { useToonMeer } from '../../components/ToonMeer';
import { leesCodeWijzigingen } from '../../components/ImportCodeWijzigingen';
import type { ImportPlan } from '../../components/ImportPlanChauffeurs';
import type { GedeeldeCodedienst } from '../../../shared/importDienstconflict';
import type { HeropbouwPlanChauffeur } from '../../../shared/heropbouwPlan';
import { type RuilNietToepasbaar, beschrijfRuilNietToepasbaar } from '../../../shared/ruilNietToepasbaar';
import { ziekteReeksSleutel, type ZiekteReeks } from '../../components/planningSignalen';
import { meldSchrijffout } from '../../lib/fouten';
import { ActievePlanning } from '../../components/planningbeheer/ActievePlanning';
import { ExcelImportKaart } from '../../components/planningbeheer/ExcelImportKaart';
import { HuidigePlanning } from '../../components/planningbeheer/HuidigePlanning';
import { ImportGeschiedenis } from '../../components/planningbeheer/ImportGeschiedenis';
import { ImportVoorbeeldVenster } from '../../components/planningbeheer/ImportVoorbeeldVenster';
import { PrintMaandrooster } from '../../components/planningbeheer/PrintMaandrooster';
import type { WijzigingenSinds } from '../../components/planningbeheer/WijzigingenSindsImport';
import type { ImportVoorbeeld, MatrixVoorbeeld } from '../../components/planningbeheer/matrixVoorbeeld';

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
