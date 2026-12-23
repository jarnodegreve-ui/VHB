import type { ReactNode } from 'react';
import type { SwapRequest } from '../../types';
import type { ToonMeerMetArchief } from '../../lib/archief';
import { LegeLijst } from '../illustraties';
import { MicroLabel } from '../primitives';
import { LijstKaart } from '../RecordRij';
import { ToonMeer } from '../ToonMeer';
import { EmptyState } from '../ui';

type Props = {
  mijnLijst: ToonMeerMetArchief<SwapRequest>;
  /** De kaart als de ruilen zelf niet konden laden, anders null. Ze staat ook
   *  in de kolom ernaast, dus het scherm maakt ze één keer. */
  foutkaart: ReactNode;
  /** Staat er in de kolom ernaast een ruil? Dan is een lege lijst één stille regel. */
  openstaand: boolean;
  children: ReactNode;
};

/** De kolom Mijn verzoeken. Het scherm haalt de aanvragen op, bepaalt de
 *  volgorde en geeft de rijen als inhoud mee. */
export function MijnRuilen({ mijnLijst, foutkaart, openstaand, children }: Props) {
  return (
    <div className="space-y-4">
      <MicroLabel className="ml-1">Mijn verzoeken</MicroLabel>
      {foutkaart ? foutkaart : mijnLijst.getoond > 0 ? (
        /* Het rijrecept (RecordRij, 22-09): één lijstkaart met hairlines
           in plaats van een stapel losse kaarten, de dag als titel
           (daaraan herken je de ruil), de dienst eronder. De lijst groeit
           met de historiek mee: tien tegelijk met "Toon meer" eronder, in
           plaats van een eigen scrollvak (Jarno 15-10). */
        <LijstKaart
          aria-label="Mijn verzoeken"
          voet={<ToonMeer getoond={mijnLijst.getoond} totaal={mijnLijst.totaal} volgende={mijnLijst.volgende} onMeer={mijnLijst.meer} bezig={mijnLijst.bezig} fout={mijnLijst.fout} />}
        >
          {children}
        </LijstKaart>
      ) : mijnLijst.leeg === 'fout' ? (
        // Het archief kwam niet: nooit "nog geen ruilverzoeken", wel de knop die opnieuw vraagt.
        <ToonMeer los getoond={0} totaal={null} volgende={mijnLijst.volgende} onMeer={mijnLijst.meer} bezig={mijnLijst.bezig} fout />
      ) : mijnLijst.leeg === 'laden' ? (
        <p className="px-1 text-body-sm text-slate-500">Laden…</p>
      ) : openstaand ? (
        // Wacht er een ruil van een collega op antwoord, dan is dát de
        // inhoud van dit scherm: de lege staat duwde ze op een telefoon
        // onder de vouw (dichtheidsronde 22-09). Een lege sectie is dan één
        // stille regel, geen kaart.
        <p className="px-1 text-body-sm text-slate-500">Je hebt zelf geen ruil lopen.</p>
      ) : (
        <EmptyState
          compact
          illustratie={<LegeLijst />}
          title="Nog geen ruilverzoeken"
          message="Kies “Dienstruil aanvragen”, je collega en de planner keuren daarna goed."
        />
      )}
    </div>
  );
}
