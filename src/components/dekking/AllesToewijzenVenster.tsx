import { adviesSleutel } from '../../lib/herverdeel';
import { formatShortDay as dayLabel } from '../../lib/format';
import { BrandSpinner } from '../BrandSpinner';
import { Card } from '../Card';
import { Select } from '../Field';
import { Modal } from '../Modal';
import { Badge, Button } from '../primitives';
import { ConfirmationModal, ModalHeader } from '../ui';
import type { useAllesToewijzen } from './useAllesToewijzen';

/** Het venster dat alle openstaande diensten van één dag voorinvult, en de bevestiging vóór het toewijzen. */
export function AllesToewijzenVenster({
  batch, setBatch, batchAdvies, batchLaden, batchKeuze, setBatchKeuze, batchBezig, batchConfirm, setBatchConfirm, batchFouten, batchKlaar, batchTeDoen, lijstKlaar, optiesVoor, voerBatchUit, vanWie, naamVanChauffeur, waarom,
}: ReturnType<typeof useAllesToewijzen>) {
  return (
    <>
      {/* Alle gaten van één dag: batch-advies vooringevuld, per rij te corrigeren. */}
      <Modal open={!!batch} onClose={() => setBatch(null)} maxWidth="md" className="flex max-h-overlay flex-col !overflow-hidden !p-0" ariaLabel="Alle gaten van deze dag voorinvullen">
        {batch && (
          <>
            <ModalHeader
              eyebrow={`${batch.codes.length} openstaande diensten`}
              title={dayLabel(batch.date).replace(/^./, (c) => c.toUpperCase())}
              description="Het advies vult per dienst de best passende vrije chauffeur voor; twee diensten op deze dag krijgen nooit dezelfde. Pas aan waar nodig en wijs alles in één keer toe."
              onClose={() => setBatch(null)}
            />
            <div className="flex-1 space-y-2.5 overflow-y-auto overscroll-contain p-6">
              {batchLaden && (
                <div className="flex items-center gap-3 text-slate-500">
                  <BrandSpinner size={16} />
                  <span className="text-sm font-bold">Advies berekenen…</span>
                </div>
              )}
              {batch.codes.map((code) => {
                const sleutel = adviesSleutel(batch.date, code);
                const klaar = batchKlaar[sleutel];
                const advies = batchAdvies[sleutel];
                return (
                  <Card key={code} tone="muted" padding="none" className="space-y-2 px-3.5 py-3">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-mono text-sm font-semibold text-slate-800 tabular-nums">Dienst {code}</span>
                      {klaar && <Badge tone="emerald" stil>Toegewezen aan {klaar}</Badge>}
                    </div>
                    {advies?.samenvatting && !klaar && (
                      <p className="text-xs font-medium text-slate-500">{advies.samenvatting}</p>
                    )}
                    {batchFouten[sleutel] && (
                      <p role="alert" className="text-xs font-semibold text-red-700">{batchFouten[sleutel]}</p>
                    )}
                    {!klaar && waarom(code) && <p className="text-xs font-semibold text-amber-800">{waarom(code)}</p>}
                    {!klaar && !waarom(code) && (
                      <Select
                        aria-label={`Chauffeur voor dienst ${code}`}
                        value={batchKeuze[sleutel] ?? ''}
                        disabled={batchBezig || !lijstKlaar(batch.date)}
                        onChange={(e) => setBatchKeuze((cur) => ({ ...cur, [sleutel]: e.target.value }))}
                      >
                        {/* Zonder matrix en bord geen kandidaten: een afwezige
                            stond anders even als vrij in de lijst. */}
                        <option value="">{lijstKlaar(batch.date) ? 'Kies een chauffeur…' : 'Kandidaten laden…'}</option>
                        {lijstKlaar(batch.date) && optiesVoor(batch.date, code).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                      </Select>
                    )}
                  </Card>
                );
              })}
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-hairline p-4">
              <Button variant="secondary" onClick={() => setBatch(null)}>Sluiten</Button>
              <Button variant="primary" disabled={batchLaden || batchTeDoen.length === 0} bezig={batchBezig} onClick={() => setBatchConfirm(true)}>
                Wijs alles toe ({batchTeDoen.length})
              </Button>
            </div>
          </>
        )}
      </Modal>
      <ConfirmationModal
        open={batchConfirm}
        onClose={() => setBatchConfirm(false)}
        onConfirm={() => { setBatchConfirm(false); void voerBatchUit(); }}
        title="Alle gaten van deze dag toewijzen?"
        message={batch
          ? `${batchTeDoen.length} ${batchTeDoen.length === 1 ? 'dienst' : 'diensten'} op ${dayLabel(batch.date)} ${batchTeDoen.length === 1 ? 'wordt' : 'worden'} in één keer toegewezen aan de gekozen chauffeurs.${batchTeDoen.map((code) => (vanWie(code) ? ` Dienst ${code} gaat van ${vanWie(code)!.name} naar ${naamVanChauffeur(batchKeuze[adviesSleutel(batch.date, code)])}.` : '')).join('')} De planning wordt meteen bijgewerkt en elke chauffeur krijgt een melding; terugdraaien kan per dienst via de cel in de Maandplanning.`
          : ''}
        confirmText="Wijs alles toe"
        cancelText="Annuleren"
        variant="warning"
      />
    </>
  );
}
