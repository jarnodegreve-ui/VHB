import { JaarKiezer, Periodekiezer } from '../Periodekiezer';
import { Chauffeurkiezer } from '../Chauffeurkiezer';
import { Voertuigkiezer } from '../Voertuigkiezer';
import { Sectie } from './Bouwstenen';

export function RapportfiltersSectie({ periode, setPeriode, jaar, setJaar, chauffeur, setChauffeur, voertuig, setVoertuig }: {
  periode: { van: string; tot: string };
  setPeriode: (waarde: { van: string; tot: string }) => void;
  jaar: number;
  setJaar: (waarde: number) => void;
  chauffeur: string;
  setChauffeur: (waarde: string) => void;
  voertuig: string;
  setVoertuig: (waarde: string) => void;
}) {
  return (
    <Sectie id="rapportfilters" titel="Rapportfilters" uitleg="De filterbouwstenen van de pagina Rapporten, ook los bruikbaar: Periodekiezer (snelkeuze plus de twee datums, zone-loze ISO), JaarKiezer, Chauffeurkiezer en Voertuigkiezer (Select met Alle, gesorteerd, wie uit dienst is in een eigen groep). De tabel en het blad erbij zijn RapportTabel en PrintBlad.">
      <Periodekiezer waarde={periode} onChange={setPeriode} vandaag="2026-09-15" />
      <div className="grid gap-4 sm:grid-cols-3">
        <JaarKiezer waarde={jaar} onChange={setJaar} huidigJaar={2026} />
        <Chauffeurkiezer
          users={[{ id: '1', name: 'Bart Peeters' }, { id: '2', name: 'An Claes' }, { id: '3', name: 'Tom Wouters', isActive: false }]}
          waarde={chauffeur}
          onChange={setChauffeur}
        />
        <Voertuigkiezer
          voertuigen={[{ id: 'v1', busnr: '5226', kortNr: 26, status: 'actief' }, { id: 'v2', busnr: '5231', kortNr: 31, status: 'actief' }, { id: 'v3', busnr: '4410', kortNr: 10, status: 'verkocht' }]}
          waarde={voertuig}
          onChange={setVoertuig}
        />
      </div>
    </Sectie>
  );
}
