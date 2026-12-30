import { useLayoutEffect, useRef, type FocusEvent, type RefObject } from 'react';

/**
 * Getypte tekst in een datum- of maandveld die nog niet doorgegeven is (punt
 * 150, 30-12). Het veld, zijn knop en de kalender (in een portal) zijn samen
 * één geheel: zolang de focus daarbinnen blijft, gebeurt er niets. Verlaat
 * iemand het geheel, of gaat de kalender dicht zonder keuze, dan telt de tekst
 * zoals bij een gewone blur (`bevestig`). Vroeger bevestigde de blur naar de
 * knop of de kalender bewust niet, en daarna niemand meer: het veld toonde de
 * nieuwe datum en het formulier bewaarde de oude.
 *
 * `getypt` staat op true zodra iemand typt en weer op false zodra de tekst
 * bevestigd of vervangen is (een keuze, Wissen, een waarde van buiten). Zo
 * geeft het veld nooit twee keer door, en krijgt wie er alleen met Tab langs
 * loopt geen fout over een oude waarde.
 */
export function useGetypt(open: boolean, bevestig: () => void, veldRef: RefObject<HTMLElement | null>, dialoogRef: RefObject<HTMLElement | null>) {
  const getypt = useRef(false);

  // Kalender dicht, langs welke weg ook (Escape, de knop, een klik ernaast,
  // de terugknop): in de commit zelf, dus vóór de klik op Opslaan die hem
  // sloot, en ook als er nooit een blur komt omdat de kalender met de focus
  // erin verdwijnt. Kwam de focus terug in het tekstveld, dan typt iemand
  // gewoon verder en is het verlaten van dat veld het moment.
  useLayoutEffect(() => {
    if (!open && getypt.current && document.activeElement !== veldRef.current) bevestig();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /** Voor de buitenste div; React laat ook de blur uit de portal hier aankomen. */
  const bijVerlaten = (e: FocusEvent<HTMLElement>) => {
    const naar = e.relatedTarget;
    if (e.currentTarget.contains(naar) || dialoogRef.current?.contains(naar)) return;
    if (getypt.current || e.target === veldRef.current) bevestig();
  };

  return { getypt, bijVerlaten };
}
