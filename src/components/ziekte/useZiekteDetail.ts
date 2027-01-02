import { useEffect, useMemo, useState } from 'react';
import type { LeaveRequest } from '../../types';
import { useRecordLink } from '../../app/useRecordLink';
import { naOpruimen, useNetOpen } from '../../lib/lagen';
import { metOngedaan } from '../../lib/ongedaan';
import { notify } from '../../lib/ui';
import { haalWeg, voegToe, zetEinde, type VerlofOpdracht } from '../../lib/verlofOpdracht';
import type { useHerverdelen } from './useHerverdelen';
import type { useZiekMelden } from './useZiekMelden';

/** Hoe lang hersteld melden en verwijderen uit staan in een detail dat via het doorschakelen opende. */
const DOORSCHAKEL_REM_MS = 1000;

/**
 * Het detail van één ziekmelding op het scherm Ziekte: welk record open is (het
 * adres beslist), de einddatum bijstellen, de melding verwijderen, en na het
 * melden doorschakelen naar het nieuwe record. Het venster is
 * `ZiekteDetailVenster`. Een ander record begint met een schoon advies en zonder
 * foutregels, daarom krijgt deze hook ook de herverdeling.
 */
export function useZiekteDetail(
  { netGemeld, setNetGemeld }: ReturnType<typeof useZiekMelden>,
  { setBatchAdvies, setVerdeelFouten }: ReturnType<typeof useHerverdelen>,
  { ziektes, leaveRequests, naamVan, onSave }: {
    ziektes: LeaveRequest[];
    leaveRequests: LeaveRequest[];
    naamVan: (id: string) => string;
    onSave: (opdracht: VerlofOpdracht) => Promise<boolean> | boolean;
  },
) {
  // --- Detail: einddatum bijstellen of intrekken ----------------------------
  // Welk record open is staat in het adres (`/beheer/ziekte/<leaveId>`, ronde
  // 6, punt 17), volgens het recept van de andere recordlinks (useRecordLink):
  // een rij van het Overzicht of het dashboard opent zo het juiste
  // detail, een herlaad houdt het open en Terug sluit het. Alleen het adres
  // beslist of het detail open is; alleen goedgekeurde meldingen tellen, zoals
  // in de lijsten (een oud ingetrokken record is "niet beschikbaar").
  //
  // Het paneel leest het record uit de live lijst: stelt een collega intussen
  // de einddatum bij (realtime), dan toont het detail die wijziging. Alleen
  // als het record uit de lijst verdween (verwijderd) blijft de laatst geziene
  // versie staan zolang hetzelfde id in het adres staat, zodat het paneel niet
  // onder je handen dichtklapt; wie dan bewaart of verwijdert, sluit het (isWeg).
  // Het veld Nieuwe einddatum houdt de waarde van het openen: na zo'n wijziging
  // staat het op de oude datum en leest het formulier als gewijzigd, tot je het
  // veld zelf aanpast of het paneel sluit.
  const goedgekeurd = useMemo(() => ziektes.filter((r) => r.status === 'approved'), [ziektes]);
  const link = useRecordLink('ziekte', goedgekeurd);
  const linkId = link.staat === 'geen' ? null : link.id;
  const detailLive = link.staat === 'gevonden' ? link.record : null;
  const [gekozen, setDetail] = useState<LeaveRequest | null>(null);
  const [nieuwEinde, setNieuwEinde] = useState('');
  const [isOpslaan, setIsOpslaan] = useState(false);
  /** De toestand die bij het geopende record hoort; loopt op "het id wisselde". */
  const toonDetail = (r: LeaveRequest) => { setDetail(r); setNieuwEinde(r.endDate); setBatchAdvies({}); setVerdeelFouten({}); };
  useEffect(() => {
    if (!linkId) { if (gekozen) setDetail(null); return; }
    if (!detailLive) return;
    // Adres → detail (koude link, een rij van een ander scherm, Terug/Vooruit).
    if (gekozen?.id !== detailLive.id) toonDetail(detailLive);
    else if (detailLive !== gekozen) setDetail(detailLive);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkId, detailLive, gekozen]);
  const detail = linkId && gekozen?.id === linkId ? (detailLive ?? gekozen) : null;
  /** Het record dat net via het doorschakelen opende (zie "Rem na het doorschakelen"). */
  const [rem, setRem] = useState<string | null>(null);
  // Een klik in de lijst: de toestand en het adres in dezelfde ronde, zodat
  // het venster in één keer met het juiste record opent.
  const openDetail = (r: LeaveRequest) => { setNetGemeld(null); setRem(null); toonDetail(r); link.open(r.id); };
  const sluitDetail = link.sluit;
  // De net geregistreerde melding (zie `netGemeld`): zodra ze in de lijst
  // staat opent haar detail via het adres. Pas na het opruimen van de lagen:
  // het meldvenster ruimt bij het sluiten zijn stap in de historiek op met
  // een terugstap, en een adres dat intussen op die stap gezet werd ging mee
  // weg (src/lib/lagen.ts).
  useEffect(() => {
    if (!netGemeld) return;
    const nieuw = goedgekeurd.find((r) => !netGemeld.bekend.has(r.id) && String(r.userId) === netGemeld.userId
      && r.startDate === netGemeld.startDate && r.endDate === netGemeld.endDate);
    if (!nieuw) return;
    setNetGemeld(null);
    setRem(nieuw.id);
    naOpruimen(() => link.open(nieuw.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [netGemeld, goedgekeurd]);
  // Rem na het doorschakelen (tegenlezing ronde 6). Het detail komt op de
  // plek van het meldvenster: op desktop ligt "Melding verwijderen" dan onder
  // de muis, waar net "Ziekmelding registreren" stond. Wie nog eens klikte
  // omdat er niets leek te gebeuren, verwijderde zo de melding die hij net
  // registreerde. Daarom staan de twee knoppen die in één klik schrijven
  // (hersteld melden, verwijderen) kort uit zodra dat detail in beeld komt;
  // de klok start pas dan, want het adres volgt na het opruimen van de
  // lagen. Een detail dat langs een andere weg opent kent die zichtbare rem
  // niet, alleen `netOpen` hieronder.
  const geremd = !!detail && detail.id === rem;
  useEffect(() => {
    if (!geremd) return;
    const timer = window.setTimeout(() => setRem(null), DOORSCHAKEL_REM_MS);
    return () => window.clearTimeout(timer);
  }, [geremd]);
  // De rij ligt onder het venster: de tweede klik van een dubbelklik meldde
  // hersteld of verwijderde de melding. De knoppen die in één klik schrijven
  // nemen daarom na elke opening even niets aan, zonder dat je het ziet.
  const netOpen = useNetOpen(detail?.id ?? null);
  /** Verdween de geopende melding intussen uit de lijst, dan valt er niets meer te
   *  bewaren of te verwijderen: het paneel sluit en de nette melding staat er. */
  const isWeg = () => { if (!detailLive) setDetail(null); return !detailLive; };
  const bewaarEinde = async (endDate: string) => {
    if (!detail || isOpslaan || geremd || isWeg()) return;
    if (!endDate || endDate < detail.startDate) { return; }
    setIsOpslaan(true);
    const ok = await Promise.resolve(onSave(zetEinde(detail, endDate, leaveRequests)))
      .finally(() => setIsOpslaan(false));
    if (ok) sluitDetail();
  };
  // Verkeerd ingegeven = weg (Jarno 07-10): geen tussenstatus "ingetrokken"
  // die de historiek vult. Meteen verwijderen met een weg terug (ongedaan-
  // toast, src/lib/ongedaan.ts); het activiteitenlog houdt het spoor bij.
  const verwijder = async () => {
    if (!detail || isOpslaan || geremd || isWeg()) return;
    const record = detail;
    setIsOpslaan(true);
    const ok = await metOngedaan({
      boodschap: `Ziekmelding van ${naamVan(record.userId)} verwijderd.`,
      uitvoeren: () => Promise.resolve(onSave(haalWeg(record))),
      herstellen: () => Promise.resolve(onSave(voegToe(record, leaveRequests))),
      toast: (message, tone, action, opties) => notify(message, tone, { action, opties }),
    }).finally(() => setIsOpslaan(false));
    if (ok) sluitDetail();
  };

  return { link, detail, nieuwEinde, setNieuwEinde, isOpslaan, geremd, netOpen, openDetail, sluitDetail, bewaarEinde, verwijder };
}
