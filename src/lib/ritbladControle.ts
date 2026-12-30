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
  /** Geen enkel blad met leesbare tekst: een scan. */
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
    };

/** De nummers die een ritblad horen te hebben: drie of vier cijfers, dezelfde
 *  regel waarmee het rooster het blad van een dienst opent. Een code zonder
 *  ritten (EEK6, BUR, GAR) valt zo weg. */
export const nummersMetRitblad = (diensten: readonly Pick<Service, 'serviceNumber'>[]): string[] =>
  [...new Set(diensten.map((d) => String(d.serviceNumber ?? '').trim()).filter((n) => RITBLAD_NUMMER.test(n)))]
    .sort((a, b) => Number(a) - Number(b));

const heeftTekst = (tekst: string | null): boolean => tekst !== null && /[\p{L}\p{N}]/u.test(tekst);

/** De teksten van alle bladen naast alle nummers, zonder iets te laden. */
export function vergelijkRitbladen(teksten: readonly (string | null)[], nummers: readonly string[]): RitbladUitslag {
  if (nummers.length === 0) return { soort: 'geen-diensten' };
  if (!teksten.some(heeftTekst)) return { soort: 'geen-tekst' };
  const treffers = nummers.map((nummer) => ({ nummer, ...zoekInTeksten(teksten, nummer) }));
  const metKop = new Set(treffers.flatMap((t) => t.inKop));
  const zonder = treffers.filter((t) => t.inKop.length + t.elders.length === 0).map((t) => t.nummer);
  return {
    soort: 'vergeleken',
    totaal: nummers.length,
    gevonden: nummers.length - zonder.length,
    zonder,
    vermeld: treffers.filter((t) => t.inKop.length === 0 && t.elders.length > 0 && t.elders.every((n) => metKop.has(n))).map((t) => t.nummer),
    onleesbaar: teksten.flatMap((tekst, i) => (heeftTekst(tekst) ? [] : [i + 1])),
  };
}

/** Een worker die niet meer antwoordt (geheugendruk) meldt dat nergens. */
const MAX_LEESTIJD_MS = 120_000;

/**
 * De tekst van elk blad, in een eigen pdf-worker. Niet de gedeelde van de
 * viewer: twee documenten tegelijk op één worker kunnen elkaar bij het
 * opruimen afbreken, en zo stopt een afgebroken controle ook midden in een
 * blad. De worker gaat altijd weg, ook na een fout.
 */
async function leesBundel(data: Uint8Array, signal: AbortSignal): Promise<(string | null)[]> {
  const [pdfjs, { default: WorkerCtor }] = await Promise.all([laadPdfjs(), import('pdfjs-dist/build/pdf.worker.min.mjs?worker')]);
  signal.throwIfAborted();
  const port = new WorkerCtor();
  const worker = pdfjs.PDFWorker.create({ port });
  let klok = 0;
  const gestopt = new Promise<never>((_, weiger) => {
    signal.addEventListener('abort', () => weiger(signal.reason), { once: true });
    port.addEventListener('error', () => weiger(new Error('De pdf-worker viel uit')));
    klok = window.setTimeout(() => weiger(new Error('Het lezen duurt te lang')), MAX_LEESTIJD_MS);
  });
  const lees = async () => {
    const doc = await pdfjs.getDocument({ data, worker, disableWorkerRendering: true }).promise;
    const { teksten, fouten, eersteFout } = await leesPaginaTeksten(doc, signal);
    // Elk blad een leesfout: dat zegt niets over het bestand.
    if (fouten > 0 && fouten === teksten.length) throw new Error(eersteFout);
    return teksten;
  };
  try {
    return await Promise.race([lees(), gestopt]);
  } finally {
    window.clearTimeout(klok);
    worker.destroy();
    port.terminate();
  }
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

/** Gooit bij elke fout (diensten, bestand, lezen); de kaart zegt dan dat de
 *  controle niet lukte. `bestand` = wat de admin net koos, anders de bewaarde
 *  bundel van de versie. */
export async function controleerRitbladen({ versieId, datum, bestand, signal }: {
  versieId: string | null;
  datum?: string;
  bestand?: File;
  signal: AbortSignal;
}): Promise<RitbladUitslag> {
  const diensten = await apiJson<Service[]>(versieId ? `/api/services?versie=${encodeURIComponent(versieId)}` : '/api/services', { cache: 'no-store', signal });
  if (!Array.isArray(diensten)) throw new Error('Geen lijst van diensten');
  const nummers = nummersMetRitblad(diensten);
  if (nummers.length === 0) return { soort: 'geen-diensten' };
  const data = bestand ? new Uint8Array(await bestand.arrayBuffer()) : await haalBewaardeBundel(versieId, datum);
  return vergelijkRitbladen(await leesBundel(data, signal), nummers);
}
