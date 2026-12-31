import { Suspense, useEffect, useState, type ComponentProps } from 'react';
import type { LoginView } from '../views/LoginView';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { Button } from '../components/primitives';
import { herlaadVlag, lazyWithRetry } from '../lib/lazyRetry';
import { pingBereik } from '../lib/useOnline';
import { heeftOpgeslagenSessie } from './AppSkeleton';
import { CarbonScherm, SessieLaden } from './PreAppScreens';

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
let inHerstel = false;

let geladen: typeof LoginView | null = null;
const haal = async () => {
  const { LoginView } = await import('../views/LoginView');
  geladen = LoginView;
  vlag.wis();
  return { default: LoginView };
};

/** Het stuk alvast ophalen, zonder erop te wachten. Bewust zonder vangnet:
 *  een mislukking mag niets herladen, midden in een afmelding. */
export const haalAanmeldscherm = (): void => {
  if (!geladen) haal().catch(() => {});
};

// Zonder bewaarde sessie of met een herstellink is het zeker nodig: meteen,
// naast de rest van de start. index.html vroeg het bestand dan al op.
if (!heeftOpgeslagenSessie() || window.location.hash.includes('type=recovery')) haalAanmeldscherm();

const LuieLogin = lazyWithRetry(haal, () => geladen, { eigenVlag: vlag, magHerladen: () => !inHerstel });

const KIJK_ELKE_MS = 5000;

function AanmeldenMislukt({ opnieuw }: { opnieuw: () => void }) {
  useEffect(() => {
    // Vanzelf opnieuw zodra de server weer antwoordt. Antwoordt hij al en is
    // er al voor herladen, dan ontbreekt het stuk echt: dan alleen de knop,
    // anders blijft dit scherm zichzelf herhalen.
    let wacht = !geladen && !inHerstel && !vlag.staat();
    let weg = false;
    const kijk = () => void pingBereik().then((bereik) => {
      if (weg) return;
      if (!bereik) wacht = true;
      else if (wacht) opnieuw();
    });
    kijk();
    const tik = window.setInterval(kijk, KIJK_ELKE_MS);
    return () => {
      weg = true;
      window.clearInterval(tik);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <CarbonScherm className="gap-6 p-6 text-center">
      <div role="alert" className="max-w-sm">
        <h1 className="text-section-title text-white">Het aanmeldscherm kon niet laden</h1>
        <p className="mt-2 text-sm font-medium leading-6 text-slate-300">
          Kijk je internetverbinding na. Is er weer verbinding, dan komt het scherm vanzelf.
        </p>
      </div>
      {/* Na een klik mag de pagina wel nog eens herladen: de vlag remt alleen wat vanzelf gaat. */}
      <Button variant="primary" onClick={() => { vlag.wis(); opnieuw(); }}>Opnieuw proberen</Button>
    </CarbonScherm>
  );
}

export function AanmeldScherm(props: ComponentProps<typeof LoginView>) {
  const { recoveryMode = false } = props;
  const [poging, setPoging] = useState(0);
  useEffect(() => { inHerstel = recoveryMode; }, [recoveryMode]);
  return (
    <ErrorBoundary key={poging} fallback={<AanmeldenMislukt opnieuw={() => setPoging((p) => p + 1)} />}>
      <Suspense fallback={<SessieLaden />}>
        <LuieLogin {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}
