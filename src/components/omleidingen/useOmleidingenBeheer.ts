import { useEffect, useMemo, useState } from 'react';
import type { Diversion } from '../../types';
import { ALLE_LIJNEN, lijnenNaarTekst, lijnenVan } from '../../../shared/lijnen';
import { diversionSchema } from '../../../shared/schemas/diversion';
import { useRecordParam } from '../../app/router';
import { isExpiredDiversion as isExpired, sorteerOmleidingen } from '../../lib/diversions';
import { useVeldfouten, useVuil } from '../../lib/formulier';
import { useDetailPoort, useStandaardKeuze } from '../DetailPaneel';
import { uploadWachtrij } from '../OmleidingBijlagen';
import { useToonMeer } from '../ToonMeer';
// isoDate = lokale dag. toISOString() is UTC en gaf tussen 00:00 en 02:00
// Belgische zomertijd de dag ervóór: een omleiding die om 00:30 werd
// aangemaakt kreeg standaard gisteren als startdatum. Zelfde reden als de
// expliciete waarschuwing in ScheduleView.
import { isoDate } from '../../lib/availability';

export type OmleidingenBeheerProps = {
  diversions: Diversion[];
  /** Collectie-saver (hele lijst) — alleen nog de terugval als de
   *  per-record-savers hieronder niet doorgegeven zijn. */
  onSave: (d: Diversion[]) => void;
  /** Per record (PUT/POST one/DELETE, useAppData). Optioneel tot App ze doorgeeft. */
  onSaveDiversion?: (d: Diversion, opVeldfouten?: (fouten: Record<string, string>) => void) => Promise<boolean>;
  onCreateDiversion?: (d: Diversion, opVeldfouten?: (fouten: Record<string, string>) => void) => Promise<boolean>;
  onDeleteDiversion?: (id: string) => Promise<boolean>;
  /** Omleidingen opnieuw ophalen na een bijlage-actie (die schrijft server-side). */
  onHerlaad?: () => void;
};

/**
 * Beheer omleidingen: de volgorde van de lijst, de keuze en haar adres, het formulier, en het bewaren, uploaden en
 * verwijderen. Verplaatst uit ManageDiversionsView.tsx, regel voor regel, in dezelfde volgorde. Die volgorde telt: de
 * poort tegen onbewaarde invoer, de voorselectie op desktop en de link uit de URL lopen na elkaar in dezelfde commit.
 * Het scherm roept deze hook aan, nooit het paneel (OmleidingBewerkPaneel): de lijst en het paneel lezen dezelfde keuze.
 */
export function useOmleidingenBeheer({ diversions, onSave, onSaveDiversion, onCreateDiversion, onDeleteDiversion, onHerlaad }: OmleidingenBeheerProps) {
  // Het bewerkformulier leeft in het DetailPaneel: desktop naast de lijst,
  // mobiel als SlideOver. "Nieuw" opent hetzelfde paneel leeg.
  const [paneelOpen, setPaneelOpen] = useState(false);
  // Zelfde chronologische volgorde als de chauffeurslijst: lopend, komend,
  // verlopen onderaan (sorteerOmleidingen).
  const sortedDiversions = useMemo(() => sorteerOmleidingen(diversions), [diversions]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [historyDiversion, setHistoryDiversion] = useState<Diversion | null>(null);
  // Mailknop (mailtranche PR 4): de omleiding met haar PDF's naar verzendlijsten en adressen.
  const [mailDiversion, setMailDiversion] = useState<Diversion | null>(null);

  const [formData, setFormData] = useState<Partial<Diversion>>({
    line: '',
    title: '',
    location: '',
    description: '',
    startDate: isoDate(new Date()),
  });
  // PDF's voor een nieuwe omleiding wachten tot het record bestaat
  // (OmleidingBijlagen); bij een bestaande gaan ze meteen naar de server.
  const [wachtrij, setWachtrij] = useState<File[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [bezig, setBezig] = useState(false);
  // Veldfouten: gedeeld schema vóór submit + server-veldfouten van een 400.
  const veld = useVeldfouten();
  const fouten = veld.fouten;
  // Elke keer dat het formulier (opnieuw) gevuld wordt, telt als vers: ook
  // na een geslaagde save op desktop, waar het paneel op hetzelfde record
  // blijft staan (zelfde editingId). Zo neemt useVuil een nieuwe momentopname.
  const [vulling, setVulling] = useState(0);
  // Wat in het lijnvak staat gaat mee bij het opslaan, dus het telt ook als onbewaard (30-12).
  const [lijnDraft, setLijnDraft] = useState('');
  const { vuil, markeerSchoon } = useVuil({ formData, lijnDraft: lijnDraft.trim(), pdf: wachtrij.map((f) => f.name).join('|') }, paneelOpen, vulling);
  // Desktop: rij kiezen, Nieuw, Annuleren en een recordwissel via de URL
  // vragen eerst bevestiging zolang het formulier vuil is.
  const poort = useDetailPoort(vuil);

  // De expliciet gekozen omleiding staat in de URL (/beheer/omleidingen/<id>):
  // deelbaar met een collega, en een refresh houdt het formulier open. De
  // desktop-voorselectie (useStandaardKeuze) schrijft níét, alleen een klik.
  const [recordParam, zetRecordParam] = useRecordParam(0, { view: 'beheer-omleidingen' });
  // Lopende en komende omleidingen staan er altijd allemaal; de verlopen
  // groeien met de historiek mee en komen tien tegelijk (Jarno 15-10). Een
  // link naar een verlopen omleiding toont de lijst tot en met die.
  const actueleDiversions = useMemo(() => sortedDiversions.filter((d) => !isExpired(d)), [sortedDiversions]);
  const verlopenDiversions = useMemo(() => sortedDiversions.filter((d) => isExpired(d)), [sortedDiversions]);
  const verlopenLijst = useToonMeer(verlopenDiversions, { doel: recordParam ? (d) => d.id === recordParam : undefined });
  const getoondeDiversions = useMemo(() => [...actueleDiversions, ...verlopenLijst.zichtbaar], [actueleDiversions, verlopenLijst.zichtbaar]);

  const handleOpenAdd = () => poort.via(openNieuw);
  // Annuleren sluit het paneel, ook op desktop (polish P2b, regel Jarno
  // 24-09); daarna kiest de voorselectie niet meteen weer het eerste item,
  // anders was sluiten op desktop onmogelijk. Elke nieuwe keuze heft dat op.
  const [handDicht, setHandDicht] = useState(false);
  const openNieuw = () => {
    setHandDicht(false);
    setEditingId(null);
    setFormData({
      line: '',
      title: '',
      location: '',
      description: '',
      startDate: isoDate(new Date()),
    });
    setWachtrij([]);
    setLijnDraft('');
    veld.wis();
    setVulling((n) => n + 1);
    setPaneelOpen(true);
    // Het lege formulier hoort bij geen record: anders zou een refetch de
    // URL-keuze hieronder opnieuw openen en het nieuwe formulier kapen.
    zetRecordParam(null);
  };

  const handleOpenEdit = (div: Diversion) => {
    setHandDicht(false);
    setEditingId(div.id);
    setFormData({
      line: div.line,
      location: div.location ?? '',
      title: div.title,
      description: div.description,
      startDate: div.startDate,
      endDate: div.endDate,
    });
    setWachtrij([]);
    setLijnDraft('');
    veld.wis();
    setVulling((n) => n + 1);
    setPaneelOpen(true);
  };

  const sluitPaneel = () => { setPaneelOpen(false); zetRecordParam(null); };

  // Klik in de lijst: formulier openen én de keuze in de URL zetten.
  const kiesOmleiding = (div: Diversion) => { poort.via(() => { handleOpenEdit(div); zetRecordParam(div.id); }); };

  // Desktop: de eerste omleiding staat standaard open in het paneel; na
  // verwijderen schuift de keuze door naar de buur, of sluit het paneel als
  // de lijst leeg is. Het lege "nieuw"-formulier (paneel open zonder
  // editingId) wordt niet gekaapt.
  // Chip-invoer voor de lijnen: `formData.line` blijft de canonieke tekst,
  // de chips zijn er de weergave van; `lijnDraft` is wat nog niet bevestigd is.
  const lijnen = lijnenVan(formData.line);
  const voegLijnToe = (tekst: string) => {
    const nieuw = lijnenNaarTekst([...lijnen, ...lijnenVan(tekst)]);
    setFormData((f) => ({ ...f, line: nieuw }));
    setLijnDraft('');
    // De sleutel weghalen, niet op undefined zetten: `fouten` is een
    // Record<string, string> en een lege waarde is geen fouttekst.
    veld.wisVeld('line');
  };
  const verwijderLijn = (l: string) => {
    setFormData((f) => ({ ...f, line: lijnenNaarTekst(lijnen.filter((x) => x !== l)) }));
  };

  const inline = useStandaardKeuze({
    items: getoondeDiversions,
    sleutelVan: (d) => d.id,
    gekozen: paneelOpen ? editingId : null,
    actief: !(paneelOpen && editingId === null) && !handDicht,
    kies: handleOpenEdit,
    wis: sluitPaneel,
    vuil,
  });

  const bewerkte = editingId ? diversions.find((d) => d.id === editingId) ?? null : null;

  // URL → paneel (deeplink, refresh, melding): alleen als de URL iets anders
  // zegt dan wat al open staat; een onbekend id doet niets (lijst zonder
  // selectie, desktop kiest dan gewoon het eerste item). Een refetch terwijl
  // hetzelfde record open staat raakt het formulier niet aan. Bewust ná
  // useStandaardKeuze: beide effecten draaien in dezelfde commit en de
  // laatste schrijver wint, anders kaapte de desktop-voorselectie de link.
  useEffect(() => {
    if (!recordParam || (paneelOpen && editingId === recordParam)) return;
    const div = diversions.find((d) => d.id === recordParam);
    // Vuil formulier: eerst vragen; "Verder bewerken" zet de URL terug op
    // wat er open staat.
    if (div) poort.via(() => handleOpenEdit(div), () => zetRecordParam(paneelOpen ? editingId : null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordParam, diversions]);

  // Annuleren = het paneel sluiten, op elke breedte (polish P2b, regel Jarno
  // 24-09); met onbewaarde invoer vraagt de poort eerst (SluitKnop).
  const annuleer = () => {
    setHandDicht(true);
    sluitPaneel();
  };

  const handleSubmit = async () => {
    if (bezig || isUploading) return;
    setBezig(true);
    try {
      await verstuur();
    } finally {
      setBezig(false);
    }
  };

  const verstuur = async () => {
    // UUID i.p.v. Date.now() zodat de Storage-sleutel (<id>-<slot>.pdf) niet
    // te raden is voor wie het URL-patroon kent.
    const generateId = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
      ? crypto.randomUUID()
      : `d-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const targetId = editingId || generateId();

    // Gedeeld contract (shared/schemas/diversion.ts): fouten bij het veld,
    // en geen PDF naar Storage voor een omleiding die afketst.
    const huidige = editingId ? diversions.find((d) => d.id === editingId) : undefined;
    // Geen lijn is alle lijnen, zoals de uitleg bij het veld zegt: invullen voor de controle, want het contract
    // wil een lijn. Wat nog in het vak staat gaat mee, anders werd een getypte 883 hier "alle lijnen" (30-12).
    const line = (lijnDraft.trim() ? lijnenNaarTekst([...lijnen, ...lijnenVan(lijnDraft)]) : formData.line) || ALLE_LIJNEN;
    const invoer = { ...formData, line };
    if (!veld.controleer(diversionSchema, { ...huidige, ...invoer, id: targetId })) return;

    if (editingId) {
      const bestaande = diversions.find((d) => d.id === editingId);
      // Bijlagen gaan niet mee: de server houdt wat er in Storage hangt.
      const bijgewerkt = { ...bestaande, ...invoer, location: formData.location?.trim() || undefined, id: editingId } as Diversion;
      if (onSaveDiversion) {
        // Per record: het paneel blijft open als het misging (409 → de lijst
        // is ververst; de gebruiker ziet de nieuwe staat en kan opnieuw).
        if (!(await onSaveDiversion(bijgewerkt, veld.zet))) return;
      } else {
        onSave(diversions.map((d) => (d.id === editingId ? bijgewerkt : d)));
      }
      // Desktop blijft op het opgeslagen item staan (vers formulier).
      if (inline) return handleOpenEdit(bijgewerkt);
    } else {
      const diversionToAdd: Diversion = {
        id: targetId,
        line,
        location: formData.location?.trim() || undefined,
        title: formData.title || '',
        description: formData.description || '',
        startDate: formData.startDate || '',
        endDate: formData.endDate,
      };
      if (onCreateDiversion) {
        if (!(await onCreateDiversion(diversionToAdd, veld.zet))) return;
      } else {
        onSave([...diversions, diversionToAdd]);
      }
      // De omleiding staat er; nu pas de wachtende PDF's, naar de slots 1, 2, …
      // Een mislukte upload meldt zichzelf; de omleiding blijft staan en de
      // planner kan de PDF in het bewerkpaneel opnieuw proberen.
      if (wachtrij.length > 0) {
        setIsUploading(true);
        try {
          if ((await uploadWachtrij(targetId, wachtrij)) > 0) onHerlaad?.();
        } finally {
          setIsUploading(false);
          setWachtrij([]);
        }
      }
      // Desktop opent meteen de nieuwe omleiding in het paneel.
      if (inline) return handleOpenEdit(diversionToAdd);
    }

    sluitPaneel();
  };

  // Geen bevestigingsmodal: meteen verwijderen, de datalaag toont 6 s een
  // toast met "Ongedaan maken" (idee 1 Jarno, 03-09).
  const handleDelete = async (id: string) => {
    // Wie de open omleiding verwijdert, gooit de invoer bewust weg: anders
    // hield de dirty-bewaking de keuze op het verwijderde record vast.
    if (paneelOpen && editingId === id) markeerSchoon();
    if (onDeleteDiversion) {
      if (!(await onDeleteDiversion(id))) return;
    } else {
      onSave(diversions.filter((d) => d.id !== id));
    }
    // De URL mag niet op een verwijderd record blijven wijzen.
    if (recordParam === id) zetRecordParam(null);
    // Stond het item open, dan regelt useStandaardKeuze de rest: desktop
    // schuift door naar de buur, en zonder buur (of op mobiel) sluit het
    // paneel — het formulier mag niet op een verwijderd record blijven
    // staan. Komt het item terug via "Ongedaan maken", dan staat het op
    // desktop meteen weer open.
  };

  return {
    sortedDiversions, actueleDiversions, verlopenLijst, getoondeDiversions,
    paneelOpen, editingId, bewerkte, sluitPaneel, annuleer, handleOpenAdd, kiesOmleiding, vuil, poort,
    historyDiversion, setHistoryDiversion, mailDiversion, setMailDiversion,
    formData, setFormData, veld, fouten, lijnen, lijnDraft, setLijnDraft, voegLijnToe, verwijderLijn, wachtrij, setWachtrij,
    bezig, isUploading, handleSubmit, handleDelete,
  };
}

/** Wat de hook teruggeeft; het scherm geeft het in één keer door aan het paneel. */
export type OmleidingenBeheer = ReturnType<typeof useOmleidingenBeheer>;
