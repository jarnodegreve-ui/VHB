/**
 * Ritblad per dienst: de ritblad-bundel is één PDF met de bladen van álle
 * diensten. Deze module vindt client-side de pagina('s) van één dienst-
 * nummer door per pagina de tekstlaag te lezen (pdfjs), zodat een chauffeur
 * meteen zíjn blad ziet i.p.v. door 48 pagina's te bladeren.
 *
 * pdfjs wordt lazy geladen (aparte chunk, ±400 kB) — alleen wie de viewer
 * opent betaalt dat. De worker komt uit de eigen bundel (CSP: script-src en
 * worker-src 'self'), niet van een CDN.
 *
 * Het zoekresultaat gaat per bundel (uploadedAt) + dienstnummer in
 * localStorage: de bundel wisselt hooguit een paar keer per jaar, de
 * tekstlaag lezen kost op een oudere iPhone een paar seconden.
 */

import { apiFetch } from './api';
import { zorgVoorStreamIteratie } from './streamIteratie';
import { metRetry } from './lazyRetry';
import { ritbladMetaPad } from './ritblad';
import { isOnlineNu } from './useOnline';

// Minimale vorm van wat we van pdfjs gebruiken — zo blijven de tests vrij
// van een echte PDF én van de pdfjs-import (die in jsdom geen worker heeft).
// (items zijn `unknown`: pdfjs mengt TextItem en TextMarkedContent — wij
// lezen alleen `str` waar dat een string is.)
export type RitbladPagina = { getTextContent(): Promise<{ items: readonly unknown[] }> };
export type RitbladDocument = { numPages: number; getPage(nummer: number): Promise<RitbladPagina> };

/** Een dienstregelingversie zoals de ritbladroutes ze meegeven (13-10). */
export type RitbladVersie = { id: string; naam: string | null; geldigVanaf: string; geldigTot: string | null; status: 'verlopen' | 'huidig' | 'toekomstig' };

/** Wat /api/ritblaadje teruggeeft (null = geen enkele bundel). Sinds 13-10
 *  per dag: `versie` is de versie waar de bundel bij hoort, `voorVersie` de
 *  versie van de dag zelf, en `terugval` zegt dat die dag nog geen eigen
 *  bundel heeft en dit de vorige is. */
export type RitbladMeta = { url?: string; filename?: string; uploadedAt?: string; versie?: RitbladVersie | null; voorVersie?: RitbladVersie | null; terugval?: boolean };

export { ritbladMetaPad } from './ritblad';

/** Andere regels voor de herkenning = ook hier een andere naam, en de vorige
 *  naam in `leesCache` opruimen: anders houdt een toestel zijn oude antwoord
 *  tot de volgende bundel. `-b` na de verhoging van MAX_NUMMERS_PER_BLAD. Ook
 *  een volgende naam krijgt een letter en geen cijfer: met een cijfer erin
 *  leest gitleaks de waarde als een geheime sleutel en wordt CI rood. */
export const PAGINAS_CACHE_KEY = 'vhb-ritblad-paginas-b';

/** Boven dit aantal verschillende viercijferige nummers is een pagina
 *  geen ritblad maar een inhoudsopgave/overzicht (die bevat álle diensten)
 *  en telt hij niet mee.
 *
 *  Stond tot 30-12 op 8, en dat was te laag: een late rit heeft ook een
 *  nummer van vier cijfers. Het blad van 2517 draagt er tien (zes late ritten,
 *  twee loops, de dienst en het jaartal onderaan) en werd overgeslagen, dus de
 *  chauffeur kreeg "geen blad" en de hele bundel. Een dienst telt hoogstens 11
 *  ritten, met loops, dienst en jaartal erbij ±17 nummers; een inhoudsopgave
 *  noemt er 67 tot 74. Twintig ligt daartussen, met ruimte aan beide kanten. */
export const MAX_NUMMERS_PER_BLAD = 20;

const VIERCIJFERIG = /(^|[^0-9])(\d{4})(?![0-9])/g;

/** Regex voor het dienstnummer als los getal: niet geplakt aan een ander
 *  cijfer ("12116" telt niet), maar wel na een letter, spatie, streep of
 *  slash ("Dienst 2116", "2116/1", "D-2116"). Geen lookbehind: oudere iOS. */
export const dienstnummerRegex = (dienstnummer: string): RegExp => {
  const veilig = dienstnummer.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^0-9])${veilig}(?![0-9])`);
};

/** Tekst van één pagina als één string. Items krijgen een spatie ertussen:
 *  pdfjs knipt op woord-/positieniveau, en aan elkaar plakken zou van
 *  "1" + "2116" een vals "12116" maken. */
export const paginaTekst = (items: readonly unknown[]): string =>
  items
    .map((item) => {
      const str = (item as { str?: unknown } | null)?.str;
      return typeof str === 'string' ? str : '';
    })
    .join(' ');

export const telViercijferigeNummers = (tekst: string): number => {
  const gezien = new Set<string>();
  for (const m of tekst.matchAll(VIERCIJFERIG)) gezien.add(m[2]);
  return gezien.size;
};

/** Een treffer in het eerste deel van de paginatekst (de kop: "Ritblad
 *  dienst 2116") weegt zwaarder dan een vermelding verderop ("aflossing
 *  dienst 2116" op het blad van een ándere dienst). */
const KOP_AANDEEL = 0.3;
const KOP_MIN_TEKENS = 80;

export const staatInKop = (tekst: string, re: RegExp): boolean => {
  const m = re.exec(tekst);
  if (!m) return false;
  const positie = m.index + m[1].length;
  return positie < Math.max(KOP_MIN_TEKENS, tekst.length * KOP_AANDEEL);
};

/** Gooit een AbortError zodra het signaal afgebroken is. De zoektocht
 *  moet dan als geheel mislukken — niet stil doorlopen met een vernietigd
 *  document, want dan ziet elke pagina eruit als "kapot, overslaan" en zou
 *  een leeg/onvolledig resultaat als waarheid in de cache belanden. */
const controleerAfgebroken = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted) throw new DOMException('Ritblad zoeken afgebroken', 'AbortError');
};

/**
 * Pagina's (1-gebaseerd, oplopend) waarop het dienstnummer als los getal
 * voorkomt. Staat het nummer op minstens één pagina in de kop, dan tellen
 * alleen die pagina's (vermeldingen op andermans blad vallen af); anders
 * alle pagina's met een vermelding. Leeg bij een scan zonder tekstlaag of
 * als niets matcht — de viewer valt dan terug op de volledige bundel.
 * Met `signal` (viewer gesloten) stopt de lus met een AbortError.
 */
export async function zoekPaginasVoorDienst(doc: RitbladDocument, dienstnummer: string, signal?: AbortSignal): Promise<number[]> {
  return (await zoekPaginasMetStatus(doc, dienstnummer, signal)).paginas;
}

/** Eerste helft van de zoektocht: de tekst van elk blad (index 0 = blad 1),
 *  één keer door het document. `null` = dit blad gaf een leesfout. De viewer
 *  zoekt er één nummer in, de controle bij het opladen alle nummers
 *  (ritbladControle.ts). */
export async function leesPaginaTeksten(
  doc: RitbladDocument,
  signal?: AbortSignal,
): Promise<{ teksten: (string | null)[]; fouten: number; eersteFout?: string }> {
  const teksten: (string | null)[] = [];
  let fouten = 0;
  // De eerste fouttekst gaat mee in het rapport: zonder die tekst bleef de
  // oorzaak van "68 van 68 onleesbaar" op iPhones een week lang gissen (21-10).
  let eersteFout: string | undefined;
  for (let n = 1; n <= doc.numPages; n++) {
    controleerAfgebroken(signal);
    try {
      const pagina = await doc.getPage(n);
      teksten.push(paginaTekst((await pagina.getTextContent()).items));
    } catch (err) {
      // Eén kapotte pagina mag de rest niet tegenhouden — tenzij de fout
      // komt doordat het document intussen vernietigd is (viewer dicht).
      controleerAfgebroken(signal);
      fouten++;
      eersteFout ??= beschrijfLeesfout(err);
      teksten.push(null);
    }
  }
  return { teksten, fouten, ...(eersteFout ? { eersteFout } : {}) };
}

/** Tweede helft: de bladen (1-gebaseerd) die één nummer noemen, in de kop of
 *  elders op het blad. De enige plek met de regels van de herkenning. */
export function zoekInTeksten(teksten: readonly (string | null)[], nummer: string): { inKop: number[]; elders: number[] } {
  const re = dienstnummerRegex(nummer);
  const inKop: number[] = [];
  const elders: number[] = [];
  teksten.forEach((tekst, i) => {
    if (tekst === null || !re.test(tekst)) return;
    if (telViercijferigeNummers(tekst) > MAX_NUMMERS_PER_BLAD) return;
    (staatInKop(tekst, re) ? inKop : elders).push(i + 1);
  });
  return { inKop, elders };
}

/** Zelfde zoektocht, maar met het aantal pagina's dat niet gelezen kon
 *  worden erbij: een resultaat mét leesfouten is mogelijk onvolledig en
 *  hoort niet als waarheid in de cache (controle 05-09, nr. 36). */
export async function zoekPaginasMetStatus(
  doc: RitbladDocument,
  dienstnummer: string,
  signal?: AbortSignal,
): Promise<{ paginas: number[]; fouten: number; eersteFout?: string }> {
  const nummer = dienstnummer.trim();
  if (!nummer) return { paginas: [], fouten: 0 };
  const { teksten, ...status } = await leesPaginaTeksten(doc, signal);
  const { inKop, elders } = zoekInTeksten(teksten, nummer);
  return { paginas: inKop.length ? inKop : elders, ...status };
}

/** Korte, veilige omschrijving van een leesfout voor het foutrapport. */
const beschrijfLeesfout = (err: unknown): string => {
  const tekst = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return tekst.length > 120 ? `${tekst.slice(0, 119)}…` : tekst;
};

type PaginaCache = { uploadedAt: string; paginas: Record<string, number[]> };

const leesCache = (): PaginaCache | null => {
  try {
    window.localStorage.removeItem('vhb-ritblad-paginas');
    const raw = window.localStorage.getItem(PAGINAS_CACHE_KEY);
    if (!raw) return null;
    const cache = JSON.parse(raw) as PaginaCache;
    if (!cache || typeof cache.uploadedAt !== 'string' || typeof cache.paginas !== 'object') return null;
    return cache;
  } catch {
    return null;
  }
};

export const leesPaginasUitCache = (uploadedAt: string, dienstnummer: string): number[] | null => {
  const cache = leesCache();
  if (!cache || cache.uploadedAt !== uploadedAt) return null;
  const paginas = cache.paginas[dienstnummer.trim()];
  // Een leeg resultaat telt niet als bewaard (zie zoekPaginasVoorDienstGecached);
  // een ouder opgeslagen leeg resultaat wordt zo ook opnieuw gezocht.
  return Array.isArray(paginas) && paginas.length > 0 ? paginas : null;
};

export const schrijfPaginasNaarCache = (uploadedAt: string, dienstnummer: string, paginas: number[]): void => {
  try {
    const bestaand = leesCache();
    // Nieuwe bundel → oude resultaten weg; er is maar één bundel tegelijk.
    const cache: PaginaCache = bestaand && bestaand.uploadedAt === uploadedAt ? bestaand : { uploadedAt, paginas: {} };
    cache.paginas[dienstnummer.trim()] = paginas;
    window.localStorage.setItem(PAGINAS_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // localStorage geblokkeerd/vol — dan zoeken we volgende keer gewoon opnieuw
  }
};

/** Zoeken met cache per bundel: het lezen van de tekstlaag gebeurt maar
 *  één keer per bundel + dienstnummer. Kon een pagina niet gelezen worden
 *  (tijdelijke getTextContent-fout, zwak toestel), dan wordt het resultaat
 *  wél getoond maar níét bewaard: anders stond "geen blad gevonden" voor de
 *  rest van de bundel vast. Een leeg resultaat wordt om dezelfde reden niet
 *  bewaard (melding chauffeurs 07-10): "geen blad gevonden" is de uitzondering,
 *  en zou ze door een eenmalige hapering (lege tekstlaag uit de pdf-worker)
 *  op dat toestel voor de hele bundel vast staan, terwijl opnieuw zoeken in
 *  die zeldzame situatie maar een paar seconden kost. */
export async function zoekPaginasVoorDienstGecached(
  doc: RitbladDocument,
  dienstnummer: string,
  uploadedAt: string,
  signal?: AbortSignal,
): Promise<number[]> {
  return (await zoekPaginasGecachedMetStatus(doc, dienstnummer, uploadedAt, signal)).paginas;
}

/** Zelfde zoektocht, met het aantal onleesbare pagina's erbij (13-10): de
 *  viewer onderscheidt zo "het nummer staat er niet" van "de tekstlaag kwam
 *  niet uit de worker", en meldt het verschil in de foutgroep. */
export async function zoekPaginasGecachedMetStatus(
  doc: RitbladDocument,
  dienstnummer: string,
  uploadedAt: string,
  signal?: AbortSignal,
): Promise<{ paginas: number[]; fouten: number; uitCache: boolean; eersteFout?: string }> {
  const gecached = leesPaginasUitCache(uploadedAt, dienstnummer);
  if (gecached) return { paginas: gecached, fouten: 0, uitCache: true };
  const { paginas, fouten, eersteFout } = await zoekPaginasMetStatus(doc, dienstnummer, signal);
  controleerAfgebroken(signal); // nooit een afgebroken zoektocht bewaren
  if (fouten === 0 && paginas.length > 0) schrijfPaginasNaarCache(uploadedAt, dienstnummer, paginas);
  return { paginas, fouten, uitCache: false, ...(eersteFout ? { eersteFout } : {}) };
}

// === Document loslaten, de gedeelde worker ===

let laatsteOpruiming: Promise<unknown> = Promise.resolve();

/**
 * Een pdfjs-document loslaten. pdfjs deelt per sessie één worker
 * (workerPort) en weigert een nieuwe lading zolang de opruiming van de
 * vorige nog loopt: "PDFWorker.create - the worker is being destroyed"
 * (gezien 08-10 tot 13-10 op twee iPhones, telkens bij "Volledige bundel
 * openen" vlak na een mislukte zoektocht, want de cleanup van het effect
 * kan de destroy niet afwachten). Daarom wacht elke volgende lading op
 * deze module-brede belofte (wachtOpOpruiming, laadRitbladDocument).
 */
export function laatDocumentLos(doc: { loadingTask: { destroy(): Promise<unknown> } } | null | undefined): void {
  if (!doc) return;
  laatsteOpruiming = doc.loadingTask.destroy().catch(() => undefined);
}

/** Klaar zodra het laatst losgelaten document opgeruimd is. */
export const wachtOpOpruiming = (): Promise<unknown> => laatsteOpruiming;

/**
 * De gedeelde worker vervangen. Als de tekstlaag van (bijna) élke pagina
 * niet te lezen is, kwam ze niet uit de worker: iOS ruimt webworkers op
 * onder geheugendruk en pdfjs merkt dat niet. Een verse worker en de bundel
 * opnieuw openen is dan de enige weg; de viewer doet dat één keer.
 */
export async function herstartPdfjsWorker(): Promise<void> {
  const pdfjs = await laadPdfjs();
  await laatsteOpruiming;
  const { default: WorkerCtor } = await import('pdfjs-dist/build/pdf.worker.min.mjs?worker');
  const oud = pdfjs.GlobalWorkerOptions.workerPort;
  pdfjs.GlobalWorkerOptions.workerPort = new WorkerCtor();
  try { oud?.terminate(); } catch { /* al weg */ }
}

// === Metadata + bytes ophalen ===

/**
 * Metadata van de bundel, altijd vers van de server (`cache: 'no-store'`).
 * Ook een oudere, nog actieve service worker gaat door no-store direct
 * naar het netwerk in plaats van eerst een verlopen signed URL te geven.
 * De huidige SW doet dit voor alle ritblad-metadata. Offline valt hij
 * terug op zijn cache; de PDF zelf staat onder het query-loze pad, dus
 * de verlopen token verhindert daar het openen niet.
 */
export async function haalRitbladMeta(datum?: string | null): Promise<RitbladMeta | null> {
  const res = await apiFetch(ritbladMetaPad(datum), { cache: 'no-store' });
  if (!res.ok) throw new Error(`Server antwoordde ${res.status}`);
  return (await res.json()) as RitbladMeta | null;
}

/**
 * De bytes van de bundel via `fetch` (dus door de service worker: cache-
 * first op /ritblaadjes/ → offline uit cache). Antwoordt de storage met een
 * fout — in de praktijk een verlopen signed URL — dan wordt via `versUrl`
 * één keer een verse URL gevraagd en opnieuw geprobeerd. Vangnet voor het
 * geval de metadata tóch uit een cache kwam (SW zonder no-store-steun).
 */
export async function haalBundelBytes(url: string, versUrl?: () => Promise<string | null>): Promise<Uint8Array> {
  let res = await fetch(url);
  if (!res.ok && versUrl) {
    const nieuw = await versUrl();
    if (nieuw && nieuw !== url) res = await fetch(nieuw);
  }
  if (!res.ok) throw new Error(`Bundel ophalen mislukte (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

// === pdfjs laden (lazy) ===

type Pdfjs = typeof import('pdfjs-dist');
let pdfjsPromise: Promise<Pdfjs> | null = null;

/** pdfjs + worker uit de eigen bundel, één keer per sessie. */
export function laadPdfjs(): Promise<Pdfjs> {
  if (!pdfjsPromise) {
    // `?worker` (niet `?url`): Vite bundelt het worker-script als eigen
    // chunk (build: assets/pdf.worker.min-*.js, zelfde origin → CSP
    // worker-src 'self') en geeft een Worker-constructor terug die in dev én
    // build klopt. Met een kaal `?url` op een node_modules-bestand
    // pre-bundelt de dev-optimizer de worker als gewone module en krijg je
    // een object i.p.v. een string ("Invalid `workerSrc` type"). Eén
    // gedeelde worker per sessie via workerPort; pdfjs beëindigt die niet
    // bij loadingTask.destroy() — bewust, de volgende opening is dan sneller.
    //
    // Met hetzelfde vangnet als de luie schermen (metRetry): één stille
    // herkansing bij een hapering, en zit deze shell op een oudere versie
    // waarvan de pdf-chunks niet meer bestaan (de SPA-rewrite geeft dan
    // HTML, de import klapt op het parsen), dan de verse shell ophalen en
    // herladen. Alleen met bereik: zonder bereik neemt een herlaad de hele
    // app weg, en de viewer toont dan zijn gewone "geen bereik"-foutstaat.
    const importeer = metRetry(
      () => Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?worker'),
      ]),
      { magHerladen: () => isOnlineNu() },
    );
    pdfjsPromise = importeer().then(([pdfjs, worker]) => {
      // Safari 26 en ouder: getTextContent() itereert een ReadableStream met
      // `for await`, en die engines missen de async-iterator (streamIteratie.ts).
      zorgVoorStreamIteratie();
      pdfjs.GlobalWorkerOptions.workerPort = new worker.default();
      return pdfjs;
    }).catch((err) => {
      pdfjsPromise = null; // volgende poging mag opnieuw proberen
      throw err;
    });
  }
  return pdfjsPromise;
}

/**
 * De bundel openen als pdfjs-document. De bytes halen we zelf op met
 * `fetch` (haalBundelBytes): zo loopt het verzoek door de service worker
 * (cache-first op het /ritblaadjes/-pad → werkt offline) i.p.v. door pdfjs'
 * eigen range-requests, die de SW-cache omzeilen.
 */
export async function laadRitbladDocument(
  url: string,
  versUrl?: () => Promise<string | null>,
): Promise<import('pdfjs-dist').PDFDocumentProxy> {
  const [pdfjs, data] = await Promise.all([laadPdfjs(), haalBundelBytes(url, versUrl)]);
  // Eerst het vorige document laten opruimen (zie laatDocumentLos).
  await laatsteOpruiming;
  // pdfjs v6 compileert niets meer via new Function() (de oude
  // isEvalSupported-vlag bestaat niet meer) — werkt dus onder de CSP zonder
  // 'unsafe-eval'; de build-controle in het harnas bevestigt dat.
  return pdfjs.getDocument({ data }).promise;
}
