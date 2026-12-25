import { Fragment } from 'react';
import { navigeer } from '../../app/router';
import type { RuilWachtOpMij } from '../../lib/ruilWachtOpMij';
import { ruilWachtRegels } from '../../lib/ruilWachtRegels';
import type { User } from '../../types';
import { OpsPanel, OpsRow } from '../ops';
import { RuilIcoon } from '../RuilIcoon';
import { ServiceChip } from '../ServiceChip';

/**
 * Het paneel "Wacht op jouw antwoord" van het dashboard van de chauffeur: per
 * ruil die op hem wacht één rij, met een tik naar die ruil in Dienstruil.
 * Wanneer het paneel er staat, beslist het scherm. Stond tot ronde 31I in
 * src/views/DashboardView.tsx.
 */
export function RuilWachtPaneel({ wachtOpMij, users }: {
  wachtOpMij: RuilWachtOpMij[];
  users: User[];
}) {
  return (
    <OpsPanel
      icon={<RuilIcoon />}
      title="Wacht op jouw antwoord"
      aside={`${wachtOpMij.length} ${wachtOpMij.length === 1 ? 'ruil' : 'ruilen'}`}
      onSeeAll={() => navigeer('ruil-verzoeken')}
      seeAllLabel="Dienstruil"
    >
      <div className="space-y-1.5" data-testid="ruil-wacht-op-mij">
        {wachtOpMij.map((item) => {
          const regels = ruilWachtRegels(item, users);
          return (
            <Fragment key={item.ruil.id}>
              <OpsRow
                tone={item.soort === 'antwoord' ? 'amber' : 'slate'}
                icon={<RuilIcoon overname={item.ruil.swapType === 'overname'} />}
                primary={regels.primary}
                secondary={regels.secondary}
                trailing={item.ruil.shiftLine ? <ServiceChip serviceNumber={item.ruil.shiftLine} /> : undefined}
                onClick={() => navigeer('ruil-verzoeken', { params: [item.ruil.id] })}
              />
            </Fragment>
          );
        })}
      </div>
    </OpsPanel>
  );
}
