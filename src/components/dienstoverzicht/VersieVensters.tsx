import { versieLabel } from '../../../shared/dienstregeling';
import { formatDatumDMJ } from '../../lib/format';
import type { Service } from '../../types';
import { ConfirmationModal } from '../ui';
import type { DienstregelingenStaat } from './useDienstregelingen';
import type { useVersieBeheer } from './useVersieBeheer';
import { VersieFormulier } from './VersieFormulier';
import { VersieVergelijking } from './VersieVergelijking';

/** De vensters van de dienstregelingversies: maken of bewerken, vergelijken en verwijderen. */
export function VersieVensters({
  versieFormulier, setVersieFormulier, vergelijkOpen, setVergelijkOpen, versieWeg, setVersieWeg, naVersieSave, bevestigVersieWeg, versies, services,
}: ReturnType<typeof useVersieBeheer> & { versies: DienstregelingenStaat; services: Service[] }) {
  const gekozenVersie = versies.gekozen;
  return (
    <>
      <VersieFormulier
        open={versieFormulier.open}
        onClose={() => setVersieFormulier({ open: false, bewerk: null })}
        versies={versies.versies ?? []}
        vandaag={versies.vandaag}
        bewerk={versieFormulier.bewerk}
        onKlaar={naVersieSave}
      />
      {gekozenVersie && versies.vorige && (
        <VersieVergelijking
          open={vergelijkOpen}
          onClose={() => setVergelijkOpen(false)}
          gekozen={gekozenVersie}
          vorige={versies.vorige}
          gekozenDiensten={services}
        />
      )}
      <ConfirmationModal
        open={!!versieWeg}
        onClose={() => setVersieWeg(null)}
        onConfirm={bevestigVersieWeg}
        title={versieWeg ? `Versie ${versieLabel(versieWeg)} verwijderen` : 'Versie verwijderen'}
        message={`De versie en haar ${versieWeg?.aantalDiensten ?? 0} diensten verdwijnen; de dagen vanaf ${versieWeg ? formatDatumDMJ(versieWeg.geldigVanaf) : ''} vallen terug op de vorige versie en de planning wordt bijgewerkt. Dit kan niet ongedaan worden gemaakt.`}
      />
    </>
  );
}
