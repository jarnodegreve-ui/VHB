import { AlertTriangle } from 'lucide-react';
import { formatDatumDMJ, formatPeriodeDMJ } from '../../lib/format';
import { binnenBereik, leesDmj } from '../../lib/kalender';
import { Card } from '../Card';
import { DateInput, Field } from '../Field';
import { Badge, Button, MicroLabel } from '../primitives';
import { Stat } from '../Stat';
import type { OpenImportVoorbeeld } from './matrixVoorbeeld';

/** De cijfers van het voorbeeld, de keuze van de periode, en wat de import in de actieve planning vervangt. */
export function ImportPeriode({
  matrixPreview, matrixOverwriteSummary, periodeVan, periodeTot, periodeIngevuld, periodeGekozen,
  handlePeriodeChange, isPreviewVerversen, isMatrixImporting,
}: OpenImportVoorbeeld) {
  // Waarover de cijfers in beeld gaan zolang er geen periode gekozen is: het
  // hele bestand na het kiezen van een bestand, of de vorige periode als een
  // veld daarna weer leeggemaakt is.
  const voorbeeldIsHeleBestand = !!matrixPreview
    && (!matrixPreview.planPeriode.van || !matrixPreview.planPeriode.tot
      || (matrixPreview.planPeriode.van === (matrixPreview.fileStartDate ?? matrixPreview.planPeriode.van)
        && matrixPreview.planPeriode.tot === (matrixPreview.fileEndDate ?? matrixPreview.planPeriode.tot)));
  const begin = matrixPreview.fileStartDate ?? undefined;
  const einde = matrixPreview.fileEndDate ?? undefined;
  return (
    <>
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
          {/* Wat er vertrekt is altijd wat er in de velden staat, ook midden in het typen: een volledige datum
              binnen het bestand telt meteen, al de rest is geen datum. Het datumveld zelf meldt pas iets bij het
              verlaten, en bij een fout niets. De velden begrenzen elkaar niet: anders weigert het ene de nieuwe
              maand om wat er nog in het andere staat. */}
          <div
            className="mt-3 grid gap-3 @xs:grid-cols-2"
            onChange={(e) => {
              const { id, value } = e.target as unknown as HTMLInputElement;
              const getypt = leesDmj(value);
              const dag = getypt.staat === 'geldig' && binnenBereik(getypt.iso, begin, einde) ? getypt.iso : '';
              void (id === 'import-periode-van' ? handlePeriodeChange(dag, periodeTot) : handlePeriodeChange(periodeVan, dag));
            }}
          >
            <Field label="Van" htmlFor="import-periode-van">
              <DateInput
                id="import-periode-van"
                disabled={isMatrixImporting}
                value={periodeVan}
                min={begin}
                max={einde}
                onChange={(v) => handlePeriodeChange(v, periodeTot)}
              />
            </Field>
            <Field label="Tot en met" htmlFor="import-periode-tot">
              <DateInput
                id="import-periode-tot"
                disabled={isMatrixImporting}
                value={periodeTot}
                // Nog leeg: de kalender begint bij Van.
                min={periodeTot ? begin : periodeVan || begin}
                max={einde}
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
              {periodeVan && periodeTot
                ? 'Van ligt na Tot en met: zo wordt er niets geïmporteerd. Pas een van de twee aan.'
                : 'Nog geen periode gekozen. Kies Van en Tot en met: zonder periode wordt er niets geïmporteerd.'} De cijfers op dit scherm gelden tot dan voor {voorbeeldIsHeleBestand ? 'het hele bestand' : formatPeriodeDMJ(matrixPreview.planPeriode.van, matrixPreview.planPeriode.tot)}.
            </p>
          ) : isPreviewVerversen ? (
            <p className="mt-3 text-sm font-medium text-slate-500" role="status">
              Het voorbeeld voor deze periode wordt berekend…
            </p>
          ) : (
            // Beide datums staan er, maar het voorbeeld in beeld is
            // niet van deze periode: de herberekening is mislukt.
            // De weg terug staat hier: de toast is na tien seconden weg.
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
    </>
  );
}
