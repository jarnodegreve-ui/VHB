/** Klassen van een tikbare keuzekaart in de ruilaanvraag (stap 1, 2 en 3):
 *  gekozen = neutraal (gedempt vlak + sterke hairline), geen goud. Los van het
 *  scherm, zodat elke keuzekaart dezelfde versie gebruikt. */
export const cnCard = (selected: boolean) =>
  `ios-pressable w-full flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left transition-colors ${selected ? 'border-hairline-strong bg-surface-muted' : 'border-hairline bg-surface-white hover:bg-surface-soft-hover'}`;
