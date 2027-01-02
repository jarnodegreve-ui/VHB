import type { ReactNode } from 'react';
import { Thermometer } from 'lucide-react';
import { formatDayLong, formatShortDay } from '../../lib/format';
import { daysBetween } from '../../lib/leaveBalance';
import { Card } from '../Card';
import { DateInput, Field } from '../Field';
import { Formulier } from '../Formulier';
import { Modal } from '../Modal';
import { Button, MicroLabel } from '../primitives';
import { ModalHeader } from '../ui';
import type { useZiekteDetail } from './useZiekteDetail';

/** Het detail van één ziekmelding. `children` zijn de diensten die nog op naam staan, tussen hersteld melden en verwijderen. */
export function ZiekteDetailVenster({ detail, nieuwEinde, setNieuwEinde, isOpslaan, geremd, netOpen, sluitDetail, bewaarEinde, verwijder, naamVan, today, children }: ReturnType<typeof useZiekteDetail> & {
  naamVan: (id: string) => string;
  today: string;
  children: ReactNode;
}) {
  return (
    <Modal
      open={!!detail}
      onClose={sluitDetail}
      // Onbewaarde einddatum (tranche 3A): sluiten vraagt eerst bevestiging.
      vuil={!!detail && !!nieuwEinde && nieuwEinde !== detail.endDate}
      maxWidth="md"
      className="flex max-h-overlay flex-col !overflow-hidden !p-0">
      {detail && (
        <>
          <ModalHeader
            eyebrow="Ziekteperiode"
            title={naamVan(detail.userId)}
            description={`${formatDayLong(detail.startDate)} t/m ${formatDayLong(detail.endDate)} · ${daysBetween(detail.startDate, detail.endDate)} ${daysBetween(detail.startDate, detail.endDate) === 1 ? 'kalenderdag' : 'kalenderdagen'}`}
            onClose={sluitDetail}
          />
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-6">
            {detail.comment && <Card tone="muted" padding="sm"><MicroLabel>Opmerking</MicroLabel><p className="mt-2 whitespace-pre-wrap text-body-sm text-slate-600 [overflow-wrap:anywhere]">{detail.comment}</p></Card>}
              {/* Formulier: Enter op het veld of de knop bewaart (tranche 3A). */}
              <Formulier onVerstuur={() => bewaarEinde(nieuwEinde)} noValidate>
                <Field
                  label="Ziek tot en met"
                  hint="Langer ziek: schuif de datum op. Eerder hersteld: zet hem terug."
                  error={nieuwEinde && nieuwEinde < detail.startDate ? `De einddatum ligt vóór de startdatum (${formatShortDay(detail.startDate)}).` : undefined}
                >
                  {({ id, describedBy, invalid }) => (
                    <div className="flex gap-2">
                      <DateInput
                        id={id}
                        aria-describedby={describedBy}
                        invalid={invalid}
                        value={nieuwEinde}
                        min={detail.startDate}
                        onChange={(v) => setNieuwEinde(v)}
                        className="min-w-0 flex-1"
                      />
                      <Button type="submit" variant="primary" size="md" disabled={isOpslaan || !nieuwEinde || nieuwEinde === detail.endDate || nieuwEinde < detail.startDate}>
                        Opslaan
                      </Button>
                    </div>
                  )}
                </Field>
              </Formulier>
              {detail.endDate >= today && detail.startDate <= today && (
                <Button variant="secondary" size="md" full icon={<Thermometer size={14} />} disabled={isOpslaan || geremd} inert={netOpen && !geremd} onClick={() => void bewaarEinde(today)}>
                  Hersteld, vandaag was de laatste ziektedag
                </Button>
              )}
              {children}
              {/* Kort uit na het doorschakelen (`geremd`): deze knop ligt dan
                  op de plek van "Ziekmelding registreren". Na elke andere
                  opening neemt hij even niets aan (`netOpen`): dan ligt hij op
                  de plek van een rij. */}
              <Button variant="danger" size="md" full disabled={isOpslaan || geremd} inert={netOpen && !geremd} onClick={() => void verwijder()}>
                Melding verwijderen (foutief geregistreerd)
              </Button>
          </div>
        </>
      )}
    </Modal>
  );
}
