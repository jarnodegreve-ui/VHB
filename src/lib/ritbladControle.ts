/**
 * Controle van een ritbladbundel (12-2026): heeft elke dienst van de
 * dienstregeling een blad in het bestand? Na een oplading door de admin, en
 * later met de knop op dezelfde kaart. Het is een melding: er wordt niets
 * bewaard, gewijzigd of tegengehouden.
 *
 * De herkenning zelf staat hier niet: `zoekInTeksten` (ritbladPaginas.ts) is
 * dezelfde stap waarmee de viewer het blad van een dienst zoekt. Dit bestand
 * hoort alleen bij de luie controle, niet bij wat elke chauffeur laadt.
 */
import type { Service } from '../types';
import { apiJson } from './api';
import { RITBLAD_NUMMER } from './ritblad';
import { haalBundelBytes, haalRitbladMeta, laadPdfjs, leesPaginaTeksten, zoekInTeksten } from './ritbladPaginas';

export type RitbladUitslag =
  /** Deze dienstregeling heeft geen enkele dienst met een ritbladnummer. */
  | { soort: 'geen-diensten' }
  /** Geen of bijna geen leesbare tekst: een scan. */
  | { soort: 'geen-tekst' }
  | {
      soort: 'vergeleken';
      totaal: number;
      /** Diensten waarvoor de viewer een blad opent. */
      gevonden: number;
      zonder: string[];
      /** Deel van `gevonden`: het nummer staat alleen op een blad dat in de kop
       *  bij een andere dienst hoort (een aflossing, of een loopnummer). */
      vermeld: string[];
      /** Bladen (1-gebaseerd) met een leesfout of zonder tekst. */
      onleesbaar: number[];
      /** Diensten met een ander soort nummer: niet meegeteld. */
      overig: string[];
    };

/** De nummers die een ritblad horen te hebben: drie of vier cijfers, dezelfde
 *  regel waarmee het rooster het blad van een dienst opent. Een code zonder
 *  ritten (EEK6, BUR, GAR) telt zo niet mee; `overig` noemt wat afvalt. */
export function splitsNummers(diensten: readonly Pick<Service, 'serviceNumber'>[]): { nummers: string[]; overig: string[] } {
  const alle = [...new Set(diensten.map((d) => String(d.serviceNumber ?? '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'nl', { numeric: true }));
  return { nummers: alle.filter((n) => RITBLAD_NUMMER.test(n)), overig: alle.filter((n) => !RITBLAD_NUMMER.test(n)) };
}

const heeftTekst = (tekst: string | null): boolean => tekst !== null && /[\p{L}\p{N}]/u.test(tekst);

/** De teksten van alle bladen naast alle nummers, zonder iets te laden. */
export function vergelijkRitbladen(teksten: readonly (string | null)[], nummers: readonly string[], overig: string[] = []): RitbladUitslag {
  if (nummers.length === 0) return { soort: 'geen-diensten' };
  const treffers = nummers.map((nummer) => ({ nummer, ...zoekInTeksten(teksten, nummer) }));
  const metKop = new Set(treffers.flatMap((t) => t.inKop));
  const zonder = treffers.filter((t) => t.inKop.length + t.elders.length === 0).map((t) => t.nummer);
  const gevonden = nummers.length - zonder.length;
  const onleesbaar = teksten.flatMap((tekst, i) => (heeftTekst(tekst) ? [] : [i + 1]));
  // Ook een scan met een getypt voorblad: niets herkend en de meeste bladen leeg.
  if (gevonden === 0 && onleesbaar.length * 2 >= teksten.length) return { soort: 'geen-tekst' };
  return {
    soort: 'vergeleken',
    totaal: nummers.length,
    gevonden,
    zonder,
    vermeld: treffers.filter((t) => t.inKop.length === 0 && t.elders.length > 0 && t.elders.every((n) => metKop.has(n))).map((t) => t.nummer),
    onleesbaar,
    overig,
  };
}

/**
 * De tekst van elk blad, in een eigen pdf-worker. Niet de gedeelde van de
 * viewer: twee documenten op één worker kunnen elkaar bij het opruimen
 * afbreken. De worker gaat weg zodra `signal` afgaat, ook midden in een blad.
 */
async function leesBundel(data: Uint8Array, signal: AbortSignal): Promise<(string | null)[]> {
  signal.throwIfAborted();
  const [pdfjs, { default: WorkerCtor }] = await Promise.all([laadPdfjs(), import('pdfjs-dist/build/pdf.worker.min.mjs?worker')]);
  signal.throwIfAborted();
  const port = new WorkerCtor();
  const worker = pdfjs.PDFWorker.create({ port });
  signal.addEventListener('abort', () => { worker.destroy(); port.terminate(); }, { once: true });
  const lees = async () => {
    const doc = await pdfjs.getDocument({ data, worker, disableWorkerRendering: true }).promise;
    const { teksten, fouten, eersteFout } = await leesPaginaTeksten(doc, signal);
    // Een leesfout op de meeste bladen komt van de worker, niet van het
    // bestand (zie de herstart in de viewer): dan zegt de telling niets.
    if (fouten * 2 > teksten.length) throw new Error(`${fouten} van ${teksten.length} bladen niet gelezen: ${eersteFout}`);
    return teksten;
  };
  return Promise.race([lees(), new Promise<never>((_, weiger) => {
    port.addEventListener('error', () => weiger(new Error('De pdf-worker viel uit')));
  })]);
}

/** De bewaarde bundel van deze versie. `/api/ritblaadje` valt voor een versie
 *  zonder bundel terug op de vorige: die hoort niet naast deze diensten. */
async function haalBewaardeBundel(versieId: string | null, datum: string | undefined): Promise<Uint8Array> {
  const link = async () => {
    const meta = await haalRitbladMeta(datum);
    if (!meta?.url || meta.terugval || (meta.versie?.id ?? null) !== versieId) throw new Error('Geen bundel van deze dienstregeling');
    return meta.url;
  };
  return haalBundelBytes(await link(), link);
}

type Vraag = {
  versieId: string | null;
  datum?: string;
  /** Wat de admin net koos; zonder = de bewaarde bundel van de versie. */
  bestand?: File;
  signal: AbortSignal;
};

async function vergelijkMetDiensten({ versieId, datum, bestand, signal }: Vraag): Promise<RitbladUitslag> {
  const diensten = await apiJson<Service[]>(versieId ? `/api/services?versie=${encodeURIComponent(versieId)}` : '/api/services', { cache: 'no-store', signal });
  if (!Array.isArray(diensten)) throw new Error('Geen lijst van diensten');
  const { nummers, overig } = splitsNummers(diensten);
  if (nummers.length === 0) return { soort: 'geen-diensten' };
  const data = bestand ? new Uint8Array(await bestand.arrayBuffer()) : await haalBewaardeBundel(versieId, datum);
  return vergelijkRitbladen(await leesBundel(data, signal), nummers, overig);
}

/** Een download die blijft hangen, of een worker die niet meer antwoordt
 *  (geheugendruk), meldt dat nergens: na drie minuten is het mislukt. */
const MAX_DUUR_MS = 180_000;

/** Gooit bij elke fout (diensten, bestand, lezen, te lang) en bij afbreken;
 *  de kaart zegt dan dat de controle niet lukte. Ruimt altijd op. */
export async function controleerRitbladen(vraag: Vraag): Promise<RitbladUitslag> {
  vraag.signal.throwIfAborted();
  const klaar = new AbortController();
  const gestopt = new Promise<never>((_, weiger) => klaar.signal.addEventListener('abort', () => weiger(klaar.signal.reason), { once: true }));
  vraag.signal.addEventListener('abort', () => klaar.abort(vraag.signal.reason), { once: true });
  const klok = window.setTimeout(() => klaar.abort(new Error('De controle duurt te lang')), MAX_DUUR_MS);
  try {
    return await Promise.race([vergelijkMetDiensten({ ...vraag, signal: klaar.signal }), gestopt]);
  } finally {
    window.clearTimeout(klok);
    klaar.abort();
  }
}
