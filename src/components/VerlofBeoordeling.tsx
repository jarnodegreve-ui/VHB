import { type ReactNode } from 'react';
import type { LeaveRequest } from '../types';
import { formatDateHuman } from '../lib/format';
import { useNetOpen } from '../lib/lagen';
import { DetailPaneel } from './DetailPaneel';
import { Avatar } from './Avatar';
import { aanvragerNaam } from './verlofbeoordeling/verlofDagen';
import { VerlofBeoordelingInhoud, type VerlofBeoordelingContext } from './verlofbeoordeling/VerlofBeoordelingInhoud';
import { VerlofBeoordelingKnoppen, type VerlofBeoordelingActies } from './verlofbeoordeling/VerlofBeoordelingKnoppen';

/**
 * Beoordeling van één verlofaanvraag: volledige context (saldo, dekking,
 * verloflimiet, dienstconflicten, toelichting) + de beslissing. Kwam uit
 * LeaveManagementView (`renderBeoordelingPaneel`) en is sinds punt 16 een
 * component, zodat de verlofkalender dezelfde beoordeling toont (een cel
 * aantikken was daar een dood einde).
 *
 * Drie lagen: `VerlofBeoordelingInhoud` (alleen de context), `VerlofBeoordelingKnoppen`
 * (de footer met beslissen/annuleren/sluiten) en `VerlofBeoordeling` (beide in
 * het gedeelde DetailPaneel, zoals Verlof het gebruikt). Een scherm dat de
 * beoordeling in een eigen paneel toont (verlofkalender: het dagpaneel)
 * gebruikt de eerste twee los.
 *
 * Beslissen met alles in beeld (ronde 6, punt 15): de knoppen houden het
 * desktoppaneel binnen het venster (de inhoud scrolt in het paneel) en
 * "Dekking deze periode" noemt wie er al vrij is. Gaat het paneel open of
 * wisselt het van aanvraag, dan zijn de beslisknoppen even inert. Het blok
 * "Ook aangevraagd voor deze periode" komt van het scherm zelf (`wachtrij`):
 * alleen Verlof heeft een wachtrij, en deze module zit in de opwarmset van staf.
 */
export { aanvragerNaam, anderenAfwezigOp, afwezigenInPeriode, bevatVrijeDag, dagenBovenVerlofLimiet, dagenVan, zonderZiekte } from './verlofbeoordeling/verlofDagen';
export { useVerlofLimieten } from './verlofbeoordeling/useVerlofLimieten';
export { VerlofBeoordelingInhoud, type VerlofBeoordelingContext } from './verlofbeoordeling/VerlofBeoordelingInhoud';
export {
  BESLISREDEN_MAX, BESLIS_SLOT_MS, VerlofBeoordelingKnoppen, type VerlofBeoordelingActies, type VerlofBeslissing,
} from './verlofbeoordeling/VerlofBeoordelingKnoppen';

/**
 * Beoordeling in het gedeelde DetailPaneel: op desktop bovenaan de kolom,
 * op mobiel een SlideOver. `aanvraag` null = dicht (met `verbergLeeg` ook
 * geen lege-staat-kaart). `plakkend` blijft uit: de knoppen houden het paneel
 * zelf binnen het venster (zie VerlofBeoordelingKnoppen), en een plakkend
 * paneel zou de kalender eronder bedekken zolang het open staat.
 *
 * `scroll-mt-20`: op een gescrolde pagina brengt DetailPaneel het paneel in
 * beeld tegen de bovenrand van de pagina, en daar plakt de topbar. Zonder de
 * marge lag de naam van de aanvrager erachter, ook van de aanvraag waar het
 * paneel na een beslissing vanzelf naar doorschakelt.
 */
export function VerlofBeoordeling({ aanvraag, users, shifts, leaveRequests, limieten, wachtrij, plakkend = false, verbergLeeg = true, ...acties }: VerlofBeoordelingContext & VerlofBeoordelingActies & {
  aanvraag: LeaveRequest | null;
  /** Blok van het scherm in de inhoud, zie VerlofBeoordelingInhoud. */
  wachtrij?: ReactNode;
  plakkend?: boolean;
  verbergLeeg?: boolean;
}) {
  // Eén vaste sleutel: een wissel van aanvraag heeft een eigen slot in de knoppen.
  const netOpen = useNetOpen(aanvraag && 'open');
  return (
    <DetailPaneel
      open={!!aanvraag}
      onClose={acties.onClose}
      plakkend={plakkend}
      verbergLeeg={verbergLeeg}
      className="scroll-mt-20"
      sleutel={aanvraag?.id}
      title={aanvraag ? aanvragerNaam(users, aanvraag) : 'Verlofaanvraag'}
      subtitle={aanvraag ? `Aangevraagd op ${formatDateHuman(aanvraag.createdAt)}` : undefined}
      icon={aanvraag ? <Avatar naam={aanvragerNaam(users, aanvraag)} size="lg" /> : undefined}
      footer={aanvraag ? <VerlofBeoordelingKnoppen aanvraag={aanvraag} netOpen={netOpen} {...acties} /> : undefined}
    >
      {aanvraag && <VerlofBeoordelingInhoud aanvraag={aanvraag} users={users} shifts={shifts} leaveRequests={leaveRequests} limieten={limieten} wachtrij={wachtrij} />}
    </DetailPaneel>
  );
}
