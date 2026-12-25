import { useState } from 'react';
import type { useRecordLink } from '../../app/useRecordLink';
import { useVeldfouten, useVuil } from '../../lib/formulier';
import { isValidBusvakTime, normalizeTimeString } from '../../lib/shiftTime';
import type { Service } from '../../types';
import { tijdFout, valideerVarianten, variantenNaarFormulier, type VariantFormulier } from './dienstVarianten';

const LEEG_FORMULIER = {
  serviceNumber: '', startTime: '', endTime: '',
  startTime2: '', endTime2: '', startTime3: '', endTime3: '',
  loopnr: '', loopnr2: '', loopnr3: '',
  /** Afwijkingen per dagtype (10-10), in formuliervorm. */
  varianten: [] as VariantFormulier[],
};
export type DienstFormulierData = typeof LEEG_FORMULIER;

const formulierVan = (s: Service): DienstFormulierData => ({
  serviceNumber: s.serviceNumber,
  startTime: s.startTime,
  endTime: s.endTime,
  startTime2: s.startTime2 || '',
  endTime2: s.endTime2 || '',
  startTime3: s.startTime3 || '',
  endTime3: s.endTime3 || '',
  loopnr: s.loopnr || '',
  loopnr2: s.loopnr2 || '',
  loopnr3: s.loopnr3 || '',
  varianten: variantenNaarFormulier(s.varianten),
});

/**
 * Het formulier van één dienst in het detailpaneel: welke dienst openstaat (uit de URL
 * of een nieuwe), de invoer, de fouten per veld en het bewaren. `opslaan` bewaart in de
 * versie die het scherm toont.
 */
export function useDienstFormulier({ services, link, opslaan }: {
  services: Service[];
  link: ReturnType<typeof useRecordLink<Service>>;
  opslaan: (lijst: Service[]) => Promise<boolean | void>;
}) {
  const [nieuw, setNieuw] = useState(false);
  const bewerkte = link.staat === 'gevonden' ? link.record : null;
  const paneelOpen = nieuw || bewerkte !== null;

  // Het formulier volgt wat er open staat. Bijgewerkt tijdens de render (niet
  // in een effect), zodat de momentopname van useVuil meteen de gevulde
  // waarden neemt, ook bij een recordlink van buiten of een refresh.
  const gewenst = nieuw ? 'nieuw' : bewerkte?.id ?? null;
  const [formVoor, setFormVoor] = useState<string | null>(null);
  const [formData, setFormData] = useState<DienstFormulierData>(LEEG_FORMULIER);
  if (gewenst !== null && gewenst !== formVoor) {
    setFormVoor(gewenst);
    setFormData(bewerkte && !nieuw ? formulierVan(bewerkte) : LEEG_FORMULIER);
  }
  const fouten = useVeldfouten();
  const { vuil } = useVuil(formData, paneelOpen, formVoor);

  const [isSaving, setIsSaving] = useState(false);

  const openDienst = (s: Service) => { fouten.wis(); setNieuw(false); link.open(s.id); };
  const openNieuw = () => { fouten.wis(); setFormVoor(null); setNieuw(true); link.sluit(); };
  const sluitPaneel = () => { setNieuw(false); setFormVoor(null); link.sluit(); };

  const handleSubmit = async () => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      // Busvak-validatie + normalisatie ("6:00" → "06:00"): een tekstveld
      // aanvaardt 24:00+, dus de regels (uur ≤ 47, min ≤ 59) hier. Het paneel
      // sluit pas ná een geslaagde save; bij een 409 of serverfout blijft de
      // invoer staan.
      const timeFields = ['startTime', 'endTime', 'startTime2', 'endTime2', 'startTime3', 'endTime3'] as const;
      const cleaned: DienstFormulierData = { ...formData };
      for (const f of timeFields) {
        const raw = String(cleaned[f] ?? '').trim();
        if (!raw) { cleaned[f] = ''; continue; }
        // Eerst normaliseren ("0630" → "06:30", het iPhone-cijferklavier heeft
        // geen dubbelpunt; controle-ronde 10-10, punt 1), dan pas toetsen.
        const tijd = normalizeTimeString(raw);
        if (!isValidBusvakTime(tijd)) {
          fouten.zet({ [f]: tijdFout(raw) });
          return;
        }
        cleaned[f] = tijd;
      }
      // De afwijkingen per dagtype (10-10): zelfde tijdregels, elke fout bij
      // haar veld; opgeslagen als volledige set per afwijking, leeg = geen.
      const controle = valideerVarianten(cleaned.varianten);
      if (!controle.ok) { fouten.zet(controle.fouten); return; }
      fouten.wis();
      const { varianten: _formulier, ...velden } = cleaned;
      const record = { ...velden, varianten: controle.varianten };
      const next = bewerkte && !nieuw
        ? services.map((s) => (s.id === bewerkte.id ? { ...s, ...record } : s))
        : [...services, { id: Date.now().toString(), ...record }];
      const ok = await opslaan(next);
      if (ok === false) return;
      sluitPaneel();
    } finally {
      setIsSaving(false);
    }
  };

  return { nieuw, bewerkte, paneelOpen, formData, setFormData, fouten, vuil, isSaving, openDienst, openNieuw, sluitPaneel, handleSubmit };
}
