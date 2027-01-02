import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../../lib/api';
import { notify } from '../../lib/ui';
import { meldSchrijffout } from '../../lib/fouten';
import type { MonthCell } from '../../lib/monthPlanning';
import { addDaysIso, noteKey, type Chauffeur, type GekozenCel } from '../../lib/maandplanning';

/**
 * Het celdetail van de Maandplanning: de geopende cel en de dienstnotities
 * van de zichtbare maand (laden, concept, opslaan of verwijderen). Verplaatst
 * uit CapacityView.tsx op 09-10 (stap 3 van de splitsing), byte voor byte
 * dezelfde toestand en schrijfactie; het gedrag ligt vast in
 * useCelDetail.test.tsx. De dienstwissel op dezelfde cel staat in
 * useDienstwissel.ts en krijgt `selected` en `sluit` van hier.
 */
export function useCelDetail({ monthFrom, monthTo }: { monthFrom: string; monthTo: string }) {
  const [selected, setSelected] = useState<GekozenCel | null>(null);

  // Dienstnotities voor de zichtbare maand. Chauffeurs krijgen server-side
  // alleen hun eigen notities; planners alles.
  const [notes, setNotes] = useState<Map<string, string>>(new Map());
  // Voor welke maand de notities binnen zijn (geslaagd of niet, zoals
  // vroeger). Tot dan opent de view geen cel voor de staf: een leeg concept
  // zou een bestaande notitie overschrijven of wissen (tegenlezing 23-11).
  // Een laat antwoord van een vorige maand raakt niets meer.
  const [notesVoor, setNotesVoor] = useState<string | null>(null);
  // Mislukte het laden, dan zegt het bord dat, en staat het notitieveld uit:
  // een nieuwe notitie zou een bestaande ongezien vervangen.
  const [notesFout, setNotesFout] = useState(false);
  const laatsteMaand = useRef(monthFrom);
  const loadNotes = async () => {
    const maand = monthFrom;
    laatsteMaand.current = maand;
    // Tot het antwoord er is opent er geen cel, ook bij opnieuw proberen.
    setNotesVoor(null);
    let fout = true;
    try {
      // Twee weken extra aan elke kant: het raster loopt over de maandwissel heen.
      const data = await (await apiFetch(`/api/planning-notes?from=${addDaysIso(monthFrom, -14)}&to=${addDaysIso(monthTo, 14)}`)).json();
      if (laatsteMaand.current !== maand) return;
      // Alles wat geen lijst is (ook een fout van de server) gooit hier.
      setNotes(new Map(data.map((n: any) => [noteKey(String(n.driverId), n.date), String(n.note)])));
      fout = false;
    } catch { /* het bord zegt het */ } finally {
      if (laatsteMaand.current === maand) { setNotesFout(fout); setNotesVoor(maand); }
    }
  };
  useEffect(() => { void loadNotes(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [monthFrom]);

  const [noteDraft, setNoteDraft] = useState('');
  // Staat er iets anders in het veld dan bewaard is? Voor de vraag bij het
  // sluiten én voor de knop. De server knipt spaties vooraan en achteraan weg.
  const notitieGewijzigd = !!selected && noteDraft.trim() !== (notes.get(noteKey(selected.driverId, selected.iso)) ?? '').trim();
  const [isSavingNote, setIsSavingNote] = useState(false);
  const saveNote = async () => {
    if (!selected || isSavingNote) return;
    setIsSavingNote(true);
    try {
      const res = await apiFetch('/api/planning-notes', {
        method: 'PUT',
        body: JSON.stringify({ driverId: selected.driverId, date: selected.iso, note: noteDraft }),
      });
      const body = await res.json().catch(() => ({} as any));
      // PUT per chauffeur en dag: opnieuw proberen is veilig.
      if (!res.ok) { meldSchrijffout('Notitie opslaan', { status: res.status, message: body.error }, () => void saveNote()); return; }
      setNotes((cur) => {
        const next = new Map(cur);
        const trimmed = noteDraft.trim();
        if (trimmed) next.set(noteKey(selected.driverId, selected.iso), trimmed);
        else next.delete(noteKey(selected.driverId, selected.iso));
        return next;
      });
      notify(noteDraft.trim() ? 'Notitie opgeslagen, de chauffeur krijgt een melding.' : 'Notitie verwijderd.', 'success');
      setSelected(null);
    } catch (err) {
      meldSchrijffout('Notitie opslaan', err, () => void saveNote());
    } finally {
      setIsSavingNote(false);
    }
  };

  // Tik op een cel (desktopraster of daglijst): het detailvenster open, met
  // de bestaande notitie van die chauffeur en dag als concept.
  const open = (drv: Chauffeur, iso: string, cell: MonthCell) => {
    setSelected({ driverName: drv.name, driverId: String(drv.id), iso, cell });
    setNoteDraft(notes.get(noteKey(String(drv.id), iso)) ?? '');
  };
  const sluit = () => setSelected(null);

  return { selected, open, sluit, notes, notesGeladen: notesVoor === monthFrom, notesFout, herlaadNotes: loadNotes, noteDraft, setNoteDraft, notitieGewijzigd, isSavingNote, saveNote };
}

export type CelDetail = ReturnType<typeof useCelDetail>;
