import React, { useRef, useState } from 'react';
import { formatMaand } from '../../lib/format';
import { useMaandVeeg } from '../../lib/useMaandVeeg';

/**
 * De maand die Verlof toont en de dag die in de kalender gekozen is. Verplaatst uit LeaveManagementView.tsx, regel
 * voor regel dezelfde toestand. De kalender van het scherm en het raster in het aanvraagvenster bladeren samen door
 * deze ene maand: het scherm roept de hook aan en geeft het resultaat aan allebei door.
 */
export function useVerlofMaand() {
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [viewMonth, setViewMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  // De kalender bladert met richting en volgt de vinger, zoals het Rooster
  // (ronde 6, punt 4): `MaandWissel` om het raster, de veeg op touch en de
  // pijlen via `useMaandVeeg`. Elke maandwissel van dit scherm loopt langs de
  // hook (pijl, veeg of sprong), ook die van het aanvraagvenster: wie de maand
  // rechtstreeks zet, laat na een veeg de stille uitgang en de oude kant staan.
  const veeg = useMaandVeeg({
    onVorige: () => setViewMonth((d) => new Date(d.getFullYear(), d.getMonth() - 1, 1)),
    onVolgende: () => setViewMonth((d) => new Date(d.getFullYear(), d.getMonth() + 1, 1)),
  });
  const goToPrevMonth = veeg.vorige;
  const goToNextMonth = veeg.volgende;
  /** Een sprong naar een maand die niet de buur hoeft te zijn (Vandaag, typen
   *  in Van/Tot, PageUp/PageDown in het bereikraster): de kant volgt uit de
   *  vergelijking van de twee maanden, dezelfde maand doet niets. */
  const springNaarMaand = (doel: Date) => {
    const verschil = doel.getTime() - viewMonth.getTime();
    if (verschil === 0) return;
    veeg.sprong(verschil > 0 ? 1 : -1);
    setViewMonth(doel);
  };
  /** Naar een maand ('YYYY-MM'): het raster bladert mee met typen en met de pijltjes. */
  const naarMaand = (maand: string) => {
    const [j, m] = maand.split('-').map(Number);
    springNaarMaand(new Date(j, m - 1, 1));
  };
  const toonMaand = `${viewMonth.getFullYear()}-${String(viewMonth.getMonth() + 1).padStart(2, '0')}`;
  // Maand-swipe op touch (verbeterronde 01-09, nr. 3): veeg links/rechts over
  // de kalender i.p.v. de kleine pijltjes te raken. Duidelijk horizontaal
  // (>56 px en ~2× de verticale beweging) zodat gewoon scrollen niet bladert.
  // Alleen nog voor het bereikraster in het aanvraagvenster: een sleutelwissel
  // (MaandWissel) zou dat raster opnieuw monteren en cursor en focus wissen.
  // De kalender van het scherm zelf veegt via `veeg` hierboven.
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const swipeHandlers = {
    onTouchStart: (e: React.TouchEvent) => {
      const t = e.touches[0];
      swipeStart.current = t ? { x: t.clientX, y: t.clientY } : null;
    },
    onTouchEnd: (e: React.TouchEvent) => {
      const s = swipeStart.current;
      swipeStart.current = null;
      const t = e.changedTouches[0];
      if (!s || !t) return;
      const dx = t.clientX - s.x;
      const dy = t.clientY - s.y;
      if (Math.abs(dx) > 56 && Math.abs(dx) > 1.8 * Math.abs(dy)) {
        if (dx < 0) goToNextMonth(); else goToPrevMonth();
      }
    },
  };
  const goToCurrentMonth = () => {
    const now = new Date();
    springNaarMaand(new Date(now.getFullYear(), now.getMonth(), 1));
  };
  const monthName = formatMaand(toonMaand);

  return {
    selectedDate, setSelectedDate, viewMonth, toonMaand, monthName, veeg, naarMaand,
    goToPrevMonth, goToNextMonth, goToCurrentMonth, swipeHandlers,
  };
}

export type VerlofMaand = ReturnType<typeof useVerlofMaand>;
