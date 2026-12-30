import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ListChecks } from 'lucide-react';
import { aantal } from '../lib/format';
import { controleerRitbladen, type RitbladUitslag } from '../lib/ritbladControle';
import { Callout } from './Callout';
import { Button } from './primitives';
import { Uitklap, uitklapChevron } from './Uitklap';

/** Tot dit aantal staan de nummers er meteen, daarboven achter een knop. */
const DIRECT_TONEN = 12;

type Klaar = { soort: 'fout' } | RitbladUitslag;
type Staat = { soort: 'rust' } | { soort: 'bezig' } | Klaar;

/**
 * Controle van de ritbladen op de kaart van één dienstregeling (12-2026),
 * alleen voor de admin. Start vanzelf met `bestand` (net opgeladen); de knop
 * leest wat bewaard is. Alleen een melding, en nooit rood: amber zodra er
 * iets na te kijken is. Verlaat iemand het scherm, dan stopt het lezen.
 */
export default function RitbladControle({ versieId, datum, bestand }: { versieId: string | null; datum?: string; bestand?: File }) {
  const [staat, setStaat] = useState<Staat>({ soort: bestand ? 'bezig' : 'rust' });
  const afbreker = useRef<AbortController | null>(null);

  const start = (bron?: File) => {
    afbreker.current?.abort();
    const { signal } = (afbreker.current = new AbortController());
    setStaat({ soort: 'bezig' });
    controleerRitbladen({ versieId, datum, bestand: bron, signal }).then(
      (uitslag) => { if (!signal.aborted) setStaat(uitslag); },
      (err) => {
        if (signal.aborted) return; // weggaan is geen fout
        console.warn('Ritbladen controleren mislukte:', err);
        setStaat({ soort: 'fout' });
      },
    );
  };

  useEffect(() => {
    if (bestand) start(bestand);
    return () => afbreker.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bestand]);

  return (
    <>
      <Button variant="secondary" size="sm" icon={<ListChecks size={14} />} bezig={staat.soort === 'bezig'} onClick={() => start()}>
        {staat.soort === 'rust' ? 'Bladen nakijken' : staat.soort === 'bezig' ? 'Bladen nakijken…' : 'Opnieuw nakijken'}
      </Button>
      {staat.soort !== 'bezig' && staat.soort !== 'rust' && <div className="mt-1 w-full"><Uitslag staat={staat} /></div>}
    </>
  );
}

function Uitslag({ staat }: { staat: Klaar }) {
  switch (staat.soort) {
    case 'fout':
      return <Callout role="status" title="De controle lukte niet.">De ritbladen zijn bewaard. Probeer het opnieuw, of open ze zelf om ze na te kijken.</Callout>;
    case 'geen-diensten':
      return <Callout role="status" title="Niet te controleren.">Deze dienstregeling heeft geen diensten met een nummer van drie of vier cijfers.</Callout>;
    case 'geen-tekst':
      return <Callout role="status" title="Niet te controleren.">Dit bestand heeft geen of bijna geen leesbare tekst, zoals bij een scan.</Callout>;
    default:
      return <Vergeleken {...staat} />;
  }
}

const Nummers = ({ children }: { children: string[] }) => <span className="font-semibold tabular-nums">{children.join(', ')}</span>;

function Vergeleken({ totaal, gevonden, zonder, vermeld, onleesbaar, overig }: Extract<RitbladUitslag, { soort: 'vergeleken' }>) {
  const [open, setOpen] = useState(false);
  const regels: ReactNode[] = [];
  if (gevonden === 0) {
    regels.push('Geen enkel dienstnummer van deze dienstregeling staat in het bestand. Is dit het juiste bestand?');
  } else if (zonder.length > DIRECT_TONEN) {
    regels.push(
      <>
        <Button variant="ghost" size="sm" className="-ml-3" aria-expanded={open} onClick={() => setOpen((v) => !v)} iconRechts={<ChevronDown size={14} className={uitklapChevron(open)} />}>
          {zonder.length} diensten zonder herkenbaar blad
        </Button>
        <Uitklap open={open}><Nummers>{zonder}</Nummers></Uitklap>
      </>,
    );
  } else if (zonder.length > 0) {
    regels.push(<>Zonder herkenbaar blad: <Nummers>{zonder}</Nummers></>);
  }
  if (vermeld.length > 0) regels.push(<>Alleen genoemd op het blad van een andere dienst, kijk na: <Nummers>{vermeld}</Nummers></>);
  if (onleesbaar.length > 0) {
    regels.push(
      `${aantal(onleesbaar.length, 'bladzijde', 'bladzijden')} niet te lezen${onleesbaar.length > DIRECT_TONEN ? '' : ` (${onleesbaar.join(', ')})`}.`
      + (zonder.length > 0 ? ' Een dienst zonder herkenbaar blad kan daarop staan, dat is dus niet zeker.' : ''),
    );
  }
  if (overig.length > 0) regels.push(`Niet meegeteld, geen nummer van drie of vier cijfers: ${overig.join(', ')}.`);
  return (
    <Callout
      role="status"
      tone={zonder.length + vermeld.length > 0 ? 'warning' : 'success'}
      title={`${gevonden} van ${aantal(totaal, 'dienst', 'diensten')} ${gevonden === 1 ? 'heeft' : 'hebben'} een blad.`}
    >
      {regels.length > 0 && <div className="space-y-1">{regels.map((regel, i) => <div key={i}>{regel}</div>)}</div>}
    </Callout>
  );
}
