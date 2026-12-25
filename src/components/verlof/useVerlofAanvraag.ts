import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { LeaveRequest, User } from '../../types';
import { uitersteVerlofdag, verlofGrensMelding } from '../../../shared/verlofGrens';
import { vandaagBrussel } from '../../lib/brussel';
import { formatLeaveType, formatShortDay } from '../../lib/format';
import { useVeldfouten, useVuil } from '../../lib/formulier';
import { notify } from '../../lib/ui';
import { voegToe, type VerlofOpdracht } from '../../lib/verlofOpdracht';

/**
 * Verlof aanvragen, en verlof registreren door planner of admin: het formulier, de keuzes in de kalender en het
 * bewaren. Verplaatst uit LeaveManagementView.tsx, regel voor regel dezelfde toestand en dezelfde schrijfactie.
 * Het scherm roept deze hook aan, nooit het venster (VerlofAanvraagVenster): wat ingevuld is, blijft zo bewaard als
 * het venster sluit, en de kalender van het scherm ziet de gekozen periode ook.
 */
export function useVerlofAanvraag({ user, users, leaveRequests, onSave, isPlanner, today, naarMaand, setSelectedDate }: {
  user: User;
  users: User[];
  leaveRequests: LeaveRequest[];
  onSave: (l: LeaveRequest[] | VerlofOpdracht) => void | boolean | Promise<void | boolean>;
  isPlanner: boolean;
  today: string;
  naarMaand: (maand: string) => void;
  setSelectedDate: Dispatch<SetStateAction<string | null>>;
}) {
  const [showRequestModal, setShowRequestModal] = useState(false);
  // 'registratie' (verzoek Jarno 09-09): een planner/admin legt verlof vast
  // dat al op papier goedgekeurd was, zodat de papieren en de digitale versie
  // kloppen. Zelfde formulier als de aanvraag, maar: chauffeur verplicht,
  // datums in het verleden toegestaan, meteen goedgekeurd, geen mail, en het
  // venster blijft open zodat je de volgende periode meteen kan invoeren.
  const [modus, setModus] = useState<'aanvraag' | 'registratie'>('aanvraag');
  // Veldfouten van het aanvraagformulier (tranche 3A): 'voorWie' staat bij
  // het chauffeursveld, 'periode' bij de gekozen periode. Beide wissen zodra
  // de gebruiker het veld corrigeert.
  const fouten = useVeldfouten();
  // Opende het venster met een voorgevulde start (knop in het dagdetail)? Die
  // start telt voor de vuil-vraag als beginstand, dus sluiten vraagt niets;
  // ze mag dan niet blijven hangen als concept voor "Verlof aanvragen".
  const startVoorgevuld = useRef(false);
  const openAanvraag = () => { startVoorgevuld.current = false; setModus('aanvraag'); fouten.wis(); setShowRequestModal(true); };
  const openRegistratie = () => { setModus('registratie'); fouten.wis(); setFormData({ startDate: '', endDate: '', type: 'betaald_verlof', comment: '' }); setShowRequestModal(true); };
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Historiek standaard gecapt op 5 — de volledige lijst groeide onbegrensd.
  const [formData, setFormData] = useState({ startDate: '', endDate: '', type: 'betaald_verlof' as LeaveRequest['type'], comment: '' });
  // Voor wie vraag je aan? Alleen zichtbaar voor planner/admin: in de
  // testfase belt of zegt een deel van de chauffeurs zijn verlof gewoon door,
  // en dan kon de planning dat nergens kwijt. Leeg = voor jezelf.
  const [voorWie, setVoorWie] = useState<string>('');
  // Onbewaarde invoer (tranche 3A): sluiten vraagt eerst bevestiging. Na een
  // geslaagde registratie blijft het venster open; de teller neemt dan een
  // nieuwe momentopname zodat "vastgelegd" niet als vuil telt.
  const [bewaardTeller, setBewaardTeller] = useState(0);
  const { vuil: aanvraagVuil } = useVuil({ formData, voorWie }, showRequestModal, bewaardTeller);
  // Het aanvraagvenster houdt zijn invoer als concept over sluiten heen (de
  // state blijft staan en komt terug bij heropenen). Kiest de gebruiker bij
  // "Wijzigingen niet bewaren?" voor "Niet bewaren", dan gaat dat concept
  // echt weg (beslissing Jarno 22-09); gewoon sluiten laat het staan.
  const verwerpConcept = () => {
    setFormData({ startDate: '', endDate: '', type: 'betaald_verlof', comment: '' });
    setVoorWie('');
    fouten.wis();
  };
  /** De aanvraag openen met een startdatum (knop in het dagdetail, ronde 6):
   *  hetzelfde venster en dezelfde regels als "Verlof aanvragen". Het raster
   *  toont de maand van die dag; type en opmerking van een concept blijven. */
  const openAanvraagVanaf = (dag: string) => {
    setFormData((cur) => ({ ...cur, startDate: dag, endDate: '' }));
    naarMaand(dag.slice(0, 7));
    openAanvraag();
    startVoorgevuld.current = true;
  };
  /** Het aanvraagvenster sluiten (Escape, achtergrond, terugknop, kruisje;
   *  met onbewaarde invoer pas na "Niet bewaren"). Kwam de start uit de knop
   *  in het dagdetail, dan gaat de periode mee weg: wie daarna "Verlof
   *  aanvragen" kiest, begint zonder start die hij daar niet koos. */
  const sluitAanvraag = () => {
    if (startVoorgevuld.current) {
      startVoorgevuld.current = false;
      setFormData((cur) => ({ ...cur, startDate: '', endDate: '' }));
    }
    setShowRequestModal(false);
  };
  // Verlof eindigt uiterlijk op 31 december van volgend jaar (regel Jarno
  // 02-10; het jaar is het Brusselse). Zelfde grens en tekst als de server:
  // shared/verlofGrens.ts. Geldt ook voor wie verlof voor een chauffeur vastlegt.
  const uitersteDag = uitersteVerlofdag(vandaagBrussel());
  const grensMelding = verlofGrensMelding(vandaagBrussel());

  // Voor wie wordt deze aanvraag opgeslagen? Chauffeurs altijd voor zichzelf;
  // een planner kan een collega kiezen (dan is het een registratie van iets
  // dat al mondeling is afgesproken).
  const aanvraagVoorId = isPlanner && voorWie ? voorWie : String(user.id);
  const namensIemandAnders = aanvraagVoorId !== String(user.id);
  const registratie = modus === 'registratie';

  const handleRequestLeave = async () => {
    if (isSubmitting) return;
    if (registratie && !voorWie) {
      fouten.zet({ voorWie: 'Kies eerst de chauffeur voor wie je het verlof vastlegt.' });
      return;
    }
    if (!formData.startDate || !formData.endDate) {
      fouten.zet({ periode: 'Kies eerst een start- en einddatum in de kalender.' });
      return;
    }
    // Een planner die verlof achteraf registreert mag wél in het verleden
    // boeken (de chauffeur belde het vorige week door); een eigen aanvraag
    // niet.
    if (formData.startDate < today && !namensIemandAnders) {
      fouten.zet({ periode: 'Je kan geen verlof aanvragen in het verleden.' });
      return;
    }
    if (formData.endDate > uitersteDag) {
      fouten.zet({ periode: grensMelding });
      return;
    }
    fouten.wis();
    // Pas sluiten/wissen ná een geslaagde save — bij een fout blijft de
    // aanvraag ingevuld staan zodat de chauffeur niet opnieuw moet beginnen.
    setIsSubmitting(true);
    // Namens een chauffeur ingevoerd verlof staat meteen op goedgekeurd: de
    // planner ís de beoordelaar, en een eigen aanvraag die je daarna zelf nog
    // moet goedkeuren is een lege stap (en zou wél als "wacht op planner" in
    // de open taken staan).
    const nieuw: LeaveRequest = {
      id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      userId: aanvraagVoorId,
      ...formData,
      status: namensIemandAnders ? 'approved' : 'pending',
      createdAt: new Date().toISOString(),
      ...(namensIemandAnders ? { decidedAt: new Date().toISOString() } : {}),
    };
    const ok = await Promise.resolve(onSave(isPlanner ? voegToe(nieuw, leaveRequests) : [...leaveRequests, nieuw])).finally(() => setIsSubmitting(false));
    if (ok === false) return;
    const naam = users.find((u) => String(u.id) === aanvraagVoorId)?.name ?? 'de chauffeur';
    if (registratie) {
      // Venster open laten met dezelfde chauffeur: de papieren lijst heeft
      // meestal meerdere periodes, en de lijst "al vastgelegd" hieronder
      // groeit mee zodat je ziet wat er al in staat.
      setFormData((cur) => ({ ...cur, startDate: '', endDate: '', comment: '' }));
      // Wat vastligt is bewaard: nieuwe momentopname voor de vuil-vraag.
      setBewaardTeller((n) => n + 1);
      notify(`${naam}: ${formatLeaveType(formData.type).toLowerCase()} ${formData.startDate === formData.endDate ? formatShortDay(formData.startDate) : `${formatShortDay(formData.startDate)} tot ${formatShortDay(formData.endDate)}`} vastgelegd.`, 'success');
      return;
    }
    setShowRequestModal(false);
    setFormData({ startDate: '', endDate: '', type: 'betaald_verlof', comment: '' });
    setVoorWie('');
    if (namensIemandAnders) {
      notify(`Verlof voor ${naam} vastgelegd en meteen goedgekeurd.`, 'success');
    }
  };

  const handleCalendarDateClick = (dateStr: string) => {
    if (!showRequestModal) {
      setSelectedDate((current) => (current === dateStr ? null : dateStr));
      return;
    }

    fouten.wisVeld('periode');
    setFormData((current) => {
      // Geen actief bereik (nog niets, of allebei al gevuld) → start een nieuw bereik.
      if (!current.startDate || current.endDate) {
        return { ...current, startDate: dateStr, endDate: '' };
      }

      // Tweede klik vóór de startdatum → herstart vanaf deze datum als nieuwe start.
      if (dateStr < current.startDate) {
        return { ...current, startDate: dateStr, endDate: '' };
      }

      // Geldige tweede klik (zelfde dag = één-dag verlof, latere dag = einde van bereik).
      return { ...current, endDate: dateStr };
    });
  };

  return {
    showRequestModal, setShowRequestModal, registratie, fouten, isSubmitting, formData, setFormData, voorWie, setVoorWie,
    aanvraagVuil, verwerpConcept, openAanvraag, openRegistratie, openAanvraagVanaf, sluitAanvraag, handleRequestLeave,
    handleCalendarDateClick, aanvraagVoorId, namensIemandAnders, uitersteDag, grensMelding,
  };
}

export type VerlofAanvraag = ReturnType<typeof useVerlofAanvraag>;
