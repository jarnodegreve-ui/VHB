import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, History } from 'lucide-react';
import type { LeaveRequest } from '../../types';
import { Button, IconButton } from '../primitives';
import { Field, Textarea } from '../Field';
import { Formulier } from '../Formulier';

export type VerlofBeslissing = 'approved' | 'rejected';

/** Bovengrens van de weigerreden, spiegel van BESLISREDEN_MAX op de server. */
export const BESLISREDEN_MAX = 500;

export type VerlofBeoordelingActies = {
  /** Beslissen; `seenStatus` = de status die de beslisser op het scherm zag
   *  (conflictcheck op de server). `reden` = vrije tekst bij een afwijzing. */
  onDecide: (id: string, status: VerlofBeslissing, seenStatus: LeaveRequest['status'], reden?: string) => void | Promise<unknown>;
  /** Lopend goedgekeurd verlof annuleren (planner/admin); zonder deze prop
   *  toont het paneel alleen "Sluiten". */
  onCancel?: (id: string) => void;
  /** Wijzigingsgeschiedenis openen; zonder deze prop geen historiek-knop. */
  onHistoriek?: (aanvraag: LeaveRequest) => void;
  onClose: () => void;
  /** Vandaag als ISO-dag (lokale tijd). */
  today: string;
  /** Mag deze gebruiker annuleren (planner/admin)? */
  isPlanner: boolean;
};

/** Zolang zijn de beslisknoppen inert nadat het paneel naar een andere
 *  aanvraag wisselde, en na elke klik of tik op de rij zolang dat slot erop
 *  zit (ms). Iets boven de afgesproken 600: de klok start pas nadat de nieuwe
 *  aanvraag getekend is. */
export const BESLIS_SLOT_MS = 650;

/** Vrije rand onder het desktoppaneel, en wat er van de inhoud minstens te
 *  zien blijft als het venster te laag is voor kop en knoppen samen (px). */
const PANEEL_MARGE = 16;
const INHOUD_MIN = 48;

/**
 * Begrenst de hoogte van het desktoppaneel waarin `voet` (de knoppenrij)
 * staat en geeft die kaart terug; null als er geen kaart is (telefoon:
 * SlideOver, of een test zonder schil). De kaart is de `section` van
 * DetailPaneel: de kop eerst, dan de scrollende inhoud, dan het blok met de
 * knoppen (de ouder van `voet`). Alleen precies die opbouw telt: staan de
 * knoppen ooit ergens anders, dan doet dit niets in plaats van een vreemd
 * vak te begrenzen (src/components/VerlofBeoordeling.test.tsx bewaakt de
 * koppeling met DetailPaneel).
 */
function pasPaneelIn(voet: HTMLElement | null): HTMLElement | null {
  const blok = voet && voet.parentElement;
  const kaart = blok && blok.parentElement;
  const kop = kaart && kaart.firstElementChild;
  const root = kaart && kaart.tagName === 'SECTION' ? kaart.closest<HTMLElement>('[data-scroll-root]') : null;
  if (!blok || !kaart || !root || !(kop instanceof HTMLElement)) return null;
  // De plek van de kaart als de pagina bovenaan staat, los van de scrollstand.
  const boven = kaart.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop;
  const vast = kop.offsetHeight + blok.offsetHeight;
  kaart.style.maxHeight = `${Math.max(root.clientHeight - boven - PANEEL_MARGE, vast + INHOUD_MIN)}px`;
  return kaart;
}

/** Footer: historiek + Afwijzen/Goedkeuren (pending), Verlof annuleren
 *  (lopend goedgekeurd, planner) of Sluiten. Afwijzen gaat in twee stappen:
 *  eerst een vrij tekstvak voor de reden (optioneel, wens Jarno 22-09),
 *  dan pas de beslissing. */
export function VerlofBeoordelingKnoppen({ aanvraag, onDecide, onCancel, onHistoriek, onClose, today, isPlanner, links, netOpen }: VerlofBeoordelingActies & {
  aanvraag: LeaveRequest;
  /** Extra knop links (bv. "Terug"). */
  links?: ReactNode;
  /** Het paneel ging net open (`useNetOpen`): wat beslist, neemt even niets aan.
   *  Het scherm telt, niet deze knoppen: wie op de telefoon sluit en heropent
   *  terwijl het paneel nog wegschuift, krijgt dezelfde knoppen terug. Verplicht,
   *  zodat een nieuw scherm de rem niet stil vergeet. */
  netOpen: boolean;
}) {
  const pending = aanvraag.status === 'pending';
  const [weigeren, setWeigeren] = useState(false);
  const [reden, setReden] = useState('');
  const voet = useRef<HTMLDivElement>(null);

  // Slot op de beslisknoppen (ronde 6, punt 15). Wisselt het paneel naar een
  // andere aanvraag (de volgende wachtende na een beslissing, een regel in
  // "Ook aangevraagd", een andere rij), dan staat Goedkeuren van de nieuwe
  // aanvraag precies waar de vorige klik viel. Een tweede klik op dezelfde
  // plek mag die aanvraag nooit ongezien beslissen: de knoppen zijn eerst
  // BESLIS_SLOT_MS inert (zichtbaar, niet aan te klikken, niet te focussen).
  // Bijgesteld tijdens de render en niet in een effect: de allereerste keer
  // dat de nieuwe aanvraag op het scherm staat, zit het slot er al op en zijn
  // de weigerstap en de getypte reden van de vorige al weg.
  const [getoond, setGetoond] = useState(aanvraag.id);
  const [opSlot, setOpSlot] = useState(false);
  if (getoond !== aanvraag.id) {
    setGetoond(aanvraag.id);
    setOpSlot(true);
    setWeigeren(false);
    setReden('');
  }
  // De klok van het slot begint opnieuw bij elke poging tijdens het slot: het
  // eindigt pas BESLIS_SLOT_MS na de laatste klik of tik op de knoppenrij.
  // Wie uit gewoonte blijft doorklikken tot het paneel sluit (het sluit niet
  // meer, het toont de volgende), keurde met een vast venster de volgende
  // aanvraag goed met de eerste klik na die 650 ms, en daarna die erna.
  // Eén klok in een ref: een wissel en een poging vervangen telkens dezelfde.
  const slotKlok = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const herstartSlot = () => {
    clearTimeout(slotKlok.current);
    slotKlok.current = setTimeout(() => setOpSlot(false), BESLIS_SLOT_MS);
  };
  useEffect(() => {
    if (!opSlot) return;
    // De focus gaat naar de titel van het paneel, nooit naar een beslisknop:
    // Enter of spatie op de knop die de focus nog had, zou hetzelfde doen als
    // die tweede klik. Alleen als de focus in het paneel zat of verloren ging;
    // wie in de lijst ernaast een rij koos, blijft daar.
    const el = voet.current;
    const paneel = el && el.closest('section,[role=dialog]');
    const titel = paneel && paneel.querySelector<HTMLElement>('h2');
    const actief = document.activeElement;
    if (paneel && titel && (actief === document.body || paneel.contains(actief))) {
      titel.tabIndex = -1;
      titel.focus({ preventScroll: true });
    }
    // De nieuwe aanvraag begint bovenaan. Het desktoppaneel doet dat zelf, de
    // SlideOver op de telefoon niet: daar bleef de inhoud halverwege staan.
    // Het scrollende vak is in beide het blok vóór dat van de knoppen.
    const inhoud = el && el.parentElement && el.parentElement.previousElementSibling;
    if (inhoud) inhoud.scrollTop = 0;
    herstartSlot();
    // De klok uit de ref wissen, niet die van dit effect: een poging kan haar
    // intussen vervangen hebben, en die mag een volgende wissel niet te vroeg
    // van het slot halen.
    return () => clearTimeout(slotKlok.current);
  }, [opSlot, aanvraag.id]);

  // Desktop (kaart in de kolom, niet plakkend): het paneel wordt nooit hoger
  // dan wat er onder zijn bovenkant in het venster past. Kop en knoppen staan
  // vast, de inhoud scrolt in het paneel (DetailPaneel heeft die opbouw al),
  // dus Afwijzen en Goedkeuren blijven in beeld hoe lang de inhoud ook is.
  // Gemeten vanaf de plek van het paneel bij een pagina die bovenaan staat:
  // zo past het in elke scrollstand, zonder mee te rekenen tijdens het
  // scrollen. Is het venster te laag voor kop en knoppen samen, dan groeit
  // het paneel liever onder de rand door dan dat de knoppen weggeknipt worden.
  // Op de telefoon is er geen kaart (SlideOver): daar verandert niets.
  useLayoutEffect(() => { pasPaneelIn(voet.current); }, [aanvraag.id, pending, weigeren]);
  useEffect(() => {
    const kaart = pasPaneelIn(voet.current);
    if (!kaart) return;
    const opResize = () => { pasPaneelIn(voet.current); };
    window.addEventListener('resize', opResize);
    // Pas bij het weggaan van de knoppen (paneel dicht, of in de kalender
    // terug naar het dagoverzicht) mag de kaart weer vrij groeien. Nooit
    // tussendoor: de weigerstap focust zijn tekstvak in dezelfde commit, en
    // met een kaart die dan even onbegrensd is scrolt de browser de pagina
    // naar een tekstvak ver onder de rand.
    return () => {
      window.removeEventListener('resize', opResize);
      kaart.style.maxHeight = '';
    };
  }, []);

  // Welke beslissing op de server wacht: die knop toont `bezig`, de andere is
  // tijdelijk uit (fase 2: server-confirmed, maar nooit zonder feedback).
  const [bezig, setBezig] = useState<VerlofBeslissing | null>(null);
  const onderweg = useRef(false);
  const beslis = async (status: VerlofBeslissing, redenTekst?: string) => {
    // Op slot, of er loopt al een beslissing: niets doen. De knoppen zijn dan
    // ook inert of uit; dit vangt wat daar toch langs komt (een browser die
    // `inert` niet kent, een tweede klik in dezelfde tel). Ook zo'n poging
    // zet het slot opnieuw.
    if (opSlot) herstartSlot();
    if (opSlot || onderweg.current) return;
    onderweg.current = true;
    setBezig(status);
    try { await onDecide(aanvraag.id, status, aanvraag.status, redenTekst); } finally { onderweg.current = false; setBezig(null); }
  };
  // Goedgekeurd verlof dat nog loopt kan de planner hier annuleren (zelfde
  // bevestiging als in de datumkaart); afgesloten aanvragen tonen alleen
  // de historiek.
  const annuleerbaar = !!onCancel && aanvraag.status === 'approved' && aanvraag.endDate >= today && isPlanner;
  // De vaste knoppen links van de beslissing (terug naar de dag, historiek).
  const vast = (
    <>
      {links}
      {onHistoriek && (
        <IconButton
          label="Wijzigingsgeschiedenis"
          variant="ghost"
          onClick={() => onHistoriek(aanvraag)}
        >
          <History size={16} />
        </IconButton>
      )}
    </>
  );
  // `voet` is het anker van de twee effecten hierboven: van hieruit vinden ze
  // het paneel waarin deze knoppen staan (kaart op desktop, dialoog op mobiel).
  if (pending && weigeren) {
    return (
      <div ref={voet}>
        {/* Een echte form (tranche 3A): Afwijzen is de submit. Enter in het
            tekstvak blijft een nieuwe regel, dus niemand wijst per ongeluk af. */}
        <Formulier onVerstuur={() => beslis('rejected', reden.trim() || undefined)} className="space-y-3">
          <Field label="Reden van afwijzing" hint="Optioneel. De chauffeur ziet dit bij zijn aanvraag en in de mail.">
            <Textarea
              autoFocus
              value={reden}
              maxLength={BESLISREDEN_MAX}
              onChange={(e) => setReden(e.target.value)}
              className="h-24"
              placeholder="Bv. die week zijn er al te veel collega's vrij…"
            />
          </Field>
          {/* Dezelfde indeling als de gewone rij. Het paneel is begrensd, dus
              de voet groeit naar boven en deze rij staat waar de gewone stond:
              Terug valt precies op Afwijzen, de verzendknop op Goedkeuren. Met
              twee helften over de volle breedte lag de verzendknop deels onder
              Afwijzen, en wees de tweede klik van een dubbelklik op die rand
              meteen af, zonder reden. De plaats van de vaste knoppen blijft
              leeg: dezelfde knoppen, onzichtbaar en inert, zodat de breedte
              vanzelf klopt. Alleen vanaf lg, waar het paneel die kaart is
              (zelfde grens als DetailPaneel); op de telefoon blijft de rij
              zoals ze was. */}
          <div className="flex items-center gap-2" inert={netOpen}>
            {(links || onHistoriek) && <div className="invisible hidden items-center gap-2 lg:flex" inert>{vast}</div>}
            {/* De tweede klik van een dubbelklik op Afwijzen valt nu op Terug:
                die telt niet (klikteller van de browser), anders ging de stap
                open en meteen weer dicht. */}
            <Button variant="secondary" size="lg" className="flex-1" onClick={(e) => { if (e.detail <= 1) setWeigeren(false); }} disabled={!!bezig}>
              Terug
            </Button>
            <Button
              type="submit"
              variant="danger"
              size="lg"
              className="flex-1"
              bezig={bezig === 'rejected'}
            >
              Afwijzen
            </Button>
          </div>
        </Formulier>
      </div>
    );
  }
  return (
    // Een klik of tik op de rij terwijl het slot erop zit, zet het opnieuw:
    // de inerte knoppen geven de aanwijzer door aan deze rij.
    <div ref={voet} className="flex items-center gap-2" onPointerDown={opSlot ? herstartSlot : undefined}>
      {vast}
      {pending ? (
        // Eén blok om de twee beslisknoppen, zodat het slot ze samen inert
        // zet; ze delen de rest van de rij zoals voorheen.
        <div className="flex flex-1 items-center gap-2" inert={opSlot || netOpen}>
          <Button
            variant="danger"
            size="lg"
            className="flex-1"
            disabled={!!bezig}
            onClick={() => { if (opSlot) herstartSlot(); else setWeigeren(true); }}
          >
            Afwijzen
          </Button>
          <Button
            variant="success"
            size="lg"
            className="flex-1"
            icon={<Check size={16} />}
            bezig={bezig === 'approved'}
            onClick={() => void beslis('approved')}
          >
            Goedkeuren
          </Button>
        </div>
      ) : annuleerbaar ? (
        <Button variant="danger" size="lg" className="flex-1" onClick={() => onCancel(aanvraag.id)}>
          Verlof annuleren
        </Button>
      ) : (
        <Button variant="secondary" size="lg" className="flex-1" onClick={onClose}>
          Sluiten
        </Button>
      )}
    </div>
  );
}
