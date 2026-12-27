import { useEffect, useState } from 'react';
import { metRetry } from '../../lib/lazyRetry';
import { isOnlineNu } from '../../lib/useOnline';
import { notify } from '../../lib/ui';
import { Card } from '../Card';
import { Skeleton } from '../Skeleton';
import { Foutkaart } from '../ui';
import type { InstellenActies, InstellenStaat } from './InstellenPaneel';
import type { useAllesToewijzen } from './useAllesToewijzen';

// Het paneel Instellen is een eigen chunk (14-12): zo zit het niet in de
// warmup van de staf. Het scherm haalt het op zodra het zelf openstaat
// (`laadInstellenPaneel` in een effect); is de module er, dan staat het
// paneel er bij de klik zelf, zonder skelet. Het venster voor een hele dag
// zit in dezelfde chunk (27-12), om dezelfde reden.
let geladenPaneel: typeof import('./InstellenPaneel') | null = null;
/** Staat er zodra het vangnet voor dit paneel herlaadde, en gaat weg als het
 *  paneel binnen is. De vlag van het vangnet zelf volstaat hier niet: elke
 *  geslaagde import wist die, dus ook dit scherm na de herlaad, en dan zou
 *  elke klik op Instellen opnieuw herladen zolang de chunk wegblijft. */
const PANEEL_HERLADEN = 'vhb-dekking-paneel-herladen';
export const laadInstellenPaneel = () =>
  import('./InstellenPaneel').then((m) => {
    geladenPaneel = m;
    try { sessionStorage.removeItem(PANEEL_HERLADEN); } catch { /* geen opslag: niets te wissen */ }
    return m;
  });
/** Mag het vangnet herladen? Alleen met bereik (zonder bereik neemt een
 *  herlaad de hele app weg: de shell-cache gaat eerst weg) en hoogstens één
 *  keer zolang het paneel niet binnen is. Zonder werkende opslag nooit, want
 *  dan is er geen rem. */
function magPaneelHerladen(): boolean {
  if (!isOnlineNu()) return false;
  try {
    if (sessionStorage.getItem(PANEEL_HERLADEN) !== null) return false;
    sessionStorage.setItem(PANEEL_HERLADEN, '1');
    return true;
  } catch {
    return false;
  }
}
// Ophalen na een klik, met het vangnet van de luie schermen: één stille
// herkansing, en zit deze shell op een oudere versie waarvan de chunk niet
// meer bestaat, dan de verse shell en herladen. Mag dat niet of hielp het
// niet, dan toont de plaats van het paneel haar eigen foutkaart.
const haalInstellenPaneel = metRetry(laadInstellenPaneel, { magHerladen: magPaneelHerladen });

/** Wat er staat zolang het paneel nog onderweg is. Lager dan het paneel zelf
 *  (de kop met Opslaan ontbreekt): het skelet staat er alleen als iemand op
 *  Instellen tikt vóór de chunk binnen is. */
const instellenSkelet = (
  <Card padding="md" aria-busy="true">
    <div className="space-y-2.5">
      <Skeleton className="h-9 w-full" rounded="2xl" />
      <Skeleton className="h-9 w-4/5" rounded="2xl" />
      <Skeleton className="h-9 w-3/5" rounded="2xl" />
    </div>
  </Card>
);

/**
 * De plaats van het paneel: het paneel zelf zodra de module er is, het skelet
 * zolang ze onderweg is, en een foutkaart als ze niet binnenkomt. Bewust geen
 * React.lazy: die onthoudt een mislukte import voor altijd, terwijl hier
 * "Opnieuw proberen" en elke nieuwe opening een verse poging doen. Chromium
 * vraagt de chunk bij zo'n poging opnieuw op. De WebKit van Playwright doet
 * dat niet meer zodra de modulepreload-link van Vite voor die chunk mislukte,
 * ook niet na een herlaad (gemeten 14-12; echte Safari is niet nagekeken):
 * daar blijft de foutkaart staan. De rest van het scherm blijft staan; een
 * fout in het paneel zelf valt zoals vroeger op de foutgrens van het scherm.
 */
export function InstellenPlek({ staat, acties, online }: { staat: InstellenStaat; acties: InstellenActies; online: boolean }) {
  const [fout, setFout] = useState(false);
  const [, herteken] = useState(0);
  const haal = () => haalInstellenPaneel().then(
    () => { setFout(false); herteken((n) => n + 1); },
    () => setFout(true),
  );
  useEffect(() => { if (!geladenPaneel) void haal(); }, []);
  const Paneel = geladenPaneel?.InstellenPaneel;
  if (Paneel) return <Paneel staat={staat} acties={acties} />;
  if (!fout) return instellenSkelet;
  return (
    <Card padding="md">
      <Foutkaart compact titel="Dit kon niet laden" boodschap="De dekkingsinstellingen konden niet laden." offline={!online} onOpnieuw={haal} />
    </Card>
  );
}

/**
 * De plaats van het venster voor een hele dag. Is het nog onderweg als iemand
 * erop tikt, dan verschijnt het zodra het binnen is; komt het niet binnen, dan
 * zegt een melding dat en doet een nieuwe tik een verse poging.
 */
export function AllesToewijzenPlek(props: ReturnType<typeof useAllesToewijzen>) {
  const { batch, setBatch } = props;
  const [, herteken] = useState(0);
  useEffect(() => {
    if (!batch || geladenPaneel) return;
    let voorbij = false;
    haalInstellenPaneel().then(
      () => herteken((n) => n + 1),
      () => { if (!voorbij) { setBatch(null); notify('Dit venster kon niet laden. Probeer het opnieuw.', 'error'); } },
    );
    return () => { voorbij = true; };
  }, [batch, setBatch]);
  const Venster = geladenPaneel?.AllesToewijzenVenster;
  return Venster ? <Venster {...props} /> : null;
}
