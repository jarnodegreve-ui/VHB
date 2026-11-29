import { MELDINGEN_IN_LIJST } from '../../shared/meldingenLijst';
import { useAppDataContext } from '../app/AppDataContext';
import { meldSchrijffout } from '../lib/fouten';
import { aantal } from '../lib/format';
import { notify } from '../lib/ui';
import { ConfirmationModal } from './ui';

/** Wat er weggaat. De app kent hoogstens MELDINGEN_IN_LIJST meldingen (de
 *  nieuwste); staat de lijst op die grens, dan kunnen er oudere volgen en
 *  zegt de vraag dat eerlijk, in plaats van "alle" te beloven. */
function vraagTekst(n: number): string {
  if (n <= 1) return 'De melding in je lijst gaat weg.';
  if (n >= MELDINGEN_IN_LIJST) return `De ${n} nieuwste meldingen gaan weg, ook wat je nog niet las. Heb je er meer, dan komen de oudere daarna in de lijst.`;
  return `De ${aantal(n, 'melding', 'meldingen')} in je lijst gaan weg, ook wat je nog niet las.`;
}

/**
 * De vraag vóór "Alles wissen" (vraag Jarno 29-11, keuze: eerst vragen).
 * Gedeeld door het paneel onder de bel en het scherm Meldingen. Wissen in
 * bulk krijgt volgens de huisregel een vraag vooraf en geen ongedaan-toast;
 * de knop wacht op de server (`bezig`) en de lijst gaat pas leeg na een 2xx.
 *
 * Het paneel opent deze vraag niet zelf: een klik in de vraag telt voor het
 * paneel als een klik erbuiten, dan gingen paneel en vraag samen dicht. De
 * bel houdt de vraag daarom al (dicht) gemount terwijl het paneel open is en
 * opent ze in dezelfde commit waarin het paneel sluit (MeldingenBel).
 */
export function MeldingenWissenVraag({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { meldingen, wisMeldingen } = useAppDataContext();
  const n = meldingen.length;

  const wis = async (ids: string[]) => {
    if (ids.length === 0) return;
    try {
      await wisMeldingen(ids);
      notify(ids.length === 1 ? 'Melding gewist.' : `${aantal(ids.length, 'melding', 'meldingen')} gewist.`, 'success');
    } catch (err) {
      // DELETE op ids is idempotent, dus opnieuw proberen mag.
      meldSchrijffout('Wissen', err, () => void wis(ids));
    }
  };

  return (
    <ConfirmationModal
      open={open}
      onClose={onClose}
      // De lijst van dit moment: wat na de klik nog binnenkomt, blijft staan.
      onConfirm={() => wis(meldingen.map((m) => m.id))}
      title="Alle meldingen wissen?"
      message={`${vraagTekst(n)} Dit kan niet ongedaan gemaakt worden.`}
      confirmText="Alles wissen"
    />
  );
}
