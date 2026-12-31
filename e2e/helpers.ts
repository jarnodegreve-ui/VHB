import { expect, type Locator, type Page, type Request } from '@playwright/test';
import { ADMIN, CHAUFFEUR, USERS, seedPagina } from '../scripts/audit-fixtures.mjs';

/**
 * Dunne TS-laag over de gedeelde fixtures (scripts/audit-fixtures.mjs), voor
 * specs die een compleet ingelogd scherm nodig hebben (desktop, a11y). De
 * oudere flow-specs houden hun eigen, kleinere fixtures — die testen één
 * schrijfpad en willen precies weten wat er in de POST zit.
 */
export { ADMIN, CHAUFFEUR, USERS };

/** De WCAG-tags waarmee elke axe-run in de specs draait. */
export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/**
 * Tijdelijk uitgeschakelde axe-regels voor de vier tabelspecs (beheer-,
 * planning-, techniek-loon-tabellen en rapporten). a11y.spec en
 * dienstoverzicht-beheer draaien álle regels: hun schermen zijn in orde en
 * blijven zo de kanarie. Alleen als een hele regel op de bestaande schermen
 * niet houdbaar is; een enkel element liever uitsluiten met `exclude`.
 *
 * - `label-content-name-mismatch` (sinds @axe-core 4.14, 02-11-2026): de regel
 *   was jaren "experimental" en draait nu mee met wcag21a. Ze eist dat alle
 *   zichtbare tekst van een knop, ook aria-hidden tekst, als aaneengesloten
 *   woordreeks in de naam zit, zonder wat tussen haakjes staat. Opgelost in
 *   dezelfde ronde: badge-tellers (CountUp badge, CSS-inhoud), het accountmenu
 *   (initialen in de naam), de weekstrook van Vandaag (ma 2 vooraan) en de
 *   roostercel op desktop (naam uit de inhoud, geen ISO-datum meer). Blijft
 *   over voor een aparte toegankelijkheidsronde: de sorteerknoppen van
 *   tabellen (naam "Leeftijd (jaar)" verliest de haakjes), CelKnop ("Bus 26
 *   openen"), bewerkbare cellen ("2101 bewerken", "BV bewerken"), en drie
 *   knoppen in Activiteit, Toestellen en Looncontrole. Tot dan uit in die
 *   vier specs, anders staat elke PR rood op schermen die niet geraakt zijn.
 */
export const AXE_TIJDELIJK_UIT = ['label-content-name-mismatch'];

export type Fixture = Record<string, unknown>;
export type Extra = (pad: string, request: Request) => unknown;

/** Sessie + api-mocks; `extra` overschrijft één of meer collecties. */
export async function seed(page: Page, opties: { user: Fixture; view?: string; thema?: 'light' | 'dark'; extra?: Extra }) {
  await seedPagina(page, opties);
}

/**
 * Na elke overlay-flow (hotfix 24-09, polish P2a): geen dialoog meer open,
 * geen actieve scroll-lock (`body[data-scroll-locks]` leeg), geen inline
 * overflow op body of scroll-root, en de scroll-root schuift echt.
 */
export async function kanScrollen(page: Page) {
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('[data-scroll-root]');
    return {
      locks: document.body.dataset.scrollLocks ?? '',
      body: document.body.style.overflow,
      root: root?.style.overflow ?? 'geen root',
    };
  })).toEqual({ locks: '', body: '', root: '' });
  const schuift = await page.evaluate(async () => {
    const root = document.querySelector<HTMLElement>('[data-scroll-root]')!;
    const extra = document.createElement('div');
    extra.style.height = '3000px';
    root.appendChild(extra);
    root.scrollTop = 0;
    root.scrollBy(0, 400);
    await new Promise((r) => setTimeout(r, 50));
    const ok = root.scrollTop > 0;
    extra.remove();
    return ok;
  });
  expect(schuift, 'de scroll-root schuift weer').toBe(true);
}

/** Het id van de laag waarvan de stap bovenaan de browserhistoriek staat (null = een pagina). */
export const bovensteLaag = (page: Page): Promise<string | null> => page.evaluate(() => window.history.state?.vhbOverlay ?? null);

/** De bovenste history-entry is weer een pagina, geen (verweesde) overlay-entry. */
export const historiekOpgeruimd = (page: Page) => expect.poll(() => bovensteLaag(page)).toBeNull();

/**
 * De stap van een gesloten vraag of viewer is weg: bovenaan staat weer wat er
 * stond voor ze openging (`laag` komt van `bovensteLaag`).
 *
 * Nodig vóór een tweede `page.goBack()`. Het portaal ruimt die stap zelf op, even
 * na het sluiten (src/lib/lagen.ts). Playwright leest in Chromium eerst waar het
 * in de historiek staat en gaat dan naar het vaste nummer daaronder: ruimt het
 * portaal daartussen op, dan is dat de plek waar het al staat en gebeurt er
 * niets. Een echte terugknop zet één stap terug vanaf waar hij staat, en die
 * vangt het portaal wel op, ook als hij tegelijk met het sluiten komt: zie
 * "Terug op het moment zelf" in e2e/document-viewer.spec.ts.
 */
export const stapOpgeruimd = (page: Page, laag: string | null) => expect.poll(() => bovensteLaag(page), 'de stap van de gesloten laag is opgeruimd').toBe(laag);

/**
 * Wacht tot niets tussen `doel` en de scroll-root nog afknipt: de uitklap
 * waarin het staat is klaar met openen. Een `Uitklap` houdt `overflow: hidden`
 * alleen zolang hij beweegt (src/components/Uitklap.tsx).
 *
 * Nodig vóór een klik op iets in een uitklap die net openging. Playwright
 * brengt zijn doel in beeld door élke schuivende voorouder te verschuiven, ook
 * dat afgeknipte vak: de inhoud schuift daarin omhoog, de knop staat even op
 * een plek waar hij bij een gebruiker nooit staat, en bij het volgende beeld
 * van de beweging zakt hij weer. Muis-neer valt dan op de knop, muis-op op de
 * rij erboven, en de browser geeft de klik aan hun gezamenlijke ouder: de
 * knop doet niets (gemeten 20-11 met het logboek van de invoer: knop van
 * y 572 naar 663 in 18 ms; twee keer op main in CI, lokaal 7 op 700 onder
 * belasting). Een gebruiker kan dat vak niet verschuiven, het portaal is
 * hier dus in orde.
 */
export const uitgeklapt = (doel: Locator) => expect.poll(() => doel.evaluate((el) => {
  for (let p = el.parentElement; p && !p.hasAttribute('data-scroll-root'); p = p.parentElement) {
    if (getComputedStyle(p).overflowY === 'hidden' && p.scrollHeight > p.clientHeight + 1) return false;
  }
  return true;
}), 'de uitklap is klaar met openen').toBe(true);

/**
 * Wacht tot een vlak op zijn plaats staat: niets eraan verschuift of schaalt
 * nog. Een venster groeit uit 95 procent en komt 20 px omhoog (Modal), een
 * zijpaneel schuift van rechts in (SlideOver).
 *
 * Nodig vóór een maat (`boundingBox`, `getBoundingClientRect`): `toBeVisible`
 * is al waar bij het eerste beeld van die beweging. `wachtOpAnimaties` ziet ze
 * niet, want motion zet de verschuiving beeld per beeld in de stijl en niet als
 * animatie van de browser. Een vlak dat scheef blijft staan, laat de proef zakken.
 */
export const opZijnPlaats = (vlak: Locator) => expect.poll(() => vlak.evaluate((el) => {
  const { transform } = getComputedStyle(el);
  return transform === 'none' || new DOMMatrixReadOnly(transform).isIdentity;
}), 'het vlak staat op zijn plaats').toBe(true);

/**
 * Houdt de fouten bij die de pagina zelf meldt (`pageerror`), voor de controle
 * "geen paginafouten" aan het einde van een proef. Gebruik in een proef die ook
 * in WebKit draait deze functie, geen eigen `page.on('pageerror')`.
 *
 * Eén melding telt niet mee. De schil vraagt na drie seconden en daarna elke
 * minuut `/api/onderhoud` op (src/app/useOnderhoud.ts). Valt dat precies op het
 * moment dat de pagina verdwijnt (herladen, een ander adres), dan laat WebKit
 * het verzoek niet meer vertrekken en zet het "Fetch API cannot load … due to
 * access control checks." in de console. Playwright maakt daar een paginafout
 * van. De app vangt de fout op en de pagina is al weg: een gebruiker merkt er
 * niets van, maar de proef zakte (rapporten, drie keer).
 *
 * Alleen die ene melding, over dat ene adres van het portaal zelf. Ze noemt geen
 * methode: ook een afgebroken GET of PUT van het beheerscherm op dat adres valt
 * dus weg. Een echte weigering (CORS) noemt altijd het vreemde adres, ook na een
 * doorverwijzing, en een geweigerd verzoek dat niemand opvangt blijft een gewone
 * paginafout: e2e/paginafouten.spec.ts bewaakt dat elk van die gevallen meetelt.
 */
export function volgPaginafouten(page: Page): string[] {
  const fouten: string[] = [];
  page.on('pageerror', (fout) => {
    // Playwright knipt de tekst op de eerste ":" in naam en bericht, en laat het
    // teken erna weg (een spatie bij "TypeError: …", hier de eerste "/" van "http://").
    const melding = `${fout.name}:/${fout.message}`;
    const onderbroken = `Fetch API cannot load ${new URL(page.url()).origin}/api/onderhoud due to access control checks.`;
    if (melding !== onderbroken) fouten.push(fout.message);
  });
  return fouten;
}

/** Navigeren binnen de app (pushState + popstate, zoals een tik in het menu),
 *  zodat er een interne vorige pagina is zonder de app te herladen. */
export async function gaIntern(page: Page, pad: string) {
  await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, pad);
}

/** Wacht tot elke lopende, eindige CSS-animatie op de pagina klaar is
 *  (Verwissel: skelet uit en inhoud in; de inloop van een scherm), in rondes,
 *  want de ene animatie start pas als de vorige klaar is. axe meet contrast
 *  mét de opacity van het moment: een gouden knop die nog infadet haalt de
 *  drempel niet en faalde zo op de CI-runner (main, 14-10). Oneindige
 *  animaties (bezig-stip, laadlogo) tellen niet mee. */
export async function wachtOpAnimaties(page: Page) {
  for (let ronde = 0; ronde < 8; ronde++) {
    const lopend = await page.evaluate(async () => {
      const eindig = document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity);
      await Promise.all(eindig.map((a) => a.finished.catch(() => undefined)));
      return eindig.length;
    });
    if (lopend === 0) return;
    await page.waitForTimeout(50);
  }
}
