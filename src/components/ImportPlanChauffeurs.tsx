import type { HeropbouwPlan, HeropbouwPlanChauffeur } from '../../shared/heropbouwPlan';
import { aantal } from '../lib/format';
import { Card } from './Card';
import { HeropbouwPlanChauffeurs } from './HeropbouwPlanModal';
import { MicroLabel } from './primitives';
import { ToonMeer, type ToonMeerStand } from './ToonMeer';

/** Wat het import-voorbeeld van het plan toont: de totalen en per chauffeur
 *  de dagen die veranderen. */
export type ImportPlan = Pick<HeropbouwPlan, 'totaal' | 'chauffeurs'>;

/** Alleen de weergave: het importscherm leest het plan, kiest de periode en
 *  houdt bij hoeveel chauffeurs er in beeld staan. */
export function ImportPlanChauffeurs({ isPreviewVerversen, periodeIngevuld, importPlan, planLijst }: {
  isPreviewVerversen: boolean;
  periodeIngevuld: boolean;
  importPlan: ImportPlan | null;
  planLijst: ToonMeerStand<HeropbouwPlanChauffeur>;
}) {
  return (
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
  );
}
