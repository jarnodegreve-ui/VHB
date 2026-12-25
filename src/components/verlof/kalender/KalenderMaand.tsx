import { Button } from '../../primitives';
import { MaandNavigatie } from '../../MaandNavigatie';

export function KalenderMaand({
  monthName, year, goToPrev, goToNext, goToToday, isHuidigeMaand,
}: {
  monthName: string;
  year: number;
  goToPrev: () => void;
  goToNext: () => void;
  goToToday: () => void;
  isHuidigeMaand: boolean;
}) {
  return (
    // Gedeelde maandnavigatie (zelfde variant als Verlof, Looncontrole en
    // Openstaande diensten). Op de telefoon over de volle breedte: pijlen
    // aan de randen, maand in het midden (stond links met lege ruimte
    // rechts). "Vandaag" alleen buiten de huidige maand, zoals in Verlof.
    <MaandNavigatie
      label={`${monthName} ${year}`}
      labelClassName="min-w-36"
      onVorige={goToPrev}
      onVolgende={goToNext}
    >
      {!isHuidigeMaand && (
        <Button variant="secondary" size="sm" className="ml-1" onClick={goToToday}>
          Vandaag
        </Button>
      )}
    </MaandNavigatie>
  );
}
