import { Badge, StatusBadge } from '../primitives';
import { LijstKaart, RecordRij } from '../RecordRij';
import { ToonMeer } from '../ToonMeer';
import { notify } from '../../lib/ui';
import { Sectie, Rij } from './Bouwstenen';

export function LijstrijSectie() {
  return (
    <Sectie id="lijstrij" titel="Lijstrij" uitleg="Het rijrecept voor lijsten met records: één LijstKaart met hairlines in plaats van losse kaarten, en per RecordRij de titel alleen op regel 1, meta links en status rechts op regel 2, en één chevron (omlaag = klapt open, rechts = opent een detail). Een gouden streep = nieuw voor jou, een rode = dringend, nooit een getint vlak.">
      <div className="max-w-md">
        <LijstKaart aria-label="Voorbeeld van het rijrecept">
          <RecordRij titel="01/09 – 05/09/2026" meta="Betaald verlof · 5 dagen" status={<><Badge tone="oker">Nieuw</Badge><StatusBadge status="approved" stil /></>} accent="nieuw" richting="omlaag" onClick={() => {}} />
          <RecordRij titel="Onderhoud aan boordcomputers" meta="27 jul 2026" status={<Badge tone="red" dot>Dringend</Badge>} voorproef="Alle bussen krijgen dit weekend een software-update." accent="dringend" richting="rechts" onClick={() => {}} />
          <RecordRij titel="Do 24 september" meta="Dienst 2101" status={<StatusBadge status="pending" stil />} richting="omlaag" onClick={() => {}} />
        </LijstKaart>
      </div>
      <Rij label="Toon meer">
        {/* Een lijst die met de historiek groeit toont tien records; de voet zet er telkens tien bij (useToonMeer). */}
        <div className="w-full max-w-md">
          <LijstKaart
            aria-label="Voorbeeld van Toon meer"
            voet={<ToonMeer woord="oudere" getoond={10} totaal={143} volgende={10} onMeer={() => notify('Tien oudere getoond.', 'success')} />}
          >
            <RecordRij titel="Do 24 september" meta="Dienst 2101" status={<StatusBadge status="approved" stil />} richting="omlaag" onClick={() => {}} />
          </LijstKaart>
        </div>
      </Rij>
    </Sectie>
  );
}
