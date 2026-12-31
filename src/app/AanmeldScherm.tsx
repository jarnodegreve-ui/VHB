import { Suspense, useEffect, useRef, useState, type ComponentProps } from 'react';
import type { LoginView } from '../views/LoginView';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { Button } from '../components/primitives';
import { herlaadVlag, lazyWithRetry } from '../lib/lazyRetry';
import { startRustigePoll } from '../lib/rustigePoll';
import { cn } from '../lib/ui';
import { pingBereik } from '../lib/useOnline';
import { heeftOpgeslagenSessie } from './AppSkeleton';
import { CarbonScherm, HERSTEL_VERNIEUWEN, LaadScherm } from './PreAppScreens';

/**
 * Het aanmeldscherm (`LoginView`) als eigen stuk, buiten de startbundel
 * (31-12-2026): bijna iedereen die het portaal opent, is al aangemeld. Eén
 * component voor het gewone aanmelden en voor het wachtwoordherstel: zo houdt
 * React na een herstel hetzelfde scherm, met de bevestiging erop.
 *
 * Dit scherm moet er altijd kunnen komen, ook op een oud tabblad na een
 * uitrol en zonder bereik. Daarom, bovenop `lazyWithRetry`:
 *  - een eigen herlaadvlag: herlaadde een ander scherm in dit tabblad al, dan
 *    mag het hier nog één keer. De uitleg na een afmelding staat in
 *    sessionStorage tot het scherm er echt staat, en overleeft die herlaad;
 *  - geen herlaad tijdens een wachtwoordherstel: supabase-js haalde de link
 *    al uit het adres, dus na een herlaad opent de app in plaats van het
 *    herstelscherm;
 *  - een eigen foutscherm in plaats van het algemene.
 */
const vlag = herlaadVlag('vhb-aanmeld-reload');
/** Kwam het foutscherm er na een klik op zijn knop, dan hoort de focus daar
 *  weer te staan. Bewaard, want na die klik kan de pagina herladen. */
const klik = herlaadVlag('vhb-aanmeld-klik');
let inHerstel = false;

let geladen: typeof LoginView | null = null;
const haal = async () => {
  const { LoginView } = await import('../views/LoginView');
  geladen = LoginView;
  vlag.wis();
  klik.wis();
  return { default: LoginView };
};

/** Het stuk alvast ophalen, zonder erop te wachten. Bewust zonder vangnet:
 *  een mislukking mag niets herladen, midden in een afmelding. */
export const haalAanmeldscherm = (): void => {
  if (!geladen) haal().catch(() => {});
};

// Zonder bewaarde sessie of met een herstellink is het zeker nodig: meteen,
// naast de rest van de start. Zonder sessie vroeg index.html het bestand al op;
// bij een herstellink bewust niet (uitleg daar).
if (!heeftOpgeslagenSessie() || window.location.hash.includes('type=recovery')) haalAanmeldscherm();

const LuieLogin = lazyWithRetry(haal, () => geladen, { eigenVlag: vlag, magHerladen: () => !inHerstel });

const KIJK_ELKE_MS = 5000;

/** Wat er te doen valt. `bereik` is null tot de server gevraagd is. */
function uitleg(bereik: boolean | null, herstel: boolean): string {
  if (bereik === null) return '';
  const eerst = bereik ? 'Probeer het opnieuw met de knop hieronder.' : 'Zodra er weer verbinding is, komt het scherm vanzelf.';
  return herstel ? `${eerst} ${HERSTEL_VERNIEUWEN}` : eerst;
}

function AanmeldenMislukt({ opnieuw, herstel }: { opnieuw: () => void; herstel: boolean }) {
  const [bereik, setBereik] = useState<boolean | null>(null);
  const knop = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!klik.staat()) return;
    klik.wis();
    // Zonder opslag telt een vlag altijd als gezet: dan geen focus.
    if (!klik.staat()) knop.current?.focus();
  }, []);
  useEffect(() => {
    // Vanzelf opnieuw zodra de server weer antwoordt. Antwoordt hij al en is
    // er al voor herladen, dan ontbreekt het stuk echt: dan alleen de knop,
    // anders blijft dit scherm zichzelf herhalen.
    let wacht = !geladen && !inHerstel && !vlag.staat();
    let weg = false;
    const stop = startRustigePoll(() => {
      // De poll vraagt de eerste keer altijd, ook in een verborgen tabblad.
      if (document.visibilityState !== 'visible') return;
      void pingBereik().then((ok) => {
        if (weg) return;
        setBereik(ok);
        if (!ok) wacht = true;
        else if (wacht) opnieuw();
        else stop(); // het antwoord verandert niets meer: nu telt alleen de knop
      });
    }, { intervalMs: KIJK_ELKE_MS, focusMinMs: KIJK_ELKE_MS });
    return () => {
      weg = true;
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <CarbonScherm className="gap-6 p-6 text-center">
      <div role="alert" className="max-w-sm">
        <h1 className="text-section-title text-white">Het aanmeldscherm kon niet laden</h1>
        {/* Vaste hoogte: de knop verspringt niet als de uitleg komt. */}
        <p className={cn('mt-2 text-sm font-medium leading-6 text-slate-300', herstel ? 'min-h-18' : 'min-h-12')}>{uitleg(bereik, herstel)}</p>
      </div>
      {/* Na een klik mag de pagina wel nog eens herladen: de vlag remt alleen wat vanzelf gaat. */}
      <Button ref={knop} variant="primary" onClick={() => { vlag.wis(); klik.zet(); opnieuw(); }}>Opnieuw proberen</Button>
    </CarbonScherm>
  );
}

export function AanmeldScherm(props: ComponentProps<typeof LoginView>) {
  const { recoveryMode = false } = props;
  const [poging, setPoging] = useState(0);
  useEffect(() => { inHerstel = recoveryMode; }, [recoveryMode]);
  return (
    <ErrorBoundary key={poging} fallback={<AanmeldenMislukt herstel={recoveryMode} opnieuw={() => setPoging((p) => p + 1)} />}>
      <Suspense fallback={<LaadScherm herstel={recoveryMode} />}>
        <LuieLogin {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}
